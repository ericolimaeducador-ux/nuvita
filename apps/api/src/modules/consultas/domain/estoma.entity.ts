// ESTOMAS do paciente (etapa 5d). Nada é apagado fisicamente: o estoma muda de status só pela assinatura de uma consulta
// (desfecho da avaliação, com consultaId gravado); correções de identificação são versionadas (histórico com autor, data,
// motivo e valores anteriores) — mesmo padrão das lesões (5c).
import {
  DivergenciaDemarcacao,
  IdentificacaoEstoma,
  StatusEstoma,
} from '../../../../../../packages/shared/src/consulta';

export type { DivergenciaDemarcacao, IdentificacaoEstoma, StatusEstoma };

export interface CorrecaoEstoma {
  em: Date;
  por: string;
  motivo: string;
  /** Valores ANTES da correção (o atual fica no próprio estoma). */
  anterior: IdentificacaoEstoma;
}

export interface Estoma extends IdentificacaoEstoma {
  id: string;
  clinicaId: string;
  pacienteId: string;
  /** Sequencial por paciente: 1, 2, 3… (índice único pacienteId+numero, retry em E11000). */
  numero: number;
  status: StatusEstoma;
  /** Só em ENCERRADO (vem do desfecho da avaliação). */
  motivoEncerramento?: string;
  /** Consulta ASSINADA cujo desfecho mudou o status. */
  statusConsultaId?: string;
  statusAlteradoEm?: Date;
  statusAlteradoPor?: string;
  /** Vínculo com a demarcação pré-operatória (opcional). */
  demarcacaoId?: string;
  localFinal?: string;
  divergeDaDemarcacao?: DivergenciaDemarcacao;
  divergenciaDescricao?: string;
  correcoes: CorrecaoEstoma[];
  /** Controle otimista das correções. */
  versao: number;
  criadoPor: string;
  criadoEm: Date;
  atualizadoEm: Date;
}
