// R2e — consentimento do paciente por finalidade e versão do termo (decisão do Erico, 18/12/2026).
//
// - Finalidades separadas (LGPD, art. 8º, § 4º: autorização genérica é nula): imagem no prontuário, ensino e publicação
//   científica. O compartilhamento comercial (Direito 9, 5d) continua no módulo próprio, sem mudança.
// - Prova (LGPD, art. 8º, § 2º: o ônus é do controlador): o consentimento só vale com o TERMO ASSINADO anexado (foto ou
//   PDF, hash conferido no servidor) e com a VERSÃO do termo registrada.
// - Versão nova do termo: cada versão publicada diz se exige renovação (mudança de finalidade, sim; de redação, não).
// - Ensino e publicação: por enquanto só registrar; a trava entra junto com a funcionalidade que usar esses dados.
//
// TODO(legal): os TEXTOS dos termos não existem ainda — são do jurídico. A versão abaixo identifica o MODELO PROVISÓRIO;
// ao aprovar o texto, publique uma versão nova (com exigeRenovacao conforme a mudança) e registre o texto em docs/legal.

export enum FinalidadeConsentimento {
  IMAGEM_PRONTUARIO = 'IMAGEM_PRONTUARIO',
  ENSINO = 'ENSINO',
  PUBLICACAO_CIENTIFICA = 'PUBLICACAO_CIENTIFICA',
}

export const ROTULO_FINALIDADE_CONSENTIMENTO: Record<FinalidadeConsentimento, string> = {
  [FinalidadeConsentimento.IMAGEM_PRONTUARIO]: 'Imagem no prontuário',
  [FinalidadeConsentimento.ENSINO]: 'Ensino (sem identificação)',
  [FinalidadeConsentimento.PUBLICACAO_CIENTIFICA]: 'Publicação científica (sem identificação)',
};

export const DESCRICAO_FINALIDADE_CONSENTIMENTO: Record<FinalidadeConsentimento, string> = {
  [FinalidadeConsentimento.IMAGEM_PRONTUARIO]: 'Fotos de ferida e de demarcação registradas no prontuário para o cuidado. Sem ele, fotos novas ficam bloqueadas.',
  [FinalidadeConsentimento.ENSINO]: 'Uso de imagens e do caso, sem identificação, em aulas e capacitação.',
  [FinalidadeConsentimento.PUBLICACAO_CIENTIFICA]: 'Uso de imagens e do caso, sem identificação, em artigo, congresso ou livro.',
};

export interface VersaoTermoConsentimento {
  versao: string;
  /** Data de publicação (AAAA-MM-DD). */
  publicadaEm: string;
  /** Quem consentiu em versão ANTERIOR precisa renovar? (decidido a cada versão publicada) */
  exigeRenovacao: boolean;
  nota: string;
}

/** Histórico de versões por finalidade, da mais antiga para a vigente (a última). Nunca apague versões daqui. */
export const VERSOES_TERMO_CONSENTIMENTO: Record<FinalidadeConsentimento, readonly VersaoTermoConsentimento[]> = {
  [FinalidadeConsentimento.IMAGEM_PRONTUARIO]: [
    { versao: 'imagem-2026-12-v1', publicadaEm: '2026-12-18', exigeRenovacao: false, nota: 'Modelo provisório — texto do jurídico pendente (TODO legal).' },
  ],
  [FinalidadeConsentimento.ENSINO]: [
    { versao: 'ensino-2026-12-v1', publicadaEm: '2026-12-18', exigeRenovacao: false, nota: 'Modelo provisório — texto do jurídico pendente (TODO legal).' },
  ],
  [FinalidadeConsentimento.PUBLICACAO_CIENTIFICA]: [
    { versao: 'publicacao-2026-12-v1', publicadaEm: '2026-12-18', exigeRenovacao: false, nota: 'Modelo provisório — texto do jurídico pendente (TODO legal).' },
  ],
};

export function versaoVigenteTermo(f: FinalidadeConsentimento): VersaoTermoConsentimento {
  const lista = VERSOES_TERMO_CONSENTIMENTO[f];
  return lista[lista.length - 1];
}

export enum SituacaoConsentimento {
  VIGENTE = 'VIGENTE',
  /** O paciente revogou. */
  REVOGADO = 'REVOGADO',
  /** Substituído por um consentimento novo (renovação). */
  SUBSTITUIDO = 'SUBSTITUIDO',
  /** Publicou-se versão do termo que exige renovação (ou a versão registrada é desconhecida). */
  RENOVACAO_NECESSARIA = 'RENOVACAO_NECESSARIA',
}

export const ROTULO_SITUACAO_CONSENTIMENTO: Record<SituacaoConsentimento, string> = {
  [SituacaoConsentimento.VIGENTE]: 'Vigente',
  [SituacaoConsentimento.REVOGADO]: 'Revogado',
  [SituacaoConsentimento.SUBSTITUIDO]: 'Substituído',
  [SituacaoConsentimento.RENOVACAO_NECESSARIA]: 'Renovação necessária',
};

export interface ConsentimentoParaSituacao {
  finalidade: FinalidadeConsentimento;
  versaoTermo: string;
  revogadoEm?: Date | string | null;
  substituidoEm?: Date | string | null;
}

export function situacaoConsentimento(c: ConsentimentoParaSituacao): SituacaoConsentimento {
  if (c.revogadoEm) return SituacaoConsentimento.REVOGADO;
  if (c.substituidoEm) return SituacaoConsentimento.SUBSTITUIDO;
  const versoes = VERSOES_TERMO_CONSENTIMENTO[c.finalidade] ?? [];
  const i = versoes.findIndex((v) => v.versao === c.versaoTermo);
  if (i < 0) return SituacaoConsentimento.RENOVACAO_NECESSARIA;
  if (versoes.slice(i + 1).some((v) => v.exigeRenovacao)) return SituacaoConsentimento.RENOVACAO_NECESSARIA;
  return SituacaoConsentimento.VIGENTE;
}

export const MIME_TERMO_CONSENTIMENTO = ['application/pdf', 'image/jpeg', 'image/png'] as const;
