import { FinalidadeConsentimento } from '../../../../../../packages/shared/src/consulta';

export { FinalidadeConsentimento };

/**
 * R2e — consentimento do paciente para UMA finalidade, numa versão do termo, com o termo assinado anexado.
 * Nunca é apagado: revogar (decisão do paciente) e substituir (renovação) só encerram.
 */
export interface ConsentimentoPaciente {
  id: string;
  clinicaId: string;
  pacienteId: string;
  finalidade: FinalidadeConsentimento;
  /** Versão do termo que o paciente assinou (VERSOES_TERMO_CONSENTIMENTO). */
  versaoTermo: string;
  obtidoEm: Date;
  registradoPor: string;
  /** Termo assinado (anexo confirmado, SHA-256 verificado no servidor). */
  anexoTermoId: string;
  revogadoEm: Date | null;
  revogadoPor: string | null;
  /** Encerrado por um consentimento novo da mesma finalidade (renovação). */
  substituidoEm: Date | null;
  substituidoPor: string | null;
  criadoEm: Date;
}

/** Termo assinado (foto ou PDF). Mesmo fluxo de integridade da R2a: presign -> PUT -> confirmar (cópia + hash). */
export interface AnexoTermoConsentimento {
  id: string;
  clinicaId: string;
  pacienteId: string;
  url: string;
  hash: string;
  mimeType: string;
  tamanho: number;
  enviadoPor: string;
  confirmadoEm: Date | null;
  hashVerificado?: boolean;
  criadoEm: Date;
}
