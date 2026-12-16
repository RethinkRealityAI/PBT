/**
 * Scenario Studio — the pure model.
 *
 * Ported from the old Scenario Builder's tests (scenarioBuilderSteps +
 * scenarioBuilderHelpers) and extended for the Studio shell. They guard the
 * things a layout refactor silently breaks: a saved column dropping out of
 * every step, a destructive-dialog field list that lies, the guards against
 * emptying the app, and "tested" / "unsaved" meaning what they say.
 */
import { describe, expect, it } from 'vitest';
import {
  untranslatedScenarioFields,
  ALL_OBJECTIONS,
  NO_CATEGORY,
  entryCategoryId,
  entryCategoryName,
  FIELD_LABELS,
  GALLERY_FILTERS,
  buildTraineeLibraryDraft,
  entryStatusText,
  firstStepNeeding,
  galleryFacets,
  cardPublishCheck,
  entryTags,
  matchesTagFilter,
  libraryCopiesByTrainee,
  REQUIRED_ADMIN_FIELDS,
  STUDIO_STEPS,
  aiSignature,
  blankToNull,
  buildDuplicateDraft,
  buildStudioContext,
  rebaseLocalDraft,
  buildStudioEntries,
  canPublish,
  difficultyText,
  draftFingerprint,
  draftProblems,
  draftsDiffer,
  emptyAdminDraft,
  entryBase,
  hasOverrideValue,
  localEntryHasChanges,
  matchEnumSuggestion,
  matchesGalleryFilter,
  matchesGalleryQuery,
  missingKnowledgeSlugs,
  newAdminScenarioId,
  nextStep,
  overriddenFieldLabels,
  previousStep,
  readiness,
  relativeTime,
  saveBlockers,
  scenarioSummary,
  sortForGallery,
  stepStatus,
  studioTitle,
  visibleScenarioCount,
  type StudioContext,
  type StudioDraft,
} from '../studioModel';
import { RETIRED_CARD_FIELDS, STUDIO_STEP_KEYS } from '../../../../src/shared/ai/scenarioAgent';
import { PERSONAS, PUSHBACK_IDS } from '../../../../src/shared/scenarios/enums';
import { SERVER_MANAGED_COLUMNS } from '../../data/scenarioManifest';
import type { ScenarioOverrideRow, UserScenario } from '../../data/types';
import { BUILT_IN_CATEGORIES, type ObjectionCategory } from '../../../../src/shared/scenarios/objectionCategories';

/**
 * Every column of the override row, classified. A `Record` over
 * `keyof ScenarioOverrideRow` is exhaustive at compile time: adding a column
 * to the type without deciding whether the Studio edits it fails `tsc`.
 */
const COLUMN_KIND: Record<
  keyof ScenarioOverrideRow,
  'editable' | 'retired' | 'server' | 'id' | 'provenance'
> = {
  scenario_id: 'id',
  // Where an `admin:` copy came from — set once with its first save (Add to
  // library / Duplicate), shown on the trainee's card, never edited in a step.
  copied_from: 'provenance',
  visible: 'editable',
  sort_order: 'editable',
  title_override: 'editable',
  context_override: 'editable',
  opening_line_override: 'editable',
  difficulty_override: 'editable',
  persona_override: 'editable',
  prompt_prefix: 'editable',
  prompt_suffix: 'editable',
  success_criteria: 'editable',
  card_title_override: 'editable',
  // The French version of the trainee-facing text (Publish step).
  card_title_fr: 'editable',
  context_fr: 'editable',
  opening_line_fr: 'editable',
  // Retired — not shown to trainees since 2026-11-07 (the Training library
  // card has no start button, no "More info" panel and no subtitle, and takes
  // each trainee's own ECHO colour). The columns and their stored values stay
  // and the server still validates them, but no Studio step edits them and
  // the assistant can't propose them.
  card_subtitle_override: 'retired',
  info_modal_title: 'retired',
  info_modal_body: 'retired',
  start_button_label: 'retired',
  card_driver_override: 'retired',
  breed: 'editable',
  life_stage: 'editable',
  pushback_id: 'editable',
  pushback_notes: 'editable',
  suggested_driver: 'editable',
  weight_kg: 'editable',
  species: 'editable',
  focus_area: 'editable',
  knowledge_slugs: 'editable',
  deleted_at: 'server',
  archived_at: 'server',
  archived_by: 'server',
  created_by: 'server',
  updated_by: 'server',
  updated_at: 'server',
};

const EDITABLE_COLUMNS = (Object.keys(COLUMN_KIND) as Array<keyof ScenarioOverrideRow>).filter(
  (k) => COLUMN_KIND[k] === 'editable',
);
const RETIRED_COLUMNS = (Object.keys(COLUMN_KIND) as Array<keyof ScenarioOverrideRow>).filter(
  (k) => COLUMN_KIND[k] === 'retired',
);

const ctx = (over: Partial<StudioContext> = {}): StudioContext => ({
  source: 'admin',
  tested: false,
  missingSlugs: [],
  unindexedTitles: [],
  notRoleplayTitles: [],
  wrongSpeciesTitles: [],
  speciesUnsupported: false,
  objection: null,
  ...over,
});

const complete: StudioDraft = {
  scenario_id: 'admin:x',
  breed: 'Labrador Retriever',
  life_stage: 'Adult (3-7)',
  pushback_id: 'cost',
  suggested_driver: 'Analyzer',
};

// ── Steps ────────────────────────────────────────────────────

describe('STUDIO_STEPS', () => {
  it('covers every editable column exactly once', () => {
    const all = STUDIO_STEPS.flatMap((s) => s.fields);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...EDITABLE_COLUMNS].sort());
  });

  it('edits none of the retired card columns, and the shared list names exactly them', () => {
    const all = STUDIO_STEPS.flatMap((s) => s.fields) as string[];
    for (const col of RETIRED_COLUMNS) expect(all).not.toContain(col);
    expect([...RETIRED_CARD_FIELDS].sort()).toEqual([...RETIRED_COLUMNS].sort());
  });

  it('never blocks a save on a retired card column it no longer edits', () => {
    expect(
      draftProblems({
        ...complete,
        start_button_label: 'x'.repeat(500),
        info_modal_body: 'x'.repeat(9000),
        card_subtitle_override: 'x'.repeat(900),
      }),
    ).toEqual([]);
  });

  it('agrees with the server about which columns are the server’s', () => {
    const server = (Object.keys(COLUMN_KIND) as string[]).filter(
      (k) => COLUMN_KIND[k as keyof ScenarioOverrideRow] === 'server',
    );
    // (`created_at` is server-managed too; the row type just doesn't carry it.)
    for (const col of server) expect(SERVER_MANAGED_COLUMNS as readonly string[]).toContain(col);
  });

  it('has seven uniquely-keyed steps in the shared order', () => {
    expect(STUDIO_STEPS.map((s) => s.key)).toEqual([...STUDIO_STEP_KEYS]);
    for (const s of STUDIO_STEPS) {
      expect(s.label.trim()).not.toBe('');
      expect(s.title.trim()).not.toBe('');
      expect(s.hint.trim()).not.toBe('');
    }
  });

  it('keeps every required field on a step before Test drive', () => {
    const early = STUDIO_STEPS.slice(0, 3).flatMap((s) => s.fields);
    for (const req of REQUIRED_ADMIN_FIELDS) expect(early).toContain(req.key);
  });

  it('gives every editable column a human label', () => {
    for (const col of EDITABLE_COLUMNS) expect(FIELD_LABELS[col]).toBeTruthy();
  });

  it('walks forwards and backwards without falling off the ends', () => {
    expect(previousStep('pet')).toBeNull();
    expect(nextStep('pet')).toBe('pushback');
    expect(nextStep('test')).toBe('publish');
    expect(nextStep('publish')).toBeNull();
    expect(previousStep('publish')).toBe('test');
  });
});

describe('hasOverrideValue', () => {
  it('treats empty-ish values as "no override"', () => {
    expect(hasOverrideValue(null)).toBe(false);
    expect(hasOverrideValue(undefined)).toBe(false);
    expect(hasOverrideValue('')).toBe(false);
    expect(hasOverrideValue('   ')).toBe(false);
    expect(hasOverrideValue([])).toBe(false);
    expect(hasOverrideValue(false)).toBe(false);
    expect(hasOverrideValue(Number.NaN)).toBe(false);
  });

  it('counts real values, including 0 (a legitimate sort order)', () => {
    expect(hasOverrideValue(0)).toBe(true);
    expect(hasOverrideValue('Lab')).toBe(true);
    expect(hasOverrideValue(['bcs-chart'])).toBe(true);
    expect(hasOverrideValue(true)).toBe(true);
  });
});

describe('stepStatus', () => {
  it('asks for breed and life stage on the pet step', () => {
    expect(stepStatus('pet', {}, ctx())).toEqual({
      status: 'todo',
      detail: 'Still needs breed and life stage',
    });
    expect(stepStatus('pet', complete, ctx()).status).toBe('done');
  });

  it('needs the owner’s words for a custom pushback', () => {
    expect(stepStatus('pushback', {}, ctx()).status).toBe('todo');
    expect(stepStatus('pushback', { pushback_id: 'custom' }, ctx()).status).toBe('attention');
    expect(
      stepStatus('pushback', { pushback_id: 'custom', pushback_notes: 'Too many kibbles' }, ctx()).status,
    ).toBe('done');
  });

  it('counts the recommended knowledge as an answer (done), and own knowledge too', () => {
    expect(stepStatus('knowledge', {}, ctx())).toEqual({ status: 'done', detail: 'Using the whole knowledge library' });
    expect(stepStatus('knowledge', { focus_area: 'weight' }, ctx())).toEqual({ status: 'done' });
    expect(stepStatus('knowledge', { knowledge_slugs: ['a'] }, ctx())).toEqual({ status: 'done' });
  });

  it('marks the optional brief optional until it is used', () => {
    expect(stepStatus('brief', {}, ctx()).status).toBe('optional');
    expect(stepStatus('brief', { prompt_suffix: 'Never agree first.' }, ctx()).status).toBe('done');
  });

  it('flags attached documents the AI can’t use', () => {
    const status = stepStatus('knowledge', { knowledge_slugs: ['a'] }, ctx({ missingSlugs: ['a'] }));
    expect(status.status).toBe('attention');
  });

  it('reports the test drive and publishing', () => {
    expect(stepStatus('test', {}, ctx()).status).toBe('todo');
    expect(stepStatus('test', {}, ctx({ tested: true })).status).toBe('done');
    expect(stepStatus('publish', { visible: false }, ctx()).status).toBe('todo');
    expect(stepStatus('publish', { visible: true }, ctx()).status).toBe('done');
  });
});

describe('readiness', () => {
  it('blocks publishing until the four core answers are in', () => {
    const items = readiness({ breed: 'Lab' }, ctx());
    const core = items.find((i) => i.key === 'core')!;
    expect(core.ok).toBe(false);
    expect(core.step).toBe('pet');
    expect(canPublish(items)).toBe(false);
  });

  it('recommends (never requires) saying what a great answer includes', () => {
    const without = readiness({ ...complete, success_criteria: null }, ctx({ tested: true }));
    const row = without.find((i) => i.key === 'success-criteria')!;
    expect(row.ok).toBe(false);
    expect(row.level).toBe('recommended');
    expect(row.step).toBe('brief');
    expect(canPublish(without)).toBe(true);
    const withIt = readiness({ ...complete, success_criteria: 'Books a recheck.' }, ctx());
    expect(withIt.find((i) => i.key === 'success-criteria')!.ok).toBe(true);
  });

  it('recommends (never requires) a French version of the text trainees read', () => {
    // Nothing written in English: nothing to translate, no row.
    const bare = { ...complete, card_title_override: null, context_override: null, opening_line_override: null };
    expect(readiness(bare, ctx()).find((i) => i.key === 'french')).toBeUndefined();
    const english = { ...bare, card_title_override: 'Hairballs', opening_line_override: 'All cats get them.' };
    const row = readiness(english, ctx()).find((i) => i.key === 'french')!;
    expect(row.ok).toBe(false);
    expect(row.level).toBe('recommended');
    expect(row.step).toBe('publish');
    expect(row.detail).toContain('Card title, Opening line');
    expect(untranslatedScenarioFields({ ...english, card_title_fr: 'Les boules de poils' })).toEqual(['Opening line']);
    const done = readiness({ ...english, card_title_fr: 'Les boules de poils', opening_line_fr: 'Ils en ont tous.' }, ctx());
    expect(done.find((i) => i.key === 'french')!.ok).toBe(true);
    expect(canPublish(readiness(english, ctx()))).toBe(canPublish(done));
  });

  it('lets an untested scenario publish — testing is recommended, not required', () => {
    const items = readiness(complete, ctx({ tested: false }));
    expect(items.find((i) => i.key === 'tested')!.ok).toBe(false);
    expect(canPublish(items)).toBe(true);
  });

  it('blocks publishing over a field limit and a custom pushback with no words', () => {
    expect(canPublish(readiness({ ...complete, breed: 'x'.repeat(81) }, ctx()))).toBe(false);
    expect(canPublish(readiness({ ...complete, pushback_id: 'custom' }, ctx()))).toBe(false);
  });

  it('lists the custom-objection row only when "Something else" is chosen', () => {
    expect(readiness(complete, ctx()).some((i) => i.key === 'custom-pushback')).toBe(false);
    const custom = readiness(
      { ...complete, pushback_id: 'custom', pushback_notes: 'Thinks kibble is ultra-processed' },
      ctx(),
    );
    expect(custom.find((i) => i.key === 'custom-pushback')!.ok).toBe(true);
  });

  it('only warns about knowledge the AI can’t read', () => {
    const items = readiness(complete, ctx({ unindexedTitles: ['Study A'] }));
    const k = items.find((i) => i.key === 'knowledge')!;
    expect(k.ok).toBe(false);
    expect(k.level).toBe('recommended');
    expect(canPublish(items)).toBe(true);
  });
});

// ── Draft rules (ported) ─────────────────────────────────────

describe('overriddenFieldLabels', () => {
  it('names the overridden fields in human terms, in step order', () => {
    const labels = overriddenFieldLabels({
      breed: 'Beagle',
      opening_line_override: 'Look, he is fine.',
      card_title_override: 'Weight talk',
    });
    expect(labels).toEqual(['Breed', 'Opening line', 'Card title']);
  });

  it('ignores fields that carry no override (null / empty / empty array)', () => {
    expect(
      overriddenFieldLabels({
        breed: null,
        pushback_notes: '   ',
        knowledge_slugs: [],
        context_override: undefined,
      } as StudioDraft),
    ).toEqual([]);
  });

  it('only counts `visible` when it differs from how the scenario ships', () => {
    expect(overriddenFieldLabels({ visible: true }, { baseVisible: true })).toEqual([]);
    expect(overriddenFieldLabels({ visible: false }, { baseVisible: true })).toEqual([
      'Visible in app (currently hidden)',
    ]);
  });
});

describe('draftProblems', () => {
  it('says nothing about a draft within every limit', () => {
    expect(draftProblems(complete)).toEqual([]);
  });

  it('names each broken limit in words, with the number', () => {
    const problems = draftProblems({
      breed: 'x'.repeat(81),
      difficulty_override: 7,
      weight_kg: 0,
      knowledge_slugs: Array.from({ length: 41 }, (_, i) => `s${i}`),
    });
    expect(problems).toHaveLength(4);
    expect(problems[0]).toMatch(/^Breed is 81 characters — the limit is 80\./);
    expect(problems.join(' ')).not.toMatch(/_/); // never a column name
  });
});

describe('missingKnowledgeSlugs', () => {
  it('finds attachments with no live document behind them', () => {
    expect(missingKnowledgeSlugs(['study:a', 'study:gone'], ['study:a', 'study:b'])).toEqual([
      'study:gone',
    ]);
  });

  it('is empty for no attachments at all', () => {
    expect(missingKnowledgeSlugs(null, ['study:a'])).toEqual([]);
    expect(missingKnowledgeSlugs([], ['study:a'])).toEqual([]);
  });

  it('reports every slug when the library is empty', () => {
    expect(missingKnowledgeSlugs(['a', 'b'], [])).toEqual(['a', 'b']);
  });
});

describe('buildDuplicateDraft', () => {
  const source: StudioDraft = {
    scenario_id: 'seed:0',
    visible: true,
    sort_order: 3,
    breed: 'Lab',
    card_title_override: 'Weight denial',
    knowledge_slugs: ['study:a'],
  };

  it('copies the scenario body under a new admin id', () => {
    const copy = buildDuplicateDraft(source, 'admin:new-id');
    expect(copy.scenario_id).toBe('admin:new-id');
    expect(copy.breed).toBe('Lab');
    expect(copy.knowledge_slugs).toEqual(['study:a']);
  });

  it('starts hidden and unsorted — publishing is a separate decision', () => {
    const copy = buildDuplicateDraft(source, 'admin:new-id');
    expect(copy.visible).toBe(false);
    expect(copy.sort_order).toBeNull();
  });

  it('marks the title as a copy, falling back to the base scenario title', () => {
    expect(buildDuplicateDraft(source, 'admin:x').card_title_override).toBe('(copy) Weight denial');
    expect(
      buildDuplicateDraft({ ...source, card_title_override: null }, 'admin:x', 'Cost pushback')
        .card_title_override,
    ).toBe('(copy) Cost pushback');
  });

  it('keeps the card title inside the column limit', () => {
    const copy = buildDuplicateDraft({ ...source, card_title_override: 'x'.repeat(200) }, 'admin:x');
    expect((copy.card_title_override ?? '').length).toBeLessThanOrEqual(120);
  });
});

describe('visibleScenarioCount', () => {
  const entries = [
    { id: 'seed:0', source: 'library' as const, override: null },
    { id: 'seed:1', source: 'library' as const, override: { visible: false } },
    { id: 'admin:1', source: 'admin' as const, override: { visible: true } },
    { id: 'user:1', source: 'user' as const, override: { visible: true } },
  ];

  it('counts a library scenario with no override as live — that is how it ships', () => {
    expect(visibleScenarioCount([entries[0]])).toBe(1);
  });

  it('excludes hidden rows and user-built scenarios', () => {
    expect(visibleScenarioCount(entries)).toBe(2);
  });

  it('can exclude the scenario being edited, which is the guard the editor needs', () => {
    expect(visibleScenarioCount(entries, 'admin:1')).toBe(1);
    expect(visibleScenarioCount([entries[1], entries[2], entries[3]], 'admin:1')).toBe(0);
  });
});

describe('matchEnumSuggestion', () => {
  it('accepts an exact value', () => {
    expect(matchEnumSuggestion('brand-switch', PUSHBACK_IDS)).toBe('brand-switch');
  });

  it('accepts a case-only difference', () => {
    expect(matchEnumSuggestion('  Skeptical  ', PERSONAS)).toBe('Skeptical');
  });

  it('extracts the one option a prose suggestion names', () => {
    expect(matchEnumSuggestion('Anxious — worried about getting it wrong', PERSONAS)).toBe('Anxious');
  });

  it('refuses free text rather than writing an invalid enum', () => {
    expect(matchEnumSuggestion('Owner is worried about grain content', PUSHBACK_IDS)).toBeNull();
    expect(matchEnumSuggestion('', PERSONAS)).toBeNull();
  });

  it('matches whole words only, so "the customer said…" is not the `custom` pushback', () => {
    expect(matchEnumSuggestion('The customer said no', PUSHBACK_IDS)).toBeNull();
    expect(matchEnumSuggestion('Use the custom pushback here', PUSHBACK_IDS)).toBe('custom');
  });

  it('refuses an ambiguous suggestion that names two options', () => {
    expect(matchEnumSuggestion('Busy or Devoted, hard to say', PERSONAS)).toBeNull();
  });
});

describe('emptyAdminDraft + blankToNull', () => {
  it('starts hidden, at difficulty 2, with the chosen species', () => {
    const d = emptyAdminDraft('admin:new', 'cat');
    expect(d).toMatchObject({ scenario_id: 'admin:new', visible: false, difficulty_override: 2, species: 'cat' });
    expect(emptyAdminDraft('admin:new').species).toBeNull();
  });

  it('turns blank strings into null and leaves real values alone', () => {
    expect(blankToNull({ breed: '  ', pushback_notes: 'x', sort_order: 0, visible: false })).toEqual({
      breed: null,
      pushback_notes: 'x',
      sort_order: 0,
      visible: false,
    });
  });
});

// ── Change tracking + "tested" ───────────────────────────────

describe('draftFingerprint / draftsDiffer', () => {
  it('ignores key order and treats blank as absent', () => {
    expect(draftFingerprint({ breed: 'Lab', life_stage: 'Adult (3-7)' })).toBe(
      draftFingerprint({ life_stage: 'Adult (3-7)', breed: 'Lab', context_override: '' }),
    );
    expect(draftsDiffer({ knowledge_slugs: [] }, { knowledge_slugs: null })).toBe(false);
    expect(draftsDiffer({ species: null }, {})).toBe(false);
  });

  it('keeps false and 0 as real values', () => {
    expect(draftsDiffer({ visible: false }, {})).toBe(true);
    expect(draftsDiffer({ sort_order: 0 }, { sort_order: null })).toBe(true);
    expect(draftsDiffer({ breed: 'Lab' }, { breed: 'Beagle' })).toBe(true);
  });

  it('reads a local entry’s baseline back to decide "unsaved"', () => {
    expect(localEntryHasChanges({ draft: { breed: 'Lab' }, baseline: JSON.stringify({ breed: 'Lab', notes: null }) })).toBe(false);
    expect(localEntryHasChanges({ draft: { breed: 'Lab' }, baseline: '{}' })).toBe(true);
    expect(localEntryHasChanges({ draft: { breed: 'Lab' }, baseline: 'not json' })).toBe(true);
  });
});

describe('aiSignature', () => {
  it('does not change when only the card (or its visibility) changes', () => {
    const tested = aiSignature(complete);
    expect(
      aiSignature({
        ...complete,
        card_title_override: 'New title',
        card_subtitle_override: 'Sub',
        start_button_label: 'Go',
        card_driver_override: 'Energizer',
        info_modal_title: 'Info',
        info_modal_body: 'Body',
        sort_order: 4,
        visible: true,
      }),
    ).toBe(tested);
  });

  it('changes with anything the AI customer reads', () => {
    const base = aiSignature(complete);
    expect(aiSignature({ ...complete, breed: 'Beagle' })).not.toBe(base);
    expect(aiSignature({ ...complete, prompt_prefix: 'Be curt.' })).not.toBe(base);
    expect(aiSignature({ ...complete, knowledge_slugs: ['study:a'] })).not.toBe(base);
    expect(aiSignature({ ...complete, species: 'cat' })).not.toBe(base);
  });

  it('ignores the id, server columns, blank fields and key order', () => {
    expect(
      aiSignature({ ...complete, scenario_id: 'admin:other', updated_at: '2026-01-01', context_override: ' ' }),
    ).toBe(aiSignature(complete));
  });
});

describe('buildStudioContext', () => {
  const docs = [
    { slug: 'a', title: 'Study A', chunk_count: 4, metadata: { tags: { tools: ['roleplay', 'scoring'] } } },
    { slug: 'b', title: 'Study B', chunk_count: 0, metadata: null },
    { slug: 'c', title: 'Fecal chart', chunk_count: 3, metadata: { tags: { tools: ['fecal-scan'] } } },
  ];

  it('reports nothing while the library is unknown', () => {
    const c = buildStudioContext({ draft: { knowledge_slugs: ['gone'] }, source: 'admin', tested: true, docs: null });
    expect(c).toEqual(ctx({ tested: true }));
  });

  it('finds missing, unindexed and roleplay-unreadable attachments', () => {
    const c = buildStudioContext({
      draft: { knowledge_slugs: ['a', 'b', 'c', 'gone'] },
      source: 'library',
      tested: false,
      docs,
    });
    expect(c.source).toBe('library');
    expect(c.missingSlugs).toEqual(['gone']);
    expect(c.unindexedTitles).toEqual(['Study B']);
    expect(c.notRoleplayTitles).toEqual(['Fecal chart']);
  });
});

describe('saveBlockers', () => {
  it('asks a Studio scenario for its four answers before it can be stored', () => {
    const [first] = saveBlockers({ breed: 'Lab', suggested_driver: 'Analyzer' }, 'admin');
    expect(first.message).toBe(
      'To be saved, this scenario still needs its life stage and pushback. Your work is kept in this browser meanwhile.',
    );
    expect(first.step).toBe('pet');
    expect(saveBlockers({ ...complete, suggested_driver: null }, 'admin')[0].step).toBe('customer');
  });

  it('does not require them of a built-in or trainee scenario', () => {
    expect(saveBlockers({}, 'library')).toEqual([]);
    expect(saveBlockers({}, 'user')).toEqual([]);
  });

  it('points each limit problem at the step that fixes it', () => {
    const steps = saveBlockers(
      {
        ...complete,
        card_title_override: 'x'.repeat(121),
        prompt_prefix: 'x'.repeat(1501),
        weight_kg: 999,
      },
      'admin',
    ).map((b) => b.step);
    expect(steps).toEqual(['publish', 'brief', 'pet']);
  });
});

// ── Gallery ──────────────────────────────────────────────────

function row(over: Partial<ScenarioOverrideRow>): ScenarioOverrideRow {
  return {
    ...(emptyAdminDraft('admin:x') as ScenarioOverrideRow),
    deleted_at: null,
    created_by: null,
    updated_by: null,
    updated_at: '2026-09-20T10:00:00Z',
    ...over,
  };
}

function trainee(over: Partial<UserScenario> = {}): UserScenario {
  return {
    id: 'u1',
    creator_id: 'c1',
    title: 'My tricky client',
    breed: 'Beagle',
    life_stage: 'Senior (7+)',
    difficulty: 3,
    pushback_id: 'cost',
    pushback_notes: null,
    weight_kg: null,
    persona: 'Busy',
    suggested_driver: 'Energizer',
    context: null,
    opening_line: null,
    scenario_summary: null,
    is_public: false,
    plays: 2,
    avg_score: null,
    created_at: '2026-09-01T10:00:00Z',
    ...over,
  };
}

describe('buildStudioEntries', () => {
  it('lists the shipped library as live, untouched built-ins', () => {
    const entries = buildStudioEntries([], []);
    expect(entries.map((e) => e.id)).toEqual(['seed:0', 'seed:1', 'seed:2']);
    expect(entries[0]).toMatchObject({
      source: 'library',
      title: 'Weight / obesity denial',
      status: 'live',
      editedAt: null,
    });
    expect(entries[0].draft.breed).toBe('Lab');
  });

  it('overlays an override row and reads its visibility', () => {
    const [first] = buildStudioEntries(
      [row({ scenario_id: 'seed:0', visible: false, card_title_override: 'Big Lab talk' })],
      [],
    );
    expect(first.title).toBe('Big Lab talk');
    expect(first.status).toBe('hidden');
    expect(first.editedAt).toBe(Date.parse('2026-09-20T10:00:00Z'));
  });

  it('adds Studio scenarios as drafts until published, and trainee ones last', () => {
    const entries = buildStudioEntries(
      [
        row({ scenario_id: 'admin:a', breed: 'Poodle', pushback_id: 'rx-diet' }),
        row({ scenario_id: 'admin:b', visible: true, card_title_override: 'Live one' }),
      ],
      [trainee()],
    );
    const a = entries.find((e) => e.id === 'admin:a')!;
    expect(a).toMatchObject({ source: 'admin', status: 'draft', title: 'Skepticism on Rx diet' });
    expect(entries.find((e) => e.id === 'admin:b')!.status).toBe('live');
    const u = entries.find((e) => e.id === 'user:u1')!;
    expect(u).toMatchObject({ source: 'user', status: 'trainee', title: 'My tricky client' });
    expect(u.draft.breed).toBe('Beagle');
  });

  it('gives a library entry its built-in base, and nothing else one', () => {
    const entries = buildStudioEntries([row({ scenario_id: 'admin:a' })], [trainee()]);
    expect(entryBase(entries[0])).toMatchObject({ breed: 'Lab', pushback_id: 'weight-denial' });
    expect(entryBase(entries.find((e) => e.id === 'admin:a')!)).toBeNull();
    expect(entryBase(entries.find((e) => e.id === 'user:u1')!)).toBeNull();
  });

  it('filters and searches the way the chips and search box read', () => {
    const entries = buildStudioEntries(
      [row({ scenario_id: 'admin:a', breed: 'Persian', species: 'cat' })],
      [trainee()],
    );
    const count = (f: (typeof GALLERY_FILTERS)[number]['key']) =>
      entries.filter((e) => matchesGalleryFilter(e, f)).length;
    expect(count('all')).toBe(5);
    expect(count('live')).toBe(3);
    expect(count('drafts')).toBe(1);
    expect(count('builtin')).toBe(3);
    expect(count('trainee')).toBe(1);
    expect(entries.filter((e) => matchesGalleryQuery(e, 'persian')).map((e) => e.id)).toEqual(['admin:a']);
    expect(entries.filter((e) => matchesGalleryQuery(e, 'CAT')).map((e) => e.id)).toEqual(['admin:a']);
    expect(entries.filter((e) => matchesGalleryQuery(e, 'built by a trainee')).map((e) => e.id)).toEqual([
      'user:u1',
    ]);
  });

  it('sorts recent work first, untouched built-ins next, trainee scenarios last', () => {
    const entries = buildStudioEntries(
      [
        row({ scenario_id: 'admin:old', updated_at: '2026-01-01T00:00:00Z' }),
        row({ scenario_id: 'admin:new', updated_at: '2026-09-24T00:00:00Z' }),
      ],
      [trainee({ created_at: '2026-09-25T00:00:00Z' })],
    );
    expect(sortForGallery(entries).map((e) => e.id)).toEqual([
      'admin:new',
      'admin:old',
      'seed:0',
      'seed:1',
      'seed:2',
      'user:u1',
    ]);
  });
});

describe('titles, summaries, times', () => {
  it('names a scenario by card title, then its given name, then its pushback', () => {
    expect(studioTitle({ card_title_override: ' Card ', pushback_id: 'cost' }, 'Given')).toBe('Card');
    expect(studioTitle({ pushback_id: 'cost' }, 'Given')).toBe('Given');
    expect(studioTitle({ pushback_id: 'cost' })).toBe('Cost / price pushback');
    expect(studioTitle({})).toBe('Untitled scenario');
  });

  it('summarises the pet and driver, species-aware', () => {
    expect(scenarioSummary({ breed: 'Persian', life_stage: 'Puppy (<1)', species: 'cat', suggested_driver: 'Harmonizer' })).toBe(
      'Persian · Kitten (<1) · Harmonizer',
    );
    expect(scenarioSummary({})).toBe('Not filled in yet');
  });

  it('describes difficulty levels', () => {
    expect(difficultyText(3)).toBe('Level 3 · Hostile');
    expect(difficultyText(null)).toBeNull();
    expect(difficultyText(9)).toBeNull();
  });

  it('says how long ago in words', () => {
    const now = Date.parse('2026-09-25T12:00:00Z');
    const ago = (ms: number) => relativeTime(now - ms, now);
    expect(ago(10_000)).toBe('just now');
    expect(ago(60_000)).toBe('a minute ago');
    expect(ago(5 * 60_000)).toBe('5 minutes ago');
    expect(ago(3 * 3_600_000)).toBe('3 hours ago');
    expect(ago(26 * 3_600_000)).toBe('yesterday');
    expect(ago(3 * 86_400_000)).toBe('3 days ago');
    expect(ago(15 * 86_400_000)).toBe('2 weeks ago');
    expect(ago(90 * 86_400_000)).toBe('3 months ago');
    expect(relativeTime(now + 60_000, now)).toBe('just now');
  });

  it('mints admin ids', () => {
    const id = newAdminScenarioId();
    expect(id).toMatch(/^admin:[0-9a-f-]{36}$/);
    expect(newAdminScenarioId()).not.toBe(id);
  });
});

describe('rebaseLocalDraft — resuming never reverts someone else’s work', () => {
  const started = { scenario_id: 'admin:s', breed: 'Lab', context_override: 'Old story', visible: true };

  it('re-applies only the admin’s own edits over the current server version', () => {
    const local = { draft: { ...started, breed: 'Golden Retriever' }, baseline: JSON.stringify(started) };
    // Meanwhile another admin rewrote the backstory AND unpublished it.
    const server = { ...started, context_override: 'New story', visible: false };
    const r = rebaseLocalDraft(local, server);
    expect(r.draft).toMatchObject({ breed: 'Golden Retriever', context_override: 'New story', visible: false });
    expect(r.edited).toEqual(['breed']);
    expect(r.serverMoved).toBe(true);
  });

  it('never carries publish state or server-owned columns across', () => {
    const local = {
      draft: { ...started, visible: false, updated_at: 'x', created_by: 'y' },
      baseline: JSON.stringify(started),
    };
    const r = rebaseLocalDraft(local, started);
    expect(r.edited).toEqual([]);
    expect(r.draft.visible).toBe(true);
    expect(r.serverMoved).toBe(false);
  });

  it('a never-saved draft (empty baseline) comes back whole', () => {
    const draft = { scenario_id: 'admin:n', breed: 'Persian', species: 'cat' as const, visible: false };
    const r = rebaseLocalDraft({ draft, baseline: '{}' }, draft);
    expect(r.draft).toMatchObject(draft);
    expect(r.serverMoved).toBe(false);
  });
});

describe('species checks', () => {
  const catDoc = { slug: 'cat-doc', title: 'Cat handout', chunk_count: 3, metadata: { tags: { tools: ['roleplay'], species: ['cat'] } } };
  const dogDoc = { slug: 'dog-doc', title: 'Dog study', chunk_count: 3, metadata: { tags: { tools: ['roleplay'], species: ['dog'] } } };

  it('flags attached documents filed for another species', () => {
    const c = buildStudioContext({
      draft: { species: 'cat', life_stage: 'Adult (3-7)', knowledge_slugs: ['cat-doc', 'dog-doc'] },
      source: 'admin',
      tested: true,
      docs: [catDoc, dogDoc],
    });
    expect(c.wrongSpeciesTitles).toEqual(['Dog study']);
    expect(readiness({ ...complete, species: 'cat' }, c).find((i) => i.key === 'knowledge')!.ok).toBe(false);
  });

  it('blocks publishing a cat scenario while species can’t be stored — never a dog one', () => {
    const blocked = readiness({ ...complete, species: 'cat' }, ctx({ speciesUnsupported: true }));
    expect(blocked.find((i) => i.key === 'species-storage')!.ok).toBe(false);
    expect(canPublish(blocked)).toBe(false);
    expect(canPublish(readiness({ ...complete, species: 'dog' }, ctx({ speciesUnsupported: true })))).toBe(true);
  });
});

// ── Objections, Add to library, the library's filters ────────

const PRO = {
  id: 'team:probiotics-not-needed',
  title: 'Probiotics: not needed',
  example: '“Why would he need them?”',
  titleFr: null,
  exampleFr: null,
  species: ['dog', 'cat'] as Array<'dog' | 'cat'>,
  categoryId: 'category:probiotics',
  coaching: {},
  coachingFr: {},
  visible: true,
  sortOrder: null,
  updatedAt: null,
};
const BORED = {
  ...PRO,
  id: 'team:cat-bored',
  title: 'Cat gets bored',
  species: ['cat'] as Array<'dog' | 'cat'>,
  categoryId: 'everyday-nutrition',
};
const CATEGORIES: ObjectionCategory[] = [
  ...BUILT_IN_CATEGORIES,
  {
    id: 'category:probiotics',
    name: 'Probiotics',
    nameFr: null,
    description: '',
    focusArea: 'gi',
    knowledgeSlugs: ['study:a'],
    sortOrder: 40,
    builtIn: false,
    updatedAt: null,
  },
];

describe('team objections in the checklist', () => {
  const withObjections = (draft: StudioDraft, deleted: Array<{ id: string; title: string }> = []) =>
    buildStudioContext({
      draft,
      source: 'admin',
      tested: true,
      docs: null,
      objections: { team: [PRO, BORED, { ...PRO, id: 'team:old', title: 'Old', visible: false }], deleted, loaded: true },
    });

  it('a healthy team objection is an answer, and fits the animal', () => {
    const draft = { ...complete, pushback_id: PRO.id, species: 'cat' as const };
    const items = readiness(draft, withObjections(draft));
    expect(items.find((i) => i.key === 'core')!.ok).toBe(true);
    expect(items.find((i) => i.key === 'objection-species')).toMatchObject({ ok: true, level: 'recommended' });
    expect(items.find((i) => i.key === 'objection')).toBeUndefined();
    expect(canPublish(items)).toBe(true);
  });

  it('blocks a scenario whose objection was deleted — said once, in words', () => {
    const draft = { ...complete, pushback_id: 'team:gone' };
    const c = withObjections(draft, [{ id: 'team:gone', title: 'Gone for good' }]);
    const items = readiness(draft, c);
    expect(items.find((i) => i.key === 'core')!.ok).toBe(true);
    const item = items.find((i) => i.key === 'objection')!;
    expect(item).toMatchObject({ ok: false, level: 'required', step: 'pushback' });
    expect(item.detail).toMatch(/“Gone for good” was deleted/);
    expect(canPublish(items)).toBe(false);
    expect(stepStatus('pushback', draft, c)).toEqual({ status: 'attention', detail: 'Its objection was deleted' });
    // …and a save is refused before the server would.
    const [blocker] = saveBlockers(draft, 'admin', c.objection);
    expect(blocker).toMatchObject({ step: 'pushback' });
    expect(blocker.message).toMatch(/was deleted/);
  });

  it('warns (without blocking) when the objection is for the other animal', () => {
    const draft = { ...complete, pushback_id: BORED.id, species: 'dog' as const };
    const items = readiness(draft, withObjections(draft));
    const item = items.find((i) => i.key === 'objection-species')!;
    expect(item).toMatchObject({ ok: false, level: 'recommended', label: 'The objection is meant for dogs' });
    expect(item.detail).toMatch(/set up for cats only/);
    expect(canPublish(items)).toBe(true);
  });

  it('a retired objection still plays — it is mentioned, not blocking', () => {
    const draft = { ...complete, pushback_id: 'team:old' };
    const items = readiness(draft, withObjections(draft));
    expect(items.find((i) => i.key === 'objection-retired')).toMatchObject({ ok: false, level: 'recommended' });
    expect(canPublish(items)).toBe(true);
  });

  it('says nothing about a team objection while the list is unknown', () => {
    const draft = { ...complete, pushback_id: 'team:whatever' };
    const c = buildStudioContext({ draft, source: 'admin', tested: true, docs: null });
    expect(c.objection).toMatchObject({ state: 'unchecked' });
    const keys = readiness(draft, c).map((i) => i.key);
    expect(keys.filter((k) => k.startsWith('objection'))).toEqual([]);
    expect(saveBlockers(draft, 'admin', c.objection)).toEqual([]);
  });

  it('names an untitled scenario by its team objection', () => {
    expect(studioTitle({ pushback_id: PRO.id }, null, [PRO])).toBe('Probiotics: not needed');
    expect(studioTitle({ pushback_id: PRO.id })).toBe('Probiotics not needed');
  });
});

describe('Add to library', () => {
  const traineeEntry = (over: Partial<UserScenario> = {}) =>
    buildStudioEntries([], [trainee({ species: 'cat', breed: 'Persian', ...over })]).find((e) => e.source === 'user')!;

  it('copies the trainee’s scenario under their own title, hidden, remembering where it came from', () => {
    const copy = buildTraineeLibraryDraft(traineeEntry(), 'admin:new');
    expect(copy).toMatchObject({
      scenario_id: 'admin:new',
      card_title_override: 'My tricky client',
      species: 'cat',
      breed: 'Persian',
      life_stage: 'Senior (7+)',
      pushback_id: 'cost',
      suggested_driver: 'Energizer',
      persona_override: 'Busy',
      difficulty_override: 3,
      visible: false,
      sort_order: null,
      copied_from: 'user:u1',
    });
    expect(copy.card_title_override).not.toMatch(/copy/i);
  });

  it('reads a trainee row with no species as a dog', () => {
    expect(buildTraineeLibraryDraft(traineeEntry({ species: null }), 'admin:x').species).toBe('dog');
    expect(buildTraineeLibraryDraft(traineeEntry({ species: undefined }), 'admin:x').species).toBe('dog');
  });

  it('opens on the first step that still needs an answer (older rows have no ECHO driver)', () => {
    const noDriver = buildTraineeLibraryDraft(traineeEntry({ suggested_driver: null }), 'admin:x');
    expect(firstStepNeeding(noDriver)).toBe('customer');
    expect(firstStepNeeding(buildTraineeLibraryDraft(traineeEntry(), 'admin:x'))).toBe('pet');
    expect(firstStepNeeding({ ...noDriver, breed: null })).toBe('pet');
  });

  it('a duplicate remembers its source too', () => {
    expect(buildDuplicateDraft({ scenario_id: 'seed:0', breed: 'Lab' }, 'admin:n').copied_from).toBe('seed:0');
    expect(buildDuplicateDraft({ scenario_id: 'admin:abc' }, 'admin:n').copied_from).toBe('admin:abc');
    expect(buildDuplicateDraft({}, 'admin:n').copied_from).toBeNull();
  });

  it('finds the library copies of each trainee scenario, newest first', () => {
    const entries = buildStudioEntries(
      [
        row({ scenario_id: 'admin:old', copied_from: 'user:u1', updated_at: '2026-01-01T00:00:00Z' }),
        row({ scenario_id: 'admin:new', copied_from: 'user:u1', visible: true, updated_at: '2026-09-01T00:00:00Z' }),
        row({ scenario_id: 'admin:dup', copied_from: 'seed:0' }),
      ],
      [trainee(), trainee({ id: 'u2', title: 'Another' })],
    );
    const copies = libraryCopiesByTrainee(entries);
    expect(copies.get('user:u1')!.map((e) => e.id)).toEqual(['admin:new', 'admin:old']);
    expect(copies.has('user:u2')).toBe(false);
    expect(copies.has('seed:0')).toBe(false);

    const u1 = entries.find((e) => e.id === 'user:u1')!;
    expect(entryStatusText(u1, copies.get('user:u1'))).toEqual({ tone: 'success', text: 'In the library — live' });
    expect(entryStatusText(u1, [entries.find((e) => e.id === 'admin:old')!])).toEqual({
      tone: 'info',
      text: 'In the library — hidden draft',
    });
    expect(entryStatusText(u1)).toEqual({ tone: 'neutral', text: 'Trainee’s own — not in the library' });
  });

  it('words every status unambiguously', () => {
    expect(entryStatusText({ status: 'live' }).text).toBe('Live in the app');
    expect(entryStatusText({ status: 'hidden' }).text).toBe('Hidden from trainees');
    expect(entryStatusText({ status: 'draft' }).text).toBe('Saved draft — hidden');
  });
});

describe('galleryFacets', () => {
  const entries = buildStudioEntries(
    [
      row({ scenario_id: 'admin:cat', species: 'cat', breed: 'Persian', pushback_id: PRO.id }),
      row({ scenario_id: 'admin:dog', species: 'dog', breed: 'Lab', pushback_id: PRO.id, visible: true }),
      row({ scenario_id: 'admin:bored', species: 'cat', pushback_id: BORED.id }),
    ],
    [trainee({ species: 'cat', pushback_id: 'custom' })],
    [PRO, BORED],
  );
  const all = { status: 'all' as const, animal: 'all' as const, objection: ALL_OBJECTIONS };

  it('filters by animal (no species = dog) with counts under the other filters', () => {
    const cats = galleryFacets(entries, { ...all, animal: 'cat' }, '', [PRO, BORED]);
    expect(cats.shown.map((e) => e.id).sort()).toEqual(['admin:bored', 'admin:cat', 'user:u1']);
    // Seeds have no species — they are dogs.
    expect(cats.animal).toEqual({ all: 7, dog: 4, cat: 3 });
    expect(cats.status.drafts).toBe(2);
    expect(cats.status.trainee).toBe(1);
  });

  it('lists every objection in use, named, with counts — and filters by it', () => {
    const f = galleryFacets(entries, all, '', [PRO, BORED]);
    expect(f.objections).toContainEqual({ id: PRO.id, label: 'Probiotics: not needed', count: 2 });
    expect(f.objections).toContainEqual({ id: 'custom', label: 'Something else (described in the scenario)', count: 1 });
    expect(f.objections.map((o) => o.label)).toEqual([...f.objections.map((o) => o.label)].sort((a, b) => a.localeCompare(b)));
    expect(f.objectionTotal).toBe(7);

    const pro = galleryFacets(entries, { ...all, objection: PRO.id }, '', [PRO, BORED]);
    expect(pro.shown.map((e) => e.id).sort()).toEqual(['admin:cat', 'admin:dog']);
    expect(pro.animal).toEqual({ all: 2, dog: 1, cat: 1 });

    const both = galleryFacets(entries, { status: 'live', animal: 'dog', objection: PRO.id }, '', [PRO, BORED]);
    expect(both.shown.map((e) => e.id)).toEqual(['admin:dog']);
  });

  it('keeps the chosen objection listed when nothing matches it any more', () => {
    const f = galleryFacets(entries, { ...all, animal: 'dog', objection: BORED.id }, '', [PRO, BORED]);
    expect(f.shown).toEqual([]);
    expect(f.objections).toContainEqual({ id: BORED.id, label: 'Cat gets bored', count: 0 });
  });

  it('searches by the objection’s name', () => {
    const f = galleryFacets(entries, all, 'probiotics', [PRO, BORED]);
    expect(f.shown.map((e) => e.id).sort()).toEqual(['admin:cat', 'admin:dog']);
  });

  it('lists the categories in use, in category order (Something else last), with counts', () => {
    const f = galleryFacets(entries, all, '', [PRO, BORED], CATEGORIES);
    // The three seeds: cost (Everyday nutrition) ×2, weight-denial (Obesity…) ×1 — see LIBRARY_MANIFEST.
    expect(f.categories.map((c) => c.id)).toEqual([
      ...f.categories.map((c) => c.id).filter((id) => id !== 'category:probiotics' && id !== NO_CATEGORY),
      'category:probiotics',
      NO_CATEGORY,
    ]);
    expect(f.categories).toContainEqual({ id: 'category:probiotics', label: 'Probiotics', count: 2 });
    expect(f.categories).toContainEqual({ id: NO_CATEGORY, label: 'Something else / not set yet', count: 1 });
    const everyday = f.categories.find((c) => c.id === 'everyday-nutrition')!;
    expect(everyday.label).toBe('Everyday nutrition');
    expect(f.categoryTotal).toBe(7);
  });

  it('a category narrows the scenarios AND the objection options', () => {
    const pro = galleryFacets(entries, { ...all, category: 'category:probiotics' }, '', [PRO, BORED], CATEGORIES);
    expect(pro.shown.map((e) => e.id).sort()).toEqual(['admin:cat', 'admin:dog']);
    expect(pro.objections).toEqual([{ id: PRO.id, label: 'Probiotics: not needed', count: 2 }]);
    expect(pro.objectionTotal).toBe(2);
    // Animal counts follow the category too.
    expect(pro.animal).toEqual({ all: 2, dog: 1, cat: 1 });
    // The category list itself is not narrowed by the chosen category.
    expect(pro.categories.length).toBeGreaterThan(1);

    const other = galleryFacets(entries, { ...all, category: NO_CATEGORY }, '', [PRO, BORED], CATEGORIES);
    expect(other.shown.map((e) => e.id)).toEqual(['user:u1']);
  });

  it('keeps the chosen category listed when nothing matches it any more', () => {
    const f = galleryFacets(entries, { ...all, animal: 'dog', category: 'everyday-nutrition', objection: ALL_OBJECTIONS }, '', [PRO, BORED], CATEGORIES);
    expect(f.categories.some((c) => c.id === 'everyday-nutrition')).toBe(true);
  });

  it('names each card’s category, and finds scenarios by it', () => {
    const cat = entries.find((e) => e.id === 'admin:cat')!;
    expect(entryCategoryName(cat, [PRO, BORED], CATEGORIES)).toBe('Probiotics');
    expect(entryCategoryName(entries.find((e) => e.id === 'user:u1')!, [PRO, BORED], CATEGORIES)).toBeNull();
    expect(entryCategoryId(entries.find((e) => e.id === 'admin:bored')!, [PRO, BORED])).toBe('everyday-nutrition');
    const found = galleryFacets(entries, all, 'everyday nutrition', [PRO, BORED], CATEGORIES);
    expect(found.shown.map((e) => e.id)).toContain('admin:bored');
  });
});

describe('category knowledge in the context', () => {
  it('names the category whose knowledge an unchosen scenario reads', () => {
    const draft = { ...complete, pushback_id: PRO.id };
    const c = buildStudioContext({
      draft,
      source: 'admin',
      tested: true,
      docs: null,
      objections: { team: [PRO, BORED], loaded: true },
      categories: CATEGORIES,
    });
    expect(c.categoryKnowledge).toEqual({ id: 'category:probiotics', name: 'Probiotics' });
    expect(stepStatus('knowledge', draft, c)).toEqual({ status: 'done', detail: 'Using the Probiotics knowledge (recommended)' });
    // Its own choice wins.
    expect(stepStatus('knowledge', { ...draft, focus_area: 'weight' }, c)).toEqual({ status: 'done' });
    // A category with nothing attached: the whole library.
    const bored = { ...complete, pushback_id: BORED.id };
    const c2 = buildStudioContext({
      draft: bored,
      source: 'admin',
      tested: true,
      docs: null,
      objections: { team: [PRO, BORED], loaded: true },
      categories: CATEGORIES,
    });
    expect(c2.categoryKnowledge ?? null).toBeNull();
    expect(stepStatus('knowledge', bored, c2)).toEqual({ status: 'done', detail: 'Using the whole knowledge library' });
  });
});

describe('galleryFacets — archive, tags, search, summary', () => {
  const entries = buildStudioEntries(
    [
      row({ scenario_id: 'admin:live', species: 'dog', breed: 'Lab', pushback_id: 'cost', visible: true, persona_override: 'Skeptical' }),
      row({ scenario_id: 'admin:put-away', species: 'dog', breed: 'Pug', pushback_id: 'cost', archived_at: '2026-11-01T00:00:00Z' }),
      row({ scenario_id: 'admin:cat', species: 'cat', breed: 'Persian', pushback_id: 'rx-diet' }),
    ],
    [trainee({ species: 'dog', pushback_id: 'cost' })],
  );
  const dogs = { status: 'all' as const, animal: 'dog' as const, objection: ALL_OBJECTIONS };
  const tagIndex = {
    tags: [
      { id: 't1', name: 'Q1 rollout', color: 'blue' },
      { id: 't2', name: 'Workshop', color: 'green' },
    ],
    byScenario: new Map<string, string[]>([
      ['admin:live', ['t1']],
      ['admin:put-away', ['t2']],
      ['seed:1', ['t2']],
      ['user:u1', ['t1']],
    ]),
  };

  it('archived scenarios leave every view but Archived, which has nothing else', () => {
    const all = galleryFacets(entries, dogs, '', [], [], tagIndex);
    expect(all.shown.map((e) => e.id)).not.toContain('admin:put-away');
    expect(all.status.archived).toBe(1);
    expect(all.status.drafts).toBe(0);
    const archived = galleryFacets(entries, { ...dogs, status: 'archived' }, '', [], [], tagIndex);
    expect(archived.shown.map((e) => e.id)).toEqual(['admin:put-away']);
    expect(archived.scopeTotal).toBe(1);
    const entry = archived.shown[0];
    expect(entry.archived).toBe(true);
    expect(entryStatusText(entry)).toEqual({ tone: 'neutral', text: 'Archived — hidden from trainees' });
  });

  it('filters by tags (any of), never matches a trainee’s own, and counts each tag', () => {
    const f = galleryFacets(entries, { ...dogs, tags: ['t1', 't2'] }, '', [], [], tagIndex);
    expect(f.shown.map((e) => e.id).sort()).toEqual(['admin:live', 'seed:1']);
    const none = galleryFacets(entries, dogs, '', [], [], tagIndex);
    expect(none.tags).toEqual([
      { id: 't1', label: 'Q1 rollout', color: 'blue', count: 1 },
      { id: 't2', label: 'Workshop', color: 'green', count: 1 },
    ]);
    expect(entryTags(entries.find((e) => e.id === 'user:u1')!, tagIndex)).toEqual([]);
    expect(matchesTagFilter(entries.find((e) => e.id === 'user:u1')!, ['t1'], tagIndex)).toBe(false);
  });

  it('searches tag names and personas', () => {
    expect(galleryFacets(entries, dogs, 'workshop', [], [], tagIndex).shown.map((e) => e.id)).toEqual(['seed:1']);
    expect(galleryFacets(entries, dogs, 'skeptical', [], [], tagIndex).shown.map((e) => e.id)).toContain('admin:live');
  });

  it('says when something beyond the animal narrows the list, and out of how many', () => {
    const plain = galleryFacets(entries, dogs, '', [], [], tagIndex);
    expect(plain.narrowed).toBe(false);
    expect(plain.scopeTotal).toBe(5); // 3 built-ins + admin:live + the trainee's
    expect(galleryFacets(entries, { ...dogs, status: 'live' }, '', [], [], tagIndex).narrowed).toBe(true);
    expect(galleryFacets(entries, dogs, 'lab', [], [], tagIndex).narrowed).toBe(true);
    expect(galleryFacets(entries, { ...dogs, tags: ['t1'] }, '', [], [], tagIndex).narrowed).toBe(true);
  });
});

describe('cardPublishCheck — the editor’s readiness, from a card', () => {
  it('splits the shared checklist into blockers and warnings, leaving out the test-drive row', () => {
    const draft = { scenario_id: 'admin:x', breed: 'Lab', life_stage: 'Adult (3-7)', pushback_id: 'cost' };
    const check = cardPublishCheck(draft, ctx({ tested: false }));
    expect(check.ok).toBe(false);
    expect(check.blockers.map((b) => b.key)).toEqual(['core']);
    expect(check.warnings.map((w) => w.key)).not.toContain('tested');
    const ready = cardPublishCheck({ ...draft, suggested_driver: 'Analyzer' }, ctx({ tested: false }));
    expect(ready).toMatchObject({ ok: true, blockers: [] });
    // The same verdict as the editor's Publish step.
    expect(ready.ok).toBe(canPublish(readiness({ ...draft, suggested_driver: 'Analyzer' }, ctx())));
  });
});
