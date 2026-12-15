// DEMARCAÇÃO PRÉ-OPERATÓRIA (etapa 5d): registro clínico próprio, assinado com selo de integridade (HMAC, mesmo padrão da
// consulta — NÃO é assinatura digital/ICP-Brasil) e travado depois; correção só por adendo. Nada é apagado.
// TODO(legal): competência do enfermeiro para demarcação no Brasil não verificada.
import { ConteudoDemarcacao } from '../../../../../../packages/shared/src/consulta';
import type { ItemManifestoAnexo } from './consulta-enfermagem.entity';

export type { ConteudoDemarcacao };

export enum StatusDemarcacao {
  RASCUNHO = 'RASCUNHO',
  ASSINADA = 'ASSINADA',
}

export interface AssinaturaDemarcacao {
  enfermeiroId: string;
  coren: string;
  dataAssinatura: Date;
  hash: string;
}

export interface Demarcacao {
  id: string;
  clinicaId: string;
  pacienteId: string;
  /** Quem realizou a demarcação (autor do registro). */
  realizadaPor: string;
  status: StatusDemarcacao;
  /** Concorrência otimista do rascunho (salvar e assinar exigem a versão lida). */
  versao: number;
  conteudo: ConteudoDemarcacao;
  assinatura?: AssinaturaDemarcacao;
  /** R2a: fotos confirmadas na hora da assinatura (SHA-256 verificado no servidor). Entra no selo. */
  manifestoAnexos?: ItemManifestoAnexo[];
  auditoriaAssinaturaPendente?: boolean;
  criadoEm: Date;
  atualizadoEm: Date;
}

export interface AdendoDemarcacao {
  id: string;
  demarcacaoId: string;
  clinicaId: string;
  numero: number;
  autorId: string;
  motivo: string;
  texto: string;
  criadoEm: Date;
}

/** Foto de local demarcado. Só imagem, só com consentimento de imagem vigente. Nunca apagada. */
export interface AnexoDemarcacao {
  id: string;
  clinicaId: string;
  demarcacaoId: string;
  pacienteId: string;
  mimeType: 'image/jpeg' | 'image/png';
  tamanho: number;
  hash: string;
  url: string;
  enviadoPor: string;
  confirmadoEm: Date | null;
  /** R2a: SHA-256 recalculado no servidor sobre a cópia definitiva. */
  hashVerificado?: boolean;
  criadoEm: Date;
}
