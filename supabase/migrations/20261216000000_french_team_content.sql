-- 20261216000000_french_team_content.sql
--
-- French (fr-CA) versions of the text the training team writes in the admin
-- portal, so a trainee using the app in French no longer meets English:
--
--   • scenario_overrides.card_title_fr    — the Training library card title
--   • scenario_overrides.context_fr       — the backstory shown on the card
--                                            and in the chat header
--   • scenario_overrides.opening_line_fr  — the owner's first line (shown in
--                                            text chat, spoken in voice mode)
--   • scenario_objection_categories.description_fr — a category's one-line
--                                            description
--
-- Objections already carry their French (title_fr, example_fr, coaching.fr).
--
-- Every column is optional: empty = the English is shown, exactly as before.
-- The caps mirror the English columns (SCENARIO_LIMITS / CATEGORY_LIMITS).
--
-- Degrade path: `flags-resolve`, `admin-scenario-overrides` and the category
-- store retry without these columns when they are missing, so code deployed
-- before this migration keeps working (French simply falls back to English,
-- and a save answers `_notice: 'french_columns_missing'`).
--
-- Idempotent; safe to re-run.

do $$
begin
  if to_regclass('public.scenario_overrides') is null then
    raise notice 'scenario_overrides missing — skipping its French columns';
  else
    alter table public.scenario_overrides
      add column if not exists card_title_fr text,
      add column if not exists context_fr text,
      add column if not exists opening_line_fr text;

    if not exists (
      select 1 from pg_constraint
      where conname = 'scenario_overrides_french_len_check'
        and conrelid = 'public.scenario_overrides'::regclass
    ) then
      alter table public.scenario_overrides
        add constraint scenario_overrides_french_len_check
        check (
          (card_title_fr is null or char_length(card_title_fr) <= 120)
          and (context_fr is null or char_length(context_fr) <= 4000)
          and (opening_line_fr is null or char_length(opening_line_fr) <= 1000)
        );
    end if;

    comment on column public.scenario_overrides.card_title_fr is
      'Canadian-French card title. Empty = the English card title is shown.';
    comment on column public.scenario_overrides.context_fr is
      'Canadian-French backstory. Empty = the English backstory is shown.';
    comment on column public.scenario_overrides.opening_line_fr is
      'Canadian-French opening line (text chat and voice). Empty = the English line is used.';
  end if;

  if to_regclass('public.scenario_objection_categories') is null then
    raise notice 'scenario_objection_categories missing — skipping description_fr';
  else
    alter table public.scenario_objection_categories
      add column if not exists description_fr text;

    if not exists (
      select 1 from pg_constraint
      where conname = 'scenario_objection_categories_description_fr_check'
        and conrelid = 'public.scenario_objection_categories'::regclass
    ) then
      alter table public.scenario_objection_categories
        add constraint scenario_objection_categories_description_fr_check
        check (description_fr is null or char_length(description_fr) <= 300);
    end if;

    comment on column public.scenario_objection_categories.description_fr is
      'Canadian-French description. Empty = the English description is shown.';
  end if;
end
$$;

notify pgrst, 'reload schema';
