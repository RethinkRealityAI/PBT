/**
 * "Translate to French" — the state behind the button in the Studio's
 * French sections (scenario Publish step, objection editor, category editor).
 *
 * `translate` sends the English it is given (empty fields are skipped by the
 * caller), and hands the French back to `apply`, which decides which boxes
 * to fill. Nothing is saved here: the boxes change, and the admin saves.
 */
import { useState } from 'react';
import { translateToFrench } from './api';
import type { TranslateKind, TranslateValue } from '../../../src/shared/ai/frenchTranslation';

export interface FrenchDraftNote {
  tone: 'ok' | 'error';
  text: string;
}

export interface FrenchDraftState {
  busy: boolean;
  note: FrenchDraftNote | null;
  translate: (args: {
    kind: TranslateKind;
    fields: Record<string, TranslateValue>;
    species?: string[];
    /** Put the French in the boxes; returns how many boxes it filled. */
    apply: (french: Record<string, TranslateValue>) => number;
    /** What the admin presses to keep it ("Save changes", "Save draft"…). */
    saveLabel: string;
  }) => Promise<void>;
}

export function useFrenchDraft(): FrenchDraftState {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<FrenchDraftNote | null>(null);

  async function translate({
    kind,
    fields,
    species,
    apply,
    saveLabel,
  }: Parameters<FrenchDraftState['translate']>[0]): Promise<void> {
    if (busy) return;
    if (Object.keys(fields).length === 0) {
      setNote({ tone: 'error', text: 'Write the English first — there’s nothing to translate yet.' });
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const res = await translateToFrench({ kind, fields, ...(species?.length ? { species } : {}) });
      const filled = apply(res.fields ?? {});
      setNote(
        filled > 0
          ? {
              tone: 'ok',
              text: `French draft added to ${filled === 1 ? '1 box' : `${filled} boxes`}. Read it and correct anything that doesn’t sound right — nothing is saved until you press ${saveLabel}.`,
            }
          : { tone: 'error', text: 'The AI didn’t send back any French. Try again, or write it yourself.' },
      );
    } catch (err) {
      setNote({
        tone: 'error',
        text: err instanceof Error && err.message ? err.message : 'The AI couldn’t translate this right now.',
      });
    } finally {
      setBusy(false);
    }
  }

  return { busy, note, translate };
}
