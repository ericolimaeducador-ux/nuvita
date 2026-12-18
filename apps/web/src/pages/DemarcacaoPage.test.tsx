import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { within } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ get: vi.fn(), create: vi.fn(), salvar: vi.fn(), assinar: vi.fn(), adendo: vi.fn() }));
const usuario = vi.hoisted(() => ({ id: 'enf-autor' }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: usuario.id, papel: 'ENFERMEIRO' } }) }));

vi.mock('@/api/resources', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/api/resources')>();
  return { ...original, demarcacoesApi: { ...original.demarcacoesApi, ...mocks } };
});

import { DemarcacaoPage } from './DemarcacaoPage';

function montar(id: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[`/pacientes/p1/demarcacoes/${id}`]}>
      <QueryClientProvider client={client}>
        <Routes><Route path="/pacientes/:id/demarcacoes/:demarcacaoId" element={<DemarcacaoPage />} /></Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const conteudo = { data: '2026-12-01', posicoesExaminadas: ['EM_PE'], locais: [{ descricao: 'QIE', primeiraEscolha: true }] };

describe('DemarcacaoPage (5d)', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => m.mockReset());
    usuario.id = 'enf-autor';
  });

  it('sempre mostra o aviso fixo de competência legal; menos de 4 posições mostra o aviso de recomendação', async () => {
    montar('nova');
    expect(await screen.findByText('Competência do enfermeiro para demarcação no Brasil não verificada — confirme a base legal.')).toBeInTheDocument();
    expect(screen.getByText('O exame nas quatro posições é recomendado.')).toBeInTheDocument();
    for (const p of ['Em pé', 'Deitado', 'Sentado', 'Inclinado']) await userEvent.setup().click(screen.getByLabelText(p));
    expect(screen.queryByText('O exame nas quatro posições é recomendado.')).not.toBeInTheDocument();
  });

  it('criar rascunho exige validação; não permite duas primeiras escolhas', async () => {
    const user = userEvent.setup();
    mocks.create.mockResolvedValue({ id: 'd1' });
    montar('nova');
    await user.click(await screen.findByRole('button', { name: /Adicionar local/ }));
    await user.click(screen.getByRole('button', { name: /Adicionar local/ }));
    await user.type(screen.getByLabelText('Local 1'), 'A');
    await user.type(screen.getByLabelText('Local 2'), 'B');
    await user.click(screen.getAllByLabelText('Primeira escolha')[0]);
    await user.click(screen.getAllByLabelText('Primeira escolha')[1]);
    expect(screen.getByRole('button', { name: 'Criar rascunho' })).toBeDisabled();
    await user.click(screen.getAllByLabelText('Primeira escolha')[1]);
    await user.click(screen.getByRole('button', { name: 'Criar rascunho' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith('p1', expect.objectContaining({ locais: [expect.objectContaining({ descricao: 'A', primeiraEscolha: true }), expect.objectContaining({ descricao: 'B', primeiraEscolha: false })] })));
  });

  const rascunhoD1 = { id: 'd1', status: 'RASCUNHO', realizadaPor: 'enf-autor', versao: 2, conteudo, adendos: [], criadoEm: '2026-12-01T00:00:00Z' };

  it('rascunho sem alteração: assina a versão lida sem regravar (R2c)', async () => {
    const user = userEvent.setup();
    mocks.get.mockResolvedValue(rascunhoD1);
    mocks.assinar.mockResolvedValue({});
    montar('d1');
    await user.click(await screen.findByRole('button', { name: 'Assinar' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmar assinatura' }));
    await waitFor(() => expect(mocks.assinar).toHaveBeenCalledWith('d1', 2));
    expect(mocks.salvar).not.toHaveBeenCalled();
  });

  it('rascunho alterado: salva na versão lida e assina com a versão devolvida', async () => {
    const user = userEvent.setup();
    mocks.get.mockResolvedValue(rascunhoD1);
    mocks.salvar.mockResolvedValue({ ...rascunhoD1, versao: 3, conteudo: { ...conteudo, cirurgiaPrevista: 'Colostomia' } });
    mocks.assinar.mockResolvedValue({});
    montar('d1');
    await user.type(await screen.findByLabelText('Cirurgia prevista'), 'Colostomia');
    await user.click(screen.getByRole('button', { name: 'Assinar' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmar assinatura' }));
    await waitFor(() => expect(mocks.assinar).toHaveBeenCalledWith('d1', 3));
    expect(mocks.salvar).toHaveBeenCalledWith('d1', expect.objectContaining({ cirurgiaPrevista: 'Colostomia' }), 2);
  });

  it('R2c: indicador mostra alteração pendente e "Salvar rascunho" grava na hora', async () => {
    const user = userEvent.setup();
    mocks.get.mockResolvedValue(rascunhoD1);
    mocks.salvar.mockResolvedValue({ ...rascunhoD1, versao: 3 });
    montar('d1');
    expect(await screen.findByText('Salvo')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Cirurgia prevista'), 'X');
    expect(screen.getByText('Alterações não salvas')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Salvar rascunho' }));
    await waitFor(() => expect(mocks.salvar).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Salvo às \d\d:\d\d/)).toBeInTheDocument();
  });

  it('R2c: 409 mantém o texto e NÃO recarrega por cima; aviso oferece as duas versões', async () => {
    const user = userEvent.setup();
    mocks.get.mockResolvedValue(rascunhoD1);
    mocks.salvar.mockRejectedValueOnce(Object.assign(new Error('409'), { isAxiosError: true, response: { status: 409, data: {} } }));
    montar('d1');
    await user.type(await screen.findByLabelText('Cirurgia prevista'), 'meu texto');
    await user.click(screen.getByRole('button', { name: 'Salvar rascunho' }));
    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent('A demarcação foi alterada em outra tela');
    expect(within(alerta).getByRole('button', { name: /Carregar a outra versão/ })).toBeInTheDocument();
    expect(within(alerta).getByRole('button', { name: /Manter o texto desta tela/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Cirurgia prevista')).toHaveValue('meu texto');
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it('R2c: rascunho de OUTRO enfermeiro abre somente leitura (sem salvar/assinar)', async () => {
    usuario.id = 'enf-colega';
    mocks.get.mockResolvedValue(rascunhoD1);
    montar('d1');
    expect(await screen.findByLabelText('Cirurgia prevista')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Salvar rascunho' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assinar' })).not.toBeInTheDocument();
  });

  it('assinada: somente leitura, selo FALHA em alerta, adendo exige motivo de 10+ caracteres', async () => {
    const user = userEvent.setup();
    mocks.get.mockResolvedValue({ id: 'd1', status: 'ASSINADA', versao: 2, conteudo, integridade: 'FALHA', adendos: [], assinatura: { coren: 'COREN-SP 1', dataAssinatura: '2026-12-02T10:00:00Z' }, criadoEm: '2026-12-01T00:00:00Z' });
    mocks.adendo.mockResolvedValue({});
    montar('d1');
    expect(await screen.findByRole('alert')).toHaveTextContent('Selo de integridade NÃO confere');
    expect(screen.getByLabelText('Data')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Assinar' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Novo adendo' }));
    const registrar = screen.getByRole('button', { name: 'Registrar adendo' });
    await user.type(screen.getByLabelText('Texto'), 'esclarecimento');
    await user.type(screen.getByLabelText(/Motivo/), 'curto');
    expect(registrar).toBeDisabled();
    await user.type(screen.getByLabelText(/Motivo/), ' motivo completo');
    await user.click(registrar);
    await waitFor(() => expect(mocks.adendo).toHaveBeenCalledWith('d1', 'curto motivo completo', 'esclarecimento'));
  });
});
