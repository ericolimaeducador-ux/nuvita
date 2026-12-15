// R2b — central de pendências pós-assinatura.
//
// A assinatura nunca falha por causa do que vem depois dela ("assina primeiro, cobra depois"): a cobrança fica
// PENDENTE_GERACAO, o desfecho de lesões/estomas fica PENDENTE_APLICACAO e a auditoria da assinatura fica pendente.
// Até aqui essas pendências só apareciam abrindo a consulta certa. A central lista, numa tela só, o que ficou para
// trás na clínica, com a ação que resolve cada item (as mesmas rotas idempotentes que já existiam).
//
// Sem conteúdo clínico: só tipo de registro, ids, nome do paciente, data da assinatura, valor da cobrança e o tipo da
// pendência. Quem vê o quê:
//   - ENFERMEIRO: todas as pendências da clínica (consultas e demarcações). Ações: desfecho e auditoria (qualquer
//     enfermeiro da clínica, como nas rotas existentes); cobrança só se for o autor (regra da rota de cobrança).
//   - ADMIN / SUPER_ADMIN: só COBRANÇA (financeiro), com a ação de gerar. Nada de desfecho clínico nem de demarcação.
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Papel } from '../../../../../../packages/shared/src/auth';
import { resolveTenantClinicaId } from '../../../common/tenancy/resolve-clinica-id';
import { AuditEvent } from '../../auth/domain/audit-event.enum';
import { AUDIT_LOG_REPOSITORY } from '../../auth/auth.constants';
import { AuditLogRepository } from '../../auth/application/ports/audit-log.repository';
import { PacientesService } from '../../pacientes/application/pacientes.service';
import { ConsultaEnfermagem, StatusCobrancaConsulta, StatusDesfechoEstomas, StatusDesfechoLesoes } from '../domain/consulta-enfermagem.entity';
import { Demarcacao } from '../domain/demarcacao.entity';
import { CONSULTA_REPOSITORY, DEMARCACAO_REPOSITORY } from '../consultas.constants';
import { ConsultaRepository } from './ports/consulta.repository';
import { DemarcacaoRepository } from './ports/demarcacao.repository';
import { ConsultaRequestContext } from './consultas.service';

export type TipoPendencia = 'COBRANCA' | 'DESFECHO_LESOES' | 'DESFECHO_ESTOMAS' | 'AUDITORIA';

export interface ItemPendencia {
  tipo: 'CONSULTA' | 'DEMARCACAO';
  id: string;
  pacienteId: string;
  /** Nome do paciente (cadastro atual). Ausente se o paciente não foi encontrado. */
  pacienteNome?: string;
  autorId: string;
  /** true quando quem lista é o autor do registro. */
  souAutor: boolean;
  assinadaEm: Date | null;
  pendencias: TipoPendencia[];
  /** Pendências que QUEM LISTA pode resolver daqui (subconjunto de `pendencias`). */
  acoes: TipoPendencia[];
  /** Só para COBRANCA: o valor gravado na assinatura. */
  valorCobrancaCentavos?: number;
}

export interface ResultadoPendencias {
  itens: ItemPendencia[];
  /** true quando há mais pendências que o limite da lista (as mais antigas aparecem primeiro). */
  truncado: boolean;
}

export const LIMITE_PENDENCIAS = 200;

@Injectable()
export class PendenciasService {
  constructor(
    @Inject(CONSULTA_REPOSITORY) private readonly consultas: ConsultaRepository,
    @Inject(DEMARCACAO_REPOSITORY) private readonly demarcacoes: DemarcacaoRepository,
    @Inject(AUDIT_LOG_REPOSITORY) private readonly auditLogs: AuditLogRepository,
    private readonly pacientesService: PacientesService,
  ) {}

  async listar(clinicaIdQuery: string | undefined, context: ConsultaRequestContext): Promise<ResultadoPendencias> {
    const papel = context.user.papel;
    if (papel !== Papel.ENFERMEIRO && papel !== Papel.ADMIN && papel !== Papel.SUPER_ADMIN) {
      throw new ForbiddenException('Sem permissao para ver as pendencias.');
    }
    const enfermeiro = papel === Papel.ENFERMEIRO;
    const clinicaId = resolveTenantClinicaId(context.user, clinicaIdQuery);

    const [consultas, demarcacoes] = await Promise.all([
      this.consultas.listarComPendencia(clinicaId, !enfermeiro, LIMITE_PENDENCIAS + 1),
      enfermeiro ? this.demarcacoes.listarComAuditoriaPendente(clinicaId, LIMITE_PENDENCIAS + 1) : Promise.resolve([] as Demarcacao[]),
    ]);

    const itens: ItemPendencia[] = [
      ...consultas.map((c) => this.itemConsulta(c, context.user.sub, enfermeiro)),
      ...demarcacoes.map((d) => this.itemDemarcacao(d, context.user.sub)),
    ]
      .filter((i) => i.pendencias.length > 0)
      .sort((a, b) => (a.assinadaEm?.getTime() ?? 0) - (b.assinadaEm?.getTime() ?? 0) || (a.id < b.id ? -1 : 1));

    const truncado = itens.length > LIMITE_PENDENCIAS || consultas.length > LIMITE_PENDENCIAS || demarcacoes.length > LIMITE_PENDENCIAS;
    const lista = itens.slice(0, LIMITE_PENDENCIAS);
    const nomes = await this.pacientesService.resumoPorIds(clinicaId, lista.map((i) => i.pacienteId));
    for (const item of lista) {
      const nome = nomes.get(item.pacienteId)?.nome;
      if (nome) item.pacienteNome = nome;
    }

    await this.auditLogs.create({
      event: AuditEvent.PENDENCIAS_POS_ASSINATURA_LISTADAS,
      userId: context.user.sub,
      email: context.user.email,
      ip: context.ip,
      userAgent: context.userAgent,
      metadata: { clinicaId, total: lista.length, truncado },
    });
    return { itens: lista, truncado };
  }

  private itemConsulta(c: ConsultaEnfermagem, usuarioId: string, enfermeiro: boolean): ItemPendencia {
    const souAutor = c.enfermeiroId === usuarioId;
    const todas: TipoPendencia[] = [];
    if (c.cobranca?.status === StatusCobrancaConsulta.PENDENTE_GERACAO) todas.push('COBRANCA');
    if (c.desfechoLesoesStatus === StatusDesfechoLesoes.PENDENTE_APLICACAO) todas.push('DESFECHO_LESOES');
    if (c.desfechoEstomasStatus === StatusDesfechoEstomas.PENDENTE_APLICACAO) todas.push('DESFECHO_ESTOMAS');
    if (c.auditoriaAssinaturaPendente) todas.push('AUDITORIA');
    // ADMIN/SUPER_ADMIN: só o financeiro (nunca a existência de desfecho clínico pendente).
    const pendencias = enfermeiro ? todas : todas.filter((p) => p === 'COBRANCA');
    const acoes = enfermeiro ? pendencias.filter((p) => p !== 'COBRANCA' || souAutor) : pendencias;
    return {
      tipo: 'CONSULTA',
      id: c.id,
      pacienteId: c.pacienteId,
      autorId: c.enfermeiroId,
      souAutor,
      assinadaEm: c.assinatura?.dataAssinatura ?? null,
      pendencias,
      acoes,
      ...(pendencias.includes('COBRANCA') ? { valorCobrancaCentavos: c.cobranca?.valorCentavos ?? 0 } : {}),
    };
  }

  private itemDemarcacao(d: Demarcacao, usuarioId: string): ItemPendencia {
    const pendencias: TipoPendencia[] = d.auditoriaAssinaturaPendente ? ['AUDITORIA'] : [];
    return {
      tipo: 'DEMARCACAO',
      id: d.id,
      pacienteId: d.pacienteId,
      autorId: d.realizadaPor,
      souAutor: d.realizadaPor === usuarioId,
      assinadaEm: d.assinatura?.dataAssinatura ?? null,
      pendencias,
      acoes: pendencias,
    };
  }
}
