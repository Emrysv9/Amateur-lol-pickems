-- Tournament-specific scoring modes.
-- Additive. Does not update existing leagues, matches, picks, or standings.
-- A null scoring_mode keeps the original quarterfinal/semifinal/final/champion formula.
-- Safe to run while the current site is still deployed: the new column is unused by that version.
-- Run this in the Supabase SQL editor BEFORE deploying the app that writes scoring_mode.
-- Do not run it from the application.

begin;

alter table public.leagues add column if not exists scoring_mode text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'leagues_scoring_mode_check') then
    alter table public.leagues
      add constraint leagues_scoring_mode_check
      check (scoring_mode is null or scoring_mode in ('classic', 'double_elimination', 'custom'));
  end if;
end $$;

commit;
