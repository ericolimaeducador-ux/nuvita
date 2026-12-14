/**
 * Módulo de avaliação de OSTOMIA (etapa 5d), liberado para paciente com classificação OT. Conteúdo restrito ao
 * especificado pelo Erico a partir do Compêndio Científico de Estomaterapia. SÓ REGISTRO:
 *  - nenhum instrumento com itens (OST/DET, SACS, Stoma-QOL, OAI-23…: etapa 5e), nenhum escore, nenhum semáforo;
 *  - nenhum alerta por limiar clínico (prolapso, alto débito, diâmetro): o compêndio só tem fonte única para eles;
 *  - nenhuma sugestão de produto ou conduta (dispositivos são só registro);
 *  - ZERO IA: nenhum processamento de imagem, nenhuma classificação por foto.
 * Listas marcadas [PROTOCOLO DO SERVIÇO] são do serviço, NÃO padrão de norma (a tela mostra "protocolo do serviço").
 * TODO(conteudo): rótulos de todas as listas para revisão.
 */
import { Erros, data, ehObjeto, numeroNaoNegativo, objeto, opcao, opcoes, texto } from './validacao';

// ---------------- listas ----------------

/** [PROTOCOLO DO SERVIÇO] */
export const CORES_ESTOMA = ['ROSA_AVERMELHADA', 'PALIDA', 'ARROXEADA_ESCURECIDA', 'ENEGRECIDA'] as const;
export type CorEstoma = (typeof CORES_ESTOMA)[number];
/** [PROTOCOLO DO SERVIÇO] */
export const UMIDADES_ESTOMA = ['UMIDO', 'SECO'] as const;
export type UmidadeEstoma = (typeof UMIDADES_ESTOMA)[number];
/** [PROTOCOLO DO SERVIÇO] */
export const FORMAS_ESTOMA = ['REDONDA', 'OVAL', 'IRREGULAR'] as const;
export type FormaEstoma = (typeof FORMAS_ESTOMA)[number];
/** [PROTOCOLO DO SERVIÇO] */
export const PROTRUSOES_ESTOMA = ['PROTUSO', 'RENTE', 'RETRAIDO'] as const;
export type ProtrusaoEstoma = (typeof PROTRUSOES_ESTOMA)[number];
/** [PROTOCOLO DO SERVIÇO] */
export const JUNCOES_MUCOCUTANEAS = ['INTEGRA', 'DESCOLAMENTO_PARCIAL', 'DESCOLAMENTO_TOTAL'] as const;
export type JuncaoMucocutanea = (typeof JUNCOES_MUCOCUTANEAS)[number];

/** [PROTOCOLO DO SERVIÇO] INTEGRA exclui as demais. */
export const ACHADOS_PELE_PERIESTOMAL = [
  'INTEGRA',
  'ERITEMA',
  'MACERACAO',
  'EROSAO',
  'ULCERACAO',
  'HIPERPLASIA_LESAO_PSEUDOVERRUCOSA',
  'DESCAMACAO',
  'PRURIDO',
  'DOR',
  'LESAO_POR_ADESIVO',
] as const;
export type AchadoPelePeriestomal = (typeof ACHADOS_PELE_PERIESTOMAL)[number];

/** [PROTOCOLO DO SERVIÇO] */
export const TIPOS_EFLUENTE = ['FEZES', 'URINA', 'MUCO'] as const;
export type TipoEfluente = (typeof TIPOS_EFLUENTE)[number];
/** [PROTOCOLO DO SERVIÇO] Sem escala de Bristol. */
export const CONSISTENCIAS_EFLUENTE = ['LIQUIDA', 'PASTOSA', 'SEMISSOLIDA', 'FORMADA'] as const;
export type ConsistenciaEfluente = (typeof CONSISTENCIAS_EFLUENTE)[number];

/** Lista das fontes brasileiras do compêndio, SEM graduação e sem rótulo de precoce/tardia. */
export const COMPLICACOES_ESTOMA = [
  'HERNIA_PERIESTOMAL',
  'PROLAPSO',
  'ESTENOSE',
  'RETRACAO',
  'DESCOLAMENTO_MUCOCUTANEO',
  'DERMATITE_PERIESTOMAL',
  'NECROSE',
  'GRANULOMA',
  'EDEMA',
  'HEMATOMA',
  'TRAUMA_MECANICO',
  'ABSCESSO',
  'ALERGIA',
  'DEISCENCIA_SUTURA',
  'OUTRA',
] as const;
export type ComplicacaoEstoma = (typeof COMPLICACOES_ESTOMA)[number];

export const SISTEMAS_DISPOSITIVO = ['UMA_PECA', 'DUAS_PECAS'] as const;
export type SistemaDispositivo = (typeof SISTEMAS_DISPOSITIVO)[number];
export const PLACAS_DISPOSITIVO = ['PLANA', 'CONVEXA'] as const;
export type PlacaDispositivo = (typeof PLACAS_DISPOSITIVO)[number];
export const BOLSAS_DISPOSITIVO = ['DRENAVEL', 'FECHADA', 'UROSTOMICA'] as const;
export type BolsaDispositivo = (typeof BOLSAS_DISPOSITIVO)[number];
export const ACESSORIOS_DISPOSITIVO = ['PO', 'PASTA', 'ANEL', 'CINTO', 'SELANTE', 'REMOVEDOR'] as const;
export type AcessorioDispositivo = (typeof ACESSORIOS_DISPOSITIVO)[number];

export const DESFECHOS_AVALIACAO_ESTOMA = ['EM_ACOMPANHAMENTO', 'REVERTIDO', 'ENCERRADO'] as const;
export type DesfechoAvaliacaoEstoma = (typeof DESFECHOS_AVALIACAO_ESTOMA)[number];

export const PARTICIPANTES_EDUCACAO = ['PACIENTE', 'FAMILIAR', 'CUIDADOR', 'OUTRO'] as const;
export type ParticipanteEducacao = (typeof PARTICIPANTES_EDUCACAO)[number];

// ---------------- tipos ----------------

export interface MedidaEstoma {
  /** Diâmetro (estoma redondo) OU comprimento×largura — nunca os dois. */
  diametroMm?: number;
  comprimentoMm?: number;
  larguraMm?: number;
  /** AAAA-MM-DD. Obrigatória quando há medida. */
  dataMedida?: string;
}

export interface DispositivoEstoma {
  sistema?: SistemaDispositivo;
  placa?: PlacaDispositivo;
  bolsa?: BolsaDispositivo;
  /** Recorte em mm OU `preCortado` — nunca os dois. */
  recorteMm?: number;
  preCortado?: boolean;
  acessorios?: AcessorioDispositivo[];
  trocaACadaDias?: number;
  /** Código do catálogo existente (mesma referência das entregas e dos materiais da ferida). */
  produtoCodigo?: number;
  descricao?: string;
}

export interface AvaliacaoEstoma {
  estomaId: string;
  estoma?: {
    cor?: CorEstoma;
    umidade?: UmidadeEstoma;
    forma?: FormaEstoma;
    protrusao?: ProtrusaoEstoma;
    /** Altura em cm (decimal), só faz sentido com protrusão PROTUSO, mas não é imposto. */
    alturaCm?: number;
    medida?: MedidaEstoma;
    juncaoMucocutanea?: JuncaoMucocutanea;
  };
  pelePeriestomal?: { achados?: AchadoPelePeriestomal[]; regioes?: Array<{ posicaoHora?: number }> };
  efluente?: { tipo?: TipoEfluente[]; consistencia?: ConsistenciaEfluente; volumeMl24h?: number; aspectoUrina?: string };
  complicacoes?: { itens?: ComplicacaoEstoma[]; outraTexto?: string };
  dispositivos?: DispositivoEstoma[];
  /** Obrigatório. */
  desfecho?: { situacao?: DesfechoAvaliacaoEstoma; motivo?: string };
}

export interface SessaoEducacao {
  temas?: string;
  participantes?: ParticipanteEducacao[];
  materialEntregue?: string;
  descricaoAutocuidado?: string;
}

export interface ModuloOstomia {
  avaliacoes?: AvaliacaoEstoma[];
  sessoesEducacao?: SessaoEducacao[];
}

// ---------------- avisos fixos (textos especificados) ----------------

/** O rótulo "protocolo do serviço" das listas marcadas é `ROTULO_PROTOCOLO_SERVICO` (lesao.ts). */
export const AVISOS_OSTOMIA = {
  autocuidado: 'Não existe instrumento validado de capacidade de autocuidado.',
} as const;

// ---------------- validação ----------------

const MAX_AVALIACOES = 20;
const MAX_SESSOES = 50;
const MAX_DISPOSITIVOS = 10;
const MAX_REGIOES = 12;
/** Tetos só contra payload abusivo (não são referência clínica). */
const MM_MAX = 1000;
const CM_MAX = 100;
const ML_MAX = 100000;
const DIAS_MAX = 365;
const CODIGO_PRODUTO_MAX = 2_000_000_000;

function hojeIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function idMongo(v: unknown, campo: string, e: Erros): string | undefined {
  if (typeof v !== 'string' || !/^[0-9a-f]{24}$/i.test(v)) {
    e.add(campo, 'id invalido');
    return undefined;
  }
  return v;
}

function lista(v: unknown, campo: string, max: number, e: Erros): unknown[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) {
    e.add(campo, 'deve ser uma lista');
    return undefined;
  }
  if (v.length > max) e.add(campo, 'itens demais');
  return v;
}

function positivo(v: unknown, campo: string, max: number, e: Erros): number | undefined {
  const n = numeroNaoNegativo(v, campo, e);
  if (n === undefined) return undefined;
  if (n <= 0) e.add(campo, 'deve ser maior que zero');
  if (n > max) e.add(campo, 'valor fora do limite');
  return n;
}

function inteiroPositivo(v: unknown, campo: string, max: number, e: Erros): number | undefined {
  const n = positivo(v, campo, max, e);
  if (n !== undefined && !Number.isInteger(n)) e.add(campo, 'deve ser inteiro');
  return n;
}

function validarEstoma(v: unknown, campo: string, hoje: string, e: Erros): void {
  const o = objeto(v, campo, ['cor', 'umidade', 'forma', 'protrusao', 'alturaCm', 'medida', 'juncaoMucocutanea'], e);
  if (!o) return;
  opcao(o.cor, `${campo}.cor`, CORES_ESTOMA, e);
  opcao(o.umidade, `${campo}.umidade`, UMIDADES_ESTOMA, e);
  opcao(o.forma, `${campo}.forma`, FORMAS_ESTOMA, e);
  opcao(o.protrusao, `${campo}.protrusao`, PROTRUSOES_ESTOMA, e);
  opcao(o.juncaoMucocutanea, `${campo}.juncaoMucocutanea`, JUNCOES_MUCOCUTANEAS, e);
  if (o.alturaCm !== undefined && o.alturaCm !== null) positivo(o.alturaCm, `${campo}.alturaCm`, CM_MAX, e);
  if (o.medida !== undefined) {
    const m = objeto(o.medida, `${campo}.medida`, ['diametroMm', 'comprimentoMm', 'larguraMm', 'dataMedida'], e);
    if (!m) return;
    const diametro = m.diametroMm !== undefined && m.diametroMm !== null ? positivo(m.diametroMm, `${campo}.medida.diametroMm`, MM_MAX, e) : undefined;
    const comprimento = m.comprimentoMm !== undefined && m.comprimentoMm !== null ? positivo(m.comprimentoMm, `${campo}.medida.comprimentoMm`, MM_MAX, e) : undefined;
    const largura = m.larguraMm !== undefined && m.larguraMm !== null ? positivo(m.larguraMm, `${campo}.medida.larguraMm`, MM_MAX, e) : undefined;
    const temRetangular = comprimento !== undefined || largura !== undefined;
    if (diametro !== undefined && temRetangular) e.add(`${campo}.medida`, 'informe diametro OU comprimento x largura, nao os dois');
    if (temRetangular && (comprimento === undefined || largura === undefined)) {
      e.add(`${campo}.medida`, 'comprimento e largura devem ser informados juntos');
    }
    const dataMedida = data(m.dataMedida, `${campo}.medida.dataMedida`, e);
    if (dataMedida !== undefined && dataMedida > hoje) e.add(`${campo}.medida.dataMedida`, 'nao pode estar no futuro');
    if ((diametro !== undefined || temRetangular) && dataMedida === undefined) e.add(`${campo}.medida.dataMedida`, 'obrigatorio quando ha medida');
    if (diametro === undefined && !temRetangular && dataMedida !== undefined) e.add(`${campo}.medida`, 'data sem medida');
  }
}

function validarPele(v: unknown, campo: string, e: Erros): void {
  const o = objeto(v, campo, ['achados', 'regioes'], e);
  if (!o) return;
  const achados = opcoes(o.achados, `${campo}.achados`, ACHADOS_PELE_PERIESTOMAL, e);
  const integra = achados?.includes('INTEGRA') ?? false;
  if (integra && achados!.length > 1) e.add(`${campo}.achados`, 'INTEGRA exclui os demais achados');
  const regioes = lista(o.regioes, `${campo}.regioes`, MAX_REGIOES, e);
  if (regioes && regioes.length > 0 && (integra || !achados || achados.length === 0)) {
    e.add(`${campo}.regioes`, 'so se aplica quando a pele nao esta integra');
  }
  const horas = new Set<number>();
  regioes?.forEach((r, i) => {
    const x = objeto(r, `${campo}.regioes[${i}]`, ['posicaoHora'], e);
    if (!x) return;
    const h = x.posicaoHora;
    if (typeof h !== 'number' || !Number.isInteger(h) || h < 1 || h > 12) {
      e.add(`${campo}.regioes[${i}].posicaoHora`, 'inteiro de 1 a 12');
    } else if (horas.has(h)) {
      e.add(`${campo}.regioes[${i}].posicaoHora`, 'posicao repetida');
    } else {
      horas.add(h);
    }
  });
}

function validarEfluente(v: unknown, campo: string, e: Erros): void {
  const o = objeto(v, campo, ['tipo', 'consistencia', 'volumeMl24h', 'aspectoUrina'], e);
  if (!o) return;
  opcoes(o.tipo, `${campo}.tipo`, TIPOS_EFLUENTE, e);
  opcao(o.consistencia, `${campo}.consistencia`, CONSISTENCIAS_EFLUENTE, e);
  // Volume é só registro: nenhum alerta por limiar.
  if (o.volumeMl24h !== undefined && o.volumeMl24h !== null) {
    const n = numeroNaoNegativo(o.volumeMl24h, `${campo}.volumeMl24h`, e);
    if (n !== undefined && !Number.isInteger(n)) e.add(`${campo}.volumeMl24h`, 'deve ser inteiro');
    if (n !== undefined && n > ML_MAX) e.add(`${campo}.volumeMl24h`, 'valor fora do limite');
  }
  texto(o.aspectoUrina, `${campo}.aspectoUrina`, e);
}

function validarComplicacoes(v: unknown, campo: string, e: Erros): void {
  const o = objeto(v, campo, ['itens', 'outraTexto'], e);
  if (!o) return;
  const itens = opcoes(o.itens, `${campo}.itens`, COMPLICACOES_ESTOMA, e);
  const outra = texto(o.outraTexto, `${campo}.outraTexto`, e);
  const temOutra = itens?.includes('OUTRA') ?? false;
  if (temOutra && (outra === undefined || outra.trim() === '')) e.add(`${campo}.outraTexto`, 'obrigatorio quando OUTRA');
  if (!temOutra && outra !== undefined) e.add(`${campo}.outraTexto`, 'so se aplica a complicacao OUTRA');
}

function validarDispositivo(v: unknown, campo: string, e: Erros): void {
  const o = objeto(
    v,
    campo,
    ['sistema', 'placa', 'bolsa', 'recorteMm', 'preCortado', 'acessorios', 'trocaACadaDias', 'produtoCodigo', 'descricao'],
    e,
  );
  if (!o) return;
  opcao(o.sistema, `${campo}.sistema`, SISTEMAS_DISPOSITIVO, e);
  opcao(o.placa, `${campo}.placa`, PLACAS_DISPOSITIVO, e);
  opcao(o.bolsa, `${campo}.bolsa`, BOLSAS_DISPOSITIVO, e);
  opcoes(o.acessorios, `${campo}.acessorios`, ACESSORIOS_DISPOSITIVO, e);
  const recorte = o.recorteMm !== undefined && o.recorteMm !== null ? positivo(o.recorteMm, `${campo}.recorteMm`, MM_MAX, e) : undefined;
  if (o.preCortado !== undefined && typeof o.preCortado !== 'boolean') e.add(`${campo}.preCortado`, 'deve ser verdadeiro ou falso');
  if (recorte !== undefined && o.preCortado === true) e.add(`${campo}.recorteMm`, 'informe recorte em mm OU pre-cortado, nao os dois');
  if (o.trocaACadaDias !== undefined && o.trocaACadaDias !== null) inteiroPositivo(o.trocaACadaDias, `${campo}.trocaACadaDias`, DIAS_MAX, e);
  let codigo: number | undefined;
  if (o.produtoCodigo !== undefined && o.produtoCodigo !== null) codigo = inteiroPositivo(o.produtoCodigo, `${campo}.produtoCodigo`, CODIGO_PRODUTO_MAX, e);
  const descricao = texto(o.descricao, `${campo}.descricao`, e);
  const temDescricao = descricao !== undefined && descricao.trim() !== '';
  if (codigo === undefined && !temDescricao) e.add(campo, 'informe o produto do catalogo e/ou a descricao');
}

function validarAvaliacao(v: unknown, campo: string, hoje: string, e: Erros): string | undefined {
  const a = objeto(v, campo, ['estomaId', 'estoma', 'pelePeriestomal', 'efluente', 'complicacoes', 'dispositivos', 'desfecho'], e);
  if (!a) return undefined;
  const estomaId = idMongo(a.estomaId, `${campo}.estomaId`, e);
  if (a.estoma !== undefined) validarEstoma(a.estoma, `${campo}.estoma`, hoje, e);
  if (a.pelePeriestomal !== undefined) validarPele(a.pelePeriestomal, `${campo}.pelePeriestomal`, e);
  if (a.efluente !== undefined) validarEfluente(a.efluente, `${campo}.efluente`, e);
  if (a.complicacoes !== undefined) validarComplicacoes(a.complicacoes, `${campo}.complicacoes`, e);
  lista(a.dispositivos, `${campo}.dispositivos`, MAX_DISPOSITIVOS, e)?.forEach((d, i) => validarDispositivo(d, `${campo}.dispositivos[${i}]`, e));

  if (a.desfecho === undefined || a.desfecho === null) {
    e.add(`${campo}.desfecho`, 'obrigatorio');
  } else {
    const d = objeto(a.desfecho, `${campo}.desfecho`, ['situacao', 'motivo'], e);
    if (!d) return estomaId;
    const situacao = opcao(d.situacao, `${campo}.desfecho.situacao`, DESFECHOS_AVALIACAO_ESTOMA, e, true);
    const motivo = texto(d.motivo, `${campo}.desfecho.motivo`, e);
    if (situacao === 'ENCERRADO' && (motivo === undefined || motivo.trim() === '')) e.add(`${campo}.desfecho.motivo`, 'obrigatorio quando ENCERRADO');
    if (situacao !== undefined && situacao !== 'ENCERRADO' && motivo !== undefined) e.add(`${campo}.desfecho.motivo`, 'so se aplica quando ENCERRADO');
  }
  return estomaId;
}

function validarSessao(v: unknown, campo: string, e: Erros): void {
  const o = objeto(v, campo, ['temas', 'participantes', 'materialEntregue', 'descricaoAutocuidado'], e);
  if (!o) return;
  texto(o.temas, `${campo}.temas`, e);
  opcoes(o.participantes, `${campo}.participantes`, PARTICIPANTES_EDUCACAO, e);
  texto(o.materialEntregue, `${campo}.materialEntregue`, e);
  texto(o.descricaoAutocuidado, `${campo}.descricaoAutocuidado`, e);
}

/** Validação ESTRUTURAL do módulo (não conhece o estoma). Erros só com nomes de campo. */
export function validarModuloOstomia(dados: unknown, hoje: string = hojeIso()): string[] {
  const e = new Erros();
  const m = objeto(dados, 'OSTOMIA', ['avaliacoes', 'sessoesEducacao'], e);
  if (!m) return e.lista;
  const avaliacoes = lista(m.avaliacoes, 'avaliacoes', MAX_AVALIACOES, e);
  const estomas = new Set<string>();
  avaliacoes?.forEach((av, i) => {
    const id = validarAvaliacao(av, `avaliacoes[${i}]`, hoje, e);
    if (id && estomas.has(id)) e.add(`avaliacoes[${i}].estomaId`, 'estoma repetido');
    if (id) estomas.add(id);
  });
  lista(m.sessoesEducacao, 'sessoesEducacao', MAX_SESSOES, e)?.forEach((s, i) => validarSessao(s, `sessoesEducacao[${i}]`, e));
  return e.lista;
}

/** Códigos de produto do catálogo citados nos dispositivos (a API confere que existem). */
export function codigosProdutoDoModuloOstomia(dados: ModuloOstomia | undefined): number[] {
  const codigos = new Set<number>();
  for (const av of dados?.avaliacoes ?? []) {
    for (const d of av.dispositivos ?? []) if (typeof d.produtoCodigo === 'number') codigos.add(d.produtoCodigo);
  }
  return [...codigos];
}

/** Medidas (com data) de uma avaliação, para a linha do tempo. */
export function medidaDaAvaliacaoEstoma(av: AvaliacaoEstoma): MedidaEstoma | undefined {
  const m = av.estoma?.medida;
  return ehObjeto(m) && m.dataMedida ? m : undefined;
}
