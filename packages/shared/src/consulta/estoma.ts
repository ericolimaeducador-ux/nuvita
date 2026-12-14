/**
 * Cadastro de ESTOMAS do paciente (etapa 5d), disponível para paciente com classificação OT. Um estoma existe fora da
 * consulta (coleção `estomas`); cada consulta assinada avalia estomas ATIVOS no módulo OSTOMIA, e o desfecho da avaliação
 * muda o status do estoma na assinatura (mesmo padrão das lesões, 5c).
 *
 * Conteúdo clínico restrito ao especificado pelo Erico. O compêndio NÃO descreve "dupla boca": o valor não existe em
 * `CONSTRUCOES_ESTOMA` (use EM_ALCA ou OUTRA com texto). Sem escore, sem alerta, sem sugestão de produto ou conduta.
 * TODO(conteudo): rótulos das listas (tipo, permanência, construção) para revisão.
 */
import { Erros, data, objeto, opcao, texto } from './validacao';

export const TIPOS_ESTOMA = ['COLOSTOMIA', 'ILEOSTOMIA', 'UROSTOMIA', 'OUTRA'] as const;
export type TipoEstoma = (typeof TIPOS_ESTOMA)[number];

export const PERMANENCIAS_ESTOMA = ['TEMPORARIA', 'DEFINITIVA', 'NAO_INFORMADA'] as const;
export type PermanenciaEstoma = (typeof PERMANENCIAS_ESTOMA)[number];

export const CONSTRUCOES_ESTOMA = ['TERMINAL', 'EM_ALCA', 'OUTRA'] as const;
export type ConstrucaoEstoma = (typeof CONSTRUCOES_ESTOMA)[number];

export const STATUS_ESTOMA = ['ATIVO', 'REVERTIDO', 'ENCERRADO'] as const;
export type StatusEstoma = (typeof STATUS_ESTOMA)[number];

export const DIVERGENCIAS_DEMARCACAO = ['SIM', 'NAO', 'NAO_SE_SABE'] as const;
export type DivergenciaDemarcacao = (typeof DIVERGENCIAS_DEMARCACAO)[number];

/** Dados clínicos que identificam o estoma (os que podem ser CORRIGIDOS com histórico). */
export interface IdentificacaoEstoma {
  tipo: TipoEstoma;
  /** Obrigatório se tipo = OUTRA; proibido nos demais. */
  tipoOutra?: string;
  permanencia: PermanenciaEstoma;
  construcao: ConstrucaoEstoma;
  /** Obrigatório se construcao = OUTRA; proibido nos demais. */
  construcaoOutra?: string;
  /** AAAA-MM-DD, opcional, não pode estar no futuro. */
  dataCirurgia?: string;
  localizacao: string;
}

/** Vínculo com a demarcação pré-operatória (só no cadastro; não é corrigível). */
export interface VinculoDemarcacaoEstoma {
  demarcacaoId?: string;
  /** Local onde o estoma ficou (texto). Obrigatório quando há demarcação vinculada. */
  localFinal?: string;
  divergeDaDemarcacao?: DivergenciaDemarcacao;
  /** Obrigatória quando divergeDaDemarcacao = SIM. */
  divergenciaDescricao?: string;
}

export const ESTOMA_TEXTO_MAX = 300;

export const CAMPOS_IDENTIFICACAO_ESTOMA = [
  'tipo',
  'tipoOutra',
  'permanencia',
  'construcao',
  'construcaoOutra',
  'dataCirurgia',
  'localizacao',
] as const;

function hojeIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Valida a identificação (cadastro ou correção). Erros só com NOMES de campo. */
export function validarIdentificacaoEstoma(v: unknown, hoje: string = hojeIso()): string[] {
  const e = new Erros();
  const o = objeto(v, 'estoma', [...CAMPOS_IDENTIFICACAO_ESTOMA], e);
  if (!o) return e.lista;

  const tipo = opcao(o.tipo, 'tipo', TIPOS_ESTOMA, e, true);
  const tipoOutra = texto(o.tipoOutra, 'tipoOutra', e, tipo === 'OUTRA');
  if (tipo === 'OUTRA' && tipoOutra !== undefined && tipoOutra.trim() === '') e.add('tipoOutra', 'obrigatorio');
  if (tipoOutra !== undefined && tipo !== undefined && tipo !== 'OUTRA') e.add('tipoOutra', 'so se aplica ao tipo OUTRA');
  if (tipoOutra !== undefined && tipoOutra.length > ESTOMA_TEXTO_MAX) e.add('tipoOutra', 'texto longo demais');

  opcao(o.permanencia, 'permanencia', PERMANENCIAS_ESTOMA, e, true);

  const construcao = opcao(o.construcao, 'construcao', CONSTRUCOES_ESTOMA, e, true);
  const construcaoOutra = texto(o.construcaoOutra, 'construcaoOutra', e, construcao === 'OUTRA');
  if (construcao === 'OUTRA' && construcaoOutra !== undefined && construcaoOutra.trim() === '') e.add('construcaoOutra', 'obrigatorio');
  if (construcaoOutra !== undefined && construcao !== undefined && construcao !== 'OUTRA') {
    e.add('construcaoOutra', 'so se aplica a construcao OUTRA');
  }
  if (construcaoOutra !== undefined && construcaoOutra.length > ESTOMA_TEXTO_MAX) e.add('construcaoOutra', 'texto longo demais');

  const dataCirurgia = data(o.dataCirurgia, 'dataCirurgia', e);
  if (dataCirurgia !== undefined && dataCirurgia > hoje) e.add('dataCirurgia', 'nao pode estar no futuro');

  const loc = texto(o.localizacao, 'localizacao', e, true);
  if (loc !== undefined && loc.trim() === '') e.add('localizacao', 'obrigatorio');
  if (loc !== undefined && loc.length > ESTOMA_TEXTO_MAX) e.add('localizacao', 'texto longo demais');
  return e.lista;
}

/** Valida o vínculo com a demarcação (cadastro do estoma). */
export function validarVinculoDemarcacao(v: VinculoDemarcacaoEstoma): string[] {
  const e = new Erros();
  if (v.demarcacaoId === undefined) {
    for (const campo of ['localFinal', 'divergeDaDemarcacao', 'divergenciaDescricao'] as const) {
      if (v[campo] !== undefined) e.add(campo, 'so se aplica com demarcacao vinculada');
    }
    return e.lista;
  }
  if (typeof v.localFinal !== 'string' || v.localFinal.trim() === '') e.add('localFinal', 'obrigatorio');
  else if (v.localFinal.length > ESTOMA_TEXTO_MAX) e.add('localFinal', 'texto longo demais');
  opcao(v.divergeDaDemarcacao, 'divergeDaDemarcacao', DIVERGENCIAS_DEMARCACAO, e, true);
  if (v.divergeDaDemarcacao === 'SIM') {
    if (typeof v.divergenciaDescricao !== 'string' || v.divergenciaDescricao.trim() === '') e.add('divergenciaDescricao', 'obrigatorio');
  } else if (v.divergenciaDescricao !== undefined) {
    e.add('divergenciaDescricao', 'so se aplica quando ha divergencia');
  }
  if (typeof v.divergenciaDescricao === 'string' && v.divergenciaDescricao.length > ESTOMA_TEXTO_MAX) {
    e.add('divergenciaDescricao', 'texto longo demais');
  }
  return e.lista;
}

/** "X dias desde a cirurgia" (nunca rótulo de precoce/tardia). null = sem data da cirurgia. */
export function diasDesdeCirurgia(dataCirurgia: string | undefined, hoje: string = hojeIso()): number | null {
  if (!dataCirurgia) return null;
  const dias = Math.round((Date.parse(`${hoje}T00:00:00Z`) - Date.parse(`${dataCirurgia}T00:00:00Z`)) / 86400000);
  return Number.isFinite(dias) && dias >= 0 ? dias : null;
}

export function textoDiasDesdeCirurgia(dataCirurgia: string | undefined, hoje: string = hojeIso()): string | null {
  const dias = diasDesdeCirurgia(dataCirurgia, hoje);
  if (dias === null) return null;
  return `${dias} ${dias === 1 ? 'dia' : 'dias'} desde a cirurgia`;
}
