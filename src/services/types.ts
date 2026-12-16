import {
  bandFor,
  normalizeDimensions,
  weightedOverall,
  type DimensionKey,
  type LegacyScoreFields,
} from '../data/knowledge/scoringRubric';

/**
 * AI emotion / resolution state — same vocabulary the voice session uses
 * (red = defensive, yellow = receptive, green = convinced). Voice mode
 * gets this from the `updateEmotion` tool call; text mode gets it from
 * a structured-output field on each customer reply. Used to render the
 * state border + label on the AI bubble.
 */
export type AiEmotion = 'red' | 'yellow' | 'green';

export interface ChatMessage {
  role: 'user' | 'ai';
  text: string;
  timestamp: number;
  /** Customer's resolution state at the moment of this turn. AI turns
   *  only; user turns leave it undefined. */
  emotion?: AiEmotion;
  /** Internal flag — message is a transient error, never sent to the model */
  _transientError?: true;
}

/**
 * ACT-first scorecard returned by the evaluator (Phase 2).
 *
 * The five dimensions are the ACT pillars (acknowledge / clarify / transform)
 * plus empathy + rapport — see `scoringRubric.ts`. Legacy sales dimensions
 * from pre-Phase-2 records are preserved as optional fields (via
 * `LegacyScoreFields`) so historic sessions still deserialise; the
 * `normalizeScoreReport` helper backfills the new dimensions from them.
 */
export interface ScoreReport extends LegacyScoreFields {
  acknowledge: number;
  clarify: number;
  transform: number;
  empathy: number;
  rapport: number;

  overall: number;
  band: 'good' | 'ok' | 'poor';

  critique: string;
  betterAlternative: string;
  perDimensionNotes: Record<DimensionKey, string>;
  keyMoments: KeyMoment[];
  /**
   * True when the scorer could not be reached and this report is a
   * placeholder, NOT a real evaluation. Consumers must not present the
   * zeroed dimensions as a genuine score: the scorecard offers a retry,
   * History shows "—" instead of 0, and aggregates skip the record.
   */
  scoreUnavailable?: true;
  /**
   * Per-turn sentiment, populated by the scorer model. One entry per turn
   * in the transcript (aligned by index). Range -1 (hostile) → +1 (warm),
   * 0 = neutral. Both staff and customer turns are scored — drives the
   * sentiment chart in the admin session modal.
   *
   * Optional: older sessions saved before the scorer schema added this
   * field will have it as undefined; consumers should fall back gracefully.
   */
  turnSentiment?: TurnSentiment[];
  /**
   * "What excellent sounds like", per dimension — ONE line the scorer wrote
   * for THIS conversation (the pet's name, the owner's actual concern, the
   * scenario's success criteria and objection coaching), not the generic
   * rubric anchor. The scorecard shows the line for the focus dimension and
   * hides the section when there is none (records scored before
   * 2026-11-17, or the scorer left it blank). Read through
   * `excellentExampleFor` — the stored report is untrusted shape.
   */
  excellentExamples?: Partial<Record<DimensionKey, string>>;
  /**
   * The library papers this feedback was grounded in, one per document. The
   * critique itself names no authors or years (coaching reads as plain ACT);
   * the scorecard lists these under it in a collapsed Sources section, which
   * the `component.score.sources` flag hides. Built by the server from the
   * passages it retrieved, never by the model. Read through `scoreSourcesOf`:
   * the stored report is untrusted shape, and records scored before
   * 2026-12-16 have none.
   */
  sources?: ScoreSource[];
}

/** One library paper behind a score's feedback. */
export interface ScoreSource {
  /** "Davies et al., 2024 — Vet Rec" (the document's citation). */
  citation: string;
  /** The document's title in the library, when it differs from the citation. */
  title?: string;
}

/** Most sources a report keeps (retrieval returns a handful). */
export const SCORE_SOURCES_MAX = 8;
const SOURCE_TEXT_MAX = 240;

function cleanSourceText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return text.length > SOURCE_TEXT_MAX ? `${text.slice(0, SOURCE_TEXT_MAX - 1).trimEnd()}…` : text;
}

/**
 * A page or section suffix ("Davies et al., 2024 — Vet Rec — p. 3") names one
 * passage, not the paper: strip it so two passages from one paper are one
 * source. `pageCitation` / `sectionCitation` in ragShared add exactly these.
 */
function paperCitation(citation: string): string {
  return citation
    .replace(/\s+—\s+pp?\.\s*[\d\s,–-]+$/u, '')
    .replace(/\s+—\s+"[^"]*"$/u, '')
    .trim();
}

/**
 * Sources for a score, from the passages the scorer was given: one entry per
 * paper, in retrieval order, citation first. A passage with neither a
 * citation nor a document title is skipped (nothing honest to show).
 */
export function buildScoreSources(
  retrieved: ReadonlyArray<{ citation?: string | null; docTitle?: string | null; docSlug?: string | null }> | null | undefined,
): ScoreSource[] | undefined {
  if (!retrieved || retrieved.length === 0) return undefined;
  const out: ScoreSource[] = [];
  const seen = new Set<string>();
  for (const chunk of retrieved) {
    const rawCitation = cleanSourceText(chunk.citation);
    const title = cleanSourceText(chunk.docTitle);
    const citation = rawCitation ? paperCitation(rawCitation) : title;
    if (!citation) continue;
    const key = (chunk.docSlug ?? citation).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(title && title !== citation ? { citation, title } : { citation });
    if (out.length >= SCORE_SOURCES_MAX) break;
  }
  return out.length > 0 ? out : undefined;
}

/** The sources a stored report can safely show (empty for older records). */
export function scoreSourcesOf(report: Pick<ScoreReport, 'sources'> | null | undefined): ScoreSource[] {
  const raw = (report as { sources?: unknown } | null | undefined)?.sources;
  if (!Array.isArray(raw)) return [];
  const out: ScoreSource[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const citation = cleanSourceText((item as { citation?: unknown }).citation);
    if (!citation) continue;
    const title = cleanSourceText((item as { title?: unknown }).title);
    out.push(title && title !== citation ? { citation, title } : { citation });
    if (out.length >= SCORE_SOURCES_MAX) break;
  }
  return out;
}

/** Longest example line a scorecard renders (a runaway model answer is cut). */
export const EXCELLENT_EXAMPLE_MAX = 400;

/**
 * The scenario-specific "what excellent sounds like" line for one dimension,
 * or null when the report has none worth showing. Never falls back to the
 * rubric's generic band example: a line about another dog's cost objection is
 * worse than no line.
 */
export function excellentExampleFor(
  report: Pick<ScoreReport, 'excellentExamples'> | null | undefined,
  key: DimensionKey,
): string | null {
  const raw = (report?.excellentExamples as Record<string, unknown> | undefined)?.[key];
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replace(/^["“”]+|["“”]+$/g, '').trim();
  if (!text || text === '—' || text === '-') return null;
  return text.length > EXCELLENT_EXAMPLE_MAX
    ? `${text.slice(0, EXCELLENT_EXAMPLE_MAX - 1).trimEnd()}…`
    : text;
}

/**
 * Keep only the five known dimensions, as cleaned strings. Used by the
 * scorer before it stores a report, so an unknown key or a non-string never
 * reaches `score_report`.
 */
export function sanitizeExcellentExamples(
  value: unknown,
): Partial<Record<DimensionKey, string>> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Partial<Record<DimensionKey, string>> = {};
  for (const key of ['acknowledge', 'clarify', 'transform', 'empathy', 'rapport'] as DimensionKey[]) {
    const line = excellentExampleFor({ excellentExamples: value as Record<DimensionKey, string> }, key);
    if (line) out[key] = line;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface KeyMoment {
  ts: string;
  type: 'win' | 'miss';
  label: string;
  quote: string;
}

export interface TurnSentiment {
  /** 0-based index into the transcript array. */
  idx: number;
  /** 'staff' = role 'user' (trainee), 'customer' = role 'ai' (pet owner). */
  speaker: 'staff' | 'customer';
  /** -1 (hostile) → +1 (warm), 0 = neutral. */
  sentiment: number;
}

/**
 * Coerce any saved/returned score report onto the current ACT-first shape.
 *
 * - New records pass through unchanged.
 * - Pre-Phase-2 records get their five dimensions backfilled from the legacy
 *   sales dimensions + 1–10 ACT subscores, and per-dimension notes mapped
 *   from the closest legacy note so the breakdown still reads sensibly.
 *
 * UI surfaces (Stats, History detail) call this before rendering so a mix of
 * old and new history never produces blank bars or `NaN` widths.
 */
export function normalizeScoreReport(report: ScoreReport): ScoreReport {
  const dims = normalizeDimensions(report);
  const notes = report.perDimensionNotes ?? ({} as Record<DimensionKey, string>);
  const legacyNote = (k: DimensionKey): string => {
    const n = notes as Record<string, string | undefined>;
    switch (k) {
      case 'acknowledge':
        return n.acknowledge ?? n.empathyTone ?? '';
      case 'clarify':
        return n.clarify ?? n.activeListening ?? '';
      case 'transform':
        return n.transform ?? n.objectionHandling ?? '';
      case 'empathy':
        return n.empathy ?? n.empathyTone ?? '';
      case 'rapport':
        return n.rapport ?? n.pacing ?? '';
    }
  };
  // Current (ACT-first) records natively carry all five dimensions; their
  // stored overall/band are authoritative — and may have been computed with
  // admin-tuned scoring weights we can't see here, so we must NOT recompute
  // them with the static defaults. Only LEGACY records (missing the native
  // dimensions) get a recomputed overall/band from the backfilled values, so
  // the ScoreRing + band headline don't contradict the per-dimension bars.
  const isNewShape = (
    ['acknowledge', 'clarify', 'transform', 'empathy', 'rapport'] as DimensionKey[]
  ).every((k) => typeof (report as unknown as Record<string, unknown>)[k] === 'number');
  const overall = isNewShape ? report.overall : weightedOverall(dims);
  return {
    ...report,
    ...dims,
    overall,
    band: isNewShape ? report.band : bandFor(overall),
    perDimensionNotes: {
      acknowledge: legacyNote('acknowledge'),
      clarify: legacyNote('clarify'),
      transform: legacyNote('transform'),
      empathy: legacyNote('empathy'),
      rapport: legacyNote('rapport'),
    },
  };
}

/**
 * Whether a report is a scoring-failure placeholder rather than a real
 * evaluation. Newer records carry the explicit `scoreUnavailable` flag;
 * older failure records are recognised by their canonical fallback critique
 * (both the hook's and the service's variants) paired with a zero overall.
 */
export function isScoreUnavailable(report: ScoreReport | null | undefined): boolean {
  if (!report) return true;
  if (report.scoreUnavailable === true) return true;
  return (
    report.overall === 0 &&
    (report.critique === 'Scoring unavailable.' ||
      report.critique.startsWith('We could not score this session'))
  );
}

export interface SessionRecord {
  id: string;
  scenarioSummary: string;
  pushbackId: string;
  /**
   * The library scenario played (`seed:N` / `admin:<uuid>`, i.e. the
   * scenario's `_overrideId`). Absent for a trainee's own builds and for
   * records saved before 2026-11-11. The Training library's Practised /
   * Not practised filter reads it (`practisedScenarioIds`).
   */
  scenarioId?: string;
  driver: string;
  durationSeconds: number;
  mode: 'text' | 'voice';
  scoreReport: ScoreReport;
  transcript: ChatMessage[];
  createdAt: string;
  /**
   * The scenario's difficulty (1–4) when the session was played — shown
   * beside the score, never folded into it. Absent on records saved before
   * it was stored; read it through `parseDifficulty` (the record lives in
   * user-editable localStorage).
   */
  difficulty?: 1 | 2 | 3 | 4;
  /**
   * The session was interrupted (tab closed, connection dropped, app
   * reloaded) and scored afterwards from its saved checkpoint
   * (`src/features/chat/sessionCheckpoint.ts`). History says so.
   */
  recovered?: boolean;
}
