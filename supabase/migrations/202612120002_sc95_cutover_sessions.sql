-- Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
-- Created Date: 20261212
-- SC-95 Phase 2 (CUTOVER): staff sessions move from Supabase Auth to the Express backend.
--
-- Apply only together with the SC-95 backend + frontend deploy, after 202612120001. From this
-- point the old Supabase Auth sessions no longer pass has_live_staff_session(), so the old
-- frontend stops working. Never run from CI or against a live project outside the cutover.

begin;

-- Final Credential Sync START (same statements as 202612120001; idempotent)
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
-- Final Credential Sync END

-- Live Session START
-- Express runs browser-facing functions with request.jwt.claims {sub: users.auth_user_id,
-- session_id: public.sessions.id}. A revoked, expired or deactivated session fails here even if
-- a request were replayed, keeping the SQL checks a real second layer behind Express.
create or replace function public.has_live_staff_session()
returns boolean language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from public.sessions s
        join public.users u on u.id = s.user_id
        where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid
          and u.auth_user_id = auth.uid()
          and s.revoked_at is null and s.expires_at > now()
          and u.account_status = 'active'
    );
$$;
revoke all on function public.has_live_staff_session() from public, anon, authenticated, service_role;
-- Live Session END

-- Supabase Auth Triggers START
-- Staff are no longer provisioned, reset or deactivated through auth.users metadata.
-- The trigger functions are kept until the Phase 3 cleanup so the rollback can re-attach them.
drop trigger if exists chimera_link_provisioned_staff on auth.users;
drop trigger if exists chimera_sync_staff_auth_action on auth.users;
-- Supabase Auth Triggers END

-- Protected Admin Break-glass START
-- Recovery of the protected top-level Admin stays an operator action: only a transaction that
-- sets sncs.break_glass = 'on' (scripts/break-glass/reset-protected-admin.ts, run locally with
-- the database owner connection) may force a password change on it. Browser roles and the API
-- have no write access to public.users, and staff_auth_reset_password skips protected Admins.
alter table public.users drop constraint if exists users_protected_admin_check;
alter table public.users add constraint users_protected_admin_check check (
    not is_protected_admin or (role = 'admin' and account_status = 'active' and manage_staff_accounts)
);

create or replace function public.guard_protected_admin()
returns trigger language plpgsql set search_path = ''
as $$
declare
    break_glass boolean := coalesce(current_setting('sncs.break_glass', true), '') = 'on';
begin
    if old.is_protected_admin then
        if tg_op = 'DELETE' then
            raise insufficient_privilege using message = 'The protected top-level Admin cannot be deleted';
        end if;
        if new.is_protected_admin and new.must_change_password and not old.must_change_password and not break_glass then
            raise insufficient_privilege using message = 'Protected Admin password recovery requires a trusted operator';
        end if;
        if new.is_protected_admin and
            (new.role <> 'admin' or new.account_status <> 'active' or not new.manage_staff_accounts) then
            raise insufficient_privilege using message = 'The protected top-level Admin must remain an active account manager';
        end if;
    end if;
    if tg_op = 'DELETE' then return old; end if;
    return new;
end;
$$;
revoke all on function public.guard_protected_admin() from public, anon, authenticated, service_role;
-- Protected Admin Break-glass END

commit;
