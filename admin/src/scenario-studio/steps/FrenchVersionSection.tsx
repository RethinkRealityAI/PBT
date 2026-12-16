/**
 * Publish step · "French version" — the Canadian-French card title,
 * backstory and opening line trainees see when they use the app in French.
 *
 * Every box is optional: an empty one shows the English (as before this
 * section existed). "Translate to French" drafts the empty boxes from the
 * English (or, when every box is filled, redrafts them all); the admin reads
 * and edits it, and nothing is stored until they save.
 */
import { COLOR } from '../../lib/tokens';
import { SCENARIO_LIMITS } from '../../../../src/shared/scenarios/limits';
import { speciesOf } from '../../../../src/shared/scenarios/species';
import type { TranslateValue } from '../../../../src/shared/ai/frenchTranslation';
import { AssistButton, FieldBlock, StudioSection, TextArea, TextInput, useFieldId } from '../ui';
import { untranslatedScenarioFields, type StudioDraft } from '../studioModel';
import { useFrenchDraft } from '../useFrenchDraft';

type FrenchKey = 'card_title_fr' | 'context_fr' | 'opening_line_fr';
type EnglishKey = 'card_title_override' | 'context_override' | 'opening_line_override';

/** French column ↔ its English column ↔ the translate endpoint's key. */
const PAIRS: ReadonlyArray<{ fr: FrenchKey; en: EnglishKey; key: 'cardTitle' | 'context' | 'openingLine' }> = [
  { fr: 'card_title_fr', en: 'card_title_override', key: 'cardTitle' },
  { fr: 'context_fr', en: 'context_override', key: 'context' },
  { fr: 'opening_line_fr', en: 'opening_line_override', key: 'openingLine' },
];

function text(v: string | null | undefined): string {
  return typeof v === 'string' ? v.trim() : '';
}

export interface FrenchVersionSectionProps {
  draft: StudioDraft;
  /**
   * The English trainees get (for a library scenario, blank fields inherit
   * the built-in text). The translation is drafted from this.
   */
  english: StudioDraft;
  /** The card title the app prints when the English box is empty. */
  defaultTitle: string;
  patch: (p: StudioDraft) => void;
  canWrite: boolean;
}

export function FrenchVersionSection({ draft, english, defaultTitle, patch, canWrite }: FrenchVersionSectionProps) {
  const L = SCENARIO_LIMITS;
  const titleId = useFieldId();
  const contextId = useFieldId();
  const openingId = useFieldId();
  const { busy, note, translate } = useFrenchDraft();

  // What there is to translate: the English the trainee would otherwise see.
  const source = PAIRS.filter((p) => text(english[p.en]) !== '');
  const empty = source.filter((p) => text(draft[p.fr]) === '');
  // Fill the empty boxes; when every box already has French, redraft them all.
  const targets = empty.length > 0 ? empty : source;
  const missing = untranslatedScenarioFields(draft);

  function run() {
    const fields: Record<string, TranslateValue> = {};
    for (const p of targets) fields[p.key] = text(english[p.en]);
    void translate({
      kind: 'scenario',
      fields,
      species: [speciesOf(draft.species)],
      saveLabel: draft.visible ? 'Save and publish' : 'Save draft',
      apply: (french) => {
        const next: StudioDraft = {};
        for (const p of targets) {
          const value = french[p.key];
          if (typeof value === 'string' && value.trim()) next[p.fr] = value;
        }
        const filled = Object.keys(next).length;
        if (filled) patch(next);
        return filled;
      },
    });
  }

  return (
    <StudioSection
      title="French version"
      hint="What trainees see when they use the app in French. Every box is optional — an empty one shows the English."
    >
      {missing.length > 0 && (
        <div role="note" style={{ fontSize: 12.5, lineHeight: 1.5, fontWeight: 600, color: COLOR.inkMute }}>
          French trainees see the English {missing.join(', ').toLowerCase()} until you add the French.
        </div>
      )}
      {canWrite && (
        <div style={{ display: 'grid', gap: 6, justifyItems: 'start' }}>
          <AssistButton disabled={busy || source.length === 0} aria-busy={busy || undefined} onClick={run}>
            {busy ? 'Translating…' : empty.length > 0 || source.length === 0 ? 'Translate to French' : 'Translate again'}
          </AssistButton>
          <div aria-live="polite" style={{ fontSize: 12, lineHeight: 1.5 }}>
            {source.length === 0 ? (
              <span style={{ color: COLOR.inkMute }}>
                Write the card title, backstory or opening line in English first.
              </span>
            ) : note ? (
              <span
                role={note.tone === 'error' ? 'alert' : undefined}
                style={{ color: note.tone === 'error' ? COLOR.danger : COLOR.inkSoft, fontWeight: 600 }}
              >
                {note.text}
              </span>
            ) : empty.length === 0 ? (
              <span style={{ color: COLOR.inkMute }}>Every box has French. Translating again replaces it.</span>
            ) : (
              <span style={{ color: COLOR.inkMute }}>Fills the empty boxes from the English. You can edit everything.</span>
            )}
          </div>
        </div>
      )}
      <FieldBlock
        label="Card title in French"
        htmlFor={titleId}
        optional
        count={{ value: (draft.card_title_fr ?? '').length, max: L.cardTitleMax }}
        hint={`English: ${text(english.card_title_override) || defaultTitle}`}
      >
        <TextInput
          id={titleId}
          lang="fr-CA"
          value={draft.card_title_fr ?? ''}
          maxLength={L.cardTitleMax}
          disabled={!canWrite}
          onChange={(e) => patch({ card_title_fr: e.target.value })}
        />
      </FieldBlock>
      <FieldBlock
        label="Backstory in French"
        htmlFor={contextId}
        optional
        count={{ value: (draft.context_fr ?? '').length, max: L.contextMax }}
        hint={text(english.context_override) ? undefined : 'There’s no English backstory yet.'}
      >
        <TextArea
          id={contextId}
          lang="fr-CA"
          rows={4}
          value={draft.context_fr ?? ''}
          disabled={!canWrite}
          onChange={(e) => patch({ context_fr: e.target.value })}
        />
      </FieldBlock>
      <FieldBlock
        label="Opening line in French"
        htmlFor={openingId}
        optional
        count={{ value: (draft.opening_line_fr ?? '').length, max: L.openingLineMax }}
        hint="What the owner says first — shown in text chat and spoken in voice mode."
      >
        <TextArea
          id={openingId}
          lang="fr-CA"
          rows={2}
          value={draft.opening_line_fr ?? ''}
          disabled={!canWrite}
          onChange={(e) => patch({ opening_line_fr: e.target.value })}
        />
      </FieldBlock>
    </StudioSection>
  );
}
