-- =============================================================================
-- LoL Amateur Pick'Ems — paste this entire file into the Supabase SQL Editor
-- Includes: tables, RLS, Discord user sync, community pick-rate RPC, AVL seed
-- Safe to re-run.
-- =============================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  discord_id text not null unique,
  username text not null,
  avatar_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.leagues (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text,
  is_active boolean not null default true,
  lock_at timestamptz,
  submissions_locked boolean not null default false,
  points_quarterfinal integer not null default 1,
  points_semifinal integer not null default 2,
  points_final integer not null default 4,
  points_champion integer not null default 8,
  created_at timestamptz not null default now()
);

create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  name text not null,
  seed integer,
  logo_url text,
  created_at timestamptz not null default now()
);

alter table public.teams add column if not exists logo_url text;

create index if not exists teams_league_id_idx on public.teams (league_id);

create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  round text not null check (round in ('quarterfinal', 'semifinal', 'final')),
  slot integer not null,
  team_a_id uuid references public.teams (id) on delete set null,
  team_b_id uuid references public.teams (id) on delete set null,
  winner_id uuid references public.teams (id) on delete set null,
  next_match_id uuid references public.matches (id) on delete set null,
  next_slot text check (next_slot in ('a', 'b')),
  unique (league_id, round, slot)
);

create index if not exists matches_league_id_idx on public.matches (league_id);

create table if not exists public.picks (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  champion_team_id uuid references public.teams (id) on delete set null,
  selections jsonb not null default '{}'::jsonb,
  submitted_at timestamptz not null default now(),
  unique (user_id, league_id)
);

create index if not exists picks_league_id_idx on public.picks (league_id);

create table if not exists public.standings (
  league_id uuid not null references public.leagues (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  score integer not null default 0,
  rank integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (league_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.users enable row level security;
alter table public.leagues enable row level security;
alter table public.teams enable row level security;
alter table public.matches enable row level security;
alter table public.picks enable row level security;
alter table public.standings enable row level security;

drop policy if exists "Users are publicly readable" on public.users;
create policy "Users are publicly readable"
  on public.users for select
  using (true);

drop policy if exists "Users can update their own profile" on public.users;
create policy "Users can update their own profile"
  on public.users for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "Users can insert their own profile" on public.users;
create policy "Users can insert their own profile"
  on public.users for insert
  with check (auth.uid() = id);

drop policy if exists "Leagues are publicly readable" on public.leagues;
create policy "Leagues are publicly readable"
  on public.leagues for select
  using (true);

drop policy if exists "Teams are publicly readable" on public.teams;
create policy "Teams are publicly readable"
  on public.teams for select
  using (true);

drop policy if exists "Matches are publicly readable" on public.matches;
create policy "Matches are publicly readable"
  on public.matches for select
  using (true);

drop policy if exists "Standings are publicly readable" on public.standings;
create policy "Standings are publicly readable"
  on public.standings for select
  using (true);

drop policy if exists "Users can read their own picks" on public.picks;
create policy "Users can read their own picks"
  on public.picks for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own picks" on public.picks;
create policy "Users can insert their own picks"
  on public.picks for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.leagues l
      where l.id = league_id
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
        and l.submissions_locked = false
        and (l.lock_at is null or l.lock_at > now())
    )
  )
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Discord profile sync (runs when a user signs in via Supabase Auth)
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  discord text;
  uname text;
  avatar text;
begin
  discord := coalesce(
    new.raw_user_meta_data->>'provider_id',
    new.raw_user_meta_data->>'sub',
    new.id::text
  );
  uname := coalesce(
    new.raw_user_meta_data->'custom_claims'->>'global_name',
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'name',
    new.raw_user_meta_data->>'preferred_username',
    'Summoner'
  );
  avatar := coalesce(
    new.raw_user_meta_data->>'avatar_url',
    new.raw_user_meta_data->>'picture'
  );

  insert into public.users (id, discord_id, username, avatar_url)
  values (new.id, discord, uname, avatar)
  on conflict (id) do update
    set discord_id = excluded.discord_id,
        username = excluded.username,
        avatar_url = excluded.avatar_url;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

drop trigger if exists on_auth_user_updated on auth.users;
create trigger on_auth_user_updated
  after update of raw_user_meta_data on auth.users
  for each row execute function public.handle_new_user();

-- Community pick rates: selections only, no user ids
create or replace function public.list_pick_selections(p_league_id uuid)
returns table (selections jsonb)
language sql
security definer
set search_path = public
as $$
  select p.selections
  from public.picks p
  where p.league_id = p_league_id;
$$;

revoke all on function public.list_pick_selections(uuid) from public;
grant execute on function public.list_pick_selections(uuid) to anon, authenticated;

grant usage on schema public to anon, authenticated, service_role;
grant select on table public.users, public.leagues, public.teams, public.matches, public.picks, public.standings
  to anon, authenticated;
grant insert, update on table public.users to authenticated;
grant insert, update on table public.picks to authenticated;
grant all on table public.users, public.leagues, public.teams, public.matches, public.picks, public.standings
  to service_role;

insert into storage.buckets (id, name, public)
values ('team-logos', 'team-logos', true)
on conflict (id) do update set public = true;

drop policy if exists "Public read team logos" on storage.objects;
create policy "Public read team logos"
  on storage.objects for select
  using (bucket_id = 'team-logos');

-- ---------------------------------------------------------------------------
-- Seed: AVL playoffs, 8 teams, 1v8 / 2v7 / 3v6 / 4v5
-- ---------------------------------------------------------------------------

insert into public.leagues (
  id, slug, name, description, is_active, lock_at, submissions_locked,
  points_quarterfinal, points_semifinal, points_final, points_champion
) values (
  '11111111-1111-4111-8111-111111111111',
  'avl-playoffs',
  'Aegis Vanguard League (AVL)',
  'Amateur League of Legends League. 1100 LP cap.',
  true,
  timestamptz '2026-09-12 19:59:00-04',
  false,
  1, 2, 4, 8
)
on conflict (id) do update
  set name = excluded.name,
      description = excluded.description,
      is_active = excluded.is_active,
      slug = excluded.slug,
      lock_at = excluded.lock_at;

insert into public.teams (id, league_id, name, seed) values
  ('21111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111', 'Death Cards', 1),
  ('21111111-1111-4111-8111-111111111112', '11111111-1111-4111-8111-111111111111', 'Conduit The Last Dance', 2),
  ('21111111-1111-4111-8111-111111111113', '11111111-1111-4111-8111-111111111111', 'Roo''s Boos', 3),
  ('21111111-1111-4111-8111-111111111114', '11111111-1111-4111-8111-111111111111', 'Final Boss Lobsta''s Redemption', 4),
  ('21111111-1111-4111-8111-111111111115', '11111111-1111-4111-8111-111111111111', 'Dorado Gaming Alpha', 5),
  ('21111111-1111-4111-8111-111111111116', '11111111-1111-4111-8111-111111111111', 'No Hair No Care', 6),
  ('21111111-1111-4111-8111-111111111117', '11111111-1111-4111-8111-111111111111', 'Akuma TD6', 7),
  ('21111111-1111-4111-8111-111111111118', '11111111-1111-4111-8111-111111111111', 'Gang7 Mirage', 8)
on conflict (id) do update set name = excluded.name, seed = excluded.seed;

insert into public.matches (
  id, league_id, round, slot, team_a_id, team_b_id, winner_id, next_match_id, next_slot
) values
  ('31111111-1111-4111-8111-111111111107', '11111111-1111-4111-8111-111111111111', 'final', 1, null, null, null, null, null),
  ('31111111-1111-4111-8111-111111111105', '11111111-1111-4111-8111-111111111111', 'semifinal', 1, null, null, null, '31111111-1111-4111-8111-111111111107', 'a'),
  ('31111111-1111-4111-8111-111111111106', '11111111-1111-4111-8111-111111111111', 'semifinal', 2, null, null, null, '31111111-1111-4111-8111-111111111107', 'b'),
  -- QF 1: 1v8 -> SF1 A; QF 2: 2v7 -> SF2 A; QF 3: 3v6 -> SF2 B; QF 4: 4v5 -> SF1 B
  ('31111111-1111-4111-8111-111111111101', '11111111-1111-4111-8111-111111111111', 'quarterfinal', 1,
    '21111111-1111-4111-8111-111111111111', '21111111-1111-4111-8111-111111111118', null,
    '31111111-1111-4111-8111-111111111105', 'a'),
  ('31111111-1111-4111-8111-111111111102', '11111111-1111-4111-8111-111111111111', 'quarterfinal', 2,
    '21111111-1111-4111-8111-111111111112', '21111111-1111-4111-8111-111111111117', null,
    '31111111-1111-4111-8111-111111111106', 'a'),
  ('31111111-1111-4111-8111-111111111103', '11111111-1111-4111-8111-111111111111', 'quarterfinal', 3,
    '21111111-1111-4111-8111-111111111113', '21111111-1111-4111-8111-111111111116', null,
    '31111111-1111-4111-8111-111111111106', 'b'),
  ('31111111-1111-4111-8111-111111111104', '11111111-1111-4111-8111-111111111111', 'quarterfinal', 4,
    '21111111-1111-4111-8111-111111111114', '21111111-1111-4111-8111-111111111115', null,
    '31111111-1111-4111-8111-111111111105', 'b')
on conflict (id) do update
  set team_a_id = excluded.team_a_id,
      team_b_id = excluded.team_b_id,
      next_match_id = excluded.next_match_id,
      next_slot = excluded.next_slot;



-- ---------------------------------------------------------------------------
-- Dynamic brackets (also in migrations/004_dynamic_brackets.sql)
-- ---------------------------------------------------------------------------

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

-- ---------------------------------------------------------------------------
-- Multiple active tournaments (also in migrations/005_multiple_active_tournaments.sql)
-- Does not update existing league rows.
-- ---------------------------------------------------------------------------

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

-- ---------------------------------------------------------------------------
-- Tournament scoring modes (also in migrations/006_tournament_scoring.sql)
-- Does not update existing league rows. Null scoring_mode keeps legacy scoring.
-- ---------------------------------------------------------------------------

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
