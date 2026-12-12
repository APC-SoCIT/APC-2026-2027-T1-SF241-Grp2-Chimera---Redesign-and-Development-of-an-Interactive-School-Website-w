-- Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
-- Created Date: 20261212
-- Rollback for 202612120001_sc95_express_auth.sql, for use BEFORE the SC-95 cutover only.
-- After cutover, staff created by Express have no auth.users row; restore the FK only after
-- removing or re-provisioning them in Supabase Auth.
begin;
drop function if exists public.staff_auth_purge_expired();
drop function if exists public.staff_auth_complete_password_change(bigint, text, text);
drop function if exists public.staff_auth_deactivate(uuid, bigint);
drop function if exists public.staff_auth_reset_password(uuid, bigint, text);
drop function if exists public.staff_auth_create(uuid, text, text, text, text);
drop function if exists public.auth_rate_limit_hit(text, integer);
drop table if exists public.auth_rate_limits;
drop index if exists public.sessions_live_user_idx;
drop index if exists public.sessions_expires_idx;
alter table public.sessions drop constraint if exists sessions_user_agent_length;
alter table public.sessions drop column if exists user_agent, drop column if exists last_seen_at,
    drop column if exists created_at;
alter table public.users drop constraint if exists users_password_hash_format;
alter table public.users drop column if exists last_sign_in_at, drop column if exists password_changed_at,
    alter column auth_user_id drop default, alter column auth_user_id drop not null;
-- Copied bcrypt hashes are left in password_hash; Supabase Auth remains the source of truth.
alter table public.users add constraint users_auth_user_id_fkey
    foreign key (auth_user_id) references auth.users(id) on delete set null not valid;
commit;
