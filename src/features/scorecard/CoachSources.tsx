import { useFlag } from '../../app/providers/FlagProvider';
import { scoreSourcesOf, type ScoreReport } from '../../services/types';
import { useT } from '../../i18n/useT';

/**
 * The library papers a score's feedback drew on, collapsed under Coach notes.
 * The critique itself reads as plain ACT coaching (no authors or years); a
 * trainee who wants the evidence opens this. Hidden when the report has no
 * sources (records scored before 2026-12-16) or the training team turned
 * `component.score.sources` off in Admin → Flags.
 */
export function CoachSources({ report }: { report: Pick<ScoreReport, 'sources'> | null | undefined }) {
  const t = useT();
  const enabled = useFlag('component.score.sources', true);
  const sources = scoreSourcesOf(report);
  if (!enabled || sources.length === 0) return null;
  return (
    <details style={{ marginTop: 14 }} data-testid="coach-sources">
      <summary
        style={{
          cursor: 'pointer',
          fontSize: 13,
          fontWeight: 600,
          color: 'var(--pbt-text-muted)',
        }}
      >
        {t('stats.sources.toggle', { count: sources.length })}
      </summary>
      <p style={{ margin: '8px 0 6px', fontSize: 12, color: 'var(--pbt-text-muted)' }}>
        {t('stats.sources.note')}
      </p>
      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.45, color: 'var(--pbt-text)' }}>
        {sources.map((s) => (
          <li key={s.citation}>
            {s.citation}
            {s.title ? <span style={{ opacity: 0.75 }}> · {s.title}</span> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}
