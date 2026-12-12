/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95 password hashing. argon2id for every new hash; bcrypt is verify-only for hashes
// copied from Supabase Auth (auth.users.encrypted_password) and is replaced on next sign-in.
// The native argon2 module is loaded lazily behind this wrapper so a missing or incompatible
// binary is reported clearly (passwordHasherStatus) instead of crashing the whole function.
import bcrypt from "bcryptjs";

type Argon2 = typeof import("argon2");

// OWASP Password Storage Cheat Sheet minimum for argon2id: 19 MiB, t=2, p=1.
// type 2 = argon2id. needsRehash() upgrades stored hashes if these are raised later.
export const ARGON2_OPTIONS = { type: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

// Kept identical to the Supabase-era rule (12 characters, at most 72 bytes) so existing
// screens and messages stay valid, and so bcrypt-era passwords remain accepted.
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_BYTES = 72;

export class PasswordHasherUnavailableError extends Error {}

let loading: Promise<Argon2> | undefined;
function argon2(): Promise<Argon2> {
  loading ??= import("argon2").then(async (module) => {
    const lib = ((module as unknown as { default?: Argon2 }).default ?? module) as Argon2;
    // Exercise the binding once: importing can succeed while the native call still fails.
    await lib.hash("sncs-self-test", { ...ARGON2_OPTIONS, memoryCost: 1024, timeCost: 1 });
    return lib;
  }).catch((error: unknown) => {
    loading = undefined;
    throw new PasswordHasherUnavailableError(
      "argon2 native module failed to load (" + (error instanceof Error ? error.message : String(error)) + "). Staff sign-in is disabled.");
  });
  return loading;
}

export async function passwordHasherStatus(): Promise<{ ok: true } | { ok: false; error: string }> {
  try { await argon2(); return { ok: true }; }
  catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
}

export function isAcceptablePassword(password: unknown): password is string {
  return typeof password === "string" && password.length >= PASSWORD_MIN_LENGTH && Buffer.byteLength(password) <= PASSWORD_MAX_BYTES;
}

export async function hashPassword(password: string): Promise<string> {
  return (await argon2()).hash(password, ARGON2_OPTIONS);
}

export type PasswordCheck = { ok: boolean; needsRehash: boolean };

const BCRYPT = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

export async function verifyPassword(storedHash: string | null | undefined, password: string): Promise<PasswordCheck> {
  const lib = await argon2();
  if (typeof password !== "string" || Buffer.byteLength(password) > 1024) return { ok: false, needsRehash: false };
  if (!storedHash) {
    // Same cost as a real check, so unknown and unlinked accounts are not distinguishable by timing.
    await lib.verify(await dummyHash(lib), password).catch(() => false);
    return { ok: false, needsRehash: false };
  }
  if (storedHash.startsWith("$argon2id$")) {
    const ok = await lib.verify(storedHash, password).catch(() => false);
    return { ok, needsRehash: ok && lib.needsRehash(storedHash, ARGON2_OPTIONS) };
  }
  if (BCRYPT.test(storedHash)) {
    // bcrypt only reads the first 72 bytes; never accept a longer password as a match.
    if (Buffer.byteLength(password) > PASSWORD_MAX_BYTES) return { ok: false, needsRehash: false };
    const ok = await bcrypt.compare(password, storedHash);
    return { ok, needsRehash: ok };
  }
  return { ok: false, needsRehash: false };
}

let dummy: Promise<string> | undefined;
function dummyHash(lib: Argon2) {
  dummy ??= lib.hash("sncs-timing-equalizer-not-a-password", ARGON2_OPTIONS);
  return dummy;
}
