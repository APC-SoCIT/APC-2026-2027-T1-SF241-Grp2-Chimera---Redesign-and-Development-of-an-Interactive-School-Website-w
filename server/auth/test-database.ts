/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// Test-only: an in-memory Postgres (PGlite) with the SNCS schema, every staff-facing migration and
// stubs for the Supabase auth/storage schemas. Used by the SC-95 integration and role tests.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { Queryable, Transaction } from "./store.js";

const read = (path: string) => readFileSync(new URL("../../supabase/" + path, import.meta.url), "utf8");

export const PRE_SC95_MIGRATIONS = [
  "202610010001_pb12_enrollment.sql", "202610010002_pb12_schema_alignment.sql", "202610020001_pb11_public_resources.sql",
  "202611130001_sc13_admin_auth.sql", "202611140001_sc20_staff_portal_role.sql", "202611140002_sc18_manage_staff_accounts.sql",
  "202611140003_sc21_registrar_application_access.sql", "202611140004_sc19_sc30_staff_access.sql",
  "202611160001_manage_enrollment_application.sql", "202611170001_pb07_teacher_schedule.sql",
  "202611190001_academic_coordinator_access.sql", "20261122100625_add_private_scheduler_version_storage.sql",
  "202611260001_pb01_cms_database.sql", "202611260002_pb01_public_content_visibility.sql", "202611260003_sc56_protected_admin.sql",
  "20261129141242_scheduler_audit_and_teacher_publication.sql",
];

export const migration = (name: string) => read("migrations/" + name);

export async function createSchemaDatabase(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(String.raw`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb,
      encrypted_password text, banned_until timestamptz, updated_at timestamptz default now());
    create table auth.sessions (id uuid primary key, user_id uuid references auth.users(id));
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    insert into storage.buckets (id, name, public) values ('resource-files', 'resource-files', true);
  `);
  const schema = read("reference/SNCS_Schema_Final.sql");
  await db.exec(schema.slice(schema.indexOf("CREATE TABLE users ("), schema.indexOf("-- 3. ENROLLMENT")));
  await db.exec(schema.slice(schema.indexOf("CREATE TABLE enrollment_periods ("), schema.indexOf("-- 4. SCHEDULING")));
  await db.exec(schema.slice(schema.indexOf("CREATE TABLE terms ("), schema.indexOf("CREATE TABLE schedule_entries (")));
  // Same columns as the reference schema; the GiST overlap constraint is not needed in tests.
  await db.exec(String.raw`
    CREATE TABLE schedule_entries (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      run_id BIGINT NOT NULL REFERENCES schedule_runs(id) ON DELETE CASCADE,
      teacher_load_id BIGINT NOT NULL REFERENCES teacher_loads(id) ON DELETE CASCADE,
      teacher_id BIGINT NOT NULL REFERENCES teachers(id),
      day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 1 AND 6),
      start_time TIME NOT NULL, end_time TIME NOT NULL CHECK (end_time > start_time));
  `);
  for (const name of PRE_SC95_MIGRATIONS) {
    try { await db.exec(migration(name)); }
    catch (error) { throw new Error(name + ": " + (error instanceof Error ? error.message : String(error))); }
  }
  return db;
}

export function pgliteQueryable(db: PGlite): Queryable {
  return db as unknown as Queryable;
}

export function pgliteTransaction(db: PGlite): Transaction {
  return (work) => db.transaction((tx) => work(tx as unknown as Queryable));
}
