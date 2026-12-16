/**
 * POST /.netlify/functions/admin-translate — "Translate to French" in the
 * admin portal (Scenario Studio Publish step, the objection editor, the
 * category editor).
 *
 * Body: { kind: 'scenario' | 'objection' | 'category', fields: { key: text |
 * text[] }, species?: ['dog' | 'cat'] } — the English the admin wrote, by the
 * keys `TRANSLATE_FIELDS` names for that kind. Answer: { fields } — the
 * Canadian-French draft by the same keys.
 *
 * Admin-only (`scenarios.write`: the same people who can type the French by
 * hand). It NEVER writes: the editor puts the draft in the French boxes, and
 * nothing is stored until the admin presses Save. The English travels inside
 * a JSON user turn and is treated as text, not instructions.
 */
import { ThinkingLevel, type GoogleGenAI } from '@google/genai';
import { can, requireAdmin } from './_shared/admin';
import { getGeminiClient } from './_shared/gemini';
import {
  adaptAdminError,
  aiError,
  errorMessage,
  isPlainObject,
  ok,
  parseJsonBody,
  rateLimit,
} from './_shared/ai';
import { MODEL_TEXT } from '../../src/shared/ai/models';
import {
  buildTranslationSystemPrompt,
  buildTranslationUserTurn,
  cleanTranslateFields,
  isTranslateKind,
  normalizeTranslationAnswer,
  type TranslateResponse,
} from '../../src/shared/ai/frenchTranslation';

const MAX_BODY_BYTES = 48 * 1024;
const RATE = { limit: 30, windowMs: 60_000 };
const RETRY_BUDGET_MS = 15_000;

const UPSTREAM_MESSAGE =
  'The AI could not translate this right now. Nothing was changed — write the French yourself, or try again.';

function speciesList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => s === 'dog' || s === 'cat') : [];
}

export default async (req: Request): Promise<Response> => {
  const limited = rateLimit(req, 'admin-translate', RATE);
  if (limited) return limited;

  const ctx = await requireAdmin(req);
  if (ctx instanceof Response) return adaptAdminError(ctx);

  const parsed = await parseJsonBody<Record<string, unknown>>(req, MAX_BODY_BYTES);
  if (parsed instanceof Response) return parsed;
  const body = parsed.body as unknown;
  if (!isPlainObject(body)) return aiError(400, 'bad_request', 'Expected a JSON object');
  if (!isTranslateKind(body.kind)) {
    return aiError(400, 'bad_request', 'kind must be scenario, objection, category or dimension');
  }

  const kind = body.kind;
  // Scoring dimensions live in AI tuning; everything else in Scenario Studio.
  const needed = kind === 'dimension' ? 'simulation.write' : 'scenarios.write';
  if (!can(ctx, needed)) return aiError(403, 'unauthorized', `Missing permission: ${needed}`);
  const fields = cleanTranslateFields(kind, body.fields);
  if (Object.keys(fields).length === 0) {
    return aiError(400, 'bad_request', 'Write the English first — there is nothing to translate yet.');
  }
  const species = speciesList(body.species);

  let ai: GoogleGenAI;
  try {
    ai = getGeminiClient();
  } catch (err) {
    console.error('[admin-translate]', errorMessage(err));
    return aiError(500, 'server', 'AI is not configured');
  }

  const systemInstruction = buildTranslationSystemPrompt({ kind, fields, species });
  const startedAt = Date.now();
  let french: ReturnType<typeof normalizeTranslationAnswer> = null;
  for (let attempt = 0; attempt < 2 && !french; attempt++) {
    if (attempt > 0 && Date.now() - startedAt > RETRY_BUDGET_MS) break;
    try {
      const response = await ai.models.generateContent({
        model: MODEL_TEXT,
        contents: [{ role: 'user', parts: [{ text: buildTranslationUserTurn(fields) }] }],
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          temperature: 0.2,
          maxOutputTokens: 8192,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      french = normalizeTranslationAnswer(kind, fields, response.text);
      if (!french) console.warn('[admin-translate] unusable answer', { attempt, kind });
    } catch (err) {
      console.error('[admin-translate] generate failed', { attempt, kind, error: errorMessage(err) });
    }
  }

  if (!french) return aiError(502, 'upstream', UPSTREAM_MESSAGE);
  return ok<TranslateResponse>({ fields: french });
};
