import { Connection } from 'mongoose';
import { PacientesService } from '../../pacientes/application/pacientes.service';
import { AnalyticsService } from './analytics.service';

/**
 * DECISÃO DO ERICO (etapa 5d): o analytics INTERNO da clínica mostra o paciente OT identificado, como qualquer paciente,
 * para os papéis que já acessam o analytics. O Direito 9 vale só para SAÍDA EXTERNA (fabricante/distribuidor/fornecedor),
 * barrada por ConsentimentoComercialService.assertPodeCompartilharComercial — não por mascaramento aqui.
 * Este teste trava a decisão: nenhuma consulta de classificação nem ocultação no analytics.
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
  // Só `resumoPorIds`: se o analytics voltasse a consultar classificações, o mock não teria o método e o teste quebraria.
  const pacientes = {
    resumoPorIds: jest.fn().mockResolvedValue(new Map([[OT, { nome: 'Paciente Ostomizada' }], [COMUM, { nome: 'Paciente Comum' }]])),
  };
  return { service: new AnalyticsService({ collection: () => col } as unknown as Connection, pacientes as unknown as PacientesService), pacientes };
}

describe('analytics interno — paciente OT identificado como qualquer paciente (decisão do Erico)', () => {
  it('cobranças: paciente OT sai com id e nome, igual ao comum', async () => {
    const { service } = montar();
    const r = await service.cobrancasPsicologia(CLINICA);
    const todas = [...r.vencidas, ...r.aVencer, ...r.semData];
    expect(todas.find((x) => x.id === 'l1')).toMatchObject({ pacienteId: OT, pacienteNome: 'Paciente Ostomizada', valor: 100 });
    expect(todas.find((x) => x.id === 'l2')).toMatchObject({ pacienteId: COMUM, pacienteNome: 'Paciente Comum' });
    expect(JSON.stringify(r)).not.toContain('pacienteOculto');
    expect(r.totalVencido).toBe(150);
  });

  it('perda de seguimento: paciente OT sai com id, nome e contagens, igual ao comum', async () => {
    const { service } = montar();
    const r = await service.perdaSeguimento(CLINICA);
    expect(r).toHaveLength(2);
    expect(r.find((x) => x.pacienteId === OT)).toMatchObject({ pacienteNome: 'Paciente Ostomizada', totalAgendamentos: 4, faltas: 3 });
    expect(r.find((x) => x.pacienteId === COMUM)).toMatchObject({ pacienteNome: 'Paciente Comum' });
    expect(JSON.stringify(r)).not.toContain('pacienteOculto');
  });

  it('os nomes vêm em lote, uma consulta só, sem consultar classificação', async () => {
    const { service, pacientes } = montar();
    await service.perdaSeguimento(CLINICA);
    expect(pacientes.resumoPorIds).toHaveBeenCalledTimes(1);
  });
});
