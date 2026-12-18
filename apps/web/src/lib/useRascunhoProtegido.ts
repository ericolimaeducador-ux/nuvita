import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@/components/ui/use-toast';

// R2c — rascunho protegido (consulta e demarcação).
//
// Antes: o rascunho só ia para o servidor no botão "Salvar rascunho"; depois de salvar, a tela recarregava o registro e
// SOBRESCREVIA o formulário (o que fosse digitado durante o salvamento sumia); fechar a aba ou sair da tela perdia tudo
// sem aviso; e o 409 da demarcação recarregava a tela por cima do texto.
//
// Agora:
//   - salvamento automático no servidor `atrasoMs` (3 s) depois da última alteração; nunca assina;
//   - o formulário é do usuário: o que vem do servidor só entra na carga inicial, quando a tela está limpa e o servidor
//     tem versão mais nova, ou quando o usuário pede (recarregar);
//   - salvamentos em série (nunca dois PATCH com a mesma versão ao mesmo tempo); `salvarAgora` espera o que estiver em
//     andamento — é o que a assinatura usa para obter a versão certa;
//   - 409 (outra tela salvou antes): para o automático e MANTÉM o texto; o usuário escolhe carregar a versão do servidor
//     ou gravar o próprio texto por cima (o autor é o mesmo nas duas telas — só o autor edita);
//   - falha de rede: estado "erro" e nova tentativa automática em `retentativaMs` (10 s);
//   - fechar/recarregar a aba com algo não salvo: aviso do navegador; sair da tela dentro do app: o rascunho pendente é
//     enviado na saída (e, se falhar, um aviso diz que não foi salvo).
// Nada de conteúdo clínico vai para localStorage/sessionStorage (computador compartilhado na clínica).

export type EstadoRascunho = 'salvo' | 'alterado' | 'salvando' | 'erro' | 'conflito';

export interface OpcoesRascunho<T, E> {
  /** Id do registro. Trocar de registro reinicia o estado (e envia o pendente do anterior). */
  chave: string;
  /** Registro como veio do servidor. */
  servidor: E | undefined;
  extrair: (e: E) => T;
  versaoDe: (e: E) => number;
  /** PATCH do rascunho; devolve o registro com a nova versão. */
  salvar: (form: T, versao: number) => Promise<E>;
  /** Busca o registro de novo (para recarregar ou gravar por cima depois de um 409). */
  buscar: () => Promise<E | undefined>;
  ehConflito: (erro: unknown) => boolean;
  /** Pode editar e salvar sozinho agora (autor, rascunho, sem diálogo de assinatura aberto). */
  ativo: boolean;
  /** Validação local: não manda ao servidor o que ele recusaria (400). */
  podeSalvar?: (form: T) => boolean;
  /** Depois de cada salvamento (ex.: invalidar listas). NÃO invalide a query do próprio registro aqui. */
  aoSalvar?: (e: E) => void;
  atrasoMs?: number;
  retentativaMs?: number;
}

export class RascunhoEmConflitoError extends Error {
  constructor() {
    super('O rascunho foi alterado em outra tela.');
    this.name = 'RascunhoEmConflitoError';
  }
}

const json = (v: unknown) => JSON.stringify(v ?? null);

export function useRascunhoProtegido<T, E>(op: OpcoesRascunho<T, E>) {
  const { chave, servidor, ativo, atrasoMs = 3000, retentativaMs = 10_000 } = op;
  const opRef = useRef(op);
  opRef.current = op;

  const [form, setFormState] = useState<T | null>(null);
  const [versao, setVersao] = useState(1);
  const [salvoJson, setSalvoJson] = useState<string>(json(null));
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState(false);
  const [conflito, setConflito] = useState(false);
  const [ultimoSalvoEm, setUltimoSalvoEm] = useState<Date | null>(null);

  // Refs com o valor mais recente (timers, saída da tela e salvamentos em série não podem ler estado velho).
  const formRef = useRef<T | null>(null);
  const versaoRef = useRef(1);
  const salvoRef = useRef(json(null));
  const emVooRef = useRef<Promise<number> | null>(null);
  const conflitoRef = useRef(false);
  const chaveRef = useRef(chave);
  const iniciadoRef = useRef(false);

  const aplicarDoServidor = useCallback((e: E) => {
    const f = opRef.current.extrair(e);
    const v = opRef.current.versaoDe(e);
    formRef.current = f;
    versaoRef.current = v;
    salvoRef.current = json(f);
    conflitoRef.current = false;
    setFormState(f);
    setVersao(v);
    setSalvoJson(salvoRef.current);
    setConflito(false);
    setErro(false);
  }, []);

  // Troca de registro: reinicia TUDO antes de qualquer timer/efeito, para nunca gravar o texto de um registro no outro.
  if (chaveRef.current !== chave) {
    chaveRef.current = chave;
    iniciadoRef.current = false;
    formRef.current = null;
    salvoRef.current = json(null);
    versaoRef.current = 1;
    conflitoRef.current = false;
    setFormState(null);
    setSalvoJson(json(null));
    setConflito(false);
    setErro(false);
  }

  // Dados do servidor: carga inicial; depois, só se a tela está limpa e o servidor tem versão MAIS NOVA (outra tela salvou).
  useEffect(() => {
    if (!servidor) return;
    const vServidor = opRef.current.versaoDe(servidor);
    const limpo = json(formRef.current) === salvoRef.current && !emVooRef.current;
    if (!iniciadoRef.current || (limpo && !conflitoRef.current && vServidor > versaoRef.current)) {
      iniciadoRef.current = true;
      aplicarDoServidor(servidor);
    }
  }, [servidor, chave, aplicarDoServidor]);

  const setForm = useCallback((atualizar: T | ((f: T) => T)) => {
    setFormState((f) => {
      if (f === null) return f;
      const novo = typeof atualizar === 'function' ? (atualizar as (f: T) => T)(f) : atualizar;
      formRef.current = novo;
      return novo;
    });
  }, []);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const limparTimer = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  /** Salva já (espera o que estiver em andamento). Devolve a versão gravada (a atual, se não havia nada a salvar). */
  const salvarAgora = useCallback(async (): Promise<number> => {
    limparTimer();
    while (emVooRef.current) await emVooRef.current.catch(() => undefined);
    if (conflitoRef.current) throw new RascunhoEmConflitoError();
    const snap = formRef.current;
    const snapJson = json(snap);
    if (snap === null || snapJson === salvoRef.current) return versaoRef.current;
    setSalvando(true);
    const chaveDoSalvamento = chaveRef.current;
    const p = opRef.current
      .salvar(snap, versaoRef.current)
      .then((e) => {
        // Resposta de um registro que a tela já deixou: não mexe no estado do registro atual.
        if (chaveRef.current !== chaveDoSalvamento) return opRef.current.versaoDe(e);
        versaoRef.current = opRef.current.versaoDe(e);
        salvoRef.current = snapJson;
        setVersao(versaoRef.current);
        setSalvoJson(snapJson);
        setUltimoSalvoEm(new Date());
        setErro(false);
        opRef.current.aoSalvar?.(e);
        return versaoRef.current;
      })
      .catch((e: unknown) => {
        if (chaveRef.current !== chaveDoSalvamento) throw e;
        if (opRef.current.ehConflito(e)) {
          conflitoRef.current = true;
          setConflito(true);
        } else {
          setErro(true);
        }
        throw e;
      })
      .finally(() => {
        emVooRef.current = null;
        setSalvando(false);
      });
    emVooRef.current = p;
    return p;
  }, []);

  const sujo = form !== null && json(form) !== salvoJson;
  const podeSalvar = form !== null && (op.podeSalvar ? op.podeSalvar(form) : true);

  // Salvamento automático (debounce) e nova tentativa depois de erro de rede.
  useEffect(() => {
    limparTimer();
    if (!ativo || !sujo || conflito || salvando || !podeSalvar) return undefined;
    timerRef.current = setTimeout(() => void salvarAgora().catch(() => undefined), erro ? retentativaMs : atrasoMs);
    return limparTimer;
  }, [form, ativo, sujo, conflito, salvando, erro, podeSalvar, atrasoMs, retentativaMs, salvarAgora]);

  // Fechar/recarregar a aba com alteração não salva (ou salvando): aviso do navegador.
  useEffect(() => {
    if (!ativo || !(sujo || salvando)) return undefined;
    const aviso = (ev: BeforeUnloadEvent) => {
      ev.preventDefault();
      ev.returnValue = '';
    };
    window.addEventListener('beforeunload', aviso);
    return () => window.removeEventListener('beforeunload', aviso);
  }, [ativo, sujo, salvando]);

  // Sair da tela com algo pendente: envia na saída (a tela some, o JS continua e o PATCH termina).
  const ativoRef = useRef(ativo);
  ativoRef.current = ativo;
  useEffect(
    () => () => {
      const pendente = formRef.current !== null && json(formRef.current) !== salvoRef.current;
      const valido = formRef.current !== null && (opRef.current.podeSalvar ? opRef.current.podeSalvar(formRef.current) : true);
      if (!ativoRef.current || !pendente || conflitoRef.current || !valido) return;
      void salvarAgora().catch(() =>
        toast.error('O rascunho não foi salvo ao sair da tela', 'Volte ao registro: o texto que não foi salvo pode ter se perdido.'),
      );
    },
    [salvarAgora],
  );

  /** Descarta o texto desta tela e carrega a versão do servidor. */
  const recarregarDoServidor = useCallback(async () => {
    limparTimer();
    const e = await opRef.current.buscar();
    if (e) aplicarDoServidor(e);
  }, [aplicarDoServidor]);

  /** Depois de um 409: mantém o texto desta tela e grava por cima da versão atual do servidor. */
  const gravarMeuTextoPorCima = useCallback(async (): Promise<number> => {
    const e = await opRef.current.buscar();
    if (!e) throw new Error('Registro nao encontrado.');
    versaoRef.current = opRef.current.versaoDe(e);
    setVersao(versaoRef.current);
    salvoRef.current = json(opRef.current.extrair(e));
    setSalvoJson(salvoRef.current);
    conflitoRef.current = false;
    setConflito(false);
    return salvarAgora();
  }, [salvarAgora]);

  const estado: EstadoRascunho = conflito ? 'conflito' : salvando ? 'salvando' : erro ? 'erro' : sujo ? 'alterado' : 'salvo';

  return { form, setForm, versao, estado, sujo, ultimoSalvoEm, salvarAgora, recarregarDoServidor, gravarMeuTextoPorCima };
}
