import { ForbiddenException } from '@nestjs/common';
import { AuthTokenPayload, Papel } from '../../../../../../packages/shared/src/auth';
import { AuditEvent } from '../../auth/domain/audit-event.enum';
import { ConsultaEnfermagem, StatusCobrancaConsulta, StatusConsulta, StatusDesfechoEstomas, StatusDesfechoLesoes } from '../domain/consulta-enfermagem.entity';
import { Demarcacao, StatusDemarcacao } from '../domain/demarcacao.entity';
import { LIMITE_PENDENCIAS, PendenciasService } from './pendencias.service';

// R2b — central de pendências pós-assinatura: o que cada papel vê, o que pode resolver, sem conteúdo clínico.
const CLINICA = 'clinica-1';
const ctx = (papel: Papel, sub: string, clinicaId: string | undefined = CLINICA) => ({
  ip: '127.0.0.1',
  userAgent: 'jest',
  user: { sub, email: `${sub}@x.test`, papel, clinicaId } as AuthTokenPayload,
});
const AUTOR = ctx(Papel.ENFERMEIRO, 'enf-autor');
const COLEGA = ctx(Papel.ENFERMEIRO, 'enf-colega');
const ADMIN = ctx(Papel.ADMIN, 'adm');

let seq = 0;
function consulta(parcial: Partial<ConsultaEnfermagem> & { dia: number }): ConsultaEnfermagem {
  seq += 1;
  const { dia, ...resto } = parcial;
  return {
    id: `c${seq}`,
    clinicaId: CLINICA,
    pacienteId: 'p1',
    enfermeiroId: 'enf-autor',
    status: StatusConsulta.ASSINADA,
    versao: 2,
    assinatura: { enfermeiroId: 'enf-autor', coren: 'X', dataAssinatura: new Date(Date.UTC(2026, 11, dia)), hash: 'h' },
    // conteúdo clínico que NUNCA pode sair na central
    historico: { queixaPrincipal: 'SEGREDO CLINICO' },
    ...resto,
  } as unknown as ConsultaEnfermagem;
}
function demarcacao(parcial: Partial<Demarcacao> & { dia: number }): Demarcacao {
  seq += 1;
  const { dia, ...resto } = parcial;
  return {
    id: `d${seq}`,
    clinicaId: CLINICA,
    pacienteId: 'p2',
    realizadaPor: 'enf-autor',
    status: StatusDemarcacao.ASSINADA,
    versao: 2,
    conteudo: { locais: [{ descricao: 'SEGREDO CLINICO' }] },
    assinatura: { enfermeiroId: 'enf-autor', coren: 'X', dataAssinatura: new Date(Date.UTC(2026, 11, dia)), hash: 'h' },
    ...resto,
  } as unknown as Demarcacao;
}

function montar(consultas: ConsultaEnfermagem[], demarcacoes: Demarcacao[] = []) {
  const repoConsultas = {
    listarComPendencia: jest.fn(async (clinicaId: string, apenasCobranca: boolean, limite: number) =>
      consultas
        .filter((c) => c.clinicaId === clinicaId && c.status === StatusConsulta.ASSINADA)
        .filter((c) =>
          apenasCobranca
            ? c.cobranca?.status === StatusCobrancaConsulta.PENDENTE_GERACAO
            : c.cobranca?.status === StatusCobrancaConsulta.PENDENTE_GERACAO ||
              c.desfechoLesoesStatus === StatusDesfechoLesoes.PENDENTE_APLICACAO ||
              c.desfechoEstomasStatus === StatusDesfechoEstomas.PENDENTE_APLICACAO ||
              c.auditoriaAssinaturaPendente === true,
        )
        .slice(0, limite),
    ),
  };
  const repoDemarcacoes = {
    listarComAuditoriaPendente: jest.fn(async (clinicaId: string, limite: number) =>
      demarcacoes.filter((d) => d.clinicaId === clinicaId && d.auditoriaAssinaturaPendente === true).slice(0, limite),
    ),
  };
  const auditCreate = jest.fn().mockResolvedValue(undefined);
  const pacientes = {
    resumoPorIds: jest.fn(async (_c: string, ids: string[]) => new Map(ids.filter((i) => i !== 'p-sumido').map((i) => [i, { nome: `Paciente ${i}`, cpf: '000' }]))),
  };
  const service = new PendenciasService(repoConsultas as never, repoDemarcacoes as never, { create: auditCreate } as never, pacientes as never);
  return { service, repoConsultas, repoDemarcacoes, auditCreate, pacientes };
}

const cobrancaPendente = { cobranca: { incluidaEmPacote: false, valorCentavos: 22000, status: StatusCobrancaConsulta.PENDENTE_GERACAO } };

describe('PendenciasService (R2b)', () => {
  it('ENFERMEIRO vê tudo da clínica, mais antigo primeiro, com nome do paciente e as ações que pode fazer', async () => {
    const todas = consulta({
      dia: 10,
      ...cobrancaPendente,
      desfechoLesoesStatus: StatusDesfechoLesoes.PENDENTE_APLICACAO,
      desfechoEstomasStatus: StatusDesfechoEstomas.PENDENTE_APLICACAO,
      auditoriaAssinaturaPendente: true,
    } as never);
    const dem = demarcacao({ dia: 5, auditoriaAssinaturaPendente: true });
    const { service } = montar([todas], [dem]);

    const r = await service.listar(undefined, AUTOR);
    expect(r.truncado).toBe(false);
    expect(r.itens.map((i) => i.id)).toEqual([dem.id, todas.id]);
    expect(r.itens[1]).toEqual({
      tipo: 'CONSULTA',
      id: todas.id,
      pacienteId: 'p1',
      pacienteNome: 'Paciente p1',
      autorId: 'enf-autor',
      souAutor: true,
      assinadaEm: new Date(Date.UTC(2026, 11, 10)),
      pendencias: ['COBRANCA', 'DESFECHO_LESOES', 'DESFECHO_ESTOMAS', 'AUDITORIA'],
      acoes: ['COBRANCA', 'DESFECHO_LESOES', 'DESFECHO_ESTOMAS', 'AUDITORIA'],
      valorCobrancaCentavos: 22000,
    });
    expect(r.itens[0]).toMatchObject({ tipo: 'DEMARCACAO', pacienteNome: 'Paciente p2', pendencias: ['AUDITORIA'], acoes: ['AUDITORIA'] });
    expect(JSON.stringify(r)).not.toContain('SEGREDO CLINICO');
  });

  it('colega (não autor) vê a cobrança, mas não pode gerá-la (regra da rota de cobrança)', async () => {
    const { service } = montar([consulta({ dia: 1, ...cobrancaPendente, auditoriaAssinaturaPendente: true } as never)]);
    const [item] = (await service.listar(undefined, COLEGA)).itens;
    expect(item.souAutor).toBe(false);
    expect(item.pendencias).toEqual(['COBRANCA', 'AUDITORIA']);
    expect(item.acoes).toEqual(['AUDITORIA']);
  });

  it('ADMIN vê só COBRANÇA (pode gerar); nunca desfecho clínico, auditoria ou demarcação', async () => {
    const soDesfecho = consulta({ dia: 1, desfechoLesoesStatus: StatusDesfechoLesoes.PENDENTE_APLICACAO } as never);
    const comCobranca = consulta({ dia: 2, ...cobrancaPendente, desfechoEstomasStatus: StatusDesfechoEstomas.PENDENTE_APLICACAO } as never);
    const { service, repoConsultas, repoDemarcacoes } = montar([soDesfecho, comCobranca], [demarcacao({ dia: 1, auditoriaAssinaturaPendente: true })]);

    const r = await service.listar(undefined, ADMIN);
    expect(repoConsultas.listarComPendencia).toHaveBeenCalledWith(CLINICA, true, LIMITE_PENDENCIAS + 1);
    expect(repoDemarcacoes.listarComAuditoriaPendente).not.toHaveBeenCalled();
    expect(r.itens).toHaveLength(1);
    expect(r.itens[0]).toMatchObject({ id: comCobranca.id, pendencias: ['COBRANCA'], acoes: ['COBRANCA'], valorCobrancaCentavos: 22000 });
  });

  it('SUPER_ADMIN segue a regra do ADMIN (com clínica informada); SECRETARIA e PACIENTE -> 403', async () => {
    const { service } = montar([consulta({ dia: 1, ...cobrancaPendente, auditoriaAssinaturaPendente: true } as never)]);
    const r = await service.listar(CLINICA, ctx(Papel.SUPER_ADMIN, 'sa', undefined));
    expect(r.itens[0].pendencias).toEqual(['COBRANCA']);
    await expect(service.listar(undefined, ctx(Papel.SECRETARIA, 'sec'))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.listar(undefined, ctx(Papel.PACIENTE, 'pac'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('isolamento: outra clínica não aparece; paciente não encontrado fica sem nome (item mantido)', async () => {
    const outra = consulta({ dia: 1, clinicaId: 'clinica-2', ...cobrancaPendente } as never);
    const sumido = consulta({ dia: 2, pacienteId: 'p-sumido', auditoriaAssinaturaPendente: true } as never);
    const { service } = montar([outra, sumido]);
    const r = await service.listar(undefined, AUTOR);
    expect(r.itens.map((i) => i.id)).toEqual([sumido.id]);
    expect(r.itens[0]).not.toHaveProperty('pacienteNome');
  });

  it('acima do limite: devolve as mais antigas e marca truncado', async () => {
    const muitas = Array.from({ length: LIMITE_PENDENCIAS + 1 }, (_, i) => consulta({ dia: 1, auditoriaAssinaturaPendente: true, assinatura: { dataAssinatura: new Date(2026, 0, 1, 0, i) } } as never));
    const { service } = montar(muitas);
    const r = await service.listar(undefined, AUTOR);
    expect(r.itens).toHaveLength(LIMITE_PENDENCIAS);
    expect(r.truncado).toBe(true);
    expect(r.itens[0].id).toBe(muitas[0].id);
  });

  it('audita a leitura só com clínica, total e truncado (sem ids de paciente)', async () => {
    const { service, auditCreate } = montar([consulta({ dia: 1, auditoriaAssinaturaPendente: true } as never)]);
    await service.listar(undefined, COLEGA);
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ event: AuditEvent.PENDENCIAS_POS_ASSINATURA_LISTADAS, userId: 'enf-colega', metadata: { clinicaId: CLINICA, total: 1, truncado: false } }),
    );
  });

  it('sem pendências: lista vazia (e auditada)', async () => {
    const { service, auditCreate } = montar([consulta({ dia: 1 })]);
    await expect(service.listar(undefined, AUTOR)).resolves.toEqual({ itens: [], truncado: false });
    expect(auditCreate).toHaveBeenCalledTimes(1);
  });
});
