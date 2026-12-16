-- ============================================================================
-- Coaching sources switch (2026-12-16)
-- ============================================================================
-- Scoring feedback no longer names authors or years in the coach notes: it
-- reads as plain ACT coaching. The papers the feedback drew on are listed in
-- a collapsed "Sources" section under Coach notes instead (scorecard and past
-- session detail). This flag is that section's switch in Admin -> Flags:
-- ON (default) shows it, OFF hides it. Either way the coaching text names no
-- studies.
--
-- Idempotent: insert ... on conflict do nothing, so a re-run never undoes an
-- admin's later choice.

insert into public.flags (key, surface, value_type, default_value, description)
values
  ('component.score.sources', 'component', 'boolean', 'true'::jsonb,
   'Sources list under Coach notes on the scorecard: the library papers the feedback drew on. Off: hidden (the coaching never names authors either way).')
on conflict (key) do nothing;
