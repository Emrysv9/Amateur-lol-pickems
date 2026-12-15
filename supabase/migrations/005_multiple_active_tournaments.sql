-- Multiple active tournaments and manual archives.
-- Additive. Does not update, archive, or delete any existing league, team, match, pick, or standing.
-- Safe to run while the current site is still deployed: new column is unused by that version,
-- and pick writes for an active unlocked tournament keep working.
-- Requires 004_dynamic_brackets.sql (leagues.status) to already be applied.
-- Run this in the Supabase SQL editor BEFORE deploying the app that reads archived_at.
-- Do not run it from the application.

begin;

alter table public.leagues add column if not exists archived_at timestamptz;

drop policy if exists "Users can insert their own picks" on public.picks;
create policy "Users can insert their own picks"
  on public.picks for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.leagues l
      where l.id = league_id
        and l.status = 'active'
        and l.submissions_locked = false
        and (l.lock_at is null or l.lock_at > now())
    )
  );

drop policy if exists "Users can update their own picks while unlocked" on public.picks;
create policy "Users can update their own picks while unlocked"
  on public.picks for update
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.leagues l
      where l.id = league_id
        and l.status = 'active'
        and l.submissions_locked = false
        and (l.lock_at is null or l.lock_at > now())
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.leagues l
      where l.id = league_id
        and l.status = 'active'
        and l.submissions_locked = false
        and (l.lock_at is null or l.lock_at > now())
    )
  );

commit;
