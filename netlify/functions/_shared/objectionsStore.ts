/**
 * Team-authored objections (`scenario_objections`) and objection categories
 * (`scenario_objection_categories`), both from migration
 * 20261012000000_scenario_objections.sql — the server's one way to READ them
 * and to recognise "that migration has not been applied yet".
 *
 * Writes live in `admin-objections` only. Readers:
 *   • flags-resolve       — the public snapshot (retired ones included, so a
 *                           scenario built on one still resolves);
 *   • _shared/ai.ts       — merges their coaching into the simulation config
 *                           the AI functions build prompts from;
 *   • admin-scenario-*    — the Studio assistant, inspector and save path.
 * Categories (`readCategories`) have the same readers: the snapshot publishes
 * the stored rows, and every server-side retrieval reads a category's
 * knowledge for a scenario that picked none of its own.
 *
 * Until the migration runs every reader degrades to "no team objections"
 * (built-ins only) and "no stored categories" (the built-in ones, with no
 * knowledge attached) — never a failed request. `isMissingObjectionsTable` /
 * `isMissingCategoriesTable` are the tests for that state; any OTHER database
 * error is reported as such so a real fault is never mistaken for "not
 * migrated yet".
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  rowToTeamObjection,
  sortTeamObjections,
  type TeamObjection,
} from '../../../src/shared/scenarios/objections';
import {
  rowToCategory,
  sortCategories,
  type ObjectionCategory,
} from '../../../src/shared/scenarios/objectionCategories';

export const OBJECTIONS_MIGRATION = '20261012000000_scenario_objections.sql';

/** What the app needs to resolve and play an objection (no authorship columns). */
export const OBJECTION_READ_COLUMNS =
  'id, title, example, title_fr, example_fr, species, category_id, coaching, visible, sort_order, updated_at';

/** The admin list adds the lifecycle columns. */
export const OBJECTION_ADMIN_COLUMNS = `${OBJECTION_READ_COLUMNS}, created_at, deleted_at`;

export type DbError = { code?: string; message?: string } | null | undefined;

function codeAndMessage(error: unknown): { code: unknown; message: string } | null {
  if (!error || typeof error !== 'object') return null;
  const e = error as { code?: unknown; message?: unknown };
  return { code: e.code, message: typeof e.message === 'string' ? e.message : '' };
}

/**
 * True when the error says `scenario_objections` does not exist yet:
 * PostgREST's schema-cache miss (PGRST205 "Could not find the table
 * 'public.scenario_objections' in the schema cache") or Postgres' own
 * undefined_table (42P01). Must NAME the table — a different missing
 * relation is a real fault and keeps failing loudly.
 */
export function isMissingObjectionsTable(error: unknown): boolean {
  const e = codeAndMessage(error);
  if (!e || (e.code !== 'PGRST205' && e.code !== '42P01')) return false;
  return /\bscenario_objections\b/i.test(e.message);
}

/**
 * True when the error says `scenario_objection_categories` does not exist
 * yet — same codes as `isMissingObjectionsTable`, and it must NAME this
 * table (the two names differ, so neither test matches the other's table).
 */
export function isMissingCategoriesTable(error: unknown): boolean {
  const e = codeAndMessage(error);
  if (!e || (e.code !== 'PGRST205' && e.code !== '42P01')) return false;
  return /\bscenario_objection_categories\b/i.test(e.message);
}

/** Either table of the objections migration is missing. */
export function isMissingObjectionsMigration(error: unknown): boolean {
  return isMissingObjectionsTable(error) || isMissingCategoriesTable(error);
}

/**
 * True when the error says `scenario_overrides.copied_from` does not exist
 * yet (PGRST204 on a write, 42703 on a select). Named, like
 * `isMissingSpeciesColumn`, so no other missing column is swallowed.
 */
export function isMissingCopiedFromColumn(error: unknown): boolean {
  const e = codeAndMessage(error);
  if (!e || (e.code !== 'PGRST204' && e.code !== '42703')) return false;
  return /\bcopied_from\b/i.test(e.message);
}

export interface TeamObjectionsRead {
  /** Usable, non-deleted objections (retired included), display order. */
  objections: TeamObjection[];
  /** The table does not exist (migration pending). */
  missing: boolean;
  /** Any failure, including `missing`; null on success. */
  error: DbError;
}

/** Stored rows → usable objections. A malformed row is dropped, never half-rendered. */
export function toTeamObjections(rows: unknown): TeamObjection[] {
  if (!Array.isArray(rows)) return [];
  const out: TeamObjection[] = [];
  for (const row of rows) {
    const o = rowToTeamObjection(row);
    if (o) out.push(o);
  }
  return sortTeamObjections(out);
}

/**
 * Every non-deleted team objection, retired ones included (a scenario built
 * on a retired objection must still play). Never throws.
 */
export async function readTeamObjections(sb: SupabaseClient): Promise<TeamObjectionsRead> {
  try {
    const { data, error } = await sb
      .from('scenario_objections')
      .select(OBJECTION_READ_COLUMNS)
      .is('deleted_at', null);
    if (error) return { objections: [], missing: isMissingObjectionsTable(error), error };
    return { objections: toTeamObjections(data), missing: false, error: null };
  } catch (err) {
    return {
      objections: [],
      missing: false,
      error: { message: err instanceof Error ? err.message : String(err) },
    };
  }
}

/**
 * Does this `team:` objection exist and is it not deleted? A missing table
 * (migration pending) means no team objection can exist → `unknown`; any
 * other database error is returned so the caller answers 500, not a
 * misleading "pick another one".
 */
export async function checkTeamObjection(
  sb: SupabaseClient,
  id: string,
): Promise<'ok' | 'unknown' | { error: string }> {
  const { data, error } = await sb
    .from('scenario_objections')
    .select('id, deleted_at')
    .eq('id', id)
    .maybeSingle();
  if (error) {
    return isMissingObjectionsTable(error) ? 'unknown' : { error: error.message ?? 'Database error' };
  }
  const row = data as { deleted_at?: string | null } | null;
  return row && !row.deleted_at ? 'ok' : 'unknown';
}

// ─────────────────────────────────────────────────────────────────────────
// Categories
// ─────────────────────────────────────────────────────────────────────────

/**
 * What the app needs of a stored category (no authorship columns), BEFORE the
 * icon migration. Prefer `categoryReadColumns()`, which adds `icon` once the
 * column exists.
 */
export const CATEGORY_READ_COLUMNS =
  'id, name, name_fr, description, focus_area, knowledge_slugs, sort_order, updated_at';

/** The admin list adds the lifecycle columns. Prefer `categoryAdminColumns()`. */
export const CATEGORY_ADMIN_COLUMNS = `${CATEGORY_READ_COLUMNS}, created_at, deleted_at`;

export const CATEGORY_ICONS_MIGRATION = '20261107000100_category_icons.sql';

/**
 * True when the error says `scenario_objection_categories.icon` does not
 * exist yet (PGRST204 on a write, 42703 on a select). Named, like
 * `isMissingCopiedFromColumn`, so no other missing column is swallowed.
 */
export function isMissingCategoryIconColumn(error: unknown): boolean {
  const e = codeAndMessage(error);
  if (!e || (e.code !== 'PGRST204' && e.code !== '42703')) return false;
  return /\bicon\b/i.test(e.message);
}

/**
 * When the icon column was last found missing. Remembered for ten minutes
 * (like the species column in flags-resolve) so a project that hasn't run
 * the migration pays one failed query per instance per ten minutes, not one
 * per read; after that the column is tried again.
 */
let categoryIconColumnMissingAt: number | null = null;
const ICON_REPROBE_MS = 10 * 60 * 1000;

function iconColumnKnownMissing(now = Date.now()): boolean {
  if (categoryIconColumnMissingAt === null) return false;
  if (now - categoryIconColumnMissingAt < ICON_REPROBE_MS) return true;
  categoryIconColumnMissingAt = null;
  return false;
}

/** Test hook: forget a remembered missing icon column. */
export function resetCategoryIconProbe(): void {
  categoryIconColumnMissingAt = null;
  categoryDescriptionFrMissingAt = null;
}

export const FRENCH_TEAM_CONTENT_MIGRATION = '20261216000000_french_team_content.sql';

/**
 * Same handling for `scenario_objection_categories.description_fr`
 * (migration 20261216000000_french_team_content.sql): named, so no other
 * missing column is swallowed.
 */
export function isMissingCategoryDescriptionFrColumn(error: unknown): boolean {
  const e = codeAndMessage(error);
  if (!e || (e.code !== 'PGRST204' && e.code !== '42703')) return false;
  return /\bdescription_fr\b/i.test(e.message);
}

let categoryDescriptionFrMissingAt: number | null = null;

function descriptionFrColumnKnownMissing(now = Date.now()): boolean {
  if (categoryDescriptionFrMissingAt === null) return false;
  if (now - categoryDescriptionFrMissingAt < ICON_REPROBE_MS) return true;
  categoryDescriptionFrMissingAt = null;
  return false;
}

/** The optional columns (icon, description_fr) the database is not known to lack. */
function optionalCategoryColumns(): string {
  return `${iconColumnKnownMissing() ? '' : ', icon'}${descriptionFrColumnKnownMissing() ? '' : ', description_fr'}`;
}

/**
 * The app's category columns: `icon` included unless it is known to be
 * missing. Typed as the base list so supabase-js infers the same row shape
 * either way (`icon` is read tolerantly by `rowToCategory`).
 */
export function categoryReadColumns(): typeof CATEGORY_READ_COLUMNS {
  return `${CATEGORY_READ_COLUMNS}${optionalCategoryColumns()}` as typeof CATEGORY_READ_COLUMNS;
}

/** The admin list's category columns (lifecycle included), `icon` as above. */
export function categoryAdminColumns(): typeof CATEGORY_ADMIN_COLUMNS {
  return `${CATEGORY_ADMIN_COLUMNS}${optionalCategoryColumns()}` as typeof CATEGORY_ADMIN_COLUMNS;
}

/**
 * Runs a category query that may name the `icon` column (a select through
 * `categoryReadColumns()` / `categoryAdminColumns()`, or a write carrying
 * `icon`). When the database says the column isn't there yet, it is
 * remembered and the query runs ONCE more — `run` must re-read the column
 * list / strip the field through `withoutIconColumn` on that second call.
 * `retried` tells the caller the icon was dropped (a save answers with a
 * notice). Any other error is returned untouched.
 */
export async function withCategoryIconFallback<R extends { error: unknown }>(
  run: () => PromiseLike<R>,
): Promise<R & { iconDropped?: boolean; descriptionFrDropped?: boolean }> {
  let iconDropped = false;
  let descriptionFrDropped = false;
  // At most three runs: each retry marks a different optional column missing.
  for (let attempt = 0; ; attempt++) {
    const res = await run();
    if (!res.error || attempt >= 2) {
      return Object.assign(res, {
        ...(iconDropped ? { iconDropped } : {}),
        ...(descriptionFrDropped ? { descriptionFrDropped } : {}),
      });
    }
    if (!iconDropped && isMissingCategoryIconColumn(res.error)) {
      categoryIconColumnMissingAt = Date.now();
      iconDropped = true;
      console.warn(
        `[objections] scenario_objection_categories.icon missing — apply ${CATEGORY_ICONS_MIGRATION}; categories read and save without their icon`,
      );
      continue;
    }
    if (!descriptionFrDropped && isMissingCategoryDescriptionFrColumn(res.error)) {
      categoryDescriptionFrMissingAt = Date.now();
      descriptionFrDropped = true;
      console.warn(
        `[objections] scenario_objection_categories.description_fr missing — apply ${FRENCH_TEAM_CONTENT_MIGRATION}; categories read and save without their French description`,
      );
      continue;
    }
    return Object.assign(res, {
      ...(iconDropped ? { iconDropped } : {}),
      ...(descriptionFrDropped ? { descriptionFrDropped } : {}),
    });
  }
}

/**
 * A category write's columns, minus the optional ones (`icon`,
 * `description_fr`) while the database is known to lack them. Returns the
 * same object when nothing is stripped.
 */
export function withoutIconColumn<T extends Record<string, unknown>>(columns: T): T {
  const dropIcon = iconColumnKnownMissing() && 'icon' in columns;
  const dropFr = descriptionFrColumnKnownMissing() && 'description_fr' in columns;
  if (!dropIcon && !dropFr) return columns;
  const rest: Record<string, unknown> = { ...columns };
  if (dropIcon) delete rest.icon;
  if (dropFr) delete rest.description_fr;
  return rest as T;
}

export interface CategoriesRead {
  /**
   * Usable, non-deleted STORED categories, display order: the team's own
   * plus admin edits of the built-ins. Merge with `mergeCategories` before
   * use — the built-ins themselves are not rows.
   */
  categories: ObjectionCategory[];
  /** The table does not exist (migration pending). */
  missing: boolean;
  /** Any failure, including `missing`; null on success. */
  error: DbError;
}

/** Stored rows → usable categories. A malformed row is dropped. */
export function toCategories(rows: unknown): ObjectionCategory[] {
  if (!Array.isArray(rows)) return [];
  const out: ObjectionCategory[] = [];
  for (const row of rows) {
    const c = rowToCategory(row);
    if (c) out.push(c);
  }
  return sortCategories(out);
}

/** Every non-deleted stored category. Never throws. */
export async function readCategories(sb: SupabaseClient): Promise<CategoriesRead> {
  try {
    const { data, error } = await withCategoryIconFallback(() =>
      sb.from('scenario_objection_categories').select(categoryReadColumns()).is('deleted_at', null),
    );
    if (error) return { categories: [], missing: isMissingCategoriesTable(error), error };
    return { categories: toCategories(data), missing: false, error: null };
  } catch (err) {
    return {
      categories: [],
      missing: false,
      error: { message: err instanceof Error ? err.message : String(err) },
    };
  }
}
