/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95 website file storage for the content workspace. The browser no longer writes to
// Supabase Storage with its own session: after the Admin check Express issues a one-time
// signed upload URL (service role, server-only) and performs removals itself.
import { createClient } from "@supabase/supabase-js";

export type StaffStorage = {
  signUpload(bucket: WebsiteBucket, path: string): Promise<{ path: string; token: string }>;
  remove(bucket: WebsiteBucket, paths: string[]): Promise<void>;
};

export type WebsiteBucket = "content-images" | "resource-files";

// Paths the content workspace generates (src/lib/cms/database.ts); anything else is refused.
export const BUCKET_RULES: Record<WebsiteBucket, { path: RegExp; types: readonly string[] }> = {
  "content-images": { path: /^[0-9]{4}\/[A-Za-z0-9_-]{1,100}\.(png|jpg|webp)$/, types: ["image/png", "image/jpeg", "image/webp"] },
  "resource-files": { path: /^uploads\/[a-z0-9-]{1,100}\.pdf$/, types: ["application/pdf"] },
};

export function isWebsiteBucket(value: unknown): value is WebsiteBucket {
  return value === "content-images" || value === "resource-files";
}

export function supabaseStaffStorage(env: NodeJS.ProcessEnv): StaffStorage {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Website file storage is not configured");
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return {
    async signUpload(bucket, path) {
      // Signed upload URLs are single-use and expire after two hours (Supabase default);
      // bucket size and MIME limits still apply to the upload.
      const { data, error } = await client.storage.from(bucket).createSignedUploadUrl(path);
      if (error || !data) throw error ?? new Error("Signed upload unavailable");
      return { path: data.path, token: data.token };
    },
    async remove(bucket, paths) {
      const { error } = await client.storage.from(bucket).remove(paths);
      if (error) throw error;
    },
  };
}
