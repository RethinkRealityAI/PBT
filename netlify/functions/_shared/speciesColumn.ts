/**
 * The `scenario_overrides.species` column (applied to production 2026-09-27;
 * a project that has not run the migration still degrades safely)
 * (supabase/migrations/20260925000000_scenario_species.sql) — one test for
 * "this error means the column isn't there yet", shared by the write path
 * (admin-scenario-overrides) and the trainee snapshot (flags-resolve).
 */
export type DbError = { code?: string; message?: string } | null | undefined;

/**
 * True when the error says `scenario_overrides.species` does not exist yet:
 * PostgREST's schema-cache miss (PGRST204 "Could not find the 'species'
 * column of 'scenario_overrides' in the schema cache") or Postgres' own
 * undefined_column (42703). Must name `species` — a missing column that is
 * NOT this one is a real fault and keeps failing loudly.
 */
export function isMissingSpeciesColumn(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code !== 'PGRST204' && e.code !== '42703') return false;
  return /\bspecies\b/i.test(typeof e.message === 'string' ? e.message : '');
}

/**
 * Same test for `scenario_overrides.success_criteria`
 * (20261013000000_scenario_success_criteria.sql): the save endpoint retries
 * without it, and the AI override loader reads the AI notes alone.
 */
export function isMissingSuccessCriteriaColumn(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code !== 'PGRST204' && e.code !== '42703') return false;
  return /\bsuccess_criteria\b/i.test(typeof e.message === 'string' ? e.message : '');
}

/**
 * The French columns of `scenario_overrides` (card_title_fr, context_fr,
 * opening_line_fr — 20261216000000_french_team_content.sql). One test for all
 * three: they arrive together. Must name one of them — any other missing
 * column is a real fault and keeps failing loudly.
 */
export const SCENARIO_FRENCH_COLUMNS = ['card_title_fr', 'context_fr', 'opening_line_fr'] as const;

export function isMissingScenarioFrenchColumn(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code !== 'PGRST204' && e.code !== '42703') return false;
  return /\b(card_title_fr|context_fr|opening_line_fr)\b/i.test(typeof e.message === 'string' ? e.message : '');
}
