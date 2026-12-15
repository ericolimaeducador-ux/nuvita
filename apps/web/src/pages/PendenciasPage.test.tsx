import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// R2b — central de pendências pós-assinatura.
const mocks = vi.hoisted(() => ({
  papel: { atual: 'ENFERMEIRO' },
  pendencias: vi.fn(),
  gerarCobranca: vi.fn(),
  aplicarDesfechoLesoes: vi.fn(),
  aplicarDesfechoEstomas: vi.fn(),
  regravarConsulta: vi.fn(),
  regravarDemarcacao: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@/api/resources', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/api/resources')>();
  return {
    ...original,
    consultasApi: {
      ...original.consultasApi,
      pendencias: mocks.pendencias,
      gerarCobranca: mocks.gerarCobranca,
      aplicarDesfechoLesoes: mocks.aplicarDesfechoLesoes,
      aplicarDesfechoEstomas: mocks.aplicarDesfechoEstomas,
      regravarAuditoria: mocks.regravarConsulta,
    },
    demarcacoesApi: { ...original.demarcacoesApi, regravarAuditoria: mocks.regravarDemarcacao },
  };
});
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'enf-autor', papel: mocks.papel.atual } }) }));
vi.mock('@/components/ui/use-toast', () => ({ toast: { success: mocks.success, error: mocks.error, info: vi.fn() } }));

import { PendenciasPage } from './PendenciasPage';

const consulta = {
  tipo: 'CONSULTA',
  id: 'c1',
  pacienteId: 'p1',
  pacienteNome: 'Ana Souza',
  autorId: 'enf-autor',
  souAutor: true,
  assinadaEm: '2026-12-10T13:00:00.000Z',
  pendencias: ['COBRANCA', 'DESFECHO_LESOES', 'AUDITORIA'],
  acoes: ['COBRANCA', 'DESFECHO_LESOES', 'AUDITORIA'],
  valorCobrancaCentavos: 22000,
};
const demarcacao = {
  tipo: 'DEMARCACAO',
  id: 'd1',
  pacienteId: 'p2',
  pacienteNome: 'Bruno Lima',
  autorId: 'enf-outro',
  souAutor: false,
  assinadaEm: '2026-12-09T10:00:00.000Z',
  pendencias: ['AUDITORIA'],
  acoes: ['AUDITORIA'],
};

function montar() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PendenciasPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const linha = async (nome: string) => (await screen.findByText(nome)).closest('tr') as HTMLElement;

describe('PendenciasPage (R2b)', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => typeof m === 'function' && (m as ReturnType<typeof vi.fn>).mockReset());
    mocks.papel.atual = 'ENFERMEIRO';
    mocks.pendencias.mockResolvedValue({ itens: [demarcacao, consulta], truncado: false });
  });

  it('lista paciente, registro com link, data, pendências com valor da cobrança e só as ações permitidas', async () => {
    montar();
    const l = await linha('Ana Souza');
    expect(within(l).getByRole('link', { name: 'Consulta' })).toHaveAttribute('href', '/pacientes/p1/consultas/c1');
    expect(within(l).getByText('(sua)')).toBeInTheDocument();
    expect(within(l).getByText(/Cobrança não gerada/)).toHaveTextContent('R$ 220,00');
    expect(within(l).getByText('Desfecho não aplicado nas lesões')).toBeInTheDocument();
    expect(within(l).getAllByRole('button').map((b) => b.textContent)).toEqual(['Gerar cobrança', 'Aplicar nas lesões', 'Registrar auditoria']);
    const d = await linha('Bruno Lima');
    expect(within(d).getByRole('link', { name: 'Demarcação' })).toHaveAttribute('href', '/pacientes/p2/demarcacoes/d1');
  });

  it('cobrança de colega aparece sem botão, com a explicação de quem pode gerar', async () => {
    mocks.pendencias.mockResolvedValue({ itens: [{ ...consulta, souAutor: false, pendencias: ['COBRANCA'], acoes: [] }], truncado: false });
    montar();
    const l = await linha('Ana Souza');
    expect(within(l).queryByRole('button')).toBeNull();
    expect(within(l).getByText('Só o autor da consulta ou o administrador gera.')).toBeInTheDocument();
  });

  it('cada botão chama a rota certa e recarrega a lista', async () => {
    const user = userEvent.setup();
    mocks.gerarCobranca.mockResolvedValue({});
    mocks.aplicarDesfechoLesoes.mockResolvedValue({ desfechoLesoesStatus: 'APLICADO', conflitos: [] });
    mocks.regravarConsulta.mockResolvedValue({ auditoriaPendente: false });
    mocks.regravarDemarcacao.mockResolvedValue({ auditoriaPendente: false });
    montar();
    const l = await linha('Ana Souza');
    await user.click(within(l).getByRole('button', { name: 'Gerar cobrança' }));
    await waitFor(() => expect(mocks.gerarCobranca).toHaveBeenCalledWith('c1'));
    await user.click(within(await linha('Ana Souza')).getByRole('button', { name: 'Aplicar nas lesões' }));
    await waitFor(() => expect(mocks.aplicarDesfechoLesoes).toHaveBeenCalledWith('c1'));
    await user.click(within(await linha('Ana Souza')).getByRole('button', { name: 'Registrar auditoria' }));
    await waitFor(() => expect(mocks.regravarConsulta).toHaveBeenCalledWith('c1'));
    await user.click(within(await linha('Bruno Lima')).getByRole('button', { name: 'Registrar auditoria' }));
    await waitFor(() => expect(mocks.regravarDemarcacao).toHaveBeenCalledWith('d1'));
    expect(mocks.success).toHaveBeenCalledTimes(4);
    await waitFor(() => expect(mocks.pendencias.mock.calls.length).toBeGreaterThanOrEqual(5));
  });

  it('pendência que continua (ex.: auditoria ainda indisponível) avisa sem dizer que resolveu', async () => {
    const user = userEvent.setup();
    mocks.regravarDemarcacao.mockResolvedValue({ auditoriaPendente: true });
    montar();
    await user.click(within(await linha('Bruno Lima')).getByRole('button', { name: 'Registrar auditoria' }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('A pendência continua.', expect.any(String)));
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it('desfecho com conflito (lesão encerrada por outra consulta) informa o detalhe', async () => {
    const user = userEvent.setup();
    mocks.aplicarDesfechoLesoes.mockResolvedValue({ desfechoLesoesStatus: 'APLICADO', conflitos: ['l9'] });
    montar();
    await user.click(within(await linha('Ana Souza')).getByRole('button', { name: 'Aplicar nas lesões' }));
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith('Pendência resolvida.', '1 lesão(ões) já encerrada(s) por outra consulta.'));
  });

  it('ADMIN: sem link para o conteúdo clínico e subtítulo de cobranças', async () => {
    mocks.papel.atual = 'ADMIN';
    mocks.pendencias.mockResolvedValue({ itens: [{ ...consulta, souAutor: false, pendencias: ['COBRANCA'], acoes: ['COBRANCA'] }], truncado: false });
    montar();
    const l = await linha('Ana Souza');
    expect(within(l).queryByRole('link')).toBeNull();
    expect(within(l).getByRole('button', { name: 'Gerar cobrança' })).toBeInTheDocument();
    expect(screen.getByText('Cobranças de consultas assinadas que ainda não foram geradas.')).toBeInTheDocument();
  });

  it('vazia e truncada', async () => {
    mocks.pendencias.mockResolvedValueOnce({ itens: [], truncado: false });
    const { unmount } = montar();
    expect(await screen.findByText('Nenhuma pendência. Tudo o que foi assinado está concluído.')).toBeInTheDocument();
    unmount();
    mocks.pendencias.mockResolvedValueOnce({ itens: [consulta], truncado: true });
    montar();
    expect(await screen.findByText('Mostrando as 1 pendências mais antigas. Resolva estas para ver as demais.')).toBeInTheDocument();
  });
});
