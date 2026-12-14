# Stage 5d — Ostomies: stoma registry, pre-operative marking, OSTOMIA assessment module and Right 9

Content strictly limited to the owner's specification. **Zero AI**: no image processing, nothing classified or suggested from a photo.
No score, no traffic light, no alert from a clinical threshold (prolapse, high output, diameter), no product or conduct suggestion,
no itemised instrument (OST/DET, SACS, Stoma-QOL, OAI-23 are stage 5e). Lists marked [PROTOCOLO DO SERVIÇO] carry that label in code and
on screen ("protocolo do serviço"). New labels are `TODO(conteudo)`; legal texts are `TODO(legal)`. Nothing is ever physically deleted.

## Stoma registry (`estomas`, consultas module)
- Fields: clinicaId, pacienteId, `numero` (sequential per patient; unique index {pacienteId, numero}, retry on E11000), tipo
  (COLOSTOMIA | ILEOSTOMIA | UROSTOMIA | OUTRA + text), permanencia (TEMPORARIA | DEFINITIVA | NAO_INFORMADA), construcao (TERMINAL | EM_ALCA |
  OUTRA + text; there is deliberately no "dupla boca"), dataCirurgia (optional, not in the future), localizacao, status ATIVO | REVERTIDO |
  ENCERRADO (ENCERRADO requires a reason). Shared validation: `packages/shared/src/consulta/estoma.ts`.
- Create: ENFERMEIRO only, patient classified OT. Read: nurses of the clinic; a read by someone other than the creator is audited
  (`ESTOMA_VIEWED`). SECRETARIA / ADMIN / SUPER_ADMIN get 403 for clinical content; another clinic gets 404.
- Correction of identification: `PATCH /estomas/:id` with reason (min 10) and the `versao` the nurse saw (optimistic lock → 409); every
  correction is pushed to `correcoes[]` with author, date, reason and the PREVIOUS values. The link to the marking is not correctable.
- Status only changes through the signature of a consultation (outcome of the assessment). No status route, no delete.
- "N dias desde a cirurgia" is shown as plain information; it is never labelled early/late.

## Pre-operative marking (`demarcacoes_estoma`, own clinical record)
- Content: data, cirurgiaPrevista, tipoPrevisto (+ text if OUTRA), posicoesExaminadas (EM_PE | DEITADO | SENTADO | INCLINADO; fewer than four
  shows "O exame nas quatro posições é recomendado." and does not block), locais[] {descricao, posicao, primeiraEscolha (at most one true),
  observacoes, fotos[]}. Shared validation: `packages/shared/src/consulta/demarcacao.ts`.
- Lifecycle: RASCUNHO (author edits, optimistic `versao`) → ASSINADA (COREN required, HMAC integrity seal — same R1 mechanism as the
  consultation, NOT a digital/ICP-Brasil signature) → locked; correction only by numbered addendum (reason ≥ 10 chars). Post-signature audit
  failure becomes a persisted `AUDITORIA` pendência (200, rewritten on the next read).
- Photos: JPG/PNG only, only with a valid image consent (same rule as 5c; refusal audited as `DEMARCACAO_FOTO_RECUSADA_SEM_CONSENTIMENTO`),
  presign → PUT → confirm, storage key carries no personal data.
- Link from the stoma: `demarcacaoId` (must be ASSINADA and of the same patient), `localFinal`, `divergeDaDemarcacao` (SIM | NAO | NAO_SE_SABE,
  SIM requires a description). The patient screen shows "demarcado × local final" side by side.
- Fixed notice on screen: "Competência do enfermeiro para demarcação no Brasil não verificada — confirme a base legal."
  `TODO(legal)`: confirm the legal basis of the nurse's competence before any real use.

## OSTOMIA module (`avaliacao.modulos`, classification OT)
`{ avaliacoes: AvaliacaoEstoma[], sessoesEducacao?: SessaoEducacao[] }` — `packages/shared/src/consulta/modulo-ostomia.ts`. Covered by the HMAC
seal and locked after signing.
- One assessment per ACTIVE stoma of the patient (no duplicates): stoma (cor, umidade, forma, protrusão, altura, medida, junção mucocutânea),
  periostomal skin (INTEGRA excludes the others; clock regions only when the skin is not intact), effluent (no Bristol scale), complications
  (no early/late split), devices (`produtoCodigo` from the existing catalog and/or description; cut size in mm XOR pre-cut), outcome
  (EM_ACOMPANHAMENTO | REVERTIDO | ENCERRADO + reason). A measurement is diameter XOR length × width and always carries its date.
- Education sessions are free text with the fixed hint "Não existe instrumento validado de capacidade de autocuidado." (no scale).
- API rules that depend on the stoma run in `EstomasService.validarModuloDaConsulta` (exists, same patient, ACTIVE; catalog products exist).
  Errors carry field names only.
- Outcome is applied AFTER the signature without a transaction (same pattern as 5c): a failed write leaves the consultation signed with
  `desfechoEstomasStatus = PENDENTE_APLICACAO` (and the `DESFECHO_ESTOMAS` pendência); `POST /consultas/:id/estomas/aplicar-desfecho`
  re-applies it idempotently and never overwrites a stoma closed by another consultation (returned as `conflitos`, audited as
  `ESTOMA_DESFECHO_CONFLITO`). Signing is refused (409) if a stoma was already closed by another consultation.
- Snapshot of each stoma's identification is saved at signing (`identificacoesEstomas`, covered by the seal; the seal of consultations
  without the module is unchanged).

## Right 9 — Charter of Rights of the Ostomized Person (IOA)
Rule: no data of an OT patient may be shared with whoever manufactures, sells or distributes ostomy products (including companies of
the same group) without express consent.
- Consent per patient (`consentimentos_comercial`): finalidade `COMPARTILHAMENTO_COMERCIAL_ESTOMIA`, obtidoEm, registradoPor, destinatario,
  revogadoEm/revogadoPor. **Absent by default**; revoking keeps the record; one valid consent per patient (unique partial index). ENFERMEIRO only.
- Single guard: `ConsentimentoComercialService.assertPodeCompartilharComercial(clinicaId, pacienteId, { destinatario?, contexto?, caminho? })`.
  Fail-closed (unknown patient, other clinic, read error → refused); a patient without the OT classification is not reached by the rule; when a
  recipient is given it must be the authorised one. Refusals are audited (`COMPARTILHAMENTO_COMERCIAL_RECUSADO`, ids and reason only). The
  `clinicaId` parameter was added to the specified signature so the lookup stays tenant-scoped.
- **Internal analytics (owner decision, Erico, 2026-12-14):** the clinic's internal analytics shows OT patients identified like any other
  patient, to the roles that already access analytics (`cobrancas-psicologia`, `perda-seguimento` unchanged). Right 9 applies ONLY to external
  output (manufacturer/distributor/supplier), gated by `assertPodeCompartilharComercial`, not by masking in internal screens.
  An earlier iteration of this PR masked OT patients there (`pacienteOculto`); that was removed. `analytics-paciente-ot.spec.ts` locks the decision
  and `direito9-saidas.spec.ts` asserts the analytics module makes no outbound call.
- `TODO(legal)`: text of the consent term and the LGPD legal basis (art. 7/11) — no provisional text was invented.

### Mapping of every current outbound path of patient data (done BEFORE coding)
Result: **no current path sends identifiable patient data to a manufacturer, distributor or supplier.** None needs the guard today; the guard
exists for any future path. `direito9-saidas.spec.ts` freezes this map: a new file with an outbound network call fails the test until classified.

| # | Path | Where | Destination | Reaches the ostomy sector? |
|---|------|-------|-------------|----------------------------|
| 1 | E-mail notifications | `notificacoes/infrastructure/senders/email.sender.ts:108` | patient/guardian e-mail via e-mail provider (technical processor) | No |
| 2 | SMS notifications | `notificacoes/infrastructure/senders/sms.sender.ts:25` | patient/guardian via Twilio | No |
| 3 | WhatsApp notifications | `notificacoes/infrastructure/senders/whatsapp.sender.ts:51` | patient/guardian via Evolution/Z-API | No |
| 4 | Legacy clinical AI | `ia-clinica/infrastructure/anthropic.client.ts:28` | AI provider; the route answers 403 "Recurso desativado." since R1 | No (and disabled) |
| 5 | Document/attachment storage | `documentos/infrastructure/storage/s3-document-storage.service.ts:33` | the clinic's own private R2 bucket, short-lived signed URLs | No |
| 6 | LGPD export | `pacientes/application/pacientes.service.ts:583` | JSON returned to the authenticated requester (not a third party) | No |
| 7 | Browser-side | `PacienteDetailPage.tsx:410`, `DocumentosPage.tsx:45` (open signed URL), `TelemedicinaPage.tsx:144` (room link), `contatoSuporte.ts:5` (support WhatsApp link, no patient data) | the user's own browser | No |

Internal analytics is not an outbound path (no network call; verified by the map test). The product catalog and deliveries (`produtos`, `entregas`) are internal records; they make no network call. Brand names in the catalog are
a manufacturer-authorised exception (see PROGRESS.md) and carry no patient data out.

## Audit events (ids, types and counts only — never clinical text)
`ESTOMA_CREATED/CORRIGIDO/VIEWED/LISTED/HISTORICO_VIEWED/STATUS_ALTERADO/STATUS_NAO_APLICADO/DESFECHO_CONFLITO`,
`CONSULTA_DESFECHO_ESTOMAS_PENDENTE/REAPLICADO`, `DEMARCACAO_CREATED/UPDATED/SIGNED/VIEWED/LISTED/ADENDO_CREATED/INTEGRIDADE_FALHA/
ANEXO_UPLOAD_URL_CREATED/ANEXO_CONFIRMED/ANEXO_VIEW_URL_CREATED/FOTO_RECUSADA_SEM_CONSENTIMENTO`, `CONSENTIMENTO_COMERCIAL_REGISTRADO/REVOGADO`,
`COMPARTILHAMENTO_COMERCIAL_RECUSADO`.

## Authorization matrix
New routes are all `E` (ENFERMEIRO only; SUPER_ADMIN passes the role guard but services refuse clinical content): `/estomas` ×5,
`/demarcacoes` ×10, `/consentimentos-comercial` ×3, `POST /consultas/:id/estomas/aplicar-desfecho`. The matrix spec lists the three new
controllers; nothing was relaxed. The Vite dev proxy allow-list got `estomas|demarcacoes|consentimentos-comercial`; the e2e route matrix got
`/pacientes/:id/demarcacoes/:demarcacaoId` (ENFERMEIRO).

## Web
- Patient page (OT, nurse only): "Estomas" (active first, signed-evaluation timeline, measurements always with their date, devices in use,
  demarcado × local final, versioned correction, Right 9 consent block) and "Demarcações" (read-only list; create/sign/addendum on
  `/pacientes/:id/demarcacoes/:demarcacaoId`).
- Consultation: Ostomia module (choose an active stoma or "Cadastrar estoma", conditional fields, fixed notices, "protocolo do serviço"
  labels); banner "Aplicar desfecho nos estomas" when the outcome is pending.

## Indexes to create by hand (autoIndex is development-only)
- estomas: `{ pacienteId: 1, numero: 1 }` unique; `{ clinicaId: 1, pacienteId: 1, status: 1 }`; `{ clinicaId: 1 }`.
- demarcacoes_estoma: `{ clinicaId: 1, pacienteId: 1, criadoEm: -1 }`; `{ clinicaId: 1 }`.
- demarcacoes_estoma_adendos: `{ demarcacaoId: 1, numero: 1 }` unique; `{ clinicaId: 1 }`.
- demarcacoes_estoma_anexos: `{ clinicaId: 1, demarcacaoId: 1, criadoEm: 1 }`; `{ clinicaId: 1 }`.
- consentimentos_comercial: `{ clinicaId: 1, pacienteId: 1 }` unique, `partialFilterExpression { revogadoEm: { $type: 'null' } }`, name
  `consentimento_comercial_vigente_unico`; `{ clinicaId: 1, pacienteId: 1, criadoEm: -1 }`; `{ clinicaId: 1 }`.
