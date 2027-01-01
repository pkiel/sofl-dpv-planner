-- SoFlo DPV Dive Planner: run this once in Supabase -> SQL Editor -> New query.

-- Safe to run more than once. Re-run the whole file after pulling updates.

-- 1) Saved dive plans, private to each user.
create table if not exists public.dive_plans (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null,
  site        jsonb not null,
  dive_date   date,
  dive_time   text,
  inputs      jsonb not null,
  results     jsonb,
  conditions  jsonb,
  created_at  timestamptz not null default now()
);
alter table public.dive_plans enable row level security;

drop policy if exists "own plans: read"   on public.dive_plans;
drop policy if exists "own plans: insert" on public.dive_plans;
drop policy if exists "own plans: update" on public.dive_plans;
drop policy if exists "own plans: delete" on public.dive_plans;

-- 2) Invite codes. Nobody can read these through the API (RLS on, no policies).
create table if not exists public.invite_codes (
  code        text primary key,
  label       text,
  max_uses    int  not null default 25,
  uses        int  not null default 0,
  expires_at  timestamptz,
  created_at  timestamptz not null default now()
);
alter table public.invite_codes enable row level security;

-- 3) Members: people who are allowed to use the planner.
create table if not exists public.members (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  invite_code  text,
  joined_at    timestamptz not null default now()
);
alter table public.members enable row level security;
drop policy if exists "members: read self" on public.members;
create policy "members: read self" on public.members for select using (auth.uid() = user_id);

create or replace function public.is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid());
$$;

-- Uses up one sign-up on a code. Returns false if the code is bad, expired or used up.
create or replace function public.consume_invite(c text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.invite_codes
     set uses = uses + 1
   where code = trim(c)
     and uses < max_uses
     and (expires_at is null or expires_at > now());
  return found;
end;
$$;
revoke execute on function public.consume_invite(text) from public, anon, authenticated;

-- Called by the site when someone who signed in with Google enters an invite code.
create or replace function public.redeem_invite(c text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return false; end if;
  if exists (select 1 from public.members where user_id = auth.uid()) then return true; end if;
  if not public.consume_invite(c) then return false; end if;
  insert into public.members (user_id, invite_code) values (auth.uid(), trim(c));
  return true;
end;
$$;
revoke execute on function public.redeem_invite(text) from public, anon;
grant execute on function public.redeem_invite(text) to authenticated;
grant execute on function public.is_member() to authenticated;

-- 4) New accounts.
--    Email sign-ups must carry a valid invite code, or the account is not created.
--    Users you add yourself in the dashboard (Add user with auto-confirm, or Invite user) are always members.
--    Google sign-ins create the account, but the person must enter an invite code on the site before they can use it.
drop trigger if exists require_invite_code on auth.users;   -- older version of this setup
drop function if exists public.require_invite_code();

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c text := nullif(trim(new.raw_user_meta_data->>'invite_code'), '');
  provider text := coalesce(new.raw_app_meta_data->>'provider', 'email');
begin
  if provider <> 'email' then
    return new;  -- e.g. Google: account exists, membership comes from redeem_invite()
  end if;
  if c is null then
    if new.email_confirmed_at is not null or new.invited_at is not null then
      insert into public.members (user_id) values (new.id) on conflict do nothing;
      return new;
    end if;
    raise exception 'An invite code is required to sign up';
  end if;
  if not public.consume_invite(c) then
    raise exception 'Invalid or expired invite code';
  end if;
  insert into public.members (user_id, invite_code) values (new.id, c) on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Anyone who already had an email account before this update is a member.
insert into public.members (user_id)
select id from auth.users where coalesce(raw_app_meta_data->>'provider', 'email') = 'email'
on conflict do nothing;

-- 5) Plans are only usable by members, and only their own.
create policy "own plans: read"   on public.dive_plans for select using (auth.uid() = user_id and public.is_member());
create policy "own plans: insert" on public.dive_plans for insert with check (auth.uid() = user_id and public.is_member());
create policy "own plans: update" on public.dive_plans for update using (auth.uid() = user_id and public.is_member());
create policy "own plans: delete" on public.dive_plans for delete using (auth.uid() = user_id and public.is_member());

-- 6) Your first invite code. Change 'reef-crew' to anything you like.
--    Share: https://dive.patrickmkiel.com/?invite=reef-crew
insert into public.invite_codes (code, label, max_uses)
values ('reef-crew', 'First batch of friends', 25)
on conflict (code) do nothing;

-- 7) Table access for signed-in users.
--    Supabase no longer grants new tables to the API automatically, which caused
--    "permission denied for table dive_plans". Row Level Security above still decides which rows each person sees.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.dive_plans to authenticated;
grant select on public.members to authenticated;

alter table public.dive_plans add column if not exists updated_at  timestamptz not null default now();
alter table public.dive_plans add column if not exists share_token uuid unique;

-- 8) Sharing plans with buddies.
--    a) With a buddy who has an account: the plan shows up in their Saved tab (read only; they can save a copy).
--    b) With anyone: a private link (?share=...) that shows a printable plan sheet without signing in.
create table if not exists public.plan_shares (
  plan_id     uuid not null references public.dive_plans(id) on delete cascade,
  shared_with uuid not null references auth.users(id) on delete cascade,
  shared_by   uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (plan_id, shared_with)
);
alter table public.plan_shares enable row level security;
grant select, delete on public.plan_shares to authenticated;

-- Helpers run with owner rights so the two tables' policies don't call each other in a loop.
create or replace function public.owns_plan(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.dive_plans where id = pid and user_id = auth.uid());
$$;
create or replace function public.plan_shared_with_me(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.plan_shares where plan_id = pid and shared_with = auth.uid());
$$;
grant execute on function public.owns_plan(uuid) to authenticated;
grant execute on function public.plan_shared_with_me(uuid) to authenticated;

drop policy if exists "own plans: read" on public.dive_plans;
create policy "own plans: read" on public.dive_plans for select
  using (public.is_member() and (auth.uid() = user_id or public.plan_shared_with_me(id)));

drop policy if exists "shares: read"   on public.plan_shares;
drop policy if exists "shares: delete" on public.plan_shares;
create policy "shares: read"   on public.plan_shares for select using (shared_with = auth.uid() or public.owns_plan(plan_id));
create policy "shares: delete" on public.plan_shares for delete using (shared_with = auth.uid() or public.owns_plan(plan_id));

create or replace function public.display_name_of(uid uuid)
returns text language sql stable security definer set search_path = public, auth as $$
  select coalesce(nullif(raw_user_meta_data->>'display_name', ''), nullif(raw_user_meta_data->>'full_name', ''), split_part(email, '@', 1))
    from auth.users where id = uid;
$$;
revoke execute on function public.display_name_of(uuid) from public, anon, authenticated;

-- Share one of your plans with a buddy by the email they sign in with.
-- Returns 'shared', 'self', 'no_account' (no member with that email) or 'not_yours'.
create or replace function public.share_plan(pid uuid, buddy_email text)
returns text language plpgsql security definer set search_path = public, auth as $$
declare buddy uuid;
begin
  if not public.is_member() or not public.owns_plan(pid) then return 'not_yours'; end if;
  select u.id into buddy from auth.users u join public.members m on m.user_id = u.id
   where lower(u.email) = lower(trim(buddy_email)) limit 1;
  if buddy is null then return 'no_account'; end if;
  if buddy = auth.uid() then return 'self'; end if;
  insert into public.plan_shares (plan_id, shared_with, shared_by) values (pid, buddy, auth.uid()) on conflict do nothing;
  return 'shared';
end;
$$;
revoke execute on function public.share_plan(uuid, text) from public, anon;
grant execute on function public.share_plan(uuid, text) to authenticated;

-- Who a plan of yours is shared with.
create or replace function public.plan_buddies(pid uuid)
returns table (user_id uuid, name text, email text) language sql stable security definer set search_path = public, auth as $$
  select s.shared_with, public.display_name_of(s.shared_with), u.email
    from public.plan_shares s join auth.users u on u.id = s.shared_with
   where s.plan_id = pid and public.owns_plan(pid);
$$;
revoke execute on function public.plan_buddies(uuid) from public, anon;
grant execute on function public.plan_buddies(uuid) to authenticated;

-- Names of the people who shared plans with you (for the Saved list).
create or replace function public.plan_owner_names(pids uuid[])
returns table (plan_id uuid, name text) language sql stable security definer set search_path = public, auth as $$
  select p.id, public.display_name_of(p.user_id)
    from public.dive_plans p
   where p.id = any(pids) and (p.user_id = auth.uid() or public.plan_shared_with_me(p.id));
$$;
revoke execute on function public.plan_owner_names(uuid[]) from public, anon;
grant execute on function public.plan_owner_names(uuid[]) to authenticated;

-- Anyone with a share link can read that one plan, no account needed.
create or replace function public.get_shared_plan(token uuid)
returns jsonb language sql stable security definer set search_path = public, auth as $$
  select jsonb_build_object(
           'id', p.id, 'name', p.name, 'site', p.site, 'dive_date', p.dive_date, 'dive_time', p.dive_time,
           'inputs', p.inputs, 'results', p.results, 'conditions', p.conditions,
           'created_at', p.created_at, 'updated_at', p.updated_at, 'owner_name', public.display_name_of(p.user_id))
    from public.dive_plans p
   where token is not null and p.share_token = token;
$$;
grant execute on function public.get_shared_plan(uuid) to anon, authenticated;

-- 9) Each diver's default settings: gear, scooter speed, gases, deco.
create table if not exists public.user_settings (
  user_id     uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  settings    jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);
alter table public.user_settings enable row level security;
grant select, insert, update, delete on public.user_settings to authenticated;
drop policy if exists "own settings" on public.user_settings;
create policy "own settings" on public.user_settings for all
  using (auth.uid() = user_id and public.is_member())
  with check (auth.uid() = user_id and public.is_member());

-- 10) Parking spots the crew adds with "Park here" (metered street parking, beach accesses...).
--     Every member can see them; only the person who added a spot can change or delete it.
create table if not exists public.parking_spots (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lat         double precision not null check (lat between 24 and 28),
  lon         double precision not null check (lon between -82 and -79),
  name        text not null check (length(name) between 1 and 120),
  notes       text check (length(notes) <= 500),
  created_at  timestamptz not null default now()
);
create index if not exists parking_spots_latlon on public.parking_spots (lat, lon);
alter table public.parking_spots enable row level security;
grant select, insert, update, delete on public.parking_spots to authenticated;
drop policy if exists "crew spots: read" on public.parking_spots;
drop policy if exists "crew spots: add" on public.parking_spots;
drop policy if exists "crew spots: change own" on public.parking_spots;
drop policy if exists "crew spots: delete own" on public.parking_spots;
create policy "crew spots: read" on public.parking_spots for select using (public.is_member());
create policy "crew spots: add" on public.parking_spots for insert with check (auth.uid() = user_id and public.is_member());
create policy "crew spots: change own" on public.parking_spots for update using (auth.uid() = user_id and public.is_member());
create policy "crew spots: delete own" on public.parking_spots for delete using (auth.uid() = user_id and public.is_member());

-- 11) Dive-window email alerts.
--     Each diver picks sites and when to be emailed. The dive-alerts Edge Function (section 12) reads this table
--     inside Supabase and sends the emails. Members can only see and change their own row.
create table if not exists public.forecast_alerts (
  user_id        uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  enabled        boolean not null default true,
  email          text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  sites          text[] not null default '{}',              -- site ids from js/core/sites.js
  plan_ids       uuid[] not null default '{}',              -- saved dive plans to watch (own or shared with them)
  min_level      text not null default 'Good' check (min_level in ('Good', 'Fair')),
  earliest_hour  int  not null default 7  check (earliest_hour between 0 and 23),
  latest_hour    int  not null default 16 check (latest_hour between 0 and 23),
  min_hours      int  not null default 2  check (min_hours between 1 and 8),
  dive_days      int[] not null default '{0,1,2,3,4,5,6}',  -- 0 = Sunday
  daily          boolean not null default true,             -- email the night a good window shows up in the next 7 days
  only_new       boolean not null default true,             -- ...but only for days not already emailed about
  weekly         boolean not null default false,            -- a 7-day outlook once a week
  weekly_day     int  not null default 4 check (weekly_day between 0 and 6),
  notified       jsonb not null default '{}'::jsonb,        -- written by the job: which site/day windows were already sent
  last_run_on    date,                                      -- written by the job: Florida date it last checked this row
  updated_at     timestamptz not null default now()
);
alter table public.forecast_alerts add column if not exists plan_ids uuid[] not null default '{}';
alter table public.forecast_alerts enable row level security;
grant select, insert, update, delete on public.forecast_alerts to authenticated;
grant all on public.forecast_alerts to service_role;
drop policy if exists "own alerts" on public.forecast_alerts;
create policy "own alerts" on public.forecast_alerts for all
  using (auth.uid() = user_id and public.is_member())
  with check (auth.uid() = user_id and public.is_member());

-- 12) Nightly run of the dive-alerts Edge Function (supabase/functions/dive-alerts).
--     pg_cron runs in UTC, so it fires at 04:05 and 05:05 UTC; the function only acts on the one that lands
--     just after midnight Florida time (EST or EDT) and checks each diver at most once a night.
--     No key is sent: called without the secret key, the function can only do that guarded nightly run.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
select cron.schedule(name, sched, $job$
  select net.http_post(
    url := 'https://qzpuvwkfwxugrykwdpce.supabase.co/functions/v1/dive-alerts',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
$job$)
from (values ('dive-alerts-0405utc', '5 4 * * *'), ('dive-alerts-0505utc', '5 5 * * *')) as j(name, sched);

-- 13) Locations members save from the map with "Save location": wrecks, reefs and corals.
--     Every member can see them; only the person who saved one can change or delete it.
create table if not exists public.saved_places (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid default auth.uid() references auth.users(id) on delete set null,  -- the location outlives the account
  kind        text not null check (kind in ('wreck', 'artificial', 'reef', 'coral')),
  name        text not null check (length(trim(name)) between 1 and 120),
  lat         double precision not null check (lat between 23 and 32),
  lon         double precision not null check (lon between -88 and -77),
  depth_ft    real check (depth_ft between 0 and 2000),
  relief_ft   real check (relief_ft between 0 and 500),
  material    text not null default '' check (length(material) <= 120),      -- vessel type, reef material or coral species
  since       text not null default '' check (length(since) <= 40),          -- year sunk, placed or seen
  notes       text not null default '' check (length(notes) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.saved_places enable row level security;
revoke all on public.saved_places from anon;
grant select, insert, update, delete on public.saved_places to authenticated;
drop policy if exists "saved places: read" on public.saved_places;
drop policy if exists "saved places: add" on public.saved_places;
drop policy if exists "saved places: change own" on public.saved_places;
drop policy if exists "saved places: delete own" on public.saved_places;
create policy "saved places: read" on public.saved_places for select using (public.is_member());
create policy "saved places: add" on public.saved_places for insert with check (auth.uid() = user_id and public.is_member());
create policy "saved places: change own" on public.saved_places for update using (auth.uid() = user_id and public.is_member());
create policy "saved places: delete own" on public.saved_places for delete using (auth.uid() = user_id and public.is_member());
