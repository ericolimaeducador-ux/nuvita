import { CopyObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { createHash } from 'crypto';
import { Readable } from 'stream';
import { ObjetoMaiorQueOLimiteError } from '../../application/ports/document-storage';
import { S3DocumentStorageService } from './s3-document-storage.service';

// R2a: o hash é calculado pelo SERVIDOR sobre os bytes lidos em stream; leitura acima do limite é interrompida.
const config = {
  getConfig: () => ({
    documentStorageBucket: 'bucket-teste',
    documentStorageRegion: 'auto',
    documentStorageEndpoint: 'https://r2.test',
    documentStorageForcePathStyle: true,
    documentStorageAccessKeyId: 'AKIATESTE',
    documentStorageSecretAccessKey: 'segredo-de-teste',
  }),
};

function comCliente(send: jest.Mock) {
  const storage = new S3DocumentStorageService(config as never);
  (storage as unknown as { client: { send: jest.Mock } }).client = { send };
  return storage;
}

describe('S3DocumentStorageService — inspecionarObjeto / copiarObjeto (R2a)', () => {
  const url = 's3://bucket-teste/cli/consultas/c1/final/a1-uuid.png';

  it('calcula SHA-256 e tamanho dos bytes lidos em pedaços e devolve os 16 primeiros bytes', async () => {
    const bytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(5000, 7)]);
    const pedacos = [bytes.subarray(0, 3), bytes.subarray(3, 10), bytes.subarray(10)];
    const send = jest.fn().mockResolvedValue({ Body: Readable.from(pedacos) });
    const r = await comCliente(send).inspecionarObjeto(url, 10_000);

    expect(r).toEqual({ tamanho: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), inicio: bytes.subarray(0, 16) });
    const cmd = send.mock.calls[0][0] as GetObjectCommand;
    expect(cmd).toBeInstanceOf(GetObjectCommand);
    expect(cmd.input).toEqual({ Bucket: 'bucket-teste', Key: 'cli/consultas/c1/final/a1-uuid.png' });
  });

  it('objeto inexistente -> undefined; outros erros sobem', async () => {
    await expect(comCliente(jest.fn().mockRejectedValue(Object.assign(new Error('x'), { name: 'NoSuchKey' }))).inspecionarObjeto(url, 10)).resolves.toBeUndefined();
    await expect(comCliente(jest.fn().mockRejectedValue(new Error('rede'))).inspecionarObjeto(url, 10)).rejects.toThrow('rede');
  });

  it('acima de maxBytes: interrompe a leitura e lança ObjetoMaiorQueOLimiteError', async () => {
    const send = jest.fn().mockResolvedValue({ Body: Readable.from([Buffer.alloc(8), Buffer.alloc(8)]) });
    await expect(comCliente(send).inspecionarObjeto(url, 10)).rejects.toBeInstanceOf(ObjetoMaiorQueOLimiteError);
  });

  it('copiarObjeto: cópia servidor a servidor no mesmo bucket, devolve a URL privada do destino', async () => {
    const send = jest.fn().mockResolvedValue({});
    const destino = await comCliente(send).copiarObjeto('s3://bucket-teste/cli/consultas/c1/envio.png', 'cli/consultas/c1/final/a1-uuid.png');
    expect(destino).toBe(url);
    const cmd = send.mock.calls[0][0] as CopyObjectCommand;
    expect(cmd).toBeInstanceOf(CopyObjectCommand);
    expect(cmd.input).toMatchObject({ Bucket: 'bucket-teste', Key: 'cli/consultas/c1/final/a1-uuid.png', CopySource: 'bucket-teste/cli/consultas/c1/envio.png' });
  });

  it('copiarObjeto recusa origem de outro bucket', async () => {
    await expect(comCliente(jest.fn()).copiarObjeto('s3://outro/x.png', 'y.png')).rejects.toThrow('Invalid private document URL.');
  });
});
