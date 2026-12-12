-- Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
-- Created Date: 20261212
-- Rollback for 202612120002_sc95_cutover_sessions.sql: returns session checks to Supabase Auth.
-- Deploy the pre-SC-95 frontend/backend at the same time. Staff whose password changed in
-- Express only (argon2id) must use their old Supabase password or get an Admin reset.
-- If the protected Admin is mid break-glass (must_change_password), finish or clear it first.
begin;
create or replace function public.has_live_staff_session()
returns boolean language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from auth.sessions
        where id = nullif(auth.jwt() ->> 'session_id', '')::uuid and user_id = auth.uid()
    );
$$;
revoke all on function public.has_live_staff_session() from public, anon, authenticated, service_role;

alter table public.users drop constraint if exists users_protected_admin_check;
alter table public.users add constraint users_protected_admin_check check (
    not is_protected_admin or
    (role = 'admin' and account_status = 'active' and manage_staff_accounts and not must_change_password)
);
create or replace function public.guard_protected_admin()
returns trigger language plpgsql set search_path = ''
as $$
begin
    if old.is_protected_admin then
        if tg_op = 'DELETE' then
            raise insufficient_privilege using message = 'The protected top-level Admin cannot be deleted';
        end if;
        if new.is_protected_admin and new.must_change_password then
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

drop trigger if exists chimera_link_provisioned_staff on auth.users;
create trigger chimera_link_provisioned_staff
after insert or update of raw_app_meta_data on auth.users
for each row execute function public.link_provisioned_staff();
drop trigger if exists chimera_sync_staff_auth_action on auth.users;
create trigger chimera_sync_staff_auth_action
after update of raw_app_meta_data on auth.users
for each row execute function public.sync_staff_auth_action();
commit;
