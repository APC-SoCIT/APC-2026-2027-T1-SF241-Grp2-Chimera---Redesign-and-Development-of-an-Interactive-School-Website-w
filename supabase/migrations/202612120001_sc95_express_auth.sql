-- Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
-- Created Date: 20261212
-- SC-95 Phase 1: staff credentials and sessions owned by the Express backend.
--
-- Additive and idempotent. Supabase Auth keeps working after this runs, so it can be
-- applied before the cutover. Re-run section 2 ("Credential Sync") at cutover to pick up
-- passwords changed through Supabase Auth in the meantime. Browser-facing RPCs that read
-- auth.uid() are NOT changed here; that depends on the SC-95 browser-access decision.
-- Never run this from CI or against a live project without the cutover checklist.

begin;

-- Staff Identity START
-- users.auth_user_id stays the stable subject UUID: the scheduler gateway, audit trails and
-- every *_target(uuid, ...) function already key on it. Detach it from auth.users so new
-- staff no longer need a Supabase Auth row.
do $$
declare
    fk record;
begin
    for fk in
        select c.conname from pg_constraint c
        where c.conrelid = 'public.users'::regclass and c.contype = 'f'
          and c.confrelid = 'auth.users'::regclass
    loop
        execute format('alter table public.users drop constraint %I', fk.conname);
    end loop;
end;
$$;

update public.users set auth_user_id = gen_random_uuid() where auth_user_id is null;
alter table public.users
    alter column auth_user_id set default gen_random_uuid(),
    alter column auth_user_id set not null,
    add column if not exists password_changed_at timestamptz,
    add column if not exists last_sign_in_at timestamptz;

-- New writes must be argon2id (Express) or bcrypt (copied from Supabase Auth).
-- NOT VALID: older placeholder values are left alone; they never matched a login.
alter table public.users drop constraint if exists users_password_hash_format;
alter table public.users add constraint users_password_hash_format
    check (password_hash is null or password_hash ~ '^\$(argon2id\$|2[aby]\$)') not valid;
-- Staff Identity END

-- Credential Sync START
-- Supabase stores bcrypt ($2a$/$2b$) in auth.users.encrypted_password. Copy it unchanged;
-- the backend verifies bcrypt and rehashes to argon2id on the next successful sign-in.
-- An argon2id hash means the password was already set through Express: never overwrite it.
update public.users u
set password_hash = a.encrypted_password,
    password_changed_at = coalesce(a.updated_at, now())
from auth.users a
where a.id = u.auth_user_id
  and a.encrypted_password ~ '^\$2[aby]\$'
  and (u.password_hash is null or u.password_hash !~ '^\$argon2id\$')
  and u.password_hash is distinct from a.encrypted_password;

-- A ban set by the old deactivation flow must stay a deactivation.
update public.users u set account_status = 'inactive'
from auth.users a
where a.id = u.auth_user_id and a.banned_until > now()
  and u.account_status = 'active' and not u.is_protected_admin;
-- Credential Sync END

-- Sessions START
-- public.sessions already exists (SNCS_Schema_Final.sql) and the old deactivation trigger
-- already revokes rows here. The cookie holds a random token; only its SHA-256 is stored.
alter table public.sessions
    add column if not exists created_at timestamptz not null default now(),
    add column if not exists last_seen_at timestamptz not null default now(),
    add column if not exists user_agent text;
alter table public.sessions drop constraint if exists sessions_user_agent_length;
alter table public.sessions add constraint sessions_user_agent_length
    check (user_agent is null or length(user_agent) <= 256);
create index if not exists sessions_live_user_idx on public.sessions (user_id) where revoked_at is null;
create index if not exists sessions_expires_idx on public.sessions (expires_at);
alter table public.sessions enable row level security;
revoke all on table public.sessions from public, anon, authenticated;
-- Sessions END

-- Rate Limits START
-- Shared counters for express-rate-limit: serverless instances keep no memory between calls.
-- Keys are HMAC-SHA256 digests, so no raw IP address or email is stored.
create table if not exists public.auth_rate_limits (
    key       text primary key check (length(key) <= 128),
    hits      integer not null check (hits >= 0),
    reset_at  timestamptz not null
);
create index if not exists auth_rate_limits_reset_idx on public.auth_rate_limits (reset_at);
alter table public.auth_rate_limits enable row level security;
revoke all on table public.auth_rate_limits from public, anon, authenticated;

create or replace function public.auth_rate_limit_hit(p_key text, p_window_ms integer)
returns table (hits integer, reset_at timestamptz)
language sql volatile security definer set search_path = ''
as $$
    insert into public.auth_rate_limits as r (key, hits, reset_at)
    values (p_key, 1, now() + make_interval(secs => p_window_ms / 1000.0))
    on conflict (key) do update set
        hits = case when r.reset_at <= now() then 1 else r.hits + 1 end,
        reset_at = case when r.reset_at <= now() then excluded.reset_at else r.reset_at end
    returning r.hits, r.reset_at;
$$;
-- Rate Limits END

-- Account Workflows START
-- Same rules and audit entries as the old auth.users triggers (SC-18/19/30/56), called by
-- the backend inside one statement each, so the lock, write, revocation and audit commit together.
create or replace function public.staff_auth_create(
    p_actor_id uuid, p_email text, p_full_name text, p_role text, p_password_hash text
)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
    actor_id bigint;
    staff_id bigint;
begin
    select id into actor_id from public.users
    where auth_user_id = p_actor_id and role = 'admin' and account_status = 'active'
      and manage_staff_accounts and not must_change_password
    for update;
    if not found then
        raise insufficient_privilege using message = 'Staff account management access required';
    end if;
    if p_role is null or p_role not in ('admin', 'registrar', 'teacher', 'academic_coordinator') then
        raise invalid_parameter_value using message = 'Unsupported staff role';
    end if;
    insert into public.users (email, full_name, role, password_hash, password_changed_at)
    values (lower(p_email), p_full_name, p_role, p_password_hash, now())
    returning id into staff_id;
    insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, new_value)
    values (actor_id, 'account.create', 'users', staff_id, jsonb_build_object('role', p_role));
    return staff_id;
end;
$$;

-- Returns false when the target is self, protected, inactive or the actor lacks access,
-- matching get_staff_auth_target / get_staff_deactivation_target returning null.
create or replace function public.staff_auth_reset_password(p_actor_id uuid, p_staff_id bigint, p_password_hash text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
    actor_id bigint;
begin
    if public.get_staff_auth_target(p_actor_id, p_staff_id) is null then
        return false;
    end if;
    actor_id := public.lock_staff_change(p_actor_id, p_staff_id);
    update public.users set password_hash = p_password_hash, must_change_password = true,
        password_changed_at = now()
    where id = p_staff_id and account_status = 'active' and not is_protected_admin;
    if not found then
        return false;
    end if;
    update public.sessions set revoked_at = now() where user_id = p_staff_id and revoked_at is null;
    insert into public.audit_logs (actor_user_id, action, entity_type, entity_id)
    values (actor_id, 'account.password_reset', 'users', p_staff_id);
    return true;
end;
$$;

create or replace function public.staff_auth_deactivate(p_actor_id uuid, p_staff_id bigint)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
    actor_id bigint;
begin
    if public.get_staff_deactivation_target(p_actor_id, p_staff_id) is null then
        return false;
    end if;
    actor_id := public.lock_staff_change(p_actor_id, p_staff_id);
    update public.users set account_status = 'inactive'
    where id = p_staff_id and account_status = 'active' and not is_protected_admin;
    if not found then
        return false;
    end if;
    update public.sessions set revoked_at = now() where user_id = p_staff_id and revoked_at is null;
    insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, old_value, new_value)
    values (actor_id, 'account.deactivate', 'users', p_staff_id,
        '{"account_status":"active"}'::jsonb, '{"account_status":"inactive"}'::jsonb);
    return true;
end;
$$;

-- Completing a temporary-password change revokes every session, including the caller's;
-- the backend then issues a fresh session.
create or replace function public.staff_auth_complete_password_change(p_user_id bigint, p_expected_hash text, p_password_hash text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
    update public.users set password_hash = p_password_hash, must_change_password = false,
        password_changed_at = now()
    where id = p_user_id and account_status = 'active' and must_change_password
      and password_hash = p_expected_hash;
    if not found then
        return false;
    end if;
    update public.sessions set revoked_at = now() where user_id = p_user_id and revoked_at is null;
    return true;
end;
$$;

-- Housekeeping: called opportunistically by the backend; no scheduler or cron required.
create or replace function public.staff_auth_purge_expired()
returns void language sql volatile security definer set search_path = ''
as $$
    delete from public.sessions where coalesce(revoked_at, expires_at) < now() - interval '7 days';
    delete from public.auth_rate_limits where reset_at < now() - interval '1 day';
$$;
-- Account Workflows END

revoke all on function public.auth_rate_limit_hit(text, integer),
    public.staff_auth_create(uuid, text, text, text, text),
    public.staff_auth_reset_password(uuid, bigint, text),
    public.staff_auth_deactivate(uuid, bigint),
    public.staff_auth_complete_password_change(bigint, text, text),
    public.staff_auth_purge_expired()
    from public, anon, authenticated;
grant execute on function public.auth_rate_limit_hit(text, integer),
    public.staff_auth_create(uuid, text, text, text, text),
    public.staff_auth_reset_password(uuid, bigint, text),
    public.staff_auth_deactivate(uuid, bigint),
    public.staff_auth_complete_password_change(bigint, text, text),
    public.staff_auth_purge_expired()
    to service_role;

commit;
