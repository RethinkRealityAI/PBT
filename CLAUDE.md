# CLAUDE.md — PBT (Pushback Training)

## What this is

PBT is a mobile-first PWA that trains veterinary teams to handle client pushback. AI customer roleplay (text or live voice) → ACT-first 5-dimension scoring → ECHO personality-driven UI. Frictionless: anonymous use is the default; account upgrade is optional.

This file is loaded into Claude Code's context for every session in this repo. Keep it lean and current.

## Stack

- **React 19** + TypeScript ~5.8
- **Vite 6** + `@tailwindcss/vite` 4
- **Vitest** + RTL for tests (run with `npm test`)
- **Framer Motion** (`motion`) for animations
- `**@google/genai`** for Gemini text + live voice
- **Supabase** (optional, lazy-init) for auth + cloud sync

## Architecture quick reference

```
src/
  app/         — App.tsx, providers (Theme, Profile, Session, Scenario, Chat, Navigation), routes.ts, flags.ts
  design-system/ — Glass, PillButton, Orb, Icon, DriverWave, GradientBg, ScoreRing, Chip, Segmented + tokens
  shell/       — AppFrame, Sidebar (desktop), TopBar, TabBar, Page, ThemeToggle
  screens/     — onboarding, terms, quiz, result, home, create, chat, stats, history, analyzer, resources, settings, actGuide (+ modals)
  features/    — auth, chat (useTextChat), scorecard, fecal-scan, pet-analyzer (usePetAnalyzer), feedback, reporting, scenarios, quiz
  services/    — geminiService (text + scoring), voiceSession.ts (Live voice + AudioWorklet), types
  data/        — echoDrivers, quizQuestions, scenarios, BCS/MCS, calorieTable
  data/knowledge/ — driverProfiles, pushbackTaxonomy, actGuide, clinicalReference, scoringRubric, promptBuilders
  lib/         — storage (namespaced localStorage), privacy, analytics, imagePrep, classNames, id
  shared/      — code shared with netlify/functions: ai (contract, models, fecalScan, imageHash), access (RBAC), analytics (contract, sessionSummary, engagement), email, knowledge (scopes, analyze), scenarios
  i18n/        — en + fr catalogs, translate.ts, format.ts
  tests/       — setup
admin/        — admin dashboard (second Vite entry, served at /admin); admin/src/scenario-studio = Scenario Studio; admin/src/analytics = the Analytics destination
public/        — static assets (audio/pcm-capture-processor.js, studies/*.pdf, fecal-scan/<species>/<score>.jpg)
netlify/functions/ — every AI + admin endpoint (`_shared/` = server helpers)
netlify/plugins/ — build plugins (knowledge-sync: auto-seeds the RAG corpus)
scripts/       — knowledge-sync.ts (`npm run knowledge:sync`), check-bundle-size, verify-db-schema, dev-admin-mock
supabase/migrations/  — hand-run SQL
docs/superpowers/specs/ — design spec
resources/   — design handoff prototype + ECHO source PDFs/transcripts
```

## Routing

State-machine routing (no React Router). `Screen` enum in `src/app/routes.ts`. Tab-bar visibility is per-screen; back stack is depth-8.

Tab bar (mobile): Train · History · Library · You — see `SCREENS_WITH_TAB_BAR` and `TABS` in `routes.ts`.

Initial screen logic in `App.tsx::getInitialScreen()`:

1. No `pbt:terms_accepted_at` → onboarding (T&C blocks)
2. Accepted an older `pbt:terms_version` than `CURRENT_TERMS_VERSION`
   (`src/lib/terms.ts` — the one terms module) → terms, once, with an
   "updated" notice; accepting goes home (quiz only without a profile)
3. No `pbt:profile` → quiz (RouteResolver effect handles redirect)
4. Else → home

**Feature switches (Admin → Flags).** `src/app/screenFlags.ts` is the ONE
screen → switch map (`SCREEN_FLAGS`, `useScreenEnabled()`): the route guard
(`useScreenGate`), the sidebar, the tab bar and every in-app link into a
screen (Home tiles/cards, ACT Guide's build buttons, Pet Analyzer → Fecal
Scan, scorecard → History) read it, so a switched-off screen has no way in —
not just a bounce home. A nav entry needs its own `nav.*` switch AND its
screen's. `screen.fecalScan.enabled` is the Fecal Scan kill switch.
`screen.voice.enabled` hides the voice toggle (text by default) AND
`ai-voice-token` refuses with 403 `disabled` when it resolves off for the
caller (`netlify/functions/_shared/flagRules.ts` — the same resolver
`flags-resolve` uses; fail-open on a read error).
`component.chat.coach_drawer` is the coach-hints switch (default ON),
`component.stats.sentiment_chart` the scorecard/history journey strip,
`field.home.welcome_eyebrow` the greeting override.
`scenario.cat.enabled` (default **OFF** until the feline content ships) is
the cat switch: on, the trainee app asks Dog | Cat (Build a scenario, Home's
Today's pick) and lists published cat scenarios; off, it is dogs only —
`useTrainingSpecies` reads `dog` whatever the device stored (the stored
choice is kept, not erased) and refuses `cat`, and
`useResolvedLibraryScenarios` drops every cat scenario, so Home, the
Ready-made list and the chat's prev/next never offer one. **Guard:**
`src/tests/flag-parity.test.ts` fails if a seeded switch has no `FlagKey`,
a `FlagKey` is unseeded, or a declared switch is never read — a switch that
does nothing must not reach the admin screen again (four did, including the
voice switch the handbook sold as the AI-cost kill switch).

## Responsive layout

- **Mobile / tablet** (`< lg`): Single centered content rail (`--pbt-layout-max`, typically 440px), bottom tab bar, sticky `TopBar`.
- **Desktop** (`lg+` in Tailwind): `Sidebar` (~240px) with primary nav + driver wave + theme toggle; main column fills remaining width; `TopBar` and `TabBar` hidden (`lg:hidden`). Key screens use two-column grids where specified (Home, Create, Chat max-width rail, Stats, Pet Analyzer).

## ECHO driver system (4-driver, replaces old 6-type)

Drivers: Activator · Energizer · Analyzer · Harmonizer.

- Quiz: 15 questions × 4 options + tie-breaker. Verbatim from design handoff prototype.
- Locked profile sets CSS vars `--pbt-driver-{primary,accent,soft,wave}` on `<html>`.
- All Glass `glow` props default to neutral; only hero surfaces opt into colored glow.

## AI integration (CRITICAL — preserve)

**The Gemini key never reaches a browser.** Every Gemini call is made by a
Netlify Function that reads `GEMINI_API_KEY` from the runtime environment; the
consumer and admin bundles contain no key and no `@google/genai` import except
`src/services/voiceSession.ts` (the Live socket must open from the device — it
does so with a single-use ephemeral token minted by `ai-voice-token`, never the
long-lived key). `npm run check:bundle` fails if a key-shaped string
(`AIza…`) appears anywhere in `dist/`.

| Browser entry point (thin client)         | Netlify Function      | Model                                   | Purpose                       |
| ----------------------------------------- | --------------------- | --------------------------------------- | ----------------------------- |
| `generateRoleplayMessage` (geminiService) | `ai-roleplay`         | `gemini-3-flash-preview` (JSON mode)    | Customer turn                 |
| `evaluateConversation` (geminiService)    | `ai-evaluate`         | `gemini-3-flash-preview` (JSON mode)    | ACT-first 5-dim scorecard; **writes the score** for signed-in users |
| `generateCoachHint` (geminiService)       | `ai-hint`             | `gemini-3-flash-preview`                | In-chat coach nudge (text mode, ≤3/session) |
| `analyzePetPhoto` (petVisionService)      | `ai-vision`           | `gemini-3-flash-preview` (multimodal)   | Pet Vision (breed/BCS/derm)   |
| `analyzeStoolPhoto` (fecalScanService)    | `ai-fecal-scan`       | `gemini-3-flash-preview` (multimodal ×2 + `gemini-embedding-001` retrieval) | Fecal Scan (chart score, RAG-grounded) |
| `useVoiceSession` (voiceSession)          | `ai-voice-token` → `ai.live.connect` from the device | `gemini-3.1-flash-live-preview` | Voice mode |
| `suggestField` (admin `scenarioAi`)       | `admin-scenario-ai`   | `gemini-3-flash-preview`                | Legacy per-field wizard (admin, `scenarios.write`) — no UI calls it since the Scenario Studio |
| `askScenarioAgent` (admin `scenario-studio/api`) | `admin-scenario-agent` | `gemini-3-flash-preview` (JSON, low thinking) | Scenario Studio assistant (admin, `scenarios.write`) — proposals only, never writes |
| `suggestObjectionCoaching` (admin `scenario-studio/api`) | `admin-objection-coaching` | `gemini-3-flash-preview` (JSON, low thinking) | Objection editor's "Suggest hidden concerns and coaching" (admin, `scenarios.write`) — drafts the five coaching lists from the objection, its animals and its SERVER-resolved category (grounded in that category's documents, roleplay scope); only ever ADDS to the boxes, never saves. The Studio assistant can't write objection coaching and now says so instead of offering a backstory |
| `translateToFrench` (admin `scenario-studio/api`) | `admin-translate` | `gemini-3-flash-preview` (JSON, low thinking) | "Translate to French" in the Studio's French sections (Publish step, objection editor, category editor) — drafts Canadian-French from the English the team wrote (`src/shared/ai/frenchTranslation.ts`: per-kind fields + caps, the translator glossary, English sent as JSON data); fills the boxes only, never saves (admin, `scenarios.write`) |
| `inspectScenario` (admin `scenario-studio/api`)  | `admin-scenario-inspect` | — (no model call)                   | Exact customer prompt + retrieved passages for a draft (admin, `scenarios.read`) |
| `recordAnonymousSession` (useTextChat) / `claimAnonymousSessions` (backfill) | `session-save` | — (no model call) | Records an ANONYMOUS session (owned by the device id); on sign-in, hands this device's anonymous rows to the account |
| `recordQuizResult` / `claimQuizResults` (`features/quiz/recordQuizResult.ts`) | `echo-quiz-save` | — (no model call) | Records every completed ECHO quiz (letters + timings; signed-in or device-owned); on sign-in, claims this device's quiz — see "ECHO quiz analytics" |

Wire contract: `src/shared/ai/contract.ts` (read its header — it states what the
server trusts). Transport: `src/services/aiApi.ts::postAi` attaches the Supabase
bearer when signed in and the `allowTelemetry` / `preview` flags. Shared server
helpers: `netlify/functions/_shared/ai.ts` (caller identity, per-IP rate limit —
the trainee-facing limits live in `_shared/rateLimits.ts`, sized for a
workshop room of ~40 on ONE IP; never size one for a single person,
payload bounds, `simulation_config` + `scenario_overrides` loaders, server-side
telemetry). Model IDs live in `src/shared/ai/models.ts`.

**Trust boundary — never regress it:**
- The simulation config (scoring weights, rubric prompt, personas) is loaded
  from the database ON THE SERVER. It is never accepted from a request body.
- `score_report` / `score_overall` on `training_sessions` are server-authoritative:
  `ai-evaluate` writes them (after an ownership check on the row) and a database
  trigger (`20260911000000_server_authoritative_scores.sql`) rejects any
  `authenticated`/`anon` write that sets them. The client upsert must not send
  those columns.
- Admin prompt prefix/suffix are loaded server-side by `scenario._overrideId`;
  a request may supply them only with `preview: true` (admin "Test in app"),
  and they wrap the customer turn only — never the scorer.
- A scenario's success criteria (`scenario_overrides.success_criteria`,
  "What a great answer includes") are the SCORER's answer key: loaded
  server-side by `_overrideId` (`loadPromptOverrides`), accepted from a body
  only with `preview: true` (the Studio Test drive), and never sent to the
  customer prompt (roleplay, voice, inspector) or the public snapshot.
- ECHO quiz results (`echo-quiz-save`) carry LETTERS and timings only: the
  server derives drivers / tally / primary / secondary from
  `src/shared/quiz/echoScoring.ts` and never reads a client tally.
- Anonymous callers are allowed by design (anonymous-first product); they get
  the same AI behaviour, and their sessions ARE recorded — without identifying
  details (migration `20261015000000_anonymous_sessions.sql`): a
  `training_sessions` row with `user_id` NULL, owned by `anon_session_id` (the
  random per-device id in `pbt:session_id`). Only the server writes those rows
  (service role; RLS `auth.uid() = user_id` is never true for a NULL owner):
  `session-save` the conversation (no score), `ai-evaluate` the score
  (`anonSessionId` in the body, read only for an anonymous caller). Both
  write through `_shared/anonSessions.ts::writeAnonymousSession`: the
  ownership guard is IN the statement (update `where user_id is null and
  anon_session_id = <device>`, else insert-if-absent), never a prior read, so
  a sign-in claim racing a save can't be undone; a row owned by an account or
  another device is never touched; one device creates at most
  `ANON_DAILY_CAP` (100) rows a day; `session-save` takes ≤ 128 KB and has
  separate per-IP buckets for recording and claiming. Both write nothing with
  `allowTelemetry: false` (the trainee's "Allow training data use" opt-out —
  anonymous practice is recorded for the training team, so the opt-out
  decides) or `preview: true`. On sign-in the backfill first CLAIMS this
  device's anonymous rows among its local sessions (`session-save`
  `claim: true`, signed-in only; a failed claim is an error status and the
  session upload is skipped that run), then reads the account's rows back and
  uploads only the sessions it lacks or holds as `reconstructed` — the
  backfill runs on every load (twice at sign-up), and re-uploading would
  replace the full server scenario with the 3-field local summary. The Terms'
  "Anonymous by default" section says
  so (en + fr), and nothing anonymous leaves the device (`session-save` post,
  `anonSessionId` on `ai-evaluate`) until that Terms version was accepted
  (`hasAcceptedCurrentTerms()`, `src/lib/terms.ts`).

Local dev: run `netlify dev` (serves the functions); `vite` alone has no AI.

**Scoring is ACT-first (Phase 2):** 5 dimensions — `acknowledge`, `clarify`,
`transform`, `empathy`, `rapport` (see `scoringRubric.ts`). ACT pillars carry
70% of the weight; empathy + rapport the rest. `normalizeScoreReport` (in
`services/types.ts`) backfills these from pre-Phase-2 records so historic
sessions still render.

**Scoring failure is honest, never fake-zero:** `evaluateConversation` retries
once, then returns a fallback flagged `scoreUnavailable: true` (detect old +
new placeholders via `isScoreUnavailable` in `services/types.ts`). Consumers
must never present it as a real 0/100: StatsScreen offers *Retry scoring*
(`useTextChat.rescore()` re-scores the saved transcript in place), History
shows "—" and excludes it from averages.

**Scoring adapts per scenario; the rubric stays fixed.** Every scenario is
scored on the same five dimensions and weights (scores stay comparable), but
`buildScoringSystemPrompt` sharpens them per scenario with: the objection's
coaching as an answer key (`formatObjectionAnswerKey` — "WHAT GOOD LOOKS
LIKE FOR THIS OBJECTION": real concerns, questions that surface them,
credible next steps, common mistakes; the coach prompt gets the same lists
phrased for steering), the scenario's success criteria ("THIS SCENARIO'S
SUCCESS CRITERIA", set in the Studio's AI brief step), and documents filed
for the `scoring` tool. **Difficulty never changes the standard** — it is
shown BESIDE the score instead: `SessionRecord.difficulty` (stamped by
`useTextChat`), `SessionDifficulty` on History / History detail / the
scorecard, and the admin Analytics Sessions table, session modal and Skills
"By difficulty" (`admin-sessions` derives `difficulty` from the
stored `scenario` jsonb — no column). One mark everywhere:
`src/design-system/DifficultyMeter.tsx` (`parseDifficulty` in
`src/shared/scenarios/difficulty.ts` reads it tolerantly; an older record
shows nothing). EN parity fixtures: customer + voice stay byte-identical;
`scoring-*` / `coach-*` were regenerated for the answer key.

**"What excellent sounds like" is written for the scenario** (2026-11-17,
after trainers found the scorecard quoting the rubric's generic anchor —
another dog's cost objection — on every scenario): the scorer returns
`excellentExamples` (one line per dimension, built from the transcript, the
pet, the success criteria and the objection's answer key; sanitised by
`sanitizeExcellentExamples` in `services/types.ts`). The scorecard (and the
Studio Test drive) shows the focus dimension's line via `excellentExampleFor`
and HIDES the section when there is none — never the rubric band example,
which stays a scorer-only calibration anchor. Scorecard + History labels,
descriptions and the focus tie-break read the LIVE rubric
(`displayDimensions(simulationConfig, locale)`), the same labels the scorer
was given. The Studio recommends success criteria (readiness row
`success-criteria`) and offers "Start from the objection's coaching"
(`draftSuccessCriteria`) while the field is empty.

**Scorecard insights** (`src/features/scorecard/`): `scorecardInsights.ts`
(delta vs history, weakest dimension, emotion journey — pure + tested) and
`ResolutionJourney.tsx` (red/yellow/green arc strip). Both text and voice AI
turns carry `emotion` on the transcript; keep stamping it or the arc dies.


Use published model IDs that match your API key (AI Studio). Preview aliases may 404.

System prompts are composed in `src/data/knowledge/promptBuilders.ts` from:

- `driverProfiles.ts` (sample customer phrasings, communication style, stress signature)
- `pushbackTaxonomy.ts` (root concerns + recommended ACT response patterns)
- `actGuide.ts` (Acknowledge / Clarify / Transform)
- `clinicalReference.ts` (BCS / MCS / calorie / Royal Canin product anchors)
- `scoringRubric.ts` (the 5 ACT-first dimensions with band examples)

Model strings live in `src/shared/ai/models.ts` (`MODEL_TEXT`, `MODEL_LIVE`, embedding model); `geminiService.ts` re-exports them for older imports.

**Voice pipeline:** `src/services/voiceSession.ts` — the ordering is load-bearing (and `ai-voice-token` refuses a token with 403 `disabled` while *Voice mode in chat* is off — see Routing → Feature switches): mic **permission first** (`acquireMic()` is the first await in `start()`, inside the Begin tap — nothing connects or plays until granted), then playback `AudioContext`, then **`POST ai-voice-token`** (the server builds the voice system prompt with server-loaded config/overrides/RAG and mints a single-use token whose model + system prompt + tools are locked — `uses: 1`, new-session window 2 min, session life 15 min > `voiceSessionMaxMs()`, the longest session the time limit allows), then `ai.live.connect` on a client created with that token and `httpOptions: { apiVersion: 'v1alpha' }`; the capture processor is wired inside `onopen`. The browser never builds or sees the voice system prompt. Re-entrancy guard runs synchronously before any await (double-Begin must not open two sockets). A playback-end watchdog force-exits `aiSpeaking` if `source.onended` is missed — a stuck `aiSpeaking` mutes the mic for the rest of the session. Avoid calling `session.close()` twice (guarded).

**Voice time limit — ask, never cut off** (`src/shared/ai/voiceCaps.ts`, 2026-10-29, after workshop trainees were cut off at 5:00 and left with a near-zero or no score): a countdown shows in the last minute; at the deadline the mic pauses (`inputPausedRef`), the customer's in-flight line plays out, and `TimeUpModal` asks **End and get my score** / **Keep going (+3 min)** (≤ 2 extensions) / **Start over** (unscored). Not dismissible; an unanswered prompt auto-scores after 40 s (`decisionMs`) through the natural-end path, so an abandoned tab still stops billing and still keeps the work. Every choice logs `voice_time_up` (`meta.choice`: score · extend · restart · auto_score). The token TTL must stay > `voiceSessionMaxMs()` (pinned in `aiHandlers.test.ts`). A connection lost after the trainee spoke offers **Score what you have** (the transcript is still in memory) next to Start over — "Try again" alone used to discard it. At the deadline a trainee mid-sentence gets up to 10 s to finish (`finishSentenceMs`); a session that ended on the time limit is scored with `endedEarly: 'time_limit'`. `ai-evaluate` itself refuses (honest "unavailable", no model call) a transcript with no trainee turn — older app versions still send them.

**Trainee speech always reaches the voice transcript** (2026-10-29): `inputTranscription` is kept whatever the AI is doing (the mic gate already stops echo — Gemini delivers the trainee's words late, after the reply starts) and committed BEFORE the AI line it preceded; no 200-char ceiling. Before this, workshop voice sessions were saved with the customer's lines only and scored 0–89 on nothing. A session with **no** trainee speech is never scored (`heardTrainee: false` → "We couldn't hear you", saved unscored).

**Nothing a trainee practises is lost — save as you go** (`src/features/chat/sessionCheckpoint.ts`): after every exchange (text in `useTextChat`, voice via `checkpointVoice`) the conversation is checkpointed LOCALLY (`pbt:pending_session`, one slot, stamped with the tab id) and on the SERVER (`session-save` `checkpoint: true` / the signed-in guarded update — stored in progress: `completed:false`, `ended_reason` null; a checkpoint only ever updates a row still in progress, so a late one can't reopen a finished session). Every server write for a session runs through one ordered queue; the final save is always last. Paths that used to drop a conversation now save it (`reset()`, scenario arrows, switching voice→text — which now ASKS first — start over, End without saving, leaving the screen: `recordVoiceUnscored`). **Recovery:** `SessionRecoveryRunner` (App) scores an orphaned local checkpoint at the next launch (`endedEarly: 'interrupted'`), adds it to History marked `recovered`, and Home shows `RecoveredSessionNotice`; the hourly scheduled `sessions-recover` → `sessions-recover-background` (internal HMAC key + published production deploy only; `_shared/sessionRecovery.ts`) scores every saved-but-unscored row with ≥ 1 trainee turn (ended rows after 30 min, in-progress after 2 h, ≤ 14 days old) with the same scorer (`_shared/scoring.ts::scoreTranscript`, shared with `ai-evaluate`), guarded `score_overall is null`, stamping `score_report.recovered` — Analytics shows "Scored later" (`SessionSummary.recovered`).

### Knowledge scopes (RAG isolation)

Every consumer reads one `knowledge_chunks` table, so scope is a property of
the DOCUMENT. Vocabulary: `src/shared/knowledge/knowledgeScopes.ts`.

- **`tags.tools[]`** — WHO may retrieve it: `roleplay` · `scoring` · `coach` ·
  `scenario-builder` · `fecal-scan`. Default = the four training-session
  tools; **Fecal Scan is never a default** (file it there on purpose).
- **`tags.species[]`** — `dog` · `puppy` · `cat`. Default = all three.
- Both are copied onto every chunk and matched with jsonb containment
  (`tags @> '{"tools":["fecal-scan"]}'` = "array contains").

`netlify/functions/_shared/retrieval.ts`: `tool` + `species` are **HARD** —
present on every RPC call including the zero-row and RPC-error retries.
`focus` is **SOFT** (dropped on a zero-row retry); `docSlugs` replace `focus`
and run *inside* the scope — never relaxed when the scenario chose them, but
SOFT when inherited from its category (`inheritedDocs: true` → zero rows
retries inside the scope, `docsRelaxed` reports it), so a category's
dog-only or roleplay-only documents never leave a cat scenario or the
scorer ungrounded. `retrieveChunksDetailed()` also returns the
applied filter + `focusRelaxed`; `buildScopeFilter()` is the pure builder.

Per-consumer tool: `ai-roleplay` / `ai-voice-token` / browser `useTextChat` →
`roleplay`; `ai-evaluate` → `scoring`; `admin-scenario-ai` →
`scenario-builder`; `ai-fecal-scan` → `fecal-scan` + species (no docSlugs).
The public `rag-retrieve` endpoint (browser `useTextChat`) **forces**
`tool: 'roleplay'` whatever the body says, strips provenance (slug/title)
from its response, and is rate-limited per IP (`RATE_LIMITS.ragRetrieve`) — a caller cannot use it
to read fecal-scan or scoring-only documents.
Admin tester: `admin-knowledge-search` (permission `knowledge.read`) runs the
same retrieval and echoes the exact filter — that is how you *prove* a cat
document cannot reach a dog scan. Scope is editable per document via
`admin-knowledge { op: 'update', tools, species }` (built-ins too) and set on
seed / ingest.

Migration **`20260922000000_knowledge_scopes.sql`** backfills the tags and
re-creates `match_knowledge_chunks` with `doc_slug` / `doc_title`. **Apply it
with (or before) the deploy** — un-scoped chunks are invisible to scoped
retrieval (fail-open: ungrounded prompts, not errors).

### Knowledge base seeding (automatic — there is no button)

The built-in corpus — driver personas, pushback taxonomy, ACT guide, clinical
reference, the three Royal Canin fecal charts, and the five bundled studies in
`public/studies/` — **seeds itself**. Nobody loads it by hand. One engine,
`netlify/functions/_shared/knowledgeSyncRun.ts` (`runKnowledgeSync`), behind
three triggers:

1. **`knowledge-sync-background` (the one that works in production).** A
   Netlify *background* function (the `-background` suffix buys 202-immediate
   + a 15-minute budget, which a cold sync needs). Fired fire-and-forget by
   `flags-resolve` (every app boot) and by `admin-knowledge` GET, via
   `_shared/knowledgeTrigger.ts` — once per function instance, never awaited
   (`context.waitUntil`), and ALWAYS at the site's primary URL
   (`process.env.URL`), so the code that runs is the published production
   deploy whichever deploy served the boot. **It is not open:** every deploy
   (previews, branch deploys, old production deploys) stays reachable at its
   permalink with the same env vars and the same database, so an open
   endpoint would let an old or preview deploy write ITS corpus into prod.
   Gates, in order: (a) `x-pbt-sync-key` must equal HMAC-SHA256 of a fixed
   label keyed with `SUPABASE_SERVICE_ROLE_KEY` (constant-time; nothing extra
   to configure) → 401; (b) `syncAllowedHere()` — deploy context must be
   `production` AND the published deploy; `dev` only with
   `PBT_ALLOW_DEV_SYNC=1` → 403; (c) 1 call / 5 min per-IP `rateLimit`;
   (d) inside the engine, the single-row **database lease**
   (`knowledge_sync_try_lease`, 15-min TTL, migration
   `20260923000000_knowledge_sync_lease.sql`) so concurrent cold instances
   can't interleave delete-then-insert, plus a **10-minute cooldown** (recent
   `metadata.sync.syncedAt` + a dry-run plan showing nothing to do ⇒ exit).
   The request body is never read — it can only write code-defined content.
   Never throws. PDFs come from the deploy's own origin (`/studies/*`).
   The legacy admin buttons are gone: `admin-knowledge {op:'seed'}` and
   `admin-knowledge-ingest {op:'ingest-bundled'}` answer **410**.
   **Legacy exposure:** the pre-hardening function (POST, no auth) never
   reached production; the only deploy that carried it is PR #23's Deploy
   Preview for commit `eccee53` (earlier previews failed to build). Delete
   that deploy in Netlify → Deploys — or, failing that, rotate the
   service-role key — so its permalink cannot write the prod corpus.
2. **`netlify/plugins/knowledge-sync`** (`[[plugins]]` in `netlify.toml`) —
   belt and braces. `onSuccess`, **`production` context only** (branch deploys
   share the prod database), skipped without the keys, takes the same lease,
   and **can never fail the deploy**.
3. **`npm run knowledge:sync`** (service-role env) — the hands-on one.
   `--dry-run` prints the plan without calling Gemini at all;
   `--only fecal|builtin|studies|academy|feline` narrows it (`--dry-run
   --existing rows.json` needs no keys at all; `--snapshots <file>` feeds
   the external corpora offline). After a direct sync it runs the
   retrieval proof (the dog probe must rank the Score 3.5 passage first; the
   cat probe must return only `fecal:cat`) and exits non-zero on failure.
   No service key? `-- --emit-sql <file> --existing <rows.json>` runs the same
   plan and the same embeddings and writes idempotent `<file>.001.sql`,
   `…002.sql` parts (~400 KB) to apply in order; the exact `select` that
   produces `rows.json` is in the script header.
- **Idempotent by content hash.** Each document stores `metadata.sync =
  { version, contentHash, sourceHash?, syncedAt }`. Matching hash + non-zero
  chunk count ⇒ skipped (no re-embed); a study PDF with an unchanged
  `sourceHash` is never even extracted. Bump `SYNC_VERSION` in
  `_shared/knowledgeSync.ts` to force a full re-embed.
- **Admin edits survive.** Focus / citation / tools / species edits and
  soft-deletes are carried across by `buildSeedCatalogue` in
  `netlify/functions/_shared/knowledgeSeed.ts` — a soft-deleted built-in has
  its body refreshed but gets no chunks, so a re-sync is never an undelete.
- Shared code, one implementation: `_shared/knowledgeSeed.ts` (documents +
  precedence), `_shared/knowledgeIngest.ts` (`BUNDLED_STUDIES`, `extractPdf`,
  `writeKnowledgeDoc`), `_shared/knowledgeSync.ts` (hashing +
  `planKnowledgeSync`), `_shared/knowledgeSyncRun.ts` (`runKnowledgeSync` —
  the engine; the study PDFs are *injected* so disk and HTTP produce the same
  `sourceHash`), `_shared/knowledgeSql.ts` (SQL emission),
  `_shared/knowledgeTrigger.ts` (the fire-and-forget kick + the HMAC key).

### External corpora — Royal Canin Academy + feline assets (publish-gated)

The repo is PUBLIC and this text is © Royal Canin, so **no source text lives
in git**: `knowledge/<corpus>/manifest.json` (gate + per-document scope +
sha256 pin `contentHash`) and `catalogue.json` (metadata only) are code; the
reviewed Markdown is in **`knowledge_source_snapshots`** (service role only;
migration `20261104000000_knowledge_source_snapshots.sql`). Specs:
`docs/superpowers/specs/2026-10-26-academy-knowledge-import-design.md` +
`2026-11-04-feline-knowledge-import-design.md`.
- **One engine** `_shared/knowledgeExternal.ts`: a corpus yields documents
  only when `permission.status === 'granted'` AND `publish === true` AND
  every approved row exists with sha256(content) = the pin. Anything else
  (closed gate, missing / edited row, unreadable table, bad manifest) skips
  the corpus with a loud line and it OWNS nothing — never retires. Manifests
  are bundled by static JSON import (no `included_files`).
- **Writers:** `npm run academy:snapshot` / `feline:snapshot` re-pin the
  manifest and, with `-- --upload` (service role) or `--emit-sql <file>`,
  upsert the rows (`scripts/knowledgeSnapshots.ts`). A row alone is never
  retrievable. **Upload before a pin change merges**, or the sync skips.
- **Guard:** `src/tests/knowledge-repo-guard.test.ts` — only manifests /
  catalogues / READMEs under `knowledge/`, no prose keys
  (`description`, `keywords`, `authors`, `content`, …), no Box share link
  or `@royalcanin.com` address anywhere. Test fixtures are synthetic.
- **Academy** (`academy:<slug>`, `knowledge/academy/README.md`): 131 approved
  Vet Focus articles, text from the CMS `__NEXT_DATA__` JSON converted
  deterministically (`scripts/academy/`: catalogue / snapshot / verify;
  truthful UA, ≥ 1.5 s, never `/api/`, cache `.cache/academy/`). Tags
  `{ focus, tools, species, origin:'academy' }`, species from the site's
  `Species[]`; section chunks (`chunkSectionedMarkdown`, References not
  embedded). Gate ships `pending` / `false`: **Royal Canin's written
  permission must be recorded before flipping it.**
- **Feline** (`feline:<slug>`, `knowledge/feline/README.md`): Royal Canin
  Canada's cat assets (urinary, GI, weight, renal; permission recorded
  2026-11-02). 59 documents from 32 of 34 files (canine CaOx guide and an
  image-only draft excluded); the 2027 Product Guide split per product
  family. `scripts/feline/`: `feline:extract` (pdftotext layer + word boxes,
  pptx text + notes) → `feline:build` (Markdown per page `<!-- page N -->`;
  tables → labelled statements, one per row / per product; canine-only
  blocks removed and counted; BLOCKING fidelity check — every number / % /
  ®™ name must be in that page's text layer, plus table-ambiguity and
  coverage checks → open `reviewNotes` hold the document) → `feline:snapshot
  -- --upload`. Scope: `species: ['cat']`; vet-facing → scoring, coach,
  scenario-builder; owner-facing (brochures, owner guides) + roleplay; the
  US "Behind the Science" detailer → scoring + coach, "US edition". Page
  chunks (`chunkPagedMarkdown`: "(p. N)" header, "— p. N" citation, `pages`
  tag); tags add `region`, `audience`, `origin:'feline'`. The Box share link
  is ONLY in the row's `meta.sourceUrl` (DB). Gate ships `granted` /
  `publish: false` — the owner reviews the held documents, then flips it.
- Admin → Knowledge: "Royal Canin Academy" / "Royal Canin asset" pill (asset
  type · region) and "Open source ↗" (vetted: Academy origin / https
  `*.box.com` only, read from DB metadata). `admin-knowledge-ingest`
  `re-embed` re-chunks both kinds the sync's way.

### Tag assistant (AI pre-fill when filing a document)

`netlify/functions/admin-knowledge-analyze` (POST, `knowledge.write`; contract
`src/shared/knowledge/knowledgeAnalyze.ts`) reads a document and proposes
title, summary, category, focus, **Used by** (tools), species, citation,
topics, confidence, one-sentence `reasons` and `warnings` — the admin edits,
then the existing ingest / update ops save. Exactly one input: `pdfBase64`
(≤ `MAX_PDF_BYTES`; `extractPdf` runs ONCE and the result comes back as
`extractedMarkdown` / `extractedCitation`, so the UI ingests as **text** with
the new optional `citation` on `admin-knowledge-ingest` op=ingest — never a
second extraction), `text` (≤ 200k chars) or `slug` (stored content —
"Suggest with AI"; 404 when missing). One `MODEL_TEXT` JSON call whose system
prompt (`_shared/knowledgeAnalyze.ts::buildKnowledgeAnalyzeSystemPrompt`)
lists every focus / tool / species key **with its description** straight from
the vocabularies, so a vocabulary edit is live without touching the prompt.
The answer is normalised back INTO those vocabularies
(`normalizeKnowledgeAnalysis`: unknown tool dropped → defaults, unknown focus
→ null, confidence clamped, ≤ 6 topics); content past ~40k chars is cut for
the model and flagged in `warnings`. Nothing is written and no telemetry is
recorded (mirrors `admin-scenario-ai`). Errors use the admin `{ error }`
shape: 400 / 404 / 502 (Gemini). Tests:
`netlify/functions/__tests__/adminKnowledgeAnalyze.test.ts`.

## Scenario builder (`CreateScreen`) — the TRAINEE's own builder

(Admins author scenarios in the **Scenario Studio**, below — not here.)

- **Animal first**: "Which animal?" Dog | Cat at the top (`useTrainingSpecies`,
  `pbt:train_species`, shared with Home) — rendered only while
  `scenario.cat.enabled` is on (Routing → Feature switches); a one-animal app
  asks no question. Pets are white line icons (`src/design-system/SpeciesIcon.tsx`: lucide
  `Dog`/`Cat` — `SpeciesIcon`, `SpeciesBadge`), never emoji; `Segmented`
  takes an optional per-option `icon`.
- **Views**: **Build your own** (the default) | **Ready-made** (never
  "Library": the bottom tab bar's Library is the clinical resources). The
  underline `ViewTabs` toggle between them was removed from the top of the
  screen on 2026-10-27 — the Ready-made list is moving to a home of its own —
  but the view stays wired behind `CreateScreen`'s `view` prop
  (`CreateView`), so nothing about it has to be rebuilt when it moves; the
  TopBar title follows the view. Filter rows are `ChipScroller` (edge fade =
  "swipe for more") with counts.
- **Ready-made** tab (keys still `create.library.*`) = the RESOLVED library (`useResolvedLibraryScenarios`: the
  three `LIBRARY_SCENARIOS` with overrides + every published `admin:`
  scenario), filtered to the animal, with CATEGORY chips (when ≥ 2 groups;
  "Other pushback" and unresolvable team objections share one group), then
  objection chips that narrow a CHOSEN category, and an honest empty state. The WHOLE card starts a scenario (one target, an arrow affordance, no separate Start button); difficulty is a 4-step meter + word, and the persona reads "<persona> owner" ("Skeptical" is both a persona and a level). A card with a custom title shows its objection
  as an eyebrow. (It used to list the static three, so scenarios the
  admins published never appeared there.)
- **Build** tab: breed chips from `POPULAR_BREEDS[species]`, kitten-aware
  life stages, per-animal weight label. **Category chips → Pushback
  dropdown** of that category's visible built-ins + visible team objections
  for that animal (`useObjectionCatalog`, which also returns the merged
  categories); **Other pushback** remains a separate card. A cat build
  carries `species: 'cat'` (dog builds omit it — prompt byte-parity).
  `persistScenario` writes `user_scenarios.species`, retrying without it
  if the column is missing. The chat's provenance retrieval passes the
  category's knowledge (`scenarioRetrievalFilters(s, { categoryKnowledge })`).
- **Home**: the Dog | Cat switch appears on Today's pick only when cats are
  switched on AND the published library holds BOTH animals (never an empty
  hero because of a preference); Chat prev/next walks the resolved library
  for the same animal.
- **Difficulty** — four levels with descriptions (`DIFFICULTY_DESCRIPTIONS` in `scenarios.ts`).
- Optional `**weightKg`** on `Scenario` for custom builds.

## Scenario Studio (admin) — `admin/src/scenario-studio/`

Spec: `docs/superpowers/specs/2026-09-25-scenario-studio-design.md`. Its own
nav destination (`#/scenarios/studio`; tab `categories` = categories, their
knowledge and the objections inside them, tab `trainee` = trainee-built
analytics). A non-technical admin describes a scenario in plain words (the
assistant drafts it) or builds it in **seven one-at-a-time steps**: Pet
(dog/cat, breed, life stage, weight) → Pushback → Owner (ECHO driver, persona,
difficulty, opening line) → Knowledge (whole library / one topic / specific
documents, inline upload, "Preview what the AI will read") → AI brief (notes
wrapped around the canonical prompt + "See the full briefing" + the
scorer-only "What a great answer includes") → Test drive →
Publish (card text, readiness checklist — blockers plus advisory WARNINGS
from `readinessWarnings.ts` that never block: a team objection with no
hidden concerns, and inherited category documents none of which is filed for
scoring for the scenario's animal; the Categories tab and the Pushback step
flag the first one inline with "Add them"). `STUDIO_STEPS` covers every
editable `scenario_overrides` column exactly once (unit-tested) — except
`RETIRED_CARD_FIELDS` (start button, "More info" panel, subtitle, card
colour: the Training library card shows none of them since 2026-11-07 — it
takes the trainee's own ECHO colour; columns kept, never edited or proposed).
The Publish preview IS the trainee card (`LibraryScenarioCardBody`).

- **Assistant = A2UI orchestration, ported from PhotoBoothAR.** The model
  never writes UI or data: `admin-scenario-agent` returns `{reply,
  actionsJson, suggestionsJson}` (actions ride a JSON-encoded STRING — an
  ARRAY-of-OBJECT response schema hung constrained decoding in PhotoBoothAR),
  the server normalises, and the client **re-normalises on every card
  confirm** (`src/shared/ai/scenarioAgent.ts::normalizeAgentActions` — the
  gate: unknown tools, illegal enum values, made-up document slugs dropped;
  ≤3 actions, ≤1 question). Trusted builders
  (`copilot/agentSurfaces.ts`) turn actions into A2UI v0.9.1 surfaces
  (`admin/src/lib/a2ui.ts`, renderer `copilot/A2uiSurface.tsx`). Applying a
  card only patches the on-screen draft; **Save / Publish stay explicit
  clicks.** Tools: `update_fields`, `set_ai_notes`, `attach_knowledge`,
  `ask` (clarifying question as buttons), `offer_options`, `go_to_step`.
  Prompt: `src/shared/ai/scenarioAgentPrompt.ts` — static rules first, fenced
  DATA blocks last (draft, roleplay-readable document catalogue, likely
  relevant docs, research); fence markers in untrusted text are flattened.
- **Inspector** `admin-scenario-inspect` builds the scenario from the draft
  (`src/shared/scenarios/draftToScenario.ts`, parity-tested against the
  consumer's `adminOverrideToScenario`), loads the server simulation config,
  runs the real roleplay retrieval, and returns the exact
  `buildCustomerSystemPrompt` text + passages. Read-only. Gated
  `scenarios.read`, but the briefing half also needs `scenarios.write` or
  `simulation.read`, the passages half `scenarios.write` or
  `knowledge.read` (global AI-tuning notes are withheld otherwise).
- **Test drive** (`simulator/`) calls the public `ai-roleplay` /
  `ai-evaluate` with `preview: true`, `allowTelemetry: false` and an
  EXPLICIT `promptOverrides` (without one, preview falls back to the SAVED
  row's notes). Nothing is recorded. For a library scenario it runs the
  EFFECTIVE draft (`withBaseFallback`: blank fields inherit the built-in
  text, exactly what trainees get). An owner who ends on their own opening
  line is neither scored nor counted as a test. Sessions are per admin
  account (`setSimulatorSessionsOwner`). English only — French is tested
  through the trainee-app frame. Voice/real UI: "Open in the trainee app"
  (the `/?pbt_preview=1` iframe protocol, in a phone frame).
  **`isPreviewMode()` requires BOTH the query param and being framed**
  (`frame-ancestors 'self'`): typing `/?pbt_preview=1` into a tab must not
  buy the Terms/quiz skip and the no-telemetry, no-history mode. Re-runs
  are generation-guarded in `useTextChat` (a reply from a reset
  conversation is dropped) and the frame's Start buttons are disabled while
  a run is starting.
- **Publishing**: one row per scenario — `visible` is the publish switch
  (no server-side drafts). Unsaved work (draft + assistant transcript +
  step + tested flag) persists locally PER ADMIN ACCOUNT (`localDrafts.ts`,
  `pbt:admin:studio_drafts:<userId>`), so leaving never loses work.
  **Resume never reverts anyone else's work**: `rebaseLocalDraft` re-applies
  only the admin's own edits (vs. the version they started from) over the
  CURRENT server draft, and publish state always comes from the server.
  Save keeps the old builder's rules: sparse overrides for library scenarios
  (`diffAgainstBase`), server-managed columns stripped, last-visible guard;
  saving over a soft-deleted scenario is a 409 (restore via Audit, or
  duplicate).
- **Species** (`src/shared/scenarios/species.ts`): absent = dog —
  EVERYWHERE, retrieval included. Prompt builders swap dog→cat wording ONLY
  for `species === 'cat'` (dog prompts stay byte-identical — parity
  fixtures); `canine` is deliberately not in the word map (product lines,
  anatomy). Canine trial figures are never presented as feline evidence:
  the cat prompts drop the percentages, the canine `clinical:reference` seed
  and the dog-owner study are filed `species: ['dog','puppy']` (the cat
  study `['cat']`, plus a cat-scoped `clinical:reference-cat` seed), and a
  cat prompt's retrieved block carries a framing line ("these passages were
  written about dogs — figures are canine"). Every scenario's retrieval
  carries its species as a HARD scope (`retrievalSpeciesFor`: absent →
  `dog`, dog under 1 → `puppy`, cat → `cat`), so a cat-only document never
  grounds a dog scenario either; the browser's provenance retrieval
  (`rag-retrieve`) honours a client species since it can only narrow.
  `Puppy (<1)` displays as "Kitten (<1)" / "Chaton (<1)" for cats. The
  column is migration `20260925000000_scenario_species.sql` — **applied to
  production 2026-09-27**. The degrade path is kept for a project that has
  not run it: `admin-scenario-overrides` retries the save without the
  column and returns `_notice: 'species_column_missing'`, `flags-resolve`
  tries `species` → focus/knowledge → base columns (a genuinely MISSING
  column is remembered 10 min; a transient error is not), and the Studio
  probes `?op=capabilities` and refuses to publish a CAT scenario while
  species can't be stored. The assistant's attachable catalogue and the
  readiness checklist respect the species scope.
- **Public snapshot is minimal.** `flags-resolve` is anonymous + cached, so
  `publicOverrideRows` nulls `prompt_prefix` / `prompt_suffix` on every row
  (the admin's AI notes — the answer key — are loaded server-side by
  `_overrideId`) and reduces a hidden row to `{scenario_id, visible:false,
  sort_order}`; `publicSimulationConfig` drops the global customer / scorer
  prefix and suffix. Nothing the trainee app renders was removed.
- **Saves are bounded and concurrent-safe.** `validateOverride` caps every
  text column (`SCENARIO_LIMITS`: backstory 4000, opening line 1000, notes
  2000, titles 120; card fields are also DB CHECKs), requires notes for a
  `custom` pushback, and clamps `sort_order`; the body is ≤ 64 KB. A save may
  carry `baseUpdatedAt` (the row's `updated_at` the editor loaded, `null` =
  no row): a mismatch is **409 `{code:'stale', current}`** and the editor
  re-applies only the admin's own edits over the row that won
  (`rebaseLocalDraft`) and asks them to save again. An existing row is
  UPDATED behind `deleted_at is null`, so a concurrent soft-delete is a 409
  too, never a save into a tombstone. `sanitizeScenario` (every AI call)
  keeps only known `Scenario` keys and caps every string
  (`SCENARIO_WIRE_MAX`: prose truncated, labels/ids rejected).
- **Categories** (`src/shared/scenarios/objectionCategories.ts`). Structure:
  **Category** (a subject — Weight management, Probiotics, GI — and the
  KNOWLEDGE CONTAINER: `knowledgeSlugs` + optional `focusArea` topic) →
  **Objection** (what an owner says; animals; coaching; ONE category) →
  **Scenario** (inherits its category's knowledge unless it picks its own:
  own documents/topic REPLACE the category's — `effectiveKnowledge`,
  `source: 'scenario' | 'category' | 'library'`). The animal is a filter
  across categories, never a category. Built-in categories:
  `everyday-nutrition` (cost, breeder-advice, raw-food, brand-switch),
  `weight` (weight-denial), `prescription-diets` (rx-diet); `custom` has
  none (`BUILT_IN_OBJECTION_CATEGORY`). Built-ins carry NO knowledge by
  default (dog prompts stay byte-identical) and are editable (a stored row
  with the same id = the admin's edit: name, French name, knowledge) but
  never deletable; team categories are `category:<slug>` in
  `scenario_objection_categories`. `mergeCategories(stored)` is the one
  merge; `categoryKnowledgeFor(objId, team, categories)` the one lookup.
  Category knowledge is ALWAYS server-loaded for the AI
  (`_shared/ai.ts::loadCategoryKnowledge`, 60 s cache, fail-open, skipped
  when the scenario has its own) and fed to
  `scenarioRetrievalFilters(s, { categoryKnowledge })` — never from a
  request body; inherited slugs ride `inheritedDocs: true` (SOFT, see
  "Knowledge scopes"). The species scope stays HARD, so one category can
  hold dog and cat documents side by side: each scenario reads only its
  animal's. The category editor lists attached documents some of its
  scenarios can't read (`categoryDocReach`), and a document uploaded for a
  category that covers BOTH animals starts with no animal ticked (or the
  assistant's reading) — never "every animal" (`categoryUploadStartSpecies`). `flags-resolve` publishes `snapshot.objectionCategories`
  (stored rows; a failed cold read = degraded, `no-store`) so the trainee
  app groups and filters by category and its provenance retrieval matches.
  `admin-objections` ops `upsert-category` (`baseUpdatedAt` → 409 `stale`;
  duplicate names refused; ≤ 50 team categories; knowledge slugs not live
  in `knowledge_documents` are dropped and listed in `_dropped`),
  `delete-category` (built-ins 400; 409 `in_use` while any non-deleted
  objection — retired included — uses it; re-checked after the write and
  undone if one appeared), `restore-category`. An objection can't be
  restored into a deleted category (409 `category_deleted`), and an
  upsert re-checks its category after the write (rolled back if it
  vanished). The
  inspector reports `knowledgeSource` + `knowledgeCategory`; the assistant's
  DATA block lists OBJECTION CATEGORIES with their objections.
- **Objections** (`src/shared/scenarios/objections.ts` — ONE contract for
  the consumer, admin and functions). Built-ins = the seven code ids
  (unchanged). TEAM objections live in `scenario_objections` (migration
  `20261012000000_scenario_objections.sql`): id `team:<slug>` (DB CHECK),
  `species[]` (dog/cat, never empty), a REQUIRED `category_id` (built-in or
  a live team category — checked by `admin-objections`), optional French
  name/line, and coaching lists shaped like `PushbackKnowledge`. Studio tab
  `#/scenarios/categories` (old `#/scenarios/objections` links are
  rewritten by `legacyRoute()`; `admin/src/scenario-studio/objections/`
  — objections are edited inside their category); endpoint `admin-objections`
  (GET `scenarios.read`; POST `scenarios.write`: `upsert` with
  `baseUpdatedAt` → 409 `stale`, duplicate names refused, ≤ 100 live;
  `delete` refused 409 `in_use` while any non-deleted scenario uses it, then
  soft delete; `restore`). Retire = `visible:false`: hidden from every
  picker, scenarios on it still play. `flags-resolve` publishes them as
  `snapshot.objections` with ONLY the three trainee-hint lists
  (`publicObjection`: `rootConcerns` — what the AI owner hides until asked —
  and `watchOuts` stay server-side, like the admin's AI notes); a snapshot
  built on a failed COLD objections read is served `no-store` and not
  cached. `_shared/ai.ts::loadSimulationConfig` merges their coaching into
  the server-loaded config (a hand-written AI-tuning entry for the same id
  wins; an objection with no coaching at all adds nothing — the customer
  prompt reads only `rootConcerns`, the scorer and coach read every list),
  so prompts treat them like built-ins — never from a request body. Deleting an objection is refused while a non-deleted
  scenario uses it; Audit → Revert refuses to restore a scenario onto a
  deleted one (409 "restore the objection first"); usage also counts
  trainees' own scenarios (informational). A library (`seed:`) scenario
  re-pointed at an objection the client can't resolve is HIDDEN
  (`overridePushbackUnresolvable`), never played with the shipped
  objection under the other one's story. The three trainee-hint lists
  have optional French versions (`coachingFr`, stored INSIDE the
  `coaching` jsonb as `fr` — no column; published by `publicObjection`;
  edited in the objection editor's "French version"): a French trainee
  sees, per group, the French list, else the English one, else the generic
  French cues (`scenarioHintCues`); an upsert that omits `coachingFr`
  keeps the stored lists. `rootConcerns` / `watchOuts` stay English-only
  (AI-side). `resolveObjection(id, team)` is the ONE resolver
  (consumer `adminOverrideToScenario`/`applyScenarioOverride` and shared
  `draftToScenario` stay in parity). `admin-scenario-overrides` accepts a
  `team:` pushback id only if that objection exists. The assistant lists
  them in its DATA block and the normaliser accepts their ids/titles
  (`AgentNormalizeContext.objections`), dropping one proposed for the wrong
  animal. The Pushback step offers category chips (with counts) → that
  category's objections → "Something else", plus "+ New objection in
  <category>" / "+ New category" inline; the Knowledge step's default tile
  is "Use the <Category> knowledge" (overrides: documents / one topic for
  this scenario only; "whole library" appears only when the category has
  no knowledge). The category editor attaches documents (roleplay-readable
  only) and uploads new ones with the category's defaults (topic, roleplay +
  scoring, its objections' animals; needs `knowledge.write`). Retrieval for a `custom` ("Other")
  pushback with notes now searches on the notes (first 160 chars) instead
  of the generic "Other pushback" title (`scenarioRetrievalQuery`) — a
  deliberate change: dog prompts stay byte-identical from the builders, but
  such a scenario can now retrieve different (relevant) passages.
- **Add to library** (trainee-built scenarios): a trainee's scenario reaches
  other trainees only as an `admin:` COPY — the Studio card's "Add to
  library" opens an unsaved hidden copy (trainee's title and species, no
  "(copy)"), whose first save sends `copied_from = 'user:<id>'`
  (display-only provenance, stripped from the public snapshot; Duplicate
  sets it too). Once a copy exists the card reads "In the library" with
  "Open library version". The Studio never writes `user:` overrides (the old
  builder did, and told the admin "trainees can see it now" — they can't;
  the consumer ignores `user:` rows). Gallery filters: status, source,
  Animal, Objection.
- **Scenario Author** system role (`scenario_author`): scenarios read/write,
  knowledge read/write, preview. Lands on the Studio. Self-installs via
  `admin-roles::ensureSystemRoles` (no migration); until someone with
  `team.read` opens People, `resolveAccess` falls back to the code preset
  for a SYSTEM role the table lacks. It sees the full AI briefing (incl.
  the global AI-tuning notes, read-only) and may edit/remove knowledge
  documents — **except the Fecal Scan**: `admin-knowledge` refuses an
  `update`/`delete` on a `fecal:*` slug or a scope that adds `fecal-scan`
  without `simulation.write` (`touchesFecalScan`).
- **Assistant safety rails** (from the 2026-09-27 audit): cards are built
  against the draft at reply time, so Apply compares each proposed field
  with the draft NOW and keeps the admin's own later edit (`/before` in the
  surface data model); a documents proposal the browser's library can't
  vouch for (loading, unreadable, other species) is explained, not silently
  dropped; `<SurfaceBoundary>` (the only error boundary under `admin/src`)
  keeps a malformed persisted card from taking the Studio down; the
  renderer refuses cyclic/deep component trees; result pills are capped and
  the server leaves a margin on `[tool_result]` turns so the admin's own
  words are never what the turn cap cuts. Local drafts report whether the
  browser actually kept them (`writeLocalDraft` → boolean; full storage
  drops the oldest entries and retries once).
- **End-to-end check (repeatable):** the `pbt-e2e-tester` agent
  (`.claude/agents/pbt-e2e-tester.md`) runs `scripts/e2e/studio-e2e.mjs`
  against a DEPLOYED site (PR preview — it shares the prod database) as a
  throwaway Scenario Author (`qa-account.mjs`, publishable key only):
  per-animal categories with knowledge uploaded from the category editor,
  objections, a scenario per animal through the seven steps (saved hidden,
  never published), marker words proving the preview and briefing read the
  right document and never the other animal's, Test drive conversation +
  score, the trainee-app frame, and a cross-contamination probe; then
  `cleanup.sql` hard-deletes everything (admin deletes are soft) and must
  show zero rows. Fixtures: `scripts/e2e/fixtures.mjs` ("QA E2E", markers
  BRIGHTBITE / RIVULET).
- **Layout** (2026-10-15): the builder's assistant column folds to a 56 px
  rail ("Hide assistant"; remembered in `pbt:admin:studio_assistant_collapsed`;
  a reply while folded shows a dot, never springs it open) and is a drawer
  from a floating "Assistant" button below the docking width. Choice tiles
  sit side by side (Dog | Cat, 2 × 2 drivers / difficulty, compact knowledge
  rows — `stepParts.tsx` `ColumnsGrid`/`FourUpGrid`, `OptionTile
  layout="row"`). An empty gallery filter offers the scenario that fits it
  ("Create a cat scenario in Weight management", builder pre-filled with the
  animal and objection; `galleryEmpty.ts`, `scenarios.write` only; never
  under From trainees) with "Show all scenarios" as the secondary action.
- UI vocabulary: `ui.tsx` (never put step content inside `<Glass>` or any
  transformed ancestor — `backdrop-filter`/`transform` trap in-place
  `position: fixed` modals; `.pbt-studio-in` uses fill-mode `backwards` for
  that reason). Offline review: `npm run dev:admin-mock` (fixtures in
  `admin/src/dev/mockStudio.ts`).

## Auth (anonymous-first)

- Supabase client lazy-loaded from env vars; missing env = banner hidden, app still works.
- `AccountUpgradeModal` does sign-up (no verification) and sign-in.
- On sign-up: snapshot of `localStorage` profile + sessions uploaded to `profiles` + `training_sessions` tables (after claiming this device's anonymous server rows — see "AI integration" → trust boundary).
- `useCloudSync` debounce-mirrors profile changes (incl. `theme` + `locale`)
  once signed in; cloud `locale` applies on a fresh device only when no
  explicit local choice exists.
- Email verification UI exists (verify-pending pane + 60s resend cooldown in
  `AccountUpgradeModal`) but is gated behind `FLAGS.EMAIL_VERIFICATION` in
  `src/app/flags.ts` (currently OFF — users sign in immediately).
- **Account deletion** (self-service): `netlify/functions/account-delete.ts`
  (`requireUser()` in `_shared/admin.ts`) — JWT-verified, last-active-admin
  guard, explicit deletes for every `on delete set null` relation before
  `auth.admin.deleteUser`. UI: typed-confirm `DeleteAccountModal` in Settings,
  which wipes local storage and reloads on success.
- **Admin passwords** (`admin/src/lib/passwords.ts`, `screens/PasswordScreens.tsx`,
  `screens/TemporaryPassword.tsx`): a key button by Sign out opens "Change
  password" (`supabase.auth.updateUser({ password, data: {
  must_change_password: false } })`, 12–72 chars). People → user → Manage
  → "Set a temporary password" (`team.manage`; never yourself; an owner's
  only by an owner) calls `admin-user-actions` op `set_password`, which
  also refuses a non-owner setting the password of an account holding
  permissions they don't, and sets `user_metadata.must_change_password`;
  signing in with that flag shows a blocking "Choose your own password"
  screen before the portal. The password is never logged, audited or
  returned.
- **Privacy opt-out** (spec §8.3): `pbt:allow_training_use` read via
  `src/lib/privacy.ts`; gates `logEvent`, AI call/turn telemetry, and RAG
  document assembly. The user's own sessions/feedback/reports are NOT gated.

## Fecal Scan (stool assessment, RAG showcase)

A supportive stool-assessment aid for vet techs — **not a diagnostic**. The
tech picks a chart (Adult dog · Puppy 8 wk+ · Cat), photographs the stool, and
gets the Royal Canin fecal score (1 → 5) with a confidence rating, the chart's
reference photo side by side, and the exact chart passages the answer was
grounded in. Spec: `docs/superpowers/specs/2026-09-21-fecal-scan-design.md`.

The ONLY knowledge the feature uses is the three Royal Canin charts
(`resources/fecal-charts/*.pdf`, VGI/064/0324 + VGI/066/0324), transcribed
verbatim in `src/data/knowledge/fecalCharts.ts` (+ reference photos in
`public/fecal-scan/<species>/<score>.jpg`). Never add outside sources.

Pipeline (`netlify/functions/ai-fecal-scan.ts`, mirrors `ai-vision`):
1. **Observe** — multimodal JSON, chart-free neutral description.
2. **Retrieve** — `retrieveChunks(observationText, { filters: { tool:
   'fecal-scan', species } })` against `knowledge_chunks` (pgvector) — a HARD
   scope, not a slug list, so an admin can add a supplement without opening
   the scan to the rest of the corpus (see "Knowledge scopes"). Each chart
   score is its own chunk (`fecalChartChunks`), so the top-k (k = 8) are the
   nearest *scores*. Any `fecal:<other species>` chunk is dropped whatever
   its tags say.
3. **Ground** — the scorer ALWAYS gets the whole chart: retrieved passages
   verbatim + every score retrieval missed from the code module (one
   `similarity: null` chunk). Retrieval ranks and admits supplements; it
   never narrows the answer (k < chart size once made scores unreachable).
   Passages are labelled chart vs clinic supplement (`kind`); a supplement
   can never add or override a score. `source` = `'rag'` if anything was
   retrieved, else `'bundled'`.
4. **Score** — multimodal JSON, calibrated-confidence prompt;
   `normalizeFecalScanResult` snaps a non-chart answer to the nearest chart
   score (confidence ≤ 0.4) and re-derives the band from the chart (puppy
   score 3 splits by `breedSize`). A missing/NaN score is a 502 `upstream`.
   French: the scorer returns translated observations.
- **Exact-reference shortcut** (`src/shared/ai/imageHash.ts`): a photo that
  IS a chart photo is answered from the chart — needs aspect ±10 %, dHash ≤ 6
  AND 32×32 luma MAD ≤ 2 (dHash alone matched 62/108 plain silhouettes).
- Reference photos load from disk (`[functions."ai-fecal-scan"]
  included_files` in `netlify.toml`), with a guarded HTTP fallback (200 +
  `image/jpeg` + JPEG magic, 4 s timeout, `DEPLOY_URL` origin).
- Telemetry: one `'fecal_scan'` row + one `'retrieval'` row per scan.

Knowledge base: the charts are code-seed documents `fecal:dog|cat|puppy`,
seeded automatically on every deploy (see "Knowledge base seeding"; by hand:
`npm run knowledge:sync`, which also proves retrieval by checking the 3.5
passage ranks first). Netlify masks `SUPABASE_SERVICE_ROLE_KEY` as a secret,
so local `netlify dev` always reports `source: 'bundled'`; `'rag'` needs a
deploy or a real key. Migration `20260921000000_fecal_scan.sql` adds the
`fecal_scan` telemetry call type + the `nav.sidebar.fecalScan.enabled` flag row.

UI: `src/screens/FecalScanScreen.tsx` + `src/features/fecal-scan/*`
(capture card, capture modal, result card, grounding panel, full chart
sheet); hook `useFecalScan`; service `fecalScanService.ts`;
image prep shared with Pet Vision in `src/lib/imagePrep.ts`. Entry points:
Home tile, desktop sidebar (`nav.sidebar.fecalScan.enabled`), Pet Analyzer
cross-link. Catalogs `src/i18n/{en,fr}/fecalScan.ts`; FR chart text overlay
`src/i18n/fr/data/fecalCharts.ts` via `dataL10n/fecalCharts.ts`.

**Capture is a modal, not a drop zone** (mobile-first). The card launches
`CaptureModal` (portal; full screen on a phone, 560 px dialog from `sm`;
always dark): camera → **review** (Retake / Start scan) → the stepper runs
in the modal → it closes onto the result. Nothing reaches `ai-fecal-scan`
until Start scan. Load-bearing details:
- The shot is cropped to what the `object-fit: cover` viewfinder showed
  (`visibleRegion` in `CameraCapture.tsx`) — what you frame is what's scored.
- `photoQuality.ts` flags a clearly blurry / dark photo (Retake becomes
  primary, "Scan anyway" secondary). Advisory only; thresholds are pinned
  against the chart photos in `photoQuality.test.ts` — re-run it if you
  change the metric. No "too bright" check on purpose (white backgrounds).
- The modal closes only on a `done` it saw follow an `analyzing` it started
  (the page can still hold the previous result's `done`). Closing mid-scan
  or on an error calls `reset()`; the page itself never renders progress
  or scan errors.
- The `fecal_scan` event carries `photoIssue` + `retakes`.

## Admin dashboard (admin/)

Second Vite entry of the main repo (`admin.html` → `admin/src/main.tsx`),
served at `/admin` from the same Netlify deploy. Auth + cross-user reads are
server-side: `netlify/functions/admin-*` verify the caller's Supabase JWT,
check `profiles.is_admin` via the service role, then query Supabase. The
browser never holds `SUPABASE_SERVICE_ROLE_KEY`.

Migrations (34 files, all hand-run; all applied to production —
`npm run verify:db` proves the live project has every relation AND column
the code uses). Each
file's header explains it in full:
- `20260504000000_init.sql` — `profiles`, `training_sessions`, `pet_records`
- `20260507000000_admin_telemetry.sql` — `is_admin`, AI call/turn telemetry,
  `user_scenarios`, `analyzer_events`, `nav_events`, `rag_export_v1` view
- `20260507100000_rag_documents.sql` — `rag_documents` table; drops the
  cross-user admin RLS policies (replaced by Netlify Function gating)
- `20260507200000_user_scenarios_full_details.sql` — persona/driver/context
  columns on `user_scenarios`
- `20260508000000_admin_flags.sql` — `flags`, `flag_rules`,
  `scenario_overrides`, `admin_audit_log`
- `20260508100000_scenario_builder_fields.sql` — card + authored-scenario
  fields on `scenario_overrides` (`admin:<uuid>` scenarios)
- `20260601000000_phase2_june.sql` — Pet Vision columns on `analyzer_events`
  (source/age_estimate/breed_confidence/dermatitis), `session_feedback` +
  `platform_reports` tables (anonymous-safe insert, admin select), and the
  `vision` AI call type
- `20260602000000_simulation_config.sql` — singleton `simulation_config`
  (id='global', jsonb), admin-only RLS; audit-log entity type extended
- `20260701000000_user_management.sql` — `profiles.disabled` (mirrored to a
  Supabase Auth ban); audit-log entity type extended to include `user`
- `20260702000000_rag_foundation.sql` — `knowledge_documents` (ingested
  knowledge base; now seeded automatically — see "Knowledge base seeding")
  + `rag_chunks` (embedding-ready session
  exchange/coaching chunks with tag filters, written by `ragDocument.ts`)
- `20260703000000_rag_vectors.sql` — pgvector, `knowledge_chunks`
  (vector(768), gemini-embedding-001) + `match_knowledge_chunks()`
- `20260801000000_profile_locale.sql` — `profiles.locale` (regex CHECK, not an
  enum — future locales need no migration); applied to prod 2026-08
- `20260805000000_rbac_invites_email.sql` — `admin_roles` (7 system presets +
  custom), `profiles.admin_role` + `permission_overrides` (with triggers that
  keep the legacy `is_admin` flag in lockstep), `admin_invites`,
  `email_settings`, `email_templates`, `email_log`; audit-log entity types
  extended with role/invite/email_settings/email_template. Applied to prod
  2026-08
- `20260814000000_scenario_knowledge.sql` — `scenario_overrides.focus_area`
  + `knowledge_slugs`; doc-slug-aware `match_knowledge_chunks`
- `20260816000000_knowledge_safety.sql` — `knowledge_documents.deleted_at`
  (soft delete / "Recently deleted"); retrieval ignores deleted docs
- `20260825000000_flags_rls.sql` — RLS on `flags` (service-role only)
- `20260825100000_rag_export_view_security.sql` — `rag_export_v1` becomes
  security-invoker, select revoked from `authenticated`
- `20260827000000_audit_report_entity.sql` — audit-log entity type `report`
- `20260911000000_server_authoritative_scores.sql` — trigger on
  `training_sessions` rejecting client (`authenticated`/`anon`) writes to
  `score_report` / `score_overall`; only the service role (`ai-evaluate`)
  may set them. **Must be applied before deploying the server-side AI
  functions** — until it is, the client-side forgery hole stays open (the app
  still works either way)
- `20260917000000_advisor_hardening.sql` — Supabase security-linter fixes
  (pinned `search_path` on trigger functions)
- `20260921000000_fecal_scan.sql` — `fecal_scan` call type + sidebar flag row
- `20260922000000_knowledge_scopes.sql` — backfills `tags.tools/species`,
  re-creates `match_knowledge_chunks` with `doc_slug`/`doc_title` (see
  "Knowledge scopes")
- `20260923000000_knowledge_sync_lease.sql` — `knowledge_sync_lease`
  (single row, RLS on with no policies) + `knowledge_sync_try_lease` /
  `knowledge_sync_release_lease` (SECURITY DEFINER, execute = service_role
  only) and an explicit `match_knowledge_chunks` grant to service_role. The
  sync fails closed (logs, keeps the stored corpus) until it exists. Applied
  to prod 2026-09-23
- `20260925000000_scenario_species.sql` — `scenario_overrides.species`
  ('dog' | 'cat', null = dog). Written 2026-09-25 (deferred at the owner's
  request), **applied to prod 2026-09-27** (verified: column + CHECK +
  comment; 26 relations / 282 columns present). The code keeps a degrade
  path for a project that has not run it (see "Scenario Studio").
- `20261012000000_scenario_objections.sql` — `scenario_objection_categories`
  (categories + their knowledge; built-in ids or `category:<slug>`),
  `scenario_objections` (team objections with a required `category_id`;
  both RLS on / no policies), `user_scenarios.species`,
  `scenario_overrides.copied_from`, audit entities `scenario_objection` +
  `scenario_objection_category`. **Applied to prod 2026-10-12** (through
  the SQL endpoint in parts — `apply_migration` waits on a confirmation for
  any DROP and times out — and recorded in the migration history; verified:
  both tables RLS on / no policies / no anon or authenticated grants, every
  constraint, trigger and column). The degrade paths stay for a project
  that has not run it.
- `20261013000000_scenario_success_criteria.sql` —
  `scenario_overrides.success_criteria` (text, CHECK ≤ 1500), the scorer's
  per-scenario criteria. **Applied to prod 2026-10-13** (verified: column,
  CHECK, comment). Degrade path: `admin-scenario-overrides` retries the save
  without it (`_notice: 'success_criteria_column_missing'`, toasted by the
  Studio) and `loadPromptOverrides` falls back to the notes alone.
- `20261014000000_flag_switches.sql` — seeds `screen.fecalScan.enabled`;
  turns `component.chat.coach_drawer` into the coach-hints switch (default
  ON, guarded on its old "(planned)" description); refreshes the voice /
  journey-strip / greeting-override descriptions and the Content Manager
  role's "simulation tuning" description (each guarded on the old text).
- `20261015000000_anonymous_sessions.sql` — anonymous sessions in
  `training_sessions`: `user_id` nullable, `anon_session_id` (8–64 chars;
  CHECK one owner), `locale` (regex CHECK), `origin` ('app' |
  'reconstructed'), partial index on `anon_session_id`; then an idempotent
  BACKFILL rebuilding one 'reconstructed' row per anonymous TEXT session the
  app announced with a `session_open` event (when, objection, mode, device,
  scorecard reached or `session_abandon`; no transcript, no score — never
  stored). Anonymous voice sessions before it logged no `session_open` and
  can't be rebuilt. The backfill distrusts `nav_events` (anonymous-insertable,
  client-stamped): events from 2026-05-01 to the 2026-10-16 cutoff only,
  leave / scorecard moments within 6 h of the open, durations clamped before
  the cast. Must be applied BEFORE deploying the release — signed-in saves,
  scores, the backfill and `session-save` all write the new columns.
  **Applied to prod 2026-10-15** (just before PR #30 deployed; verified:
  `user_id` nullable, the three columns, four CHECKs, the partial index, RLS
  unchanged; 114 sessions rebuilt — 60 on 1 Oct from 30 devices — and the
  one id already present skipped).
- `20261027000000_cat_scenarios_flag.sql` — seeds `scenario.cat.enabled`
  (surface `scenario`, default OFF): the cat switch (see Routing → Feature
  switches). Applied to production (migration history: 2026-10-27); the
  code default is off either way, which is the intended launch state.
- `20261104000000_knowledge_source_snapshots.sql` — `knowledge_source_snapshots`
  (corpus, slug, content, content_hash, source_hash, meta; RLS on, no
  policies, client grants revoked): the private text of the external
  corpora (see "External corpora"). **Applied to prod 2026-11-04.** Rows
  uploaded 2026-11-06 (academy 131 / 131, feline 59 / 59, every
  sha256(content) = its manifest pin; production writes are insert-only,
  `ON CONFLICT DO NOTHING`). A later pin change needs its row uploaded
  before the gate is opened, or the corpus skips itself (loudly).
- `20261106000000_echo_quiz_results.sql` — `echo_quiz_results` (one row per
  completed ECHO quiz: owner `user_id` XOR `anon_session_id`, `source` app |
  profile_backfill, answers / tie-breaker jsonb, server-derived drivers +
  tally, timings, `review_status` auto | include | exclude + note / reviewer;
  RLS on, no policies, no client grants) + an idempotent backfill of one
  `profile_backfill` row per profile with an `echo_tally`. **Applied to prod
  2026-11-06** (verified: 18 columns, 14 CHECKs, 5 indexes, RLS on / no
  policies / service_role only; 32 of 32 profiles backfilled).
- `20261106000100_audit_echo_quiz_entity.sql` — adds `echo_quiz` to the
  audit-log entity CHECK. Superseded by the next file (its constraint
  includes `echo_quiz`); recorded in the history 2026-11-07.
- `20261107000000_scenario_tags_archive.sql` — `scenario_tags` +
  `scenario_tag_assignments` (RLS on / no policies / no client grants),
  `scenario_overrides.archived_at` / `archived_by`, audit entities
  `scenario_tag` + `echo_quiz`. **Applied to prod 2026-11-07** (verified).
- `20261107000100_category_icons.sql` — `scenario_objection_categories.icon`
  (CHECK = the 16 keys in `categoryIcons.ts`). **Applied to prod 2026-11-07.**

June (Phase 2) admin screens: **Feedback** (`admin-feedback` → `session_feedback`),
**Platform Reports** (`admin-reports` → `platform_reports`), and **Simulation**
(`admin-simulation-config` → `simulation_config`). Pet Vision data surfaces in
the existing **Pet Analyzer** screen via `analyzer_events`.

August admin screens: **Team & roles** — members, invitations, and a role /
permission matrix editor backed by `admin-roles` + `admin-invites`; **Email** —
branded transactional templates with a live preview, provider settings
(Resend or SMTP), and a delivery log.

**Admin navigation** (`admin/src/primitives/nav.ts` + `Sidebar.tsx`): a left
rail of 4 sections over 10 destinations, replacing the old 18-link wrapping
pill bar. Related screens are tabs of one destination (Analytics =
overview/trainees/sessions/skills/echo/engagement/quality/analyzer, People =
users/admins/roles/invites, Scenario Studio = studio/categories/trainee-built,
…); Knowledge and AI tuning (the old "Simulation" screen) are destinations of
their own. Monitor holds Analytics and **Feedback** (Session feedback ·
Platform reports — moved from Content on 2026-10-15; `#/feedback/…` URLs
unchanged). Old `#/library/…`, `#/overview`, `#/activity/…`,
`#/analytics/insights` and `#/analytics/traffic` hashes are rewritten by
`legacyRoute()`. The rail collapses to icons and becomes a drawer under
900px. Location is in the URL hash (`#/people/roles`; an optional third
segment names a record — `#/analytics/trainees/<user id>`,
`#/analytics/sessions/<session id>`, see `admin/src/lib/route.ts`) — still no
router library, just a parsed hash. Screens stay unaware of tabs: a
destination publishes them via `SectionTabsProvider` and `ContextBar` renders
the strip. **Adding a screen means adding it to `NAV_SECTIONS` with its
`requires` permission**, not to a flat list. The foot of the rail carries a
**Documentation** link (every admin, new tab) to the Notion admin handbook —
`DOCUMENTATION_URL` in `nav.ts`; the Notion page must stay shared with the
client's admins for it to open.

July admin screens (§3.2): **User & admin management** — the Users screen +
User modal "Manage" tab do account write-ops via `admin-user-actions`
(promote/demote admin, disable/enable, create, delete) with self-lockout +
last-admin guards; `admin-users` now returns `disabled` + `email`; the user
modal links to the person's Analytics profile ("Full analytics →"). The
Insights and Traffic screens became the Skills and Engagement tabs of
**Analytics** (see "Admin Analytics" below). **AI Quality** doubles as the
observability layer: alert-threshold banner (`ALERT_THRESHOLDS`),
failure-rate/latency/cost trends, per-model breakdown, and scoring failures
(low *training* scores moved to the Sessions tab and the Overview). **RAG foundation** — `admin-knowledge` function
(list/upsert/update/delete; the corpus now seeds itself — see "Knowledge base seeding") and per-session
`rag_chunks` written alongside `rag_documents`.

## Admin Analytics (`admin/src/analytics/`)

Spec: `docs/superpowers/specs/2026-10-15-analytics-redesign-design.md`. ONE
destination (Monitor → **Analytics**) replaces Overview, Analytics
[Insights · Traffic · AI quality] and Activity [Sessions · Pet Analyzer],
which repeated each other. Tabs (`AnalyticsDestination.tsx`):

| Tab | Permission | What it answers |
|---|---|---|
| Overview (`OverviewTab`) | `overview.read` | the team at a glance: narrative headline, KPIs vs previous period, activity, skills, "Needs your attention", leaders, getting-started funnel |
| Trainees (`TraineesTab`, `trainee/`) | `sessions.read` | roster with status / momentum / streaks → **profile** at `#/analytics/trainees/<id>`: coaching notes, score progression vs team, skills vs team, objections, practice calendar & habits, sessions, feedback, app activity |
| Sessions (`SessionsTab`) | `sessions.read` | every conversation, filterable / sortable / exportable; `#/analytics/sessions/<id>` opens one (transcript fetched on open) |
| Skills (`SkillsTab`) | `insights.read` | outcomes: score trend, skills, objection × skill heat table, difficulty, ECHO driver matchups, distribution, owner mood, trainee feedback |
| ECHO (`EchoTab`) | `insights.read` (review: `insights.review`) | ECHO quiz results and their data quality — see "ECHO quiz analytics" |
| Engagement (`EngagementTab`) | `analytics.read` | app usage: visitors, when (weekday × hour), feature adoption, onboarding path, time per screen, return frequency, devices |
| AI quality | `quality.read` | `screens/QualityScreen.tsx` |
| Pet Analyzer | `analyzer.read` | `screens/AnalyzerScreen.tsx` |

A panel that needs ANOTHER permission (Overview's AI health needs
`quality.read`, open reports `reports.read`, …) checks `useAccess().can()`
and never fires a request that would 403.

**Data** — contract `src/shared/analytics/contract.ts` (types only):
- `admin-sessions?view=summary` → `SessionSummary` (`&lite=1` for all-time
  lifetime figures: jsonb paths only, no transcript or full report; derived in
  `src/shared/analytics/sessionSummary.ts`: skills, start time, scenario
  source/title/species, owner's final mood from `transcript[].emotion`, owner
  sentiment start/end, words per reply, median reply time, coach hints from
  `coach_hint_request` events, key wins/misses). `?id=` = one full row.
- `admin-analytics` (GET): `op=directory` (`sessions.read`; names for every
  analytics screen — email only with `team.read`, so an Analyst sees names
  without people-management rights; role + disabled flags are included so
  staff and disabled accounts stay out of trainee nudges), `op=engagement` (`analytics.read`;
  nav_events aggregated server-side by `src/shared/analytics/engagement.ts`
  in the admin's timezone), `op=trainee&id=` (`sessions.read`; each optional
  section only with its own permission, the rest named in `withheld`).
- **Paging**: Supabase answers ≤ 1,000 rows per request whatever `.limit()`
  says. Every admin list read pages with `.range()` through
  `netlify/functions/_shared/paging.ts` (`selectAll`, `truncated` when the
  hard cap stops it) — never add a list read that doesn't.
- Client: `admin/src/data/cache.ts` (keyed cache, 60 s stale-while-revalidate,
  shared by all tabs; keeps a failed read's HTTP status — decide "not found"
  on 404, never on wording; `App` resets it whenever the signed-in admin
  changes, since sign-out doesn't reload) behind the hooks in
  `admin/src/analytics/data.ts`.
  Sessions are fetched for twice the window so every headline compares with
  the previous window of the same length.

**Metrics** live in `admin/src/analytics/lib/` (pure, unit-tested) — the ONE
definition of each number: `period.ts` (windows, deltas, buckets),
`metrics.ts` (`isScored`, `sessionStats`, skills, trend, breakdowns),
`trainees.ts` (roster rollup, status, streaks, momentum, `coachingNotes`),
`csv.ts` (formula-injection-safe export), plus each tab's own lib.
A score counts only when the session finished, was scored and the scoring
didn't fail (`isScored`) — never average a missing or failed score as 0.
"Scoring failed" has ONE definition (`scoringFailedOf` in
`src/shared/analytics/sessionSummary.ts`): the old placeholder report, OR a
finished session the app saved with no report at all (since scores became
server-authoritative, a failed scorer persists nothing) — but not a device
backfill, whose score was dropped on purpose (no `model_id`).
Trainee status: Active ≤ 7 days since the last session, At risk 8–21,
Dormant > 21, Not started = never; "New" = joined ≤ 14 days.

**Anonymous sessions** (2026-10-15; see "AI integration" → trust boundary
and migration `20261015000000_anonymous_sessions.sql`). `SessionSummary`
carries `user_id: string | null`, `anon_session_id`, `locale` and
`reconstructed`. The rules live in `admin/src/analytics/lib/who.ts` (+
`who.tsx` for `AnonAvatar` / `DeviceTag` / `RebuiltTag`):
- An anonymous session IS a session — it counts in session counts, finish
  rate and (when scored) every average — but NEVER a person: no trainee,
  name, leader, profile or slipping / never-started nudge. People are counted
  twice: signed-in trainees, and anonymous devices separately
  (`sessionStats.anonDevices`).
- The device tag ("Device 4F2A") is a 4-character HASH of `anon_session_id`;
  the full id never reaches the screen or a CSV.
- Language (`locale`: English / Français / Not recorded before 15 Oct) is a
  Sessions filter and column and a Skills "Score by group" split, next to
  Who (signed-in vs anonymous), animal and source.
- A `reconstructed` row (rebuilt from `nav_events` for anonymous text sessions
  before 15 Oct) shows a "Rebuilt" tag and "Score not recorded"; its animal is
  unknown (`speciesOf` returns null — never split or filtered as a dog). A
  session that didn't finish with no recorded reason reads "Ending not
  recorded" (`endingUnknown`), never "Left early".
- Feedback (now under Monitor) has a Who column and opens the rated session
  in Analytics → Sessions when it exists. Every production rating so far is
  anonymous.

Offline review: `npm run dev:admin-mock` serves a seeded team
(`admin/src/dev/mockAnalytics.ts`) whose summaries, engagement and profiles
are computed with the same shared functions the server runs.

## ECHO quiz analytics (`echo_quiz_results`, Analytics → ECHO)

Spec: `docs/superpowers/specs/2026-11-06-echo-quiz-analytics-design.md`.
Workshops told trainees to "just click A" through the quiz; those results
polluted every ECHO number.
- **Recording**: `useQuiz` captures the FINAL letter, driver and ms per
  question (an undo re-times it), undos, the tie-breaker apart and the total;
  `QuizScreen` → `recordQuizResult` posts it fire-and-forget to
  `echo-quiz-save` (Terms accepted, not preview, opt-out on → nothing sent;
  the server also refuses `allowTelemetry: false` / `preview`). Anonymous
  rows are owned by the device id like anonymous sessions; the sign-in
  backfill claims `Profile.quizResultId` (guarded in the statement). Strict
  body (15 questions once, A–D, ms 0–600 000, ≤ 16 KB), insert-if-absent by
  the client's quiz id, per-IP `echoQuizSave` / `echoQuizClaim` buckets,
  ≤ 50 rows / device / day. The trainee sees nothing different.
- **Flags** (`src/shared/analytics/echoQuality.ts`, computed at READ time,
  thresholds live in the tab): rushed = median ms / answer < 2 s;
  straight-lined = one letter ≥ 70 % (≥ 8 answers) or a run ≥ 6; pattern
  match = a backfilled row whose tally equals an all-same-letter fingerprint
  (`ALL_SAME_LETTER_FINGERPRINTS`, computed from `QUIZ_QUESTIONS`, pinned in
  a test). Review include / exclude wins; staff left out by default.
- **Admin**: `admin-analytics?op=echo` (`insights.read`; paged; device = 4-char
  tag + 16-hex join key from `src/shared/analytics/device.ts`, never the raw
  id; quiz-screen visit counts before recording as labelled context) and
  POST `op: 'echo-review'` (`insights.review`; audited as `echo_quiz`). All
  numbers in `admin/src/analytics/lib/echo.ts`: filters → population
  (staff / backfill toggles; KPIs) → counted (quality rules; distributions).
  CSV per quiz or per answer, device tag only. The Skills matchup reads the
  trainee's LATEST quiz (the device's for anonymous sessions); a flagged one
  = style unknown unless "Include flagged quizzes" (shared settings,
  `echoSettings.ts`, in memory). Mock: `admin/src/dev/mockEcho.ts`.

## Access control (RBAC)

`src/shared/access/permissions.ts` is the single source of truth, imported by
BOTH `admin/src/**` and `netlify/functions/**` — keep it dependency-free.

- 29 permissions in 6 logical categories (`insights.review` — review ECHO
  quiz data — added 2026-11-06; the STORED Admin role row predates it, so an
  owner ticks it in Team & roles); some declare `requires` dependencies
  (`scenarios.write` needs `scenarios.read`), enforced by
  `withImpliedPermissions` / `withoutDependents` in the editor and by
  `sanitizePermissions` on the server.
- 8 system roles (owner, admin, content_manager, scenario_author,
  clinical_reviewer, analyst, support, comms_manager) + admin-authored custom
  roles in `admin_roles`. New presets self-install on the next Team & roles
  load (`ensureSystemRoles`) — no migration.
- `resolveAccess()` merges role permissions with per-user
  `{ grant, revoke }` overrides — **revoke always wins**, and `owner` is
  absolute (holds every permission including ones added later, and cannot be
  partially revoked).
- Every admin Function names its permission: `requireAdmin(req, 'flags.read')`,
  plus `can(ctx, 'flags.write')` for write branches. **Never add an admin
  endpoint without one** — the UI hiding a screen is not a control.
- Escalation guards: you cannot grant a permission you don't hold, only an
  owner may act on an owner, and the active-owner count can never reach zero
  (pre-check + compensating post-check for concurrent demotions).

## Transactional email

`src/shared/email/` — `types.ts` (block model), `render.ts` (branded HTML +
plaintext, pure), `defaults.ts` (shipped templates + their declared variables).
The admin editor and the sender call the same `renderEmail`, so the preview
pane is byte-identical to what ships.

- Providers: Resend (HTTPS) or SMTP (nodemailer, lazily imported).
  `netlify/functions/_shared/mailer.ts` layers `email_settings` over env vars;
  credentials are AES-256-GCM encrypted (`_shared/secretbox.ts`, keyed by
  `EMAIL_SECRET_KEY`) and never returned to the browser.
- Sending never throws: it logs to `email_log` and returns a status, because
  the action that triggered it has already succeeded.
- Email HTML rules: `width:100%;max-width:600px` on the shell (a pixel-width
  table can't shrink below itself and overflows every phone), inline styles
  only, `prefers-color-scheme` block for dark clients, Outlook ghost table.
  Guarded by `src/shared/email/__tests__/render.test.ts`.
- Recovery + invitations go through our own functions (`auth-recover`,
  `admin-invites`, `invite-accept`) rather than Supabase's mailer, so the
  message is branded and admin-editable. Invite tokens are stored as SHA-256
  hashes and rotate on resend.

## Simulation config (admin-tunable prompts + scoring)

`src/data/knowledge/simulationConfig.ts` defines `SimulationConfig` — an
optional, deep-merged layer over the hardcoded scoring rubric / driver profiles
/ pushback taxonomy (code defaults are always the fallback). It lets the admin
**AI tuning** screen (formerly "Simulation") tune, without a deploy:
- scoring dimension labels/descriptions/**weights** (normalised at runtime) +
  band examples, and a scoring-prompt prefix/suffix
- the 4 ECHO driver personas (`driverProfiles`) and the pushback taxonomy
  (`pushbackTaxonomy`, incl. brand-new pushback ids)
- a global customer-prompt prefix/suffix

Flow: admin edits → `admin-simulation-config` → `simulation_config` table →
`flags-resolve` snapshot → `FlagProvider.getSimulationConfig()` /
`useSimulationConfig()` → `useTextChat` + `voiceSession` pass it into
`promptBuilders` (`buildCustomerSystemPrompt` / `buildScoringSystemPrompt` /
`buildVoiceSystemPrompt`) and `evaluateConversation` (resolved weights). The
dimension KEYS stay fixed (the `ScoreReport` schema is typed); admins re-weight
/ relabel / re-describe them but don't add/remove keys. `normalizeScoreReport`
keeps the config-weighted `overall` authoritative for current records and only
recomputes for legacy ones.

Telemetry capture in the consumer app:
- `src/lib/analytics.ts` — `logEvent()` writes to `nav_events` (anonymous-safe;
  privacy opt-out + preview gated). `startAnalytics()` logs one `app_open`
  per visit (again after ≥ 30 min hidden) with COARSE context from
  `src/lib/deviceContext.ts` — device class, OS family, installed vs browser,
  app language, theme, IANA timezone; never versions/models (not a
  fingerprint). Voice logs its `session_open` (`meta.mode: 'voice'`) in the
  Live socket's `onopen` (`voiceSession.ts`); text in `useTextChat.open()`.
  Every `target` passed to `logEvent` needs an `ACTION_LABELS` entry
  (`admin/src/lib/__tests__/labels.test.ts` enforces it).
- `src/services/aiTelemetry.ts` — `recordTurns()` writes per-turn signals
  (`recordCall()` / `withTelemetry` are unused: AI calls are recorded
  server-side by `recordCallServer` in `netlify/functions/_shared/ai.ts`)
- `src/services/geminiService.ts` — wraps `generateRoleplayMessage` / `evaluateConversation` with timing + tokens + refusal heuristics; takes a `{ sessionId }` option so rows attribute to a `training_sessions` id
- `src/features/chat/useTextChat.ts` — allocates session id at `open()`, persists `completed`/`abandoned` (+ the app `locale`) + `rag_documents` row to Supabase when signed in, or posts the session to `session-save` when anonymous; exposes `abandon()` (called by `ChatAbandonWatcher` in `App.tsx` when user leaves chat mid-flight)
- `src/features/scenarios/persistScenario.ts` — writes `user_scenarios` on Save
- `src/features/pet-analyzer/useSavedPets.ts` — writes `analyzer_events` on save (incl. Pet Vision provenance)
- `src/features/pet-analyzer/usePetVision.ts` + `src/services/petVisionService.ts` — multimodal photo analysis (results-only; raw image never stored)
- `src/features/feedback/useSessionFeedback.ts` — writes `session_feedback` (post-session rating)
- `src/features/reporting/usePlatformReport.ts` — writes `platform_reports` (bug/suggestion)
- `src/services/ragDocument.ts` — assembles + upserts `rag_documents` rows on session end

RAG outputs:
- **Table**: `rag_documents` — one row per session, content + structured
  metadata, ready to feed an embedder
- **Export**: `netlify/functions/admin-rag-export` streams `rag_export_v1`
  view rows as JSONL (admin-only)

## State storage

All `localStorage` keys are namespaced `pbt:` (see `src/lib/storage.ts`). Validators reject corrupt values and reset the slot.

Active keys:

- `pbt:terms_accepted_at`, `pbt:terms_version`
- `pbt:theme` (`'light' | 'dark' | 'system'`)
- `pbt:session_id` (uuid)
- `pbt:profile` (Profile object; `quizResultId` = this device's `echo_quiz_results` row, claimed on sign-in)
- `pbt:sessions` (array of SessionRecord, capped at 50)
- `pbt:banner_dismissed_until`
- `pbt:locale` (`'en' | 'fr'` — kept in sync with the `Locale` union; see Translations)
- `pbt:rated_session_ids` (session ids already rated via the feedback tool, capped at 100)
- `pbt:allow_training_use` (privacy opt-out, default `true` — read via `src/lib/privacy.ts`, never directly)
- `pbt:saved_pets` (Pet Analyzer saved pets)
- `pbt:nav_queue` (analytics events queued while offline / signed out; `src/lib/analytics.ts`)
- `pbt:supabase_session` (managed by supabase-js)
- `pbt:admin_session` (admin portal only, managed by supabase-js)
- `pbt:admin_nav_collapsed`, `pbt:admin:knowledge_auto_suggest` (admin portal UI preferences)
- `pbt:admin:studio_drafts:<userId>` (Scenario Studio unsaved work + assistant transcripts, per admin account; ≤20 entries, 14-day expiry)
- `pbt:train_species` (`'dog' | 'cat'`, default dog — the trainee's chosen animal, shared by Create and Home; `useTrainingSpecies`, which reads `dog` while `scenario.cat.enabled` is off)
- `pbt:admin:studio_assistant_collapsed` (admin portal: the Scenario Studio builder's assistant folded to a rail)

## Adding new content


| Want                     | Edit                                                                                               |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| New category / objection (no deploy) | Admin → Scenario Studio → **Categories** → "+ New category" (name, knowledge), then "+ Add objection" on its card (animals, coaching) |
| New BUILT-IN pushback    | `src/data/scenarios.ts` `PUSHBACK_CATEGORIES` + `src/data/knowledge/pushbackTaxonomy.ts` + `src/shared/scenarios/enums.ts` + the fr overlay (`src/i18n/fr/data/pushbacks.ts`) + parity tests |
| New scenario in rotation | `src/data/scenarios.ts` `SEED_SCENARIOS`                                                           |
| Tweak driver content     | `src/data/echoDrivers.ts` (UI) + `src/data/knowledge/driverProfiles.ts` (AI)                       |
| Add scoring dimension    | `src/data/knowledge/scoringRubric.ts` (then `buildResponseSchema` in `netlify/functions/ai-evaluate.ts` + the `ScoreReport` type + `normalizeScoreReport`) |
| New screen               | Add a `Screen` value in `src/app/routes.ts` and a case in `ScreenSwitch` in `App.tsx`              |
| New admin permission     | `src/shared/access/permissions.ts` (catalog + presets), then gate the endpoint with `requireAdmin(req, '<key>')` |
| New admin screen         | `NAV_SECTIONS` in `admin/src/primitives/nav.ts` (destination or tab, with its `requires`) + a case in `admin/src/App.tsx` |
| New analytics metric / panel | a pure function in `admin/src/analytics/lib/` (+ unit test) — never re-derive a number inline — then the tab; server-side aggregates go in `src/shared/analytics/` behind `admin-analytics` |
| New transactional email  | `src/shared/email/defaults.ts` (template + declared variables), then call `sendTemplateEmail` |


## Translations (MANDATORY)

The platform ships in multiple languages (currently **en** + **fr** — Canadian
French). This is a hard invariant, not a feature:

- **Any change to user-facing text — new, edited, or removed — must update the
  catalogs for EVERY locale** in `src/i18n/<locale>/`. English (`src/i18n/en/`)
  is the source of truth; its keys define the typed `CatalogKey` union, so a
  missing key in another locale fails `tsc`, and
  `src/i18n/__tests__/catalog.test.ts` rejects English stubs, key drift, and
  `{token}` mismatches.
- **Use the translator subagent** (`.claude/agents/translator.md`) for the
  non-English text — it carries the fr-CA register rules and the
  do-not-translate glossary (ECHO driver names, breeds, Royal Canin products,
  BCS/MCS, `[END_SIMULATION]`, enum keys). Don't freehand translations.
- Components read text via `useT()` / `useLanguage()`
  (`src/app/providers/LanguageProvider.tsx`); non-React code calls
  `translate(locale, key)` from `src/i18n/translate.ts`. Never hardcode
  user-visible strings in components.
- **Team-written content has its own French**, typed (or drafted with
  "Translate to French") in the admin portal and stored next to the English:
  objections (`title_fr`, `example_fr`, `coaching.fr`), categories (`name_fr`,
  `description_fr`) and Studio scenarios (`card_title_fr`, `context_fr`,
  `opening_line_fr` → `Scenario.l10n.fr`, read by `localizedScenario` and
  `localizedCardTitleOverride`). Empty = the English is shown. The scenario /
  category French columns arrive with the hand-run migration
  `20261216000000_french_team_content.sql`; until it is applied, reads fall
  back and saves answer `_notice: 'french_columns_missing'`. AI-tuning scoring
  dimensions carry `labelFr` / `descriptionFr` / `excellentExampleFr` in the
  simulation config JSON (no migration), read by `localizedResolvedDimension`.
- **Transactional email** goes out in the recipient's language: the app sends
  its current language (`appEmailLocale()`) to `auth-recover`, everything else
  uses `profiles.locale` (`profileLocale()` in the mailer). French wording
  lives in `src/shared/email/defaultsFr.ts`, held in step with `defaults.ts`
  by `defaultsFr.test.ts` (same blocks, same `{{variables}}`). The admin Email
  editor edits the English only; its preview has an English / Français switch.
- AI output language is threaded through the prompt builders'
  `locale` option (`promptBuilders.ts`), NOT the catalogs. Voice speech
  config follows `LOCALE_BCP47`.
- Dates/percentages go through `src/i18n/format.ts` (French uses U+202F
  before `%`), never bare `toLocaleString()`. Decimal scores (Fecal 2.5 →
  fr "2,5") use `formatScore()` from the same file.
- Adding a locale: extend `src/i18n/locales.ts`, create the catalog dir (the
  types force completeness), add the dynamic-import arm in `translate.ts`,
  run the translator agent, done — no migration needed (`profiles.locale`
  uses a pattern CHECK, not an enum).

## Conventions

- All glass surfaces use `<Glass>` — never raw `backdrop-filter` styles inline.
- All design tokens come from `src/design-system/tokens.ts` or the CSS vars in `tokens.css`. Never hardcode brand colors.
- **Modals & overlays — dark mode:** never hardcode a light surface fill (e.g. a
  `linear-gradient(... rgba(255,255,255,…))` or `rgba(255,255,255,…)` background)
  on a surface that carries `--pbt-text`. In dark mode `--pbt-text` is near-white,
  so a forced-light pane makes text blend out (this caused the Report modal
  contrast bug). Branch on theme like the design-system primitives do
  (`const dark = useTheme().resolvedTheme === 'dark'; background: dark ? … : …`),
  or let `<Glass>` provide the themed fill. Route `<input>`/`<textarea>` through
  the theme-aware `.pbt-glass-input` class instead of inline light styles.
- Mono labels (eyebrows, scores, timestamps): `Geist Mono`, all-caps, letter-spacing 0.18em.
- Display headlines: weight 400, tight letter-spacing −0.025em, lowercase sentences with `\n` line breaks where the prototype has them.
- Test files colocate as `__tests__/Subject.test.ts(x)`. Vitest globals are on at runtime, but `tsc` doesn't load their types — **import `describe`/`it`/`expect`/`vi` from `'vitest'`** like every existing test, or `npm run typecheck` fails.
- Mock `@google/genai` in tests using `vi.hoisted` + a class-based mock — see `src/services/__tests__/geminiService.test.ts`.

## Knowledge graph (Graphify) — optional

[Graphify](https://graphify.net/) can build a queryable code graph
(`graphify-out/GRAPH_REPORT.md`, `graph.json`, `graph.html`). **It is not
checked in** (no `graphify-out/` in the repo), so don't assume it exists. If a
local `graphify-out/` is present, read `GRAPH_REPORT.md` first and prefer
`py -3 -m graphify query "<topic>"` over blind greps; after editing, refresh
it with `py -3 -m graphify update .`. Install: `py -3 -m pip install graphifyy`.
Otherwise use normal search.

## Build pipeline

- No secrets are injected at build time. `GEMINI_API_KEY` is read by Netlify
  Functions at runtime only; there is no `define` for it and no `VITE_GEMINI_*`
  variable — adding one would put the key in the bundle.
- Vendor splitting uses the **function form** of `manualChunks` (path-matched
  buckets: `vendor-react`, `vendor-genai`, `vendor-supabase`, `vendor-motion`,
  `vendor-ui`, `vendor-zxcvbn`, admin-only `vendor-recharts`). Don't revert to
  the object form — it pinned resolved module ids and silently emitted 0-byte
  chunks / dragged recharts onto the consumer path.
- Most screens are behind `React.lazy` (see the loading-strategy note in
  `src/app/App.tsx`); zxcvbn loads via dynamic import
  (`src/features/auth/passwordStrength.ts`); the French catalog rides the lazy
  `import('./fr')` in `src/i18n/translate.ts`.
- **Bundle gate**: `npm run check:bundle` after a build asserts the main entry
  stays < 500 kB gzip (spec §13.9; currently ~60 kB) AND that no Google
  API-key-shaped string (`AIza…`) exists in any `dist/**/*.js`.
- Netlify build command: `npm run build`.
- Build plugin `netlify/plugins/knowledge-sync` seeds the RAG knowledge base
  after a successful **production** deploy (see "Knowledge base seeding"). It
  is fail-open and never blocks or fails a deploy.

## Database migrations & deploy alignment (REQUIRED)

Migrations in `supabase/migrations/` are **hand-run SQL** — adding a file does
NOT apply it. A feature can pass every test and still break in production if
its migration was never run against the live Supabase project. (This is exactly
what broke the Platform Reporting + Feedback tools: the
`20260601000000_phase2_june.sql` tables were missing from prod.)

**Whenever a change adds or alters a Supabase relation** (any new `sb.from(...)`
target, column, or RLS policy):

1. **Author the migration** in `supabase/migrations/` (idempotent: `create … if
   not exists`, `add column if not exists`, `drop policy if exists` before
   `create policy`). Migrations may run out of order against a partially-synced
   project, so guard cross-table `alter`s with `to_regclass(...) is not null`.
2. **Apply it** to the target project (Supabase MCP `apply_migration`, the SQL
   editor, or `supabase db push`) and confirm with `list_tables` / a probe.
3. **Update the schema-parity test** is automatic — `src/tests/schema-parity.test.ts`
   scans every `.from('<rel>')` in `src/` + `netlify/` and asserts each relation
   is declared by some migration. It runs in `npm test` (no DB needed) and fails
   the build if code references a relation no migration creates.
4. **Verify the live DB before deploy**: `npm run verify:db` (needs
   `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`) probes the target project and
   fails if any code-referenced relation is missing — i.e. a migration wasn't
   applied. Run it (or wire it into CI / the Netlify build) before shipping
   schema-dependent features.

The static test catches "migration file missing"; `verify:db` catches
"migration not applied". Both must pass before a schema-dependent feature ships.

## Outstanding work (v1.x polish)

0. **Analytics data gaps** (found 2026-10-15; the Analytics tabs work around
   each): (a) `ai_call_telemetry.session_id` has a FK to `training_sessions`,
   whose row is only written when a session ends, so in-session calls are
   re-saved with `session_id = null` — per-session AI cost is unattributable
   (per-user cost works via `user_id`); dropping the FK is a migration
   decision. (b) The trainee app ships no web manifest, so `app_open`
   reports `installed: false` for everyone. (c) `training_sessions.flagged`
   / `flag_reason` and `user_scenarios.plays` / `avg_score` / `is_public` are
   never written (no UI shows them any more). (d) `ai_turn_telemetry` gets a
   duplicate set of rows on every rescore (plain insert). (e) A trainee's own
   scenario build isn't linked to the sessions played from it (no
   `_overrideId`). (f) `nav_events` has no plain `created_at` index — the
   engagement read pages by `created_at` over the whole window; add one
   (`create index if not exists … on nav_events (created_at desc)`) before
   volume reaches the hundreds of thousands. (g) `nav_events.created_at` is
   client-stamped and anonymous visitors can insert: reads and aggregates
   ignore anything beyond `FUTURE_SKEW_MS` ahead of now, but a server-side
   default/trigger would be the real fix. (h) Anonymous VOICE sessions
   before 2026-10-15 logged no `session_open`, so the anonymous backfill
   could not rebuild them (~90 on 1 Oct alone); only their AI usage
   (`ai_call_telemetry` call type `voice`) remains. (i) The Terms'
   "Anonymous by default" wording changed with anonymous recording
   (2026-10-15); `CURRENT_TERMS_VERSION` is now 2, so existing devices are
   re-asked once — the French text joins item 2's review. (j) `session-save`
   is open to anyone, like the rest of the anonymous-first app: rate limits,
   the 128 KB body and the per-device daily cap bound it, but a script
   rotating device ids can still add fake anonymous sessions. Tying a row to
   a real AI session (an HMAC issued by `ai-roleplay` / `ai-voice-token`) is
   the next step if that ever shows up in Analytics.

1. **a11y deep sweep**: aria labels/aria-live/keyboard basics are in; still
   owed: modal focus traps + Escape + `aria-modal` everywhere, CreateScreen
   dropdown arrow-key support, Lighthouse a11y ≥90 on Home + Chat.
2. **French Terms legal review**: `terms` fr-CA catalog was translated
   clause-for-clause but has not been reviewed by counsel.
3. **French live-voice smoke**: `languageCode: 'fr-CA'` + voice `Aoede` is
   untested against the real Gemini Live socket (sandbox has no mic); fr-FR is
   the noted fallback in `voiceSession.ts`.
4. **Email verification**: full UI built (verify-pending pane, resend
   cooldown), `FLAGS.EMAIL_VERIFICATION` stays OFF until product wants it.
5. **Inclusive-writing pass (fr)**: a few quiz options use masculine-default
   adjectives where a neutral rewrite was clumsy (flagged in
   `src/i18n/fr/data/quiz.ts` review notes).
6. **Fecal Scan clinical check**: accuracy has been checked against the
   chart photos and synthetic cases, not against a vet's blind scoring of
   real clinic photos. Run a small agreement study before promoting it
   beyond "supportive aid".
7. *(Done 2026-10-14: `screen.fecalScan.enabled` is a real Fecal Scan off
   switch — screen, Home tile, Pet Analyzer link and sidebar.)*
8. **Legacy preview deploy**: delete PR #23's Deploy Preview for commit
   `eccee53` in Netlify (or rotate the service-role key) — see "Knowledge
   base seeding".
9. **Knowledge re-sync after the species scoping**: the next production
   deploy's `knowledge-sync-background` re-writes the re-scoped seeds
   (`clinical:reference`, the two owner-preference studies — re-extracted —
   the new `clinical:reference-cat`, and the three fecal charts once, since
   they now carry a `scopeHash`). Confirm in Admin → Knowledge that
   `clinical:reference-cat` exists and `study:davies-2024` reads dog/puppy.
10. *(Done 2026-10-13: the categories release, PR #25, is live in production.)*
11. **Feline content** (see the Feline SoW): the Royal Canin feline assets
    are imported but GATED (`knowledge/feline/manifest.json`, `publish:
    false`; 13 documents held on fidelity review notes; the US urinary
    detailer awaits its Canadian edition) — owner review, then flip; Studio
    categories + cat scenarios on that corpus are a separate release. Still
    owed: no seed cat scenarios; canine-only
    product anchors (`PRODUCT_ANCHORS`), calorie table and BCS/MCS data;
    built-in pushback examples written for dogs ("all Labs look like that",
    grain-free/DCM, walks) reach cat prompts verbatim; Pet Vision / Pet
    Analyzer are dog-only; the WSAVA cat BCS PDF in `resources/` is not in
    the knowledge base.
12. **Scenario Studio follow-ups**: a narrower "upload only" knowledge
    permission for Scenario Authors (today `knowledge.write` also lets them
    edit/delete any non-fecal document); server-side drafts for LIVE
    scenarios (today edits to a live scenario stay in the author's browser
    until "Update live scenario"; concurrent saves are now detected, not
    merged server-side); voice and French inside the native Test drive; a
    server-side last-visible guard (today a confirm dialog on possibly stale
    data); the unused per-field wizard (`admin-scenario-ai` +
    `admin/src/lib/scenarioAi.ts`) can be removed once product confirms;
    an unattributed cost row when a caller opts out of telemetry (today an
    opted-out session's spend is invisible in AI Quality — a product call).

(Done since: coach drawer → `CoachHint.tsx`; Today's-pick rotation →
`dailyPick.ts`; voice scorer sessionId attribution + 5-min cap; saved-pets
list on the Pet Analyzer; privacy opt-out; account deletion; code-split;
full fr-CA localization; Fecal Scan; scoped + self-seeding knowledge base.)

## Don'ts

- Don't reintroduce the 6-type Echo (`Thinker | Persister | Rebel | Promoter | Harmonizer | Imaginer`). It's been deleted.
- Don't bypass the `<Glass>` primitive — its shadow + tint logic is centralized.
- Don't write to `localStorage` directly — use `readStorage`/`writeStorage`.
- Don't add a router library — the state machine is intentional.
- Don't ship a feature that adds/alters a Supabase relation without applying its
  migration to the target project — run `npm run verify:db` first (see
  "Database migrations & deploy alignment").
- Don't call Gemini from browser code or add a `VITE_GEMINI_*` variable — every
  AI call goes through a Netlify Function (see "AI integration"). The only
  `@google/genai` import allowed under `src/`/`admin/` is the Live socket in
  `voiceSession.ts`, and it connects with an ephemeral token.
- Don't accept a simulation config, rubric, or score from a request body in
  any function — the server loads config from the database and writes scores
  itself.

---

**Status:** Shipped 2026. Voice (Gemini Live + worklet), scenario builder (library tab + dropdown pushback), desktop sidebar layout, Pet Analyzer refresh, glass readability pass. **Phase 2 (June):** ACT-first scoring, Pet Vision Analyzer (multimodal), Simulation Feedback Tool, Platform Reporting Tool + admin surfacing. **July UX pass:** honest scoring pipeline (retry + `scoreUnavailable` + in-place rescore), scorecard reveal (resolution arc, delta chip, focus-next), in-chat coach hints, daily Today's-pick rotation, voice permission-race fixes. **August (SOW completion + French):** Home streak strip, voice 5-min cap + scorer sessionId attribution, privacy opt-out, self-service account deletion, saved-pets list, past-session feedback memory, code-split (main entry 504→~60 kB gzip, `npm run check:bundle` gate), and the full **fr-CA platform** — typed catalogs, data overlays, AI-layer French (customer/scorer/coach/vision/voice), persistent EN/FR toggle synced to `profiles.locale`. **September (security hardening):** Gemini key removed from both bundles — all AI calls behind `netlify/functions/ai-*`, voice via server-minted ephemeral tokens, scores server-authoritative (trigger + `ai-evaluate` write), per-IP rate limits, bundle gate scans for key-shaped strings; **Fecal Scan** (RAG-grounded stool scoring against the Royal Canin charts) and the scoped, self-seeding knowledge base. **Scenario Studio (Sept 25):** scenario building as its own admin destination — guided 7-step builder, A2UI assistant (proposals only, re-validated on confirm), prompt/retrieval inspector, native Test drive, dog/cat species (column applied 2026-09-27), Scenario Author role; Knowledge + AI tuning promoted to their own nav items. **Objections + animal-first (Oct 12):** team-authored objections (Studio Objections tab, `scenario_objections`, migration applied 2026-10-12), "Add to library" for trainee scenarios (`copied_from`), Animal/Objection library filters, trainee app asks Dog | Cat before the objection and its Library tab finally lists the published library; fixed a hooks-order crash that blanked the admin after sign-in (regression-tested in `admin/src/__tests__/AppSignIn.test.tsx`). **Categories (Oct 12, same branch):** Category → Objection → Scenario with categories as knowledge containers (Studio Categories tab, inherited knowledge, upload from the category), white line pet icons instead of emoji (admin `noEmoji` test), Change password + temporary passwords. **Scoring per scenario (Oct 13):** the scorer and coach read the objection's coaching as an answer key, per-scenario "What a great answer includes" (`success_criteria`, migration applied 2026-10-13), French trainee hints for team objections, advisory readiness warnings in the Studio, and difficulty shown beside every score (History, scorecard, admin Sessions + Insights) with scoring kept identical at every level; the trainee Create screen's Ready-made tab redesign (ViewTabs, ChipScroller, whole-card targets). **Audit 2026-09-27** (six adversarial reviews): species-scoped knowledge seeds + cat framing of retrieved research, minimal public snapshot, bounded scenario prose on every AI call, optimistic-concurrency saves, framed-only preview mode, assistant apply-time diffing. **`npm test` — ~2,690 tests / 186 files** (incl. schema-parity + catalog guards + EN prompt byte-parity + function tests; pre-deploy `npm run verify:db`). Production build: `npm run build`.