import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuthTokenPayload, Papel } from '../../../../../../packages/shared/src/auth';
import {
  AreaModuloAvaliacao,
  AvaliacaoEstoma,
  CAMPOS_IDENTIFICACAO_ESTOMA,
  MedidaEstoma,
  ModuloOstomia,
  codigosProdutoDoModuloOstomia,
  descricaoDemarcado,
  medidaDaAvaliacaoEstoma,
  validarIdentificacaoEstoma,
  validarVinculoDemarcacao,
} from '../../../../../../packages/shared/src/consulta';
import { ClassificacaoArea } from '../../../../../../packages/shared/src/paciente';
import { resolveTenantClinicaId } from '../../../common/tenancy/resolve-clinica-id';
import { AUDIT_LOG_REPOSITORY } from '../../auth/auth.constants';
import { AuditLogRepository } from '../../auth/application/ports/audit-log.repository';
import { AuditEvent } from '../../auth/domain/audit-event.enum';
import { PacientesService } from '../../pacientes/application/pacientes.service';
import { ProdutosService } from '../../produtos/application/produtos.service';
import { CONSULTA_REPOSITORY, DEMARCACAO_REPOSITORY, ESTOMA_REPOSITORY } from '../consultas.constants';
import { ConsultaEnfermagem, IdentificacaoEstomaRegistrada, StatusConsulta } from '../domain/consulta-enfermagem.entity';
import { StatusDemarcacao } from '../domain/demarcacao.entity';
import { Estoma, IdentificacaoEstoma } from '../domain/estoma.entity';
import { CorrigirEstomaDto, CreateEstomaDto, IdentificacaoEstomaDto } from './dto/estoma.dto';
import { PacienteQueryDto } from './dto/lesao.dto';
import { ConsultaRepository } from './ports/consulta.repository';
import { DemarcacaoRepository } from './ports/demarcacao.repository';
import { EstomaRepository } from './ports/estoma.repository';

export interface EstomaRequestContext {
  ip: string;
  userAgent: string;
  user: AuthTokenPayload;
}

export interface EntradaHistoricoEstoma {
  consultaId: string;
  assinadaEm: Date;
  enfermeiroId: string;
  avaliacao: AvaliacaoEstoma;
}

export interface MedidaHistoricoEstoma extends MedidaEstoma {
  consultaId: string;
}

export interface HistoricoEstoma {
  estoma: Estoma;
  avaliacoes: EntradaHistoricoEstoma[];
  /** Medidas com data, em ordem cronológica (só registro: nenhum alerta por diâmetro). */
  medidas: MedidaHistoricoEstoma[];
  /** Dispositivos da avaliação assinada mais recente (só registro; vazio se o estoma não está ATIVO). */
  dispositivosEmUso: NonNullable<AvaliacaoEstoma['dispositivos']>;
  /** Lado a lado "demarcado × local final". */
  demarcacao?: { id: string; data: string; demarcado: string; localFinal?: string; divergeDaDemarcacao?: string; divergenciaDescricao?: string };
}

export interface ResultadoDesfechosEstomas {
  /** Avaliações com desfecho que fecha estoma (REVERTIDO / ENCERRADO). */
  aSerAplicadas: number;
  aplicadas: string[];
  /** Já fechados por esta mesma consulta (reaplicação sem efeito). */
  jaAplicadas: string[];
  /** Fechados por OUTRA consulta: não sobrescritos. */
  conflitos: string[];
  /** Falha de escrita: a consulta fica PENDENTE_APLICACAO. */
  falhas: string[];
}

const TENTATIVAS_NUMERO = 5;

/**
 * Estomas do paciente (etapa 5d). ACESSO (mesma regra da consulta e das lesões): só ENFERMEIRO da clínica lê (leitura por
 * quem não cadastrou é auditada); cadastrar e corrigir: ENFERMEIRO. ADMIN, SECRETARIA e SUPER_ADMIN não acessam.
 * Status do estoma: só muda pela ASSINATURA de uma consulta (desfecho da avaliação), nunca por rota própria.
 */
@Injectable()
export class EstomasService {
  private readonly logger = new Logger(EstomasService.name);

  constructor(
    @Inject(ESTOMA_REPOSITORY) private readonly repo: EstomaRepository,
    @Inject(CONSULTA_REPOSITORY) private readonly consultas: ConsultaRepository,
    @Inject(DEMARCACAO_REPOSITORY) private readonly demarcacoes: DemarcacaoRepository,
    @Inject(AUDIT_LOG_REPOSITORY) private readonly auditLogs: AuditLogRepository,
    private readonly pacientesService: PacientesService,
    private readonly produtosService: ProdutosService,
  ) {}

  // ---------------- cadastro ----------------

  async criar(dto: CreateEstomaDto, context: EstomaRequestContext): Promise<Estoma> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, dto.clinicaId);
    await this.assertPacienteOstomizado(clinicaId, dto.pacienteId);
    const identificacao = this.identificacao(dto);
    const vinculo = {
      ...(dto.demarcacaoId !== undefined ? { demarcacaoId: dto.demarcacaoId } : {}),
      ...(dto.localFinal !== undefined ? { localFinal: dto.localFinal.trim() } : {}),
      ...(dto.divergeDaDemarcacao !== undefined ? { divergeDaDemarcacao: dto.divergeDaDemarcacao } : {}),
      ...(dto.divergenciaDescricao !== undefined ? { divergenciaDescricao: dto.divergenciaDescricao.trim() } : {}),
    };
    const errosVinculo = validarVinculoDemarcacao(vinculo);
    if (errosVinculo.length > 0) throw new BadRequestException(`Dados invalidos do vinculo com a demarcacao (${errosVinculo.join('; ')}).`);
    if (vinculo.demarcacaoId) await this.assertDemarcacaoVinculavel(clinicaId, dto.pacienteId, vinculo.demarcacaoId);

    // Número sequencial sem corrida: o índice único (pacienteId, numero) recusa o mesmo número duas vezes (E11000).
    for (let tentativa = 0; tentativa < TENTATIVAS_NUMERO; tentativa += 1) {
      const numero = (await this.repo.ultimoNumero(clinicaId, dto.pacienteId)) + 1;
      try {
        const estoma = await this.repo.create({
          ...identificacao,
          ...vinculo,
          clinicaId,
          pacienteId: dto.pacienteId,
          numero,
          criadoPor: context.user.sub,
        });
        await this.audit(AuditEvent.ESTOMA_CREATED, context, {
          clinicaId,
          pacienteId: dto.pacienteId,
          estomaId: estoma.id,
          numero,
          tipo: estoma.tipo,
          comDemarcacao: !!vinculo.demarcacaoId,
        });
        return estoma;
      } catch (erro) {
        if ((erro as { code?: number }).code !== 11000) throw erro;
      }
    }
    throw new ConflictException('Muitos cadastros simultaneos de estoma para este paciente. Tente novamente.');
  }

  /** Correção versionada de tipo/permanência/construção/localização/data da cirurgia: nunca sobrescreve sem histórico. */
  async corrigir(id: string, dto: CorrigirEstomaDto, context: EstomaRequestContext): Promise<Estoma> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, dto.clinicaId);
    const atual = await this.obterOuFalhar(clinicaId, id);
    const nova = this.identificacao(dto);
    const anterior = identificacaoDe(atual);
    const campos = CAMPOS_IDENTIFICACAO_ESTOMA.filter((k) => anterior[k] !== nova[k]);
    if (campos.length === 0) throw new BadRequestException('Nada mudou na identificacao do estoma.');
    if (dto.versao !== atual.versao) throw new ConflictException('O estoma foi corrigido por outra pessoa. Recarregue e tente de novo.');

    const corrigido = await this.repo.corrigir(clinicaId, id, dto.versao, nova, {
      em: new Date(),
      por: context.user.sub,
      motivo: dto.motivo.trim(),
      anterior,
    });
    if (!corrigido) throw new ConflictException('O estoma foi corrigido por outra pessoa. Recarregue e tente de novo.');
    await this.audit(AuditEvent.ESTOMA_CORRIGIDO, context, { clinicaId, estomaId: id, pacienteId: atual.pacienteId, campos, versao: corrigido.versao });
    return corrigido;
  }

  // ---------------- leitura ----------------

  async listar(query: PacienteQueryDto, context: EstomaRequestContext): Promise<Estoma[]> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, query.clinicaId);
    await this.assertPacienteDaClinica(clinicaId, query.pacienteId);
    const estomas = ordenarEstomas(await this.repo.listByPaciente(clinicaId, query.pacienteId));
    await this.audit(AuditEvent.ESTOMA_LISTED, context, {
      clinicaId,
      pacienteId: query.pacienteId,
      quantidade: estomas.length,
      deOutrosEnfermeiros: estomas.filter((x) => x.criadoPor !== context.user.sub).length,
    });
    return estomas;
  }

  async obter(id: string, clinicaIdQuery: string | undefined, context: EstomaRequestContext): Promise<Estoma> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, clinicaIdQuery);
    const estoma = await this.obterOuFalhar(clinicaId, id);
    if (estoma.criadoPor !== context.user.sub) {
      await this.audit(AuditEvent.ESTOMA_VIEWED, context, { clinicaId, estomaId: id, pacienteId: estoma.pacienteId, autor: false });
    }
    return estoma;
  }

  /**
   * Histórico (somente leitura): estomas do paciente (ativos primeiro) com a linha do tempo das avaliações feitas em
   * consultas ASSINADAS (rascunho não entra), as medidas com data e os dispositivos em uso.
   */
  async historico(query: PacienteQueryDto, context: EstomaRequestContext): Promise<HistoricoEstoma[]> {
    this.assertEnfermeiro(context.user);
    const clinicaId = resolveTenantClinicaId(context.user, query.clinicaId);
    await this.assertPacienteDaClinica(clinicaId, query.pacienteId);
    const estomas = ordenarEstomas(await this.repo.listByPaciente(clinicaId, query.pacienteId));
    const assinadas = (await this.consultas.listByPaciente(clinicaId, query.pacienteId)).filter((c) => c.status === StatusConsulta.ASSINADA);

    const porEstoma = new Map<string, EntradaHistoricoEstoma[]>(estomas.map((x) => [x.id, []]));
    for (const c of assinadas) {
      for (const av of this.moduloOstomia(c)?.avaliacoes ?? []) {
        porEstoma.get(av.estomaId)?.push({
          consultaId: c.id,
          assinadaEm: c.assinatura?.dataAssinatura ?? c.atualizadoEm,
          enfermeiroId: c.enfermeiroId,
          avaliacao: av,
        });
      }
    }
    const resultado: HistoricoEstoma[] = [];
    for (const estoma of estomas) {
      const avaliacoes = (porEstoma.get(estoma.id) ?? []).sort((a, b) => new Date(a.assinadaEm).getTime() - new Date(b.assinadaEm).getTime());
      const medidas = avaliacoes
        .map((a) => ({ medida: medidaDaAvaliacaoEstoma(a.avaliacao), consultaId: a.consultaId }))
        .filter((x): x is { medida: MedidaEstoma; consultaId: string } => !!x.medida)
        .map((x) => ({ ...x.medida, consultaId: x.consultaId }))
        .sort((a, b) => String(a.dataMedida).localeCompare(String(b.dataMedida)));
      const ultima = [...avaliacoes].reverse().find((a) => (a.avaliacao.dispositivos?.length ?? 0) > 0);
      resultado.push({
        estoma,
        avaliacoes,
        medidas,
        dispositivosEmUso: estoma.status === 'ATIVO' ? ultima?.avaliacao.dispositivos ?? [] : [],
        ...(await this.ladoALado(clinicaId, estoma)),
      });
    }
    await this.audit(AuditEvent.ESTOMA_HISTORICO_VIEWED, context, {
      clinicaId,
      pacienteId: query.pacienteId,
      estomas: estomas.length,
      consultasAssinadas: assinadas.length,
    });
    return resultado;
  }

  // ---------------- módulo OSTOMIA da consulta ----------------

  /**
   * Regras do módulo que dependem dos estomas (a estrutura já foi validada pelo registro): cada estoma avaliado existe,
   * é DESTE paciente e está ATIVO; produtos do catálogo citados nos dispositivos existem.
   */
  async validarModuloDaConsulta(clinicaId: string, pacienteId: string, dados: ModuloOstomia): Promise<ModuloOstomia> {
    await this.estomasAvaliados(clinicaId, pacienteId, dados);
    for (const codigo of codigosProdutoDoModuloOstomia(dados)) {
      if (!(await this.produtosService.buscarPorCodigo(codigo))) throw new BadRequestException('Produto do catalogo nao encontrado em dispositivos.');
    }
    return JSON.parse(JSON.stringify(dados)) as ModuloOstomia;
  }

  /** Na assinatura: os estomas avaliados continuam ativos? (outra consulta pode ter encerrado algum no meio). */
  async assertEstomasAtivosParaAssinar(consulta: ConsultaEnfermagem): Promise<void> {
    const dados = this.moduloOstomia(consulta);
    if (!dados) return;
    try {
      await this.estomasAvaliados(consulta.clinicaId, consulta.pacienteId, dados);
    } catch (erro) {
      if (erro instanceof BadRequestException) throw new ConflictException(`${erro.message} Revise o modulo Ostomia antes de assinar.`);
      throw erro;
    }
  }

  /**
   * Depois da ASSINATURA: aplica EXATAMENTE o desfecho gravado em cada avaliação no estoma (REVERTIDO / ENCERRADO com
   * motivo), com o consultaId gravado. EM_ACOMPANHAMENTO não muda nada. Rascunho nunca chega aqui. Idempotente: estoma já
   * fechado POR ESTA consulta = já aplicado; fechado por OUTRA consulta = conflito (não sobrescreve, auditado).
   */
  async aplicarDesfechos(consulta: ConsultaEnfermagem, context: EstomaRequestContext): Promise<ResultadoDesfechosEstomas> {
    const resultado: ResultadoDesfechosEstomas = { aSerAplicadas: 0, aplicadas: [], jaAplicadas: [], conflitos: [], falhas: [] };
    const dados = this.moduloOstomia(consulta);
    for (const av of dados?.avaliacoes ?? []) {
      const situacao = av.desfecho?.situacao;
      if (situacao !== 'REVERTIDO' && situacao !== 'ENCERRADO') continue;
      resultado.aSerAplicadas += 1;
      const meta = { clinicaId: consulta.clinicaId, consultaId: consulta.id, estomaId: av.estomaId, pacienteId: consulta.pacienteId, para: situacao };
      try {
        const alterado = await this.repo.alterarStatus(consulta.clinicaId, av.estomaId, {
          status: situacao,
          ...(situacao === 'ENCERRADO' ? { motivoEncerramento: av.desfecho?.motivo?.trim() } : {}),
          consultaId: consulta.id,
          por: context.user.sub,
          em: consulta.assinatura?.dataAssinatura ?? new Date(),
        });
        if (alterado) {
          resultado.aplicadas.push(av.estomaId);
          await this.audit(AuditEvent.ESTOMA_STATUS_ALTERADO, context, { ...meta, de: 'ATIVO' });
          continue;
        }
        // Não estava ATIVO: já aplicado por esta consulta (idempotência) ou fechado por outra (conflito).
        const atual = await this.repo.findById(consulta.clinicaId, av.estomaId);
        if (atual && atual.statusConsultaId === consulta.id) {
          resultado.jaAplicadas.push(av.estomaId);
        } else {
          resultado.conflitos.push(av.estomaId);
          await this.audit(AuditEvent.ESTOMA_DESFECHO_CONFLITO, context, {
            ...meta,
            statusAtual: atual?.status ?? null,
            fechadoPorConsultaId: atual?.statusConsultaId ?? null,
          });
        }
      } catch (erro) {
        this.logger.warn(`Desfecho do estoma ${av.estomaId} (consulta ${consulta.id}) nao aplicado: ${(erro as Error).message}`);
        resultado.falhas.push(av.estomaId);
        await this.audit(AuditEvent.ESTOMA_STATUS_NAO_APLICADO, context, meta).catch(() => undefined);
      }
    }
    return resultado;
  }

  /** Cópia da identificação de cada estoma avaliado, para gravar na assinatura (sem campos indefinidos). */
  async identificacoesParaAssinatura(consulta: ConsultaEnfermagem): Promise<IdentificacaoEstomaRegistrada[] | undefined> {
    const avaliacoes = this.moduloOstomia(consulta)?.avaliacoes ?? [];
    if (avaliacoes.length === 0) return undefined;
    const lista: IdentificacaoEstomaRegistrada[] = [];
    for (const av of avaliacoes) {
      const x = await this.repo.findById(consulta.clinicaId, av.estomaId);
      if (!x) throw new ConflictException('Estoma avaliado nao encontrado. Revise o modulo Ostomia antes de assinar.');
      lista.push({
        estomaId: x.id,
        numero: x.numero,
        tipo: x.tipo,
        ...(x.tipoOutra ? { tipoOutra: x.tipoOutra } : {}),
        permanencia: x.permanencia,
        construcao: x.construcao,
        ...(x.construcaoOutra ? { construcaoOutra: x.construcaoOutra } : {}),
        ...(x.dataCirurgia ? { dataCirurgia: x.dataCirurgia } : {}),
        localizacao: x.localizacao,
        versaoCadastro: x.versao,
      });
    }
    return lista;
  }

  // ---------------- internos ----------------

  private moduloOstomia(consulta: ConsultaEnfermagem): ModuloOstomia | undefined {
    return consulta.avaliacao.modulos.find((m) => m.area === AreaModuloAvaliacao.OSTOMIA)?.dados as ModuloOstomia | undefined;
  }

  private async estomasAvaliados(clinicaId: string, pacienteId: string, dados: ModuloOstomia): Promise<Map<string, Estoma>> {
    const mapa = new Map<string, Estoma>();
    for (const av of dados.avaliacoes ?? []) {
      const estoma = await this.repo.findById(clinicaId, av.estomaId);
      if (!estoma || estoma.pacienteId !== pacienteId) throw new BadRequestException('Estoma avaliado nao encontrado para este paciente.');
      if (estoma.status !== 'ATIVO') throw new BadRequestException(`O estoma ${estoma.numero} nao esta ativo.`);
      mapa.set(av.estomaId, estoma);
    }
    return mapa;
  }

  private async ladoALado(clinicaId: string, estoma: Estoma): Promise<Pick<HistoricoEstoma, 'demarcacao'>> {
    if (!estoma.demarcacaoId) return {};
    const d = await this.demarcacoes.findById(clinicaId, estoma.demarcacaoId);
    if (!d) return {};
    return {
      demarcacao: {
        id: d.id,
        data: d.conteudo.data,
        demarcado: descricaoDemarcado(d.conteudo),
        ...(estoma.localFinal ? { localFinal: estoma.localFinal } : {}),
        ...(estoma.divergeDaDemarcacao ? { divergeDaDemarcacao: estoma.divergeDaDemarcacao } : {}),
        ...(estoma.divergenciaDescricao ? { divergenciaDescricao: estoma.divergenciaDescricao } : {}),
      },
    };
  }

  /** A demarcação vinculada é deste paciente, da clínica e já ASSINADA (rascunho ainda pode mudar). */
  private async assertDemarcacaoVinculavel(clinicaId: string, pacienteId: string, demarcacaoId: string): Promise<void> {
    const d = await this.demarcacoes.findById(clinicaId, demarcacaoId);
    if (!d || d.pacienteId !== pacienteId) throw new BadRequestException('Demarcacao nao encontrada para este paciente.');
    if (d.status !== StatusDemarcacao.ASSINADA) throw new BadRequestException('Vincule apenas demarcacao ja assinada.');
  }

  private identificacao(dto: IdentificacaoEstomaDto): IdentificacaoEstoma {
    const id: IdentificacaoEstoma = {
      tipo: dto.tipo,
      ...(dto.tipoOutra !== undefined ? { tipoOutra: dto.tipoOutra.trim() } : {}),
      permanencia: dto.permanencia,
      construcao: dto.construcao,
      ...(dto.construcaoOutra !== undefined ? { construcaoOutra: dto.construcaoOutra.trim() } : {}),
      ...(dto.dataCirurgia !== undefined ? { dataCirurgia: dto.dataCirurgia } : {}),
      localizacao: dto.localizacao?.trim(),
    };
    const erros = validarIdentificacaoEstoma(id);
    if (erros.length > 0) throw new BadRequestException(`Dados invalidos do estoma (${erros.join('; ')}).`);
    return id;
  }

  private async assertPacienteDaClinica(clinicaId: string, pacienteId: string): Promise<void> {
    if ((await this.pacientesService.classificacoesDoPaciente(clinicaId, pacienteId)) === null) {
      throw new NotFoundException('Paciente nao encontrado.');
    }
  }

  /** Cadastrar estoma: paciente da clínica E com classificação OT (ostomias), a mesma que libera o módulo. */
  private async assertPacienteOstomizado(clinicaId: string, pacienteId: string): Promise<void> {
    const classificacoes = await this.pacientesService.classificacoesDoPaciente(clinicaId, pacienteId);
    if (classificacoes === null) throw new NotFoundException('Paciente nao encontrado.');
    if (!classificacoes.includes(ClassificacaoArea.OT)) {
      throw new BadRequestException('Estomas so podem ser cadastrados para paciente com classificacao OT (ostomias).');
    }
  }

  private async obterOuFalhar(clinicaId: string, id: string): Promise<Estoma> {
    const estoma = await this.repo.findById(clinicaId, id);
    if (!estoma) throw new NotFoundException('Estoma nao encontrado.');
    return estoma;
  }

  /** Conteúdo clínico: só ENFERMEIRO (SUPER_ADMIN passa no RolesGuard, mas não lê conteúdo clínico). */
  private assertEnfermeiro(user: AuthTokenPayload): void {
    if (user.papel !== Papel.ENFERMEIRO) throw new ForbiddenException('Somente enfermeiros acessam os estomas do paciente.');
  }

  private async audit(event: AuditEvent, context: EstomaRequestContext, metadata: Record<string, unknown>): Promise<void> {
    await this.auditLogs.create({ event, userId: context.user.sub, email: context.user.email, ip: context.ip, userAgent: context.userAgent, metadata });
  }
}

function identificacaoDe(e: Estoma): IdentificacaoEstoma {
  return {
    tipo: e.tipo,
    ...(e.tipoOutra ? { tipoOutra: e.tipoOutra } : {}),
    permanencia: e.permanencia,
    construcao: e.construcao,
    ...(e.construcaoOutra ? { construcaoOutra: e.construcaoOutra } : {}),
    ...(e.dataCirurgia ? { dataCirurgia: e.dataCirurgia } : {}),
    localizacao: e.localizacao,
  };
}

/** Ativos primeiro; dentro de cada grupo, pelo número. */
function ordenarEstomas(estomas: Estoma[]): Estoma[] {
  return [...estomas].sort((a, b) => Number(a.status !== 'ATIVO') - Number(b.status !== 'ATIVO') || a.numero - b.numero);
}
