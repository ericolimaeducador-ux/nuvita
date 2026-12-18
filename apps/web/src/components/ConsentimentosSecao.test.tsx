import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// R2e — seção de consentimentos por finalidade (termo assinado obrigatório, versão vigente registrada).
const mocks = vi.hoisted(() => ({ listar: vi.fn(), enviarTermo: vi.fn(), registrar: vi.fn(), revogar: vi.fn(), urlTermo: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock('@/api/resources', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/api/resources')>();
  return {
    ...original,
    consentimentosPacienteApi: { listar: mocks.listar, enviarTermo: mocks.enviarTermo, registrar: mocks.registrar, revogar: mocks.revogar, urlTermo: mocks.urlTermo },
  };
});
vi.mock('@/components/ui/use-toast', () => ({ toast: { success: mocks.success, error: mocks.error, info: vi.fn() } }));

import { ConsentimentosSecao } from './ConsentimentosSecao';

const versao = (f: string) => ({ versao: `${f}-2026-12-v1`, publicadaEm: '2026-12-18', exigeRenovacao: false, nota: 'Modelo provisório — texto do jurídico pendente (TODO legal).' });
const consentimento = (over: Record<string, unknown> = {}) => ({
  id: 'c1', pacienteId: 'p1', finalidade: 'IMAGEM_PRONTUARIO', versaoTermo: 'imagem-2026-12-v1', obtidoEm: '2026-12-10T10:00:00Z', registradoPor: 'enf',
  anexoTermoId: 'a1', revogadoEm: null, revogadoPor: null, substituidoEm: null, substituidoPor: null, criadoEm: '2026-12-10T10:00:00Z', situacao: 'VIGENTE',
  ...over,
});
const quadro = (atualImagem: unknown = null, historico: unknown[] = []) => ({
  finalidades: [
    { finalidade: 'IMAGEM_PRONTUARIO', versaoVigente: versao('imagem'), atual: atualImagem },
    { finalidade: 'ENSINO', versaoVigente: versao('ensino'), atual: null },
    { finalidade: 'PUBLICACAO_CIENTIFICA', versaoVigente: versao('publicacao'), atual: null },
  ],
  historico,
});

function montar() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><ConsentimentosSecao pacienteId="p1" /></QueryClientProvider>);
}

describe('ConsentimentosSecao (R2e)', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => m.mockReset());
    mocks.listar.mockResolvedValue(quadro());
  });

  it('mostra as 3 finalidades, cada uma com a sua situação', async () => {
    montar();
    const grupos = await screen.findAllByRole('group');
    expect(grupos.map((g) => g.getAttribute('aria-label'))).toEqual([
      'Imagem no prontuário',
      'Ensino (sem identificação)',
      'Publicação científica (sem identificação)',
    ]);
    for (const g of grupos) expect(within(g).getByText('Sem consentimento')).toBeInTheDocument();
  });

  it('registrar exige data e o TERMO ASSINADO; envia o arquivo, depois registra na versão vigente', async () => {
    const user = userEvent.setup();
    mocks.enviarTermo.mockResolvedValue('anexo-9');
    mocks.registrar.mockResolvedValue(consentimento());
    montar();
    const img = await screen.findByRole('group', { name: 'Imagem no prontuário' });
    await user.click(within(img).getByRole('button', { name: 'Registrar consentimento' }));
    expect(within(img).getByText(/imagem-2026-12-v1/)).toBeInTheDocument();
    expect(within(img).getByText(/TODO legal/)).toBeInTheDocument();
    const enviar = within(img).getByRole('button', { name: 'Registrar consentimento' });
    await user.type(within(img).getByLabelText('Assinado em *'), '2026-12-10T10:00');
    expect(enviar).toBeDisabled();
    const arquivo = new File(['%PDF-1.7'], 'termo.pdf', { type: 'application/pdf' });
    await user.upload(within(img).getByLabelText(/Termo assinado/), arquivo);
    expect(enviar).toBeEnabled();
    await user.click(enviar);
    await waitFor(() => expect(mocks.registrar).toHaveBeenCalled());
    expect(mocks.enviarTermo).toHaveBeenCalledWith('p1', arquivo);
    expect(mocks.registrar).toHaveBeenCalledWith({
      pacienteId: 'p1',
      finalidade: 'IMAGEM_PRONTUARIO',
      versaoTermo: 'imagem-2026-12-v1',
      obtidoEm: expect.stringMatching(/^2026-12-10T\d{2}:00:00\.000Z$/),
      anexoTermoId: 'anexo-9',
    });
  });

  it('arquivo de tipo errado ou grande demais não é enviado', async () => {
    const user = userEvent.setup({ applyAccept: false });
    montar();
    const img = await screen.findByRole('group', { name: 'Imagem no prontuário' });
    await user.click(within(img).getByRole('button', { name: 'Registrar consentimento' }));
    await user.type(within(img).getByLabelText('Assinado em *'), '2026-12-10T10:00');
    await user.upload(within(img).getByLabelText(/Termo assinado/), new File(['x'], 'termo.docx', { type: 'application/msword' }));
    expect(within(img).getByText('Envie PDF, JPG ou PNG de até 10 MB.')).toBeInTheDocument();
    expect(within(img).getByRole('button', { name: 'Registrar consentimento' })).toBeDisabled();
  });

  it('vigente: mostra versão e data, abre o termo assinado e revoga', async () => {
    const user = userEvent.setup();
    const abrir = vi.spyOn(window, 'open').mockReturnValue(null);
    mocks.listar.mockResolvedValue(quadro(consentimento()));
    mocks.urlTermo.mockResolvedValue({ url: 'https://r2/get/termo' });
    mocks.revogar.mockResolvedValue(consentimento({ situacao: 'REVOGADO' }));
    montar();
    const img = await screen.findByRole('group', { name: 'Imagem no prontuário' });
    expect(within(img).getByText('Vigente')).toBeInTheDocument();
    expect(within(img).getByText(/termo imagem-2026-12-v1/)).toBeInTheDocument();
    expect(within(img).queryByRole('button', { name: /Registrar|Renovar/ })).not.toBeInTheDocument();
    await user.click(within(img).getByRole('button', { name: 'Ver termo assinado' }));
    await waitFor(() => expect(abrir).toHaveBeenCalledWith('https://r2/get/termo', '_blank', 'noopener,noreferrer'));
    expect(mocks.urlTermo).toHaveBeenCalledWith('a1');
    await user.click(within(img).getByRole('button', { name: 'Revogar' }));
    await waitFor(() => expect(mocks.revogar).toHaveBeenCalledWith('c1'));
  });

  it('versão nova que exige renovação: aviso e botão "Renovar consentimento"; histórico mostra os encerrados', async () => {
    mocks.listar.mockResolvedValue(
      quadro(consentimento({ situacao: 'RENOVACAO_NECESSARIA' }), [
        consentimento({ id: 'c0', situacao: 'REVOGADO', revogadoEm: '2026-11-01T00:00:00Z' }),
      ]),
    );
    montar();
    const img = await screen.findByRole('group', { name: 'Imagem no prontuário' });
    expect(within(img).getByText('Renovação necessária')).toBeInTheDocument();
    expect(within(img).getByText(/exige nova assinatura/)).toBeInTheDocument();
    expect(within(img).getByRole('button', { name: 'Renovar consentimento' })).toBeInTheDocument();
    expect(screen.getByText('Histórico (1)')).toBeInTheDocument();
  });
});
