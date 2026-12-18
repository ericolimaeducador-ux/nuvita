# Nuvita Estomaterapia — Integration Progress & Handoff

Last updated: 2026-11-30 (wrap-up and restart point — documentation only; nothing changed in the repository between 2026-11-06 and 2026-11-30)

## What this project is
Turning the production `nuvita` repo (real patients, GitHub ericolimaeducador-ux/nuvita) into the new Nuvita Estomaterapia, using the nuvita-psi codebase as the FULL base (security, access rules, tenancy, audit, redirects, automatic messages, screen structure). Only clinical/typing screens and clinical content change from Psychology to Stomatherapy. nuvita-psi is the premium reference. Master plan (source of truth) lives in the Claude.ai project doc "Plano mestre"; THIS file is the engineering handoff — read it FIRST.

## Current state (2026-12-15)
- Stages 1–4, 5a, 5b, 5c, 5d and R1 are DONE and merged into `estomaterapia/integracao` (PRs #18–#25, #27–#36; integracao HEAD 6a46b65 =
  merge of #35). #33 = handoff docs, #34 = mongoose 8.24.7, #36 = mongodb+srv guard + dated audit exception.
- Stage R2 in progress, one PR per slice. R2a (attachment integrity) merged (#37). R2b (post-signature pending center) merged (#39,
  integracao bbd2820). R2c (protected draft) merged (#40, integracao c5801c4). R2d (completeness policy) merged (#41, integracao 9b5e59e). R2e (consent by purpose) on branch `estomaterapia/r2e-consentimentos`, PR open.
- `main` contains the new base through the accidental merge #26, with NO deploy. Production = 7520a9b = branch `producao/2026-10-21`.
  NEVER deploy from `main` before Phase 4.
- Infrastructure target changed on 2026-11-25: Hostinger VPS + Coolify (see INFRASTRUCTURE DECISION). Execution has no date yet; until then
  production stays exactly as it is.

## INCIDENT — main (read this)
- `main` has contained the new base since 2026-11-05 (PR #26, accidental merge, no deploy). Production = 7520a9b = branch `producao/2026-10-21`.
  Never deploy from `main` before Phase 4.
- Only CI ran on main after the merge (deploy workflows are `if: ${{ false }}` / workflow_dispatch). Do NOT revert and do NOT touch main. Any production hotfix branches off `producao/2026-10-21`.

## HARD RULES (do not break)
- NEVER push to or merge into `main`. Production (nuvita-api, real patients) deploys from main.
- All work goes through PRs into `estomaterapia/integracao`. Merge with "Create a merge commit" — NEVER squash or rebase (would flatten the junction commit and lose history).
- Deploy workflows (deploy-api.yml, deploy-web.yml, deploy-pages.yml) are DISABLED on purpose (`if: ${{ false }}` + only workflow_dispatch). Do NOT re-enable. They point at the PSI service/WIF; re-enabling with this tree on main would overwrite the live PSI service. In Phase 4 they are REPLACED by Coolify webhooks (see INFRASTRUCTURE DECISION), not reactivated.
- Read the OLD nuvita code from the first parent of the junction commit: `git show b908c02^1:<path>`.
- Compliance: regulatory entities are never hard-deleted — soft-delete/version + audit trail. audit_logs validates its event enum on write: new events must be added to the enum.
- Anti-invention: never invent regulatory facts, product data, lengths, codes, or legal basis. If unknown, leave blank and flag for Erico.

## Branch / PR state
All PRs below are MERGED into `estomaterapia/integracao` (except #26, which went to `main`).

| PR | Stage | Content |
|----|-------|---------|
| #18 | 1 — base import | Junction commit b908c02 (two parents), tree identical to nuvita-psi@125d189. Deploys disabled, CI enabled for estomaterapia/**. |
| #19 | 2 — roles | PSICOLOGO -> ENFERMEIRO (no PSICOLOGO as a role anywhere), crp -> coren, no MEDICO. Roles: SUPER_ADMIN, ADMIN, ENFERMEIRO, SECRETARIA, PACIENTE. Authorization matrix green, no row relaxed. |
| #20 | 2 — clinical flow foundation | Patient field `classificacoes` (array IU/FA/OT, multiple, at least one). Flow eligibility = classificacoes is exactly {IU}. EtapaFluxoClinico (9 stages) kept as the IU pipeline. avancarEtapaFluxo = single mutation point (forward-only, swallows errors, ignores non-eligible). Manual advance: ADMIN/SECRETARIA/ENFERMEIRO/SUPER_ADMIN. Audit PIPELINE_STAGE_CHANGED + PACIENTE_CLASSIFICACAO_ALTERADA. FluxoClinicoPage lists IU-only patients. Automatic triggers and per-patient FluxoPacientePage NOT ported yet. |
| #21 | 3 — produtos + entregas | Operational catalog (empty, no boot seed) + deliveries. confirmarEntrega -> avancarEtapaFluxo CONCLUIDO (ignores non-IU). Audit PRODUTO_* and ENTREGA_*. |
| #22 | 3 — catalog | Product `tipo` freed from fixed enum to validated string. Two Cure Dextra catheters in scripts/seed-sondas-cure-dextra.mjs (NOT executed): codigo ICC 510795/510796, tipo cateter_cure_dextra, sexo universal, embalagem standard, projeto SIGMA, french 12/14, comprimentoCm absent, no regulatory data. |
| #23 | 4 — checklist + follow-up | checklist-documentos (all items RECEBIDO -> AGUARDANDO_CONSULTA_MEDICA; soft delete) and followup (ELEGIVEL -> eligibility notice + APTO_AGUARDANDO_CONTATO; NAO_ELEGIVEL -> NAO_ELEGIVEL). Eligibility notice only for patients inside the flow. |
| #24 | 4 — captação + avaliação IU | Public PIN form, fail-closed guard; collection `capitacao_paciente` kept; lead -> patient [IU] at AGUARDANDO_ATENDIMENTO; PATCH /captacao/:id. avaliacao-iu (create -> AVALIACAO_IU; collection `avaliacoes_iu`). |
| #25 | 4b — cobranças | Patient charge REGISTRY + notices (no payment processing; mercado-pago untouched). Per-clinic value, derived `vencida`, manual mark-paid, logical cancel, monthly summary, e-mail/WhatsApp notice (template TODO(conteudo)). |
| #26 | — (ACCIDENT) | `estomaterapia/integracao` -> `main`, merged by accident, no deploy. See INCIDENT. |
| #27 | 5a — nursing consultation core | docs/etapas/ETAPA-5A-CONSULTA.md. |
| #28 | 4b — Q4/Q6 | Commit 044deb6: clinic-level GET /cobrancas list + payment-method dialog on mark-paid (had been pushed after #25 was merged). |
| #29 | 4b — charge type `consulta_enfermagem` | Manual "consulta de avaliação" charge REMOVED (double-charge risk); setting renamed to `valorConsultaCentavos` (default `VALOR_CONSULTA_PADRAO_CENTAVOS` = 22000). |
| #30 | 5b — IU + anal incontinence | Assessment modules + consultation attachments (docs/etapas/ETAPA-5B-IU-ANAL.md). |
| #31 | 5c — feridas | Lesion registry (`lesoes`), FERIDA module (FA), ABI, image consent (`consentimentos_imagem`), photo measurement (geometry only, zero AI), read-only lesion history, outcome re-apply route (docs/etapas/ETAPA-5C-FERIDAS.md). |
| 5d | 5d — ostomias + Right 9 | PR open, awaiting review. Stoma registry (`estomas`), pre-operative marking (`demarcacoes_estoma`), OSTOMIA module (OT), per-patient commercial-sharing consent + single guard `assertPodeCompartilharComercial`, internal analytics keeps OT patients identified (Erico's decision; Right 9 = external output only) (docs/etapas/ETAPA-5D-OSTOMIAS.md). |
| #32 | R1 — reliability | External-review fixes + owner decisions A/B/C — see "Stage R1" below. |
| #33–#36 | docs / security / 5d | #33 handoff docs; #34 mongoose 8.24.0 -> 8.24.7; #35 = 5d merged; #36 mongodb+srv guard (GHSA-qmhq-mh7j-xr7c, exception valid to 2027-03-31). |
| #37 | R2a — attachment integrity | Server-side hash on a definitive copy + manifest in the seal. See "Stage R2" below. |
| #39 | R2b — post-signature pending center | `/pendencias` + idempotent audit re-record routes. See "Stage R2" below. |
| #40 | R2c — protected draft | Autosave, indicator, leave guard, 409 keeps text. See "Stage R2" below. |
| #41 | R2d — completeness policy | Missing key items must be marked at signing; sealed. See "Stage R2" below. |
| R2e | R2 — consent by purpose | PR open. See "Stage R2" below. |

- CLASSIFICATION MEANING (corrected in 5b, confirmed by Erico): IU = incontinência urinária E anal; FA = feridas; OT = ostomias.
  Stage 2 had recorded FA = "incontinência fecal" and OT = "outras áreas" (a deduction). Enum values/data unchanged.

## INFRASTRUCTURE DECISION (2026-11-25 — supersedes the 2026-10-09 plan to consolidate on GCP)
SUPERSEDED, not a cutover target anymore: Cloud Run, Secret Manager, Atlas (Flex or M10 — that choice no longer exists), Firebase Hosting as the
API entry point, GitHub Actions deploy workflows. Any later mention of them in this file is historical or refers to the CURRENT production only.
- **Target:** one Hostinger VPS in São Paulo, managed by Coolify: NestJS API + BullMQ worker, MongoDB and Redis in containers. MongoDB only on
  the internal network, NO public port. Files stay on Cloudflare R2. Front end: Firebase or the VPS — TO DECIDE.
- **Backup 3-2-1:** daily MongoDB dump by Coolify sent to R2, ENCRYPTED (confirm whether Coolify encrypts; if not, add encryption) + Hostinger's
  automatic daily VPS backup as the second layer + a restore tested and recorded BEFORE the cutover.
- **Hardening:** firewall only 80/443/SSH, SSH by key only, root login disabled, automatic updates, 2FA on Coolify.
- **Deploy:** GitHub Actions/Cloud Run replaced by Coolify webhooks.
- **Legal pending:** Hostinger data processing agreement and Privacy Policy (lawyer).
- **Execution:** no date yet. Until then production stays as it is.

## NEXT ACTIONS (in order)
a) 5d merged (#35). Stage 5e (itemised instruments: OST/DET, SACS, Stoma-QOL, OAI-23) waits for the compendium package (item c).
b) **Stage R2 — reliability** (one PR per slice):
   - ~~real attachment integrity~~ → R2a (#37);
   - ~~post-signature pending center~~ → R2b (#39);
   - ~~protected draft~~ → R2c (#40);
   - ~~consultation completeness policy~~ → R2d (decided by Erico 2026-12-18);
   - return plan once written in the new system;
   - ~~consent by purpose and version~~ → R2e (decided by Erico 2026-12-18);
c) **Stage 5e (scale engine + external score) and 5f (AI)** depend on the structured compendium package from Erico's other project: Markdown per
   chapter, JSON manifest with a verification block and sha256, index of the 17 instruments WITHOUT item text, `regras-ia.json`. Do not start
   without it. (5f: origem IA_ACEITA / IA_EDITADA already modelled, not writable yet.)
d) **Stage 6 (nursing report)** and the **content stage**: TODO(conteudo)/TODO(legal) (incl. the 5c image-consent term text), removal of the
   legacy psi screens behind `apps/web/src/lib/recursos-legado.ts`, new Estomaterapia permission-module list with a server-side guard.

Dropped from the previous list: automatic evaluation-appointment charge (`criarConsultaAvaliacao` no longer exists since #29); server-side
delivery total recompute (done in R1); "laudo-medico — Gemini vs Anthropic" (replaced by stage 6, nursing report).

## Pending decisions before cutover (BLOCKING)
1. Signature to operate paperless — Res. Cofen 754/2024, art. 2º: ICP-Brasil, a printing policy, or a legal opinion.
2. Anvisa SaMD assessment (RDC 657/2022) for photo measurement and AI suggestions.
3. Incident procedure within 3 business days (Res. CD/ANPD 15/2024).
4. Minimum retention of 20 years (Lei 13.787/2018, art. 6º).
5. Hostinger data processing agreement.

## Phase 4 checklist (target: VPS + Coolify)
- **Keys:** PATIENT_DATA_ENCRYPTION_KEY, PATIENT_DATA_HASH_KEY and PRONTUARIO_SIGNATURE_SECRET are REUSED from the real service — never
  generated, never rotated (rotating breaks encrypted data / CPF search / signatures). Configured as variables/secrets in Coolify.
- **New PSI env vars** missing from the real service: IA_USO_ENCRYPTION_KEY, ANTHROPIC_*, REMINDER_SCHEDULER_* (also in Coolify).
- **Indexes:** create BY HAND on the VPS MongoDB every index listed in "INDEXES TO CREATE BY HAND" below, and check EVERY unique index against
  the schema. A change of index options never reaches the database by itself — it already happened in `pacientes` and captação.
- **Scripts:** `scripts/rotate-secrets-worker.mjs` contains TypeScript syntax and does not run. `scripts/init-gcp-secrets.mjs` is GCP-specific —
  OBSOLETE for the VPS target. The GCP infra docs (GCP-SECRETS-KMS-SETUP, QUICK-START-SECRETS, PRODUCTION-CHECKLIST) are superseded as a
  target; only their "reuse the three keys" rule still applies.
- Migrations written but NOT executed (migrar-etapa2-classificacao.mjs, seed-sondas-cure-dextra.mjs): run only in the Phase 3 rehearsal on a
  copy, never on production.
- Backup with a tested, recorded restore; hardening done; blocking decisions above closed.

## Known flaky tests
Time-window dependent; they pass in isolation: S3 document URL read, reminder scheduler, GlobalThrottlerGuard.

## Pending items / risks
- **SECURITY EXCEPTION (dated) — GHSA-qmhq-mh7j-xr7c (critical, `mongodb` driver SRV validation).** Only `mongodb+srv://` connections are affected;
  `mongodb://` with a host list is not. Official fix = driver 7.8.0 (major), which no mongoose 8.x carries (8.24.x pins `~6.20.0`), so it waits for the
  mongoose 9 migration. Mitigation in this repo: (1) the API refuses to boot when `MONGODB_URI` starts with `mongodb+srv://` and the driver the mongoose
  actually loads is < 7.8.0 (message never includes the URI; `config-validation.ts` + `config.service.ts`); (2) CI runs `scripts/audit-critico.mjs`, which
  fails on ANY critical except the ids in `security/audit-excecoes.json`. This exception: decided by Erico on 2026-12-14, **valid until 2027-03-31**;
  after that date the CI fails again (renew with a new decision or fix the dependency).
- **TASK (prerequisite for the cutover): migrate to mongoose 9 (driver 7.8.0+), tested against a REAL MongoDB.** Removes the exception and the SRV block.
- **Owner pending (outside this PR):** production (`producao/2026-10-21`) and nuvita-psi run on Atlas. If their `MONGODB_URI` is `mongodb+srv://`, the immediate
  mitigation is to switch to Atlas's standard connection string (`mongodb://` with the host list). The new boot check would block a `+srv` URI on this branch's code.
- Real DB: 5 active users (1 SUPER_ADMIN, 1 ENFERMEIRO, 3 ADMIN); 11 prontuarios, 0 signed; 20 patients with cpfHash. No role migration needed.
- CPF unique index in PSI does not filter by ativo:true (old one did) — would block re-registering a deactivated patient. Review in Phase 3.
- Catalog brand names/codes are kept (manufacturer-authorized exception). AI/recommendation layer must stay brand-neutral.
- Old ci.yml lint is non-blocking (|| true); PSI CI runs blocking ESLint + npm audit. Consider making lint blocking later.
- Consulta de enfermagem: "assina primeiro, cobra depois" (no Mongo transaction — no repository takes a session and local Mongo is standalone). A failed charge leaves the consultation ASSINADA with cobranca.status=PENDENTE_GERACAO; POST /consultas/:id/cobranca regenerates it idempotently (unique partial index on cobrancas_paciente.consultaId).
- INDEXES TO CREATE BY HAND IN THE VPS MONGODB AT CUTOVER (autoIndex is development-only):
  - cobrancas_paciente: { consultaId: 1 } unique, partialFilterExpression { consultaId: { $type: 'string' } } (5a); plus { clinicaId: 1, pacienteId: 1, vencimento: -1 }, { clinicaId: 1, vencimento: 1 }, { clinicaId: 1, pagaEm: 1 } (4b).
  - financeiro_config: { clinicaId: 1 } unique (4b).
  - consultas_enfermagem: { clinicaId: 1, pacienteId: 1, criadoEm: -1 }, { clinicaId: 1, 'cobranca.status': 1 } (5a).
  - consultas_enfermagem_adendos: { consultaId: 1, numero: 1 } unique (5a).
  - consultas_enfermagem_anexos: { clinicaId: 1, consultaId: 1, criadoEm: 1 } (5b).
  - lesoes: { pacienteId: 1, numero: 1 } unique; { clinicaId: 1, pacienteId: 1, status: 1 }; { clinicaId: 1 } (5c).
  - consentimentos_imagem: { clinicaId: 1, pacienteId: 1 } unique, partialFilterExpression { revogadoEm: { $type: 'null' } }, name
    consentimento_vigente_unico; { clinicaId: 1, pacienteId: 1, criadoEm: -1 }; { clinicaId: 1 } (5c).
  - estomas: { pacienteId: 1, numero: 1 } unique; { clinicaId: 1, pacienteId: 1, status: 1 }; { clinicaId: 1 } (5d).
  - demarcacoes_estoma: { clinicaId: 1, pacienteId: 1, criadoEm: -1 }; { clinicaId: 1 } (5d).
  - demarcacoes_estoma_adendos: { demarcacaoId: 1, numero: 1 } unique; { clinicaId: 1 } (5d).
  - demarcacoes_estoma_anexos: { clinicaId: 1, demarcacaoId: 1, criadoEm: 1 }; { clinicaId: 1 } (5d).
  - consentimentos_comercial: { clinicaId: 1, pacienteId: 1 } unique, partialFilterExpression { revogadoEm: { $type: 'null' } }, name
    consentimento_comercial_vigente_unico; { clinicaId: 1, pacienteId: 1, criadoEm: -1 }; { clinicaId: 1 } (5d).
- Documents size limit: `MAX_DOCUMENT_SIZE_BYTES` is 10 MB but the documents module's error message says "50MB". Consultation attachments use the constant (10 MB). Fix the message (documents module) when convenient.
- Legacy prontuarios (registroPsicologico, relatorioJudicial, old records) stay READ-ONLY in the old `prontuarios` collection; the new consultation lives in `consultas_enfermagem`. Nothing was migrated or deleted.
- registroPsicologico exists in 1 old prontuario; fichaAvaliacaoIU/registroEnfermagem/relatorioJudicial exist in old data but not in the PSI schema (strict mode ignores, does not delete) — handle in Phase 3.
- Stage 5c: lesion status is applied AFTER the signature without a transaction (same pattern as the charge). A failed write leaves the
  consultation signed with desfechoLesoesStatus = PENDENTE_APLICACAO; POST /consultas/:id/lesoes/aplicar-desfecho re-applies it idempotently
  (never overwrites a lesion closed by another consultation — returned as a conflict).
- Stage 5d: stoma status is applied AFTER the signature without a transaction (same pattern as 5c); `desfechoEstomasStatus = PENDENTE_APLICACAO` +
  `POST /consultas/:id/estomas/aplicar-desfecho` re-applies idempotently and never overwrites a stoma closed by another consultation.
- Stage 5d, Right 9: no current outbound path shares identifiable patient data with a manufacturer/distributor/supplier (mapped with file:line in
  docs/etapas/ETAPA-5D-OSTOMIAS.md and frozen by `direito9-saidas.spec.ts`). `assertPodeCompartilharComercial(clinicaId, pacienteId, opts?)` must be
  called by ANY future path that could reach that sector. TODO(legal): consent term text and LGPD legal basis; TODO(legal): nurse competence for
  pre-operative marking in Brazil (fixed notice on screen).
- Stage 5d (owner decision 2026-12-14): internal analytics shows OT patients identified like any patient; Right 9 applies only to external output via `assertPodeCompartilharComercial`.
- Known: `npm audit --omit=dev --audit-level=critical` reports 1 critical (`mongodb` driver SRV validation, GHSA-qmhq-mh7j-xr7c, range >=3.3.3 <7.8.0)
  inherited from the base; stage 5d changed no dependency. Needs its own PR (driver bump).
- Stage 5c: the measurement tool draws on an SVG layer over the photo (not a <canvas>): same interactions, native image coordinates, testable.

## Stage R1 — reliability (confirmed findings of an external review)
1. **Consultation signature with version + integrity seal.** `consultas_enfermagem.versao` (default 1; documents without the field count as 1)
   is incremented on every draft save; `PATCH /consultas/:id` and `POST /consultas/:id/assinar` REQUIRE `versao` (web contract changed:
   `salvarRascunho(id, conteudo, versao)`, `assinar(id, cobranca, versao)`). Divergent version -> 409 "A consulta foi alterada em outra tela",
   nothing overwritten; the web keeps the local text and offers "Carregar versão atual". The HMAC is computed over the content of THAT version
   and the conditional write filters `{ status: RASCUNHO, versao }`. Signing stores `identificacoesLesoes` (copy of each evaluated lesion's
   identification + `versaoCadastro`), covered by the seal; the signed screen shows "identificação registrada neste atendimento" and, if
   different, "identificação atual". Reads (GET one / list) recompute the HMAC and expose `integridade: VALIDA | FALHA` (FALHA audited as
   CONSULTA_INTEGRIDADE_FALHA and highlighted). Wording: "selo de integridade" — never "assinatura digital"/ICP-Brasil. After the signature is
   persisted nothing becomes an error: audit / charge / lesion-outcome failures become persisted pendings (`auditoriaAssinaturaPendente`,
   cobranca PENDENTE_GERACAO, desfechoLesoesStatus PENDENTE_APLICACAO) and the response is 200 with `pendencias`. A pending signature audit is
   re-written on the next read of the consultation.
2. **Server-side access revocation.** The JWT is accepted only while its `papel` and `clinicaId` are the user's CURRENT values in the DB (the
   per-request `findById` already existed for `ativo`/`tokensValidosApartirDe`); any administrative change of role or clinic -> 401 on the next
   call (access and refresh). Chosen over a session counter: no write path needs to remember to bump anything. Module permissions are NOT in the
   token. Per-module permissions: see the owner decision (A) below.
3. **Web cache per session.** Login, logout, cross-tab logout and clinic switch cancel in-flight queries and clear the React Query cache; every
   query key is hashed with the session scope (user id + active clinic) through `queryKeyHashFn` (`apps/web/src/lib/cache-sessao.ts`), so all
   140 keys are covered and prefix invalidation keeps working.
4. **Legacy read-only / old AI off.** `TestesPsicologicosModule` unregistered from AppModule (code kept), its 2 matrix rows removed, the
   "Testes psicológicos" patient section and its client removed from the web. Prontuário writes and `ia-clinica`: see owner decision (B).
5. **Dangerous docs fixed.** PRODUCTION-CHECKLIST, GCP-SECRETS-KMS-SETUP, QUICK-START-SECRETS, INVENTARIO-SEGREDOS, PENDENCIAS (#12) and README
   now say: PATIENT_DATA_ENCRYPTION_KEY, PATIENT_DATA_HASH_KEY and PRONTUARIO_SIGNATURE_SECRET of the real Nuvita service are REUSED at cutover
   (copied via Secret Manager at the time; the target is now Coolify — see INFRASTRUCTURE DECISION), never generated again or rotated; psi-only content is marked [específico do psi]. A jest doc guard
   (`docs-segredos-migracao.spec.ts`) keeps the instruction from coming back. Scripts: see owner decision (C).
6. **Delivery total recomputed server-side**: sum of quantity × unit price; item or delivery total divergent -> 400, nothing stored; the stored
   total is the recomputed one (the web already computed it the same way).
7. **E2E in our flow**: `web-e2e.yml` also runs on PRs to `estomaterapia/integracao` and `estomaterapia/**` (harness with mocked API — no DB, no
   secret). Psych-only scenarios updated (collapsed-section dialog now uses "Novo documento") or removed ("Aplicar teste psicológico");
   CRP/psychology fixtures -> COREN/nursing. Found while running it: the harness (`e2e/vite.harness.config.ts`) had no `@shared` alias, so
   EVERY e2e has failed since stage 5b (nobody noticed — the workflow only ran on PRs to main); alias added. Full local run was stopped by the
   machine (low memory) after 13/173 passing cases — the CI run on the R1 PR is the reference.
8. **Captação**: E11000 message chosen by the violated index (`keyPattern`/`keyValue`/"index: name"); unknown index -> generic message, never
   "CPF". `CreateCaptacaoDto.cpf` now checks the check digits and rejects repeated sequences (patient registration already did). CPF
   placeholder: "Deixe em branco se não souber".
- **No new index** in R1 (the `versao` field needs none). The index list above is unchanged.

### R1 — owner decisions (applied in the same PR #32)
- **(A) Per-module permissions: permissões por módulo desativadas até a etapa de conteúdo redesenhar a lista de módulos da Estomaterapia e
  aplicar guard no servidor.** The role stays the server-side access control. The web hides the "Módulos liberados" block of the Super Admin
  user editor and no longer sends `modulosConcedidos`/`modulosRevogados` (the API only changes them when sent, so stored data is untouched).
  Flag: `apps/web/src/lib/recursos-legado.ts` (`edicaoModulosPorUsuario: false`). Code and data kept.
- **(B) Legacy prontuário and old AI blocked on the SERVER, routes and screens kept.** `POST /prontuarios`, `PATCH /prontuarios/:id`,
  `POST /prontuarios/:id/assinar`, `POST /prontuarios/:id/addendums` answer 403 "O prontuário antigo é somente leitura." BEFORE any
  validation or write, auditing PRONTUARIO_LEGADO_ESCRITA_BLOQUEADA (action + ids only). Reads unchanged; no data touched. Every `ia-clinica`
  route answers 403 "Recurso desativado." without touching the service or the AI provider. Matrix rows kept (routes exist);
  `legado-bloqueado.spec.ts` checks 403 for every role (RolesGuard or handler) and that the provider is never accessed. Web: write/AI controls
  hidden in Atendimento psicológico (Sugerir abordagem, Salvar rascunho / Salvar e assinar, "Prontuário" on the agenda list), Prescrição de
  cuidados (Gerar com IA), Prontuários (Assinar) and the prontuário dialog (Assinar) — flags `escritaProntuarioAntigo` / `iaClinicaAntiga`.
  Agenda, telemedicine and the psychology finance on the same screen keep working. The old screen tests switch the flags on locally so the
  dormant code stays tested; `RecursosLegadoOcultos.test.tsx` checks the defaults hide everything.
- **(C) Secrets scripts.** `scripts/gen-production-secrets.mjs` no longer generates the three keys (template leaves them empty with a "copy
  from the real service" note) and `scripts/rotate-secrets-worker.mjs` no longer lists them; both abort via
  `scripts/lib/segredos-reaproveitados.mjs` if the list or any argument (e.g. `--incluir=PATIENT_DATA_HASH_KEY`) includes them.
  `scripts-segredos-migracao.spec.ts` is the guard (it also runs the generator with a forbidden flag and checks it exits 1 writing nothing).
  Known, not changed: `rotate-secrets-worker.mjs` contains TypeScript syntax (`interface`) in an `.mjs`, so Node cannot run it as is;
  `scripts/init-gcp-secrets.mjs` still prompts for the three secrets (interactive; the docs say to paste the real values) — OBSOLETE for
  the VPS target (see Phase 4 checklist).
- **E2E**: the CI run of PR #32 passed (Web — E2E (Playwright)).

## Stage R2 — reliability, part 2

### R2a — attachment integrity (consultation attachments and marking photos)
Before: confirm only ran HeadObject (exists + declared size). The SHA-256 came from the browser and was never recomputed, and the presigned
PUT URL stayed valid after confirmation, so a confirmed file could be replaced by another of the same size.
Now (`apps/api/src/modules/consultas/application/integridade-anexo.ts`, used by `ConsultasService` and `DemarcacoesService`):
1. HeadObject (cheap, clear message if the upload never happened).
2. Server-side **CopyObject** to a definitive key `<clinica>/<consultas|demarcacoes>/<id>/final/<anexoId>-<uuid>.<ext>` — unique per
   attempt, never had an upload URL, so nobody can overwrite it.
3. The API **streams the bytes of the copy** (`DocumentStorage.inspecionarObjeto`) and computes SHA-256 + real size + leading bytes;
   reading stops above `MAX_DOCUMENT_SIZE_BYTES`.
4. Size, SHA-256 (case-insensitive; presign already lowercases) and the format signature (PDF `%PDF-`, PNG, JPEG `FF D8 FF`) must match.
   Mismatch -> 422 + audit `CONSULTA_ANEXO_RECUSADO` / `DEMARCACAO_ANEXO_RECUSADO` (`motivo`: NAO_ENCONTRADO | TAMANHO | HASH | FORMATO,
   no clinical data). Storage failure -> 503, not audited as a refusal.
5. Confirmation is a CONDITIONAL write (`confirmadoEm: null`) that also stores `url` = the copy and `hashVerificado: true`; a concurrent
   confirm returns the one that won. Reads (`createReadUrl`) always use the stored url = the verified copy.
6. **Seal:** at signing, the manifest of CONFIRMED attachments (`id`, `hash`, `mimeType`, `tamanho`, `lesaoId?`, sorted by id) is stored in
   `manifestoAnexos` on the consultation / marking and enters the HMAC payload only when non-empty, so every existing seal (no attachments)
   is byte-for-byte unchanged. Tampering with the manifest -> integridade FALHA (already audited).
Notes / not done:
- Rejected copies and the original upload-key objects stay in the bucket (never deleted by code). A future R2 lifecycle rule may expire
  non-`final/` objects under `*/consultas/*` and `*/demarcacoes/*` — decision for Phase 4, not automatic.
- The inherited `documentos` module and the clinic logo still use the old HeadObject-only confirm (not clinical-record attachments of the
  new consultation). Backlog.
- No new index. Mongo fields added: `manifestoAnexos` (consultas_enfermagem, demarcacoes_estoma), `hashVerificado` (both attachment
  collections). Attachments confirmed before R2a have no `hashVerificado` (none exist outside dev: the integration branch was never deployed).
- R2 bucket: CopyObject + GetObject need the same R2 token already used for thumbnails (read/write on the bucket). No CORS change (server-side).

### R2b — post-signature pending center
Signing never fails because of what comes after it, so a signed record can carry: charge `PENDENTE_GERACAO`, lesion/stoma outcome
`PENDENTE_APLICACAO`, or a pending signature audit (`auditoriaAssinaturaPendente`). Before R2b these only showed when someone opened the
right consultation. Now:
- `GET /consultas/pendencias` (`PendenciasService`): signed consultations + signed markings with something pending, OLDEST first, at most
  200 (`truncado: true` beyond that). Returns NO clinical content: record type, ids, patient name (via `resumoPorIds`), signing date,
  charge value, pending types and the `acoes` the CALLER can resolve. Audited as `PENDENCIAS_POS_ASSINATURA_LISTADAS` (clinic, total,
  truncado — no patient ids).
  - ENFERMEIRO: everything in the clinic. Actions: outcome reapply and audit (any nurse, as the existing routes); charge only if author.
  - ADMIN / SUPER_ADMIN: ONLY `COBRANCA` items (never learns that a clinical outcome or a marking exists), action = generate charge.
  - SECRETARIA / PACIENTE: 403.
- New idempotent routes `POST /consultas/:id/auditoria-assinatura` and `POST /demarcacoes/:id/auditoria-assinatura` (ENFERMEIRO): re-record
  the signature audit now (event stays in the SIGNER's name, with `regravado` and `lidoPor`). Before, it only happened on the next read.
- Web: `/pendencias` page + "Pendências" menu item (ENFERMEIRO, ADMIN, SUPER_ADMIN), one button per action, reloads after each action;
  nurse rows link to the record; ADMIN rows have no link. e2e route matrix and API authorization matrix updated.
- No new index: the query is clinic-scoped (`{clinicaId, status, $or…}`) and pending records are rare. If it ever gets slow, a
  `{clinicaId: 1, status: 1}` index covers it (create it manually in Atlas/VPS — autoIndex is dev only).

### R2c — protected draft (web only; consultation and pre-operative marking)
Before: the draft only reached the server on "Salvar rascunho"; after saving, the page refetched the record and OVERWROTE the form (text
typed during the save was lost); closing the tab or leaving the page lost everything silently; a 409 on the marking page reloaded the
record over the user's text.
Now `apps/web/src/lib/useRascunhoProtegido.ts` (used by `ConsultaEnfermagemPage` and `DemarcacaoPage`):
- server autosave 3 s after the LAST change (debounce); never signs; only when the user can edit (author, draft, no signing dialog open)
  and the client validation passes (no 400 loops);
- the form belongs to the user: server data only enters on first load, when the page is clean AND the server has a NEWER version
  (another tab saved), or on explicit reload. Refetches after our own save (same version) never touch the form;
- saves are serialized (never two PATCH with the same version). `salvarAgora()` waits for the in-flight save and returns the final
  version — signing uses it (an unchanged draft is no longer re-saved before signing);
- 409: autosave stops, text kept; banner offers "load the other version (discards this text)" or "keep this text (writes over)" — the
  latter fetches the current version and saves the local text on top of it (same author in both tabs: only the author edits);
- network error: "erro" state, automatic retry after 10 s;
- closing/reloading the tab with unsaved changes: browser prompt (`beforeunload`). Leaving the page inside the app: the pending draft is
  sent on unmount (BrowserRouter has no navigation blocker); if that save fails a toast says so. Switching records resets everything
  first, so one record's text can never be saved into another;
- status indicator next to the buttons: Salvo às HH:mm / Alterações não salvas / Salvando… / Não foi possível salvar / conflito.
- No clinical content in localStorage/sessionStorage (shared clinic computers).
- The marking page now only edits when the user is the author (the API already refused others; without this the autosave would loop on 403).
Notes: no API change. Every save still writes one `*_UPDATED` audit event, so autosave means one event per typing pause (well under the
300 req/min global throttle). If the audit volume becomes a problem, coalescing is an API change for later.

### R2d — completeness policy (decided by Erico on 2026-12-18, all four recommended options)
Before: a consultation could be signed completely empty (only the COREN was required).
Decisions:
1. At signing, every missing KEY item must be MARKED — "não se aplica" or "não realizado" + reason. It never requires content; it
   requires the marking, which is stored and sealed.
2. Key items = dados subjetivos, dados objetivos, ≥1 diagnóstico, ≥1 prescrição, evolução. Prioridades, resultados esperados, exames,
   encaminhamentos and implementação stay optional.
3. The MODULE of the patient's CURRENT classification is a key item too: IU -> incontinence module (urinary OR anal), FA -> wound,
   OT -> ostomy. A module added but with no real value inside counts as missing.
4. "Não se aplica" takes no reason; "não realizado" needs 10–500 characters.
Implementation:
- Single rule in `packages/shared/src/consulta/completude.ts` (`itensFaltantes`, `validarMarcacoesFalta`), used by the API (decides) and the
  web (shows). Strict: exactly one marking per missing item, none for filled items, no extra fields.
- API `assinar`: `dto.completude` (array) validated against the content of the version being sealed + current classification; error -> 422
  listing each item. Normalized markings stored in `completude` on the consultation and included in the HMAC payload ONLY when non-empty
  (complete consultations and every older seal stay byte-identical). Sign audit gains `faltasMarcadas` (count only, no reason text).
- Web: the signing dialog lists the missing items (computed from the on-screen form) with radios + reason; "Assinar" stays disabled
  until all are valid. A signed consultation shows "Itens não preenchidos, marcados na assinatura".
- Pre-operative marking (demarcação) unchanged: it already has its own required fields.
- TODO(legal): not verified in an official source whether Res. Cofen 736/2024 requires every stage to be recorded in every consultation.
  This is a SERVICE PROTOCOL rule, not a regulatory citation.

### R2e — patient consent by purpose and term version (decided by Erico on 2026-12-18, all recommended options)
LGPD basis checked on an official source: art. 8º § 2º (the controller has the burden of proof that consent was obtained lawfully) and
§ 4º (consent must refer to specific purposes; generic authorizations are void).
Decisions:
1. Purposes recorded separately: IMAGEM_PRONTUARIO (wound/marking photos for care — the photo guard), ENSINO, PUBLICACAO_CIENTIFICA.
   The commercial sharing consent (Right 9, 5d) was NOT selected and stays exactly as it is, in its own module.
2. Proof: a consent only exists with the SIGNED TERM attached (photo/PDF; R2a integrity flow: copy to definitive key + server-side SHA-256).
3. Term versions: every published version says whether it requires renewal (purpose change: yes; wording: no).
4. Teaching/publication: record only for now; the guard comes with the feature that uses those data.
Implementation:
- Shared rule `packages/shared/src/consulta/consentimentos.ts`: purposes, `VERSOES_TERMO_CONSENTIMENTO` (history; never delete entries),
  `versaoVigenteTermo`, `situacaoConsentimento` (VIGENTE / REVOGADO / SUBSTITUIDO / RENOVACAO_NECESSARIA; unknown version = renewal).
- API `/consentimentos-paciente` (ENFERMEIRO only; SUPER_ADMIN refused by the service): GET (board per purpose + history), POST (register),
  POST `:id/revogar`, POST `termos` (presign), POST `termos/:anexoId/confirmar`, GET `termos/:anexoId/url` (audited read).
  Register only on the CURRENT term version, only with a confirmed term of the same patient, `obtidoEm` not in the future; a vigente one
  of the same purpose -> 409 (revoke first); one that needs renewal is SUBSTITUTED by the new record (nothing deleted).
- Collections `consentimentos_paciente` and `consentimentos_paciente_anexos`. PRODUCTION INDEX (autoIndex is dev only) — create manually:
  `{clinicaId:1, pacienteId:1, finalidade:1}` unique, partialFilterExpression `{revogadoEm:{$type:"null"}, substituidoEm:{$type:"null"}}`,
  name `consentimento_paciente_aberto_unico`; plus `{clinicaId:1, pacienteId:1, criadoEm:-1}` and `{clinicaId:1}` on the anexos.
- The photo guard (wound photos in the consultation, marking photos) now requires a VIGENTE IMAGEM_PRONTUARIO consent. The old
  `/consentimentos-imagem` endpoints were removed; the old `consentimentos_imagem` collection is NOT deleted (it stays in the database,
  unused). Old image consents had no signed term, so under decision 2 they do not count — only test data existed (never deployed).
- Audit (ids, purpose, version — no clinical data): CONSENTIMENTO_PACIENTE_REGISTRADO/REVOGADO, CONSENTIMENTO_TERMO_UPLOAD_URL_CREATED,
  _CONFIRMADO, _RECUSADO, _VIEW_URL_CREATED.
- Web: new "Consentimentos" section on the patient page (nurse): one card per purpose (status, version, signed date, view signed term,
  revoke, register/renew with date + file). The wound section now only shows whether photos are allowed. Vite dev proxy updated.
- TODO(legal): the TEXTS of the three terms do not exist — the lawyer writes them. Current versions are "modelo provisório"; when the text
  is approved, add a new version entry (with `exigeRenovacao` per the change) and keep the text in docs/legal.
