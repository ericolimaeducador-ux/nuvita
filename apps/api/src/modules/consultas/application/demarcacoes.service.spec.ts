import 'reflect-metadata';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AuthTokenPayload, Papel } from '../../../../../../packages/shared/src/auth';
import {
  AVISOS_DEMARCACAO,
  avisosDemarcacao,
  descricaoDemarcado,
  validarConteudoDemarcacao,
} from '../../../../../../packages/shared/src/consulta';
import { AppConfigService } from '../../../common/security/config.service';
import { AuditLogRepository } from '../../auth/application/ports/audit-log.repository';
import { UserRepository } from '../../auth/application/ports/user.repository';
import { AuditEvent } from '../../auth/domain/audit-event.enum';
import { PacientesService } from '../../pacientes/application/pacientes.service';
import { AdendoDemarcacao, AnexoDemarcacao, Demarcacao, StatusDemarcacao } from '../domain/demarcacao.entity';
import { DemarcacaoMongoRepository } from '../infrastructure/mongo/demarcacao-mongo.repository';
import { DemarcacoesController } from '../presentation/demarcacoes.controller';
import { DemarcacaoRequestContext, DemarcacoesService } from './demarcacoes.service';
import { AssinarDemarcacaoDto, CreateAdendoDemarcacaoDto, PresignAnexoDemarcacaoDto, UpdateDemarcacaoDto } from './dto/demarcacao.dto';
import { LesoesService } from './lesoes.service';
import { DemarcacaoRepository } from './ports/demarcacao.repository';

const PACIENTE = '65f000000000000000000001';
const CLINICA = 'clinica-1';
const usuario = (papel: Papel, sub = 'enf-autor', clinicaId = CLINICA): AuthTokenPayload => ({ sub, email: `${sub}@nuvita.test`, papel, clinicaId, jti: 'j', typ: 'access' as const });
const ctx = (u: AuthTokenPayload): DemarcacaoRequestContext => ({ ip: '127.0.0.1', userAgent: 'jest', user: u });
const AUTOR = ctx(usuario(Papel.ENFERMEIRO));
const COLEGA = ctx(usuario(Papel.ENFERMEIRO, 'enf-colega'));
const SECRETARIA = ctx(usuario(Papel.SECRETARIA, 'sec'));
const ADMIN = ctx(usuario(Papel.ADMIN, 'adm'));
const SUPER = ctx(usuario(Papel.SUPER_ADMIN, 'root'));
const OUTRA_CLINICA = ctx(usuario(Papel.ENFERMEIRO, 'enf-x', 'clinica-2'));

const conteudo = (over: Record<string, unknown> = {}) => ({
  data: '2026-12-01',
  cirurgiaPrevista: 'colectomia',
  tipoPrevisto: 'COLOSTOMIA',
  posicoesExaminadas: ['EM_PE', 'DEITADO', 'SENTADO', 'INCLINADO'],
  locais: [
    { descricao: 'quadrante inferior esquerdo', posicao: 'sentado', primeiraEscolha: true, observacoes: 'longe da prega' },
    { descricao: 'quadrante inferior direito', primeiraEscolha: false },
  ],
  ...over,
});

// R2a: bytes iniciais de cada formato (o fake de storage devolve o "arquivo honesto" que foi presignado).
const MAGIC: Record<string, Buffer> = {
  'application/pdf': Buffer.from('%PDF-1.7'),
  'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/jpeg': Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
};
type EnvioFake = { sha256: string; tamanho: number; inicio: Buffer };

function emMemoria() {
  const lista: Demarcacao[] = [];
  const adendos: AdendoDemarcacao[] = [];
  const anexos: AnexoDemarcacao[] = [];
  const repo: DemarcacaoRepository & { aoAssinar?: () => Promise<void>; forcarCorridaAdendo?: number } = {
    async create(d) {
      const x = { ...d, id: `65f0000000000000000f${String(lista.length + 1).padStart(4, '0')}`, status: StatusDemarcacao.RASCUNHO, versao: 1, criadoEm: new Date(), atualizadoEm: new Date() } as Demarcacao;
      lista.push(x);
      return { ...x };
    },
    async findById(clinicaId, id) {
      const x = lista.find((d) => d.id === id && d.clinicaId === clinicaId);
      return x ? { ...x } : null;
    },
    async listByPaciente(clinicaId, pacienteId) {
      return lista.filter((d) => d.clinicaId === clinicaId && d.pacienteId === pacienteId).map((d) => ({ ...d }));
    },
    async listarComAuditoriaPendente(clinicaId, limite) {
      return lista
        .filter((d) => d.clinicaId === clinicaId && d.status === StatusDemarcacao.ASSINADA && d.auditoriaAssinaturaPendente === true)
        .slice(0, limite)
        .map((d) => ({ ...d }));
    },
    async updateRascunho(clinicaId, id, autorId, versao, c) {
      const x = lista.find((d) => d.id === id && d.clinicaId === clinicaId && d.realizadaPor === autorId && d.status === StatusDemarcacao.RASCUNHO && d.versao === versao);
      if (!x) return null;
      Object.assign(x, { conteudo: c, versao: versao + 1 });
      return { ...x };
    },
    async assinar(clinicaId, id, autorId, versao, assinatura, manifestoAnexos) {
      if (repo.aoAssinar) { const f = repo.aoAssinar; repo.aoAssinar = undefined; await f(); }
      const x = lista.find((d) => d.id === id && d.clinicaId === clinicaId && d.realizadaPor === autorId && d.status === StatusDemarcacao.RASCUNHO && d.versao === versao);
      if (!x) return null;
      Object.assign(x, { status: StatusDemarcacao.ASSINADA, assinatura, ...(manifestoAnexos ? { manifestoAnexos } : {}) });
      return { ...x };
    },
    async marcarAuditoriaAssinatura(clinicaId, id, pendente) {
      const x = lista.find((d) => d.id === id && d.clinicaId === clinicaId);
      if (!x) return;
      if (pendente) x.auditoriaAssinaturaPendente = true;
      else delete x.auditoriaAssinaturaPendente;
    },
    async listAdendos(clinicaId, demarcacaoId) {
      return adendos.filter((a) => a.clinicaId === clinicaId && a.demarcacaoId === demarcacaoId).sort((a, b) => a.numero - b.numero);
    },
    async ultimoNumeroAdendo(clinicaId, demarcacaoId) {
      if (repo.forcarCorridaAdendo && repo.forcarCorridaAdendo-- > 0) return 0;
      return Math.max(0, ...adendos.filter((a) => a.clinicaId === clinicaId && a.demarcacaoId === demarcacaoId).map((a) => a.numero));
    },
    async createAdendo(data) {
      if (adendos.some((a) => a.demarcacaoId === data.demarcacaoId && a.numero === data.numero)) throw Object.assign(new Error('dup'), { code: 11000 });
      const a = { ...data, id: `a${adendos.length + 1}`, criadoEm: new Date() };
      adendos.push(a);
      return a;
    },
    async createAnexo(data) {
      const a = { ...data, id: `65f0000000000000000a${String(anexos.length + 1).padStart(4, '0')}`, criadoEm: new Date() } as AnexoDemarcacao;
      anexos.push(a);
      return { ...a };
    },
    async findAnexo(clinicaId, demarcacaoId, anexoId) {
      const a = anexos.find((x) => x.id === anexoId && x.clinicaId === clinicaId && x.demarcacaoId === demarcacaoId);
      return a ? { ...a } : null;
    },
    async listAnexos(clinicaId, demarcacaoId) {
      return anexos.filter((x) => x.clinicaId === clinicaId && x.demarcacaoId === demarcacaoId).map((x) => ({ ...x }));
    },
    async confirmarAnexo(clinicaId, demarcacaoId, anexoId, dados) {
      const a = anexos.find((x) => x.id === anexoId && x.clinicaId === clinicaId && x.demarcacaoId === demarcacaoId && x.confirmadoEm == null);
      if (!a) return null;
      Object.assign(a, { confirmadoEm: dados.confirmadoEm, url: dados.url, hashVerificado: true });
      return { ...a };
    },
  };
  return { repo, lista, adendos, anexos };
}

function montar(opts: { classificacoes?: string[]; coren?: string; consentimento?: boolean } = {}) {
  const m = emMemoria();
  const auditCreate = jest.fn().mockResolvedValue(undefined);
  const pacientes = {
    classificacoesDoPaciente: jest.fn().mockImplementation((clinicaId: string) => Promise.resolve(clinicaId === CLINICA ? opts.classificacoes ?? ['OT'] : null)),
  };
  const consentimento = { vigente: opts.consentimento ?? true };
  const lesoes = { temConsentimentoImagemVigente: jest.fn().mockImplementation(() => Promise.resolve(consentimento.vigente)) };
  const users = { findById: jest.fn().mockResolvedValue({ coren: opts.coren ?? 'COREN-SP 123' }) };
  const envios = new Map<string, EnvioFake>();
  const storage = {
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
  const service = new DemarcacoesService(
    m.repo,
    { create: auditCreate } as unknown as AuditLogRepository,
    users as unknown as UserRepository,
    storage as never,
    { getConfig: () => ({ prontuarioSignatureSecret: 'segredo-de-teste' }) } as unknown as AppConfigService,
    pacientes as unknown as PacientesService,
    lesoes as unknown as LesoesService,
  );
  const eventos = () => auditCreate.mock.calls.map((x) => x[0].event);
  return { service, m, auditCreate, eventos, storage, consentimento, users };
}
type Montado = ReturnType<typeof montar>;

const versaoDe = (x: Montado, id: string) => x.m.lista.find((d) => d.id === id)?.versao ?? 1;
const criar = (x: Montado, c: Record<string, unknown> = conteudo(), quem = AUTOR) => x.service.criar({ pacienteId: PACIENTE, conteudo: c }, quem);
const assinar = (x: Montado, id: string, quem = AUTOR) => x.service.assinar(id, { versao: versaoDe(x, id) } as AssinarDemarcacaoDto, undefined, quem);

describe('5d — demarcação: criação e rascunho', () => {
  it('cria RASCUNHO para paciente OT com o autor do token e a clínica do token; audita só ids', async () => {
    const x = montar();
    const d = await criar(x);
    expect(d).toMatchObject({ clinicaId: CLINICA, pacienteId: PACIENTE, realizadaPor: 'enf-autor', status: 'RASCUNHO', versao: 1 });
    const ev = x.auditCreate.mock.calls[0][0];
    expect(ev.event).toBe(AuditEvent.DEMARCACAO_CREATED);
    expect(JSON.stringify(ev.metadata)).not.toMatch(/quadrante|colectomia|prega/);
  });

  it('só para paciente OT; outra clínica -> 404', async () => {
    await expect(criar(montar({ classificacoes: ['IU'] }))).rejects.toThrow(/classificacao OT/);
    await expect(criar(montar({ classificacoes: ['FA'] }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(criar(montar(), conteudo(), OUTRA_CLINICA)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('SECRETARIA, ADMIN e SUPER_ADMIN não criam nem leem (403)', async () => {
    const x = montar();
    const d = await criar(x);
    for (const quem of [SECRETARIA, ADMIN, SUPER]) {
      await expect(criar(x, conteudo(), quem)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(x.service.listarPorPaciente({ pacienteId: PACIENTE }, quem)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(x.service.obter(d.id, undefined, quem)).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it.each([
    ['mais de uma primeira escolha', { locais: [{ descricao: 'a', primeiraEscolha: true }, { descricao: 'b', primeiraEscolha: true }] }, /no maximo um local pode ser a primeira escolha/],
    ['data no futuro', { data: '2999-01-01' }, /data: nao pode estar no futuro/],
    ['sem data', { data: undefined }, /data: obrigatorio/],
    ['tipo previsto OUTRA sem texto', { tipoPrevisto: 'OUTRA' }, /tipoPrevistoOutra: obrigatorio/],
    ['posição repetida', { posicoesExaminadas: ['EM_PE', 'EM_PE'] }, /posicoesExaminadas: valor repetido/],
    ['posição inexistente', { posicoesExaminadas: ['DE_LADO'] }, /valor invalido/],
    ['local sem descrição', { locais: [{ descricao: ' ', primeiraEscolha: false }] }, /locais\[0\]\.descricao: obrigatorio/],
    ['primeiraEscolha ausente', { locais: [{ descricao: 'a' }] }, /primeiraEscolha: obrigatorio/],
    ['campo desconhecido', { escore: 1 }, /escore: campo nao permitido/],
  ])('validação: %s -> 400', async (_t, over, erro) => {
    await expect(criar(montar(), conteudo(over))).rejects.toThrow(erro);
  });

  it('rascunho aceita lista de locais vazia; assinar exige ao menos um local', async () => {
    const x = montar();
    const d = await criar(x, conteudo({ locais: [] }));
    await expect(assinar(x, d.id)).rejects.toThrow(/locais: registre ao menos um local/);
  });

  it('menos de 4 posições gera o aviso (não bloqueia); com as 4 não há aviso', async () => {
    expect(avisosDemarcacao(['EM_PE', 'DEITADO'])).toEqual(['O exame nas quatro posições é recomendado.']);
    expect(avisosDemarcacao([])).toEqual([AVISOS_DEMARCACAO.quatroPosicoes]);
    expect(avisosDemarcacao(['EM_PE', 'DEITADO', 'SENTADO', 'INCLINADO'])).toEqual([]);
    const x = montar();
    const d = await criar(x, conteudo({ posicoesExaminadas: ['EM_PE'] }));
    expect((await assinar(x, d.id)).status).toBe(StatusDemarcacao.ASSINADA);
  });

  it('aviso fixo de competência legal NÃO verificada existe com o texto especificado', () => {
    expect(AVISOS_DEMARCACAO.competenciaLegal).toBe('Competência do enfermeiro para demarcação no Brasil não verificada — confirme a base legal.');
  });

  it('só o autor edita o rascunho; versão desatualizada -> 409', async () => {
    const x = montar();
    const d = await criar(x);
    await expect(x.service.atualizarRascunho(d.id, { conteudo: conteudo(), versao: 1 } as UpdateDemarcacaoDto, COLEGA)).rejects.toBeInstanceOf(ForbiddenException);
    const novo = await x.service.atualizarRascunho(d.id, { conteudo: conteudo({ cirurgiaPrevista: 'outra' }), versao: 1 } as UpdateDemarcacaoDto, AUTOR);
    expect(novo.versao).toBe(2);
    await expect(x.service.atualizarRascunho(d.id, { conteudo: conteudo(), versao: 1 } as UpdateDemarcacaoDto, AUTOR)).rejects.toThrow(/alterada em outra tela/);
  });

  it('lado a lado: o local demarcado exibido é o de primeira escolha (ou o primeiro)', () => {
    expect(descricaoDemarcado({ locais: [{ descricao: 'A', primeiraEscolha: false }, { descricao: 'B', primeiraEscolha: true }] })).toBe('B');
    expect(descricaoDemarcado({ locais: [{ descricao: 'A', primeiraEscolha: false }] })).toBe('A');
    expect(validarConteudoDemarcacao(conteudo(), true, '2026-12-14')).toEqual([]);
  });
});

describe('5d — demarcação: assinatura, selo, trava e adendo', () => {
  it('assina com COREN do perfil, grava selo e trava; assinar 2x -> 409; editar -> 409', async () => {
    const x = montar();
    const d = await criar(x);
    const a = await assinar(x, d.id);
    expect(a.status).toBe(StatusDemarcacao.ASSINADA);
    expect(a.assinatura).toMatchObject({ enfermeiroId: 'enf-autor', coren: 'COREN-SP 123' });
    expect(a.assinatura!.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(a.pendencias).toEqual([]);
    expect(x.eventos()).toContain(AuditEvent.DEMARCACAO_SIGNED);
    await expect(assinar(x, d.id)).rejects.toThrow(/ja assinada/);
    await expect(x.service.atualizarRascunho(d.id, { conteudo: conteudo(), versao: a.versao } as UpdateDemarcacaoDto, AUTOR)).rejects.toBeInstanceOf(ConflictException);
  });

  it('sem COREN no perfil -> 422; não autor não assina (403); versão divergente -> 409 sem assinar', async () => {
    const semCoren = montar({ coren: '  ' });
    const d1 = await criar(semCoren);
    await expect(assinar(semCoren, d1.id)).rejects.toBeInstanceOf(UnprocessableEntityException);

    const x = montar();
    const d = await criar(x);
    await expect(assinar(x, d.id, COLEGA)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(x.service.assinar(d.id, { versao: 9 } as AssinarDemarcacaoDto, undefined, AUTOR)).rejects.toThrow(/alterada em outra tela/);
    expect(x.m.lista[0].status).toBe(StatusDemarcacao.RASCUNHO);
  });

  it('outra tela salvou entre a leitura e a gravação da assinatura -> 409; o selo de A nunca sela o conteúdo de B', async () => {
    const x = montar();
    const d = await criar(x);
    x.m.repo.aoAssinar = async () => {
      x.m.lista[0].versao += 1;
      x.m.lista[0].conteudo = conteudo({ cirurgiaPrevista: 'conteudo de outra tela' }) as never;
    };
    await expect(x.service.assinar(d.id, { versao: 1 } as AssinarDemarcacaoDto, undefined, AUTOR)).rejects.toThrow(/alterada em outra tela/);
    expect(x.m.lista[0].status).toBe(StatusDemarcacao.RASCUNHO);
    expect(x.m.lista[0].assinatura).toBeUndefined();
  });

  it('selo de integridade: VALIDA ao ler; adulterar o conteúdo gravado -> FALHA auditada', async () => {
    const x = montar();
    const d = await criar(x);
    await assinar(x, d.id);
    expect((await x.service.obter(d.id, undefined, AUTOR)).integridade).toBe('VALIDA');
    x.m.lista[0].conteudo.locais[0].descricao = 'adulterado';
    expect((await x.service.obter(d.id, undefined, AUTOR)).integridade).toBe('FALHA');
    expect(x.eventos()).toContain(AuditEvent.DEMARCACAO_INTEGRIDADE_FALHA);
  });

  it('falha da auditoria da assinatura vira pendência persistida (200), regravada na próxima leitura', async () => {
    const x = montar();
    const d = await criar(x);
    x.auditCreate.mockImplementation((e: { event: string }) => (e.event === AuditEvent.DEMARCACAO_SIGNED ? Promise.reject(new Error('indisponivel')) : Promise.resolve(undefined)));
    const a = await assinar(x, d.id);
    expect(a.status).toBe(StatusDemarcacao.ASSINADA);
    expect(a.pendencias).toEqual(['AUDITORIA']);
    expect(x.m.lista[0].auditoriaAssinaturaPendente).toBe(true);
    x.auditCreate.mockResolvedValue(undefined);
    await x.service.obter(d.id, undefined, AUTOR);
    expect(x.m.lista[0].auditoriaAssinaturaPendente).toBeUndefined();
  });

  it('adendo: só depois de assinar, só o autor, motivo mínimo, numeração 1,2,3 e corrida no número', async () => {
    const x = montar();
    const d = await criar(x);
    const dto = { motivo: 'esclarecimento posterior', texto: 'o local B é o escolhido' } as CreateAdendoDemarcacaoDto;
    await expect(x.service.criarAdendo(d.id, dto, undefined, AUTOR)).rejects.toThrow(/Adendo so depois da assinatura/);
    await assinar(x, d.id);
    await expect(x.service.criarAdendo(d.id, dto, undefined, COLEGA)).rejects.toBeInstanceOf(ForbiddenException);
    const a1 = await x.service.criarAdendo(d.id, dto, undefined, AUTOR);
    x.m.repo.forcarCorridaAdendo = 1;
    const a2 = await x.service.criarAdendo(d.id, dto, undefined, AUTOR);
    expect([a1.numero, a2.numero]).toEqual([1, 2]);
    const erros = (await validate(plainToInstance(CreateAdendoDemarcacaoDto, { motivo: 'curto', texto: 'x' }))).map((e) => e.property);
    expect(erros).toContain('motivo');
    const lida = await x.service.obter(d.id, undefined, COLEGA);
    expect(lida.adendos.map((a) => a.numero)).toEqual([1, 2]);
  });

  it('leitura por enfermeiro não autor é auditada; pelo autor não; outra clínica -> 404', async () => {
    const x = montar();
    const d = await criar(x);
    await x.service.obter(d.id, undefined, AUTOR);
    expect(x.eventos()).not.toContain(AuditEvent.DEMARCACAO_VIEWED);
    await x.service.obter(d.id, undefined, COLEGA);
    expect(x.eventos()).toContain(AuditEvent.DEMARCACAO_VIEWED);
    await expect(x.service.obter(d.id, undefined, OUTRA_CLINICA)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('nunca apaga: nenhum método/rota de exclusão no serviço, controller e repositório', () => {
    for (const proto of [DemarcacoesService.prototype, DemarcacoesController.prototype, DemarcacaoMongoRepository.prototype]) {
      expect(Object.getOwnPropertyNames(proto).join(',')).not.toMatch(/excluir|delete|remover|remove/i);
    }
  });
});

describe('5d — demarcação: fotos com consentimento de imagem vigente (mesmas regras da 5c)', () => {
  const presign = { mimeType: 'image/png', tamanho: 1234, hash: 'a'.repeat(64) } as PresignAnexoDemarcacaoDto;

  it('sem consentimento vigente: 422, auditado, nada enviado ao storage', async () => {
    const x = montar({ consentimento: false });
    const d = await criar(x);
    await expect(x.service.criarUploadAnexo(d.id, presign, undefined, AUTOR)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(x.eventos()).toContain(AuditEvent.DEMARCACAO_FOTO_RECUSADA_SEM_CONSENTIMENTO);
    expect(x.storage.createUploadUrl).not.toHaveBeenCalled();
    expect(x.m.anexos).toHaveLength(0);
  });

  it('com consentimento: presign + confirmação; leitura devolve URL temporária auditada; a URL privada nunca sai', async () => {
    const x = montar();
    const d = await criar(x);
    const up = await x.service.criarUploadAnexo(d.id, presign, undefined, AUTOR);
    expect(up.anexo).not.toHaveProperty('url');
    expect(up.requiredHeaders).toEqual({ 'Content-Type': 'image/png', 'x-amz-meta-sha256': 'a'.repeat(64) });
    expect(await x.service.listarAnexos(d.id, undefined, COLEGA)).toEqual([]); // não confirmada
    const conf = await x.service.confirmarUploadAnexo(d.id, up.anexo.id, undefined, AUTOR);
    expect(conf.confirmadoEm).toBeInstanceOf(Date);
    expect(await x.service.listarAnexos(d.id, undefined, COLEGA)).toHaveLength(1);
    const url = await x.service.urlAcessoAnexo(d.id, up.anexo.id, undefined, COLEGA);
    expect(url.accessUrl).toBe('https://r2/get/assinada');
    const ev = x.auditCreate.mock.calls.find((c) => c[0].event === AuditEvent.DEMARCACAO_ANEXO_VIEW_URL_CREATED)![0];
    expect(ev.metadata).toMatchObject({ autor: false });
  });

  it('consentimento revogado entre o presign e a confirmação: a foto não é confirmada', async () => {
    const x = montar();
    const d = await criar(x);
    const up = await x.service.criarUploadAnexo(d.id, presign, undefined, AUTOR);
    x.consentimento.vigente = false;
    await expect(x.service.confirmarUploadAnexo(d.id, up.anexo.id, undefined, AUTOR)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(x.m.anexos[0].confirmadoEm).toBeNull();
  });

  it('só o autor envia, só em rascunho; PDF é recusado pelo DTO; tamanho divergente no storage -> 422', async () => {
    const x = montar();
    const d = await criar(x);
    await expect(x.service.criarUploadAnexo(d.id, presign, undefined, COLEGA)).rejects.toBeInstanceOf(ForbiddenException);
    const erros = (await validate(plainToInstance(PresignAnexoDemarcacaoDto, { ...presign, mimeType: 'application/pdf' }))).map((e) => e.property);
    expect(erros).toContain('mimeType');
    const up = await x.service.criarUploadAnexo(d.id, presign, undefined, AUTOR);
    x.storage.headObject.mockResolvedValueOnce({ tamanho: 1 });
    await expect(x.service.confirmarUploadAnexo(d.id, up.anexo.id, undefined, AUTOR)).rejects.toThrow(/tamanho do arquivo enviado difere/);
    await x.service.confirmarUploadAnexo(d.id, up.anexo.id, undefined, AUTOR);
    await assinar(x, d.id);
    await expect(x.service.criarUploadAnexo(d.id, presign, undefined, AUTOR)).rejects.toBeInstanceOf(ConflictException);
  });

  it('foto citada no local precisa ser anexo CONFIRMADO desta demarcação', async () => {
    const x = montar();
    const d = await criar(x);
    const up = await x.service.criarUploadAnexo(d.id, presign, undefined, AUTOR);
    const comFoto = conteudo({ locais: [{ descricao: 'a', primeiraEscolha: true, fotos: [up.anexo.id] }] });
    await expect(x.service.atualizarRascunho(d.id, { conteudo: comFoto, versao: 1 } as UpdateDemarcacaoDto, AUTOR)).rejects.toThrow(/Foto citada no local nao pertence/);
    await x.service.confirmarUploadAnexo(d.id, up.anexo.id, undefined, AUTOR);
    const ok = await x.service.atualizarRascunho(d.id, { conteudo: comFoto, versao: 1 } as UpdateDemarcacaoDto, AUTOR);
    expect(ok.conteudo.locais[0].fotos).toEqual([up.anexo.id]);
    expect((await assinar(x, d.id)).status).toBe(StatusDemarcacao.ASSINADA);
  });

  it('a chave do storage não carrega dado pessoal', async () => {
    const x = montar();
    const d = await criar(x);
    await x.service.criarUploadAnexo(d.id, presign, undefined, AUTOR);
    const { key } = x.storage.createUploadUrl.mock.calls[0][0];
    expect(key).toMatch(new RegExp(`^${CLINICA}/demarcacoes/${d.id}/[0-9a-f-]{36}\\.png$`));
  });
});

describe('R2a — integridade das fotos da demarcação', () => {
  const presign = { mimeType: 'image/png', tamanho: 1234, hash: 'a'.repeat(64) } as PresignAnexoDemarcacaoDto;

  it('confirmação copia para chave definitiva e confere os bytes; a leitura usa a cópia', async () => {
    const x = montar();
    const d = await criar(x);
    const up = await x.service.criarUploadAnexo(d.id, presign, undefined, AUTOR);
    await x.service.confirmarUploadAnexo(d.id, up.anexo.id, undefined, AUTOR);
    const destino = x.storage.copiarObjeto.mock.calls[0][1] as string;
    expect(destino).toMatch(new RegExp(`^${CLINICA}/demarcacoes/${d.id}/final/${up.anexo.id}-[0-9a-f-]{36}\\.png$`));
    expect(x.m.anexos[0]).toMatchObject({ url: `s3://bucket/${destino}`, hashVerificado: true });
    await x.service.urlAcessoAnexo(d.id, up.anexo.id, undefined, COLEGA);
    expect(x.storage.createReadUrl.mock.calls[0][0]).toBe(`s3://bucket/${destino}`);
  });

  it('SHA-256 diferente -> 422 auditado (DEMARCACAO_ANEXO_RECUSADO), foto não confirmada', async () => {
    const x = montar();
    const d = await criar(x);
    const up = await x.service.criarUploadAnexo(d.id, presign, undefined, AUTOR);
    x.storage.inspecionarObjeto.mockResolvedValueOnce({ tamanho: 1234, sha256: 'f'.repeat(64), inicio: MAGIC['image/png'] });
    await expect(x.service.confirmarUploadAnexo(d.id, up.anexo.id, undefined, AUTOR)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(x.m.anexos[0].confirmadoEm).toBeNull();
    const ev = x.auditCreate.mock.calls.find((c) => c[0].event === AuditEvent.DEMARCACAO_ANEXO_RECUSADO)![0];
    expect(ev.metadata).toEqual({ clinicaId: CLINICA, demarcacaoId: d.id, anexoId: up.anexo.id, motivo: 'HASH' });
  });

  it('assinatura sela o manifesto das fotos confirmadas; adulterar -> FALHA; sem foto, nenhum manifesto', async () => {
    const x = montar();
    const d = await criar(x);
    const up = await x.service.criarUploadAnexo(d.id, presign, undefined, AUTOR);
    await x.service.confirmarUploadAnexo(d.id, up.anexo.id, undefined, AUTOR);
    await assinar(x, d.id);
    const gravada = x.m.lista.find((y) => y.id === d.id)!;
    expect(gravada.manifestoAnexos).toEqual([{ id: up.anexo.id, hash: 'a'.repeat(64), mimeType: 'image/png', tamanho: 1234 }]);
    expect((await x.service.obter(d.id, undefined, AUTOR)).integridade).toBe('VALIDA');
    gravada.manifestoAnexos![0].tamanho = 1;
    expect((await x.service.obter(d.id, undefined, AUTOR)).integridade).toBe('FALHA');

    const semFoto = await criar(x);
    await assinar(x, semFoto.id);
    expect(x.m.lista.find((y) => y.id === semFoto.id)).not.toHaveProperty('manifestoAnexos');
    expect((await x.service.obter(semFoto.id, undefined, AUTOR)).integridade).toBe('VALIDA');
  });
});

describe('R2b — regravar a auditoria pendente da demarcação', () => {
  it('colega regrava (evento em nome de quem assinou), idempotente; rascunho -> 409; ADMIN -> 403', async () => {
    const x = montar();
    const d = await criar(x);
    await expect(x.service.regravarAuditoriaAssinatura(d.id, undefined, AUTOR)).rejects.toBeInstanceOf(ConflictException);
    x.auditCreate.mockImplementation((e: { event: string }) => (e.event === AuditEvent.DEMARCACAO_SIGNED ? Promise.reject(new Error('fora')) : Promise.resolve(undefined)));
    await assinar(x, d.id);
    await expect(x.service.regravarAuditoriaAssinatura(d.id, undefined, COLEGA)).resolves.toEqual({ demarcacaoId: d.id, auditoriaPendente: true });
    x.auditCreate.mockResolvedValue(undefined);
    await expect(x.service.regravarAuditoriaAssinatura(d.id, undefined, COLEGA)).resolves.toEqual({ demarcacaoId: d.id, auditoriaPendente: false });
    const ev = x.auditCreate.mock.calls.filter((c) => c[0].event === AuditEvent.DEMARCACAO_SIGNED).pop()![0];
    expect(ev).toMatchObject({ userId: AUTOR.user.sub, metadata: { regravado: true, lidoPor: COLEGA.user.sub } });
    await expect(x.service.regravarAuditoriaAssinatura(d.id, undefined, ADMIN)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
