// @vitest-environment node
/**
 * admin-translate — "Translate to French" in the Studio. Pins: gating, the
 * per-kind field list (unknown keys dropped, empty = 400), the English sent
 * as JSON data, the normalised answer, the one retry, and that nothing is
 * written to the database.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonRequest, makeFakeSupabase, setFunctionEnv, type FakeSupabase } from './fakeSupabase';

const mocks = vi.hoisted(() => ({
  generateContent: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock('@google/genai', () => {
  class MockGoogleGenAI {
    models = { generateContent: mocks.generateContent };
    constructor(_opts: unknown) {}
  }
  return {
    GoogleGenAI: MockGoogleGenAI,
    Type: { OBJECT: 'OBJECT', STRING: 'STRING', ARRAY: 'ARRAY' },
    ThinkingLevel: { LOW: 'LOW' },
  };
});
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));

import translateFn from '../admin-translate';
import { __resetAiCaches, __resetRateLimits } from '../_shared/ai';
import { MODEL_TEXT } from '../../../src/shared/ai/models';

let sb: FakeSupabase;

function adminHeaders(profile: Record<string, unknown> = {}) {
  sb.getUser.mockResolvedValue({ data: { user: { id: 'admin-1' } }, error: null });
  sb.setHandler('profiles', () => ({
    data: { is_admin: true, disabled: false, admin_role: null, permission_overrides: null, ...profile },
    error: null,
  }));
  sb.setHandler('admin_roles', () => ({ data: [], error: null }));
  return { authorization: 'Bearer admin' };
}

const SCENARIO = {
  kind: 'scenario',
  species: ['cat'],
  fields: {
    cardTitle: 'Hairballs are just normal for her',
    openingLine: 'Honestly, all cats get hairballs. She’s fine.',
    notAField: 'dropped',
  },
};

const request = (body: unknown, headers?: Record<string, string>) =>
  translateFn(jsonRequest('admin-translate', body, { headers }));

beforeEach(() => {
  setFunctionEnv();
  __resetRateLimits();
  __resetAiCaches();
  sb = makeFakeSupabase();
  mocks.createClient.mockReset();
  mocks.createClient.mockImplementation(() => sb.client);
  mocks.generateContent.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('admin-translate — gating and input', () => {
  it('401 without a token, 403 for a read-only role', async () => {
    expect((await request(SCENARIO)).status).toBe(401);
    const res = await request(SCENARIO, adminHeaders({ is_admin: false, admin_role: 'analyst' }));
    expect(res.status).toBe(403);
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });

  it('400 for an unknown kind or nothing to translate', async () => {
    const headers = adminHeaders();
    expect((await request({ ...SCENARIO, kind: 'email' }, headers)).status).toBe(400);
    expect((await request({ kind: 'scenario', fields: { cardTitle: '   ', bogus: 'x' } }, headers)).status).toBe(400);
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });
});

describe('admin-translate — the French draft', () => {
  it('sends only the known fields, as JSON data, with the cat wording, and returns the cleaned French', async () => {
    const headers = adminHeaders();
    mocks.generateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        cardTitle: '  Les boules de poils, c’est normal pour elle  ',
        openingLine: 'Franchement, tous les chats ont des boules de poils. Elle va bien.',
        extra: 'ignored',
      }),
    });
    const res = await request(SCENARIO, headers);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.fields).toEqual({
      cardTitle: 'Les boules de poils, c’est normal pour elle',
      openingLine: 'Franchement, tous les chats ont des boules de poils. Elle va bien.',
    });

    const call = mocks.generateContent.mock.calls[0][0];
    expect(call.model).toBe(MODEL_TEXT);
    expect(call.config.systemInstruction).toContain('Canadian French');
    expect(call.config.systemInstruction).toContain('CAT');
    const userTurn = call.contents[0].parts[0].text as string;
    expect(userTurn).toContain('"cardTitle": "Hairballs are just normal for her"');
    expect(userTurn).not.toContain('notAField');
    // Nothing is written: only the admin check touched the database.
    const writes = sb.calls.filter((c) =>
      c.ops.some((o) => o.op === 'insert' || o.op === 'update' || o.op === 'upsert' || o.op === 'delete'),
    );
    expect(writes).toEqual([]);
    expect(sb.callsFor('scenario_overrides')).toEqual([]);
  });

  it('retries once on an unusable answer, then answers 502 with nothing changed', async () => {
    const headers = adminHeaders();
    mocks.generateContent.mockResolvedValueOnce({ text: 'not json' }).mockResolvedValueOnce({ text: '{}' });
    const res = await request(SCENARIO, headers);
    expect(res.status).toBe(502);
    expect(mocks.generateContent).toHaveBeenCalledTimes(2);
    expect((await res.json()).error).toContain('Nothing was changed');
  });
});

describe('admin-translate — AI tuning scoring dimensions', () => {
  const DIMENSION = {
    kind: 'dimension',
    fields: { label: 'Owner trust', description: 'Did the owner feel heard?', excellentExample: 'I can see how much you care.' },
  };

  it('translates a scoring dimension for an admin who can edit AI tuning', async () => {
    const headers = adminHeaders();
    mocks.generateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        label: 'Confiance du client',
        description: 'Le client s’est-il senti écouté?',
        excellentExample: 'Je vois à quel point vous tenez à lui.',
      }),
    });
    const res = await request(DIMENSION, headers);
    expect(res.status).toBe(200);
    expect((await res.json()).fields.label).toBe('Confiance du client');
    const call = mocks.generateContent.mock.calls[0][0];
    expect(call.config.systemInstruction).toContain('scoring dimension');
  });

  it('403 for a role that can’t edit AI tuning', async () => {
    const res = await request(DIMENSION, adminHeaders({ is_admin: false, admin_role: 'analyst' }));
    expect(res.status).toBe(403);
    expect(mocks.generateContent).not.toHaveBeenCalled();
  });
});
