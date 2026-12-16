import type { DriverKey } from '../lib/tokens';
import type { ScenarioSpecies } from '../../../src/shared/scenarios/species';
import type { DifficultyLevel } from '../../../src/shared/scenarios/difficulty';

export interface AdminUser {
  user_id: string;
  display_name: string | null;
  echo_primary: DriverKey | null;
  echo_secondary: DriverKey | null;
  is_admin: boolean;
  disabled: boolean;
  /** Role key, or null for a plain (non-admin) account. */
  admin_role: string | null;
  /** Per-user exceptions layered over the role. */
  permission_overrides: { grant?: string[]; revoke?: string[] };
  email: string | null;
  created_at: string;
}

/** Payloads for the admin-user-actions write endpoint. */
export type UserAction =
  | { op: 'set_role'; userId: string; roleKey: string | null }
  | { op: 'set_overrides'; userId: string; grant: string[]; revoke: string[] }
  | { op: 'set_disabled'; userId: string; value: boolean }
  | {
      op: 'create';
      email: string;
      password: string;
      displayName?: string;
      roleKey?: string | null;
    }
  | { op: 'delete'; userId: string }
  /**
   * A temporary password (12–72 characters). Needs `team.manage`; never your
   * own account; an owner's only by an owner. The server flags the account
   * (`user_metadata.must_change_password`) so they choose their own at
   * next sign-in.
   */
  | { op: 'set_password'; userId: string; password: string };

export interface AdminSession {
  id: string;
  user_id: string | null;
  scenario: Record<string, unknown> | null;
  scenario_summary: string | null;
  pushback_id: string | null;
  driver: DriverKey | null;
  transcript: Array<{ role: string; text: string; timestamp?: number }> | null;
  score_report: Record<string, unknown> | null;
  score_overall: number | null;
  /**
   * True when `score_report` is a scoring-failure placeholder: `score_overall`
   * is then a stand-in 0, not a result, and must be excluded from every
   * average, count and trend. Derived server-side in `admin-sessions`.
   */
  score_unavailable: boolean;
  /**
   * The scenario's difficulty (1 Coachable … 4 Combative), read server-side
   * from the stored `scenario` jsonb in `admin-sessions`; null when the row
   * never stored one (backfilled / older sessions). Optional because a
   * deploy older than this field omits it. Context beside a score only — the
   * scorer holds every level to the same standard.
   */
  difficulty?: DifficultyLevel | null;
  duration_seconds: number | null;
  mode: 'text' | 'voice' | null;
  completed: boolean;
  ended_reason: string | null;
  /**
   * Anonymous sessions (no account): `user_id` is null and the random
   * per-device id groups one device's sessions. Never a name or an email.
   */
  anon_session_id?: string | null;
  /** App language the session was played in; null before 2026-10-15. */
  locale?: string | null;
  /**
   * 'reconstructed' = rebuilt from app activity for an anonymous session
   * before 2026-10-15 (no transcript, no score were ever stored).
   */
  origin?: 'app' | 'reconstructed' | null;
  model_id: string | null;
  turns: number | null;
  created_at: string;
}

export interface AiCall {
  id: string;
  session_id: string | null;
  user_id: string | null;
  call_type: 'roleplay' | 'evaluate' | 'voice' | 'hint';
  model_id: string;
  latency_ms: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  refusal: boolean;
  off_topic: boolean;
  end_token_emitted: boolean;
  retries: number;
  error: string | null;
  created_at: string;
}

export interface UserScenario {
  id: string;
  creator_id: string;
  title: string;
  breed: string | null;
  life_stage: string | null;
  difficulty: number | null;
  pushback_id: string | null;
  pushback_notes: string | null;
  weight_kg: number | null;
  persona: string | null;
  suggested_driver: string | null;
  context: string | null;
  opening_line: string | null;
  scenario_summary: string | null;
  is_public: boolean;
  plays: number;
  avg_score: number | null;
  created_at: string;
  updated_at?: string | null;
  /**
   * 'dog' | 'cat' — which animal the trainee built it for (null/absent =
   * dog). Column added by migration 20261012000000_scenario_objections.sql;
   * rows from a project that has not run it have no such key.
   */
  species?: ScenarioSpecies | null;
}

export interface AnalyzerEvent {
  id: string;
  user_id: string | null;
  breed: string | null;
  weight_kg: number | null;
  bcs: number | null;
  mcs: number | null;
  activity: string | null;
  kcal_target: number | null;
  verdict: 'on_track' | 'watch' | 'adjust' | 'concern' | null;
  created_at: string;
}

export interface NavEvent {
  id: number;
  user_id: string | null;
  anon_session_id: string | null;
  event_type: string;
  screen: string | null;
  target: string | null;
  meta: Record<string, unknown> | null;
  dwell_ms: number | null;
  created_at: string;
}

export type Verdict = AnalyzerEvent['verdict'];

export interface SessionFeedbackRow {
  id: string;
  session_id: string | null;
  user_id: string | null;
  anon_session_id: string | null;
  realism: number | null;
  ai_quality: number | null;
  comfort: number | null;
  comment: string | null;
  scenario_summary: string | null;
  pushback_id: string | null;
  created_at: string;
}

export interface PlatformReportRow {
  id: string;
  user_id: string | null;
  anon_session_id: string | null;
  kind: 'bug' | 'suggestion';
  message: string;
  screen: string | null;
  user_agent: string | null;
  status: 'open' | 'triaged' | 'resolved' | 'dismissed';
  created_at: string;
}

export type FlagSurface = 'screen' | 'nav' | 'scenario' | 'component' | 'field' | 'ai';
export type FlagValueType = 'boolean' | 'string' | 'number' | 'json';

export interface FlagDef {
  key: string;
  surface: FlagSurface;
  value_type: FlagValueType;
  default_value: unknown;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface FlagAudience {
  drivers?: DriverKey[];
  user_ids?: string[];
  anon_session_ids?: string[];
  clinic_ids?: string[];
  percentage?: number;
}

export interface FlagRule {
  id: string;
  flag_key: string;
  priority: number;
  audience: FlagAudience;
  value: unknown;
  enabled: boolean;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export interface ScenarioOverrideRow {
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
  /**
   * What a great answer includes — read by the SCORER only (never the AI
   * customer, never the public snapshot). Column added by migration
   * 20261013000000_scenario_success_criteria.sql; absent on an older project.
   */
  success_criteria?: string | null;
  card_title_override: string | null;
  card_subtitle_override: string | null;
  info_modal_title: string | null;
  info_modal_body: string | null;
  start_button_label: string | null;
  card_driver_override: DriverKey | null;
  /**
   * Canadian-French card title / backstory / opening line (empty = trainees
   * using the app in French see the English). Columns added by migration
   * 20261216000000_french_team_content.sql; absent before it is applied.
   */
  card_title_fr?: string | null;
  context_fr?: string | null;
  opening_line_fr?: string | null;
  breed: string | null;
  life_stage: string | null;
  pushback_id: string | null;
  pushback_notes: string | null;
  suggested_driver: DriverKey | null;
  weight_kg: number | null;
  /**
   * 'dog' | 'cat' (null/absent = dog). Column added by migration
   * 20260925000000_scenario_species.sql (applied to production 2026-09-27);
   * rows read from a project that has not run it have no such key.
   */
  species?: ScenarioSpecies | null;
  /** Clinical focus area key (see src/shared/knowledge/focusAreas.ts). */
  focus_area: string | null;
  /** knowledge_documents.slug values explicitly attached to this scenario. */
  knowledge_slugs: string[] | null;
  /**
   * For an `admin:` scenario made from another one ("Add to library" on a
   * trainee's scenario, or Duplicate): the source id — `user:<uuid>`,
   * `seed:<n>` or `admin:<uuid>`. Display only. The server stores it when the
   * row is CREATED and ignores it on updates. Column added by migration
   * 20261012000000_scenario_objections.sql; absent before it is applied.
   */
  copied_from?: string | null;
  /**
   * Archived in the Studio gallery ("put away"): hidden from trainees and out
   * of the default gallery until restored. Server-managed (op=archive only);
   * migration 20261107000000_scenario_tags_archive.sql — absent before it.
   */
  archived_at?: string | null;
  archived_by?: string | null;
  deleted_at: string | null;
  created_by: string | null;
  updated_by: string | null;
  updated_at: string;
}

export interface KnowledgeDocument {
  id: string;
  slug: string;
  title: string;
  category: string;
  source: string;
  metadata: Record<string, unknown> | null;
  content: string;
  updated_at: string;
  created_at: string;
  chunk_count: number;
}

/** Entity kinds `writeAuditLog` can stamp. Keep in sync with `_shared/admin.ts`. */
export type AuditEntityType =
  | 'flag'
  | 'flag_rule'
  | 'scenario_override'
  | 'simulation_config'
  | 'user'
  | 'role'
  | 'invite'
  | 'email_settings'
  | 'email_template'
  | 'knowledge_document'
  | 'report'
  | 'scenario_objection'
  | 'scenario_objection_category'
  | 'scenario_tag'
  | 'echo_quiz';

/**
 * Entity kinds the revert endpoint can actually roll back.
 *
 * Anything outside this set 400s server-side, so the Audit log disables its
 * Revert button for them rather than offering an action that cannot succeed.
 * Keep it in lockstep with the restore branches in `admin-audit-revert`.
 */
export const REVERTABLE_ENTITY_TYPES: ReadonlySet<AuditEntityType> = new Set<AuditEntityType>([
  'flag',
  'flag_rule',
  'scenario_override',
  'simulation_config',
  'knowledge_document',
]);

export interface AuditLogRow {
  id: string;
  actor_id: string | null;
  entity_type: AuditEntityType;
  entity_id: string;
  action: 'create' | 'update' | 'delete' | 'revert';
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  note: string | null;
  created_at: string;
}
