import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const toastMocks = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('@/components/ui/use-toast', () => ({ toast: { error: toastMocks.error, success: toastMocks.success, info: vi.fn() } }));

import { RascunhoEmConflitoError, useRascunhoProtegido, type OpcoesRascunho } from './useRascunhoProtegido';

// R2c — rascunho protegido: salvamento automático, série, 409, rede, saída da tela.
type Form = { texto: string };
type Reg = { id: string; versao: number; texto: string };

const conflito = Object.assign(new Error('409'), { conflito: true });

function adiado<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function montar(inicial: Partial<OpcoesRascunho<Form, Reg>> = {}) {
  const salvar = vi.fn(async (f: Form, v: number): Promise<Reg> => ({ id: 'r1', versao: v + 1, texto: f.texto }));
  const buscar = vi.fn(async (): Promise<Reg | undefined> => ({ id: 'r1', versao: 1, texto: 'servidor' }));
  const props: OpcoesRascunho<Form, Reg> = {
    chave: 'r1',
    servidor: { id: 'r1', versao: 1, texto: 'servidor' },
    extrair: (r) => ({ texto: r.texto }),
    versaoDe: (r) => r.versao,
    salvar,
    buscar,
    ehConflito: (e) => (e as { conflito?: boolean }).conflito === true,
    ativo: true,
    ...inicial,
  };
  const h = renderHook((p: OpcoesRascunho<Form, Reg>) => useRascunhoProtegido(p), { initialProps: props });
  const digitar = (texto: string) => act(() => h.result.current.setForm({ texto }));
  const avancar = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  return { ...h, props, salvar, buscar, digitar, avancar };
}

describe('useRascunhoProtegido (R2c)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    toastMocks.error.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('carrega do servidor limpo; salva sozinho 3 s depois da ÚLTIMA alteração, uma vez, com a versão lida', async () => {
    const t = montar();
    expect(t.result.current.form).toEqual({ texto: 'servidor' });
    expect(t.result.current.estado).toBe('salvo');

    t.digitar('a');
    expect(t.result.current.estado).toBe('alterado');
    await t.avancar(2000);
    t.digitar('ab');
    await t.avancar(2999);
    expect(t.salvar).not.toHaveBeenCalled();
    await t.avancar(1);
    expect(t.salvar).toHaveBeenCalledTimes(1);
    expect(t.salvar).toHaveBeenCalledWith({ texto: 'ab' }, 1);
    expect(t.result.current.estado).toBe('salvo');
    expect(t.result.current.versao).toBe(2);
    expect(t.result.current.ultimoSalvoEm).toBeInstanceOf(Date);
    await t.avancar(10_000);
    expect(t.salvar).toHaveBeenCalledTimes(1);
  });

  it('digitar DURANTE o salvamento: o texto fica, nada é sobrescrito pela resposta, e um 2º salvamento sai com a nova versão', async () => {
    const t = montar();
    const primeiro = adiado<Reg>();
    t.salvar.mockImplementationOnce(() => primeiro.promise);
    t.digitar('v1');
    await t.avancar(3000);
    expect(t.result.current.estado).toBe('salvando');
    t.digitar('v1 + mais');
    await act(async () => { primeiro.resolve({ id: 'r1', versao: 2, texto: 'v1' }); });
    // A tela recarrega o registro (mesma versão): não pode trocar o formulário.
    t.rerender({ ...t.props, servidor: { id: 'r1', versao: 2, texto: 'v1' } });
    expect(t.result.current.form).toEqual({ texto: 'v1 + mais' });
    expect(t.result.current.estado).toBe('alterado');
    await t.avancar(3000);
    expect(t.salvar).toHaveBeenLastCalledWith({ texto: 'v1 + mais' }, 2);
  });

  it('versão mais nova no servidor: entra se a tela está limpa; NÃO entra se há texto não salvo', async () => {
    const t = montar();
    t.rerender({ ...t.props, servidor: { id: 'r1', versao: 5, texto: 'outra aba' } });
    expect(t.result.current.form).toEqual({ texto: 'outra aba' });
    expect(t.result.current.versao).toBe(5);

    t.digitar('meu');
    t.rerender({ ...t.props, servidor: { id: 'r1', versao: 6, texto: 'outra aba de novo' } });
    expect(t.result.current.form).toEqual({ texto: 'meu' });
    expect(t.result.current.versao).toBe(5);
  });

  it('salvarAgora espera o que está em andamento (nunca dois PATCH com a mesma versão) e devolve a versão final', async () => {
    const t = montar();
    const primeiro = adiado<Reg>();
    t.salvar.mockImplementationOnce(() => primeiro.promise);
    t.digitar('a');
    await t.avancar(3000);
    t.digitar('ab');
    let versao = 0;
    const p = act(async () => { versao = await t.result.current.salvarAgora(); });
    expect(t.salvar).toHaveBeenCalledTimes(1);
    primeiro.resolve({ id: 'r1', versao: 2, texto: 'a' });
    await p;
    expect(t.salvar.mock.calls.map((c) => c[1])).toEqual([1, 2]);
    expect(versao).toBe(3);
  });

  it('sem alteração, salvarAgora não grava e devolve a versão atual', async () => {
    const t = montar();
    let versao = 0;
    await act(async () => { versao = await t.result.current.salvarAgora(); });
    expect(versao).toBe(1);
    expect(t.salvar).not.toHaveBeenCalled();
  });

  it('erro de rede: estado "erro" e nova tentativa automática 10 s depois', async () => {
    const t = montar();
    t.salvar.mockRejectedValueOnce(new Error('rede'));
    t.digitar('a');
    await t.avancar(3000);
    expect(t.result.current.estado).toBe('erro');
    await t.avancar(9999);
    expect(t.salvar).toHaveBeenCalledTimes(1);
    await t.avancar(1);
    expect(t.salvar).toHaveBeenCalledTimes(2);
    expect(t.result.current.estado).toBe('salvo');
  });

  it('409: estado "conflito", texto mantido, automático para; salvarAgora recusa; gravar por cima usa a versão do servidor', async () => {
    const t = montar();
    t.salvar.mockRejectedValueOnce(conflito);
    t.digitar('meu texto');
    await t.avancar(3000);
    expect(t.result.current.estado).toBe('conflito');
    t.digitar('meu texto 2');
    await t.avancar(60_000);
    expect(t.salvar).toHaveBeenCalledTimes(1);
    await expect(act(() => t.result.current.salvarAgora())).rejects.toBeInstanceOf(RascunhoEmConflitoError);

    t.buscar.mockResolvedValueOnce({ id: 'r1', versao: 7, texto: 'outra tela' });
    await act(async () => { await t.result.current.gravarMeuTextoPorCima(); });
    expect(t.salvar).toHaveBeenLastCalledWith({ texto: 'meu texto 2' }, 7);
    expect(t.result.current.estado).toBe('salvo');
    expect(t.result.current.form).toEqual({ texto: 'meu texto 2' });
  });

  it('409 -> recarregar descarta o texto local e volta ao automático', async () => {
    const t = montar();
    t.salvar.mockRejectedValueOnce(conflito);
    t.digitar('meu texto');
    await t.avancar(3000);
    t.buscar.mockResolvedValueOnce({ id: 'r1', versao: 7, texto: 'outra tela' });
    await act(async () => { await t.result.current.recarregarDoServidor(); });
    expect(t.result.current.form).toEqual({ texto: 'outra tela' });
    expect(t.result.current.estado).toBe('salvo');
    t.digitar('de novo');
    await t.avancar(3000);
    expect(t.salvar).toHaveBeenLastCalledWith({ texto: 'de novo' }, 7);
  });

  it('inativo (não autor / assinada / diálogo de assinatura) ou inválido: não salva sozinho', async () => {
    const inativo = montar({ ativo: false });
    inativo.digitar('a');
    await inativo.avancar(30_000);
    expect(inativo.salvar).not.toHaveBeenCalled();
    inativo.unmount();

    const invalido = montar({ podeSalvar: (f) => f.texto.length < 5 });
    invalido.digitar('grande demais');
    await invalido.avancar(30_000);
    expect(invalido.salvar).not.toHaveBeenCalled();
  });

  it('aviso do navegador ao fechar a aba só enquanto há algo não salvo', async () => {
    const t = montar();
    const evento = () => {
      const ev = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    expect(evento()).toBe(false);
    t.digitar('a');
    expect(evento()).toBe(true);
    await t.avancar(3000);
    expect(evento()).toBe(false);
  });

  it('sair da tela com texto pendente envia na saída; se falhar, avisa', async () => {
    const t = montar();
    t.digitar('pendente');
    t.salvar.mockRejectedValueOnce(new Error('rede'));
    t.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(t.salvar).toHaveBeenCalledWith({ texto: 'pendente' }, 1);
    expect(toastMocks.error).toHaveBeenCalledWith('O rascunho não foi salvo ao sair da tela', expect.any(String));

    const limpo = montar();
    limpo.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(limpo.salvar).not.toHaveBeenCalled();
  });

  it('trocar de registro nunca grava o texto de um no outro', async () => {
    const t = montar();
    t.digitar('texto do r1');
    t.rerender({ ...t.props, chave: 'r2', servidor: { id: 'r2', versao: 4, texto: 'r2 servidor' } });
    expect(t.result.current.form).toEqual({ texto: 'r2 servidor' });
    expect(t.result.current.versao).toBe(4);
    await t.avancar(30_000);
    expect(t.salvar).not.toHaveBeenCalled();
  });
});
