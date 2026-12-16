/**
 * Consumer-side feature flag client.
 *
 * Calls the public `flags-resolve` Netlify function with an audience
 * descriptor (anon session id, optional auth user id, primary driver) and
 * receives a snapshot of resolved flag values + scenario overrides.
 *
 * Snapshots are cached in-memory for the session and refreshed on auth /
 * profile change. Default values come from this file too — they are the
 * fallback when the network is unavailable, and they document every flag
 * key the consumer app reads.
 */
import type { SimulationConfig } from '../data/knowledge/simulationConfig';
import type { TeamObjection } from '../shared/scenarios/objections';
import type { ObjectionCategory } from '../shared/scenarios/objectionCategories';

export type FlagKey =
  | 'screen.analyzer.enabled'
  | 'screen.act_guide.enabled'
  | 'screen.resources.enabled'
  | 'screen.stats.enabled'
  | 'screen.history.enabled'
  | 'screen.create.enabled'
  | 'screen.voice.enabled'
  | 'screen.fecalScan.enabled'
  | 'nav.tab.home.enabled'
  | 'nav.tab.history.enabled'
  | 'nav.tab.resources.enabled'
  | 'nav.tab.settings.enabled'
  | 'nav.sidebar.create.enabled'
  | 'nav.sidebar.analyzer.enabled'
  | 'nav.sidebar.fecalScan.enabled'
  | 'nav.sidebar.history.enabled'
  | 'nav.sidebar.resources.enabled'
  | 'component.home.save_progress_banner'
  | 'component.home.act_guide_card'
  | 'component.home.echo_profile_card'
  | 'component.home.library_card'
  | 'component.chat.coach_drawer'
  | 'component.stats.sentiment_chart'
  | 'component.score.sources'
  | 'field.home.headline'
  | 'field.home.welcome_eyebrow'
  | 'scenario.cat.enabled';

export const FLAG_DEFAULTS: Record<FlagKey, unknown> = {
  'screen.analyzer.enabled': true,
  'screen.act_guide.enabled': true,
  'screen.resources.enabled': true,
  'screen.stats.enabled': true,
  'screen.history.enabled': true,
  'screen.create.enabled': true,
  'screen.voice.enabled': true,
  'screen.fecalScan.enabled': true,
  'nav.tab.home.enabled': true,
  'nav.tab.history.enabled': true,
  'nav.tab.resources.enabled': true,
  'nav.tab.settings.enabled': true,
  'nav.sidebar.create.enabled': true,
  'nav.sidebar.analyzer.enabled': true,
  'nav.sidebar.fecalScan.enabled': true,
  'nav.sidebar.history.enabled': true,
  'nav.sidebar.resources.enabled': true,
  'component.home.save_progress_banner': true,
  'component.home.act_guide_card': true,
  'component.home.echo_profile_card': true,
  'component.home.library_card': true,
  // In-chat coach hints (the Coach button). The key predates the feature and
  // its old `false` default switched nothing; it is now the hints' off switch.
  'component.chat.coach_drawer': true,
  'component.stats.sentiment_chart': true,
  // The collapsed Sources list under Coach notes (the papers the feedback
  // drew on). Off: no list; the feedback itself never names authors.
  'component.score.sources': true,
  'field.home.headline': '',
  'field.home.welcome_eyebrow': '',
  // Cat scenarios for trainees (the Dog | Cat switch on Build a scenario and
  // Home, cat builds, published cat scenarios). OFF until the feline content
  // ships: the trainee app is dogs only.
  'scenario.cat.enabled': false,
};

export interface ScenarioOverride {
  scenario_id: string;
  visible: boolean;
  sort_order: number | null;
  title_override: string | null;
  context_override: string | null;
  opening_line_override: string | null;
  difficulty_override: number | null;
  persona_override: string | null;
  prompt_prefix: string | null;
  prompt_suffix: string | null;
  // Card-level overrides
  card_title_override: string | null;
  card_subtitle_override: string | null;
  info_modal_title: string | null;
  info_modal_body: string | null;
  start_button_label: string | null;
  card_driver_override: string | null;
  /**
   * Canadian-French card title / backstory / opening line. Optional on the
   * wire: the columns arrive with migration 20261216000000_french_team_content.sql
   * and until it is applied the snapshot has no such keys (English is shown).
   */
  card_title_fr?: string | null;
  context_fr?: string | null;
  opening_line_fr?: string | null;
  // Admin-authored scenario fields (only populated for `admin:<uuid>` rows)
  breed: string | null;
  life_stage: string | null;
  pushback_id: string | null;
  pushback_notes: string | null;
  suggested_driver: string | null;
  weight_kg: number | null;
  /**
   * 'dog' | 'cat'. Optional on the wire: the column arrives with migration
   * 20260925000000_scenario_species.sql, and until it is applied the
   * snapshot simply has no key (treated as a dog).
   */
  species?: string | null;
  // Retrieval targeting (scenario ↔ knowledge links)
  focus_area?: string | null;
  knowledge_slugs?: string[] | null;
}

export interface FlagSnapshot {
  flags: Record<string, unknown>;
  scenarioOverrides: ScenarioOverride[];
  /** Global admin simulation config (scoring, drivers, pushbacks, prompt wraps). */
  simulationConfig?: SimulationConfig | null;
  /**
   * Team-authored objections (`scenario_objections`, non-deleted, retired ones
   * included with `visible: false` so scenarios built on them still resolve).
   * Absent on an older server or before the migration — treat as none.
   */
  objections?: TeamObjection[];
  /**
   * Stored categories (`scenario_objection_categories`, non-deleted): the
   * team's own plus admin edits of the built-in ones. Merge with the code's
   * built-ins via `mergeCategories` — never read raw. Absent = none.
   */
  objectionCategories?: ObjectionCategory[];
  fetchedAt: number;
}

export interface AudienceInput {
  user_id?: string | null;
  anon_session_id?: string | null;
  driver?: string | null;
  clinic_id?: string | null;
}

const ENDPOINT = '/.netlify/functions/flags-resolve';

/**
 * Fetch a fresh snapshot. Throws on network error — callers should fall
 * back to FLAG_DEFAULTS.
 */
export async function fetchFlagSnapshot(
  audience: AudienceInput,
): Promise<FlagSnapshot> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(audience),
  });
  if (!res.ok) throw new Error(`flags-resolve failed (${res.status})`);
  return (await res.json()) as FlagSnapshot;
}

/** Pure helper: read a value from a snapshot with a typed fallback. */
export function readFlag<T>(
  snapshot: FlagSnapshot | null,
  key: FlagKey,
  fallback: T,
): T {
  if (!snapshot) return (FLAG_DEFAULTS[key] as T) ?? fallback;
  const v = snapshot.flags[key];
  if (v === undefined || v === null) return (FLAG_DEFAULTS[key] as T) ?? fallback;
  return v as T;
}

export function findOverride(
  snapshot: FlagSnapshot | null,
  scenarioId: string,
): ScenarioOverride | null {
  if (!snapshot) return null;
  return snapshot.scenarioOverrides.find((o) => o.scenario_id === scenarioId) ?? null;
}
