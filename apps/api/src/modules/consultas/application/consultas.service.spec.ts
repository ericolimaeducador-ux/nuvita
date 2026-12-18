import 'reflect-metadata';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { IsInt, IsString, Min } from 'class-validator';
import { validate } from 'class-validator';
import { AuthTokenPayload, Papel } from '../../../../../../packages/shared/src/auth';
import { AppConfigService } from '../../../common/security/config.service';
import { AuditLogRepository } from '../../auth/application/ports/audit-log.repository';
import { UserRepository } from '../../auth/application/ports/user.repository';
import { AuditEvent } from '../../auth/domain/audit-event.enum';
import { CobrancasService } from '../../cobrancas/application/cobrancas.service';
import { CobrancaRepository } from '../../cobrancas/application/ports/cobranca.repository';
import { FinanceiroConfigRepository } from '../../cobrancas/application/ports/financeiro-config.repository';
import { Cobranca } from '../../cobrancas/domain/cobranca.entity';
import { NotificacoesService } from '../../notificacoes/application/notificacoes.service';
import { PacientesService } from '../../pacientes/application/pacientes.service';
import {
  AdendoConsulta,
  AnexoConsulta,
  AreaModuloAvaliacao,
  ConsultaEnfermagem,
  OrigemDiagnostico,
  PadraoImplementacao,
  StatusCobrancaConsulta,
  StatusConsulta,
  StatusDesfechoEstomas,
  StatusDesfechoLesoes,
} from '../domain/consulta-enfermagem.entity';
import { ModulosAvaliacaoRegistry } from '../domain/modulos-avaliacao.registry';
import {
  VALIDADORES_MODULO,
  alertasModuloIU,
  alertasModuloIncontinenciaAnal,
  modulosDisponiveis,
  validarModuloIU,
  validarModuloIncontinenciaAnal,
  AVISOS_OSTOMIA,
  COMPLICACOES_ESTOMA,
  textoDiasDesdeCirurgia,
  validarModuloOstomia,
  validarVinculoDemarcacao,
} from '../../../../../../packages/shared/src/consulta';
import { ClassificacaoArea } from '../../../../../../packages/shared/src/paciente';
import { ItemCompletude, SituacaoFalta, itensFaltantes, validarMarcacoesFalta } from '../../../../../../packages/shared/src/consulta/completude';
import { MAX_DOCUMENT_SIZE_BYTES } from '../../documentos/documentos.constants';
import { ConsultaMongoRepository } from '../infrastructure/mongo/consulta-mongo.repository';
import { ConsultasController } from '../presentation/consultas.controller';
import { ConsultaRequestContext, ConsultasService } from './consultas.service';
import { formatoConfere, manifestoAnexos } from './integridade-anexo';
import { ObjetoMaiorQueOLimiteError } from '../../documentos/application/ports/document-storage';
import { ConsultaRepository } from './ports/consulta.repository';
import { LesaoRepository } from './ports/lesao.repository';
import { LesoesService } from './lesoes.service';
import { CorrigirLesaoDto, CreateLesaoDto } from './dto/lesao.dto';
import { LesoesController } from '../presentation/lesoes.controller';
import { ConsentimentosPacienteController } from '../presentation/consentimentos-paciente.controller';
import { ConsentimentosPacienteService } from './consentimentos-paciente.service';
import { ConsentimentoPacienteRepository } from './ports/consentimento-paciente.repository';
import { ConsentimentoPacienteMongoRepository } from '../infrastructure/mongo/consentimento-paciente-mongo.repository';
import { AnexoTermoConsentimento, ConsentimentoPaciente } from '../domain/consentimento-paciente.entity';
import {
  FinalidadeConsentimento,
  VERSOES_TERMO_CONSENTIMENTO,
  type VersaoTermoConsentimento,
  situacaoConsentimento,
  versaoVigenteTermo,
} from '../../../../../../packages/shared/src/consulta/consentimentos';
import { LesaoMongoRepository } from '../infrastructure/mongo/lesao-mongo.repository';
import { ConsentimentoImagem, Lesao } from '../domain/lesao.entity';
import { Estoma } from '../domain/estoma.entity';
import { Demarcacao } from '../domain/demarcacao.entity';
import { EstomaRepository } from './ports/estoma.repository';
import { DemarcacaoRepository } from './ports/demarcacao.repository';
import { EstomasService } from './estomas.service';
import { EstomasController } from '../presentation/estomas.controller';
import { EstomaMongoRepository } from '../infrastructure/mongo/estoma-mongo.repository';
import { CorrigirEstomaDto, CreateEstomaDto } from './dto/estoma.dto';
import { ProdutosService } from '../../produtos/application/produtos.service';
import { AssinarConsultaDto, CreateAdendoConsultaDto, CreateConsultaDto, DiagnosticoDto, PresignAnexoConsultaDto, UpdateConsultaDto } from './dto/consulta.dto';

const PACIENTE = '65f000000000000000000001';
const CLINICA = 'clinica-1';

function usuario(papel: Papel, sub = 'enf-autor', clinicaId: string = CLINICA): AuthTokenPayload {
  return { sub, email: `${sub}@nuvita.test`, papel, clinicaId, jti: 'jti', typ: 'access' as const };
}
const ctx = (user: AuthTokenPayload): ConsultaRequestContext => ({ ip: '127.0.0.1', userAgent: 'jest', user });
const AUTOR = ctx(usuario(Papel.ENFERMEIRO));
const COLEGA = ctx(usuario(Papel.ENFERMEIRO, 'enf-colega'));

/** Repositório de consultas em memória com as MESMAS condições dos updates do Mongo (trava pós-assinatura). */
function consultasEmMemoria() {
  const consultas: ConsultaEnfermagem[] = [];
  const adendos: AdendoConsulta[] = [];
  const anexos: AnexoConsulta[] = [];
  let seq = 0;
  const repo: ConsultaRepository & { forcarCorridaAdendo?: number; aoAssinar?: () => Promise<void> } = {
    async create(data) {
      const c = { ...data, id: `c${++seq}`, versao: 1, criadoEm: new Date(), atualizadoEm: new Date() } as ConsultaEnfermagem;
      consultas.push(c);
      return { ...c };
    },
    async findById(clinicaId, id) {
      const c = consultas.find((x) => x.id === id && x.clinicaId === clinicaId);
      return c ? { ...c } : null;
    },
    async listByPaciente(clinicaId, pacienteId) {
      return consultas.filter((c) => c.clinicaId === clinicaId && c.pacienteId === pacienteId).map((c) => ({ ...c }));
    },
    async listarComPendencia(clinicaId, apenasCobranca, limite) {
      const cobranca = (c: ConsultaEnfermagem) => c.cobranca?.status === StatusCobrancaConsulta.PENDENTE_GERACAO;
      return consultas
        .filter((c) => c.clinicaId === clinicaId && c.status === StatusConsulta.ASSINADA)
        .filter((c) =>
          apenasCobranca
            ? cobranca(c)
            : cobranca(c) || c.desfechoLesoesStatus === 'PENDENTE_APLICACAO' || c.desfechoEstomasStatus === 'PENDENTE_APLICACAO' || c.auditoriaAssinaturaPendente === true,
        )
        .sort((a, b) => (a.assinatura?.dataAssinatura.getTime() ?? 0) - (b.assinatura?.dataAssinatura.getTime() ?? 0))
        .slice(0, limite)
        .map((c) => ({ ...c }));
    },
    async updateRascunho(clinicaId, id, autorId, versao, conteudo) {
      const c = consultas.find((x) => x.id === id && x.clinicaId === clinicaId && x.enfermeiroId === autorId && x.status === StatusConsulta.RASCUNHO && x.versao === versao);
      if (!c) return null;
      Object.assign(c, conteudo, { versao: versao + 1 });
      return { ...c };
    },
    async marcarAuditoriaAssinatura(clinicaId, id, pendente) {
      const c = consultas.find((x) => x.id === id && x.clinicaId === clinicaId && x.status === StatusConsulta.ASSINADA);
      if (!c) return;
      if (pendente) c.auditoriaAssinaturaPendente = true;
      else delete c.auditoriaAssinaturaPendente;
    },
    async assinar(clinicaId, id, autorId, versao, assinatura, cobranca, identificacoesLesoes, identificacoesEstomas, manifestoAnexos, completude) {
      // R1: simula outra tela salvando ENTRE a leitura e a gravação condicional da assinatura.
      if (repo.aoAssinar) { const f = repo.aoAssinar; repo.aoAssinar = undefined; await f(); }
      const c = consultas.find((x) => x.id === id && x.clinicaId === clinicaId && x.enfermeiroId === autorId && x.status === StatusConsulta.RASCUNHO && x.versao === versao);
      if (!c) return null;
      Object.assign(c, { status: StatusConsulta.ASSINADA, assinatura, cobranca, ...(identificacoesLesoes ? { identificacoesLesoes } : {}), ...(identificacoesEstomas ? { identificacoesEstomas } : {}), ...(manifestoAnexos ? { manifestoAnexos } : {}), ...(completude ? { completude } : {}) });
      return { ...c };
    },
    async atualizarCobranca(clinicaId, id, cobranca) {
      const c = consultas.find((x) => x.id === id && x.clinicaId === clinicaId && x.status === StatusConsulta.ASSINADA);
      if (!c) return null;
      c.cobranca = cobranca;
      return { ...c };
    },
    async atualizarDesfechoLesoes(clinicaId, id, status) {
      const c = consultas.find((x) => x.id === id && x.clinicaId === clinicaId && x.status === StatusConsulta.ASSINADA);
      if (!c) return null;
      c.desfechoLesoesStatus = status;
      return { ...c };
    },
    async atualizarDesfechoEstomas(clinicaId, id, status) {
      const c = consultas.find((x) => x.id === id && x.clinicaId === clinicaId && x.status === StatusConsulta.ASSINADA);
      if (!c) return null;
      c.desfechoEstomasStatus = status;
      return { ...c };
    },
    async listAdendos(clinicaId, consultaId) {
      return adendos.filter((a) => a.clinicaId === clinicaId && a.consultaId === consultaId).sort((a, b) => a.numero - b.numero);
    },
    async ultimoNumeroAdendo(clinicaId, consultaId) {
      // Simula uma leitura "atrasada" (corrida): devolve um número já usado nas primeiras N chamadas.
      if (repo.forcarCorridaAdendo && repo.forcarCorridaAdendo-- > 0) return 0;
      return Math.max(0, ...adendos.filter((a) => a.clinicaId === clinicaId && a.consultaId === consultaId).map((a) => a.numero));
    },
    async createAnexo(data) {
      const a = { ...data, id: `65f0000000000000000a${String(anexos.length + 1).padStart(4, '0')}`, criadoEm: new Date() } as AnexoConsulta;
      anexos.push(a);
      return { ...a };
    },
    async findAnexo(clinicaId, consultaId, anexoId) {
      const a = anexos.find((x) => x.id === anexoId && x.clinicaId === clinicaId && x.consultaId === consultaId);
      return a ? { ...a } : null;
    },
    async listAnexos(clinicaId, consultaId) {
      return anexos.filter((x) => x.clinicaId === clinicaId && x.consultaId === consultaId).map((x) => ({ ...x }));
    },
    async confirmarAnexo(clinicaId, consultaId, anexoId, dados) {
      const a = anexos.find((x) => x.id === anexoId && x.clinicaId === clinicaId && x.consultaId === consultaId && x.confirmadoEm == null);
      if (!a) return null;
      Object.assign(a, { confirmadoEm: dados.confirmadoEm, url: dados.url, hashVerificado: true });
      return { ...a };
    },
    async createAdendo(data) {
      if (adendos.some((a) => a.consultaId === data.consultaId && a.numero === data.numero)) throw Object.assign(new Error('dup'), { code: 11000 });
      const a = { ...data, id: `a${adendos.length + 1}`, criadoEm: new Date() };
      adendos.push(a);
      return a;
    },
  };
  return { repo, consultas, adendos, anexos };
}

/** Lesões e consentimentos em memória com as MESMAS condições do Mongo (status só de ABERTA; versão; índice único). */
function lesoesEmMemoria() {
  const lesoes: Lesao[] = [];
  const consentimentos: ConsentimentoImagem[] = [];
  let seq = 0;
  const repo: LesaoRepository & { forcarCorridaNumero?: number; falharAlterarStatus?: number } = {
    async create(data) {
      if (lesoes.some((l) => l.pacienteId === data.pacienteId && l.numero === data.numero)) throw Object.assign(new Error('dup'), { code: 11000 });
      const l = { ...data, id: `65f00000000000000000b${String(++seq).padStart(3, '0')}`, status: 'ABERTA', correcoes: [], versao: 1, criadaEm: new Date(), atualizadaEm: new Date() } as Lesao;
      lesoes.push(l);
      return { ...l };
    },
    async ultimoNumero(clinicaId, pacienteId) {
      if (repo.forcarCorridaNumero && repo.forcarCorridaNumero-- > 0) return 0;
      return Math.max(0, ...lesoes.filter((l) => l.clinicaId === clinicaId && l.pacienteId === pacienteId).map((l) => l.numero));
    },
    async findById(clinicaId, id) {
      const l = lesoes.find((x) => x.id === id && x.clinicaId === clinicaId);
      return l ? { ...l } : null;
    },
    async listByPaciente(clinicaId, pacienteId) {
      return lesoes.filter((l) => l.clinicaId === clinicaId && l.pacienteId === pacienteId).map((l) => ({ ...l }));
    },
    async corrigir(clinicaId, id, versao, identificacao, correcao) {
      const l = lesoes.find((x) => x.id === id && x.clinicaId === clinicaId && x.versao === versao);
      if (!l) return null;
      delete l.subtipoUmidade;
      delete l.etiologiaOutra;
      Object.assign(l, identificacao, { versao: l.versao + 1, correcoes: [...l.correcoes, correcao] });
      return { ...l };
    },
    async alterarStatus(clinicaId, id, m) {
      if (repo.falharAlterarStatus && repo.falharAlterarStatus-- > 0) throw new Error('mongo indisponivel');
      const l = lesoes.find((x) => x.id === id && x.clinicaId === clinicaId && x.status === 'ABERTA');
      if (!l) return null;
      Object.assign(l, { status: m.status, motivoEncerramento: m.motivoEncerramento, statusConsultaId: m.consultaId, statusAlteradoPor: m.por, statusAlteradoEm: m.em });
      return { ...l };
    },
  };
  return { repo, lesoes, consentimentos };
}

/** Estomas em memória com as MESMAS condições do Mongo (status só de ATIVO; versão; índice único pacienteId+numero). */
export function estomasEmMemoria() {
  const estomas: Estoma[] = [];
  let seq = 0;
  const repo: EstomaRepository & { forcarCorridaNumero?: number; falharAlterarStatus?: number } = {
    async create(data) {
      if (estomas.some((e) => e.pacienteId === data.pacienteId && e.numero === data.numero)) throw Object.assign(new Error('dup'), { code: 11000 });
      const e = { ...data, id: `65f00000000000000000d${String(++seq).padStart(3, '0')}`, status: 'ATIVO', correcoes: [], versao: 1, criadoEm: new Date(), atualizadoEm: new Date() } as Estoma;
      estomas.push(e);
      return { ...e };
    },
    async ultimoNumero(clinicaId, pacienteId) {
      if (repo.forcarCorridaNumero && repo.forcarCorridaNumero-- > 0) return 0;
      return Math.max(0, ...estomas.filter((e) => e.clinicaId === clinicaId && e.pacienteId === pacienteId).map((e) => e.numero));
    },
    async findById(clinicaId, id) {
      const e = estomas.find((x) => x.id === id && x.clinicaId === clinicaId);
      return e ? { ...e } : null;
    },
    async listByPaciente(clinicaId, pacienteId) {
      return estomas.filter((e) => e.clinicaId === clinicaId && e.pacienteId === pacienteId).map((e) => ({ ...e }));
    },
    async corrigir(clinicaId, id, versao, identificacao, correcao) {
      const e = estomas.find((x) => x.id === id && x.clinicaId === clinicaId && x.versao === versao);
      if (!e) return null;
      delete e.tipoOutra;
      delete e.construcaoOutra;
      delete e.dataCirurgia;
      Object.assign(e, identificacao, { versao: e.versao + 1, correcoes: [...e.correcoes, correcao] });
      return { ...e };
    },
    async alterarStatus(clinicaId, id, m) {
      if (repo.falharAlterarStatus && repo.falharAlterarStatus-- > 0) throw new Error('mongo indisponivel');
      const e = estomas.find((x) => x.id === id && x.clinicaId === clinicaId && x.status === 'ATIVO');
      if (!e) return null;
      Object.assign(e, { status: m.status, motivoEncerramento: m.motivoEncerramento, statusConsultaId: m.consultaId, statusAlteradoPor: m.por, statusAlteradoEm: m.em });
      return { ...e };
    },
  };
  return { repo, estomas };
}

/** Demarcações em memória: só o necessário para vincular ao estoma (leitura por id). */
function demarcacoesParaVinculo() {
  const lista: Demarcacao[] = [];
  const repo = { async findById(clinicaId: string, id: string) { return lista.find((d) => d.id === id && d.clinicaId === clinicaId) ?? null; } } as unknown as DemarcacaoRepository;
  return { repo, lista };
}

/** Cobranças em memória com o índice único parcial de consultaId. */
function cobrancasEmMemoria() {
  const cobrancas: Cobranca[] = [];
  const repo = {
    falharCreate: 0,
    async create(data: Omit<Cobranca, 'id' | 'criadoEm' | 'atualizadoEm'>) {
      if (repo.falharCreate > 0) { repo.falharCreate -= 1; throw new Error('mongo indisponivel'); }
      if (data.consultaId && cobrancas.some((c) => c.consultaId === data.consultaId)) throw Object.assign(new Error('dup'), { code: 11000 });
      const c = { ...data, id: `cob${cobrancas.length + 1}`, criadoEm: new Date(), atualizadoEm: new Date() } as Cobranca;
      cobrancas.push(c);
      return c;
    },
    async findByConsultaId(clinicaId: string, consultaId: string) {
      return cobrancas.find((c) => c.clinicaId === clinicaId && c.consultaId === consultaId) ?? null;
    },
  };
  return { repo, cobrancas };
}

/** R2e: consentimentos por finalidade em memória, com as mesmas condições do Mongo (um aberto por finalidade). */
function consentimentosPacienteEmMemoria() {
  const lista: ConsentimentoPaciente[] = [];
  const anexos: AnexoTermoConsentimento[] = [];
  const aberto = (c: ConsentimentoPaciente) => c.revogadoEm == null && c.substituidoEm == null;
  const repo: ConsentimentoPacienteRepository = {
    async criar(data, substituir) {
      if (substituir) {
        const velho = lista.find((c) => c.id === substituir.id && aberto(c));
        if (!velho) throw Object.assign(new Error('encerrado'), { code: 11000 });
        Object.assign(velho, { substituidoEm: substituir.em, substituidoPor: substituir.por });
      }
      if (lista.some((c) => c.clinicaId === data.clinicaId && c.pacienteId === data.pacienteId && c.finalidade === data.finalidade && aberto(c))) {
        throw Object.assign(new Error('dup'), { code: 11000 });
      }
      const c: ConsentimentoPaciente = { ...data, id: `65f00000000000000c0n${String(lista.length + 1).padStart(4, '0')}`, revogadoEm: null, revogadoPor: null, substituidoEm: null, substituidoPor: null, criadoEm: new Date() };
      lista.push(c);
      return { ...c };
    },
    async aberto(clinicaId, pacienteId, finalidade) {
      return [...lista].reverse().find((c) => c.clinicaId === clinicaId && c.pacienteId === pacienteId && c.finalidade === finalidade && aberto(c)) ?? null;
    },
    async listar(clinicaId, pacienteId) {
      return lista.filter((c) => c.clinicaId === clinicaId && c.pacienteId === pacienteId).reverse().map((c) => ({ ...c }));
    },
    async findById(clinicaId, id) {
      return lista.find((c) => c.clinicaId === clinicaId && c.id === id) ?? null;
    },
    async revogar(clinicaId, id, por, em) {
      const c = lista.find((x) => x.id === id && x.clinicaId === clinicaId && aberto(x));
      if (!c) return null;
      Object.assign(c, { revogadoEm: em, revogadoPor: por });
      return { ...c };
    },
    async criarAnexo(data) {
      const a: AnexoTermoConsentimento = { ...data, id: `65f00000000000000a7e${String(anexos.length + 1).padStart(4, '0')}`, confirmadoEm: null, criadoEm: new Date() };
      anexos.push(a);
      return { ...a };
    },
    async findAnexo(clinicaId, id) {
      return anexos.find((a) => a.clinicaId === clinicaId && a.id === id) ?? null;
    },
    async confirmarAnexo(clinicaId, id, dados) {
      const a = anexos.find((x) => x.clinicaId === clinicaId && x.id === id && x.confirmadoEm == null);
      if (!a) return null;
      Object.assign(a, { confirmadoEm: dados.confirmadoEm, url: dados.url, hashVerificado: true });
      return { ...a };
    },
  };
  return { repo, lista, anexos };
}

function montar(opts: { coren?: string | null; valorPadrao?: number; modulos?: ModulosAvaliacaoRegistry; pacienteExiste?: boolean; classificacoes?: string[]; storage?: Record<string, jest.Mock> } = {}) {
  const c = consultasEmMemoria();
  const cob = cobrancasEmMemoria();
  const auditCreate = jest.fn().mockResolvedValue(undefined);
  const pacientes = {
    resumoPorIds: jest.fn().mockImplementation((clinicaId: string, ids: string[]) =>
      Promise.resolve(opts.pacienteExiste === false || clinicaId !== CLINICA ? new Map() : new Map(ids.map((id) => [id, { nome: 'Maria' }])))),
    classificacoesDoPaciente: jest.fn().mockImplementation((clinicaId: string) => Promise.resolve(clinicaId === CLINICA ? opts.classificacoes ?? ['IU'] : null)),
  };
  const configRepo = {
    findByClinica: jest.fn().mockResolvedValue(opts.valorPadrao !== undefined ? { clinicaId: CLINICA, valorConsultaCentavos: opts.valorPadrao } : null),
  };
  const cobrancasService = new CobrancasService(
    cob.repo as unknown as CobrancaRepository,
    configRepo as unknown as FinanceiroConfigRepository,
    { create: auditCreate } as unknown as AuditLogRepository,
    pacientes as unknown as PacientesService,
    {} as NotificacoesService,
  );
  const users = { findById: jest.fn().mockResolvedValue(opts.coren === null ? { coren: '' } : { coren: opts.coren ?? 'COREN-SP 123' }) };
  const les = lesoesEmMemoria();
  const storage = opts.storage ?? storageFake();
  const cons = consentimentosPacienteEmMemoria();
  const consentimentosService = new ConsentimentosPacienteService(
    cons.repo,
    storage as never,
    { create: auditCreate } as unknown as AuditLogRepository,
    pacientes as unknown as PacientesService,
  );
  const produtos = { buscarPorCodigo: jest.fn().mockImplementation((codigo: number) => Promise.resolve(codigo === 101 ? { codigo: 101 } : null)) };
  const lesoesService = new LesoesService(
    les.repo,
    c.repo,
    { create: auditCreate } as unknown as AuditLogRepository,
    pacientes as unknown as PacientesService,
    produtos as unknown as ProdutosService,
    consentimentosService,
  );
  const est = estomasEmMemoria();
  const dem = demarcacoesParaVinculo();
  const estomasService = new EstomasService(
    est.repo,
    c.repo,
    dem.repo,
    { create: auditCreate } as unknown as AuditLogRepository,
    pacientes as unknown as PacientesService,
    produtos as unknown as ProdutosService,
  );
  const service = new ConsultasService(
    c.repo,
    { create: auditCreate } as unknown as AuditLogRepository,
    users as unknown as UserRepository,
    { getConfig: () => ({ prontuarioSignatureSecret: 'segredo-de-teste' }) } as unknown as AppConfigService,
    pacientes as unknown as PacientesService,
    cobrancasService,
    opts.modulos ?? new ModulosAvaliacaoRegistry([]),
    storage as never,
    lesoesService,
    estomasService,
  );
  const eventos = () => auditCreate.mock.calls.map((x) => x[0].event);
  return { service, lesoesService, estomasService, consentimentosService, cons, les, est, dem, c, cob, auditCreate, eventos, pacientes };
}

/** Salva/assina com a versão GRAVADA (o que a tela faria depois de ler a consulta). */
type Montado = {
  service: ConsultasService;
  c: { consultas: ConsultaEnfermagem[] };
  pacientes: { classificacoesDoPaciente: (clinicaId: string, pacienteId: string) => Promise<ClassificacaoArea[] | null> };
};
const versaoDe = (m: Montado, id: string) => m.c.consultas.find((x) => x.id === id)?.versao ?? 1;
function salvarAtual(m: Montado, id: string, dto: object, quem: ConsultaRequestContext) {
  return m.service.atualizarRascunho(id, { ...dto, versao: versaoDe(m, id) } as UpdateConsultaDto, quem);
}
// R2d: como a tela faz, marca como "não se aplica" todo item-chave vazio — a menos que o teste mande `completude`.
async function assinarAtual(
  m: Montado,
  id: string,
  dto: Pick<AssinarConsultaDto, 'cobranca'> & { completude?: unknown[] },
  clinicaId: string | undefined,
  quem: ConsultaRequestContext,
) {
  const atual = m.c.consultas.find((x) => x.id === id);
  const classificacoes = atual ? await m.pacientes.classificacoesDoPaciente(atual.clinicaId, atual.pacienteId) : null;
  const completude =
    'completude' in dto ? dto.completude : atual ? itensFaltantes(atual, classificacoes).map((item) => ({ item, situacao: SituacaoFalta.NAO_SE_APLICA })) : undefined;
  return m.service.assinar(id, { ...dto, completude, versao: versaoDe(m, id) } as AssinarConsultaDto, clinicaId, quem);
}

// R2a: bytes iniciais de cada formato (o fake de storage devolve o "arquivo honesto" que foi presignado).
const MAGIC: Record<string, Buffer> = {
  'application/pdf': Buffer.from('%PDF-1.7'),
  'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/jpeg': Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
};
type EnvioFake = { sha256: string; tamanho: number; inicio: Buffer };
function storageFake() {
  const envios = new Map<string, EnvioFake>();
  return {
    createUploadUrl: jest.fn().mockImplementation(({ key, hash, tamanho, mimeType }: { key: string; hash: string; tamanho: number; mimeType: string }) => {
      envios.set(`s3://bucket/${key}`, { sha256: hash, tamanho, inicio: MAGIC[mimeType] });
      return Promise.resolve({ uploadUrl: `https://r2/put/${key}`, privateUrl: `s3://bucket/${key}`, expiresInSeconds: 600 });
    }),
    headObject: jest.fn().mockResolvedValue({ tamanho: 1234, mimeType: 'image/png' }),
    // R2a: cópia definitiva + leitura dos bytes (padrão: confere com o presign dos testes).
    copiarObjeto: jest.fn().mockImplementation((origem: string, destino: string) => {
      envios.set(`s3://bucket/${destino}`, envios.get(origem)!);
      return Promise.resolve(`s3://bucket/${destino}`);
    }),
    inspecionarObjeto: jest.fn().mockImplementation((url: string) => Promise.resolve(envios.get(url))),
    createReadUrl: jest.fn().mockResolvedValue('https://r2/get/assinada'),
  };
}

const dtoBase = (over: Partial<CreateConsultaDto> = {}): CreateConsultaDto => ({
  pacienteId: PACIENTE,
  avaliacao: { dadosSubjetivos: 'relato sigiloso do paciente', dadosObjetivos: 'exame' },
  diagnosticos: [{ texto: 'texto livre do enfermeiro', origem: OrigemDiagnostico.MANUAL }],
  ...over,
});

async function criarEAssinar(m: ReturnType<typeof montar>, cobranca: { incluidaEmPacote: boolean; valorCentavos?: number }) {
  const consulta = await m.service.criar(dtoBase(), AUTOR);
  const assinada = await assinarAtual(m, consulta.id, { cobranca }, undefined, AUTOR);
  return { consulta, assinada };
}

describe('ConsultasService — criação, rascunho e trava pós-assinatura', () => {
  it('cria RASCUNHO com a clínica do token, o autor e as etapas vazias completadas; audita sem conteúdo clínico', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);

    expect(c).toMatchObject({ clinicaId: CLINICA, enfermeiroId: 'enf-autor', status: StatusConsulta.RASCUNHO });
    expect(c.avaliacao.modulos).toEqual([]);
    expect(c.planejamento.prescricaoEnfermagem).toEqual([]);
    expect(c.implementacao.registros).toEqual([]);
    const chamada = m.auditCreate.mock.calls[0][0];
    expect(chamada.event).toBe(AuditEvent.CONSULTA_ENFERMAGEM_CREATED);
    expect(JSON.stringify(chamada)).not.toMatch(/sigiloso|texto livre/);
  });

  it('editar rascunho substitui só as etapas enviadas; registros de implementação levam o autor', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    const r = await salvarAtual(m, 
      c.id,
      { evolucao: { texto: 'melhora' }, implementacao: { registros: [{ padrao: PadraoImplementacao.AUTONOMO, descricao: 'curativo' }] } },
      AUTOR,
    );
    expect(r.evolucao.texto).toBe('melhora');
    expect(r.avaliacao.dadosSubjetivos).toBe('relato sigiloso do paciente');
    expect(r.implementacao.registros[0]).toMatchObject({ padrao: 'AUTONOMO', registradoPor: 'enf-autor' });
    expect(r.implementacao.registros[0].registradoEm).toBeInstanceOf(Date);
  });

  it('TRAVA: depois de assinada, editar dá 409 e o conteúdo não muda', async () => {
    const m = montar();
    const { consulta } = await criarEAssinar(m, { incluidaEmPacote: true });

    await expect(salvarAtual(m, consulta.id, { evolucao: { texto: 'mudou' } }, AUTOR)).rejects.toBeInstanceOf(ConflictException);
    expect(m.c.consultas[0].evolucao.texto).toBe('');
    expect(m.c.consultas[0].assinatura?.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('assinatura exige COREN no perfil (422) e é do autor; assinar 2x dá 409', async () => {
    const semCoren = montar({ coren: null });
    const c1 = await semCoren.service.criar(dtoBase(), AUTOR);
    await expect(assinarAtual(semCoren, c1.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR)).rejects.toBeInstanceOf(UnprocessableEntityException);

    const m = montar();
    const { consulta } = await criarEAssinar(m, { incluidaEmPacote: true });
    await expect(assinarAtual(m, consulta.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR)).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('ConsultasService — cobrança na assinatura ("assina primeiro, cobra depois")', () => {
  it('sem pacote: cria a cobrança com o valor PADRÃO da clínica e vincula consultaId -> GERADA', async () => {
    const m = montar({ valorPadrao: 31000 });
    const { assinada, consulta } = await criarEAssinar(m, { incluidaEmPacote: false });

    expect(m.cob.cobrancas).toHaveLength(1);
    expect(m.cob.cobrancas[0]).toMatchObject({ consultaId: consulta.id, valorCentavos: 31000, pacienteId: PACIENTE, clinicaId: CLINICA, tipo: 'consulta_enfermagem', descricao: 'Consulta de enfermagem' });
    expect(assinada.cobranca).toMatchObject({ incluidaEmPacote: false, valorCentavos: 31000, status: StatusCobrancaConsulta.GERADA, cobrancaId: 'cob1' });
    expect(m.eventos()).toEqual(expect.arrayContaining([AuditEvent.CONSULTA_ENFERMAGEM_SIGNED, AuditEvent.CONSULTA_COBRANCA_GERADA]));
  });

  it('sem configuração gravada usa o padrão do sistema (R$ 220,00 = 22000)', async () => {
    const m = montar();
    await criarEAssinar(m, { incluidaEmPacote: false });
    expect(m.cob.cobrancas[0].valorCentavos).toBe(22000);
  });

  it('valor custom (centavos) enviado na assinatura é o usado', async () => {
    const m = montar({ valorPadrao: 31000 });
    const { assinada } = await criarEAssinar(m, { incluidaEmPacote: false, valorCentavos: 15050 });
    expect(m.cob.cobrancas[0].valorCentavos).toBe(15050);
    expect(assinada.cobranca?.valorCentavos).toBe(15050);
  });

  it('incluída em pacote: NÃO cria cobrança e audita o evento', async () => {
    const m = montar();
    const { assinada } = await criarEAssinar(m, { incluidaEmPacote: true });
    expect(m.cob.cobrancas).toHaveLength(0);
    expect(assinada.cobranca).toEqual({ incluidaEmPacote: true, status: StatusCobrancaConsulta.INCLUIDA_EM_PACOTE });
    expect(m.eventos()).toContain(AuditEvent.CONSULTA_COBRANCA_INCLUIDA_EM_PACOTE);
  });

  it('FALHA simulada da cobrança: a consulta continua ASSINADA com PENDENTE_GERACAO (auditado); gerar depois -> GERADA com o MESMO valor', async () => {
    const m = montar();
    m.cob.repo.falharCreate = 1;
    const { assinada, consulta } = await criarEAssinar(m, { incluidaEmPacote: false, valorCentavos: 18000 });

    expect(assinada.status).toBe(StatusConsulta.ASSINADA);
    expect(assinada.cobranca).toMatchObject({ status: StatusCobrancaConsulta.PENDENTE_GERACAO, valorCentavos: 18000 });
    expect(m.cob.cobrancas).toHaveLength(0);
    expect(m.eventos()).toContain(AuditEvent.CONSULTA_COBRANCA_PENDENTE);

    const r = await m.service.gerarCobrancaPendente(consulta.id, undefined, AUTOR);
    expect(r.cobranca).toMatchObject({ status: StatusCobrancaConsulta.GERADA, valorCentavos: 18000, cobrancaId: 'cob1' });
    expect(m.cob.cobrancas).toHaveLength(1);
    expect(m.cob.cobrancas[0].valorCentavos).toBe(18000);
  });

  it('IDEMPOTÊNCIA: gerar 2x (e gerar depois de já gerada) não duplica; ADMIN também pode gerar', async () => {
    const m = montar();
    m.cob.repo.falharCreate = 1;
    const { consulta } = await criarEAssinar(m, { incluidaEmPacote: false });

    await m.service.gerarCobrancaPendente(consulta.id, undefined, ctx(usuario(Papel.ADMIN, 'adm')));
    await m.service.gerarCobrancaPendente(consulta.id, undefined, AUTOR);
    expect(m.cob.cobrancas).toHaveLength(1);
  });

  it('IDEMPOTÊNCIA no módulo de cobranças: corrida que bate no índice único devolve a existente', async () => {
    const m = montar();
    const { consulta } = await criarEAssinar(m, { incluidaEmPacote: false });
    // Simula a consulta voltar a PENDENTE_GERACAO (ex.: falha ao gravar o status depois de criar a cobrança).
    m.c.consultas[0].cobranca = { incluidaEmPacote: false, valorCentavos: 22000, status: StatusCobrancaConsulta.PENDENTE_GERACAO };

    const r = await m.service.gerarCobrancaPendente(consulta.id, undefined, AUTOR);
    expect(m.cob.cobrancas).toHaveLength(1);
    expect(r.cobranca.cobrancaId).toBe('cob1');
  });

  it('gerar: enfermeiro NÃO autor, SECRETARIA e consulta em rascunho são recusados', async () => {
    const m = montar();
    const rascunho = await m.service.criar(dtoBase(), AUTOR);
    await expect(m.service.gerarCobrancaPendente(rascunho.id, undefined, AUTOR)).rejects.toBeInstanceOf(ConflictException);

    m.cob.repo.falharCreate = 1;
    await assinarAtual(m, rascunho.id, { cobranca: { incluidaEmPacote: false } }, undefined, AUTOR);
    await expect(m.service.gerarCobrancaPendente(rascunho.id, undefined, COLEGA)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(m.service.gerarCobrancaPendente(rascunho.id, undefined, ctx(usuario(Papel.SECRETARIA, 'sec')))).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('ConsultasService — adendos (número sequencial + motivo)', () => {
  it('só depois de assinada; numeração 1, 2, 3 por consulta; só o autor', async () => {
    const m = montar();
    const rascunho = await m.service.criar(dtoBase(), AUTOR);
    const dto = { motivo: 'Correção da dose anotada', texto: 'Onde se lê X, leia-se Y.' };
    await expect(m.service.criarAdendo(rascunho.id, dto, undefined, AUTOR)).rejects.toBeInstanceOf(ConflictException);

    await assinarAtual(m, rascunho.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    const nums = [];
    for (let i = 0; i < 3; i += 1) nums.push((await m.service.criarAdendo(rascunho.id, dto, undefined, AUTOR)).numero);
    expect(nums).toEqual([1, 2, 3]);
    await expect(m.service.criarAdendo(rascunho.id, dto, undefined, COLEGA)).rejects.toBeInstanceOf(ForbiddenException);
    const chamada = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.CONSULTA_ENFERMAGEM_ADENDO_CREATED)![0];
    expect(JSON.stringify(chamada)).not.toMatch(/dose|leia-se/);
  });

  it('corrida no número (E11000 no índice único) tenta o próximo, sem buraco nem duplicata', async () => {
    const m = montar();
    const { consulta } = await criarEAssinar(m, { incluidaEmPacote: true });
    const dto = { motivo: 'Motivo suficiente aqui', texto: 'texto' };
    await m.service.criarAdendo(consulta.id, dto, undefined, AUTOR);
    m.c.repo.forcarCorridaAdendo = 1; // a próxima leitura devolve 0 (como se o adendo 1 ainda não existisse)

    const a = await m.service.criarAdendo(consulta.id, dto, undefined, AUTOR);
    expect(a.numero).toBe(2);
    expect(m.c.adendos.map((x) => x.numero)).toEqual([1, 2]);
  });

  it('motivo obrigatório com mínimo de 10 caracteres (DTO)', async () => {
    const erros = async (d: object) => (await validate(plainToInstance(CreateAdendoConsultaDto, d))).map((e) => e.property);
    expect(await erros({ motivo: 'curto', texto: 't' })).toContain('motivo');
    expect(await erros({ texto: 't' })).toContain('motivo');
    expect(await erros({ motivo: 'Motivo bem explicado', texto: 't' })).toEqual([]);
  });
});

describe('ConsultasService — permissão por papel e isolamento entre clínicas', () => {
  it('ENFERMEIRO não autor da mesma clínica LÊ (auditado), mas não edita nem assina', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);

    const lida = await m.service.obter(c.id, undefined, COLEGA);
    expect(lida.id).toBe(c.id);
    const evento = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.CONSULTA_ENFERMAGEM_VIEWED)![0];
    expect(evento.metadata).toEqual({ clinicaId: CLINICA, consultaId: c.id, pacienteId: PACIENTE, autor: false });

    await expect(salvarAtual(m, c.id, { evolucao: { texto: 'x' } }, COLEGA)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, COLEGA)).rejects.toBeInstanceOf(ForbiddenException);

    const lista = await m.service.listarPorPaciente({ pacienteId: PACIENTE }, COLEGA);
    expect(lista).toHaveLength(1);
  });

  it('o autor lendo a própria consulta não gera evento de leitura por terceiro', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    await m.service.obter(c.id, undefined, AUTOR);
    expect(m.eventos()).not.toContain(AuditEvent.CONSULTA_ENFERMAGEM_VIEWED);
  });

  it.each([Papel.SECRETARIA, Papel.ADMIN, Papel.SUPER_ADMIN, Papel.PACIENTE])('%s não lê, não lista e não cria conteúdo clínico', async (papel) => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    const outro = ctx(usuario(papel, 'outro'));
    await expect(m.service.obter(c.id, undefined, outro)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(m.service.listarPorPaciente({ pacienteId: PACIENTE }, outro)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(m.service.criar(dtoBase(), outro)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('paciente de outra clínica -> 404 ao criar; consulta de outra clínica -> 404 ao ler', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    const deOutraClinica = ctx(usuario(Papel.ENFERMEIRO, 'enf-x', 'clinica-2'));

    await expect(m.service.criar(dtoBase(), deOutraClinica)).rejects.toBeInstanceOf(NotFoundException);
    await expect(m.service.obter(c.id, undefined, deOutraClinica)).rejects.toBeInstanceOf(NotFoundException);
    await expect(m.service.listarPorPaciente({ pacienteId: PACIENTE }, deOutraClinica)).resolves.toEqual([]);
    await expect(m.service.obter(c.id, 'clinica-2', AUTOR)).rejects.toThrow(); // clinicaId da query diferente do token
  });
});

describe('Slot de módulos da Avaliação', () => {
  class ModuloFakeDto {
    @IsString() campoTexto!: string;
    @IsInt() @Min(0) campoNumero!: number;
  }

  it('sem definição registrada (estado desta etapa), qualquer módulo é recusado', async () => {
    const m = montar();
    await expect(
      m.service.criar(dtoBase({ avaliacao: { modulos: [{ area: AreaModuloAvaliacao.FERIDA, dados: {} }] } }), AUTOR),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('com um módulo FAKE registrado: aceita dados válidos e recusa inválidos/extras/repetidos', async () => {
    const registry = new ModulosAvaliacaoRegistry([{ area: AreaModuloAvaliacao.FERIDA, dto: ModuloFakeDto }]);
    const m = montar({ modulos: registry, classificacoes: ['FA'] });

    const ok = await m.service.criar(
      dtoBase({ avaliacao: { modulos: [{ area: AreaModuloAvaliacao.FERIDA, dados: { campoTexto: 'a', campoNumero: 2 } }] } }),
      AUTOR,
    );
    expect(ok.avaliacao.modulos).toEqual([{ area: 'FERIDA', dados: { campoTexto: 'a', campoNumero: 2 } }]);

    const invalido = { avaliacao: { modulos: [{ area: AreaModuloAvaliacao.FERIDA, dados: { campoTexto: 'a', campoNumero: -1 } }] } };
    await expect(m.service.criar(dtoBase(invalido), AUTOR)).rejects.toThrow(/campoNumero/);
    const extra = { avaliacao: { modulos: [{ area: AreaModuloAvaliacao.FERIDA, dados: { campoTexto: 'a', campoNumero: 1, intruso: 1 } }] } };
    await expect(m.service.criar(dtoBase(extra), AUTOR)).rejects.toThrow(/intruso/);
    const dados = { campoTexto: 'a', campoNumero: 1 };
    const repetido = { avaliacao: { modulos: [{ area: AreaModuloAvaliacao.FERIDA, dados }, { area: AreaModuloAvaliacao.FERIDA, dados }] } };
    await expect(m.service.criar(dtoBase(repetido), AUTOR)).rejects.toThrow(/repetido/);
    const outraArea = { avaliacao: { modulos: [{ area: AreaModuloAvaliacao.OSTOMIA, dados }] } };
    await expect(m.service.criar(dtoBase(outraArea), AUTOR)).rejects.toThrow(/nao disponivel/);
  });
});

describe('DTOs da consulta', () => {
  it('diagnóstico: só origem MANUAL é gravável nesta etapa (IA fica para a 5f)', async () => {
    const erros = async (d: object) => (await validate(plainToInstance(DiagnosticoDto, d))).map((e) => e.property);
    expect(await erros({ texto: 'x', origem: 'MANUAL' })).toEqual([]);
    expect(await erros({ texto: 'x', origem: 'IA_ACEITA' })).toContain('origem');
    expect(await erros({ texto: 'x', origem: 'IA_EDITADA' })).toContain('origem');
    expect(await erros({ texto: '', origem: 'MANUAL' })).toContain('texto');
  });

  it('criar exige pacienteId ObjectId e recusa campos de servidor (status, enfermeiroId, assinatura)', async () => {
    const op = { whitelist: true, forbidNonWhitelisted: true };
    const erros = async (d: object) => (await validate(plainToInstance(CreateConsultaDto, d), op)).map((e) => e.property);
    expect(await erros({ pacienteId: PACIENTE })).toEqual([]);
    expect(await erros({ pacienteId: 'abc' })).toContain('pacienteId');
    expect(await erros({ pacienteId: PACIENTE, status: 'ASSINADA', enfermeiroId: 'x', assinatura: {} })).toEqual(
      expect.arrayContaining(['status', 'enfermeiroId', 'assinatura']),
    );
  });

  it('o serviço não tem exclusão física', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('fs') as typeof import('fs');
    const fontes = [require.resolve('./consultas.service'), require.resolve('../infrastructure/mongo/consulta-mongo.repository')]
      .map((p) => fs.readFileSync(p, 'utf8'))
      .join('\n');
    expect(fontes).not.toMatch(/deleteOne|deleteMany|findOneAndDelete|findByIdAndDelete|\.remove\(/);
  });
});

// ============================== ETAPA 5b: módulos IU e incontinência anal + anexos ==============================

const MODULO_IU_VALIDO = {
  anamnese: { sintomas: 's', comorbidades: 'c', fatoresPredisponentesPrecipitantes: 'f' },
  classificacaoInicial: { tipo: 'MISTA', predominante: 'URGENCIA' },
  exameFisico: { abdominal: { realizado: true, achado: 'sem alteracoes' }, testeEsforcoTosse: { realizado: false } },
  residuoPosMiccional: { realizado: true, volumeMl: 80, metodo: 'ULTRASSOM' },
  testeAbsorvente: { realizado: false },
  urinaliseFita: { sangue: 'NEGATIVO', glicose: 'NAO_REALIZADO', nitritos: 'POSITIVO' },
  urodinamica: { encaminhamentoIndicado: false },
  diarioMiccional: { dataInicio: '2026-11-01', dataFim: '2026-11-03', anexos: [], resumo: 'resumo' },
};
const MODULO_ANAL_VALIDO = {
  historia: { causa: 'c', fatoresRisco: 'f', duracao: 'd', gravidade: 'g' },
  tipoPerda: ['LIQUIDAS', 'GASES'],
  subtipo: ['URGENCIA'],
  consistenciaFezes: { consistencia: 'PASTOSA', origemInformacao: 'PACIENTE' },
  exameFisico: { inspecaoPerianal: { realizado: true }, retalDigital: { realizado: false } },
  sinaisAlarme: [],
  diarioIntestinal: { dataInicio: '2026-11-01', dataFim: '2026-11-01', anexos: [], resumo: 'r' },
};

describe('5b — validação compartilhada do módulo IU', () => {
  it('payload completo e válido não tem erros; vaginal/retal nunca são obrigatórios', () => {
    expect(validarModuloIU(MODULO_IU_VALIDO)).toEqual([]);
    expect(validarModuloIU({})).toEqual([]);
  });

  it('MISTA sem predominante -> erro; predominante sem MISTA -> erro', () => {
    expect(validarModuloIU({ classificacaoInicial: { tipo: 'MISTA' } }).join()).toMatch(/classificacaoInicial\.predominante: obrigatorio/);
    expect(validarModuloIU({ classificacaoInicial: { tipo: 'ESFORCO', predominante: 'URGENCIA' } }).join()).toMatch(/classificacaoInicial\.predominante/);
    expect(validarModuloIU({ classificacaoInicial: { tipo: 'MISTA', predominante: 'ESFORCO' } })).toEqual([]);
  });

  it.each([
    ['tipo inválido', { classificacaoInicial: { tipo: 'NOCTURIA' } }, 'classificacaoInicial.tipo'],
    ['método de RPM inválido', { residuoPosMiccional: { realizado: true, metodo: 'OLHOMETRO' } }, 'residuoPosMiccional.metodo'],
    ['resultado da fita inválido', { urinaliseFita: { sangue: 'TRACOS' } }, 'urinaliseFita.sangue'],
    ['item da fita desconhecido', { urinaliseFita: { cetonas: 'NEGATIVO' } }, 'urinaliseFita.cetonas'],
    ['volume negativo', { residuoPosMiccional: { realizado: true, volumeMl: -5 } }, 'residuoPosMiccional.volumeMl'],
    ['item de exame sem "realizado"', { exameFisico: { abdominal: { achado: 'x' } } }, 'exameFisico.abdominal.realizado'],
    ['campo inventado no módulo', { escalaQualquer: 3 }, 'IU.escalaQualquer'],
    ['urodinâmica sem encaminhamentoIndicado', { urodinamica: { motivo: 'x' } }, 'urodinamica.encaminhamentoIndicado'],
    ['data inválida no diário', { diarioMiccional: { dataInicio: '01/11/2026' } }, 'diarioMiccional.dataInicio'],
    ['fim antes do início', { diarioMiccional: { dataInicio: '2026-11-05', dataFim: '2026-11-01' } }, 'diarioMiccional.dataFim'],
    ['anexo com id inválido', { diarioMiccional: { anexos: ['nao-e-id'] } }, 'diarioMiccional.anexos[0]'],
  ])('%s -> erro', (_n, dados, campo) => {
    expect(validarModuloIU(dados).join()).toContain(campo);
  });

  it('os erros trazem só o NOME do campo, nunca o valor digitado', () => {
    expect(validarModuloIU({ classificacaoInicial: { tipo: 'VALOR-SIGILOSO' } }).join()).not.toMatch(/SIGILOSO/);
  });

  it('alerta (não bloqueia) com diário miccional de menos de 3 dias', () => {
    const doisDias = { diarioMiccional: { dataInicio: '2026-11-01', dataFim: '2026-11-02' } };
    expect(validarModuloIU(doisDias)).toEqual([]);
    expect(alertasModuloIU(doisDias as never)).toEqual(['O diário miccional deve cobrir no mínimo 3 dias.']);
    expect(alertasModuloIU({ diarioMiccional: { dataInicio: '2026-11-01', dataFim: '2026-11-03' } })).toEqual([]);
    expect(alertasModuloIU({ diarioMiccional: { dataInicio: '2026-11-01' } })).toEqual([]);
  });
});

describe('5b — validação compartilhada do módulo de incontinência anal', () => {
  it('payload válido não tem erros', () => {
    expect(validarModuloIncontinenciaAnal(MODULO_ANAL_VALIDO)).toEqual([]);
  });

  it('consistência sem origem da informação -> erro', () => {
    expect(validarModuloIncontinenciaAnal({ consistenciaFezes: { consistencia: 'SOLIDA' } }).join()).toMatch(/consistenciaFezes\.origemInformacao: obrigatorio/);
    expect(validarModuloIncontinenciaAnal({ consistenciaFezes: {} })).toEqual([]);
  });

  it.each([
    ['tipo de perda inválido', { tipoPerda: ['MUCO'] }, 'tipoPerda[0]'],
    ['tipo de perda repetido', { tipoPerda: ['GASES', 'GASES'] }, 'tipoPerda'],
    ['subtipo inválido', { subtipo: ['NOTURNA'] }, 'subtipo[0]'],
    ['consistência inválida (nada de escala de 7 tipos)', { consistenciaFezes: { consistencia: 'TIPO_4', origemInformacao: 'PACIENTE' } }, 'consistenciaFezes.consistencia'],
    ['origem inválida', { consistenciaFezes: { consistencia: 'SOLIDA', origemInformacao: 'FAMILIA' } }, 'consistenciaFezes.origemInformacao'],
    ['sinal de alarme inválido', { sinaisAlarme: ['FEBRE'] }, 'sinaisAlarme[0]'],
    ['campo de escala não permitido', { bristol: 4 }, 'INCONTINENCIA_ANAL.bristol'],
    ['exame físico com item desconhecido', { exameFisico: { anuscopia: { realizado: true } } }, 'exameFisico.anuscopia'],
  ])('%s -> erro', (_n, dados, campo) => {
    expect(validarModuloIncontinenciaAnal(dados).join()).toContain(campo);
  });

  it('sinal de alarme gera aviso (sem decisão automática); diário intestinal NÃO tem alerta de período', () => {
    expect(alertasModuloIncontinenciaAnal({ sinaisAlarme: ['SANGRAMENTO'] })).toEqual(['Sinal de alarme registrado — avalie encaminhamento.']);
    expect(alertasModuloIncontinenciaAnal({ diarioIntestinal: { dataInicio: '2026-11-01', dataFim: '2026-11-01' } })).toEqual([]);
  });
});

describe('5b — disponibilidade por classificação do paciente (IU = incontinência urinária e anal)', () => {
  it('a tela oferece IU e incontinência anal só para paciente com IU; ferida só para FA; ostomia só para OT (5d)', () => {
    expect(modulosDisponiveis([ClassificacaoArea.IU])).toEqual(['IU', 'INCONTINENCIA_ANAL']);
    expect(modulosDisponiveis([ClassificacaoArea.FA, ClassificacaoArea.OT])).toEqual(['FERIDA', 'OSTOMIA']);
    expect(modulosDisponiveis([ClassificacaoArea.OT])).toEqual(['OSTOMIA']);
    expect(modulosDisponiveis([ClassificacaoArea.IU, ClassificacaoArea.FA])).toEqual(['IU', 'INCONTINENCIA_ANAL', 'FERIDA']);
  });

  const registroReal = () =>
    new ModulosAvaliacaoRegistry(
      (Object.entries(VALIDADORES_MODULO) as Array<[AreaModuloAvaliacao, (d: unknown) => string[]]>).map(([area, validar]) => ({ area, validar })),
    );

  it('API aceita os dois módulos para paciente [IU] e recusa para [FA]/[OT] (classificação errada)', async () => {
    const ok = montar({ modulos: registroReal(), classificacoes: ['IU'] });
    const c = await ok.service.criar(
      dtoBase({ avaliacao: { modulos: [{ area: AreaModuloAvaliacao.IU, dados: MODULO_IU_VALIDO }, { area: AreaModuloAvaliacao.INCONTINENCIA_ANAL, dados: MODULO_ANAL_VALIDO }] } }),
      AUTOR,
    );
    expect(c.avaliacao.modulos.map((m) => m.area)).toEqual(['IU', 'INCONTINENCIA_ANAL']);
    const evento = ok.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.CONSULTA_ENFERMAGEM_CREATED)![0];
    expect(evento.metadata.modulos).toEqual(['IU', 'INCONTINENCIA_ANAL']);
    expect(JSON.stringify(evento.metadata)).not.toMatch(/URGENCIA|PASTOSA|sem alteracoes/);

    for (const cls of [['FA'], ['OT']]) {
      const errado = montar({ modulos: registroReal(), classificacoes: cls });
      await expect(
        errado.service.criar(dtoBase({ avaliacao: { modulos: [{ area: AreaModuloAvaliacao.IU, dados: {} }] } }), AUTOR),
      ).rejects.toThrow(/nao disponivel para a classificacao/);
      await expect(
        errado.service.criar(dtoBase({ avaliacao: { modulos: [{ area: AreaModuloAvaliacao.INCONTINENCIA_ANAL, dados: {} }] } }), AUTOR),
      ).rejects.toThrow(/nao disponivel para a classificacao/);
    }
  });

  it('dados inválidos do módulo -> 400 com o NOME do campo', async () => {
    const m = montar({ modulos: registroReal() });
    await expect(
      m.service.criar(dtoBase({ avaliacao: { modulos: [{ area: AreaModuloAvaliacao.IU, dados: { classificacaoInicial: { tipo: 'MISTA' } } }] } }), AUTOR),
    ).rejects.toThrow(/classificacaoInicial\.predominante/);
  });

  it('o CONTEÚDO DOS MÓDULOS é coberto pela assinatura: alterar depois de assinar -> 409; o hash muda se o módulo muda', async () => {
    const m = montar({ modulos: registroReal() });
    const c = await m.service.criar(dtoBase({ avaliacao: { modulos: [{ area: AreaModuloAvaliacao.IU, dados: MODULO_IU_VALIDO }] } }), AUTOR);
    await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);

    await expect(
      salvarAtual(m, c.id, { avaliacao: { modulos: [{ area: AreaModuloAvaliacao.IU, dados: {} }] } }, AUTOR),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(m.c.consultas[0].avaliacao.modulos[0].dados).toEqual(MODULO_IU_VALIDO);

    const data = new Date('2026-11-05T12:00:00Z');
    const base = m.c.consultas[0];
    const outra = { ...base, avaliacao: { ...base.avaliacao, modulos: [{ area: AreaModuloAvaliacao.IU, dados: { ...MODULO_IU_VALIDO, urodinamica: { encaminhamentoIndicado: true } } }] } };
    expect(m.service.hashAssinatura(base, 'COREN', data)).not.toBe(m.service.hashAssinatura(outra, 'COREN', data));
  });
});

describe('5b — anexos da consulta (diário em papel)', () => {
  const presign = { mimeType: 'image/png' as const, tamanho: 1234, hash: 'a'.repeat(64) };

  async function rascunhoComAnexo(m: ReturnType<typeof montar>) {
    const c = await m.service.criar(dtoBase(), AUTOR);
    const up = await m.service.criarUploadAnexo(c.id, presign, undefined, AUTOR);
    await m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR);
    return { c, anexoId: up.anexo.id, up };
  }

  it('autor envia em rascunho: chave sem dado pessoal, headers assinados, URL privada não volta ao cliente; auditado sem valor', async () => {
    const storage = storageFake();
    const m = montar({ storage });
    const { c, up } = await rascunhoComAnexo(m);

    const key = storage.createUploadUrl.mock.calls[0][0].key as string;
    expect(key).toMatch(new RegExp(`^${CLINICA}/consultas/${c.id}/[0-9a-f-]{36}\\.png$`));
    expect(up.requiredHeaders).toEqual({ 'Content-Type': 'image/png', 'x-amz-meta-sha256': 'a'.repeat(64) });
    expect(up.anexo).not.toHaveProperty('url');
    expect(storage.headObject).toHaveBeenCalled();
    expect(m.eventos()).toEqual(expect.arrayContaining([AuditEvent.CONSULTA_ANEXO_UPLOAD_URL_CREATED, AuditEvent.CONSULTA_ANEXO_CONFIRMED]));
  });

  it('só PDF/JPG/PNG (DICOM recusado pelo DTO) e no limite de tamanho do módulo de documentos', async () => {
    const erros = async (d: object) => (await validate(plainToInstance(PresignAnexoConsultaDto, d))).map((e) => e.property);
    expect(await erros(presign)).toEqual([]);
    expect(await erros({ ...presign, mimeType: 'application/dicom' })).toContain('mimeType');
    expect(await erros({ ...presign, mimeType: 'video/mp4' })).toContain('mimeType');

    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    await expect(m.service.criarUploadAnexo(c.id, { ...presign, tamanho: MAX_DOCUMENT_SIZE_BYTES + 1 }, undefined, AUTOR)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('confirmação exige o objeto no storage com o tamanho declarado', async () => {
    const storage = storageFake();
    storage.headObject.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ tamanho: 1 });
    const m = montar({ storage });
    const c = await m.service.criar(dtoBase(), AUTOR);
    const up = await m.service.criarUploadAnexo(c.id, presign, undefined, AUTOR);
    await expect(m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR)).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(await m.service.listarAnexos(c.id, undefined, AUTOR)).toEqual([]); // não confirmado não aparece
  });

  it('enviar: não autor 403; depois de assinada 409 (sem anexo novo)', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    await expect(m.service.criarUploadAnexo(c.id, presign, undefined, COLEGA)).rejects.toBeInstanceOf(ForbiddenException);
    await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    await expect(m.service.criarUploadAnexo(c.id, presign, undefined, AUTOR)).rejects.toBeInstanceOf(ConflictException);
  });

  it('diário só pode citar anexo CONFIRMADO desta consulta; na criação não há anexos', async () => {
    const m = montar({ modulos: new ModulosAvaliacaoRegistry([{ area: AreaModuloAvaliacao.IU, validar: validarModuloIU }]) });
    const { c, anexoId } = await rascunhoComAnexo(m);

    const comAnexo = (ids: string[]) => ({ avaliacao: { modulos: [{ area: AreaModuloAvaliacao.IU, dados: { diarioMiccional: { anexos: ids } } }] } });
    await expect(salvarAtual(m, c.id, comAnexo([anexoId]), AUTOR)).resolves.toBeDefined();
    await expect(salvarAtual(m, c.id, comAnexo(['65f00000000000000000ffff']), AUTOR)).rejects.toThrow(/nao pertence a esta consulta/);
    await expect(m.service.criar(dtoBase(comAnexo([anexoId])), AUTOR)).rejects.toThrow(/nao pertence a esta consulta/);
  });

  it('LER o anexo: enfermeiro da clínica sim (auditado, marca não autor); SECRETARIA/ADMIN/SUPER_ADMIN não; outra clínica 404', async () => {
    const m = montar();
    const { c, anexoId } = await rascunhoComAnexo(m);

    const r = await m.service.urlAcessoAnexo(c.id, anexoId, undefined, COLEGA);
    expect(r.accessUrl).toBe('https://r2/get/assinada');
    const evento = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.CONSULTA_ANEXO_VIEW_URL_CREATED)![0];
    expect(evento.metadata).toEqual({ clinicaId: CLINICA, consultaId: c.id, anexoId, autor: false });
    expect(await m.service.listarAnexos(c.id, undefined, COLEGA)).toHaveLength(1);

    for (const papel of [Papel.SECRETARIA, Papel.ADMIN, Papel.SUPER_ADMIN]) {
      const outro = ctx(usuario(papel, 'x'));
      await expect(m.service.urlAcessoAnexo(c.id, anexoId, undefined, outro)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(m.service.listarAnexos(c.id, undefined, outro)).rejects.toBeInstanceOf(ForbiddenException);
    }
    const deOutraClinica = ctx(usuario(Papel.ENFERMEIRO, 'enf-x', 'clinica-2'));
    await expect(m.service.urlAcessoAnexo(c.id, anexoId, undefined, deOutraClinica)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('anexo nunca é apagado: não há rota nem método de exclusão de anexo', () => {
    const metodos = Object.getOwnPropertyNames(ConsultasController.prototype).join(',');
    expect(metodos).not.toMatch(/excluir|delete|remover/i);
    const repoMetodos = Object.getOwnPropertyNames(ConsultaMongoRepository.prototype).join(',');
    expect(repoMetodos).not.toMatch(/delete|remove|excluir/i);
  });
});

// ======================================================================================================================
// Etapa 5c — FERIDAS: lesões, módulo FERIDA, desfecho na assinatura, consentimento e medição por foto.
// ======================================================================================================================

const OUTRO_PACIENTE = '65f000000000000000000002';
const SECRETARIA = ctx(usuario(Papel.SECRETARIA, 'sec'));
const ADMIN = ctx(usuario(Papel.ADMIN, 'adm'));
const SUPER = ctx(usuario(Papel.SUPER_ADMIN, 'root'));
const DE_OUTRA_CLINICA = ctx(usuario(Papel.ENFERMEIRO, 'enf-x', 'clinica-2'));

const registroComFerida = () =>
  new ModulosAvaliacaoRegistry(
    (Object.entries(VALIDADORES_MODULO) as Array<[AreaModuloAvaliacao, (d: unknown) => string[]]>).map(([area, validar]) => ({ area, validar })),
  );

const lesaoDto = (over: Record<string, unknown> = {}) =>
  ({
    pacienteId: PACIENTE,
    localizacaoAnatomica: 'região sacral',
    lado: 'CENTRAL',
    etiologia: 'ULCERA_VENOSA',
    dataIdentificacao: '2026-11-01',
    ...over,
  }) as CreateLesaoDto;

const montarFerida = (opts: Parameters<typeof montar>[0] = {}) => montar({ modulos: registroComFerida(), classificacoes: ['FA'], ...opts });

const moduloFerida = (avaliacoes: unknown[], itb?: unknown[]) => ({
  avaliacao: { modulos: [{ area: AreaModuloAvaliacao.FERIDA, dados: { avaliacoes, ...(itb ? { itb } : {}) } as Record<string, unknown> }] },
});
const avaliacao = (lesaoId: string, over: Record<string, unknown> = {}) => ({ lesaoId, desfecho: { situacao: 'EM_ACOMPANHAMENTO' }, ...over });

describe('5c — cadastro de lesões', () => {
  it('ENFERMEIRO cadastra com número sequencial por paciente (1, 2…), status ABERTA; auditado sem conteúdo clínico', async () => {
    const m = montarFerida();
    const l1 = await m.lesoesService.criar(lesaoDto(), AUTOR);
    const l2 = await m.lesoesService.criar(lesaoDto({ etiologia: 'LESAO_UMIDADE', subtipoUmidade: 'PERIESTOMAL' }), COLEGA);
    expect([l1.numero, l2.numero]).toEqual([1, 2]);
    expect(l1).toMatchObject({ status: 'ABERTA', clinicaId: CLINICA, criadaPor: 'enf-autor', versao: 1, correcoes: [] });
    const ev = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.LESAO_CREATED)![0];
    expect(JSON.stringify(ev.metadata)).not.toMatch(/sacral|VENOSA/);
  });

  it('número sem corrida: leitura atrasada bate no índice único e o serviço tenta o próximo', async () => {
    const m = montarFerida();
    await m.lesoesService.criar(lesaoDto(), AUTOR);
    m.les.repo.forcarCorridaNumero = 1;
    const l = await m.lesoesService.criar(lesaoDto(), AUTOR);
    expect(l.numero).toBe(2);
  });

  it.each([
    ['OUTRA sem texto', { etiologia: 'OUTRA' }, /etiologiaOutra: obrigatorio/],
    ['umidade sem subtipo', { etiologia: 'LESAO_UMIDADE' }, /subtipoUmidade: obrigatorio/],
    ['subtipo fora de umidade', { subtipoUmidade: 'PERIESTOMAL' }, /subtipoUmidade/],
    ['localização vazia', { localizacaoAnatomica: '  ' }, /localizacaoAnatomica: obrigatorio/],
  ])('%s -> 400', async (_n, over, erro) => {
    const m = montarFerida();
    await expect(m.lesoesService.criar(lesaoDto(over), AUTOR)).rejects.toThrow(erro);
  });

  it('OUTRA com texto é aceita; paciente sem FA -> 400; outra clínica -> 404; SECRETARIA/ADMIN/SUPER_ADMIN -> 403', async () => {
    const m = montarFerida();
    await expect(m.lesoesService.criar(lesaoDto({ etiologia: 'OUTRA', etiologiaOutra: 'queimadura' }), AUTOR)).resolves.toMatchObject({ etiologiaOutra: 'queimadura' });
    await expect(montarFerida({ classificacoes: ['IU'] }).lesoesService.criar(lesaoDto(), AUTOR)).rejects.toThrow(/classificacao FA/);
    await expect(m.lesoesService.criar(lesaoDto(), DE_OUTRA_CLINICA)).rejects.toBeInstanceOf(NotFoundException);
    for (const quem of [SECRETARIA, ADMIN, SUPER]) await expect(m.lesoesService.criar(lesaoDto(), quem)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('correção de etiologia/localização é VERSIONADA (autor, data, motivo, valores anteriores); versão velha -> 409', async () => {
    const m = montarFerida();
    const l = await m.lesoesService.criar(lesaoDto(), AUTOR);
    const corr = { localizacaoAnatomica: 'calcâneo', lado: 'DIREITO', etiologia: 'LESAO_POR_PRESSAO', motivo: 'erro de cadastro na triagem', versao: 1 } as CorrigirLesaoDto;
    const c = await m.lesoesService.corrigir(l.id, corr, COLEGA);
    expect(c).toMatchObject({ etiologia: 'LESAO_POR_PRESSAO', localizacaoAnatomica: 'calcâneo', versao: 2 });
    expect(c.correcoes).toHaveLength(1);
    expect(c.correcoes[0]).toMatchObject({
      por: 'enf-colega',
      motivo: 'erro de cadastro na triagem',
      anterior: { etiologia: 'ULCERA_VENOSA', localizacaoAnatomica: 'região sacral', lado: 'CENTRAL' },
    });
    expect(c.correcoes[0].em).toBeInstanceOf(Date);
    const ev = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.LESAO_CORRIGIDA)![0];
    expect(ev.metadata.campos).toEqual(expect.arrayContaining(['etiologia', 'localizacaoAnatomica', 'lado']));
    expect(JSON.stringify(ev.metadata)).not.toMatch(/calcâneo|triagem/);

    await expect(m.lesoesService.corrigir(l.id, { ...lesaoDto(), motivo: 'outra correção qualquer', versao: 1 } as CorrigirLesaoDto, AUTOR)).rejects.toBeInstanceOf(ConflictException);
    await expect(m.lesoesService.corrigir(l.id, { ...corr, motivo: 'nada mudou aqui', versao: 2 }, AUTOR)).rejects.toThrow(/Nada mudou/);
  });

  it('LER: enfermeiro da clínica lê (não autor auditado); SECRETARIA/ADMIN/SUPER_ADMIN 403; outra clínica 404', async () => {
    const m = montarFerida();
    const l = await m.lesoesService.criar(lesaoDto(), AUTOR);
    await expect(m.lesoesService.obter(l.id, undefined, COLEGA)).resolves.toMatchObject({ id: l.id });
    expect(m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.LESAO_VIEWED)![0].metadata).toMatchObject({ lesaoId: l.id, autor: false });
    expect(await m.lesoesService.listar({ pacienteId: PACIENTE }, COLEGA)).toHaveLength(1);
    for (const quem of [SECRETARIA, ADMIN, SUPER]) {
      await expect(m.lesoesService.obter(l.id, undefined, quem)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(m.lesoesService.listar({ pacienteId: PACIENTE }, quem)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(m.lesoesService.historico({ pacienteId: PACIENTE }, quem)).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(m.lesoesService.obter(l.id, undefined, DE_OUTRA_CLINICA)).rejects.toBeInstanceOf(NotFoundException);
    await expect(m.lesoesService.listar({ pacienteId: PACIENTE }, DE_OUTRA_CLINICA)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('não há método de status nem de exclusão de lesão no serviço nem nos controllers', () => {
    const nomes = [
      LesoesService.prototype,
      LesoesController.prototype,
      ConsentimentosPacienteService.prototype,
      ConsentimentosPacienteController.prototype,
      LesaoMongoRepository.prototype,
      ConsentimentoPacienteMongoRepository.prototype,
    ]
      .flatMap((p) => Object.getOwnPropertyNames(p))
      .join(',');
    expect(nomes).not.toMatch(/excluir|delete|remover|remove/i);
    expect(Object.getOwnPropertyNames(LesoesController.prototype).join(',')).not.toMatch(/status/i);
  });
});

describe('5c — módulo FERIDA na consulta', () => {
  it('disponível só para FA: paciente [IU] recebe 400', async () => {
    const m = montarFerida({ classificacoes: ['IU'] });
    await expect(m.service.criar(dtoBase(moduloFerida([])), AUTOR)).rejects.toThrow(/nao disponivel para a classificacao/);
  });

  it('LPP sem categoria -> 400; com categoria aceita; lpp em lesão que não é LPP -> 400', async () => {
    const m = montarFerida();
    const lpp = await m.lesoesService.criar(lesaoDto({ etiologia: 'LESAO_POR_PRESSAO' }), AUTOR);
    const venosa = await m.lesoesService.criar(lesaoDto(), AUTOR);
    await expect(m.service.criar(dtoBase(moduloFerida([avaliacao(lpp.id)])), AUTOR)).rejects.toThrow(/lpp\.categoria: obrigatorio/);
    await expect(m.service.criar(dtoBase(moduloFerida([avaliacao(lpp.id, { lpp: { categoria: 'MUCOSA' } })])), AUTOR)).resolves.toBeDefined();
    await expect(m.service.criar(dtoBase(moduloFerida([avaliacao(venosa.id, { lpp: { categoria: 'II' } })])), AUTOR)).rejects.toThrow(/so se aplica a lesao por pressao/);
  });

  it('adesivo médico: obrigatório; segunda observação com menos de 30 min -> erro com o texto especificado', async () => {
    const m = montarFerida();
    const ad = await m.lesoesService.criar(lesaoDto({ etiologia: 'LESAO_ADESIVO_MEDICO' }), AUTOR);
    const obs = (min: number) => ({
      observacaoRemocao: { em: '2026-11-06T10:00:00.000Z', achado: 'a' },
      observacao30min: { em: new Date(Date.parse('2026-11-06T10:00:00.000Z') + min * 60000).toISOString(), achado: 'b' },
    });
    await expect(m.service.criar(dtoBase(moduloFerida([avaliacao(ad.id)])), AUTOR)).rejects.toThrow(/observacaoRemocao: obrigatorio/);
    await expect(m.service.criar(dtoBase(moduloFerida([avaliacao(ad.id, { lesaoAdesivo: obs(29) })])), AUTOR)).rejects.toThrow(
      /Registre a segunda observação 30 minutos ou mais após a remoção do adesivo\./,
    );
    await expect(m.service.criar(dtoBase(moduloFerida([avaliacao(ad.id, { lesaoAdesivo: obs(30) })])), AUTOR)).resolves.toBeDefined();
  });

  it('lesão de outro paciente, lesão inexistente ou produto do catálogo inexistente -> 400', async () => {
    const m = montarFerida();
    const minha = await m.lesoesService.criar(lesaoDto(), AUTOR);
    const deOutro = await m.lesoesService.criar(lesaoDto({ pacienteId: OUTRO_PACIENTE }), AUTOR);
    await expect(m.service.criar(dtoBase(moduloFerida([avaliacao(deOutro.id)])), AUTOR)).rejects.toThrow(/nao encontrada para este paciente/);
    await expect(m.service.criar(dtoBase(moduloFerida([avaliacao('65f0000000000000000000ff')])), AUTOR)).rejects.toThrow(/nao encontrada/);
    await expect(m.service.criar(dtoBase(moduloFerida([avaliacao(minha.id, { materiais: [{ produtoCodigo: 999 }] })])), AUTOR)).rejects.toThrow(/Produto do catalogo/);
    await expect(
      m.service.criar(dtoBase(moduloFerida([avaliacao(minha.id, { materiais: [{ produtoCodigo: 101 }, { descricao: 'gaze' }] })])), AUTOR),
    ).resolves.toBeDefined();
  });
});

describe('5c — desfecho aplicado na ASSINATURA', () => {
  it('rascunho NÃO muda a lesão; assinar aplica CICATRIZADA com consultaId (auditado); alterar o módulo depois -> 409', async () => {
    const m = montarFerida();
    const l = await m.lesoesService.criar(lesaoDto(), AUTOR);
    const c = await m.service.criar(dtoBase(moduloFerida([avaliacao(l.id, { desfecho: { situacao: 'CICATRIZADA' } })])), AUTOR);
    expect(m.les.lesoes[0].status).toBe('ABERTA');

    await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    expect(m.les.lesoes[0]).toMatchObject({ status: 'CICATRIZADA', statusConsultaId: c.id, statusAlteradoPor: 'enf-autor' });
    const ev = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.LESAO_STATUS_ALTERADO)![0];
    expect(ev.metadata).toMatchObject({ lesaoId: l.id, consultaId: c.id, de: 'ABERTA', para: 'CICATRIZADA' });

    await expect(salvarAtual(m, c.id, moduloFerida([]), AUTOR)).rejects.toBeInstanceOf(ConflictException);
  });

  it('ENCERRADA exige motivo e grava o motivo na lesão; EM_ACOMPANHAMENTO mantém ABERTA', async () => {
    const m = montarFerida();
    const a = await m.lesoesService.criar(lesaoDto(), AUTOR);
    const b = await m.lesoesService.criar(lesaoDto(), AUTOR);
    await expect(m.service.criar(dtoBase(moduloFerida([avaliacao(a.id, { desfecho: { situacao: 'ENCERRADA' } })])), AUTOR)).rejects.toThrow(/desfecho\.motivo: obrigatorio/);
    const c = await m.service.criar(
      dtoBase(moduloFerida([avaliacao(a.id, { desfecho: { situacao: 'ENCERRADA', motivo: 'transferido de serviço' } }), avaliacao(b.id)])),
      AUTOR,
    );
    await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    expect(m.les.lesoes.map((l) => [l.status, l.motivoEncerramento])).toEqual([['ENCERRADA', 'transferido de serviço'], ['ABERTA', undefined]]);
  });

  it('lesão encerrada por OUTRA consulta antes da assinatura -> 409 ao assinar (nada é assinado)', async () => {
    const m = montarFerida();
    const l = await m.lesoesService.criar(lesaoDto(), AUTOR);
    const rascunho = await m.service.criar(dtoBase(moduloFerida([avaliacao(l.id)])), AUTOR);
    const outra = await m.service.criar(dtoBase(moduloFerida([avaliacao(l.id, { desfecho: { situacao: 'CICATRIZADA' } })])), COLEGA);
    await assinarAtual(m, outra.id, { cobranca: { incluidaEmPacote: true } }, undefined, COLEGA);

    await expect(assinarAtual(m, rascunho.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR)).rejects.toBeInstanceOf(ConflictException);
    expect(m.c.consultas.find((x) => x.id === rascunho.id)!.status).toBe(StatusConsulta.RASCUNHO);
  });

  it('histórico: só consultas ASSINADAS, abertas primeiro, medidas com o método', async () => {
    const m = montarFerida();
    const a = await m.lesoesService.criar(lesaoDto(), AUTOR);
    const b = await m.lesoesService.criar(lesaoDto(), AUTOR);
    const assinada = await m.service.criar(
      dtoBase(moduloFerida([avaliacao(a.id, { desfecho: { situacao: 'CICATRIZADA' } }), avaliacao(b.id, { medidas: { manual: { comprimentoCm: 3, larguraCm: 2 } } })])),
      AUTOR,
    );
    await assinarAtual(m, assinada.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    await m.service.criar(dtoBase(moduloFerida([avaliacao(b.id)])), AUTOR); // rascunho: fora do histórico

    const h = await m.lesoesService.historico({ pacienteId: PACIENTE }, COLEGA);
    expect(h.map((x) => [x.lesao.numero, x.lesao.status])).toEqual([[2, 'ABERTA'], [1, 'CICATRIZADA']]);
    expect(h[0].avaliacoes).toHaveLength(1);
    expect(h[0].avaliacoes[0].medidas).toEqual([{ metodo: 'MANUAL', comprimentoCm: 3, larguraCm: 2, profundidadeCm: undefined }]);
    expect(m.eventos()).toContain(AuditEvent.LESAO_HISTORICO_VIEWED);
  });
});

/** R2e: consentimento de imagem pelo fluxo real — envia o termo assinado, confirma (hash) e registra na versão vigente. */
async function consentirImagem(m: { consentimentosService: ConsentimentosPacienteService }, quem = AUTOR, pacienteId = PACIENTE, finalidade = FinalidadeConsentimento.IMAGEM_PRONTUARIO) {
  const up = await m.consentimentosService.criarUploadTermo({ pacienteId, mimeType: 'application/pdf', tamanho: 1234, hash: 'd'.repeat(64) }, quem);
  await m.consentimentosService.confirmarUploadTermo(up.anexo.id, undefined, quem);
  return m.consentimentosService.registrar(
    { pacienteId, finalidade, versaoTermo: versaoVigenteTermo(finalidade).versao, obtidoEm: '2026-11-06T09:00:00.000Z', anexoTermoId: up.anexo.id },
    quem,
  );
}

describe('5c — consentimento de imagem e fotos da ferida', () => {
  const foto = { mimeType: 'image/png' as const, tamanho: 1234, hash: 'b'.repeat(64) };

  async function cenario() {
    const m = montarFerida();
    const l = await m.lesoesService.criar(lesaoDto(), AUTOR);
    const c = await m.service.criar(dtoBase(), AUTOR);
    return { m, l, c };
  }

  it('sem consentimento: upload de foto recusado (422, auditado); diário sem lesão segue sem consentimento', async () => {
    const { m, l, c } = await cenario();
    await expect(m.service.criarUploadAnexo(c.id, { ...foto, lesaoId: l.id }, undefined, AUTOR)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(m.eventos()).toContain(AuditEvent.CONSULTA_FOTO_RECUSADA_SEM_CONSENTIMENTO);
    await expect(m.service.criarUploadAnexo(c.id, foto, undefined, AUTOR)).resolves.toBeDefined();
  });

  it('com consentimento: foto aceita (só JPG/PNG, lesão do paciente); revogado: recusado; fotos antigas continuam legíveis', async () => {
    const { m, l, c } = await cenario();
    const cons = await consentirImagem(m);
    await expect(consentirImagem(m)).rejects.toBeInstanceOf(ConflictException);
    await expect(m.service.criarUploadAnexo(c.id, { ...foto, mimeType: 'application/pdf', lesaoId: l.id }, undefined, AUTOR)).rejects.toThrow(/JPG ou PNG/);
    const deOutro = await m.lesoesService.criar(lesaoDto({ pacienteId: OUTRO_PACIENTE }), AUTOR);
    await expect(m.service.criarUploadAnexo(c.id, { ...foto, lesaoId: deOutro.id }, undefined, AUTOR)).rejects.toThrow(/nao encontrada para este paciente/);

    const up = await m.service.criarUploadAnexo(c.id, { ...foto, lesaoId: l.id }, undefined, AUTOR);
    expect(up.anexo).toMatchObject({ lesaoId: l.id });
    await m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR);

    await m.consentimentosService.revogar(cons.id, undefined, AUTOR);
    await expect(m.service.criarUploadAnexo(c.id, { ...foto, lesaoId: l.id }, undefined, AUTOR)).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(m.service.urlAcessoAnexo(c.id, up.anexo.id, undefined, COLEGA)).resolves.toMatchObject({ accessUrl: 'https://r2/get/assinada' });
    const r = await m.consentimentosService.listar({ pacienteId: PACIENTE }, COLEGA);
    expect(r.finalidades.find((f) => f.finalidade === FinalidadeConsentimento.IMAGEM_PRONTUARIO)!.atual).toBeNull();
    expect(r.historico[0]).toMatchObject({ revogadoPor: 'enf-autor', situacao: 'REVOGADO' });
    expect(m.eventos()).toEqual(expect.arrayContaining([AuditEvent.CONSENTIMENTO_PACIENTE_REGISTRADO, AuditEvent.CONSENTIMENTO_PACIENTE_REVOGADO]));
  });

  it('consentimento revogado entre o presign e a confirmação: a foto NÃO é confirmada', async () => {
    const { m, l, c } = await cenario();
    const cons = await consentirImagem(m);
    const up = await m.service.criarUploadAnexo(c.id, { ...foto, lesaoId: l.id }, undefined, AUTOR);
    await m.consentimentosService.revogar(cons.id, undefined, AUTOR);
    await expect(m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR)).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('consentimento de OUTRA finalidade (ensino) não libera foto no prontuário', async () => {
    const { m, l, c } = await cenario();
    await consentirImagem(m, AUTOR, PACIENTE, FinalidadeConsentimento.ENSINO);
    await expect(m.service.criarUploadAnexo(c.id, { ...foto, lesaoId: l.id }, undefined, AUTOR)).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('fotos da lesão: SECRETARIA/ADMIN não leem; outra clínica 404', async () => {
    const { m, l, c } = await cenario();
    await consentirImagem(m);
    const up = await m.service.criarUploadAnexo(c.id, { ...foto, lesaoId: l.id }, undefined, AUTOR);
    await m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR);
    for (const quem of [SECRETARIA, ADMIN]) await expect(m.service.urlAcessoAnexo(c.id, up.anexo.id, undefined, quem)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(m.service.urlAcessoAnexo(c.id, up.anexo.id, undefined, DE_OUTRA_CLINICA)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('MEDIÇÃO: a API RECALCULA a partir dos pontos e ignora o número do cliente; foto de outra lesão / contorno cruzado -> 400', async () => {
    const { m, l, c } = await cenario();
    const outraLesao = await m.lesoesService.criar(lesaoDto(), AUTOR);
    await consentirImagem(m);
    const up = await m.service.criarUploadAnexo(c.id, { ...foto, lesaoId: l.id }, undefined, AUTOR);
    await m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR);

    const medida = {
      anexoId: up.anexo.id,
      // 100 px da régua = 2 cm -> 0,02 cm/px; quadrado de 100 px de lado = 2 cm x 2 cm.
      calibracao: { p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 }, distanciaCm: 2 },
      contorno: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }],
      resultado: { areaCm2: 999, comprimentoCm: 999, larguraCm: 999 },
    };
    const r = await salvarAtual(m, c.id, moduloFerida([avaliacao(l.id, { medidas: { fotos: [medida] } })]), AUTOR);
    const dados = r.avaliacao.modulos[0].dados as { avaliacoes: Array<{ medidas: { fotos: Array<{ resultado: unknown }> } }> };
    expect(dados.avaliacoes[0].medidas.fotos[0].resultado).toEqual({ areaCm2: 4, comprimentoCm: 2.83, larguraCm: 2.83 });

    await expect(salvarAtual(m, c.id, moduloFerida([avaliacao(outraLesao.id, { medidas: { fotos: [medida] } })]), AUTOR)).rejects.toThrow(/mesma lesao/);
    const cruzado = { ...medida, contorno: [{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 100, y: 0 }, { x: 0, y: 100 }] };
    await expect(salvarAtual(m, c.id, moduloFerida([avaliacao(l.id, { medidas: { fotos: [cruzado] } })]), AUTOR)).rejects.toThrow(/se cruza/);
  });
});

describe('5c — desfecho PENDENTE_APLICACAO e reaplicação (mesmo padrão da cobrança)', () => {
  const assinarComDesfecho = async (m: ReturnType<typeof montarFerida>, lesaoId: string, quem = AUTOR) => {
    const c = await m.service.criar(dtoBase(moduloFerida([avaliacao(lesaoId, { desfecho: { situacao: 'CICATRIZADA' } })])), quem);
    return assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, quem);
  };

  it('sucesso na assinatura -> APLICADO; consulta sem desfecho que fecha lesão não ganha o campo', async () => {
    const m = montarFerida();
    const l = await m.lesoesService.criar(lesaoDto(), AUTOR);
    const ok = await assinarComDesfecho(m, l.id);
    expect(ok.desfechoLesoesStatus).toBe(StatusDesfechoLesoes.APLICADO);
    const { assinada } = await criarEAssinar(m, { incluidaEmPacote: true });
    expect(assinada.desfechoLesoesStatus).toBeUndefined();
  });

  it('FALHA simulada: consulta ASSINADA com PENDENTE_APLICACAO (auditado), lesão continua ABERTA', async () => {
    const m = montarFerida();
    const l = await m.lesoesService.criar(lesaoDto(), AUTOR);
    m.les.repo.falharAlterarStatus = 1;
    const assinada = await assinarComDesfecho(m, l.id);
    expect(assinada.status).toBe(StatusConsulta.ASSINADA);
    expect(assinada.desfechoLesoesStatus).toBe(StatusDesfechoLesoes.PENDENTE_APLICACAO);
    expect(m.c.consultas[0].desfechoLesoesStatus).toBe(StatusDesfechoLesoes.PENDENTE_APLICACAO);
    expect(m.les.lesoes[0].status).toBe('ABERTA');
    expect(m.eventos()).toEqual(expect.arrayContaining([AuditEvent.LESAO_STATUS_NAO_APLICADO, AuditEvent.CONSULTA_DESFECHO_LESOES_PENDENTE]));
  });

  it('reaplicar -> APLICADO com o desfecho GRAVADO; reaplicar 2x não tem efeito duplicado', async () => {
    const m = montarFerida();
    const l = await m.lesoesService.criar(lesaoDto(), AUTOR);
    m.les.repo.falharAlterarStatus = 1;
    const assinada = await assinarComDesfecho(m, l.id);

    const r1 = await m.service.aplicarDesfechoLesoes(assinada.id, undefined, COLEGA);
    expect(r1).toMatchObject({ desfechoLesoesStatus: 'APLICADO', aplicadas: [l.id], jaAplicadas: [], conflitos: [], falhas: [] });
    expect(m.les.lesoes[0]).toMatchObject({ status: 'CICATRIZADA', statusConsultaId: assinada.id });
    const alteracoes = () => m.eventos().filter((e) => e === AuditEvent.LESAO_STATUS_ALTERADO).length;
    expect(alteracoes()).toBe(1);

    const r2 = await m.service.aplicarDesfechoLesoes(assinada.id, undefined, AUTOR);
    expect(r2).toMatchObject({ desfechoLesoesStatus: 'APLICADO', aplicadas: [], jaAplicadas: [l.id], conflitos: [] });
    expect(alteracoes()).toBe(1);
    expect(m.les.lesoes[0].statusAlteradoPor).toBe('enf-colega');
    expect(m.eventos()).toContain(AuditEvent.CONSULTA_DESFECHO_LESOES_REAPLICADO);
  });

  it('CONFLITO: lesão já fechada por OUTRA consulta não é sobrescrita; auditado e devolvido', async () => {
    const m = montarFerida();
    const l = await m.lesoesService.criar(lesaoDto(), AUTOR);
    m.les.repo.falharAlterarStatus = 1;
    const pendente = await assinarComDesfecho(m, l.id);
    // Outra consulta encerra a mesma lesão antes da reaplicação.
    const outra = await m.service.criar(dtoBase(moduloFerida([avaliacao(l.id, { desfecho: { situacao: 'ENCERRADA', motivo: 'alta do servico' } })])), COLEGA);
    await assinarAtual(m, outra.id, { cobranca: { incluidaEmPacote: true } }, undefined, COLEGA);

    const r = await m.service.aplicarDesfechoLesoes(pendente.id, undefined, AUTOR);
    expect(r).toMatchObject({ aplicadas: [], conflitos: [l.id], desfechoLesoesStatus: 'APLICADO' });
    expect(m.les.lesoes[0]).toMatchObject({ status: 'ENCERRADA', statusConsultaId: outra.id, motivoEncerramento: 'alta do servico' });
    const ev = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.LESAO_DESFECHO_CONFLITO)![0];
    expect(ev.metadata).toMatchObject({ consultaId: pendente.id, lesaoId: l.id, fechadaPorConsultaId: outra.id, statusAtual: 'ENCERRADA' });
  });

  it('reaplicar: rascunho -> 409; SECRETARIA/ADMIN -> 403; outra clínica -> 404', async () => {
    const m = montarFerida();
    const l = await m.lesoesService.criar(lesaoDto(), AUTOR);
    const rascunho = await m.service.criar(dtoBase(moduloFerida([avaliacao(l.id)])), AUTOR);
    await expect(m.service.aplicarDesfechoLesoes(rascunho.id, undefined, AUTOR)).rejects.toBeInstanceOf(ConflictException);
    for (const quem of [SECRETARIA, ADMIN]) await expect(m.service.aplicarDesfechoLesoes(rascunho.id, undefined, quem)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(m.service.aplicarDesfechoLesoes(rascunho.id, undefined, DE_OUTRA_CLINICA)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('R1.1 — assinatura não pode selar conteúdo diferente do gravado', () => {
  it('assinatura de A + salvamento de B intercalados: um recebe 409 e o conteúdo gravado SEMPRE corresponde ao HMAC', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    const lida = await m.service.obter(c.id, undefined, AUTOR);
    const versao = (lida as unknown as { versao?: number }).versao;
    m.c.repo.aoAssinar = async () => {
      await m.service.atualizarRascunho(c.id, { evolucao: { texto: 'conteudo B salvo em outra tela' }, versao } as never, AUTOR);
    };
    const resultado = await m.service
      .assinar(
        c.id,
        { cobranca: { incluidaEmPacote: true }, versao, completude: itensFaltantes(m.c.consultas[0], [ClassificacaoArea.IU]).map((item) => ({ item, situacao: SituacaoFalta.NAO_SE_APLICA })) } as never,
        undefined,
        AUTOR,
      )
      .then(() => 'assinou', (e: unknown) => e);
    const gravada = m.c.consultas[0];
    if (resultado === 'assinou') {
      expect(gravada.status).toBe(StatusConsulta.ASSINADA);
      const recalculado = m.service.hashAssinatura(gravada, gravada.assinatura!.coren, gravada.assinatura!.dataAssinatura);
      expect(recalculado).toBe(gravada.assinatura!.hash);
    } else {
      expect(resultado).toBeInstanceOf(ConflictException);
      expect(gravada.status).toBe(StatusConsulta.RASCUNHO);
    }
  });
});

describe('R1.1 — versão do rascunho, selo de integridade e pendências pós-assinatura', () => {
  it('salvar com versão divergente -> 409 "alterada em outra tela" e NADA é sobrescrito', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    await m.service.atualizarRascunho(c.id, { evolucao: { texto: 'tela 1' }, versao: 1 }, AUTOR);
    expect(m.c.consultas[0].versao).toBe(2);
    await expect(m.service.atualizarRascunho(c.id, { evolucao: { texto: 'tela 2 (velha)' }, versao: 1 }, AUTOR)).rejects.toThrow('A consulta foi alterada em outra tela');
    expect(m.c.consultas[0].evolucao.texto).toBe('tela 1');
    await expect(m.service.assinar(c.id, { cobranca: { incluidaEmPacote: true }, versao: 1 }, undefined, AUTOR)).rejects.toThrow('A consulta foi alterada em outra tela');
    expect(m.c.consultas[0].status).toBe(StatusConsulta.RASCUNHO);
  });

  it('ordem inversa: assinatura grava primeiro -> o salvamento da outra tela recebe 409 e o selo confere', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    await expect(m.service.atualizarRascunho(c.id, { evolucao: { texto: 'B' }, versao: 1 }, AUTOR)).rejects.toBeInstanceOf(ConflictException);
    const lida = await m.service.obter(c.id, undefined, AUTOR);
    expect(lida.integridade).toBe('VALIDA');
  });

  it('selo de integridade: VALIDA na leitura; conteúdo adulterado -> FALHA + auditoria (sem chamar de assinatura digital)', async () => {
    const m = montar();
    const { consulta } = await criarEAssinar(m, { incluidaEmPacote: true });
    expect((await m.service.obter(consulta.id, undefined, COLEGA)).integridade).toBe('VALIDA');
    expect((await m.service.listarPorPaciente({ pacienteId: PACIENTE }, AUTOR))[0].integridade).toBe('VALIDA');

    m.c.consultas[0].evolucao = { texto: 'alterado direto no banco' };
    expect((await m.service.obter(consulta.id, undefined, COLEGA)).integridade).toBe('FALHA');
    const ev = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.CONSULTA_INTEGRIDADE_FALHA)![0];
    expect(ev.metadata).toEqual({ clinicaId: CLINICA, consultaId: consulta.id, pacienteId: PACIENTE });
    // Rascunho não tem selo.
    const rascunho = await m.service.criar(dtoBase(), AUTOR);
    expect((await m.service.obter(rascunho.id, undefined, AUTOR)).integridade).toBeUndefined();
  });

  it('cópia da identificação da lesão gravada na assinatura e coberta pelo selo; corrigir a lesão depois não muda a consulta', async () => {
    const m = montarFerida();
    const l = await m.lesoesService.criar(lesaoDto({ etiologia: 'LESAO_UMIDADE', subtipoUmidade: 'PERIESTOMAL' }), AUTOR);
    const c = await m.service.criar(dtoBase(moduloFerida([avaliacao(l.id)])), AUTOR);
    const assinada = await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    expect(assinada.identificacoesLesoes).toEqual([
      { lesaoId: l.id, numero: 1, localizacaoAnatomica: 'região sacral', lado: 'CENTRAL', etiologia: 'LESAO_UMIDADE', subtipoUmidade: 'PERIESTOMAL', versaoCadastro: 1 },
    ]);
    await m.lesoesService.corrigir(l.id, { localizacaoAnatomica: 'calcâneo', lado: 'DIREITO', etiologia: 'ULCERA_VENOSA', motivo: 'erro de cadastro corrigido', versao: 1 } as CorrigirLesaoDto, AUTOR);
    const lida = await m.service.obter(c.id, undefined, AUTOR);
    expect(lida.identificacoesLesoes![0]).toMatchObject({ localizacaoAnatomica: 'região sacral', versaoCadastro: 1 });
    expect(lida.integridade).toBe('VALIDA');
    m.c.consultas[0].identificacoesLesoes![0].localizacaoAnatomica = 'adulterado';
    expect((await m.service.obter(c.id, undefined, AUTOR)).integridade).toBe('FALHA');
  });

  it('falha da AUDITORIA depois de gravar a assinatura -> 200 com pendência persistida; a leitura regrava e limpa', async () => {
    const m = montar();
    m.auditCreate.mockImplementation((e: { event: string }) =>
      e.event === AuditEvent.CONSULTA_ENFERMAGEM_SIGNED && !m.c.consultas[0].auditoriaAssinaturaPendente
        ? Promise.reject(new Error('audit indisponivel'))
        : Promise.resolve(undefined),
    );
    const c = await m.service.criar(dtoBase(), AUTOR);
    const r = await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    expect(r.status).toBe(StatusConsulta.ASSINADA);
    expect(r.pendencias).toEqual(['AUDITORIA']);
    expect(m.c.consultas[0].auditoriaAssinaturaPendente).toBe(true);

    await m.service.obter(c.id, undefined, AUTOR);
    expect(m.c.consultas[0].auditoriaAssinaturaPendente).toBeUndefined();
    expect(m.auditCreate.mock.calls.filter((x) => x[0].event === AuditEvent.CONSULTA_ENFERMAGEM_SIGNED).pop()![0].metadata).toMatchObject({ regravado: true });
  });

  it('falha da COBRANÇA (inclusive da auditoria dela) depois de gravar -> 200 com pendência COBRANCA', async () => {
    const m = montar();
    m.cob.repo.falharCreate = 1;
    m.auditCreate.mockImplementation((e: { event: string }) =>
      e.event === AuditEvent.CONSULTA_COBRANCA_PENDENTE ? Promise.reject(new Error('audit indisponivel')) : Promise.resolve(undefined),
    );
    const c = await m.service.criar(dtoBase(), AUTOR);
    const r = await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: false } }, undefined, AUTOR);
    expect(r.status).toBe(StatusConsulta.ASSINADA);
    expect(r.pendencias).toEqual(['COBRANCA']);
    expect(m.c.consultas[0].cobranca?.status).toBe(StatusCobrancaConsulta.PENDENTE_GERACAO);
  });

  it('falha do DESFECHO das lesões (mesmo com a auditoria do desfecho falhando) -> 200 com pendência DESFECHO_LESOES', async () => {
    const m = montarFerida();
    const l = await m.lesoesService.criar(lesaoDto(), AUTOR);
    const c = await m.service.criar(dtoBase(moduloFerida([avaliacao(l.id, { desfecho: { situacao: 'CICATRIZADA' } })])), AUTOR);
    m.les.repo.falharAlterarStatus = 1;
    m.auditCreate.mockImplementation((e: { event: string }) =>
      e.event === AuditEvent.LESAO_STATUS_NAO_APLICADO ? Promise.reject(new Error('audit indisponivel')) : Promise.resolve(undefined),
    );
    const r = await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    expect(r.status).toBe(StatusConsulta.ASSINADA);
    expect(r.pendencias).toEqual(['DESFECHO_LESOES']);
    expect(m.c.consultas[0].desfechoLesoesStatus).toBe(StatusDesfechoLesoes.PENDENTE_APLICACAO);
  });

  it('sem nenhuma falha: pendências vazias', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    expect((await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: false } }, undefined, AUTOR)).pendencias).toEqual([]);
  });

  it('DTOs exigem a versão (salvar e assinar)', async () => {
    const errosDe = async (cls: new () => object, d: object) => (await validate(plainToInstance(cls, d))).map((e) => e.property);
    expect(await errosDe(UpdateConsultaDto, { evolucao: { texto: 'x' } })).toContain('versao');
    expect(await errosDe(AssinarConsultaDto, { cobranca: { incluidaEmPacote: true } })).toContain('versao');
    expect(await errosDe(AssinarConsultaDto, { cobranca: { incluidaEmPacote: true }, versao: 2 })).toEqual([]);
  });
});

// ======================================================================================================================
// Etapa 5d — OSTOMIAS: estomas, módulo OSTOMIA, desfecho na assinatura e snapshot da identificação.
// ======================================================================================================================

const montarOst = (opts: Parameters<typeof montar>[0] = {}) => montar({ modulos: registroComFerida(), classificacoes: ['OT'], ...opts });

const estomaDto = (over: Record<string, unknown> = {}) =>
  ({
    pacienteId: PACIENTE,
    tipo: 'COLOSTOMIA',
    permanencia: 'TEMPORARIA',
    construcao: 'TERMINAL',
    dataCirurgia: '2026-10-01',
    localizacao: 'fossa ilíaca esquerda',
    ...over,
  }) as CreateEstomaDto;

const moduloOstomia = (avaliacoes: unknown[], extra: Record<string, unknown> = {}) => ({
  avaliacao: { modulos: [{ area: AreaModuloAvaliacao.OSTOMIA, dados: { avaliacoes, ...extra } as Record<string, unknown> }] },
});
const avOst = (estomaId: string, over: Record<string, unknown> = {}) => ({ estomaId, desfecho: { situacao: 'EM_ACOMPANHAMENTO' }, ...over });

describe('5d — cadastro de estomas', () => {
  it('ENFERMEIRO cadastra com número sequencial por paciente, status ATIVO; auditado só com ids e tipo', async () => {
    const m = montarOst();
    const e1 = await m.estomasService.criar(estomaDto(), AUTOR);
    const e2 = await m.estomasService.criar(estomaDto({ tipo: 'ILEOSTOMIA', construcao: 'EM_ALCA' }), COLEGA);
    expect([e1.numero, e2.numero]).toEqual([1, 2]);
    expect(e1).toMatchObject({ status: 'ATIVO', clinicaId: CLINICA, criadoPor: 'enf-autor', versao: 1, correcoes: [] });
    const ev = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.ESTOMA_CREATED)![0];
    expect(ev.metadata).toMatchObject({ estomaId: e1.id, pacienteId: PACIENTE, numero: 1, tipo: 'COLOSTOMIA' });
    expect(JSON.stringify(ev.metadata)).not.toMatch(/fossa|iliaca/);
  });

  it('número sem corrida: leitura atrasada bate no índice único e o serviço tenta o próximo', async () => {
    const m = montarOst();
    await m.estomasService.criar(estomaDto(), AUTOR);
    m.est.repo.forcarCorridaNumero = 1;
    expect((await m.estomasService.criar(estomaDto(), AUTOR)).numero).toBe(2);
  });

  it('só para paciente OT: [IU]/[FA] -> 400; paciente de outra clínica -> 404', async () => {
    await expect(montarOst({ classificacoes: ['IU'] }).estomasService.criar(estomaDto(), AUTOR)).rejects.toThrow(/classificacao OT/);
    await expect(montarOst({ classificacoes: ['FA'] }).estomasService.criar(estomaDto(), AUTOR)).rejects.toBeInstanceOf(BadRequestException);
    await expect(montarOst().estomasService.criar(estomaDto(), DE_OUTRA_CLINICA)).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([
    ['tipo OUTRA sem texto', { tipo: 'OUTRA' }, /tipoOutra: obrigatorio/],
    ['construção OUTRA sem texto', { construcao: 'OUTRA' }, /construcaoOutra: obrigatorio/],
    ['tipoOutra fora de OUTRA', { tipoOutra: 'x' }, /tipoOutra: so se aplica/],
    ['"dupla boca" não existe como construção', { construcao: 'DUPLA_BOCA' }, /construcao: valor invalido/],
    ['localização vazia', { localizacao: '  ' }, /localizacao: obrigatorio/],
    ['data da cirurgia no futuro', { dataCirurgia: '2999-01-01' }, /dataCirurgia: nao pode estar no futuro/],
  ])('validação: %s -> 400', async (_t, over, erro) => {
    await expect(montarOst().estomasService.criar(estomaDto(over), AUTOR)).rejects.toThrow(erro);
  });

  it('tipo e construção OUTRA com texto são aceitos; data da cirurgia é opcional', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(
      estomaDto({ tipo: 'OUTRA', tipoOutra: ' vesicostomia ', construcao: 'OUTRA', construcaoOutra: 'dupla abertura', dataCirurgia: undefined }),
      AUTOR,
    );
    expect(e).toMatchObject({ tipoOutra: 'vesicostomia', construcaoOutra: 'dupla abertura' });
  });

  it('SECRETARIA, ADMIN e SUPER_ADMIN não cadastram nem leem conteúdo clínico (403)', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    for (const quem of [SECRETARIA, ADMIN, SUPER]) {
      await expect(m.estomasService.criar(estomaDto(), quem)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(m.estomasService.listar({ pacienteId: PACIENTE }, quem)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(m.estomasService.obter(e.id, undefined, quem)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(m.estomasService.historico({ pacienteId: PACIENTE }, quem)).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('enfermeiro da clínica lê; leitura por não autor é auditada; outra clínica -> 404', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    await m.estomasService.obter(e.id, undefined, AUTOR);
    expect(m.eventos()).not.toContain(AuditEvent.ESTOMA_VIEWED);
    await m.estomasService.obter(e.id, undefined, COLEGA);
    expect(m.eventos()).toContain(AuditEvent.ESTOMA_VIEWED);
    await expect(m.estomasService.obter(e.id, undefined, DE_OUTRA_CLINICA)).rejects.toBeInstanceOf(NotFoundException);
    await expect(m.estomasService.listar({ pacienteId: PACIENTE }, DE_OUTRA_CLINICA)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('nunca apaga: nenhum método de exclusão no serviço nem no repositório; nenhuma rota de status/exclusão', () => {
    expect(Object.getOwnPropertyNames(EstomasService.prototype).join(',')).not.toMatch(/excluir|delete|remover/i);
    expect(Object.getOwnPropertyNames(EstomasController.prototype).join(',')).not.toMatch(/excluir|delete|remover|status/i);
    expect(Object.getOwnPropertyNames(EstomaMongoRepository.prototype).join(',')).not.toMatch(/delete|remove|excluir/i);
  });
});

describe('5d — correção versionada do estoma', () => {
  it('guarda autor, data, motivo e valores anteriores; incrementa a versão; audita só nomes de campo', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    const c = await m.estomasService.corrigir(
      e.id,
      { ...estomaDto({ permanencia: 'DEFINITIVA', localizacao: 'flanco esquerdo' }), motivo: 'erro de digitação no cadastro', versao: 1 } as CorrigirEstomaDto,
      COLEGA,
    );
    expect(c.versao).toBe(2);
    expect(c).toMatchObject({ permanencia: 'DEFINITIVA', localizacao: 'flanco esquerdo' });
    expect(c.correcoes[0]).toMatchObject({
      por: 'enf-colega',
      motivo: 'erro de digitação no cadastro',
      anterior: { permanencia: 'TEMPORARIA', localizacao: 'fossa ilíaca esquerda', tipo: 'COLOSTOMIA' },
    });
    const ev = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.ESTOMA_CORRIGIDO)![0];
    expect(ev.metadata.campos).toEqual(['permanencia', 'localizacao']);
    expect(JSON.stringify(ev.metadata)).not.toMatch(/flanco|fossa/);
  });

  it('versão desatualizada -> 409; nada mudou -> 400; motivo curto -> rejeitado pelo DTO', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    await m.estomasService.corrigir(e.id, { ...estomaDto({ localizacao: 'novo local' }), motivo: 'correção de local', versao: 1 } as CorrigirEstomaDto, AUTOR);
    await expect(
      m.estomasService.corrigir(e.id, { ...estomaDto({ localizacao: 'outro' }), motivo: 'correção atrasada', versao: 1 } as CorrigirEstomaDto, AUTOR),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      m.estomasService.corrigir(e.id, { ...estomaDto({ localizacao: 'novo local' }), motivo: 'sem nenhuma mudança', versao: 2 } as CorrigirEstomaDto, AUTOR),
    ).rejects.toBeInstanceOf(BadRequestException);
    const erros = (await validate(plainToInstance(CorrigirEstomaDto, { ...estomaDto(), motivo: 'curto', versao: 1 }))).map((x) => x.property);
    expect(erros).toContain('motivo');
  });

  it('campo opcional removido na correção sai do estoma (sem herdar o valor antigo)', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    const c = await m.estomasService.corrigir(
      e.id,
      { ...estomaDto({ dataCirurgia: undefined }), motivo: 'data não confirmada', versao: 1 } as CorrigirEstomaDto,
      AUTOR,
    );
    expect(c.dataCirurgia).toBeUndefined();
    expect(c.correcoes[0].anterior.dataCirurgia).toBe('2026-10-01');
  });
});

describe('5d — vínculo com a demarcação (lado a lado demarcado × local final)', () => {
  const demarcacaoAssinada = (m: ReturnType<typeof montarOst>, over: Partial<Demarcacao> = {}) => {
    const d = {
      id: '65f000000000000000000e01',
      clinicaId: CLINICA,
      pacienteId: PACIENTE,
      realizadaPor: 'enf-autor',
      status: 'ASSINADA',
      versao: 2,
      conteudo: { data: '2026-09-20', posicoesExaminadas: ['EM_PE'], locais: [{ descricao: 'quadrante inferior esquerdo', primeiraEscolha: true }] },
      criadoEm: new Date(),
      atualizadoEm: new Date(),
      ...over,
    } as unknown as Demarcacao;
    m.dem.lista.push(d);
    return d;
  };

  it('estoma aponta a demarcação ASSINADA, registra local final e divergência; o histórico mostra os dois lados', async () => {
    const m = montarOst();
    const d = demarcacaoAssinada(m);
    const e = await m.estomasService.criar(
      estomaDto({ demarcacaoId: d.id, localFinal: 'flanco esquerdo', divergeDaDemarcacao: 'SIM', divergenciaDescricao: 'ajuste intraoperatório' }),
      AUTOR,
    );
    expect(e).toMatchObject({ demarcacaoId: d.id, localFinal: 'flanco esquerdo', divergeDaDemarcacao: 'SIM' });
    const [h] = await m.estomasService.historico({ pacienteId: PACIENTE }, AUTOR);
    expect(h.demarcacao).toMatchObject({ id: d.id, demarcado: 'quadrante inferior esquerdo', localFinal: 'flanco esquerdo', divergeDaDemarcacao: 'SIM' });
  });

  it('exige local final e divergência; SIM exige descrição; sem demarcação os campos são recusados', async () => {
    const m = montarOst();
    const d = demarcacaoAssinada(m);
    await expect(m.estomasService.criar(estomaDto({ demarcacaoId: d.id }), AUTOR)).rejects.toThrow(/localFinal: obrigatorio/);
    await expect(m.estomasService.criar(estomaDto({ demarcacaoId: d.id, localFinal: 'x' }), AUTOR)).rejects.toThrow(/divergeDaDemarcacao: obrigatorio/);
    await expect(m.estomasService.criar(estomaDto({ demarcacaoId: d.id, localFinal: 'x', divergeDaDemarcacao: 'SIM' }), AUTOR)).rejects.toThrow(/divergenciaDescricao: obrigatorio/);
    await expect(m.estomasService.criar(estomaDto({ localFinal: 'x' }), AUTOR)).rejects.toThrow(/localFinal: so se aplica/);
    expect(validarVinculoDemarcacao({ demarcacaoId: d.id, localFinal: 'x', divergeDaDemarcacao: 'NAO_SE_SABE' })).toEqual([]);
  });

  it('demarcação em RASCUNHO, de outro paciente ou inexistente não pode ser vinculada', async () => {
    const m = montarOst();
    const rascunho = demarcacaoAssinada(m, { status: 'RASCUNHO' as never });
    const outro = demarcacaoAssinada(m, { id: '65f000000000000000000e02', pacienteId: OUTRO_PACIENTE });
    const base = { localFinal: 'x', divergeDaDemarcacao: 'NAO' };
    await expect(m.estomasService.criar(estomaDto({ ...base, demarcacaoId: rascunho.id }), AUTOR)).rejects.toThrow(/ja assinada/);
    await expect(m.estomasService.criar(estomaDto({ ...base, demarcacaoId: outro.id }), AUTOR)).rejects.toThrow(/nao encontrada para este paciente/);
    await expect(m.estomasService.criar(estomaDto({ ...base, demarcacaoId: '65f000000000000000000eff' }), AUTOR)).rejects.toThrow(/nao encontrada para este paciente/);
  });
});

describe('5d — validação do módulo OSTOMIA (compartilhada)', () => {
  const ID = '65f00000000000000000d001';
  const erros = (avaliacao: Record<string, unknown>) =>
    validarModuloOstomia({ avaliacoes: [{ estomaId: ID, desfecho: { situacao: 'EM_ACOMPANHAMENTO' }, ...avaliacao }] }, '2026-12-14');

  it('avaliação completa válida passa; módulo vazio passa', () => {
    expect(
      erros({
        estoma: { cor: 'ROSA_AVERMELHADA', umidade: 'UMIDO', forma: 'REDONDA', protrusao: 'PROTUSO', alturaCm: 1.5, medida: { diametroMm: 32, dataMedida: '2026-12-01' }, juncaoMucocutanea: 'INTEGRA' },
        pelePeriestomal: { achados: ['ERITEMA', 'MACERACAO'], regioes: [{ posicaoHora: 3 }, { posicaoHora: 9 }] },
        efluente: { tipo: ['FEZES', 'MUCO'], consistencia: 'PASTOSA', volumeMl24h: 600, aspectoUrina: 'claro' },
        complicacoes: { itens: ['HERNIA_PERIESTOMAL', 'OUTRA'], outraTexto: 'x' },
        dispositivos: [{ sistema: 'DUAS_PECAS', placa: 'CONVEXA', bolsa: 'DRENAVEL', recorteMm: 35, acessorios: ['PASTA'], trocaACadaDias: 3, descricao: 'sem código' }],
      }),
    ).toEqual([]);
    expect(validarModuloOstomia({})).toEqual([]);
  });

  it.each([
    ['desfecho ausente', () => validarModuloOstomia({ avaliacoes: [{ estomaId: '65f00000000000000000d001' }] }), /desfecho: obrigatorio/],
    ['ENCERRADO sem motivo', () => erros({ desfecho: { situacao: 'ENCERRADO' } }), /desfecho\.motivo: obrigatorio quando ENCERRADO/],
    ['motivo fora de ENCERRADO', () => erros({ desfecho: { situacao: 'REVERTIDO', motivo: 'x' } }), /desfecho\.motivo: so se aplica/],
    ['INTEGRA com outro achado', () => erros({ pelePeriestomal: { achados: ['INTEGRA', 'ERITEMA'] } }), /INTEGRA exclui os demais/],
    ['região com pele íntegra', () => erros({ pelePeriestomal: { achados: ['INTEGRA'], regioes: [{ posicaoHora: 3 }] } }), /regioes: so se aplica quando a pele nao esta integra/],
    ['hora fora de 1-12', () => erros({ pelePeriestomal: { achados: ['ERITEMA'], regioes: [{ posicaoHora: 13 }] } }), /posicaoHora: inteiro de 1 a 12/],
    ['diâmetro e comprimento×largura juntos', () => erros({ estoma: { medida: { diametroMm: 30, comprimentoMm: 30, larguraMm: 20, dataMedida: '2026-12-01' } } }), /informe diametro OU comprimento x largura/],
    ['comprimento sem largura', () => erros({ estoma: { medida: { comprimentoMm: 30, dataMedida: '2026-12-01' } } }), /comprimento e largura devem ser informados juntos/],
    ['medida sem data', () => erros({ estoma: { medida: { diametroMm: 30 } } }), /dataMedida: obrigatorio quando ha medida/],
    ['complicação OUTRA sem texto', () => erros({ complicacoes: { itens: ['OUTRA'] } }), /outraTexto: obrigatorio quando OUTRA/],
    ['texto sem OUTRA', () => erros({ complicacoes: { itens: ['EDEMA'], outraTexto: 'x' } }), /outraTexto: so se aplica/],
    ['dispositivo sem produto nem descrição', () => erros({ dispositivos: [{ sistema: 'UMA_PECA' }] }), /informe o produto do catalogo e\/ou a descricao/],
    ['recorteMm e pré-cortado juntos', () => erros({ dispositivos: [{ recorteMm: 30, preCortado: true, descricao: 'x' }] }), /recorte em mm OU pre-cortado/],
    ['consistência de Bristol não existe', () => erros({ efluente: { consistencia: 'BRISTOL_4' } }), /consistencia: valor invalido/],
    [
      'estoma repetido',
      () => validarModuloOstomia({ avaliacoes: [{ estomaId: '65f00000000000000000d001', desfecho: { situacao: 'EM_ACOMPANHAMENTO' } }, { estomaId: '65f00000000000000000d001', desfecho: { situacao: 'EM_ACOMPANHAMENTO' } }] }),
      /estoma repetido/,
    ],
    ['campo desconhecido (sem escore/alerta)', () => erros({ escore: 3 }), /escore: campo nao permitido/],
  ])('recusa: %s', (_t, fn, esperado) => {
    expect(fn().join(' | ')).toMatch(esperado);
  });

  it('só registro: volume, diâmetro e altura extremos continuam válidos (nenhum limiar clínico, nenhum alerta)', () => {
    expect(erros({ efluente: { volumeMl24h: 5000 }, estoma: { alturaCm: 8, medida: { diametroMm: 90, dataMedida: '2026-12-01' } } })).toEqual([]);
  });

  it('listas e avisos do módulo não trazem rótulo precoce/tardia, Bristol, escore nem semáforo', () => {
    const fonte = [JSON.stringify(COMPLICACOES_ESTOMA), JSON.stringify(AVISOS_OSTOMIA)].join(' ');
    expect(fonte).not.toMatch(/PRECOCE|TARDIA|BRISTOL|ESCORE|SEMAFORO/i);
    expect(AVISOS_OSTOMIA.autocuidado).toBe('Não existe instrumento validado de capacidade de autocuidado.');
  });

  it('dias desde a cirurgia: texto informativo, nunca "precoce/tardia"', () => {
    expect(textoDiasDesdeCirurgia('2026-12-04', '2026-12-14')).toBe('10 dias desde a cirurgia');
    expect(textoDiasDesdeCirurgia('2026-12-13', '2026-12-14')).toBe('1 dia desde a cirurgia');
    expect(textoDiasDesdeCirurgia(undefined, '2026-12-14')).toBeNull();
  });
});

describe('5d — módulo OSTOMIA na consulta', () => {
  it('disponível só para OT: paciente [IU]/[FA] recebe 400', async () => {
    for (const cls of [['IU'], ['FA']]) {
      const m = montarOst({ classificacoes: cls });
      await expect(m.service.criar(dtoBase(moduloOstomia([])), AUTOR)).rejects.toThrow(/nao disponivel para a classificacao/);
    }
  });

  it('estoma inexistente, de outro paciente ou não ativo -> 400; ativo aceito', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    await expect(m.service.criar(dtoBase(moduloOstomia([avOst('65f00000000000000000dfff')])), AUTOR)).rejects.toThrow(/nao encontrado para este paciente/);
    m.est.estomas[0].pacienteId = OUTRO_PACIENTE;
    await expect(m.service.criar(dtoBase(moduloOstomia([avOst(e.id)])), AUTOR)).rejects.toThrow(/nao encontrado para este paciente/);
    m.est.estomas[0].pacienteId = PACIENTE;
    m.est.estomas[0].status = 'REVERTIDO';
    await expect(m.service.criar(dtoBase(moduloOstomia([avOst(e.id)])), AUTOR)).rejects.toThrow(/nao esta ativo/);
    m.est.estomas[0].status = 'ATIVO';
    await expect(m.service.criar(dtoBase(moduloOstomia([avOst(e.id)])), AUTOR)).resolves.toBeDefined();
  });

  it('dados inválidos -> 400 com o NOME do campo, sem o valor digitado', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    await expect(m.service.criar(dtoBase(moduloOstomia([avOst(e.id, { complicacoes: { itens: ['OUTRA'] } })])), AUTOR)).rejects.toThrow(/complicacoes\.outraTexto/);
  });

  it('produto do catálogo citado no dispositivo precisa existir; descrição livre dispensa o código', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    const comCodigo = (codigo: number) => moduloOstomia([avOst(e.id, { dispositivos: [{ produtoCodigo: codigo }] })]);
    await expect(m.service.criar(dtoBase(comCodigo(999)), AUTOR)).rejects.toThrow(/Produto do catalogo nao encontrado/);
    await expect(m.service.criar(dtoBase(comCodigo(101)), AUTOR)).resolves.toBeDefined();
  });

  it('educação e autocuidado entram no módulo, sem escore', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    const c = await m.service.criar(
      dtoBase(
        moduloOstomia([avOst(e.id)], {
          sessoesEducacao: [{ temas: 'troca da bolsa', participantes: ['PACIENTE', 'FAMILIAR'], materialEntregue: 'folheto', descricaoAutocuidado: 'realizou a troca com supervisão' }],
        }),
      ),
      AUTOR,
    );
    expect((c.avaliacao.modulos[0].dados as { sessoesEducacao: unknown[] }).sessoesEducacao).toHaveLength(1);
  });

  it('auditoria da consulta lista só a área do módulo, nunca o conteúdo', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    await m.service.criar(dtoBase(moduloOstomia([avOst(e.id, { efluente: { aspectoUrina: 'turva com sedimento' } })])), AUTOR);
    const ev = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.CONSULTA_ENFERMAGEM_CREATED)![0];
    expect(ev.metadata.modulos).toEqual(['OSTOMIA']);
    expect(JSON.stringify(ev.metadata)).not.toMatch(/turva|sedimento/);
  });
});

describe('5d — desfecho aplicado na ASSINATURA, snapshot e trava', () => {
  const assinarComDesfecho = async (m: ReturnType<typeof montarOst>, estomaId: string, desfecho: Record<string, unknown>, quem = AUTOR) => {
    const c = await m.service.criar(dtoBase(moduloOstomia([avOst(estomaId, { desfecho })])), quem);
    return assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, quem);
  };

  it('rascunho NÃO aplica o desfecho; a assinatura aplica REVERTIDO com o consultaId', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    const c = await m.service.criar(dtoBase(moduloOstomia([avOst(e.id, { desfecho: { situacao: 'REVERTIDO' } })])), AUTOR);
    expect(m.est.estomas[0].status).toBe('ATIVO');
    const assinada = await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    expect(m.est.estomas[0]).toMatchObject({ status: 'REVERTIDO', statusConsultaId: c.id, statusAlteradoPor: 'enf-autor' });
    expect(assinada.desfechoEstomasStatus).toBe(StatusDesfechoEstomas.APLICADO);
    expect(assinada.pendencias).toEqual([]);
    const ev = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.ESTOMA_STATUS_ALTERADO)![0];
    expect(ev.metadata).toMatchObject({ consultaId: c.id, estomaId: e.id, de: 'ATIVO', para: 'REVERTIDO' });
  });

  it('ENCERRADO grava o motivo; EM_ACOMPANHAMENTO não muda nada nem ganha o campo de situação', async () => {
    const m = montarOst();
    const e1 = await m.estomasService.criar(estomaDto(), AUTOR);
    const e2 = await m.estomasService.criar(estomaDto(), AUTOR);
    await assinarComDesfecho(m, e1.id, { situacao: 'ENCERRADO', motivo: 'paciente transferido' });
    expect(m.est.estomas[0]).toMatchObject({ status: 'ENCERRADO', motivoEncerramento: 'paciente transferido' });
    const acompanhamento = await assinarComDesfecho(m, e2.id, { situacao: 'EM_ACOMPANHAMENTO' });
    expect(m.est.estomas[1].status).toBe('ATIVO');
    expect(acompanhamento.desfechoEstomasStatus).toBeUndefined();
  });

  it('FALHA simulada: consulta ASSINADA com PENDENTE_APLICACAO (auditado), estoma continua ATIVO; 200 com pendência', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    m.est.repo.falharAlterarStatus = 1;
    const assinada = await assinarComDesfecho(m, e.id, { situacao: 'REVERTIDO' });
    expect(assinada.status).toBe(StatusConsulta.ASSINADA);
    expect(assinada.desfechoEstomasStatus).toBe(StatusDesfechoEstomas.PENDENTE_APLICACAO);
    expect(assinada.pendencias).toEqual(['DESFECHO_ESTOMAS']);
    expect(m.c.consultas[0].desfechoEstomasStatus).toBe(StatusDesfechoEstomas.PENDENTE_APLICACAO);
    expect(m.est.estomas[0].status).toBe('ATIVO');
    expect(m.eventos()).toEqual(expect.arrayContaining([AuditEvent.ESTOMA_STATUS_NAO_APLICADO, AuditEvent.CONSULTA_DESFECHO_ESTOMAS_PENDENTE]));
  });

  it('reaplicar -> APLICADO com o desfecho GRAVADO; reaplicar 2x é idempotente (sem evento duplicado)', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    m.est.repo.falharAlterarStatus = 1;
    const assinada = await assinarComDesfecho(m, e.id, { situacao: 'REVERTIDO' });

    const r1 = await m.service.aplicarDesfechoEstomas(assinada.id, undefined, COLEGA);
    expect(r1).toMatchObject({ desfechoEstomasStatus: 'APLICADO', aplicadas: [e.id], jaAplicadas: [], conflitos: [], falhas: [] });
    expect(m.est.estomas[0]).toMatchObject({ status: 'REVERTIDO', statusConsultaId: assinada.id });
    const alteracoes = () => m.eventos().filter((x) => x === AuditEvent.ESTOMA_STATUS_ALTERADO).length;
    expect(alteracoes()).toBe(1);

    const r2 = await m.service.aplicarDesfechoEstomas(assinada.id, undefined, AUTOR);
    expect(r2).toMatchObject({ desfechoEstomasStatus: 'APLICADO', aplicadas: [], jaAplicadas: [e.id], conflitos: [] });
    expect(alteracoes()).toBe(1);
    expect(m.eventos()).toContain(AuditEvent.CONSULTA_DESFECHO_ESTOMAS_REAPLICADO);
  });

  it('CONFLITO: estoma já fechado por OUTRA consulta não é sobrescrito; auditado e devolvido', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    m.est.repo.falharAlterarStatus = 1;
    const pendente = await assinarComDesfecho(m, e.id, { situacao: 'REVERTIDO' });
    const outra = await m.service.criar(dtoBase(moduloOstomia([avOst(e.id, { desfecho: { situacao: 'ENCERRADO', motivo: 'alta do servico' } })])), COLEGA);
    await assinarAtual(m, outra.id, { cobranca: { incluidaEmPacote: true } }, undefined, COLEGA);

    const r = await m.service.aplicarDesfechoEstomas(pendente.id, undefined, AUTOR);
    expect(r).toMatchObject({ aplicadas: [], conflitos: [e.id], desfechoEstomasStatus: 'APLICADO' });
    expect(m.est.estomas[0]).toMatchObject({ status: 'ENCERRADO', statusConsultaId: outra.id });
    const ev = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.ESTOMA_DESFECHO_CONFLITO)![0];
    expect(ev.metadata).toMatchObject({ consultaId: pendente.id, estomaId: e.id, fechadoPorConsultaId: outra.id, statusAtual: 'ENCERRADO' });
  });

  it('estoma encerrado por outra consulta ANTES de assinar -> 409, nada assinado', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    const rascunho = await m.service.criar(dtoBase(moduloOstomia([avOst(e.id)])), AUTOR);
    await assinarComDesfecho(m, e.id, { situacao: 'ENCERRADO', motivo: 'encerrado em outra consulta' }, COLEGA);
    await expect(assinarAtual(m, rascunho.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR)).rejects.toBeInstanceOf(ConflictException);
    expect(m.c.consultas.find((c) => c.id === rascunho.id)!.status).toBe(StatusConsulta.RASCUNHO);
  });

  it('reaplicar: rascunho -> 409; SECRETARIA/ADMIN -> 403; outra clínica -> 404', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    const rascunho = await m.service.criar(dtoBase(moduloOstomia([avOst(e.id)])), AUTOR);
    await expect(m.service.aplicarDesfechoEstomas(rascunho.id, undefined, AUTOR)).rejects.toBeInstanceOf(ConflictException);
    for (const quem of [SECRETARIA, ADMIN]) await expect(m.service.aplicarDesfechoEstomas(rascunho.id, undefined, quem)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(m.service.aplicarDesfechoEstomas(rascunho.id, undefined, DE_OUTRA_CLINICA)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('snapshot da identificação gravado na assinatura e coberto pelo selo; correção posterior não altera o registrado', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    const assinada = await assinarComDesfecho(m, e.id, { situacao: 'EM_ACOMPANHAMENTO' });
    expect(assinada.identificacoesEstomas).toEqual([
      expect.objectContaining({ estomaId: e.id, numero: 1, tipo: 'COLOSTOMIA', permanencia: 'TEMPORARIA', construcao: 'TERMINAL', dataCirurgia: '2026-10-01', localizacao: 'fossa ilíaca esquerda', versaoCadastro: 1 }),
    ]);
    await m.estomasService.corrigir(e.id, { ...estomaDto({ localizacao: 'flanco direito' }), motivo: 'local corrigido depois', versao: 1 } as CorrigirEstomaDto, AUTOR);
    const lida = await m.service.obter(assinada.id, undefined, AUTOR);
    expect(lida.integridade).toBe('VALIDA');
    expect(lida.identificacoesEstomas![0]).toMatchObject({ localizacao: 'fossa ilíaca esquerda', versaoCadastro: 1 });
    // Adulterar o snapshot quebra o selo.
    m.c.consultas[0].identificacoesEstomas![0].localizacao = 'adulterado';
    expect((await m.service.obter(assinada.id, undefined, AUTOR)).integridade).toBe('FALHA');
  });

  it('consulta sem módulo Ostomia não ganha campos de estoma e mantém o selo de antes', async () => {
    const m = montarOst();
    const { assinada } = await criarEAssinar(m, { incluidaEmPacote: true });
    expect(assinada.identificacoesEstomas).toBeUndefined();
    expect(assinada.desfechoEstomasStatus).toBeUndefined();
  });

  it('alterar a consulta depois de assinada -> 409 (trava); módulo só muda por adendo', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    const assinada = await assinarComDesfecho(m, e.id, { situacao: 'EM_ACOMPANHAMENTO' });
    await expect(
      m.service.atualizarRascunho(assinada.id, { ...moduloOstomia([avOst(e.id, { estoma: { cor: 'PALIDA' } })]), versao: assinada.versao } as UpdateConsultaDto, AUTOR),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(assinarAtual(m, assinada.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR)).rejects.toBeInstanceOf(ConflictException);
  });

  it('histórico do estoma: só consultas ASSINADAS, medidas com data em ordem, dispositivos em uso; rascunho não entra', async () => {
    const m = montarOst();
    const e = await m.estomasService.criar(estomaDto(), AUTOR);
    const medida = (mm: number, data: string) => ({ estoma: { medida: { diametroMm: mm, dataMedida: data } } });
    const c1 = await m.service.criar(dtoBase(moduloOstomia([avOst(e.id, { ...medida(40, '2026-11-01'), dispositivos: [{ sistema: 'UMA_PECA', descricao: 'bolsa antiga' }] })])), AUTOR);
    await assinarAtual(m, c1.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    const c2 = await m.service.criar(dtoBase(moduloOstomia([avOst(e.id, { ...medida(34, '2026-12-01'), dispositivos: [{ sistema: 'DUAS_PECAS', placa: 'CONVEXA', descricao: 'bolsa atual' }] })])), COLEGA);
    await assinarAtual(m, c2.id, { cobranca: { incluidaEmPacote: true } }, undefined, COLEGA);
    await m.service.criar(dtoBase(moduloOstomia([avOst(e.id, medida(99, '2026-12-10'))])), AUTOR); // rascunho

    const [h] = await m.estomasService.historico({ pacienteId: PACIENTE }, AUTOR);
    expect(h.avaliacoes.map((a) => a.consultaId)).toEqual([c1.id, c2.id]);
    expect(h.medidas.map((x) => [x.dataMedida, x.diametroMm])).toEqual([['2026-11-01', 40], ['2026-12-01', 34]]);
    expect(h.dispositivosEmUso).toEqual([expect.objectContaining({ descricao: 'bolsa atual', placa: 'CONVEXA' })]);
    expect(JSON.stringify(h)).not.toMatch(/alerta|escore|semaforo|precoce|tardia/i);
  });

  it('ativos primeiro na ficha do paciente', async () => {
    const m = montarOst();
    const e1 = await m.estomasService.criar(estomaDto(), AUTOR);
    await m.estomasService.criar(estomaDto(), AUTOR);
    await assinarComDesfecho(m, e1.id, { situacao: 'REVERTIDO' });
    const lista = await m.estomasService.listar({ pacienteId: PACIENTE }, AUTOR);
    expect(lista.map((x) => [x.numero, x.status])).toEqual([[2, 'ATIVO'], [1, 'REVERTIDO']]);
  });
});

// ======================================================================================================================
// R2a — integridade dos anexos: hash recalculado no servidor, cópia definitiva sem URL de envio, manifesto no selo.
// ======================================================================================================================
describe('R2a — integridade dos anexos da consulta', () => {
  const presign = { mimeType: 'image/png' as const, tamanho: 1234, hash: 'A'.repeat(64) };

  async function enviado(storageOpt?: ReturnType<typeof storageFake>) {
    const storage = storageOpt ?? storageFake();
    const m = montar({ storage });
    const c = await m.service.criar(dtoBase(), AUTOR);
    const up = await m.service.criarUploadAnexo(c.id, presign, undefined, AUTOR);
    return { m, c, up, storage };
  }
  const recusa = (m: ReturnType<typeof montar>) => m.auditCreate.mock.calls.filter((x) => x[0].event === AuditEvent.CONSULTA_ANEXO_RECUSADO).map((x) => x[0].metadata);

  it('confirmar COPIA para chave definitiva (sem URL de envio) e lê os bytes DA CÓPIA; o anexo passa a apontar para ela', async () => {
    const { m, c, up, storage } = await enviado();
    const chaveEnvio = storage.createUploadUrl.mock.calls[0][0].key as string;
    const conf = await m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR);

    const [origem, destino] = storage.copiarObjeto.mock.calls[0];
    expect(origem).toBe(`s3://bucket/${chaveEnvio}`);
    expect(destino).toMatch(new RegExp(`^${CLINICA}/consultas/${c.id}/final/${up.anexo.id}-[0-9a-f-]{36}\\.png$`));
    expect(storage.inspecionarObjeto).toHaveBeenCalledWith(`s3://bucket/${destino}`, MAX_DOCUMENT_SIZE_BYTES);
    expect(m.c.anexos[0].url).toBe(`s3://bucket/${destino}`);
    expect(m.c.anexos[0].hashVerificado).toBe(true);
    expect(conf).not.toHaveProperty('url');
    const ev = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.CONSULTA_ANEXO_CONFIRMED)![0];
    expect(ev.metadata).toEqual({ clinicaId: CLINICA, consultaId: c.id, anexoId: up.anexo.id, hashVerificado: true });

    // A leitura usa a cópia definitiva, nunca a chave de envio (que ainda poderia ser sobrescrita pela URL presignada).
    await m.service.urlAcessoAnexo(c.id, up.anexo.id, undefined, AUTOR);
    expect(storage.createReadUrl.mock.calls[0][0]).toBe(`s3://bucket/${destino}`);
  });

  it('SHA-256 dos bytes diferente do declarado -> 422, auditado (motivo HASH), anexo NÃO confirmado', async () => {
    const storage = storageFake();
    storage.inspecionarObjeto.mockResolvedValueOnce({ tamanho: 1234, sha256: 'f'.repeat(64), inicio: MAGIC['image/png'] });
    const { m, c, up } = await enviado(storage);
    await expect(m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR)).rejects.toThrow(/conteudo do arquivo enviado nao confere/);
    expect(m.c.anexos[0].confirmadoEm).toBeNull();
    expect(recusa(m)).toEqual([{ clinicaId: CLINICA, consultaId: c.id, anexoId: up.anexo.id, motivo: 'HASH' }]);
    expect(await m.service.listarAnexos(c.id, undefined, AUTOR)).toEqual([]);
  });

  it('o hash declarado é comparado sem diferenciar maiúsculas (o servidor normaliza no presign)', async () => {
    const { m, c, up } = await enviado();
    await expect(m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR)).resolves.toMatchObject({ hash: 'a'.repeat(64) });
  });

  it('formato real diferente do declarado (PDF enviado como PNG) -> 422, motivo FORMATO', async () => {
    const storage = storageFake();
    storage.inspecionarObjeto.mockResolvedValueOnce({ tamanho: 1234, sha256: 'a'.repeat(64), inicio: MAGIC['application/pdf'] });
    const { m, c, up } = await enviado(storage);
    await expect(m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(recusa(m)[0]).toMatchObject({ motivo: 'FORMATO' });
  });

  it('bytes lidos com tamanho diferente, ou acima do limite (leitura interrompida) -> 422, motivo TAMANHO', async () => {
    const storage = storageFake();
    storage.inspecionarObjeto
      .mockResolvedValueOnce({ tamanho: 999, sha256: 'a'.repeat(64), inicio: MAGIC['image/png'] })
      .mockRejectedValueOnce(new ObjetoMaiorQueOLimiteError());
    const { m, c, up } = await enviado(storage);
    await expect(m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR)).rejects.toThrow(/tamanho do arquivo/);
    await expect(m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR)).rejects.toThrow(/tamanho do arquivo/);
    expect(recusa(m).map((x) => x.motivo)).toEqual(['TAMANHO', 'TAMANHO']);
  });

  it('storage indisponível na cópia ou na leitura -> 503 (não é recusa: nada auditado como RECUSADO)', async () => {
    const storage = storageFake();
    storage.copiarObjeto.mockRejectedValueOnce(new Error('r2 fora'));
    storage.inspecionarObjeto.mockRejectedValueOnce(new Error('r2 fora'));
    const { m, c, up } = await enviado(storage);
    await expect(m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(recusa(m)).toEqual([]);
    await expect(m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR)).resolves.toMatchObject({ id: up.anexo.id });
  });

  it('confirmação é gravada só uma vez: chamada repetida devolve o já confirmado sem copiar de novo', async () => {
    const { m, c, up, storage } = await enviado();
    await m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR);
    const url = m.c.anexos[0].url;
    await m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR);
    expect(storage.copiarObjeto).toHaveBeenCalledTimes(1);
    expect(m.c.anexos[0].url).toBe(url);
  });

  it('corrida: outra confirmação gravou primeiro -> devolve a gravada, sem trocar a URL', async () => {
    const { m, c, up } = await enviado();
    const original = m.c.repo.confirmarAnexo.bind(m.c.repo);
    m.c.repo.confirmarAnexo = async (clinicaId, consultaId, anexoId, dados) => {
      await original(clinicaId, consultaId, anexoId, { ...dados, url: 's3://bucket/outra-tela' }); // a outra tela ganha
      return original(clinicaId, consultaId, anexoId, dados);
    };
    await expect(m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR)).resolves.toMatchObject({ id: up.anexo.id });
    expect(m.c.anexos[0].url).toBe('s3://bucket/outra-tela');
  });

  it('assinatura sela o MANIFESTO dos anexos confirmados; adulterar hash do manifesto -> FALHA', async () => {
    const { m, c, up } = await enviado();
    await m.service.confirmarUploadAnexo(c.id, up.anexo.id, undefined, AUTOR);
    await m.service.criarUploadAnexo(c.id, { ...presign, hash: 'c'.repeat(64) }, undefined, AUTOR); // nunca confirmado
    await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);

    const assinada = m.c.consultas.find((x) => x.id === c.id)!;
    expect(assinada.manifestoAnexos).toEqual([{ id: up.anexo.id, hash: 'a'.repeat(64), mimeType: 'image/png', tamanho: 1234 }]);
    expect((await m.service.obter(c.id, undefined, COLEGA)).integridade).toBe('VALIDA');

    assinada.manifestoAnexos![0].hash = 'e'.repeat(64);
    expect((await m.service.obter(c.id, undefined, COLEGA)).integridade).toBe('FALHA');
  });

  it('consulta sem anexo confirmado: sem manifesto e o selo é EXATAMENTE o de antes da R2a', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    const assinada = m.c.consultas.find((x) => x.id === c.id)!;
    expect(assinada).not.toHaveProperty('manifestoAnexos');
    const data = new Date('2026-12-15T12:00:00Z');
    const comManifestoVazio = { ...assinada, manifestoAnexos: undefined };
    expect(m.service.hashAssinatura(assinada, 'COREN', data)).toBe(m.service.hashAssinatura(comManifestoVazio, 'COREN', data));
    expect(m.service.hashAssinatura(assinada, 'COREN', data)).not.toBe(
      m.service.hashAssinatura({ ...assinada, manifestoAnexos: [{ id: 'x', hash: 'a'.repeat(64), mimeType: 'image/png', tamanho: 1 }] }, 'COREN', data),
    );
  });
});

describe('R2a — formatoConfere e manifestoAnexos', () => {
  it('confere a assinatura de PDF, PNG e JPEG e recusa o resto', () => {
    expect(formatoConfere('application/pdf', MAGIC['application/pdf'])).toBe(true);
    expect(formatoConfere('image/png', MAGIC['image/png'])).toBe(true);
    expect(formatoConfere('image/jpeg', MAGIC['image/jpeg'])).toBe(true);
    expect(formatoConfere('image/png', MAGIC['image/jpeg'])).toBe(false);
    expect(formatoConfere('image/jpeg', Buffer.from([0xff]))).toBe(false); // curto demais
    expect(formatoConfere('application/dicom', Buffer.from('DICM'))).toBe(false);
  });

  it('manifesto: só confirmados, ordenado por id, sem URL; vazio -> undefined', () => {
    const base = { hash: 'a'.repeat(64), mimeType: 'image/png', tamanho: 1, url: 's3://x' };
    expect(manifestoAnexos([{ ...base, id: 'b', confirmadoEm: new Date() }, { ...base, id: 'a', confirmadoEm: new Date(), lesaoId: 'L1' }, { ...base, id: 'c', confirmadoEm: null }])).toEqual([
      { id: 'a', hash: base.hash, mimeType: 'image/png', tamanho: 1, lesaoId: 'L1' },
      { id: 'b', hash: base.hash, mimeType: 'image/png', tamanho: 1 },
    ]);
    expect(manifestoAnexos([{ ...base, id: 'c', confirmadoEm: null }])).toBeUndefined();
  });
});

describe('R2b — regravar a auditoria pendente da assinatura (rota da central)', () => {
  it('qualquer enfermeiro da clínica regrava; o evento segue em nome de quem assinou; idempotente', async () => {
    const m = montar();
    m.auditCreate.mockImplementation((e: { event: string }) =>
      e.event === AuditEvent.CONSULTA_ENFERMAGEM_SIGNED && !m.c.consultas[0].auditoriaAssinaturaPendente ? Promise.reject(new Error('indisponivel')) : Promise.resolve(undefined),
    );
    const c = await m.service.criar(dtoBase(), AUTOR);
    await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    expect(m.c.consultas[0].auditoriaAssinaturaPendente).toBe(true);

    await expect(m.service.regravarAuditoriaAssinatura(c.id, undefined, COLEGA)).resolves.toEqual({ consultaId: c.id, auditoriaPendente: false });
    const ev = m.auditCreate.mock.calls.filter((x) => x[0].event === AuditEvent.CONSULTA_ENFERMAGEM_SIGNED).pop()![0];
    expect(ev.userId).toBe(AUTOR.user.sub);
    expect(ev.metadata).toMatchObject({ regravado: true, lidoPor: COLEGA.user.sub });

    const antes = m.auditCreate.mock.calls.length;
    await expect(m.service.regravarAuditoriaAssinatura(c.id, undefined, COLEGA)).resolves.toEqual({ consultaId: c.id, auditoriaPendente: false });
    expect(m.auditCreate.mock.calls.length).toBe(antes);
  });

  it('auditoria ainda indisponível -> continua pendente (200, auditoriaPendente: true); rascunho -> 409; não enfermeiro -> 403', async () => {
    const m = montar();
    m.auditCreate.mockImplementation((e: { event: string }) => (e.event === AuditEvent.CONSULTA_ENFERMAGEM_SIGNED ? Promise.reject(new Error('fora')) : Promise.resolve(undefined)));
    const c = await m.service.criar(dtoBase(), AUTOR);
    await expect(m.service.regravarAuditoriaAssinatura(c.id, undefined, AUTOR)).rejects.toBeInstanceOf(ConflictException);
    await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true } }, undefined, AUTOR);
    await expect(m.service.regravarAuditoriaAssinatura(c.id, undefined, AUTOR)).resolves.toEqual({ consultaId: c.id, auditoriaPendente: true });
    await expect(m.service.regravarAuditoriaAssinatura(c.id, undefined, ADMIN)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

// ======================================================================================================================
// R2d — política de completude: item-chave vazio precisa ser marcado na assinatura; a marcação fica gravada e selada.
// ======================================================================================================================
describe('R2d — completude na assinatura da consulta', () => {
  const NSA = SituacaoFalta.NAO_SE_APLICA;
  const NR = SituacaoFalta.NAO_REALIZADO;
  // dtoBase + classificação IU: faltam módulo de incontinência, prescrição e evolução.
  const marcacoesBase = [
    { item: 'MODULO_INCONTINENCIA', situacao: NR, motivo: '  paciente recusou o exame hoje  ' },
    { item: 'PRESCRICAO', situacao: NSA },
    { item: 'EVOLUCAO', situacao: NSA },
  ];

  it('sem marcar os itens vazios -> 422 listando cada um; nada é gravado', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    const erro = await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true }, completude: [] }, undefined, AUTOR).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(UnprocessableEntityException);
    const msg = (erro as Error).message;
    expect(msg).toMatch(/MODULO_INCONTINENCIA/);
    expect(msg).toMatch(/PRESCRICAO/);
    expect(msg).toMatch(/EVOLUCAO/);
    expect(msg).not.toMatch(/DIAGNOSTICO|DADOS_SUBJETIVOS/);
    expect(m.c.consultas[0].status).toBe(StatusConsulta.RASCUNHO);
  });

  it('marcações válidas: assina, grava normalizado (motivo aparado, ordem das etapas), entra no selo; adulterar -> FALHA', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true }, completude: [...marcacoesBase].reverse() }, undefined, AUTOR);
    const gravada = m.c.consultas[0];
    expect(gravada.completude).toEqual([
      { item: 'MODULO_INCONTINENCIA', situacao: NR, motivo: 'paciente recusou o exame hoje' },
      { item: 'PRESCRICAO', situacao: NSA },
      { item: 'EVOLUCAO', situacao: NSA },
    ]);
    expect((await m.service.obter(c.id, undefined, COLEGA)).integridade).toBe('VALIDA');
    const ev = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.CONSULTA_ENFERMAGEM_SIGNED)![0];
    expect(ev.metadata).toMatchObject({ faltasMarcadas: 3 });
    expect(JSON.stringify(ev)).not.toMatch(/recusou/);

    gravada.completude![0] = { item: ItemCompletude.MODULO_INCONTINENCIA, situacao: NSA };
    expect((await m.service.obter(c.id, undefined, COLEGA)).integridade).toBe('FALHA');
  });

  it('"não realizado" exige motivo de 10+; "não se aplica" não aceita motivo; item preenchido não pode ser marcado; item repetido/estranho recusado', async () => {
    const m = montar();
    const c = await m.service.criar(dtoBase(), AUTOR);
    const tentar = (completude: unknown[]) => assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true }, completude }, undefined, AUTOR);
    const resto = marcacoesBase.slice(1);
    await expect(tentar([{ item: 'MODULO_INCONTINENCIA', situacao: NR, motivo: 'curto' }, ...resto])).rejects.toThrow(/minimo de 10/);
    await expect(tentar([{ item: 'MODULO_INCONTINENCIA', situacao: NSA, motivo: 'qualquer coisa' }, ...resto])).rejects.toThrow(/nao leva motivo/);
    await expect(tentar([...marcacoesBase, { item: 'DIAGNOSTICO', situacao: NSA }])).rejects.toThrow(/DIAGNOSTICO esta preenchido/);
    await expect(tentar([...marcacoesBase, { item: 'EVOLUCAO', situacao: NSA }])).rejects.toThrow(/mais de uma vez/);
    await expect(tentar([...resto, { item: 'MODULO_INCONTINENCIA', situacao: 'TALVEZ' }])).rejects.toThrow(/situacao: invalida/);
    await expect(tentar([...resto, { item: 'MODULO_INCONTINENCIA', situacao: NSA, extra: 1 }])).rejects.toThrow(/campos nao permitidos/);
    expect(m.c.consultas[0].status).toBe(StatusConsulta.RASCUNHO);
  });

  it('consulta completa: assina sem marcação e sem campo `completude` (selo idêntico ao de antes da R2d)', async () => {
    const m = montar({ classificacoes: [] });
    const c = await m.service.criar(
      dtoBase({ planejamento: { prescricaoEnfermagem: ['orientar ingesta hídrica'] }, evolucao: { texto: 'evolui bem' } } as never),
      AUTOR,
    );
    await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true }, completude: [] }, undefined, AUTOR);
    expect(m.c.consultas[0].status).toBe(StatusConsulta.ASSINADA);
    expect(m.c.consultas[0]).not.toHaveProperty('completude');
  });

  it('módulo exigido conforme a classificação ATUAL do paciente (FA + OT -> ferida e ostomia)', async () => {
    const m = montar({ classificacoes: [ClassificacaoArea.FA, ClassificacaoArea.OT] });
    const c = await m.service.criar(dtoBase(), AUTOR);
    const erro = await assinarAtual(m, c.id, { cobranca: { incluidaEmPacote: true }, completude: [] }, undefined, AUTOR).catch((e: Error) => e.message);
    expect(erro).toMatch(/MODULO_FERIDA/);
    expect(erro).toMatch(/MODULO_OSTOMIA/);
    expect(erro).not.toMatch(/MODULO_INCONTINENCIA/);
  });
});

describe('R2d — itensFaltantes / validarMarcacoesFalta (regra compartilhada API + web)', () => {
  const completa = {
    avaliacao: { dadosSubjetivos: 's', dadosObjetivos: 'o', modulos: [{ area: 'INCONTINENCIA_ANAL', dados: { anamnese: { queixa: 'x' } } }] },
    diagnosticos: [{ texto: 'd' }],
    planejamento: { prescricaoEnfermagem: ['p'] },
    evolucao: { texto: 'e' },
  };

  it('campos-chave: espaços contam como vazio; listas precisam de ao menos 1 item com texto', () => {
    expect(itensFaltantes(completa, [ClassificacaoArea.IU])).toEqual([]);
    expect(
      itensFaltantes({ avaliacao: { dadosSubjetivos: '  ', dadosObjetivos: null }, diagnosticos: [{ texto: ' ' }], planejamento: { prescricaoEnfermagem: ['', '  '] }, evolucao: {} }, []),
    ).toEqual(['DADOS_SUBJETIVOS', 'DADOS_OBJETIVOS', 'DIAGNOSTICO', 'PRESCRICAO', 'EVOLUCAO']);
    expect(itensFaltantes({}, null)).toEqual(['DADOS_SUBJETIVOS', 'DADOS_OBJETIVOS', 'DIAGNOSTICO', 'PRESCRICAO', 'EVOLUCAO']);
  });

  it('módulo: IU aceita urinário OU anal; módulo adicionado mas vazio conta como faltante; sem classificação não exige', () => {
    const semModulo = { ...completa, avaliacao: { ...completa.avaliacao, modulos: [] } };
    expect(itensFaltantes(semModulo, [ClassificacaoArea.IU])).toEqual(['MODULO_INCONTINENCIA']);
    const vazio = { ...completa, avaliacao: { ...completa.avaliacao, modulos: [{ area: 'IU', dados: { anamnese: { queixa: '  ' }, lista: [] } }] } };
    expect(itensFaltantes(vazio, [ClassificacaoArea.IU])).toEqual(['MODULO_INCONTINENCIA']);
    const urinario = { ...completa, avaliacao: { ...completa.avaliacao, modulos: [{ area: 'IU', dados: { testeAbsorvente: { realizado: false } } }] } };
    expect(itensFaltantes(urinario, [ClassificacaoArea.IU])).toEqual([]);
    expect(itensFaltantes(semModulo, [])).toEqual([]);
    expect(itensFaltantes(completa, [ClassificacaoArea.FA])).toEqual(['MODULO_FERIDA']);
  });

  it('validar: lista ausente equivale a vazia; não-lista recusada; resultado só com marcações válidas', () => {
    expect(validarMarcacoesFalta([], undefined)).toEqual({ erros: [], marcacoes: [] });
    expect(validarMarcacoesFalta([], { item: 'EVOLUCAO' }).erros).toEqual(['completude: deve ser uma lista']);
    const r = validarMarcacoesFalta([ItemCompletude.EVOLUCAO], [{ item: 'EVOLUCAO', situacao: 'NAO_REALIZADO', motivo: 'x'.repeat(501) }]);
    expect(r.erros[0]).toMatch(/maximo de 500/);
    expect(r.marcacoes).toEqual([]);
  });
});

// ======================================================================================================================
// R2e — consentimento por finalidade e versão do termo, com termo assinado anexado (decisões do Erico, 18/12/2026).
// ======================================================================================================================
describe('R2e — consentimentos do paciente por finalidade', () => {
  const IMG = FinalidadeConsentimento.IMAGEM_PRONTUARIO;
  const ENS = FinalidadeConsentimento.ENSINO;
  const termo = { pacienteId: PACIENTE, mimeType: 'application/pdf' as const, tamanho: 1234, hash: 'd'.repeat(64) };
  async function termoConfirmado(m: ReturnType<typeof montar>, pacienteId = PACIENTE) {
    const up = await m.consentimentosService.criarUploadTermo({ ...termo, pacienteId }, AUTOR);
    await m.consentimentosService.confirmarUploadTermo(up.anexo.id, undefined, AUTOR);
    return up.anexo.id;
  }
  const dto = (anexoTermoId: string, over: Record<string, unknown> = {}) => ({
    pacienteId: PACIENTE,
    finalidade: IMG,
    versaoTermo: versaoVigenteTermo(IMG).versao,
    obtidoEm: '2026-12-10T10:00:00.000Z',
    anexoTermoId,
    ...over,
  });

  it('quadro: as 3 finalidades com a versão vigente do termo; nada registrado = sem consentimento', async () => {
    const m = montar();
    const r = await m.consentimentosService.listar({ pacienteId: PACIENTE }, AUTOR);
    expect(r.finalidades.map((f) => [f.finalidade, f.versaoVigente.versao, f.atual])).toEqual([
      ['IMAGEM_PRONTUARIO', 'imagem-2026-12-v1', null],
      ['ENSINO', 'ensino-2026-12-v1', null],
      ['PUBLICACAO_CIENTIFICA', 'publicacao-2026-12-v1', null],
    ]);
    expect(await m.consentimentosService.vigente(CLINICA, PACIENTE, IMG)).toBe(false);
  });

  it('sem termo assinado CONFIRMADO não registra; termo de outro paciente não serve; versão antiga e data futura recusadas', async () => {
    const m = montar();
    const pendente = await m.consentimentosService.criarUploadTermo(termo, AUTOR);
    await expect(m.consentimentosService.registrar(dto(pendente.anexo.id), AUTOR)).rejects.toThrow(/ainda nao confirmado/);
    await expect(m.consentimentosService.registrar(dto('65f0000000000000000000ff'), AUTOR)).rejects.toThrow(/Termo assinado nao encontrado/);
    const doOutro = await termoConfirmado(m, OUTRO_PACIENTE);
    await expect(m.consentimentosService.registrar(dto(doOutro), AUTOR)).rejects.toThrow(/Termo assinado nao encontrado/);
    const ok = await termoConfirmado(m);
    await expect(m.consentimentosService.registrar(dto(ok, { versaoTermo: 'imagem-2020-v0' }), AUTOR)).rejects.toThrow(/vigente e imagem-2026-12-v1/);
    await expect(m.consentimentosService.registrar(dto(ok, { obtidoEm: '2999-01-01T00:00:00.000Z' }), AUTOR)).rejects.toThrow(/futuro/);
    expect(m.cons.lista).toHaveLength(0);
  });

  it('registra por finalidade (independentes); segundo vigente da MESMA finalidade -> 409; revogar encerra e permite novo', async () => {
    const m = montar();
    const anexo = await termoConfirmado(m);
    const img = await m.consentimentosService.registrar(dto(anexo), AUTOR);
    expect(img).toMatchObject({ finalidade: IMG, versaoTermo: 'imagem-2026-12-v1', anexoTermoId: anexo, situacao: 'VIGENTE', registradoPor: 'enf-autor' });
    // Um mesmo termo assinado pode cobrir mais de uma finalidade (termo com várias opções marcadas).
    await m.consentimentosService.registrar(dto(anexo, { finalidade: ENS, versaoTermo: versaoVigenteTermo(ENS).versao }), AUTOR);
    await expect(m.consentimentosService.registrar(dto(anexo), AUTOR)).rejects.toBeInstanceOf(ConflictException);
    expect(await m.consentimentosService.vigente(CLINICA, PACIENTE, IMG)).toBe(true);

    const rev = await m.consentimentosService.revogar(img.id, undefined, COLEGA);
    expect(rev).toMatchObject({ situacao: 'REVOGADO', revogadoPor: 'enf-colega' });
    await expect(m.consentimentosService.revogar(img.id, undefined, AUTOR)).rejects.toBeInstanceOf(NotFoundException);
    expect(await m.consentimentosService.vigente(CLINICA, PACIENTE, IMG)).toBe(false);
    expect(await m.consentimentosService.vigente(CLINICA, PACIENTE, ENS)).toBe(true);
    await expect(m.consentimentosService.registrar(dto(anexo), AUTOR)).resolves.toMatchObject({ situacao: 'VIGENTE' });

    const ev = m.auditCreate.mock.calls.find((x) => x[0].event === AuditEvent.CONSENTIMENTO_PACIENTE_REGISTRADO)![0];
    expect(ev.metadata).toEqual({ clinicaId: CLINICA, pacienteId: PACIENTE, consentimentoId: img.id, finalidade: IMG, versaoTermo: 'imagem-2026-12-v1', anexoTermoId: anexo });
  });

  describe('versão nova do termo', () => {
    const versoes = VERSOES_TERMO_CONSENTIMENTO[IMG] as VersaoTermoConsentimento[];
    afterEach(() => versoes.splice(1));

    it('que EXIGE renovação: o antigo vira "renovação necessária" (foto bloqueada); o novo registro o SUBSTITUI, sem apagar', async () => {
      const m = montar();
      const anexo = await termoConfirmado(m);
      const antigo = await m.consentimentosService.registrar(dto(anexo), AUTOR);
      versoes.push({ versao: 'imagem-2027-01-v2', publicadaEm: '2027-01-10', exigeRenovacao: true, nota: 'nova finalidade' });

      expect(await m.consentimentosService.vigente(CLINICA, PACIENTE, IMG)).toBe(false);
      const quadro = await m.consentimentosService.listar({ pacienteId: PACIENTE }, AUTOR);
      expect(quadro.finalidades[0]).toMatchObject({ versaoVigente: { versao: 'imagem-2027-01-v2' }, atual: { id: antigo.id, situacao: 'RENOVACAO_NECESSARIA' } });
      await expect(m.consentimentosService.registrar(dto(anexo, { versaoTermo: 'imagem-2026-12-v1' }), AUTOR)).rejects.toThrow(/desatualizada/);

      const novoTermo = await termoConfirmado(m);
      const novo = await m.consentimentosService.registrar(dto(novoTermo, { versaoTermo: 'imagem-2027-01-v2' }), AUTOR);
      expect(novo.situacao).toBe('VIGENTE');
      expect(m.cons.lista.find((c) => c.id === antigo.id)).toMatchObject({ substituidoPor: 'enf-autor' });
      expect(m.cons.lista).toHaveLength(2);
      const ev = m.auditCreate.mock.calls.filter((x) => x[0].event === AuditEvent.CONSENTIMENTO_PACIENTE_REGISTRADO).pop()![0];
      expect(ev.metadata).toMatchObject({ substituiu: antigo.id });
    });

    it('que NÃO exige renovação (só redação): o antigo continua vigente', async () => {
      const m = montar();
      await m.consentimentosService.registrar(dto(await termoConfirmado(m)), AUTOR);
      versoes.push({ versao: 'imagem-2027-01-v2', publicadaEm: '2027-01-10', exigeRenovacao: false, nota: 'redação' });
      expect(await m.consentimentosService.vigente(CLINICA, PACIENTE, IMG)).toBe(true);
    });
  });

  it('termo: hash dos bytes diferente -> 422 auditado; ler termo não confirmado -> 404; confirmado -> URL auditada', async () => {
    const storage = storageFake();
    const m = montar({ storage });
    const up = await m.consentimentosService.criarUploadTermo(termo, AUTOR);
    await expect(m.consentimentosService.urlTermo(up.anexo.id, undefined, AUTOR)).rejects.toBeInstanceOf(NotFoundException);
    storage.inspecionarObjeto.mockResolvedValueOnce({ tamanho: 1234, sha256: 'f'.repeat(64), inicio: MAGIC['application/pdf'] });
    await expect(m.consentimentosService.confirmarUploadTermo(up.anexo.id, undefined, AUTOR)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(m.eventos()).toContain(AuditEvent.CONSENTIMENTO_TERMO_RECUSADO);
    await m.consentimentosService.confirmarUploadTermo(up.anexo.id, undefined, AUTOR);
    expect(storage.copiarObjeto.mock.calls.pop()![1]).toMatch(new RegExp(`^${CLINICA}/consentimentos/${PACIENTE}/final/`));
    await expect(m.consentimentosService.urlTermo(up.anexo.id, undefined, COLEGA)).resolves.toMatchObject({ url: 'https://r2/get/assinada' });
    expect(m.eventos()).toContain(AuditEvent.CONSENTIMENTO_TERMO_VIEW_URL_CREATED);
  });

  it('só ENFERMEIRO da clínica: ADMIN/SECRETARIA -> 403; outra clínica -> 404', async () => {
    const m = montar();
    for (const quem of [SECRETARIA, ADMIN]) {
      await expect(m.consentimentosService.listar({ pacienteId: PACIENTE }, quem)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(m.consentimentosService.criarUploadTermo(termo, quem)).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(m.consentimentosService.listar({ pacienteId: PACIENTE }, DE_OUTRA_CLINICA)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('situação: versão desconhecida = renovação necessária; revogado e substituído têm prioridade', () => {
    expect(situacaoConsentimento({ finalidade: IMG, versaoTermo: 'nao-existe' })).toBe('RENOVACAO_NECESSARIA');
    expect(situacaoConsentimento({ finalidade: IMG, versaoTermo: 'nao-existe', revogadoEm: new Date() })).toBe('REVOGADO');
    expect(situacaoConsentimento({ finalidade: IMG, versaoTermo: 'imagem-2026-12-v1', substituidoEm: new Date() })).toBe('SUBSTITUIDO');
    expect(situacaoConsentimento({ finalidade: IMG, versaoTermo: 'imagem-2026-12-v1' })).toBe('VIGENTE');
  });
});
