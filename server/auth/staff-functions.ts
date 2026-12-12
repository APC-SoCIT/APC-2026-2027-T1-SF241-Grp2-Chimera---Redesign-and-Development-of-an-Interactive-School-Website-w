/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95 allowlist of the database functions the staff portal may call through Express.
// Replaces browser supabase.rpc() calls. Express checks the session and role first; the SQL
// function then re-checks with auth.uid() (claims set by AuthStore.callAsStaff).
import type { AuthStore, FunctionResult, StaffSession } from "./store.js";
import type { StaffRole } from "./types.js";

type Arg = "string" | "integer" | "boolean" | "json";
export type StaffFunction = { roles: readonly StaffRole[]; result: FunctionResult; args: Readonly<Record<string, Arg>> };

const admin = ["admin"] as const;
const registrar = ["registrar"] as const;

export const STAFF_FUNCTIONS: Readonly<Record<string, StaffFunction>> = {
  // Staff accounts (SC-18/19/56): the SQL also requires manage_staff_accounts.
  list_staff_accounts: { roles: admin, result: "rows", args: { p_offset: "integer" } },
  assign_staff_role: { roles: admin, result: "void", args: { p_staff_id: "string", p_role: "string" } },
  // Content workspace (PB-01): require_content_admin() in every function.
  cms_list_content: { roles: admin, result: "rows", args: {} },
  cms_list_resources: { roles: admin, result: "rows", args: {} },
  cms_save_content: { roles: admin, result: "value", args: {
    p_id: "integer", p_type: "string", p_title: "string", p_slug: "string", p_summary: "string", p_body: "string",
    p_event_starts_at: "string", p_images: "json" } },
  cms_save_resource: { roles: admin, result: "value", args: {
    p_id: "integer", p_title: "string", p_category: "string", p_storage_path: "string", p_file_size_bytes: "integer", p_visibility: "string" } },
  cms_set_status: { roles: admin, result: "void", args: { p_kind: "string", p_id: "integer", p_status: "string" } },
  cms_trash: { roles: admin, result: "void", args: { p_kind: "string", p_id: "integer", p_restore: "boolean" } },
  cms_delete: { roles: admin, result: "value", args: { p_kind: "string", p_id: "integer" } },
  // Registrar (PB-09): require_registrar() in every function.
  search_registrar_applications: { roles: registrar, result: "rows", args: {
    p_query: "string", p_status: "string", p_from: "string", p_to: "string", p_offset: "integer" } },
  get_registrar_application: { roles: registrar, result: "value", args: { p_reference: "string" } },
  set_application_requirement: { roles: registrar, result: "void", args: { p_reference: "string", p_requirement: "string", p_received: "boolean" } },
  update_application_status: { roles: registrar, result: "value", args: { p_reference: "string", p_status: "string", p_remarks: "string" } },
  record_status_email: { roles: registrar, result: "void", args: { p_reference: "string", p_status: "string", p_sent: "boolean" } },
  // Teacher schedule (PB-07): get_staff_portal_role() = 'teacher' in SQL.
  get_teacher_schedule: { roles: ["teacher"], result: "value", args: {} },
};

/** Browser-callable subset: record_status_email is only called by the status-email endpoint. */
export const BROWSER_FUNCTIONS = new Set(Object.keys(STAFF_FUNCTIONS).filter((name) => name !== "record_status_email"));

export class StaffFunctionInputError extends Error {}

const MAX_STRING = 200_000; // CMS bodies; the request body limit (1 MB) still applies.

export function validateArgs(definition: StaffFunction, input: unknown): Record<string, unknown> {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object" || Array.isArray(input)) throw new StaffFunctionInputError("Arguments must be an object");
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const type = definition.args[key];
    if (!type) throw new StaffFunctionInputError("Unknown argument " + key);
    if (value === null) { out[key] = null; continue; }
    const ok = type === "string" ? typeof value === "string" && value.length <= MAX_STRING
      : type === "integer" ? (typeof value === "number" && Number.isSafeInteger(value)) || (typeof value === "string" && /^-?[0-9]{1,19}$/.test(value))
      : type === "boolean" ? typeof value === "boolean"
      : typeof value === "object";
    if (!ok) throw new StaffFunctionInputError("Invalid argument " + key);
    out[key] = value;
  }
  return out;
}

// SQLSTATEs the browser may be told about, with the status and a fixed fallback message.
const KNOWN_CODES: Record<string, { status: number; message: string }> = {
  "42501": { status: 403, message: "You do not have access to this action." },
  P0002: { status: 404, message: "The requested item was not found." },
  "22023": { status: 400, message: "The request contains an invalid value." },
  "23505": { status: 409, message: "That item already exists." },
  "40001": { status: 409, message: "The data changed while saving. Try again." },
  "23514": { status: 400, message: "The request contains an invalid value." },
  "22P02": { status: 400, message: "The request contains an invalid value." },
  "22007": { status: 400, message: "The request contains an invalid value." },
  "22008": { status: 400, message: "The request contains an invalid value." },
  "22003": { status: 400, message: "The request contains an invalid value." },
  "22001": { status: 400, message: "The request contains a value that is too long." },
  P0001: { status: 400, message: "The request could not be completed." },
};
// Only these codes are raised by our own SQL with a school-written message
// (raise insufficient_privilege / no_data_found / invalid_parameter_value ... using message = '...').
// Every such message starts with a capital letter; Postgres' own messages ("permission denied for
// table users", "invalid input syntax for type bigint", constraint names) start in lower case and
// must never reach the browser.
const OWN_MESSAGE_CODES = new Set(["42501", "P0002", "22023"]);
const ownMessage = (message: unknown) => typeof message === "string" && /^[A-Z][^\n]{0,299}$/.test(message);

export function functionErrorResponse(error: unknown): { status: number; body: { code: string; message: string } } | null {
  const code = (error as { code?: unknown })?.code;
  if (typeof code !== "string" || !(code in KNOWN_CODES)) return null;
  const message = (error as { message?: unknown }).message;
  const known = KNOWN_CODES[code];
  return { status: known.status, body: { code, message: OWN_MESSAGE_CODES.has(code) && ownMessage(message) ? (message as string) : known.message } };
}

export function callStaffFunction(store: AuthStore, session: StaffSession, name: string, args: unknown) {
  const definition = STAFF_FUNCTIONS[name];
  if (!definition) throw new StaffFunctionInputError("Unknown function");
  return store.callAsStaff(session, name, validateArgs(definition, args), definition.result);
}
