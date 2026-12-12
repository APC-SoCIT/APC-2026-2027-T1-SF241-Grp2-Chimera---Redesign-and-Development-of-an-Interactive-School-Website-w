/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 * SC-95: the staff portal's data calls go to the school backend with the session cookie.
 * The backend checks the session and role, then runs the same role-checked database
 * functions the browser used to call on Supabase. staffClient() keeps the rpc()/storage
 * shape those modules already use, so their call sites change by one identifier.
 */
import { getPublicSupabaseClient } from "@/lib/supabase";

type Listener = () => void;
const endedListeners = new Set<Listener>();

/** Called when the backend reports that the staff session is over (401). */
export function onStaffSessionEnded(listener: Listener): () => void {
  endedListeners.add(listener);
  return () => { endedListeners.delete(listener); };
}

export function notifyStaffSessionEnded() {
  for (const listener of [...endedListeners]) listener();
}

/** Same-origin JSON request with the HttpOnly session cookie; no token is ever readable here. */
export async function staffFetch(path: string, body?: unknown): Promise<Response> {
  const response = await fetch(path, body === undefined
    ? { method: "GET", credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } }
    : { method: "POST", credentials: "same-origin", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (response.status === 401) notifyStaffSessionEnded();
  return response;
}

export type StaffApiError = { code: string; message: string };
export type StaffResult<T> = { data: T | null; error: StaffApiError | null };

async function errorFrom(response: Response): Promise<StaffApiError> {
  const payload = await response.json().catch(() => null) as { error?: Partial<StaffApiError>; message?: string } | null;
  // 401/403 without a database code are access failures, reported like the SQL role checks (42501).
  const code = typeof payload?.error?.code === "string" ? payload.error.code
    : response.status === 401 || response.status === 403 ? "42501" : "unavailable";
  const message = typeof payload?.error?.message === "string" ? payload.error.message : typeof payload?.message === "string" ? payload.message : "";
  return { code, message };
}

/** Calls an allowlisted staff database function (POST /api/portal/<name>). */
export async function staffRpc<T = unknown>(name: string, args?: Record<string, unknown>): Promise<StaffResult<T>> {
  try {
    const response = await staffFetch("/api/portal/" + encodeURIComponent(name), args ?? {});
    if (!response.ok) return { data: null, error: await errorFrom(response) };
    const payload = await response.json() as { data?: T };
    return { data: (payload?.data ?? null) as T | null, error: null };
  } catch {
    return { data: null, error: { code: "network", message: "The school server could not be reached." } };
  }
}

/** Website file storage: the backend signs each upload after its Admin check; removals run server-side. */
function bucket(name: string) {
  return {
    getPublicUrl: (path: string) => getPublicSupabaseClient().storage.from(name).getPublicUrl(path),
    async upload(path: string, body: Blob | File, options: { contentType: string; upsert?: boolean }): Promise<{ error: unknown }> {
      try {
        const signed = await staffFetch("/api/portal/sign-upload", { bucket: name, path, contentType: options.contentType });
        if (!signed.ok) return { error: await errorFrom(signed) };
        const { token } = await signed.json() as { token: string };
        const { error } = await getPublicSupabaseClient().storage.from(name).uploadToSignedUrl(path, token, body, { contentType: options.contentType });
        return { error };
      } catch (error) {
        return { error };
      }
    },
    async remove(paths: string[]): Promise<{ error: unknown }> {
      const response = await staffFetch("/api/portal/remove-files", { bucket: name, paths });
      return { error: response.ok ? null : await errorFrom(response) };
    },
  };
}

export type StaffClient = { rpc: typeof staffRpc; storage: { from: typeof bucket } };
const client: StaffClient = { rpc: staffRpc, storage: { from: bucket } };

export function staffClient(): StaffClient {
  return client;
}
