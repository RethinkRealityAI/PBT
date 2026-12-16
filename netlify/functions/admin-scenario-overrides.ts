/**
 * Admin: read + write scenario overrides.
 *
 *   GET  /admin-scenario-overrides          → all rows
 *   POST /admin-scenario-overrides          → upsert one row
 *   POST /admin-scenario-overrides?op=delete → delete by scenario_id
 *
 * Bounded AI overrides: prompt_prefix / prompt_suffix are length-capped at
 * 1500 chars each (also enforced by the migration). The canonical customer
 * prompt + scoring rubric remain authoritative — these wrap the customer
 * turn only.
 *
 * Species (dog / cat) — `scenario_overrides.species`, migration
 * 20260925000000_scenario_species.sql (applied to production 2026-09-27).
 * The degrade path is kept for a project that has not run it: a write that
 * carries `species` fails at PostgREST with "column not found"; instead of
 * failing the admin's save, the upsert / duplicate is retried ONCE without
 * `species` and — when a species (dog or cat) was actually requested — the
 * response is the saved row plus
 *
 *   "_notice": "species_column_missing"
 *
 * (a non-column key the Studio shows as "saved — species not stored yet").
 * The scenario then runs exactly as it did before species existed: a dog.
 * Any other database error is unchanged (500).
 *
 * Concurrency: a save may carry `baseUpdatedAt` — the row's `updated_at` as
 * the editor last saw it. When it no longer matches, the save is refused
 * with 409 `{ code: 'stale', current }` so the editor can re-apply the
 * admin's own edits on top of the row that won, instead of two admins
 * silently overwriting each other whole-row (library saves write NULL for
 * every field equal to the seed, so the loser's edits used to vanish).
 *
 * Team objections (migration 20261012000000_scenario_objections.sql):
 * `pushback_id` may be a built-in id OR a `team:<slug>` id. A team id must
 * name an existing, non-deleted row of `scenario_objections` at save time
 * (retired ones are fine — they still play); otherwise the save is a 400.
 * While the table does not exist, every team id is unknown: an id nothing
 * can resolve is never stored.
 *
 * Provenance — `copied_from` (same migration): the scenario an `admin:`
 * scenario was created from ("Add to library" on a trainee's scenario, or
 * Duplicate). Accepted only for `admin:` ids and only when the row is being
 * CREATED — an update never carries it, so provenance cannot be rewritten.
 * Duplicate sets it to the source id. If the column is missing the write is
 * retried without it; a create that asked for it then answers with
 * `_notice: 'copied_from_column_missing'` (the species notice wins when both
 * were dropped — it changes what trainees play; provenance is display-only),
 * while a duplicate saves silently (nobody asked for provenance there).
 *
 * Gallery card actions (migration 20261107000000_scenario_tags_archive.sql):
 *
 *   POST ?op=visibility { scenario_id, visible, baseUpdatedAt? }
 *        Publish / Unpublish from a gallery card. Writes ONLY `visible`
 *        (+ updated_by): a library scenario keeps its sparse override (a
 *        row is created with nothing but `visible` when it has none); an
 *        `admin:` row must exist and, to go live, still pass
 *        `validateOverride`. Refused (400) for a trainee's own `user:`
 *        scenario and for an ARCHIVED row going live ("restore it first").
 *        `baseUpdatedAt` works exactly as on a save (409 `stale`).
 *   POST ?op=archive { scenario_id, archived, baseUpdatedAt? }
 *        archived: true → `archived_at` = now, `archived_by` = caller and
 *        `visible` = false in ONE update (hidden from trainees AND out of
 *        the default gallery); archived: false → Restore: clears both and
 *        leaves the scenario HIDDEN — publishing is a separate, deliberate
 *        step. `user:` ids → 400. While the columns are missing → 503
 *        { code: 'archive_unavailable' } (the capabilities probe reports
 *        `archive: false` so the gallery disables the button first).
 *
 *   A plain upsert that would make an archived row visible is refused (400)
 *   too, and Duplicate never copies the archive state. Every one of these
 *   writes is audited as a `scenario_override` update with a note
 *   (Published / Unpublished / Archived / Restored).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { can, errorResponse, jsonResponse, requireAdmin, writeAuditLog } from './_shared/admin';
import {
  SCENARIO_FRENCH_COLUMNS,
  isMissingScenarioFrenchColumn,
  isMissingSpeciesColumn,
  isMissingSuccessCriteriaColumn,
} from './_shared/speciesColumn';
import { switchAudienceState, type FlagRow, type RuleRow } from './_shared/flagRules';
import {
  checkTeamObjection,
  isMissingCopiedFromColumn,
} from './_shared/objectionsStore';

// Re-exported: callers and tests reach it through this module too.
export { checkTeamObjection };
import { isFocusAreaKey } from '../../src/shared/knowledge/focusAreas';
import { isLifeStage, isPersona, isPushbackId } from '../../src/shared/scenarios/enums';
import { SCENARIO_LIMITS } from '../../src/shared/scenarios/limits';
import { isTeamObjectionId } from '../../src/shared/scenarios/objections';
import { isScenarioSpecies } from '../../src/shared/scenarios/species';

/** Request bodies are small rows; anything bigger is not a scenario. */
const MAX_BODY_BYTES = 64 * 1024;

export interface OverrideUpsert {
  scenario_id: string;
  /**
   * Optimistic-concurrency token: the row's `updated_at` the editor loaded
   * (`null` = "there was no row"). Not a column — never written. Omit to
   * skip the check (older clients).
   */
  baseUpdatedAt?: string | null;
  visible?: boolean;
  sort_order?: number | null;
  title_override?: string | null;
  context_override?: string | null;
  opening_line_override?: string | null;
  difficulty_override?: number | null;
  persona_override?: string | null;
  prompt_prefix?: string | null;
  prompt_suffix?: string | null;
  /** What a great answer includes — read by the scorer only. */
  success_criteria?: string | null;
  // Card-level
  card_title_override?: string | null;
  card_subtitle_override?: string | null;
  info_modal_title?: string | null;
  info_modal_body?: string | null;
  start_button_label?: string | null;
  card_driver_override?: string | null;
  // Canadian-French versions of the trainee-facing text (empty = English shown)
  card_title_fr?: string | null;
  context_fr?: string | null;
  opening_line_fr?: string | null;
  // Scenario-defining (required for admin:<uuid> ids)
  breed?: string | null;
  life_stage?: string | null;
  pushback_id?: string | null;
  pushback_notes?: string | null;
  suggested_driver?: string | null;
  weight_kg?: number | null;
  /** 'dog' | 'cat' | null (null = dog). See the header for the degrade path. */
  species?: string | null;
  // Knowledge & focus — restrict what RAG retrieval may draw on.
  focus_area?: string | null;
  knowledge_slugs?: string[] | null;
  /**
   * Provenance of a NEW `admin:` scenario (`seed:` / `user:` / `admin:` id).
   * Deliberately not in WRITABLE_COLUMNS: the handler adds it on create only.
   */
  copied_from?: string | null;
}

/** `scenario_overrides.copied_from` — the DB CHECK, mirrored. */
const COPIED_FROM_MAX = 80;
const COPIED_FROM_RE = /^(seed|user|admin):/;

/**
 * Columns a client may write. Everything else on the row (created_by,
 * updated_by, deleted_at, timestamps) is server-owned — the upsert used to
 * spread the whole request body, which let a crafted payload clobber them.
 */
const WRITABLE_COLUMNS = [
  'scenario_id',
  'visible',
  'sort_order',
  'title_override',
  'context_override',
  'opening_line_override',
  'difficulty_override',
  'persona_override',
  'prompt_prefix',
  'prompt_suffix',
  'success_criteria',
  'card_title_override',
  'card_subtitle_override',
  'info_modal_title',
  'info_modal_body',
  'start_button_label',
  'card_driver_override',
  'card_title_fr',
  'context_fr',
  'opening_line_fr',
  'breed',
  'life_stage',
  'pushback_id',
  'pushback_notes',
  'suggested_driver',
  'weight_kg',
  'species',
  'focus_area',
  'knowledge_slugs',
] as const satisfies readonly (keyof OverrideUpsert)[];

export function pickWritable(body: OverrideUpsert): Record<string, unknown> {
  const src = body as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of WRITABLE_COLUMNS) {
    if (key in src) out[key] = src[key];
  }
  return out;
}

// One source for every cap: src/shared/scenarios/limits.ts (the Studio counts
// against the same numbers while the admin types).
const MAX_PROMPT_LEN = SCENARIO_LIMITS.promptMax;
const MAX_KNOWLEDGE_SLUGS = SCENARIO_LIMITS.knowledgeSlugsMax;
const MAX_SLUG_LEN = SCENARIO_LIMITS.knowledgeSlugLenMax;
/** Body weight sanity window, kg. Open interval — 0 is not a weight. */
const MAX_WEIGHT_KG = SCENARIO_LIMITS.weightMaxKg;
const DRIVERS = ['Activator', 'Energizer', 'Analyzer', 'Harmonizer'];

/** Every text column and its cap. Card fields are also DB CHECKs. */
const TEXT_CAPS: ReadonlyArray<readonly [keyof OverrideUpsert, number]> = [
  ['prompt_prefix', MAX_PROMPT_LEN],
  ['prompt_suffix', MAX_PROMPT_LEN],
  ['success_criteria', SCENARIO_LIMITS.successCriteriaMax],
  ['card_title_override', SCENARIO_LIMITS.cardTitleMax],
  ['card_subtitle_override', SCENARIO_LIMITS.cardSubtitleMax],
  ['info_modal_title', SCENARIO_LIMITS.infoTitleMax],
  ['info_modal_body', SCENARIO_LIMITS.infoBodyMax],
  ['start_button_label', SCENARIO_LIMITS.startButtonMax],
  ['title_override', SCENARIO_LIMITS.titleMax],
  ['context_override', SCENARIO_LIMITS.contextMax],
  ['opening_line_override', SCENARIO_LIMITS.openingLineMax],
  ['card_title_fr', SCENARIO_LIMITS.cardTitleMax],
  ['context_fr', SCENARIO_LIMITS.contextMax],
  ['opening_line_fr', SCENARIO_LIMITS.openingLineMax],
  ['pushback_notes', SCENARIO_LIMITS.pushbackNotesMax],
  ['breed', SCENARIO_LIMITS.breedMax],
];

/**
 * @param options.requireAdminFields — admin-authored scenarios normally must
 * carry enough fields to run the customer prompt. A duplicate is created
 * hidden (`visible: false`) and is edited before it can go live, so the
 * duplicate path validates everything EXCEPT that completeness rule.
 */
export function validateOverride(
  o: OverrideUpsert,
  options: { requireAdminFields?: boolean } = {},
): string | null {
  const { requireAdminFields = true } = options;
  if (!o.scenario_id || typeof o.scenario_id !== 'string') return 'scenario_id required';
  if (o.visible != null && typeof o.visible !== 'boolean') return 'visible must be true or false';
  if (o.sort_order != null) {
    if (
      typeof o.sort_order !== 'number' ||
      !Number.isInteger(o.sort_order) ||
      Math.abs(o.sort_order) > SCENARIO_LIMITS.sortOrderMax
    ) {
      return `sort_order must be a whole number within ±${SCENARIO_LIMITS.sortOrderMax}`;
    }
  }
  // Every text column: a string (a number here used to 500 at the database)
  // and within its cap.
  for (const [field, max] of TEXT_CAPS) {
    const v = o[field];
    if (v == null) continue;
    if (typeof v !== 'string') return `${field} must be text`;
    if (v.length > max) return `${field} too long (max ${max})`;
  }
  if (o.card_driver_override && !DRIVERS.includes(o.card_driver_override))
    return 'card_driver_override must be a known driver';
  if (o.suggested_driver && !DRIVERS.includes(o.suggested_driver))
    return 'suggested_driver must be a known driver';
  if (
    o.difficulty_override != null &&
    (o.difficulty_override < 1 || o.difficulty_override > 4)
  )
    return 'difficulty_override must be 1–4';
  if (o.focus_area != null && !isFocusAreaKey(o.focus_area))
    return 'focus_area must be a known focus area key';
  // Scenario-defining enums. These are interpolated into the customer prompt
  // (and pushback_id keys into the taxonomy), so an unrecognised value doesn't
  // fail loudly — it quietly produces a degraded roleplay. Reject at the door.
  // A `team:` id passes the SHAPE check here; the handler then proves the
  // objection exists (`checkTeamObjection`) before anything is written.
  if (o.pushback_id != null && !isPushbackId(o.pushback_id) && !isTeamObjectionId(o.pushback_id))
    return 'pushback_id must be a known pushback category';
  if (o.copied_from != null) {
    if (
      typeof o.copied_from !== 'string' ||
      o.copied_from.length > COPIED_FROM_MAX ||
      !COPIED_FROM_RE.test(o.copied_from)
    ) {
      return 'copied_from must be the id of the scenario this one was copied from (seed:, user: or admin:)';
    }
    if (!o.scenario_id.startsWith('admin:'))
      return 'copied_from is only for scenarios added to the library (admin: ids)';
  }
  // "Something else" only works when the owner knows what they object to —
  // the notes ARE the pushback. The Studio blocks this client-side; the
  // server must too, or an API caller publishes an owner with nothing to say.
  if (o.pushback_id === 'custom' && !(typeof o.pushback_notes === 'string' && o.pushback_notes.trim()))
    return 'a custom pushback needs pushback_notes — what the owner is objecting to';
  if (o.life_stage != null && !isLifeStage(o.life_stage))
    return 'life_stage must be a known life stage';
  if (o.persona_override != null && !isPersona(o.persona_override))
    return 'persona_override must be a known persona';
  // Species switches the prompt wording and the knowledge scope; null / absent
  // means dog (every legacy row), so only the two real values are storable.
  if (o.species != null && !isScenarioSpecies(o.species))
    return 'species must be dog or cat';
  if (o.weight_kg != null) {
    if (typeof o.weight_kg !== 'number' || !Number.isFinite(o.weight_kg))
      return 'weight_kg must be a number';
    if (o.weight_kg <= 0 || o.weight_kg > MAX_WEIGHT_KG)
      return `weight_kg must be between 0 and ${MAX_WEIGHT_KG}`;
  }
  if (o.knowledge_slugs != null) {
    if (!Array.isArray(o.knowledge_slugs)) return 'knowledge_slugs must be an array';
    if (o.knowledge_slugs.length > MAX_KNOWLEDGE_SLUGS)
      return `knowledge_slugs too long (max ${MAX_KNOWLEDGE_SLUGS})`;
    for (const slug of o.knowledge_slugs) {
      if (typeof slug !== 'string' || slug.length > MAX_SLUG_LEN)
        return `knowledge_slugs entries must be strings of ≤ ${MAX_SLUG_LEN} chars`;
    }
  }
  // For admin-authored scenarios we require enough fields to actually run
  // the AI customer prompt — otherwise the consumer would render a broken
  // scenario.
  if (requireAdminFields && o.scenario_id.startsWith('admin:')) {
    const required: Array<[keyof OverrideUpsert, string]> = [
      ['breed', 'breed'],
      ['life_stage', 'life_stage'],
      ['pushback_id', 'pushback_id'],
      ['suggested_driver', 'suggested_driver'],
    ];
    for (const [field, label] of required) {
      const val = o[field];
      if (val == null || (typeof val === 'string' && val.trim() === '')) {
        return `admin scenarios require ${label}`;
      }
    }
  }
  return null;
}

/** Response key + value when a save had to drop `species` (see the header). */
export const SPECIES_NOTICE_KEY = '_notice';
export const SPECIES_COLUMN_MISSING = 'species_column_missing';
/** Same key, when a save had to drop `copied_from` (see the header). */
export const COPIED_FROM_COLUMN_MISSING = 'copied_from_column_missing';
/** Same key, when a save had to drop `success_criteria` (migration 20261013000000). */
export const SUCCESS_CRITERIA_COLUMN_MISSING = 'success_criteria_column_missing';
/** Same key, when a save had to drop the French text (migration 20261216000000). */
export const FRENCH_COLUMNS_MISSING = 'french_columns_missing';

/** 400 for a `team:` pushback id that names no live objection. */
export const UNKNOWN_OBJECTION_MESSAGE =
  'That objection no longer exists. Pick another one on the Pushback step.';

type DbError = { code?: string; message?: string } | null;

export { isMissingSpeciesColumn };


/**
 * Write one override row. For a row that already exists this is an UPDATE
 * guarded by `deleted_at is null`, so a soft-delete that lands between the
 * handler's read and its write cannot be overwritten (`conflict: true` — no
 * row matched); a brand-new id is an upsert.
 *
 * Optional columns a project may not have yet are dropped and the SAME write
 * retried, at most once per column, and only when the payload actually
 * carried that key:
 *   • `species` (20260925000000_scenario_species.sql). `speciesDropped`
 *     (→ the notice) is true when the admin asked for a species (dog or cat)
 *     that could not be stored; a `species: null` dropped the same way loses
 *     nothing (null already means dog), so it saves silently.
 *   • `copied_from` (20261012000000_scenario_objections.sql). Display-only
 *     provenance; `copiedFromDropped` likewise only for a non-null value.
 *   • `success_criteria` (20261013000000_scenario_success_criteria.sql).
 *     `criteriaDropped` for a non-empty value (the scorer would not see it).
 */
export async function upsertOverrideRow(
  sb: SupabaseClient,
  payload: Record<string, unknown>,
  options: { existing?: boolean } = {},
): Promise<{
  data: unknown;
  error: DbError;
  speciesDropped: boolean;
  copiedFromDropped: boolean;
  criteriaDropped: boolean;
  frenchDropped: boolean;
  conflict: boolean;
}> {
  const write = (row: Record<string, unknown>) => {
    if (options.existing) {
      // The same payload as the upsert path (the primary key set to itself is
      // a no-op), so both paths carry identical column sets.
      return sb
        .from('scenario_overrides')
        .update(row)
        .eq('scenario_id', row.scenario_id as string)
        .is('deleted_at', null)
        .select('*')
        .maybeSingle();
    }
    return sb.from('scenario_overrides').upsert(row).select('*').maybeSingle();
  };
  let row = payload;
  let speciesRequested = false;
  let copiedFromRequested = false;
  let criteriaRequested = false;
  let frenchRequested = false;
  // Each `continue` removes a key that was present, so this ends after at
  // most five writes.
  for (;;) {
    const res = await write(row);
    if (res.error && 'species' in row && isMissingSpeciesColumn(res.error)) {
      console.warn(
        '[admin-scenario-overrides] species column missing — apply 20260925000000_scenario_species.sql; saving without it',
      );
      const { species: requested, ...rest } = row;
      speciesRequested = requested != null;
      row = rest;
      continue;
    }
    if (res.error && 'copied_from' in row && isMissingCopiedFromColumn(res.error)) {
      console.warn(
        '[admin-scenario-overrides] copied_from column missing — apply 20261012000000_scenario_objections.sql; saving without it',
      );
      const { copied_from: requested, ...rest } = row;
      copiedFromRequested = requested != null;
      row = rest;
      continue;
    }
    if (res.error && 'success_criteria' in row && isMissingSuccessCriteriaColumn(res.error)) {
      console.warn(
        '[admin-scenario-overrides] success_criteria column missing — apply 20261013000000_scenario_success_criteria.sql; saving without it',
      );
      const { success_criteria: requested, ...rest } = row;
      criteriaRequested = typeof requested === 'string' && requested.trim() !== '';
      row = rest;
      continue;
    }
    if (
      res.error &&
      SCENARIO_FRENCH_COLUMNS.some((c) => c in row) &&
      isMissingScenarioFrenchColumn(res.error)
    ) {
      console.warn(
        '[admin-scenario-overrides] French columns missing — apply 20261216000000_french_team_content.sql; saving without them',
      );
      const rest: Record<string, unknown> = { ...row };
      for (const c of SCENARIO_FRENCH_COLUMNS) {
        const v = rest[c];
        if (typeof v === 'string' && v.trim() !== '') frenchRequested = true;
        delete rest[c];
      }
      row = rest;
      continue;
    }
    const saved = !res.error && Boolean(res.data);
    return {
      data: res.data,
      error: res.error,
      speciesDropped: speciesRequested && saved,
      copiedFromDropped: copiedFromRequested && saved,
      criteriaDropped: criteriaRequested && saved,
      frenchDropped: frenchRequested && saved,
      conflict: Boolean(options.existing && !res.error && !res.data),
    };
  }
}

const DELETED_MESSAGE =
  'This scenario was deleted. Ask an admin to restore it from Audit → Revert, or use Duplicate to save your version as a new scenario.';

/** 400 for making an archived scenario visible. */
export const ARCHIVED_MESSAGE =
  'This scenario is archived. Restore it first (Studio → Archived → Restore), then publish it.';
export const ARCHIVE_UNAVAILABLE_MESSAGE =
  'Archiving needs a database update first (migration 20261107000000_scenario_tags_archive.sql).';

/** `scenario_overrides.archived_at` / `archived_by` don't exist yet (PGRST204 / 42703). */
export function isMissingArchiveColumn(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code !== 'PGRST204' && e.code !== '42703') return false;
  return /\barchived_(at|by)\b/i.test(typeof e.message === 'string' ? e.message : '');
}

type OverrideBefore = Record<string, unknown> & {
  deleted_at?: string | null;
  updated_at?: string | null;
  archived_at?: string | null;
  created_by?: string | null;
};

/** 409 `stale` when `baseUpdatedAt` was sent and no longer matches; else null. */
function staleResponse(baseUpdatedAt: unknown, before: OverrideBefore | null): Response | null {
  if (baseUpdatedAt === undefined) return null;
  const current = before?.updated_at ?? null;
  if ((baseUpdatedAt ?? null) === current) return null;
  return jsonResponse(
    {
      error:
        'Someone else saved this scenario after you opened it. Your edits are still here — they have been re-applied on top of the latest version; review and save again.',
      code: 'stale',
      current: before ?? null,
    },
    { status: 409 },
  );
}

async function readOverride(sb: SupabaseClient, scenarioId: string): Promise<OverrideBefore | null> {
  return (
    await sb.from('scenario_overrides').select('*').eq('scenario_id', scenarioId).maybeSingle()
  ).data as OverrideBefore | null;
}

/**
 * Write a few columns of one scenario's row: an UPDATE guarded by
 * `deleted_at is null` when the row exists, else an insert of a sparse row
 * (library scenarios only — the callers refuse a missing `admin:` row).
 */
async function writeColumns(
  sb: SupabaseClient,
  scenarioId: string,
  columns: Record<string, unknown>,
  existing: boolean,
): Promise<{ data: unknown; error: DbError; conflict: boolean }> {
  if (existing) {
    const res = await sb
      .from('scenario_overrides')
      .update(columns)
      .eq('scenario_id', scenarioId)
      .is('deleted_at', null)
      .select('*')
      .maybeSingle();
    return { data: res.data, error: res.error, conflict: !res.error && !res.data };
  }
  const res = await sb
    .from('scenario_overrides')
    .insert({ scenario_id: scenarioId, ...columns })
    .select('*')
    .maybeSingle();
  return { data: res.data, error: res.error, conflict: false };
}

type Ctx = Exclude<Awaited<ReturnType<typeof requireAdmin>>, Response>;

/** `?op=visibility` — Publish / Unpublish from a gallery card (see the header). */
async function setVisibility(ctx: Ctx, body: { scenario_id: string; visible?: unknown; baseUpdatedAt?: unknown }): Promise<Response> {
  const id = body.scenario_id;
  if (typeof body.visible !== 'boolean') return errorResponse(400, 'visible must be true or false');
  if (!/^(seed|admin):/.test(id)) {
    return errorResponse(400, 'Only library and Studio scenarios can be published from the Studio.');
  }
  const before = await readOverride(ctx.sb, id);
  if (before?.deleted_at) return errorResponse(409, DELETED_MESSAGE);
  if (id.startsWith('admin:') && !before) return errorResponse(404, 'That scenario no longer exists.');
  const stale = staleResponse(body.baseUpdatedAt, before);
  if (stale) return stale;
  if (body.visible && before?.archived_at) return errorResponse(400, ARCHIVED_MESSAGE);
  if (body.visible && id.startsWith('admin:') && before) {
    // The stored row must still be a complete, legal scenario to go live.
    const invalid = validateOverride({ ...(before as unknown as OverrideUpsert), visible: true });
    if (invalid) return errorResponse(400, `Not ready to publish: ${invalid}`);
    const unknown = await rejectUnknownObjection(ctx.sb, before.pushback_id, 'Not ready to publish: ');
    if (unknown) return unknown;
  }
  const saved = await writeColumns(ctx.sb, id, { visible: body.visible, updated_by: ctx.user.id }, Boolean(before));
  if (saved.error) return errorResponse(500, saved.error.message ?? 'Database error');
  if (saved.conflict) return errorResponse(409, DELETED_MESSAGE);
  await writeAuditLog(ctx, {
    entity_type: 'scenario_override',
    entity_id: id,
    action: before ? 'update' : 'create',
    before,
    after: saved.data,
    note: body.visible ? 'Published from the Studio gallery' : 'Unpublished from the Studio gallery',
  });
  return jsonResponse(saved.data);
}

/** `?op=archive` — Archive / Restore (see the header). */
async function setArchived(ctx: Ctx, body: { scenario_id: string; archived?: unknown; baseUpdatedAt?: unknown }): Promise<Response> {
  const id = body.scenario_id;
  if (typeof body.archived !== 'boolean') return errorResponse(400, 'archived must be true or false');
  if (!/^(seed|admin):/.test(id)) {
    return errorResponse(400, 'A trainee’s own scenario can’t be archived.');
  }
  const before = await readOverride(ctx.sb, id);
  if (before?.deleted_at) return errorResponse(409, DELETED_MESSAGE);
  if (id.startsWith('admin:') && !before) return errorResponse(404, 'That scenario no longer exists.');
  const stale = staleResponse(body.baseUpdatedAt, before);
  if (stale) return stale;
  const columns = body.archived
    ? { archived_at: new Date().toISOString(), archived_by: ctx.user.id, visible: false, updated_by: ctx.user.id }
    : { archived_at: null, archived_by: null, updated_by: ctx.user.id };
  // Restoring a scenario that has no row (never archived) is a no-op.
  if (!body.archived && !before) return jsonResponse({ scenario_id: id, archived_at: null });
  const saved = await writeColumns(ctx.sb, id, columns, Boolean(before));
  if (saved.error) {
    if (isMissingArchiveColumn(saved.error)) {
      return jsonResponse({ error: ARCHIVE_UNAVAILABLE_MESSAGE, code: 'archive_unavailable' }, { status: 503 });
    }
    return errorResponse(500, saved.error.message ?? 'Database error');
  }
  if (saved.conflict) return errorResponse(409, DELETED_MESSAGE);
  await writeAuditLog(ctx, {
    entity_type: 'scenario_override',
    entity_id: id,
    action: before ? 'update' : 'create',
    before,
    after: saved.data,
    note: body.archived ? 'Archived from the Studio gallery' : 'Restored from the archive (hidden)',
  });
  return jsonResponse(saved.data);
}

/** The saved row, plus a notice when an optional column could not be stored. */
function savedResponse(
  data: unknown,
  dropped: {
    speciesDropped: boolean;
    copiedFromDropped: boolean;
    criteriaDropped?: boolean;
    frenchDropped?: boolean;
  },
): Response {
  const notice = dropped.speciesDropped
    ? SPECIES_COLUMN_MISSING
    : dropped.criteriaDropped
      ? SUCCESS_CRITERIA_COLUMN_MISSING
      : dropped.frenchDropped
        ? FRENCH_COLUMNS_MISSING
        : dropped.copiedFromDropped
          ? COPIED_FROM_COLUMN_MISSING
          : null;
  if (!notice) return jsonResponse(data);
  const row = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  return jsonResponse({ ...row, [SPECIES_NOTICE_KEY]: notice });
}

/** The trainee app's cat switch (`useTrainingSpecies`; code default OFF). */
const CAT_SWITCH = 'scenario.cat.enabled';

/**
 * Whether trainees can see cat scenarios: 'on' | 'off' | 'some' (a targeted
 * rule), or null when it can't be read. Resolved here with the service role
 * so the Studio can warn about it with `scenarios.read` alone; it never needs
 * `flags.read`.
 */
async function catSwitchState(sb: SupabaseClient): Promise<'on' | 'off' | 'some' | null> {
  try {
    const [flagRes, rulesRes] = await Promise.all([
      sb.from('flags').select('key, default_value, value_type').eq('key', CAT_SWITCH).maybeSingle(),
      sb
        .from('flag_rules')
        .select('id, flag_key, priority, audience, value, enabled')
        .eq('flag_key', CAT_SWITCH)
        .eq('enabled', true)
        .order('priority', { ascending: false }),
    ]);
    if (flagRes.error || rulesRes.error) return null;
    return switchAudienceState(
      CAT_SWITCH,
      (flagRes.data ?? null) as FlagRow | null,
      (rulesRes.data ?? []) as RuleRow[],
      false,
    );
  } catch {
    return null;
  }
}

/** 400 / 500 Response when `pushback_id` is a team id that can't be stored, else null. */
async function rejectUnknownObjection(
  sb: SupabaseClient,
  pushbackId: unknown,
  prefix = '',
): Promise<Response | null> {
  if (!isTeamObjectionId(pushbackId)) return null;
  const check = await checkTeamObjection(sb, pushbackId);
  if (check === 'ok') return null;
  if (check === 'unknown') return errorResponse(400, `${prefix}${UNKNOWN_OBJECTION_MESSAGE}`);
  return errorResponse(500, check.error);
}

export default async (req: Request): Promise<Response> => {
  const ctx = await requireAdmin(req, 'scenarios.read');
  if (ctx instanceof Response) return ctx;

  if (req.method === 'GET') {
    // `?op=capabilities` — what this database can store (and whether
    // trainees can see cat scenarios at all). Today: whether the
    // `species` column exists (it does in production since 2026-09-27; a
    // project that has not run the migration answers false), so the Studio
    // can refuse to publish a cat scenario that would reach trainees as a
    // dog (and say why) BEFORE a save, and keep saying it after a reload.
    if (new URL(req.url).searchParams.get('op') === 'capabilities') {
      const [probe, archiveProbe, cats] = await Promise.all([
        ctx.sb.from('scenario_overrides').select('species').limit(1),
        ctx.sb.from('scenario_overrides').select('archived_at').limit(1),
        catSwitchState(ctx.sb),
      ]);
      if (probe.error && !isMissingSpeciesColumn(probe.error)) {
        return errorResponse(500, probe.error.message);
      }
      // `archive` (20261107000000): unknown errors read as "not available"
      // rather than failing the species answer the editor depends on.
      // `cats`: who the trainee app shows cat scenarios to (the Studio warns
      // while it isn't everyone); null = couldn't read the switch.
      return jsonResponse({ species: !probe.error, archive: !archiveProbe.error, cats });
    }
    // Match the consumer's flags-resolve filter: soft-deleted admin
    // scenarios are tombstones, not part of the live library. Without
    // this, the Scenario Builder list would show admin-authored
    // scenarios that the admin had already deleted — they're still
    // physically present so audit-log revert can resurrect them.
    const { data, error } = await ctx.sb
      .from('scenario_overrides')
      .select('*')
      .is('deleted_at', null)
      .order('updated_at', { ascending: false });
    if (error) return errorResponse(500, error.message);
    return jsonResponse(data ?? []);
  }

  if (req.method !== 'POST') return errorResponse(405, 'Method not allowed');
  if (!can(ctx, 'scenarios.write')) return errorResponse(403, 'Missing permission: scenarios.write');

  const op = new URL(req.url).searchParams.get('op') ?? 'upsert';
  let body: OverrideUpsert;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return errorResponse(413, 'Request too large');
    body = JSON.parse(text) as OverrideUpsert;
  } catch {
    return errorResponse(400, 'Invalid JSON');
  }
  if (!body || typeof body !== 'object' || typeof body.scenario_id !== 'string' || !body.scenario_id) {
    return errorResponse(400, 'scenario_id required');
  }

  if (op === 'delete') {
    const before = (
      await ctx.sb
        .from('scenario_overrides')
        .select('*')
        .eq('scenario_id', body.scenario_id)
        .maybeSingle()
    ).data;
    // Admin-authored scenarios soft-delete (so audit revert can resurrect
    // them); seed/user override rows hard-delete (the base scenario remains
    // in code/Supabase, only the overlay is removed).
    if (body.scenario_id.startsWith('admin:')) {
      const { error } = await ctx.sb
        .from('scenario_overrides')
        .update({ deleted_at: new Date().toISOString(), updated_by: ctx.user.id })
        .eq('scenario_id', body.scenario_id);
      if (error) return errorResponse(500, error.message);
    } else {
      const { error } = await ctx.sb
        .from('scenario_overrides')
        .delete()
        .eq('scenario_id', body.scenario_id);
      if (error) return errorResponse(500, error.message);
    }
    await writeAuditLog(ctx, {
      entity_type: 'scenario_override',
      entity_id: body.scenario_id,
      action: 'delete',
      before,
    });
    return jsonResponse({ ok: true });
  }

  if (op === 'visibility') return setVisibility(ctx, body as unknown as { scenario_id: string });
  if (op === 'archive') return setArchived(ctx, body as unknown as { scenario_id: string });

  if (op === 'duplicate') {
    // Only admin-authored rows are self-contained. A seed/user override row is
    // a sparse overlay on a base scenario that lives in code (or in
    // user_scenarios) — copying just the overlay would produce a hollow
    // scenario missing everything the base supplied.
    if (!body.scenario_id?.startsWith('admin:')) {
      return errorResponse(
        400,
        'Duplicate library/user scenarios from the editor (it copies the full scenario)',
      );
    }
    const src = (
      await ctx.sb
        .from('scenario_overrides')
        .select('*')
        .eq('scenario_id', body.scenario_id)
        .maybeSingle()
    ).data;
    if (!src) return errorResponse(404, 'Source scenario not found');
    // Identity and timestamps are the copy's own, never the source's.
    const {
      scenario_id: _sid,
      updated_at: _ua,
      updated_by: _ub,
      created_at: _ca,
      ...rest
    } = src as Record<string, unknown>;
    const newId = `admin:${crypto.randomUUID()}`;
    // `??` binds tighter than `?:`, so the old expression was
    // `(x ?? null) ? … : …` — a truthiness test wearing a nullish-coalescing
    // costume. Same result here, but it now says what it means.
    const srcCardTitle = rest.card_title_override as string | null;
    const payload = {
      ...rest,
      scenario_id: newId,
      visible: false,
      created_by: ctx.user.id,
      updated_by: ctx.user.id,
      deleted_at: null,
      card_title_override: srcCardTitle ? `${srcCardTitle} (copy)` : 'Copy of scenario',
      // The copy's provenance is the row it was copied from — never the
      // source's own `copied_from`.
      copied_from: body.scenario_id,
      // A copy of an archived scenario is a fresh draft, not archived. Only
      // named when the source row has the columns (an older project has none).
      ...('archived_at' in rest ? { archived_at: null, archived_by: null } : {}),
    };
    // The copy is hidden, so the "admin scenarios need every field" rule
    // doesn't apply — but its column VALUES must still be legal, or a bad row
    // stored before this validation existed would clone itself forward.
    const invalidCopy = validateOverride(payload as unknown as OverrideUpsert, {
      requireAdminFields: false,
    });
    if (invalidCopy) return errorResponse(400, `Cannot duplicate: ${invalidCopy}`);
    const unknownCopy = await rejectUnknownObjection(ctx.sb, rest.pushback_id, 'Cannot duplicate: ');
    if (unknownCopy) return unknownCopy;
    const saved = await upsertOverrideRow(ctx.sb, payload);
    if (saved.error) return errorResponse(500, saved.error.message ?? 'Database error');
    await writeAuditLog(ctx, {
      entity_type: 'scenario_override',
      entity_id: newId,
      action: 'create',
      after: saved.data,
      note: `Duplicated from ${body.scenario_id}`,
    });
    // The admin asked for a copy, not for provenance: a dropped
    // `copied_from` here is not worth a notice (the audit note keeps it).
    return savedResponse(saved.data, { ...saved, copiedFromDropped: false });
  }

  const invalid = validateOverride(body);
  if (invalid) return errorResponse(400, invalid);
  const unknownObjection = await rejectUnknownObjection(ctx.sb, body.pushback_id);
  if (unknownObjection) return unknownObjection;

  const before = (
    await ctx.sb
      .from('scenario_overrides')
      .select('*')
      .eq('scenario_id', body.scenario_id)
      .maybeSingle()
  ).data as OverrideBefore | null;
  // A soft-deleted admin scenario is a tombstone kept for Audit → Revert.
  // Writing over it would leave `deleted_at` set (it is not writable), so
  // the save would "succeed" while the scenario stayed invisible to everyone
  // — e.g. a draft resumed in one browser after another admin deleted it.
  // Say so instead; restoring is Audit's job, or the admin saves a copy.
  if (before?.deleted_at) return errorResponse(409, DELETED_MESSAGE);
  // Optimistic concurrency (see the header). `null` means the editor saw no
  // row; any mismatch means someone else saved since — including creating a
  // row for a library scenario that had none.
  const stale = staleResponse(body.baseUpdatedAt, before);
  if (stale) return stale;
  // An archived scenario goes live only after a Restore (a separate step).
  if (body.visible === true && before?.archived_at) return errorResponse(400, ARCHIVED_MESSAGE);
  const isNewAdmin =
    body.scenario_id.startsWith('admin:') && (!before || before.created_by == null);
  // Provenance is written once, when the row is created (validateOverride
  // already limited it to admin: ids). On an update it is ignored, so a later
  // save can never rewrite where a scenario came from.
  const copiedFrom = !before && typeof body.copied_from === 'string' ? body.copied_from : null;
  const saved = await upsertOverrideRow(
    ctx.sb,
    {
      ...pickWritable(body),
      updated_by: ctx.user.id,
      ...(isNewAdmin ? { created_by: ctx.user.id } : {}),
      ...(copiedFrom ? { copied_from: copiedFrom } : {}),
    },
    { existing: Boolean(before) },
  );
  if (saved.error) return errorResponse(500, saved.error.message ?? 'Database error');
  // The row was soft-deleted between our read and our write.
  if (saved.conflict) return errorResponse(409, DELETED_MESSAGE);
  await writeAuditLog(ctx, {
    entity_type: 'scenario_override',
    entity_id: body.scenario_id,
    action: before ? 'update' : 'create',
    before,
    after: saved.data,
  });
  return savedResponse(saved.data, saved);
};
