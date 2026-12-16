-- SoFlo DPV Dive Planner: run this once in Supabase -> SQL Editor -> New query.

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
create policy "own plans: read"   on public.dive_plans for select using (auth.uid() = user_id);
create policy "own plans: insert" on public.dive_plans for insert with check (auth.uid() = user_id);
create policy "own plans: update" on public.dive_plans for update using (auth.uid() = user_id);
create policy "own plans: delete" on public.dive_plans for delete using (auth.uid() = user_id);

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

-- 3) Block sign-ups that don't carry a valid invite code.
--    Users you add yourself in the dashboard (Add user with auto-confirm, or Invite user) are always allowed.
create or replace function public.require_invite_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  c text := nullif(trim(new.raw_user_meta_data->>'invite_code'), '');
begin
  if c is null then
    if new.email_confirmed_at is not null or new.invited_at is not null then
      return new;
    end if;
    raise exception 'An invite code is required to sign up';
  end if;

  update public.invite_codes
     set uses = uses + 1
   where code = c
     and uses < max_uses
     and (expires_at is null or expires_at > now());

  if not found then
    raise exception 'Invalid or expired invite code';
  end if;
  return new;
end;
$$;

drop trigger if exists require_invite_code on auth.users;
create trigger require_invite_code
  before insert on auth.users
  for each row execute function public.require_invite_code();

-- 4) Your first invite code. Change 'reef-crew' to anything you like.
--    Share: https://<your-site>/?invite=reef-crew
insert into public.invite_codes (code, label, max_uses)
values ('reef-crew', 'First batch of friends', 25)
on conflict (code) do nothing;
