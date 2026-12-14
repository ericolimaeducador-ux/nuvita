/**
 * DIREITO 9 — Carta de Direitos da Pessoa Ostomizada (IOA): nenhum dado de paciente com classificação OT pode ser
 * compartilhado com quem fabrica, vende ou distribui produtos para estomia — inclusive empresas do mesmo grupo — sem
 * consentimento expresso. Consentimento por paciente, ausente por padrão, auditado, revogável (nunca apagado).
 *
 * TODO(legal): texto do termo de consentimento e base legal LGPD (art. 7º/11) — a definir com o jurídico.
 */
export const FINALIDADE_COMPARTILHAMENTO_COMERCIAL = 'COMPARTILHAMENTO_COMERCIAL_ESTOMIA' as const;

export const AVISOS_DIREITO9 = {
  semConsentimento:
    'Paciente com ostomia: os dados não podem ser compartilhados com fabricantes, vendedores ou distribuidores de produtos para estomia sem consentimento expresso.',
  /** TODO(legal): texto do termo a ser fornecido pelo jurídico; não há texto provisório. */
  termoPendente: 'Texto do termo de consentimento pendente (TODO(legal)).',
} as const;
