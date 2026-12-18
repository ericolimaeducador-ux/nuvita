import { ClassificacaoArea } from '../paciente/classificacao';
import { AreaModuloAvaliacao } from './modulos-avaliacao';

// R2d — política de completude da consulta de enfermagem (decisão do Erico, 18/12/2026).
//
// - Unidade: CAMPOS-CHAVE (dados subjetivos, dados objetivos, ≥1 diagnóstico, ≥1 prescrição, evolução) + o MÓDULO da
//   classificação do paciente (IU -> incontinência urinária OU anal; FA -> ferida; OT -> ostomia).
//   Prioridades, resultados esperados, exames, encaminhamentos e implementação são opcionais.
// - Ao assinar, cada item faltante precisa ser MARCADO: "não se aplica" (sem motivo) ou "não realizado" (motivo ≥ 10).
//   A marcação fica gravada na consulta e entra no selo. Não exige conteúdo: só a marcação.
// - Fonte única: API (que decide) e web (que mostra) usam estas funções.
//
// TODO(legal): não verificamos em fonte oficial se a Res. Cofen 736/2024 exige o registro de cada etapa em toda consulta.
// Esta política é regra do serviço (PROTOCOLO DO SERVIÇO), não citação normativa.

export enum ItemCompletude {
  DADOS_SUBJETIVOS = 'DADOS_SUBJETIVOS',
  DADOS_OBJETIVOS = 'DADOS_OBJETIVOS',
  DIAGNOSTICO = 'DIAGNOSTICO',
  PRESCRICAO = 'PRESCRICAO',
  EVOLUCAO = 'EVOLUCAO',
  MODULO_INCONTINENCIA = 'MODULO_INCONTINENCIA',
  MODULO_FERIDA = 'MODULO_FERIDA',
  MODULO_OSTOMIA = 'MODULO_OSTOMIA',
}

export const ROTULO_ITEM_COMPLETUDE: Record<ItemCompletude, string> = {
  [ItemCompletude.DADOS_SUBJETIVOS]: 'Avaliação — dados subjetivos',
  [ItemCompletude.DADOS_OBJETIVOS]: 'Avaliação — dados objetivos',
  [ItemCompletude.DIAGNOSTICO]: 'Diagnóstico de enfermagem',
  [ItemCompletude.PRESCRICAO]: 'Prescrição de enfermagem',
  [ItemCompletude.EVOLUCAO]: 'Evolução',
  [ItemCompletude.MODULO_INCONTINENCIA]: 'Módulo de incontinência (urinária ou anal)',
  [ItemCompletude.MODULO_FERIDA]: 'Módulo de feridas',
  [ItemCompletude.MODULO_OSTOMIA]: 'Módulo de ostomia',
};

export enum SituacaoFalta {
  NAO_SE_APLICA = 'NAO_SE_APLICA',
  NAO_REALIZADO = 'NAO_REALIZADO',
}

export const ROTULO_SITUACAO_FALTA: Record<SituacaoFalta, string> = {
  [SituacaoFalta.NAO_SE_APLICA]: 'Não se aplica',
  [SituacaoFalta.NAO_REALIZADO]: 'Não realizado',
};

export const MOTIVO_NAO_REALIZADO_MIN = 10;
export const MOTIVO_NAO_REALIZADO_MAX = 500;

export interface MarcacaoFalta {
  item: ItemCompletude;
  situacao: SituacaoFalta;
  /** Obrigatório (≥ 10) em NAO_REALIZADO; proibido em NAO_SE_APLICA. */
  motivo?: string;
}

/** Só o que a checagem lê do conteúdo (serve para a entidade da API e para o formulário da web). */
export interface ConteudoParaCompletude {
  avaliacao?: { dadosSubjetivos?: string | null; dadosObjetivos?: string | null; modulos?: ReadonlyArray<{ area: string; dados?: unknown }> | null } | null;
  diagnosticos?: ReadonlyArray<{ texto?: string | null }> | null;
  planejamento?: { prescricaoEnfermagem?: ReadonlyArray<string | null> | null } | null;
  evolucao?: { texto?: string | null } | null;
}

const preenchido = (t: string | null | undefined) => typeof t === 'string' && t.trim().length > 0;

/** Algum valor "de verdade" dentro dos dados do módulo (texto não vazio, número, booleano, lista com algo). */
function temConteudo(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === 'string') return v.trim().length > 0;
  if (typeof v === 'number' || typeof v === 'boolean') return true;
  if (Array.isArray(v)) return v.some(temConteudo);
  if (typeof v === 'object') return Object.values(v as Record<string, unknown>).some(temConteudo);
  return false;
}

const MODULOS_DA_CLASSIFICACAO: ReadonlyArray<[ClassificacaoArea, ItemCompletude, AreaModuloAvaliacao[]]> = [
  [ClassificacaoArea.IU, ItemCompletude.MODULO_INCONTINENCIA, [AreaModuloAvaliacao.IU, AreaModuloAvaliacao.INCONTINENCIA_ANAL]],
  [ClassificacaoArea.FA, ItemCompletude.MODULO_FERIDA, [AreaModuloAvaliacao.FERIDA]],
  [ClassificacaoArea.OT, ItemCompletude.MODULO_OSTOMIA, [AreaModuloAvaliacao.OSTOMIA]],
];

/** Itens-chave vazios desta consulta, na ordem das etapas. */
export function itensFaltantes(c: ConteudoParaCompletude, classificacoes: readonly ClassificacaoArea[] | null | undefined): ItemCompletude[] {
  const faltam: ItemCompletude[] = [];
  if (!preenchido(c.avaliacao?.dadosSubjetivos)) faltam.push(ItemCompletude.DADOS_SUBJETIVOS);
  if (!preenchido(c.avaliacao?.dadosObjetivos)) faltam.push(ItemCompletude.DADOS_OBJETIVOS);
  const modulos = c.avaliacao?.modulos ?? [];
  for (const [classificacao, item, areas] of MODULOS_DA_CLASSIFICACAO) {
    if (!classificacoes?.includes(classificacao)) continue;
    if (!modulos.some((m) => (areas as string[]).includes(m.area) && temConteudo(m.dados))) faltam.push(item);
  }
  if (!(c.diagnosticos ?? []).some((d) => preenchido(d.texto))) faltam.push(ItemCompletude.DIAGNOSTICO);
  if (!(c.planejamento?.prescricaoEnfermagem ?? []).some((p) => preenchido(p))) faltam.push(ItemCompletude.PRESCRICAO);
  if (!preenchido(c.evolucao?.texto)) faltam.push(ItemCompletude.EVOLUCAO);
  return faltam;
}

export interface ResultadoMarcacoes {
  erros: string[];
  /** Marcações normalizadas (motivo aparado), na ordem de `faltantes`. Só vale se `erros` estiver vazio. */
  marcacoes: MarcacaoFalta[];
}

/**
 * Confere as marcações contra os faltantes: exatamente uma por item faltante, nenhuma para item preenchido,
 * "não realizado" com motivo de 10 a 500 caracteres e "não se aplica" sem motivo. Formato estrito.
 */
export function validarMarcacoesFalta(faltantes: readonly ItemCompletude[], entrada: unknown): ResultadoMarcacoes {
  const erros: string[] = [];
  const lista = entrada === undefined || entrada === null ? [] : entrada;
  if (!Array.isArray(lista)) return { erros: ['completude: deve ser uma lista'], marcacoes: [] };
  const porItem = new Map<ItemCompletude, MarcacaoFalta>();
  lista.forEach((bruto, i) => {
    const pre = `completude[${i}]`;
    if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return void erros.push(`${pre}: formato invalido`);
    const { item, situacao, motivo, ...resto } = bruto as Record<string, unknown>;
    if (Object.keys(resto).length) erros.push(`${pre}: campos nao permitidos (${Object.keys(resto).join(', ')})`);
    if (!Object.values(ItemCompletude).includes(item as ItemCompletude)) return void erros.push(`${pre}.item: invalido`);
    const it = item as ItemCompletude;
    if (porItem.has(it)) return void erros.push(`${pre}.item: ${it} marcado mais de uma vez`);
    if (!faltantes.includes(it)) return void erros.push(`${pre}.item: ${it} esta preenchido; nao marque como falta`);
    if (situacao === SituacaoFalta.NAO_SE_APLICA) {
      if (motivo !== undefined && motivo !== null && motivo !== '') return void erros.push(`${pre}.motivo: "nao se aplica" nao leva motivo`);
      porItem.set(it, { item: it, situacao: SituacaoFalta.NAO_SE_APLICA });
    } else if (situacao === SituacaoFalta.NAO_REALIZADO) {
      const m = typeof motivo === 'string' ? motivo.trim() : '';
      if (m.length < MOTIVO_NAO_REALIZADO_MIN) return void erros.push(`${pre}.motivo: explique por que nao foi realizado (minimo de ${MOTIVO_NAO_REALIZADO_MIN} caracteres)`);
      if (m.length > MOTIVO_NAO_REALIZADO_MAX) return void erros.push(`${pre}.motivo: maximo de ${MOTIVO_NAO_REALIZADO_MAX} caracteres`);
      porItem.set(it, { item: it, situacao: SituacaoFalta.NAO_REALIZADO, motivo: m });
    } else {
      erros.push(`${pre}.situacao: invalida`);
    }
  });
  for (const f of faltantes) if (!porItem.has(f) && !erros.some((e) => e.includes(f))) erros.push(`${f}: item nao preenchido — marque "nao se aplica" ou "nao realizado" com motivo`);
  return { erros, marcacoes: erros.length ? [] : faltantes.map((f) => porItem.get(f)!) };
}
