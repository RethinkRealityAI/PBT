/**
 * The objection editor — "+ Add objection" on the Categories tab and on the
 * Pushback step, and "Edit" on a team objection.
 *
 * A dialog (the shared `Modal`: focus trap, Escape, scrim), full width on a
 * phone. Name, the owner's line and the CATEGORY are required (the category
 * owns the knowledge its scenarios read — "+ New category" right here opens
 * the category editor and picks the result); the animals decide where it is
 * offered; French text and coaching are optional and folded away. The server
 * validates again and allocates the id; a save carries the version the
 * editor opened (`baseUpdatedAt`) so two admins can't silently overwrite
 * each other.
 */
import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { Modal } from '../../primitives';
import { Button, InlineAlert } from '../../primitives/form';
import { useConfirm } from '../../primitives/Confirm';
import { useToast } from '../../primitives/Toast';
import { ApiError } from '../../lib/api';
import { COLOR } from '../../lib/tokens';
import {
  COACHING_KEYS,
  COACHING_LABELS,
  HINT_COACHING_KEYS,
  OBJECTION_LIMITS,
  type AdminObjection,
  type TeamObjection,
} from '../../../../src/shared/scenarios/objections';
import type { ScenarioSpecies } from '../../../../src/shared/scenarios/species';
import { AssistButton, Chip, FieldBlock, PetIcon, TextArea, TextInput } from '../ui';
import { suggestObjectionCoaching } from '../api';
import { useFrenchDraft } from '../useFrenchDraft';
import type { TranslateValue } from '../../../../src/shared/ai/frenchTranslation';
import type { KnowledgeState } from '../types';
import { BodyPortal, Disclosure, EditorFrame, selectStyle } from './editorParts';
import { CategoryEditor, NO_KNOWLEDGE } from './CategoryEditor';
import { hasCategoryKnowledge, knowledgeOf, knowledgeSummaryText } from './categoriesModel';
import {
  coachingLines,
  emptyObjectionForm,
  formFromObjection,
  formToWrite,
  frenchHintField,
  mergeCoachingSuggestions,
  objectionFormErrors,
  toAdminObjection,
  untranslatedHintKeys,
  type ObjectionForm,
} from './objectionsModel';
import { useObjectionsContext } from './ObjectionsContext';
import { HIDDEN_CONCERNS_WHY } from '../readinessWarnings';


/** Pause after the admin stops typing before a new objection drafts its own tips. */
export const AUTO_DRAFT_DELAY_MS = 1500;

export interface ObjectionEditorProps {
  open: boolean;
  onClose: () => void;
  /** The objection to edit; null/undefined = a new one. */
  objection?: TeamObjection | null;
  /** Animals a NEW objection starts with (the scenario's species on the Pushback step). */
  defaultSpecies?: readonly ScenarioSpecies[] | null;
  /** The category a NEW objection starts in (the one it was opened from). */
  defaultCategoryId?: string | null;
  /** The knowledge library, for "+ New category" (its Knowledge section). */
  knowledge?: KnowledgeState;
  /** False for read-only roles: every control disabled, no Save. */
  canWrite: boolean;
  /** After a successful save, with the objection as the server stored it. */
  onSaved?: (saved: AdminObjection) => void;
  /**
   * Open on the Coaching section with "What the owner is really worried
   * about" focused — the fix for an objection with no hidden concerns.
   */
  focus?: 'coaching';
}

export function ObjectionEditor(props: ObjectionEditorProps) {
  const { open, onClose, objection } = props;
  const isNew = !objection;
  const title = isNew ? 'New objection' : props.canWrite ? 'Edit objection' : 'Objection';
  // Escape, the scrim and × all ask the body first: unsaved edits get a
  // "Close without saving?" instead of vanishing.
  const guard = useRef<() => boolean>(() => true);
  return (
    <Modal open={open} onClose={onClose} onRequestClose={() => guard.current()} width={640} ariaLabel={title}>
      {open && <EditorBody {...props} heading={title} guard={guard} key={objection?.id ?? 'new'} />}
    </Modal>
  );
}

const SPECIES_CHOICES: Array<{ value: ScenarioSpecies; label: string }> = [
  { value: 'dog', label: 'Dogs' },
  { value: 'cat', label: 'Cats' },
];

function EditorBody({
  onClose,
  objection,
  defaultSpecies,
  defaultCategoryId,
  knowledge,
  canWrite,
  onSaved,
  focus,
  heading,
  guard,
}: ObjectionEditorProps & { heading: string; guard: React.MutableRefObject<() => boolean> }) {
  const api = useObjectionsContext();
  const toast = useToast();
  const confirm = useConfirm();
  const ids = {
    title: useId(),
    example: useId(),
    category: useId(),
    titleFr: useId(),
    exampleFr: useId(),
    animals: useId(),
    active: useId(),
  };

  const initial = useMemo<ObjectionForm>(
    () => (objection ? formFromObjection(objection) : emptyObjectionForm(defaultSpecies, defaultCategoryId ?? null)),
    // Opened once per objection (the body is keyed on it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [form, setForm] = useState<ObjectionForm>(initial);
  const formRef = useRef(form);
  formRef.current = form;
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The version this editor saves over (`baseUpdatedAt`). */
  const [base, setBase] = useState<string | null>(objection?.updatedAt ?? null);
  /** Someone else saved it meanwhile; their version (when the server sent it). */
  const [theirs, setTheirs] = useState<TeamObjection | null>(null);
  const [frenchOpen, setFrenchOpen] = useState(
    Boolean(initial.titleFr || initial.exampleFr) || HINT_COACHING_KEYS.some((k) => initial.coachingFr[k].trim() !== ''),
  );
  const [coachingOpen, setCoachingOpen] = useState(
    focus === 'coaching' || COACHING_KEYS.some((k) => initial.coaching[k].trim() !== ''),
  );
  const concernsId = useId();
  // Opened to add hidden concerns: put the cursor in that box. After the
  // Modal's own "focus the first control" (a parent effect, so it runs after
  // this one) — hence the timeout.
  useEffect(() => {
    if (focus !== 'coaching' || !canWrite) return;
    const t = window.setTimeout(() => {
      const box = document.getElementById(concernsId);
      box?.focus();
      box?.scrollIntoView?.({ block: 'center' });
    }, 0);
    return () => window.clearTimeout(t);
    // Once per opening (the body is keyed on the objection).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const noConcerns = coachingLines(form.coaching.rootConcerns).length === 0;
  // "Suggest with AI" — drafts the coaching lists from the objection itself.
  const [suggesting, setSuggesting] = useState(false);
  const [suggestNote, setSuggestNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const canSuggest = form.title.trim() !== '' && form.example.trim() !== '';
  const alertRef = useRef<HTMLDivElement | null>(null);
  const [newCategoryOpen, setNewCategoryOpen] = useState(false);
  const categories = api.categories;
  const chosenCategory = categories.find((c) => c.id === form.categoryId) ?? null;

  // A stale save reloads the list; once the winning version is in, take its
  // token so the next Save goes through (the admin's edits stay on screen).
  const latest = form.id ? api.objections.find((o) => o.id === form.id) ?? null : null;
  const awaitingLatest = useRef(false);
  useEffect(() => {
    if (!awaitingLatest.current || !latest || latest.updatedAt === base) return;
    awaitingLatest.current = false;
    setBase(latest.updatedAt);
    setTheirs(latest);
  }, [latest, base]);

  const errors = objectionFormErrors(form);
  const visibleErrors = showErrors ? errors : {};
  const dirty = JSON.stringify(formToWrite(form)) !== JSON.stringify(formToWrite(initial));

  function update(p: Partial<ObjectionForm>) {
    setForm((f) => ({ ...f, ...p }));
  }

  function toggleSpecies(s: ScenarioSpecies) {
    setForm((f) => ({
      ...f,
      species: f.species.includes(s) ? f.species.filter((x) => x !== s) : [...f.species, s],
    }));
  }

  guard.current = () => {
    if (busy || newCategoryOpen) return false;
    if (canWrite && dirty) {
      void requestClose();
      return false;
    }
    return true;
  };

  async function requestClose() {
    if (busy) return;
    if (canWrite && dirty) {
      const ok = await confirm({
        title: 'Close without saving?',
        body: 'Your changes to this objection haven’t been saved.',
        confirmLabel: 'Discard changes',
        cancelLabel: 'Keep editing',
        tone: 'danger',
      });
      if (!ok) return;
    }
    onClose();
  }

  async function save() {
    if (!canWrite || busy) return;
    setShowErrors(true);
    if (Object.keys(errors).length > 0) {
      setError(null);
      window.setTimeout(() => alertRef.current?.focus(), 0);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await api.save(formToWrite(form), form.id ? base : undefined);
      toast({
        message: form.id ? `Saved “${saved.title}”.` : `“${saved.title}” added — it’s ready to use in scenarios.`,
        tone: 'success',
      });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'stale') {
        const current = toAdminObjection(err.body.current);
        if (current) {
          setBase(current.updatedAt);
          setTheirs(current);
        } else {
          awaitingLatest.current = true;
        }
        setError(
          'Someone else changed this objection while you were editing. Your changes are still here — check them against their version, then save again.',
        );
      } else if (err instanceof ApiError && err.status === 503) {
        setError(
          'Objections need a database update before they can be saved. The built-in objections still work meanwhile.',
        );
      } else {
        setError(err instanceof Error && err.message ? err.message : 'The save didn’t go through.');
      }
      window.setTimeout(() => alertRef.current?.focus(), 0);
    } finally {
      setBusy(false);
    }
  }

  const french = useFrenchDraft();

  /**
   * The French boxes "Translate to French" would fill: the empty ones whose
   * English is written — or, when every one already has French, all of them.
   */
  function frenchTargets(f: ObjectionForm) {
    const text: Array<{ key: string; english: TranslateValue; filled: boolean }> = [];
    if (f.title.trim()) text.push({ key: 'title', english: f.title.trim(), filled: f.titleFr.trim() !== '' });
    if (f.example.trim()) text.push({ key: 'example', english: f.example.trim(), filled: f.exampleFr.trim() !== '' });
    for (const k of HINT_COACHING_KEYS) {
      const lines = coachingLines(f.coaching[k]);
      if (lines.length) text.push({ key: k, english: lines, filled: coachingLines(f.coachingFr[k]).length > 0 });
    }
    const empty = text.filter((t) => !t.filled);
    return { all: text, targets: empty.length ? empty : text, anyEmpty: empty.length > 0 };
  }
  const frenchPlan = frenchTargets(form);

  function translateObjection() {
    if (!canWrite) return;
    const { targets } = frenchTargets(formRef.current);
    const fields: Record<string, TranslateValue> = {};
    for (const t of targets) fields[t.key] = t.english;
    void french.translate({
      kind: 'objection',
      fields,
      species: formRef.current.species,
      saveLabel: objection ? 'Save changes' : 'Add objection',
      apply: (fr) => {
        let filled = 0;
        const next: Partial<ObjectionForm> = {};
        const coachingFr = { ...formRef.current.coachingFr };
        for (const t of targets) {
          const value = fr[t.key];
          if (t.key === 'title' && typeof value === 'string') {
            next.titleFr = value;
            filled += 1;
          } else if (t.key === 'example' && typeof value === 'string') {
            next.exampleFr = value;
            filled += 1;
          } else if ((HINT_COACHING_KEYS as readonly string[]).includes(t.key) && Array.isArray(value)) {
            coachingFr[t.key as (typeof HINT_COACHING_KEYS)[number]] = value.join('\n');
            filled += 1;
          }
        }
        if (filled) setForm((f) => ({ ...f, ...next, coachingFr }));
        return filled;
      },
    });
  }

  async function suggestCoaching() {
    if (!canWrite || suggesting || !canSuggest) return;
    setSuggesting(true);
    setSuggestNote(null);
    try {
      const existing: Record<string, string[]> = {};
      for (const key of COACHING_KEYS) {
        const lines = coachingLines(form.coaching[key]);
        if (lines.length) existing[key] = lines;
      }
      const res = await suggestObjectionCoaching({
        title: form.title.trim(),
        example: form.example.trim(),
        species: form.species,
        categoryId: form.categoryId,
        existing,
      });
      // Read the boxes NOW (the admin may have typed while it ran) and only add.
      const filled = mergeCoachingSuggestions(formRef.current.coaching, res.coaching).filled.length;
      setForm((f) => ({ ...f, coaching: mergeCoachingSuggestions(f.coaching, res.coaching).coaching }));
      setSuggestNote(
        filled > 0
          ? {
              tone: 'ok',
              text: `Added suggestions ${
                res.groundedOn > 0
                  ? `based on this objection and ${chosenCategory ? `the ${chosenCategory.name}` : 'its'} documents`
                  : 'based on this objection'
              }. Check and edit them — nothing is saved until you press ${objection ? 'Save changes' : 'Add objection'}.`,
            }
          : { tone: 'ok', text: 'Every box is already full, so nothing was added.' },
      );
    } catch (err) {
      setSuggestNote({
        tone: 'error',
        text: err instanceof Error && err.message ? err.message : 'The AI couldn’t suggest coaching right now.',
      });
    } finally {
      setSuggesting(false);
    }
  }

  // A NEW objection drafts its own trainee tips (What earns credit) and their
  // French as soon as the name and the owner's line are in. Without tips, every
  // scenario built on it shows the same general tips on its opening screen —
  // the gap Uspire found on Dec 16, 2026. Once per editor, only into empty
  // boxes, and nothing is saved until the admin presses Add objection.
  const isNewObjection = !objection;
  const autoDraft = useRef<'idle' | 'drafting' | 'translate' | 'done'>('idle');
  const [autoTick, setAutoTick] = useState(0);
  const hintsEmpty = HINT_COACHING_KEYS.every((k) => coachingLines(form.coaching[k]).length === 0);
  useEffect(() => {
    if (!isNewObjection || !canWrite || autoDraft.current !== 'idle' || !canSuggest || !hintsEmpty) return;
    const t = window.setTimeout(() => {
      if (autoDraft.current !== 'idle') return;
      autoDraft.current = 'drafting';
      setCoachingOpen(true);
      void suggestCoaching().finally(() => {
        autoDraft.current = 'translate';
        setAutoTick((n) => n + 1);
      });
    }, AUTO_DRAFT_DELAY_MS);
    return () => window.clearTimeout(t);
    // Re-armed while the admin is still typing the name or the owner's line.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNewObjection, canWrite, canSuggest, hintsEmpty, form.title, form.example]);
  useEffect(() => {
    if (autoDraft.current !== 'translate' || french.busy) return;
    autoDraft.current = 'done';
    const drafted = HINT_COACHING_KEYS.some((k) => coachingLines(formRef.current.coaching[k]).length > 0);
    if (!drafted) return;
    setFrenchOpen(true);
    translateObjection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTick, french.busy]);

  const generalError = visibleErrors.general ?? null;
  const fieldErrorCount = Object.keys(visibleErrors).filter((k) => k !== 'general').length;

  return (
    <EditorFrame
      kicker="Objection"
      heading={heading}
      sub={objection?.title}
      onClose={onClose}
      footer={
        canWrite ? (
          <>
            <Button tone="ghost" onClick={() => void requestClose()} disabled={busy}>
              Cancel
            </Button>
            <Button tone="primary" busy={busy} onClick={() => void save()}>
              {objection ? 'Save changes' : 'Add objection'}
            </Button>
          </>
        ) : (
          <Button tone="secondary" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
        <div ref={alertRef} tabIndex={-1} style={{ outline: 'none', display: 'grid', gap: 8 }}>
          {error && (
            <InlineAlert tone="error" title="Not saved">
              <div>{error}</div>
              {theirs && (
                <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>
                  <div>
                    Their version: <strong>“{theirs.title}”</strong>
                    {theirs.visible ? '' : ' (retired)'}.
                  </div>
                  <div>
                    <Button
                      size="sm"
                      tone="secondary"
                      onClick={() => {
                        setForm(formFromObjection(theirs));
                        setError(null);
                      }}
                    >
                      Use their version instead
                    </Button>
                  </div>
                </div>
              )}
            </InlineAlert>
          )}
          {showErrors && (fieldErrorCount > 0 || generalError) && (
            <InlineAlert tone="error" title="A few things to fix before saving">
              {generalError ?? 'They’re marked below.'}
            </InlineAlert>
          )}
        </div>

        <FieldBlock
          label="Category"
          htmlFor={ids.category}
          hint={
            chosenCategory
              ? hasCategoryKnowledge(chosenCategory)
                ? `Scenarios on it read ${knowledgeOf(chosenCategory.name)}: ${knowledgeSummaryText(chosenCategory)}.`
                : `“${chosenCategory.name}” has no knowledge attached yet, so its scenarios read the whole library.`
              : 'The subject it belongs to, e.g. Probiotics. The category holds the knowledge its scenarios read.'
          }
          error={visibleErrors.categoryId}
        >
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              id={ids.category}
              className="pbt-studio-field"
              value={form.categoryId ?? ''}
              disabled={!canWrite}
              onChange={(e) => update({ categoryId: e.target.value || null })}
              style={{ ...selectStyle, flex: '1 1 200px', width: 'auto' }}
            >
              <option value="" disabled>
                Choose a category…
              </option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              {/* A retired objection may sit in a category this list no longer has. */}
              {form.categoryId && !chosenCategory && <option value={form.categoryId}>{form.categoryId}</option>}
            </select>
            {canWrite && api.available && (
              <Button size="sm" tone="secondary" onClick={() => setNewCategoryOpen(true)}>
                + New category
              </Button>
            )}
          </div>
        </FieldBlock>

        <FieldBlock
          label="Name"
          htmlFor={ids.title}
          count={{ value: form.title.trim().length, max: OBJECTION_LIMITS.titleMax }}
          hint="Short and specific — e.g. Probiotics: “my dog doesn’t need them”. Trainees see this name."
          error={visibleErrors.title}
        >
          <TextInput
            id={ids.title}
            value={form.title}
            disabled={!canWrite}
            maxLength={OBJECTION_LIMITS.titleMax + 20}
            placeholder="e.g. Probiotics: “my dog doesn’t need them”"
            onChange={(e) => update({ title: e.target.value })}
          />
        </FieldBlock>

        <FieldBlock
          label="What an owner typically says"
          htmlFor={ids.example}
          count={{ value: form.example.trim().length, max: OBJECTION_LIMITS.exampleMax }}
          hint="One line in the owner’s voice. It’s shown when picking the objection, and the AI owner starts from it."
          error={visibleErrors.example}
        >
          <TextArea
            id={ids.example}
            rows={2}
            value={form.example}
            disabled={!canWrite}
            placeholder="e.g. “He eats a good food already — why would he need probiotics?”"
            onChange={(e) => update({ example: e.target.value })}
            style={{ minHeight: 64 }}
          />
        </FieldBlock>

        <div role="group" aria-labelledby={ids.animals} style={{ display: 'grid', gap: 6 }}>
          <span id={ids.animals} style={{ fontSize: 13, fontWeight: 700, color: COLOR.ink }}>
            Animals
          </span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {SPECIES_CHOICES.map((s) => (
              <Chip
                key={s.value}
                selected={form.species.includes(s.value)}
                disabled={!canWrite}
                onClick={() => toggleSpecies(s.value)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <PetIcon species={s.value} />
                  {s.label}
                </span>
              </Chip>
            ))}
          </div>
          {visibleErrors.species ? (
            <div role="alert" style={{ fontSize: 12, fontWeight: 700, color: COLOR.danger }}>
              {visibleErrors.species}
            </div>
          ) : (
            <div style={{ fontSize: 12, color: COLOR.inkMute, lineHeight: 1.5 }}>
              It’s offered only for scenarios about these animals — in the Studio and in the trainee
              app’s builder.
            </div>
          )}
        </div>

        <Disclosure
          title="French version"
          note="Optional — the name, the owner’s line and the trainee hints. English is shown where it’s empty."
          open={frenchOpen}
          onToggle={() => setFrenchOpen((v) => !v)}
        >
          {canWrite && (
            <div style={{ display: 'grid', gap: 6, justifyItems: 'start' }}>
              <AssistButton
                disabled={french.busy || frenchPlan.all.length === 0}
                aria-busy={french.busy || undefined}
                onClick={translateObjection}
              >
                {french.busy ? 'Translating…' : frenchPlan.anyEmpty || frenchPlan.all.length === 0 ? 'Translate to French' : 'Translate again'}
              </AssistButton>
              <div aria-live="polite" style={{ fontSize: 12, lineHeight: 1.5 }}>
                {frenchPlan.all.length === 0 ? (
                  <span style={{ color: COLOR.inkMute }}>Write the English name first.</span>
                ) : french.note ? (
                  <span
                    role={french.note.tone === 'error' ? 'alert' : undefined}
                    style={{ color: french.note.tone === 'error' ? COLOR.danger : COLOR.inkSoft, fontWeight: 600 }}
                  >
                    {french.note.text}
                  </span>
                ) : frenchPlan.anyEmpty ? (
                  <span style={{ color: COLOR.inkMute }}>
                    Fills the empty French boxes from the English — the name, the owner’s line and the hints.
                  </span>
                ) : (
                  <span style={{ color: COLOR.inkMute }}>Every box has French. Translating again replaces it.</span>
                )}
              </div>
            </div>
          )}
          <FieldBlock
            label="Name in French"
            htmlFor={ids.titleFr}
            optional
            count={{ value: form.titleFr.trim().length, max: OBJECTION_LIMITS.titleMax }}
            error={visibleErrors.titleFr}
          >
            <TextInput
              id={ids.titleFr}
              lang="fr-CA"
              value={form.titleFr}
              disabled={!canWrite}
              onChange={(e) => update({ titleFr: e.target.value })}
            />
          </FieldBlock>
          <FieldBlock
            label="What an owner typically says, in French"
            htmlFor={ids.exampleFr}
            optional
            count={{ value: form.exampleFr.trim().length, max: OBJECTION_LIMITS.exampleMax }}
            error={visibleErrors.exampleFr}
          >
            <TextArea
              id={ids.exampleFr}
              lang="fr-CA"
              rows={2}
              value={form.exampleFr}
              disabled={!canWrite}
              onChange={(e) => update({ exampleFr: e.target.value })}
              style={{ minHeight: 64 }}
            />
          </FieldBlock>
          <div style={{ fontSize: 12.5, lineHeight: 1.55, color: COLOR.inkSoft }}>
            The hints trainees see when they use the app in French — one idea per line, up to{' '}
            {OBJECTION_LIMITS.coachingItems} per box. A box left empty shows the English hints.
          </div>
          {untranslatedHintKeys(form).length > 0 && (
            <div role="note" style={{ fontSize: 12.5, lineHeight: 1.5, fontWeight: 600, color: COLOR.inkMute }}>
              French trainees will see these hints in English until you add French versions.
            </div>
          )}
          {HINT_COACHING_KEYS.map((key) => (
            <CoachingBox
              key={key}
              lang="fr-CA"
              label={`${COACHING_LABELS[key].label} (French)`}
              help="Shown to trainees using the app in French."
              value={form.coachingFr[key]}
              disabled={!canWrite}
              error={visibleErrors[frenchHintField(key)]}
              onChange={(v) => update({ coachingFr: { ...form.coachingFr, [key]: v } })}
            />
          ))}
        </Disclosure>

        <Disclosure
          title="Coaching"
          note={
            noConcerns
              ? 'Recommended — without hidden concerns the AI owner and the scoring are generic.'
              : 'Optional — makes the AI owner and the trainee hints sharper.'
          }
          open={coachingOpen}
          onToggle={() => setCoachingOpen((v) => !v)}
        >
          <div style={{ fontSize: 12.5, lineHeight: 1.55, color: COLOR.inkSoft }}>
            One idea per line, up to {OBJECTION_LIMITS.coachingItems} per box. The AI owner reveals
            <strong> what they’re really worried about</strong> only when the trainee asks good
            questions; the other boxes show up as hints for the trainee.
          </div>
          {canWrite && (
            <div style={{ display: 'grid', gap: 6, justifyItems: 'start' }}>
              <AssistButton
                disabled={!canSuggest || suggesting}
                aria-busy={suggesting || undefined}
                onClick={() => void suggestCoaching()}
              >
                {suggesting ? 'Suggesting…' : noConcerns ? 'Suggest hidden concerns and coaching' : 'Suggest more with AI'}
              </AssistButton>
              <div aria-live="polite" style={{ fontSize: 12, lineHeight: 1.5 }}>
                {!canSuggest ? (
                  <span style={{ color: COLOR.inkMute }}>
                    Add a name and what an owner typically says first — the suggestions are built from them, the
                    animals and the category.
                  </span>
                ) : suggestNote ? (
                  <span
                    role={suggestNote.tone === 'error' ? 'alert' : undefined}
                    style={{ color: suggestNote.tone === 'error' ? COLOR.danger : COLOR.inkSoft, fontWeight: 600 }}
                  >
                    {suggestNote.text}
                  </span>
                ) : (
                  <span style={{ color: COLOR.inkMute }}>
                    Fills empty boxes and adds to the others. It never removes what you wrote.
                  </span>
                )}
              </div>
            </div>
          )}
          {COACHING_KEYS.map((key) => (
            <Fragment key={key}>
              <CoachingBox
                id={key === 'rootConcerns' ? concernsId : undefined}
                label={COACHING_LABELS[key].label}
                help={COACHING_LABELS[key].help}
                value={form.coaching[key]}
                disabled={!canWrite}
                error={visibleErrors[key]}
                onChange={(v) => update({ coaching: { ...form.coaching, [key]: v } })}
              />
              {key === 'rootConcerns' && noConcerns && (
                <InlineAlert tone="warn" title="No hidden concerns yet">
                  <span style={{ display: 'inline-flex', gap: 6, alignItems: 'flex-start' }}>
                    <TriangleAlert aria-hidden size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                    <span>{HIDDEN_CONCERNS_WHY}</span>
                  </span>
                </InlineAlert>
              )}
            </Fragment>
          ))}
        </Disclosure>

        <label
          htmlFor={ids.active}
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            padding: '12px 14px',
            borderRadius: 14,
            background: 'rgba(60,20,15,0.035)',
            border: `1px solid ${COLOR.borderSoft}`,
            cursor: canWrite ? 'pointer' : 'default',
          }}
        >
          <input
            id={ids.active}
            type="checkbox"
            checked={form.visible}
            disabled={!canWrite}
            onChange={(e) => update({ visible: e.target.checked })}
            style={{ marginTop: 3, width: 16, height: 16, accentColor: COLOR.brand }}
          />
          <span style={{ display: 'grid', gap: 2 }}>
            <span style={{ fontSize: 13.5, fontWeight: 700, color: COLOR.ink }}>Active</span>
            <span style={{ fontSize: 12.5, color: COLOR.inkMute, lineHeight: 1.45 }}>
              {form.visible
                ? 'Offered when anyone builds a scenario.'
                : 'Retired — hidden when building scenarios. Scenarios that already use it keep working.'}
            </span>
          </span>
        </label>

      {canWrite && api.available && (
        <BodyPortal>
          <CategoryEditor
            open={newCategoryOpen}
            onClose={() => setNewCategoryOpen(false)}
            canWrite={canWrite}
            knowledge={knowledge ?? NO_KNOWLEDGE}
            onSaved={(saved) => update({ categoryId: saved.id })}
          />
        </BodyPortal>
      )}
    </EditorFrame>
  );
}

function CoachingBox({
  id: givenId,
  label,
  help,
  value,
  disabled,
  error,
  onChange,
  lang,
}: {
  /** A caller-chosen id (to focus the box from outside); one is made up otherwise. */
  id?: string;
  /** The language of what is typed (spell-check), e.g. `fr-CA` for the French hints. */
  lang?: string;
  label: string;
  help: string;
  value: string;
  disabled: boolean;
  error?: string;
  onChange: (v: string) => void;
}) {
  const ownId = useId();
  const id = givenId ?? ownId;
  const lines = coachingLines(value).length;
  return (
    <FieldBlock
      label={label}
      htmlFor={id}
      optional
      count={{ value: lines, max: OBJECTION_LIMITS.coachingItems }}
      hint={help}
      error={error}
    >
      <TextArea
        id={id}
        lang={lang}
        rows={3}
        value={value}
        disabled={disabled}
        placeholder="One per line"
        onChange={(e) => onChange(e.target.value)}
        style={{ minHeight: 72, fontSize: 13.5 }}
      />
    </FieldBlock>
  );
}
