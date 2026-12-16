/**
 * A NEW objection drafts its own trainee tips (What earns credit) and their
 * French once its name and the owner's line are in, so a new objection no
 * longer leaves every scenario built on it with the general tips. Nothing is
 * saved until the admin presses Add objection, and an edit of an existing
 * objection never drafts by itself. The network is stubbed at the api module.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { suggestObjectionCoaching, translateToFrench } = vi.hoisted(() => ({
  suggestObjectionCoaching: vi.fn(),
  translateToFrench: vi.fn(),
}));
vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  suggestObjectionCoaching,
  translateToFrench,
}));

// eslint-disable-next-line import/first
import { AUTO_DRAFT_DELAY_MS, ObjectionEditor } from '../ObjectionEditor';
// eslint-disable-next-line import/first
import { NO_OBJECTIONS, ObjectionsProvider } from '../ObjectionsContext';
// eslint-disable-next-line import/first
import type { ObjectionsApi } from '../useObjections';
// eslint-disable-next-line import/first
import { AccessProvider } from '../../../primitives/access';
// eslint-disable-next-line import/first
import { ToastProvider } from '../../../primitives/Toast';
// eslint-disable-next-line import/first
import { ConfirmProvider } from '../../../primitives/Confirm';
// eslint-disable-next-line import/first
import type { AdminObjection } from '../../../../../src/shared/scenarios/objections';

function renderEditor(objection: AdminObjection | null, save = vi.fn()) {
  const api: ObjectionsApi = {
    ...NO_OBJECTIONS,
    status: 'ready' as ObjectionsApi['status'],
    objections: objection ? [objection] : [],
    loaded: true,
    available: true,
    save: save as unknown as ObjectionsApi['save'],
  };
  render(
    <AccessProvider permissions={['scenarios.read', 'scenarios.write']}>
      <ToastProvider>
        <ConfirmProvider>
          <ObjectionsProvider value={api}>
            <ObjectionEditor open onClose={() => {}} objection={objection} defaultSpecies={['cat']} canWrite />
          </ObjectionsProvider>
        </ConfirmProvider>
      </ToastProvider>
    </AccessProvider>,
  );
  return { save, dialog: screen.getByRole('dialog') };
}

beforeEach(() => {
  suggestObjectionCoaching.mockReset();
  translateToFrench.mockReset();
  suggestObjectionCoaching.mockResolvedValue({
    coaching: {
      rootConcerns: ['Worried the cat will refuse it'],
      acknowledgePatterns: ['It makes sense to worry about a fussy eater.'],
      clarifyQuestions: ['What has she refused before?'],
      takeActionPatterns: ['Offer a slow switch over a week.'],
    },
    groundedOn: 0,
  });
  translateToFrench.mockResolvedValue({
    fields: {
      acknowledgePatterns: ['C’est normal de s’inquiéter pour un chat difficile.'],
      clarifyQuestions: ['Qu’a-t-elle déjà refusé ?'],
      takeActionPatterns: ['Proposez une transition lente sur une semaine.'],
    },
  });
});

describe('New objection — trainee tips drafted on creation', () => {
  it('drafts the coaching and its French once the name and the owner’s line are in, without saving', async () => {
    const { dialog, save } = renderEditor(null);
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'Cat won’t eat new food' } });
    fireEvent.change(within(dialog).getByLabelText(/^What an owner typically says/), {
      target: { value: '“She only eats one brand.”' },
    });
    await waitFor(() => expect(suggestObjectionCoaching).toHaveBeenCalledTimes(1), {
      timeout: AUTO_DRAFT_DELAY_MS + 2000,
    });
    expect(suggestObjectionCoaching).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Cat won’t eat new food', example: '“She only eats one brand.”' }),
    );
    await waitFor(() => expect(translateToFrench).toHaveBeenCalledTimes(1));
    expect(translateToFrench.mock.calls[0][0]).toMatchObject({ kind: 'objection' });
    // The English tips and their French are in the boxes, ready to check.
    await waitFor(() =>
      expect(
        within(dialog)
          .getAllByRole('textbox')
          .some((b) => (b as HTMLTextAreaElement).value === 'Qu’a-t-elle déjà refusé ?'),
      ).toBe(true),
    );
    expect(
      within(dialog)
        .getAllByRole('textbox')
        .some((b) => (b as HTMLTextAreaElement).value === 'What has she refused before?'),
    ).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it('an existing objection never drafts by itself', async () => {
    renderEditor({
      id: 'team:probiotics-not-needed',
      title: 'Probiotics: not needed',
      example: '“Why would he need them?”',
      titleFr: null,
      exampleFr: null,
      species: ['dog', 'cat'],
      categoryId: 'everyday-nutrition',
      coaching: {},
      coachingFr: {},
      visible: true,
      sortOrder: null,
      updatedAt: '2026-10-10T10:00:00Z',
      createdAt: '2026-10-09T10:00:00Z',
      deletedAt: null,
      usage: { scenarios: 0, live: 0, trainee: 0 },
    });
    await new Promise((r) => setTimeout(r, AUTO_DRAFT_DELAY_MS + 300));
    expect(suggestObjectionCoaching).not.toHaveBeenCalled();
    expect(translateToFrench).not.toHaveBeenCalled();
  });
});
