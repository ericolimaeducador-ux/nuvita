import { Connection } from 'mongoose';
import { PacientesService } from '../../pacientes/application/pacientes.service';
import { AnalyticsService } from './analytics.service';

/**
 * DIREITO 9: relatórios gerenciais só mostram AGREGADOS de paciente com classificação OT — sem id e sem nome.
 * Os dois relatórios que listam paciente (cobrancas-psicologia e perda-seguimento) ocultam o OT; os demais já são só
 * contagens/somas (sem nenhum identificador de paciente).
 */
const CLINICA = 'clinica-1';
const OT = '65f000000000000000000001';
const COMUM = '65f000000000000000000002';

function montar() {
  const lancamentos = [
    { _id: { toString: () => 'l1' }, pacienteId: OT, valor: 100, vencimento: new Date('2020-01-01'), ciclo: 1 },
    { _id: { toString: () => 'l2' }, pacienteId: COMUM, valor: 50, vencimento: new Date('2020-01-02'), ciclo: 1 },
  ];
  const porPaciente = [
    { _id: OT, total: 4, faltas: 3, ultimaConcluida: undefined },
    { _id: COMUM, total: 4, faltas: 3, ultimaConcluida: undefined },
  ];
  const col = {
    find: () => ({ sort: () => ({ toArray: async () => lancamentos }) }),
    aggregate: () => ({ toArray: async () => porPaciente }),
  };
  const connection = { collection: () => col } as unknown as Connection;
  const pacientes = {
    resumoPorIds: jest.fn().mockResolvedValue(new Map([[OT, { nome: 'Paciente Ostomizada' }], [COMUM, { nome: 'Paciente Comum' }]])),
    classificacoesPorIds: jest.fn().mockResolvedValue(new Map([[OT, ['OT']], [COMUM, ['IU']]])),
  };
  return { service: new AnalyticsService(connection, pacientes as unknown as PacientesService), pacientes };
}

describe('Direito 9 — analytics não expõe identificação de paciente OT', () => {
  it('cobranças: paciente OT sai sem id e sem nome (só valor/vencimento); paciente comum segue identificado', async () => {
    const { service } = montar();
    const r = await service.cobrancasPsicologia(CLINICA);
    const todas = [...r.vencidas, ...r.aVencer, ...r.semData];
    const ot = todas.find((x) => x.id === 'l1')!;
    const comum = todas.find((x) => x.id === 'l2')!;
    expect(ot).toEqual({ id: 'l1', pacienteOculto: true, valor: 100, vencimento: new Date('2020-01-01'), ciclo: 1 });
    expect(comum).toMatchObject({ pacienteId: COMUM, pacienteNome: 'Paciente Comum' });
    expect(r.totalVencido).toBe(150); // o agregado continua somando todos
    expect(JSON.stringify(ot)).not.toMatch(new RegExp(`${OT}|Ostomizada`));
  });

  it('perda de seguimento: paciente OT sai sem id e sem nome (só as contagens); comum segue identificado', async () => {
    const { service } = montar();
    const r = await service.perdaSeguimento(CLINICA);
    expect(r).toHaveLength(2);
    const ot = r.find((x) => 'pacienteOculto' in x)!;
    expect(ot).toMatchObject({ pacienteOculto: true, totalAgendamentos: 4, faltas: 3 });
    expect(JSON.stringify(ot)).not.toMatch(new RegExp(`${OT}|Ostomizada|pacienteNome|pacienteId`));
    expect(r.find((x) => 'pacienteId' in x)).toMatchObject({ pacienteId: COMUM, pacienteNome: 'Paciente Comum' });
  });

  it('a classificação é consultada em lote e só com os ids que aparecem no relatório (sem vazar OT por erro de lote)', async () => {
    const { service, pacientes } = montar();
    await service.perdaSeguimento(CLINICA);
    expect(pacientes.classificacoesPorIds).toHaveBeenCalledWith(CLINICA, [OT, COMUM]);
  });

  it('relatórios agregados (pacientes, agendamentos, financeiro, notificações) não carregam id nem nome de paciente', async () => {
    // Agregações reais agrupam por status/tipo/mês (nunca por paciente): o fake devolve linhas assim.
    const col = { countDocuments: async () => 2, find: () => ({ sort: () => ({ toArray: async () => [] }) }), aggregate: () => ({ toArray: async () => [{ _id: 'concluido', total: 3 }] }) };
    const service = new AnalyticsService({ collection: () => col } as unknown as Connection, montar().pacientes as unknown as PacientesService);
    const periodo: [Date, Date] = [new Date('2026-01-01'), new Date('2026-12-31')];
    for (const resultado of [await service.pacientes(CLINICA, ...periodo), await service.agendamentos(CLINICA, ...periodo), await service.financeiro(CLINICA, ...periodo), await service.notificacoes(CLINICA, ...periodo)]) {
      expect(JSON.stringify(resultado)).not.toMatch(/pacienteNome|pacienteId|Paciente Ostomizada/);
    }
  });
});
