import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SessionFeedbackCard } from '../SessionFeedbackCard';
import { markSessionRated } from '../useSessionFeedback';

describe('SessionFeedbackCard', () => {
  it('renders the rating form for an unrated session', () => {
    render(<SessionFeedbackCard sessionId="sess-new" />);
    expect(screen.getByText('Rate this simulation')).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Scenario realism' })).toBeInTheDocument();
  });

  it('renders the compact already-rated state instead of the form', () => {
    markSessionRated('sess-old');
    render(<SessionFeedbackCard sessionId="sess-old" />);
    expect(screen.getByText(/already rated this session/i)).toBeInTheDocument();
    expect(screen.queryByText('Rate this simulation')).not.toBeInTheDocument();
  });

  it('still shows the form when no session id is known', () => {
    render(<SessionFeedbackCard />);
    expect(screen.getByText('Rate this simulation')).toBeInTheDocument();
  });

  it('can be sent with one rating or a comment, and says how until then', () => {
    render(<SessionFeedbackCard sessionId="sess-partial" />);
    const submit = screen.getByRole('button', { name: 'Submit feedback' });
    expect(submit).toBeDisabled();
    expect(screen.getByText(/Tap the stars on any question, or leave a comment/)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Anything else? (optional)'), { target: { value: 'Felt real.' } });
    expect(submit).toBeEnabled();
    expect(screen.queryByText(/Tap the stars on any question/)).not.toBeInTheDocument();
  });
});
