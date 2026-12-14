/**
 * DEMARCAÇÃO PRÉ-OPERATÓRIA do local do estoma (etapa 5d), para paciente OT antes de existir o estoma. É registro clínico
 * próprio (coleção `demarcacoes_estoma`), assinado com selo de integridade e travado; correção só por adendo.
 *
 * TODO(legal): competência do enfermeiro para demarcação no Brasil NÃO verificada — confirmar a base legal antes de uso.
 * TODO(conteudo): rótulos das posições para revisão.
 */
import { TIPOS_ESTOMA, TipoEstoma } from './estoma';
import { Erros, data, objeto, opcao, opcoes, texto } from './validacao';

export const POSICOES_EXAMINADAS = ['EM_PE', 'DEITADO', 'SENTADO', 'INCLINADO'] as const;
export type PosicaoExaminada = (typeof POSICOES_EXAMINADAS)[number];

export const AVISOS_DEMARCACAO = {
  competenciaLegal: 'Competência do enfermeiro para demarcação no Brasil não verificada — confirme a base legal.',
  quatroPosicoes: 'O exame nas quatro posições é recomendado.',
} as const;

export interface LocalDemarcacao {
  descricao: string;
  /** Posição em que o local foi marcado (texto). */
  posicao?: string;
  /** No máximo um local com primeiraEscolha = true. */
  primeiraEscolha: boolean;
  observacoes?: string;
  /** Fotos opcionais: anexos CONFIRMADOS desta demarcação (exigem consentimento de imagem vigente). */
  fotos?: string[];
}

export interface ConteudoDemarcacao {
  /** AAAA-MM-DD. */
  data: string;
  cirurgiaPrevista?: string;
  tipoPrevisto?: TipoEstoma;
  /** Obrigatório se tipoPrevisto = OUTRA. */
  tipoPrevistoOutra?: string;
  posicoesExaminadas: PosicaoExaminada[];
  locais: LocalDemarcacao[];
}

const CAMPOS = ['data', 'cirurgiaPrevista', 'tipoPrevisto', 'tipoPrevistoOutra', 'posicoesExaminadas', 'locais'] as const;
const MAX_LOCAIS = 10;
const MAX_FOTOS_LOCAL = 10;

function hojeIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Aviso (não bloqueia): menos de quatro posições examinadas. */
export function avisosDemarcacao(posicoes: readonly string[] | undefined): string[] {
  return (posicoes?.length ?? 0) < POSICOES_EXAMINADAS.length ? [AVISOS_DEMARCACAO.quatroPosicoes] : [];
}

/**
 * Validação do conteúdo. `paraAssinar` exige ao menos um local; no rascunho a lista pode estar vazia.
 * Erros só com nomes de campo.
 */
export function validarConteudoDemarcacao(v: unknown, paraAssinar: boolean, hoje: string = hojeIso()): string[] {
  const e = new Erros();
  const o = objeto(v, 'demarcacao', [...CAMPOS], e);
  if (!o) return e.lista;

  const d = data(o.data, 'data', e);
  if (d === undefined && (o.data === undefined || o.data === null || o.data === '')) e.add('data', 'obrigatorio');
  if (d !== undefined && d > hoje) e.add('data', 'nao pode estar no futuro');

  texto(o.cirurgiaPrevista, 'cirurgiaPrevista', e);
  const tipo = opcao(o.tipoPrevisto, 'tipoPrevisto', TIPOS_ESTOMA, e);
  const outra = texto(o.tipoPrevistoOutra, 'tipoPrevistoOutra', e, tipo === 'OUTRA');
  if (tipo === 'OUTRA' && outra !== undefined && outra.trim() === '') e.add('tipoPrevistoOutra', 'obrigatorio');
  if (outra !== undefined && tipo !== 'OUTRA') e.add('tipoPrevistoOutra', 'so se aplica ao tipo OUTRA');

  if (o.posicoesExaminadas === undefined || o.posicoesExaminadas === null) e.add('posicoesExaminadas', 'obrigatorio');
  else opcoes(o.posicoesExaminadas, 'posicoesExaminadas', POSICOES_EXAMINADAS, e);

  if (!Array.isArray(o.locais)) {
    e.add('locais', 'deve ser uma lista');
  } else {
    if (o.locais.length > MAX_LOCAIS) e.add('locais', 'itens demais');
    if (paraAssinar && o.locais.length === 0) e.add('locais', 'registre ao menos um local');
    let primeiras = 0;
    o.locais.forEach((l, i) => {
      const x = objeto(l, `locais[${i}]`, ['descricao', 'posicao', 'primeiraEscolha', 'observacoes', 'fotos'], e);
      if (!x) return;
      const desc = texto(x.descricao, `locais[${i}].descricao`, e, true);
      if (desc !== undefined && desc.trim() === '') e.add(`locais[${i}].descricao`, 'obrigatorio');
      texto(x.posicao, `locais[${i}].posicao`, e);
      texto(x.observacoes, `locais[${i}].observacoes`, e);
      if (typeof x.primeiraEscolha !== 'boolean') e.add(`locais[${i}].primeiraEscolha`, 'obrigatorio (verdadeiro ou falso)');
      else if (x.primeiraEscolha) primeiras += 1;
      if (x.fotos !== undefined && x.fotos !== null) {
        if (!Array.isArray(x.fotos)) e.add(`locais[${i}].fotos`, 'deve ser uma lista');
        else {
          if (x.fotos.length > MAX_FOTOS_LOCAL) e.add(`locais[${i}].fotos`, 'itens demais');
          x.fotos.forEach((f, j) => {
            if (typeof f !== 'string' || !/^[0-9a-f]{24}$/i.test(f)) e.add(`locais[${i}].fotos[${j}]`, 'id invalido');
          });
        }
      }
    });
    if (primeiras > 1) e.add('locais', 'no maximo um local pode ser a primeira escolha');
  }
  return e.lista;
}

/** Ids de fotos citadas nos locais. */
export function fotosDaDemarcacao(c: Pick<ConteudoDemarcacao, 'locais'> | undefined): string[] {
  return (c?.locais ?? []).flatMap((l) => l.fotos ?? []);
}

/** Texto do local de primeira escolha (ou de todos), para o lado a lado "demarcado × local final". */
export function descricaoDemarcado(c: Pick<ConteudoDemarcacao, 'locais'>): string {
  const primeira = c.locais.find((l) => l.primeiraEscolha);
  return (primeira ?? c.locais[0])?.descricao ?? '';
}
