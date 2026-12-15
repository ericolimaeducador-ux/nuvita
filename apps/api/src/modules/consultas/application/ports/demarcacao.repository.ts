import { ItemManifestoAnexo } from '../../domain/consulta-enfermagem.entity';
import { AdendoDemarcacao, AnexoDemarcacao, AssinaturaDemarcacao, ConteudoDemarcacao, Demarcacao } from '../../domain/demarcacao.entity';

export type NovaDemarcacao = Pick<Demarcacao, 'clinicaId' | 'pacienteId' | 'realizadaPor' | 'conteudo'>;

export interface DemarcacaoRepository {
  create(data: NovaDemarcacao): Promise<Demarcacao>;
  findById(clinicaId: string, id: string): Promise<Demarcacao | null>;
  listByPaciente(clinicaId: string, pacienteId: string): Promise<Demarcacao[]>;
  /** R2b: demarcações assinadas cuja auditoria da assinatura ficou pendente, mais antigas primeiro. */
  listarComAuditoriaPendente(clinicaId: string, limite: number): Promise<Demarcacao[]>;
  /** Só RASCUNHO, só do autor e só na VERSÃO esperada; incrementa a versão. null = assinada ou alterada em outra tela. */
  updateRascunho(clinicaId: string, id: string, autorId: string, versaoEsperada: number, conteudo: ConteudoDemarcacao): Promise<Demarcacao | null>;
  /** Assinatura condicional (trava): só RASCUNHO do autor NA VERSÃO selada vira ASSINADA. */
  assinar(
    clinicaId: string,
    id: string,
    autorId: string,
    versaoEsperada: number,
    assinatura: AssinaturaDemarcacao,
    manifestoAnexos?: ItemManifestoAnexo[],
  ): Promise<Demarcacao | null>;
  marcarAuditoriaAssinatura(clinicaId: string, id: string, pendente: boolean): Promise<void>;
  listAdendos(clinicaId: string, demarcacaoId: string): Promise<AdendoDemarcacao[]>;
  ultimoNumeroAdendo(clinicaId: string, demarcacaoId: string): Promise<number>;
  createAdendo(data: Omit<AdendoDemarcacao, 'id' | 'criadoEm'>): Promise<AdendoDemarcacao>;
  createAnexo(data: Omit<AnexoDemarcacao, 'id' | 'criadoEm'>): Promise<AnexoDemarcacao>;
  findAnexo(clinicaId: string, demarcacaoId: string, anexoId: string): Promise<AnexoDemarcacao | null>;
  listAnexos(clinicaId: string, demarcacaoId: string): Promise<AnexoDemarcacao[]>;
  /** R2a: grava confirmação + URL da cópia verificada, só se ainda não confirmado (senão devolve null). */
  confirmarAnexo(clinicaId: string, demarcacaoId: string, anexoId: string, dados: { confirmadoEm: Date; url: string }): Promise<AnexoDemarcacao | null>;
}
