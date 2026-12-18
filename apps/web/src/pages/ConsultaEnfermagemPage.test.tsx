import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  get: vi.fn(), salvarRascunho: vi.fn(), assinar: vi.fn(), gerarCobranca: vi.fn(), criarAdendo: vi.fn(), aplicarDesfechoLesoes: vi.fn(),
  config: vi.fn(), paciente: vi.fn(), listarAnexos: vi.fn(), userId: { atual: 'enf-autor' },
}));

vi.mock('@/api/resources', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/api/resources')>();
  return {
    ...original,
    consultasApi: { ...original.consultasApi, get: mocks.get, salvarRascunho: mocks.salvarRascunho, assinar: mocks.assinar, gerarCobranca: mocks.gerarCobranca, criarAdendo: mocks.criarAdendo, aplicarDesfechoLesoes: mocks.aplicarDesfechoLesoes, listarAnexos: mocks.listarAnexos },
    pacientesApi: { ...original.pacientesApi, get: mocks.paciente },
    cobrancasApi: { ...original.cobrancasApi, config: mocks.config },
  };
});
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: mocks.userId.atual, papel: 'ENFERMEIRO' } }) }));

import { ConsultaEnfermagemPage } from './ConsultaEnfermagemPage';

const rascunho = {
  id: 'c1', clinicaId: 'cl1', pacienteId: 'p1', enfermeiroId: 'enf-autor', status: 'RASCUNHO', versao: 3,
  avaliacao: { dadosSubjetivos: 'relato', dadosObjetivos: 'exame', modulos: [] },
  diagnosticos: [{ texto: 'diag livre', origem: 'MANUAL' }],
  planejamento: { prioridades: '', resultadosEsperados: '', prescricaoEnfermagem: [], examesSolicitados: '', encaminhamentos: '' },
  implementacao: { registros: [] }, evolucao: { texto: '' }, criadoEm: '2026-11-05T10:00:00.000Z', atualizadoEm: '2026-11-05T10:00:00.000Z',
  adendos: [],
};
const assinada = {
  ...rascunho, status: 'ASSINADA',
  assinatura: { enfermeiroId: 'enf-autor', coren: 'COREN-SP 1', dataAssinatura: '2026-11-05T12:00:00.000Z' },
  cobranca: { incluidaEmPacote: false, valorCentavos: 22000, status: 'GERADA', cobrancaId: 'cob1' },
  adendos: [{ id: 'a1', consultaId: 'c1', numero: 1, autorId: 'enf-autor', motivo: 'Correção da anotação', texto: 'texto do adendo', criadoEm: '2026-11-05T13:00:00.000Z' }],
};

// R2d: marca todos os itens-chave vazios como "Não se aplica" no diálogo de assinatura.
async function marcarTodosNaoSeAplica(dialogo: HTMLElement, user: ReturnType<typeof userEvent.setup>) {
  for (const r of within(dialogo).getAllByRole('radio', { name: 'Não se aplica' })) await user.click(r);
}

function montar() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/pacientes/p1/consultas/c1']}>
        <Routes>
          <Route path="/pacientes/:id/consultas/:consultaId" element={<ConsultaEnfermagemPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ConsultaEnfermagemPage', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => typeof m === 'function' && m.mockReset());
    mocks.userId.atual = 'enf-autor';
    mocks.get.mockResolvedValue(rascunho);
    mocks.config.mockResolvedValue({ valorConsultaCentavos: 22000 });
    mocks.salvarRascunho.mockResolvedValue({ ...rascunho, versao: 4 });
    mocks.paciente.mockResolvedValue({ id: 'p1', classificacoes: ['FA'] });
    mocks.listarAnexos.mockResolvedValue([]);
  });

  it('mostra as 5 etapas em stepper e a área dos módulos (paciente sem classificação que libere módulo)', async () => {
    mocks.paciente.mockResolvedValue({ id: 'p1', classificacoes: [] });
    montar();
    const nav = await screen.findByRole('navigation', { name: 'Etapas da consulta' });
    expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual([
      '1. Avaliação', '2. Diagnóstico', '3. Planejamento', '4. Implementação', '5. Evolução',
    ]);
    expect(await screen.findByText('Nenhum módulo de avaliação disponível para a classificação deste paciente.')).toBeInTheDocument();
  });

  it('salvar rascunho envia as 5 etapas (diagnóstico com origem MANUAL)', async () => {
    const user = userEvent.setup();
    montar();
    await user.type(await screen.findByLabelText('Dados subjetivos (entrevista)'), ' novo');
    await user.click(screen.getByRole('button', { name: '5. Evolução' }));
    await user.type(screen.getByLabelText('Evolução'), 'paciente estável');
    await user.click(screen.getByRole('button', { name: 'Salvar rascunho' }));

    await waitFor(() => expect(mocks.salvarRascunho).toHaveBeenCalled());
    const [id, payload, versaoEnviada] = mocks.salvarRascunho.mock.calls[0];
    expect(versaoEnviada).toBe(3); // a versão lida vai junto
    expect(id).toBe('c1');
    expect(payload).toMatchObject({
      avaliacao: { dadosSubjetivos: 'relato novo', dadosObjetivos: 'exame' },
      diagnosticos: [{ texto: 'diag livre', origem: 'MANUAL' }],
      evolucao: { texto: 'paciente estável' },
    });
  });

  it('assinar: valor padrão da clínica editável em reais -> enviado em centavos', async () => {
    const user = userEvent.setup();
    mocks.assinar.mockResolvedValue(assinada);
    montar();
    await user.click(await screen.findByRole('button', { name: 'Assinar consulta' }));
    const dialogo = await screen.findByRole('dialog');
    const campo = within(dialogo).getByLabelText('Valor (R$)');
    await waitFor(() => expect(campo).toHaveValue('220,00'));
    await user.clear(campo);
    await user.type(campo, '180,50');
    await marcarTodosNaoSeAplica(dialogo, user);
    await user.click(within(dialogo).getByRole('button', { name: 'Assinar' }));

    // R2c: rascunho sem alteração não é regravado; assina a versão lida.
    await waitFor(() => expect(mocks.assinar).toHaveBeenCalledWith('c1', { incluidaEmPacote: false, valorCentavos: 18050 }, 3, expect.any(Array)));
    expect(mocks.salvarRascunho).not.toHaveBeenCalled();
  });

  it('R2c: com alteração pendente, assinar grava antes e assina a versão que acabou de salvar', async () => {
    const user = userEvent.setup();
    mocks.assinar.mockResolvedValue(assinada);
    montar();
    await user.click(await screen.findByRole('button', { name: '5. Evolução' }));
    await user.type(await screen.findByLabelText('Evolução'), 'x');
    await user.click(screen.getByRole('button', { name: 'Assinar consulta' }));
    await user.click(within(await screen.findByRole('dialog')).getByLabelText('Incluída em pacote — não cobrar'));
    await marcarTodosNaoSeAplica(screen.getByRole('dialog'), user);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Assinar' }));
    await waitFor(() => expect(mocks.assinar).toHaveBeenCalledWith('c1', { incluidaEmPacote: true }, 4, expect.any(Array)));
    expect(mocks.salvarRascunho).toHaveBeenCalledTimes(1);
    expect(mocks.salvarRascunho.mock.invocationCallOrder[0]).toBeLessThan(mocks.assinar.mock.invocationCallOrder[0]);
  });

  it('assinar com "Incluída em pacote — não cobrar" não envia valor', async () => {
    const user = userEvent.setup();
    mocks.assinar.mockResolvedValue(assinada);
    montar();
    await user.click(await screen.findByRole('button', { name: 'Assinar consulta' }));
    const dialogo = await screen.findByRole('dialog');
    await user.click(within(dialogo).getByLabelText('Incluída em pacote — não cobrar'));
    expect(within(dialogo).queryByLabelText('Valor (R$)')).not.toBeInTheDocument();
    await marcarTodosNaoSeAplica(dialogo, user);
    await user.click(within(dialogo).getByRole('button', { name: 'Assinar' }));

    await waitFor(() => expect(mocks.assinar).toHaveBeenCalledWith('c1', { incluidaEmPacote: true }, 3, expect.any(Array)));
  });

  it('consulta assinada: somente leitura, lista de adendos e "Adicionar adendo" (motivo mínimo de 10)', async () => {
    const user = userEvent.setup();
    mocks.get.mockResolvedValue(assinada);
    mocks.criarAdendo.mockResolvedValue(assinada.adendos[0]);
    montar();

    expect(await screen.findByLabelText('Dados subjetivos (entrevista)')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Salvar rascunho' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assinar consulta' })).not.toBeInTheDocument();
    expect(screen.getByText(/Adendo nº 1/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Adicionar adendo/ }));
    const dialogo = await screen.findByRole('dialog');
    const registrar = within(dialogo).getByRole('button', { name: 'Registrar adendo' });
    await user.type(within(dialogo).getByLabelText('Motivo *'), 'curto');
    await user.type(within(dialogo).getByLabelText('Texto do adendo *'), 'correção');
    expect(registrar).toBeDisabled();
    await user.type(within(dialogo).getByLabelText('Motivo *'), ' mas agora suficiente');
    await user.click(registrar);

    await waitFor(() => expect(mocks.criarAdendo).toHaveBeenCalledWith('c1', 'curto mas agora suficiente', 'correção'));
  });

  it('cobrança PENDENTE_GERACAO: aviso + "Gerar cobrança"', async () => {
    const user = userEvent.setup();
    mocks.get.mockResolvedValue({ ...assinada, cobranca: { incluidaEmPacote: false, valorCentavos: 22000, status: 'PENDENTE_GERACAO' } });
    mocks.gerarCobranca.mockResolvedValue({ consultaId: 'c1', cobranca: { status: 'GERADA' } });
    montar();

    expect(await screen.findByRole('alert')).toHaveTextContent('a cobrança ainda não foi gerada');
    await user.click(screen.getByRole('button', { name: 'Gerar cobrança' }));
    await waitFor(() => expect(mocks.gerarCobranca).toHaveBeenCalledWith('c1'));
  });

  it('desfecho PENDENTE_APLICACAO: aviso + "Aplicar desfecho nas lesões"; sem pendência, sem aviso', async () => {
    const user = userEvent.setup();
    mocks.get.mockResolvedValue({ ...assinada, desfechoLesoesStatus: 'PENDENTE_APLICACAO' });
    mocks.aplicarDesfechoLesoes.mockResolvedValue({ consultaId: 'c1', desfechoLesoesStatus: 'APLICADO', aplicadas: ['l1'], jaAplicadas: [], conflitos: [], falhas: [] });
    const { unmount } = montar();

    expect(await screen.findByRole('alert')).toHaveTextContent('o desfecho do módulo Feridas ainda não foi aplicado nas lesões');
    await user.click(screen.getByRole('button', { name: 'Aplicar desfecho nas lesões' }));
    await waitFor(() => expect(mocks.aplicarDesfechoLesoes).toHaveBeenCalledWith('c1'));
    unmount();

    mocks.get.mockResolvedValue({ ...assinada, desfechoLesoesStatus: 'APLICADO' });
    montar();
    await screen.findByRole('navigation', { name: 'Etapas da consulta' });
    expect(screen.queryByRole('button', { name: 'Aplicar desfecho nas lesões' })).not.toBeInTheDocument();
  });

  it('R1: 409 "alterada em outra tela" mantém o texto local, avisa e não grava; recarregar traz a versão atual', async () => {
    const user = userEvent.setup();
    const erro409 = Object.assign(new Error('409'), { isAxiosError: true, response: { status: 409, data: { message: 'A consulta foi alterada em outra tela' } } });
    mocks.salvarRascunho.mockRejectedValueOnce(erro409);
    montar();
    await user.click(await screen.findByRole('button', { name: '5. Evolução' }));
    await user.type(await screen.findByLabelText('Evolução'), 'texto que não pode sumir');
    await user.click(screen.getByRole('button', { name: 'Salvar rascunho' }));

    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent('A consulta foi alterada em outra tela');
    expect(screen.getByLabelText('Evolução')).toHaveValue('texto que não pode sumir');
    expect(mocks.get).toHaveBeenCalledTimes(1); // não recarregou por conta própria

    mocks.get.mockResolvedValue({ ...rascunho, versao: 9, evolucao: { texto: 'versão da outra tela' } });
    await user.click(within(alerta).getByRole('button', { name: /Carregar a outra versão/ }));
    await waitFor(() => expect(screen.getByLabelText('Evolução')).toHaveValue('versão da outra tela'));
    expect(screen.queryByText(/foi alterada em outra tela \(outra aba/)).not.toBeInTheDocument();
  });

  it('R2c: 409 -> "Manter o texto desta tela" busca a versão atual e grava o texto local por cima dela', async () => {
    const user = userEvent.setup();
    const erro409 = Object.assign(new Error('409'), { isAxiosError: true, response: { status: 409, data: { message: 'A consulta foi alterada em outra tela' } } });
    mocks.salvarRascunho.mockRejectedValueOnce(erro409).mockResolvedValueOnce({ ...rascunho, versao: 10 });
    montar();
    await user.click(await screen.findByRole('button', { name: '5. Evolução' }));
    await user.type(await screen.findByLabelText('Evolução'), 'meu texto');
    await user.click(screen.getByRole('button', { name: 'Salvar rascunho' }));
    const alerta = await screen.findByRole('alert');
    mocks.get.mockResolvedValue({ ...rascunho, versao: 9, evolucao: { texto: 'versão da outra tela' } });
    await user.click(within(alerta).getByRole('button', { name: /Manter o texto desta tela/ }));
    await waitFor(() => expect(mocks.salvarRascunho).toHaveBeenCalledTimes(2));
    const [, payload, versaoEnviada] = mocks.salvarRascunho.mock.calls[1];
    expect(versaoEnviada).toBe(9);
    expect(payload.evolucao.texto).toBe('meu texto');
    expect(screen.getByLabelText('Evolução')).toHaveValue('meu texto');
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('R1: selo de integridade FALHA aparece em destaque; VALIDA mostra o selo conferido (nunca "assinatura digital")', async () => {
    mocks.get.mockResolvedValue({ ...assinada, integridade: 'FALHA' });
    const { unmount } = montar();
    expect(await screen.findByText(/Selo de integridade NÃO confere/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/assinatura digital|ICP/i);
    unmount();
    mocks.get.mockResolvedValue({ ...assinada, integridade: 'VALIDA' });
    montar();
    expect(await screen.findByText('Selo de integridade conferido')).toBeInTheDocument();
  });

  it('enfermeiro que NÃO é o autor vê o rascunho somente leitura (sem salvar/assinar)', async () => {
    mocks.userId.atual = 'enf-colega';
    montar();
    expect(await screen.findByLabelText('Dados subjetivos (entrevista)')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Salvar rascunho' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assinar consulta' })).not.toBeInTheDocument();
  });
});

describe('ConsultaEnfermagemPage — R2d completude na assinatura', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => typeof m === 'function' && (m as ReturnType<typeof vi.fn>).mockReset());
    mocks.userId.atual = 'enf-autor';
    mocks.get.mockResolvedValue(rascunho);
    mocks.config.mockResolvedValue({ valorConsultaCentavos: 22000 });
    mocks.paciente.mockResolvedValue({ id: 'p1', classificacoes: ['FA'] });
    mocks.listarAnexos.mockResolvedValue([]);
    mocks.assinar.mockResolvedValue(assinada);
  });

  it('lista os itens-chave vazios (incluindo o módulo da classificação), trava "Assinar" até marcar e envia as marcações', async () => {
    const user = userEvent.setup();
    montar();
    await user.click(await screen.findByRole('button', { name: 'Assinar consulta' }));
    const dialogo = await screen.findByRole('dialog');
    await user.click(within(dialogo).getByLabelText('Incluída em pacote — não cobrar'));
    // Fixture: subjetivo, objetivo e diagnóstico preenchidos; paciente FA sem módulo de feridas.
    const grupos = within(dialogo).getAllByRole('group').map((g) => g.getAttribute('aria-label')).filter(Boolean);
    expect(grupos).toEqual(['Módulo de feridas', 'Prescrição de enfermagem', 'Evolução']);
    expect(within(dialogo).getByText('Itens não preenchidos (3)')).toBeInTheDocument();
    const assinar = within(dialogo).getByRole('button', { name: 'Assinar' });
    expect(assinar).toBeDisabled();

    await marcarTodosNaoSeAplica(dialogo, user);
    const ferida = within(dialogo).getByRole('group', { name: 'Módulo de feridas' });
    await user.click(within(ferida).getByRole('radio', { name: 'Não realizado' }));
    expect(assinar).toBeDisabled();
    expect(within(ferida).getByText('Mínimo de 10 caracteres.')).toBeInTheDocument();
    await user.type(within(ferida).getByLabelText(/Por que não foi realizado/), 'curativo oclusivo, não removido');
    expect(assinar).toBeEnabled();
    await user.click(assinar);

    await waitFor(() => expect(mocks.assinar).toHaveBeenCalled());
    const completude = mocks.assinar.mock.calls[0][3];
    expect(completude).toContainEqual({ item: 'MODULO_FERIDA', situacao: 'NAO_REALIZADO', motivo: 'curativo oclusivo, não removido' });
    expect(completude).toContainEqual({ item: 'EVOLUCAO', situacao: 'NAO_SE_APLICA' });
    expect(completude).toHaveLength(3);
  });

  it('o que foi preenchido no formulário sai da lista (a checagem é sobre o texto da tela)', async () => {
    const user = userEvent.setup();
    montar();
    await user.click(await screen.findByRole('button', { name: '5. Evolução' }));
    await user.type(await screen.findByLabelText('Evolução'), 'evolui bem');
    await user.click(screen.getByRole('button', { name: 'Assinar consulta' }));
    const dialogo = await screen.findByRole('dialog');
    expect(within(dialogo).queryByRole('group', { name: 'Evolução' })).not.toBeInTheDocument();
    expect(within(dialogo).getByRole('group', { name: 'Prescrição de enfermagem' })).toBeInTheDocument();
  });

  it('consulta assinada mostra as marcações registradas na assinatura', async () => {
    mocks.get.mockResolvedValue({
      ...assinada,
      completude: [
        { item: 'MODULO_FERIDA', situacao: 'NAO_REALIZADO', motivo: 'curativo oclusivo, não removido' },
        { item: 'EVOLUCAO', situacao: 'NAO_SE_APLICA' },
      ],
    });
    montar();
    const secao = await screen.findByRole('region', { name: 'Itens marcados na assinatura' });
    expect(secao).toHaveTextContent('Módulo de feridas: Não realizado — curativo oclusivo, não removido');
    expect(secao).toHaveTextContent('Evolução: Não se aplica');
  });
});
