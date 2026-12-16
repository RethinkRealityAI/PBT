import { beforeEach, describe, expect, it, vi } from 'vitest';

const retrieved = [
  { content: 'Owners respond to empathy.', citation: 'Davies et al., 2024 — Vet Rec — p. 2', tags: null, similarity: 0.9, docSlug: 'davies', docTitle: 'Owner barriers' },
  { content: 'More of the same paper.', citation: 'Davies et al., 2024 — Vet Rec — p. 5', tags: null, similarity: 0.8, docSlug: 'davies', docTitle: 'Owner barriers' },
];

vi.mock('../_shared/ai', () => ({
  errorMessage: (e: unknown) => String(e),
  loadPromptOverrides: vi.fn(async () => null),
  loadSimulationConfig: vi.fn(async () => ({})),
  readUsage: () => ({}),
  recordCallServer: vi.fn(async () => undefined),
  retrieveForScenario: vi.fn(async () => retrieved),
  withRetry: async (fn: () => Promise<unknown>) => ({ value: await fn() }),
}));

import { scoreTranscript } from '../_shared/scoring';
import { SEED_SCENARIOS } from '../../../src/data/scenarios';

function aiReturning(json: Record<string, unknown>) {
  return { models: { generateContent: vi.fn(async () => ({ text: JSON.stringify(json) })) } } as never;
}

describe('scoreTranscript sources', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists the retrieved papers, built by the server and not by the model', async () => {
    const report = await scoreTranscript({} as never, aiReturning({
      acknowledge: 80, clarify: 70, transform: 60, empathy: 75, rapport: 65,
      critique: 'Good acknowledgement.', betterAlternative: 'x', perDimensionNotes: {}, keyMoments: [],
      sources: [{ citation: 'Made up by the model, 1999' }],
    }), {
      scenario: SEED_SCENARIOS[0],
      transcript: [{ role: 'user', text: 'Hi', timestamp: 0 }],
    } as never);
    expect(report.sources).toEqual([{ citation: 'Davies et al., 2024 — Vet Rec', title: 'Owner barriers' }]);
  });
});
