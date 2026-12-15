-- Dynamic tournament brackets.
-- Additive and safe to re-run. Does not drop tables or rewrite existing pick rows.
-- Run this in the Supabase SQL editor BEFORE deploying the app that reads the new columns.
-- Do not run it from the application.

begin;

alter table public.leagues add column if not exists status text;
alter table public.leagues add column if not exists format text;
alter table public.leagues add column if not exists team_count integer;
alter table public.leagues add column if not exists starts_at timestamptz;
alter table public.leagues add column if not exists ends_at timestamptz;
alter table public.leagues add column if not exists default_series_format text;
alter table public.leagues add column if not exists published_at timestamptz;

update public.leagues
set status = case when is_active then 'active' else 'archived' end
where status is null;

update public.leagues
set format = 'single_elimination'
where format is null;

update public.leagues
set team_count = 8
where team_count is null;

update public.leagues
set default_series_format = 'bo3'
where default_series_format is null;

update public.leagues
set published_at = created_at
where published_at is null
  and status is distinct from 'draft';

alter table public.leagues alter column status set default 'active';
alter table public.leagues alter column status set not null;
alter table public.leagues alter column format set default 'single_elimination';
alter table public.leagues alter column format set not null;
alter table public.leagues alter column team_count set default 8;
alter table public.leagues alter column team_count set not null;
alter table public.leagues alter column default_series_format set default 'bo3';
alter table public.leagues alter column default_series_format set not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'leagues_status_check') then
    alter table public.leagues
      add constraint leagues_status_check
      check (status in ('draft', 'active', 'completed', 'archived'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'leagues_format_check') then
    alter table public.leagues
      add constraint leagues_format_check
      check (format in ('single_elimination', 'double_elimination'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'leagues_series_format_check') then
    alter table public.leagues
      add constraint leagues_series_format_check
      check (default_series_format in ('bo1', 'bo3', 'bo5'));
  end if;
end $$;

alter table public.matches add column if not exists bracket text;
alter table public.matches add column if not exists round_number integer;
alter table public.matches add column if not exists loser_next_match_id uuid;
alter table public.matches add column if not exists loser_next_slot text;
alter table public.matches add column if not exists series_format text;
alter table public.matches add column if not exists score_a integer;
alter table public.matches add column if not exists score_b integer;
alter table public.matches add column if not exists status text;
alter table public.matches add column if not exists scheduled_at timestamptz;
alter table public.matches add column if not exists points integer;
alter table public.matches add column if not exists manual_participants boolean;

update public.matches set bracket = 'upper' where bracket is null;

update public.matches
set round_number = case round
  when 'quarterfinal' then 1
  when 'semifinal' then 2
  when 'final' then 3
  else 1
end
where round_number is null;

update public.matches set series_format = 'bo3' where series_format is null;
update public.matches set manual_participants = false where manual_participants is null;

update public.matches
set status = case
  when winner_id is not null then 'completed'
  when team_a_id is not null and team_b_id is not null then 'ready'
  else 'pending'
end
where status is null;

alter table public.matches alter column bracket set default 'upper';
alter table public.matches alter column bracket set not null;
alter table public.matches alter column round_number set default 1;
alter table public.matches alter column round_number set not null;
alter table public.matches alter column series_format set default 'bo3';
alter table public.matches alter column series_format set not null;
alter table public.matches alter column status set default 'pending';
alter table public.matches alter column status set not null;
alter table public.matches alter column manual_participants set default false;
alter table public.matches alter column manual_participants set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'matches_loser_next_match_id_fkey'
  ) then
    alter table public.matches
      add constraint matches_loser_next_match_id_fkey
      foreign key (loser_next_match_id) references public.matches (id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'matches_bracket_check') then
    alter table public.matches
      add constraint matches_bracket_check
      check (bracket in ('upper', 'lower', 'grand_final'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'matches_loser_next_slot_check') then
    alter table public.matches
      add constraint matches_loser_next_slot_check
      check (loser_next_slot in ('a', 'b'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'matches_series_format_check') then
    alter table public.matches
      add constraint matches_series_format_check
      check (series_format in ('bo1', 'bo3', 'bo5'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'matches_status_check') then
    alter table public.matches
      add constraint matches_status_check
      check (status in ('pending', 'ready', 'completed'));
  end if;
end $$;

alter table public.matches drop constraint if exists matches_round_check;
alter table public.matches drop constraint if exists matches_league_id_round_slot_key;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'matches_league_bracket_round_slot_key'
  ) then
    alter table public.matches
      add constraint matches_league_bracket_round_slot_key
      unique (league_id, bracket, round, slot)
      deferrable initially deferred;
  end if;
end $$;

create index if not exists matches_loser_next_match_id_idx
  on public.matches (loser_next_match_id);

create or replace function public.save_bracket_matches(
  p_league_id uuid,
  p_matches jsonb,
  p_replace boolean
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  ids uuid[];
begin
  if p_league_id is null then
    raise exception 'league id required';
  end if;
  if not exists (select 1 from public.leagues where id = p_league_id) then
    raise exception 'league not found';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_matches) as value
    join public.teams as team
      on team.id in (
        nullif(value->>'team_a_id', '')::uuid,
        nullif(value->>'team_b_id', '')::uuid,
        nullif(value->>'winner_id', '')::uuid
      )
    where team.league_id <> p_league_id
  ) then
    raise exception 'team does not belong to this tournament';
  end if;

  select coalesce(array_agg((value->>'id')::uuid), '{}')
  into ids
  from jsonb_array_elements(p_matches) as value;

  update public.matches
  set next_match_id = null,
      loser_next_match_id = null
  where league_id = p_league_id
    and (p_replace or id = any(ids));

  if p_replace then
    delete from public.matches
    where league_id = p_league_id
      and not (id = any(ids));
  end if;

  insert into public.matches (
    id, league_id, round, slot, bracket, round_number,
    team_a_id, team_b_id, winner_id,
    series_format, score_a, score_b, status, scheduled_at, points, manual_participants
  )
  select
    (value->>'id')::uuid,
    p_league_id,
    value->>'round',
    (value->>'slot')::integer,
    value->>'bracket',
    (value->>'round_number')::integer,
    nullif(value->>'team_a_id', '')::uuid,
    nullif(value->>'team_b_id', '')::uuid,
    nullif(value->>'winner_id', '')::uuid,
    coalesce(nullif(value->>'series_format', ''), 'bo3'),
    nullif(value->>'score_a', '')::integer,
    nullif(value->>'score_b', '')::integer,
    coalesce(nullif(value->>'status', ''), 'pending'),
    nullif(value->>'scheduled_at', '')::timestamptz,
    nullif(value->>'points', '')::integer,
    coalesce((value->>'manual_participants')::boolean, false)
  from jsonb_array_elements(p_matches) as value
  on conflict (id) do update
  set round = excluded.round,
      slot = excluded.slot,
      bracket = excluded.bracket,
      round_number = excluded.round_number,
      team_a_id = excluded.team_a_id,
      team_b_id = excluded.team_b_id,
      winner_id = excluded.winner_id,
      series_format = excluded.series_format,
      score_a = excluded.score_a,
      score_b = excluded.score_b,
      status = excluded.status,
      scheduled_at = excluded.scheduled_at,
      points = excluded.points,
      manual_participants = excluded.manual_participants
  where public.matches.league_id = excluded.league_id;

  update public.matches as match
  set next_match_id = nullif(value->>'next_match_id', '')::uuid,
      next_slot = nullif(value->>'next_slot', ''),
      loser_next_match_id = nullif(value->>'loser_next_match_id', '')::uuid,
      loser_next_slot = nullif(value->>'loser_next_slot', '')
  from jsonb_array_elements(p_matches) as value
  where match.id = (value->>'id')::uuid
    and match.league_id = p_league_id;
end;
$$;

revoke all on function public.save_bracket_matches(uuid, jsonb, boolean) from public;
revoke all on function public.save_bracket_matches(uuid, jsonb, boolean) from anon;
revoke all on function public.save_bracket_matches(uuid, jsonb, boolean) from authenticated;
grant execute on function public.save_bracket_matches(uuid, jsonb, boolean) to service_role;

commit;
