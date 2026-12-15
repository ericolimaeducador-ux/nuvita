// R2a — integridade dos anexos clínicos (consulta e demarcação).
//
// Antes: a confirmação só conferia, por HeadObject, que o objeto existia com o tamanho declarado. O SHA-256 vinha do
// navegador e nunca era recalculado, e a URL presignada de envio continuava válida depois da confirmação — dava para
// trocar o arquivo já confirmado por outro do mesmo tamanho.
//
// Agora, na confirmação:
//   1) o objeto enviado é COPIADO (servidor a servidor) para uma chave definitiva, única por tentativa, para a qual
//      nunca existiu URL de envio — ninguém consegue sobrescrevê-la;
//   2) os BYTES da cópia são lidos e o SHA-256 é calculado no servidor e comparado com o declarado;
//   3) o tamanho real e a assinatura do formato (bytes iniciais) têm de bater com o tipo declarado;
//   4) só então o anexo é confirmado, apontando para a cópia. A chave de envio deixa de ser lida.
// Uma cópia recusada não é registro clínico (nunca foi confirmada) e fica órfã no bucket — nada é apagado aqui.
import { Logger, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DocumentStorage, ObjetoMaiorQueOLimiteError } from '../../documentos/application/ports/document-storage';
import { MAX_DOCUMENT_SIZE_BYTES } from '../../documentos/documentos.constants';
import { ItemManifestoAnexo } from '../domain/consulta-enfermagem.entity';

export type { ItemManifestoAnexo };

export type MimeAnexoClinico = 'application/pdf' | 'image/jpeg' | 'image/png';

/** Assinatura de formato ("magic bytes") de cada tipo aceito. */
const ASSINATURA_FORMATO: Record<MimeAnexoClinico, number[]> = {
  'application/pdf': [0x25, 0x50, 0x44, 0x46, 0x2d], // %PDF-
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'image/jpeg': [0xff, 0xd8, 0xff],
};

export function formatoConfere(mimeType: string, inicio: Buffer): boolean {
  const esperado = ASSINATURA_FORMATO[mimeType as MimeAnexoClinico];
  if (!esperado || inicio.length < esperado.length) return false;
  return esperado.every((byte, i) => inicio[i] === byte);
}

export interface AnexoAVerificar {
  id: string;
  url: string;
  hash: string;
  tamanho: number;
  mimeType: string;
}

export const MSG_ARQUIVO_NAO_ENCONTRADO = 'Arquivo nao encontrado no armazenamento. Envie o arquivo novamente.';
export const MSG_TAMANHO_DIFERE = 'O tamanho do arquivo enviado difere do declarado. Envie o arquivo novamente.';
export const MSG_HASH_DIFERE = 'O conteudo do arquivo enviado nao confere com o informado. Envie o arquivo novamente.';
export const MSG_FORMATO_DIFERE = 'O arquivo enviado nao e do tipo informado (PDF, JPG ou PNG). Envie o arquivo novamente.';
const MSG_STORAGE_INDISPONIVEL = 'Nao foi possivel verificar o arquivo enviado. Tente novamente.';

/** Chave definitiva: mesmo prefixo do envio (sem dado pessoal), pasta `final/`, nome único por tentativa. */
export function chaveDefinitiva(prefixo: string, anexoId: string, extensao: string): string {
  return `${prefixo}/final/${anexoId}-${randomUUID()}${extensao}`;
}

export type MotivoRecusaAnexo = 'NAO_ENCONTRADO' | 'TAMANHO' | 'HASH' | 'FORMATO';

export class AnexoRecusadoError extends UnprocessableEntityException {
  constructor(readonly motivo: MotivoRecusaAnexo, mensagem: string) {
    super(mensagem);
  }
}

/**
 * Verifica o objeto enviado e o fixa numa chave definitiva. Devolve a URL privada da cópia verificada.
 * Lança AnexoRecusadoError (422) se o conteúdo não confere e ServiceUnavailableException (503) se o storage falhar.
 */
export async function verificarEFixarAnexo(
  storage: DocumentStorage,
  logger: Logger,
  anexo: AnexoAVerificar,
  destinoKey: string,
): Promise<string> {
  const indisponivel = (etapa: string, erro: unknown) => {
    logger.warn(`${etapa} falhou para o anexo ${anexo.id}: ${(erro as Error).message}`);
    return new ServiceUnavailableException(MSG_STORAGE_INDISPONIVEL);
  };

  // Checagem barata primeiro (mensagem clara quando o envio nem aconteceu ou veio cortado).
  let head: { tamanho: number } | undefined;
  try {
    head = await storage.headObject(anexo.url);
  } catch (erro) {
    throw indisponivel('HeadObject', erro);
  }
  if (!head) throw new AnexoRecusadoError('NAO_ENCONTRADO', MSG_ARQUIVO_NAO_ENCONTRADO);
  if (head.tamanho !== anexo.tamanho) throw new AnexoRecusadoError('TAMANHO', MSG_TAMANHO_DIFERE);

  // Copia ANTES de ler: o que é verificado é exatamente o que fica guardado (a cópia não tem URL de envio).
  let definitiva: string;
  try {
    definitiva = await storage.copiarObjeto(anexo.url, destinoKey);
  } catch (erro) {
    throw indisponivel('CopyObject', erro);
  }

  let inspecao;
  try {
    inspecao = await storage.inspecionarObjeto(definitiva, MAX_DOCUMENT_SIZE_BYTES);
  } catch (erro) {
    if (erro instanceof ObjetoMaiorQueOLimiteError) throw new AnexoRecusadoError('TAMANHO', MSG_TAMANHO_DIFERE);
    throw indisponivel('Leitura do objeto', erro);
  }
  if (!inspecao) throw indisponivel('Leitura do objeto', new Error('copia nao encontrada'));
  if (inspecao.tamanho !== anexo.tamanho) throw new AnexoRecusadoError('TAMANHO', MSG_TAMANHO_DIFERE);
  if (inspecao.sha256 !== anexo.hash.toLowerCase()) throw new AnexoRecusadoError('HASH', MSG_HASH_DIFERE);
  if (!formatoConfere(anexo.mimeType, inspecao.inicio)) throw new AnexoRecusadoError('FORMATO', MSG_FORMATO_DIFERE);
  return definitiva;
}

/** Manifesto estável (ordenado por id) dos anexos CONFIRMADOS; `undefined` quando não há anexos (selo antigo intacto). */
export function manifestoAnexos(
  anexos: Array<{ id: string; hash: string; mimeType: string; tamanho: number; lesaoId?: string; confirmadoEm: Date | null }>,
): ItemManifestoAnexo[] | undefined {
  const itens = anexos
    .filter((a) => a.confirmadoEm != null)
    .map((a) => ({ id: a.id, hash: a.hash, mimeType: a.mimeType, tamanho: a.tamanho, ...(a.lesaoId ? { lesaoId: a.lesaoId } : {}) }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return itens.length ? itens : undefined;
}
