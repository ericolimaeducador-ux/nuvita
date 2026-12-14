import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { validarModuloOstomia, type ModuloOstomia } from '@shared/consulta';
import type { Demarcacao, Estoma, IdentificacaoEstomaRegistrada } from '@/types';

const mocks = vi.hoisted(() => ({ listByPaciente: vi.fn(), create: vi.fn(), listDem: vi.fn() }));

vi.mock('@/api/resources', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/api/resources')>();
  return {
    ...original,
    estomasApi: { ...original.estomasApi, listByPaciente: mocks.listByPaciente, create: mocks.create },
    demarcacoesApi: { ...original.demarcacoesApi, listByPaciente: mocks.listDem },
  };
});

import { ModuloOstomiaCampos } from './ModuloOstomia';

const ID1 = '65f00000000000000000d001';
const estoma = (over: Partial<Estoma> = {}): Estoma => ({
  id: ID1, pacienteId: 'p1', numero: 1, tipo: 'COLOSTOMIA', permanencia: 'TEMPORARIA', construcao: 'TERMINAL', localizacao: 'FIE',
  status: 'ATIVO', correcoes: [], versao: 1, criadoPor: 'e', criadoEm: '2026-11-01T00:00:00Z', ...over,
});

let ultimo: ModuloOstomia = {};
function Harness({ inicial = {}, editavel = true, snap }: { inicial?: ModuloOstomia; editavel?: boolean; snap?: IdentificacaoEstomaRegistrada[] }) {
  const [d, setD] = useState<ModuloOstomia>(inicial);
  ultimo = d;
  return <ModuloOstomiaCampos pacienteId="p1" dados={d} editavel={editavel} identificacoesEstomas={snap} onChange={(x) => { ultimo = x; setD(x); }} />;
}
function montar(props: Parameters<typeof Harness>[0] = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><Harness {...props} /></QueryClientProvider>);
}

describe('Módulo Ostomia (5d)', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => m.mockReset());
    mocks.listDem.mockResolvedValue([]);
  });

  it('só oferece estoma ATIVO; escolher cria a avaliação com desfecho EM_ACOMPANHAMENTO', async () => {
    const user = userEvent.setup();
    mocks.listByPaciente.mockResolvedValue([estoma(), estoma({ id: '65f00000000000000000d002', numero: 2, status: 'REVERTIDO' })]);
    montar();
    expect(await screen.findByRole('button', { name: /Avaliar: Estoma 1/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Avaliar: Estoma 2/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Avaliar: Estoma 1/ }));
    expect(ultimo.avaliacoes).toEqual([{ estomaId: ID1, desfecho: { situacao: 'EM_ACOMPANHAMENTO' } }]);
    expect(validarModuloOstomia(ultimo)).toEqual([]);
  });

  it('sem estoma ativo: mensagem e botão "Cadastrar estoma"', async () => {
    mocks.listByPaciente.mockResolvedValue([]);
    montar();
    expect(await screen.findByText('Nenhum estoma ativo cadastrado para este paciente.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cadastrar estoma/ })).toBeInTheDocument();
  });

  it('"Cadastrar estoma" abre o formulário e o estoma criado já entra na avaliação', async () => {
    const user = userEvent.setup();
    mocks.listByPaciente.mockResolvedValue([]);
    mocks.create.mockResolvedValue(estoma());
    montar();
    await user.click(await screen.findByRole('button', { name: /Cadastrar estoma/ }));
    const form = screen.getByRole('group', { name: 'Cadastrar estoma' });
    expect(form).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Tipo' }));
    await user.click(await screen.findByRole('option', { name: 'Colostomia' }));
    await user.click(screen.getByRole('combobox', { name: 'Permanência' }));
    await user.click(await screen.findByRole('option', { name: 'Temporária' }));
    await user.click(screen.getByRole('combobox', { name: 'Construção' }));
    await user.click(await screen.findByRole('option', { name: 'Terminal' }));
    await user.type(screen.getByLabelText('Localização'), 'FIE');
    await user.click(screen.getAllByRole('button', { name: 'Cadastrar estoma' }).at(-1)!);
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith('p1', expect.objectContaining({ tipo: 'COLOSTOMIA', localizacao: 'FIE' })));
    await waitFor(() => expect(ultimo.avaliacoes?.[0]?.estomaId).toBe(ID1));
  });

  it('não há opção "dupla boca" e a construção OUTRA exige texto (botão desabilitado)', async () => {
    const user = userEvent.setup();
    mocks.listByPaciente.mockResolvedValue([]);
    montar();
    await user.click(await screen.findByRole('button', { name: /Cadastrar estoma/ }));
    await user.click(screen.getByRole('combobox', { name: 'Construção' }));
    const opcoes = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(opcoes).toEqual(['Terminal', 'Em alça', 'Outra']);
    expect(opcoes.join(' ')).not.toMatch(/dupla/i);
  });

  it('avisos e rótulos fixos: protocolo do serviço, autocuidado sem instrumento validado, "N dias desde a cirurgia"', async () => {
    mocks.listByPaciente.mockResolvedValue([estoma({ dataCirurgia: '2020-01-01' })]);
    montar({ inicial: { avaliacoes: [{ estomaId: ID1, desfecho: { situacao: 'EM_ACOMPANHAMENTO' } }] } });
    expect(await screen.findByText(/dias desde a cirurgia/)).toBeInTheDocument();
    expect(screen.getByText(/Estoma \[protocolo do serviço\]/)).toBeInTheDocument();
    expect(screen.getByText(/Pele periestomal \[protocolo do serviço\]/)).toBeInTheDocument();
    expect(screen.getByText(/Complicações \[protocolo do serviço\]/)).toBeInTheDocument();
    expect(screen.getByText('Não existe instrumento validado de capacidade de autocuidado.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/precoce|tardia|escore|Bristol/i);
  });

  it('ENCERRADO pede o motivo; pele íntegra esconde as regiões; diâmetro e dispositivo geram payload válido', async () => {
    const user = userEvent.setup();
    mocks.listByPaciente.mockResolvedValue([estoma()]);
    montar({ inicial: { avaliacoes: [{ estomaId: ID1, desfecho: { situacao: 'EM_ACOMPANHAMENTO' } }] } });
    await screen.findByText(/Estoma 1/);
    await user.click(screen.getByLabelText('Eritema'));
    expect(await screen.findByText('Região (posição no relógio, 1 a 12)')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Íntegra'));
    expect(ultimo.avaliacoes?.[0].pelePeriestomal?.achados).toContain('INTEGRA');
    expect(screen.queryByText('Região (posição no relógio, 1 a 12)')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Diâmetro (mm)'), '32');
    await user.type(screen.getByLabelText('Data da medida'), '2026-12-01');
    await user.click(screen.getByRole('button', { name: /Adicionar dispositivo/ }));
    await user.type(screen.getByLabelText('Descrição (se não houver código)'), 'bolsa drenável');
    await user.click(screen.getByRole('combobox', { name: 'Situação do estoma' }));
    await user.click(await screen.findByRole('option', { name: 'Encerrado' }));
    expect(await screen.findByLabelText('Motivo do encerramento *')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Motivo do encerramento *'), 'transferido');
    const erros = validarModuloOstomia({ ...ultimo, avaliacoes: ultimo.avaliacoes!.map((a) => ({ ...a, pelePeriestomal: { achados: ['INTEGRA'] } })) }, '2026-12-14');
    expect(erros.filter((e) => !/INTEGRA exclui/.test(e))).toEqual([]);
  }, 20_000);

  it('assinada: campos somente leitura e identificação do snapshot (não a atual)', async () => {
    mocks.listByPaciente.mockResolvedValue([estoma({ localizacao: 'corrigida depois' })]);
    const snap: IdentificacaoEstomaRegistrada = { estomaId: ID1, numero: 1, tipo: 'COLOSTOMIA', permanencia: 'TEMPORARIA', construcao: 'TERMINAL', localizacao: 'local na assinatura', versaoCadastro: 1 };
    montar({ editavel: false, snap: [snap], inicial: { avaliacoes: [{ estomaId: ID1, desfecho: { situacao: 'EM_ACOMPANHAMENTO' } }] } });
    expect(await screen.findByText(/local na assinatura/)).toBeInTheDocument();
    expect(screen.queryByText(/corrigida depois/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Diâmetro (mm)')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: /Cadastrar estoma/ })).not.toBeInTheDocument();
  });

  it('demarcação ASSINADA aparece no cadastro com local final e divergência', async () => {
    const user = userEvent.setup();
    mocks.listByPaciente.mockResolvedValue([]);
    const dem = { id: 'dm1', status: 'ASSINADA', conteudo: { data: '2026-09-20', posicoesExaminadas: [], locais: [{ descricao: 'quadrante inferior esquerdo', primeiraEscolha: true }] } } as unknown as Demarcacao;
    mocks.listDem.mockResolvedValue([dem, { ...dem, id: 'dm2', status: 'RASCUNHO' }]);
    montar();
    await user.click(await screen.findByRole('button', { name: /Cadastrar estoma/ }));
    await user.click(await screen.findByRole('combobox', { name: 'Demarcação pré-operatória' }));
    const opcoes = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(opcoes).toHaveLength(2); // "Sem demarcação" + só a assinada
    await user.click(screen.getByRole('option', { name: /quadrante inferior esquerdo/ }));
    expect(await screen.findByLabelText('Local final do estoma')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'O local final diverge do demarcado?' })).toBeInTheDocument();
  });
});
