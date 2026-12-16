import { describe, expect, it } from 'vitest';
import { buildScoreSources, scoreSourcesOf, SCORE_SOURCES_MAX } from '../types';
import { buildScoringSystemPrompt } from '../../data/knowledge/promptBuilders';
import { SEED_SCENARIOS } from '../../data/scenarios';

describe('buildScoreSources', () => {
  it('keeps one entry per paper, dropping page and section suffixes', () => {
    const out = buildScoreSources([
      { citation: 'Davies et al., 2024 — Vet Rec — p. 3', docSlug: 'davies', docTitle: 'Owner barriers to weight loss' },
      { citation: 'Davies et al., 2024 — Vet Rec — pp. 4–5', docSlug: 'davies', docTitle: 'Owner barriers to weight loss' },
      { citation: 'Smith, 2023 — "Discussion"', docSlug: 'smith', docTitle: null },
    ]);
    expect(out).toEqual([
      { citation: 'Davies et al., 2024 — Vet Rec', title: 'Owner barriers to weight loss' },
      { citation: 'Smith, 2023' },
    ]);
  });

  it('falls back to the document title and skips passages with neither', () => {
    expect(
      buildScoreSources([
        { citation: null, docTitle: 'Feline urinary guide', docSlug: 'fug' },
        { citation: '  ', docTitle: null },
      ]),
    ).toEqual([{ citation: 'Feline urinary guide' }]);
    expect(buildScoreSources([])).toBeUndefined();
    expect(buildScoreSources(undefined)).toBeUndefined();
  });

  it('caps the list', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ citation: `Paper ${i}`, docSlug: `p${i}` }));
    expect(buildScoreSources(many)).toHaveLength(SCORE_SOURCES_MAX);
  });
});

describe('scoreSourcesOf', () => {
  it('reads only well-formed entries from a stored report', () => {
    expect(scoreSourcesOf(null)).toEqual([]);
    expect(scoreSourcesOf({} as never)).toEqual([]);
    expect(
      scoreSourcesOf({ sources: [{ citation: 'A, 2020' }, { nope: 1 }, 'x', { citation: '' }] } as never),
    ).toEqual([{ citation: 'A, 2020' }]);
  });
});

describe('scoring prompt', () => {
  it('no longer asks the coach to cite authors in the feedback', () => {
    const prompt = buildScoringSystemPrompt({
      scenario: SEED_SCENARIOS[0],
      retrieved: [{ content: 'Owners respond to empathy.', citation: 'Davies et al., 2024', tags: null, similarity: 0.9 }],
    });
    expect(prompt).not.toMatch(/cite as \(Author, Year\)/);
    expect(prompt).toMatch(/never name an author, a year/);
    // The passages and their citations still reach the model as grounding.
    expect(prompt).toContain('[Davies et al., 2024]');
  });
});
