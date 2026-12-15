import { Documento } from '../../domain/documento.entity';

export interface PresignedUploadInput {
  key: string;
  mimeType: string;
  tamanho: number;
  hash: string;
}

export interface PresignedUploadOutput {
  uploadUrl: string;
  privateUrl: string;
  expiresInSeconds: number;
}

export interface DocumentStorage {
  createUploadUrl(input: PresignedUploadInput): Promise<PresignedUploadOutput>;
  /** `downloadFilename`: nome genérico (sem dado pessoal) sugerido ao baixar. */
  createReadUrl(privateUrl: string, expiresInSeconds: number, downloadFilename?: string): Promise<string>;
  createThumbnailIfSupported(documento: Documento): Promise<string | undefined>;
  /** Metadados do objeto no bucket: `undefined` se não existe; lança se o storage estiver indisponível. */
  headObject(privateUrl: string): Promise<{ tamanho: number; mimeType?: string } | undefined>;
  /** URL privada (s3://bucket/chave) de uma chave de objeto deste bucket. */
  privateUrlForKey(key: string): string;
  /** Remove o objeto (e seu thumbnail, se houver) do storage. Best-effort. */
  deleteObject(privateUrl: string): Promise<void>;
  /**
   * Lê o objeto em stream e calcula o SHA-256 dos BYTES gravados (não confia no hash declarado pelo cliente). Devolve
   * também os primeiros bytes, para conferir o tipo real do arquivo. `undefined` se o objeto não existe; lança se o
   * storage estiver indisponível ou se o objeto passar de `maxBytes` (a leitura é interrompida).
   */
  inspecionarObjeto(privateUrl: string, maxBytes: number): Promise<ObjetoInspecionado | undefined>;
  /** Copia, servidor a servidor e no mesmo bucket, para uma chave nova; devolve a URL privada da cópia. */
  copiarObjeto(origemPrivateUrl: string, destinoKey: string): Promise<string>;
}

export interface ObjetoInspecionado {
  tamanho: number;
  sha256: string;
  /** Primeiros bytes do objeto (até 16), para conferir a assinatura do formato. */
  inicio: Buffer;
}

export class ObjetoMaiorQueOLimiteError extends Error {
  constructor() {
    super('Objeto maior que o limite de leitura.');
    this.name = 'ObjetoMaiorQueOLimiteError';
  }
}
