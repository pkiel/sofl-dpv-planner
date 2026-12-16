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
