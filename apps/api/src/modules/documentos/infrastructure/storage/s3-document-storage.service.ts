import { Injectable } from '@nestjs/common';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { AppConfigService } from '../../../../common/security/config.service';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHash } from 'crypto';
import { Readable } from 'stream';
import { DOCUMENT_ACCESS_URL_TTL_SECONDS } from '../../documentos.constants';
import { Documento } from '../../domain/documento.entity';
import {
  DocumentStorage,
  ObjetoInspecionado,
  ObjetoMaiorQueOLimiteError,
  PresignedUploadInput,
  PresignedUploadOutput,
} from '../../application/ports/document-storage';

// sharp exporta a função direto (module.exports = Sharp), sem .default. Sem esModuleInterop, o import
// default (import sharp from) compilava para sharp_1.default (undefined) e quebrava toda miniatura em runtime. Aceita as duas formas (função direta ou { default }).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sharpModule = require('sharp') as typeof import('sharp').default | { default: typeof import('sharp').default };
const sharp: typeof import('sharp').default = typeof sharpModule === 'function' ? sharpModule : sharpModule.default;

@Injectable()
export class S3DocumentStorageService implements DocumentStorage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(configService: AppConfigService) {
    this.bucket = configService.getConfig().documentStorageBucket;
    this.client = new S3Client({
      region: configService.getConfig().documentStorageRegion ?? 'auto',
      endpoint: configService.getConfig().documentStorageEndpoint,
      forcePathStyle: configService.getConfig().documentStorageForcePathStyle,
      credentials: {
        accessKeyId: configService.getConfig().documentStorageAccessKeyId,
        secretAccessKey: configService.getConfig().documentStorageSecretAccessKey,
      },
      // A partir do @aws-sdk/client-s3 3.729 o SDK adiciona checksum CRC32 por
      // padrão. Em URLs presignadas isso injeta um x-amz-checksum-crc32 calculado
      // SEM corpo (= CRC32 de vazio) e novos parâmetros que o Cloudflare R2 não
      // aceita — quebrando o preflight CORS e o PUT do browser. WHEN_REQUIRED
      // restaura o comportamento anterior (só assina o que precisamos).
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  async createUploadUrl(input: PresignedUploadInput): Promise<PresignedUploadOutput> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: input.key,
      ContentType: input.mimeType,
      ContentLength: input.tamanho,
      Metadata: {
        sha256: input.hash,
      },
    });

    // Por padrão o presigner MOVE todo header x-amz-* para a query string e só assina content-length e
    // host. Como o navegador envia x-amz-meta-sha256 e Content-Type como headers do PUT, ambos precisam
    // ser headers ASSINADOS (e o x-amz-meta-sha256 não pode ser hoisted): senão o R2 responde 403
    // SignatureDoesNotMatch por header x-amz-* não assinado.
    const uploadUrl = await getSignedUrl(this.client, command, {
      expiresIn: DOCUMENT_ACCESS_URL_TTL_SECONDS,
      unhoistableHeaders: new Set(['x-amz-meta-sha256']),
      signableHeaders: new Set(['content-type', 'x-amz-meta-sha256']),
    });

    return {
      uploadUrl,
      privateUrl: this.privateUrl(input.key),
      expiresInSeconds: DOCUMENT_ACCESS_URL_TTL_SECONDS,
    };
  }

  async createReadUrl(privateUrl: string, expiresInSeconds: number, downloadFilename?: string): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: this.keyFromPrivateUrl(privateUrl),
      ResponseContentDisposition: downloadFilename
        ? `inline; filename="${downloadFilename.replace(/[^A-Za-z0-9._-]/g, '_')}"`
        : undefined,
    });

    return getSignedUrl(this.client, command, { expiresIn: expiresInSeconds });
  }

  async createThumbnailIfSupported(documento: Documento): Promise<string | undefined> {
    if (!['image/jpeg', 'image/png'].includes(documento.mimeType)) {
      return undefined;
    }

    const key = this.keyFromPrivateUrl(documento.url);
    const thumbnailKey = `${key}.thumb.jpg`;
    const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    const body = await this.streamToBuffer(object.Body as Readable);
    const thumbnail = await sharp(body).resize({ width: 320, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: thumbnailKey,
        Body: thumbnail,
        ContentType: 'image/jpeg',
      }),
    );

    return this.privateUrl(thumbnailKey);
  }

  async headObject(privateUrl: string): Promise<{ tamanho: number; mimeType?: string } | undefined> {
    try {
      const head = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: this.keyFromPrivateUrl(privateUrl) }),
      );
      return { tamanho: head.ContentLength ?? 0, mimeType: head.ContentType };
    } catch (error) {
      const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === 'NotFound' || e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) {
        return undefined;
      }
      throw error;
    }
  }

  async deleteObject(privateUrl: string): Promise<void> {
    const key = this.keyFromPrivateUrl(privateUrl);
    // Apaga o objeto principal e o thumbnail derivado (gerado em
    // createThumbnailIfSupported como `${key}.thumb.jpg`). Best-effort: se um
    // deles não existir, o R2/S3 responde 204 mesmo assim.
    await Promise.all([
      this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })),
      this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: `${key}.thumb.jpg` })),
    ]);
  }

  async inspecionarObjeto(privateUrl: string, maxBytes: number): Promise<ObjetoInspecionado | undefined> {
    let object;
    try {
      object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.keyFromPrivateUrl(privateUrl) }));
    } catch (error) {
      const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === 'NoSuchKey' || e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) return undefined;
      throw error;
    }
    const hash = createHash('sha256');
    const inicio: Buffer[] = [];
    let inicioBytes = 0;
    let tamanho = 0;
    const stream = object.Body as Readable;
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      tamanho += buf.length;
      if (tamanho > maxBytes) {
        stream.destroy();
        throw new ObjetoMaiorQueOLimiteError();
      }
      if (inicioBytes < 16) {
        inicio.push(buf.subarray(0, 16 - inicioBytes));
        inicioBytes += Math.min(buf.length, 16 - inicioBytes);
      }
      hash.update(buf);
    }
    return { tamanho, sha256: hash.digest('hex'), inicio: Buffer.concat(inicio) };
  }

  async copiarObjeto(origemPrivateUrl: string, destinoKey: string): Promise<string> {
    const origemKey = this.keyFromPrivateUrl(origemPrivateUrl);
    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        Key: destinoKey,
        CopySource: `${this.bucket}/${origemKey.split('/').map(encodeURIComponent).join('/')}`,
        MetadataDirective: 'COPY',
      }),
    );
    return this.privateUrl(destinoKey);
  }

  privateUrlForKey(key: string): string {
    return this.privateUrl(key);
  }

  private privateUrl(key: string): string {
    return `s3://${this.bucket}/${key}`;
  }

  private keyFromPrivateUrl(privateUrl: string): string {
    const prefix = `s3://${this.bucket}/`;
    if (!privateUrl.startsWith(prefix)) {
      throw new Error('Invalid private document URL.');
    }

    return privateUrl.slice(prefix.length);
  }

  private async streamToBuffer(stream: Readable): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }

    return Buffer.concat(chunks);
  }
}
