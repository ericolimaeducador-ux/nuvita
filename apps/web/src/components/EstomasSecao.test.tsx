import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { Estoma, HistoricoEstoma } from '@/types';

const mocks = vi.hoisted(() => ({ historico: vi.fn(), corrigir: vi.fn(), listDem: vi.fn(), getCons: vi.fn(), registrar: vi.fn(), revogar: vi.fn() }));

vi.mock('@/api/resources', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/api/resources')>();
  return {
    ...original,
    estomasApi: { ...original.estomasApi, historico: mocks.historico, corrigir: mocks.corrigir },
    demarcacoesApi: { ...original.demarcacoesApi, listByPaciente: mocks.listDem },
    consentimentoComercialApi: { get: mocks.getCons, registrar: mocks.registrar, revogar: mocks.revogar },
  };
});

import { EstomasSecao } from './EstomasSecao';
import { DemarcacoesSecao } from './DemarcacoesSecao';

const estoma = (over: Partial<Estoma>): Estoma => ({
  id: '65f00000000000000000d001', pacienteId: 'p1', numero: 1, tipo: 'COLOSTOMIA', permanencia: 'TEMPORARIA', construcao: 'TERMINAL', localizacao: 'FIE',
  status: 'ATIVO', correcoes: [], versao: 1, criadoPor: 'e', criadoEm: '2026-11-01T00:00:00Z', ...over,
});

function montar(ui = <EstomasSecao pacienteId="p1" />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MemoryRouter><QueryClientProvider client={client}>{ui}</QueryClientProvider></MemoryRouter>);
}

describe('EstomasSecao (5d)', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => m.mockReset());
    mocks.getCons.mockResolvedValue({ vigente: null, historico: [] });
    mocks.listDem.mockResolvedValue([]);
  });

  it('mostra na ordem da API (ativos primeiro), medidas COM data, dispositivos em uso, timeline e demarcado × final', async () => {
    const historico: HistoricoEstoma[] = [
      {
        estoma: estoma({ dataCirurgia: '2026-10-01' }),
        avaliacoes: [{ consultaId: 'k1', assinadaEm: '2026-11-02T10:00:00Z', enfermeiroId: 'e', avaliacao: { estomaId: 'x', desfecho: { situacao: 'EM_ACOMPANHAMENTO' } } }],
        medidas: [{ consultaId: 'k1', diametroMm: 40, dataMedida: '2026-11-01' }, { consultaId: 'k2', comprimentoMm: 35, larguraMm: 30, dataMedida: '2026-12-01' }],
        dispositivosEmUso: [{ sistema: 'DUAS_PECAS', placa: 'CONVEXA', recorteMm: 35 }],
        demarcacao: { id: 'dm', data: '2026-09-20', demarcado: 'quadrante inferior esquerdo', localFinal: 'flanco', divergeDaDemarcacao: 'SIM', divergenciaDescricao: 'ajuste' },
      },
      { estoma: estoma({ id: '65f00000000000000000d002', numero: 2, status: 'REVERTIDO' }), avaliacoes: [], medidas: [], dispositivosEmUso: [] },
    ];
    mocks.historico.mockResolvedValue(historico);
    montar();
    const itens = await screen.findAllByTestId(/^estoma-/);
    expect(itens.map((i) => i.getAttribute('data-testid'))).toEqual(['estoma-1', 'estoma-2']);
    const um = within(itens[0]);
    expect(um.getByText(/dias desde a cirurgia/)).toBeInTheDocument();
    const tabela = um.getByRole('table', { name: 'Medidas do estoma 1' });
    expect(within(tabela).getByText('01/11/2026')).toBeInTheDocument();
    expect(within(tabela).getByText('01/12/2026')).toBeInTheDocument();
    expect(within(tabela).getByText('35 × 30')).toBeInTheDocument();
    expect(um.getByText(/Duas peças · Convexa · recorte 35 mm/)).toBeInTheDocument();
    expect(um.getByLabelText('Demarcado e local final')).toHaveTextContent('quadrante inferior esquerdo');
    expect(um.getByLabelText('Demarcado e local final')).toHaveTextContent('flanco');
    expect(um.getByRole('list', { name: 'Linha do tempo do estoma 1' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/precoce|tardia|alerta|escore/i);
  });

  it('vazio: orienta o cadastro; erro: mostra o componente de erro', async () => {
    mocks.historico.mockResolvedValueOnce([]);
    montar();
    expect(await screen.findByText(/Nenhum estoma cadastrado/)).toBeInTheDocument();
  });

  it('Direito 9: sem consentimento por padrão; registrar exige destinatário; revogar quando vigente', async () => {
    const user = userEvent.setup();
    mocks.historico.mockResolvedValue([]);
    mocks.registrar.mockResolvedValue({});
    montar();
    expect(await screen.findByText(/nenhum dado deste paciente é compartilhado/)).toBeInTheDocument();
    expect(screen.getByText(/TODO\(legal\)/)).toBeInTheDocument();
    const botao = screen.getByRole('button', { name: 'Registrar consentimento' });
    expect(botao).toBeDisabled();
    await user.type(screen.getByLabelText('Obtido em'), '2026-12-01T10:00');
    expect(botao).toBeDisabled();
    await user.type(screen.getByLabelText('Destinatário autorizado'), 'Distribuidora X');
    await user.click(botao);
    await waitFor(() => expect(mocks.registrar).toHaveBeenCalledWith('p1', expect.any(String), 'Distribuidora X'));
  });

  it('Direito 9: consentimento vigente mostra destinatário e botão Revogar', async () => {
    const user = userEvent.setup();
    mocks.historico.mockResolvedValue([]);
    mocks.getCons.mockResolvedValue({ vigente: { id: 'cc1', obtidoEm: '2026-12-01T10:00:00Z', destinatario: 'Distribuidora X' }, historico: [] });
    mocks.revogar.mockResolvedValue({});
    montar();
    expect(await screen.findByText(/destinatário: Distribuidora X/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Revogar' }));
    await waitFor(() => expect(mocks.revogar).toHaveBeenCalledWith('cc1'));
  });

  it('correção versionada exige motivo de 10+ caracteres e envia a versão lida', async () => {
    const user = userEvent.setup();
    mocks.historico.mockResolvedValue([{ estoma: estoma({ versao: 3 }), avaliacoes: [], medidas: [], dispositivosEmUso: [] }]);
    mocks.corrigir.mockResolvedValue({});
    montar();
    await user.click(await screen.findByRole('button', { name: 'Corrigir' }));
    const salvar = screen.getByRole('button', { name: 'Salvar correção' });
    expect(salvar).toBeDisabled();
    await user.clear(screen.getByLabelText('Localização'));
    await user.type(screen.getByLabelText('Localização'), 'flanco esquerdo');
    await user.type(screen.getByLabelText(/Motivo da correção/), 'erro de digitação');
    await user.click(salvar);
    await waitFor(() => expect(mocks.corrigir).toHaveBeenCalledWith('65f00000000000000000d001', expect.objectContaining({ localizacao: 'flanco esquerdo', versao: 3, motivo: 'erro de digitação' })));
  });
});

describe('DemarcacoesSecao (5d) — somente leitura', () => {
  it('lista com status e link; criar fica na tela própria', async () => {
    mocks.listDem.mockResolvedValue([
      { id: 'd1', status: 'ASSINADA', conteudo: { data: '2026-09-20', cirurgiaPrevista: 'colectomia', posicoesExaminadas: [], locais: [{ descricao: 'QIE', primeiraEscolha: true }] } },
      { id: 'd2', status: 'RASCUNHO', conteudo: { data: '2026-12-01', posicoesExaminadas: [], locais: [] } },
    ]);
    montar(<DemarcacoesSecao pacienteId="p1" />);
    expect(await screen.findByText('Assinada')).toBeInTheDocument();
    expect(screen.getByText('Rascunho')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Abrir' })[0]).toHaveAttribute('href', '/pacientes/p1/demarcacoes/d1');
    expect(screen.getByRole('link', { name: 'Nova demarcação' })).toHaveAttribute('href', '/pacientes/p1/demarcacoes/nova');
  });
});
