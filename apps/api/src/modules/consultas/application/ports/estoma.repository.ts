import { CorrecaoEstoma, Estoma, IdentificacaoEstoma, StatusEstoma } from '../../domain/estoma.entity';

export type NovoEstoma = Omit<Estoma, 'id' | 'criadoEm' | 'atualizadoEm' | 'correcoes' | 'versao' | 'status'>;

export interface MudancaStatusEstoma {
  status: Exclude<StatusEstoma, 'ATIVO'>;
  motivoEncerramento?: string;
  consultaId: string;
  por: string;
  em: Date;
}

export interface EstomaRepository {
  /** Insere com o número informado; o índice único (pacienteId, numero) faz a corrida falhar com E11000. */
  create(data: NovoEstoma): Promise<Estoma>;
  ultimoNumero(clinicaId: string, pacienteId: string): Promise<number>;
  findById(clinicaId: string, id: string): Promise<Estoma | null>;
  listByPaciente(clinicaId: string, pacienteId: string): Promise<Estoma[]>;
  /** Correção versionada: só aplica se a versão gravada for a esperada (senão null). */
  corrigir(clinicaId: string, id: string, versaoEsperada: number, identificacao: IdentificacaoEstoma, correcao: CorrecaoEstoma): Promise<Estoma | null>;
  /** Condicional: só muda estoma ATIVO (senão null). */
  alterarStatus(clinicaId: string, id: string, mudanca: MudancaStatusEstoma): Promise<Estoma | null>;
}
