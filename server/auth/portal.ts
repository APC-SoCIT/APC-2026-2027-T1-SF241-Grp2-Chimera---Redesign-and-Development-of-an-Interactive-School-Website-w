/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95 staff portal API: what the browser used to call directly on Supabase.
//   POST /api/portal/<function>      { ...args }                        -> { data } | { error: { code, message } }
//   POST /api/portal/sign-upload     { bucket, path, contentType }      -> { path, token }   (Admin)
//   POST /api/portal/remove-files    { bucket, paths: [...] }           -> { removed }       (Admin)
import express from "express";
import type { AuthConfig } from "./config.js";
import { requireJson, requireSameOrigin, requireStaff } from "./session.js";
import { BROWSER_FUNCTIONS, callStaffFunction, functionErrorResponse, STAFF_FUNCTIONS, StaffFunctionInputError } from "./staff-functions.js";
import { BUCKET_RULES, isWebsiteBucket, type StaffStorage } from "./storage.js";
import type { AuthStore, StaffSession } from "./store.js";

export function createPortalApi({ store, config, storage }: { store: AuthStore; config: AuthConfig; storage?: () => StaffStorage }) {
  const app = express.Router();
  const json = express.json({ limit: "1mb" });
  const admin = requireStaff(store, config, { roles: ["admin"], forbiddenMessage: "Admin access required." });
  app.use("/api/portal", (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); }, requireSameOrigin(config));

  app.post("/api/portal/sign-upload", admin, requireJson, json, async (req, res) => {
    const { bucket, path, contentType } = req.body ?? {};
    if (!isWebsiteBucket(bucket) || typeof path !== "string" || !BUCKET_RULES[bucket].path.test(path) ||
      !BUCKET_RULES[bucket].types.includes(contentType)) {
      res.status(422).json({ error: { code: "invalid", message: "This file cannot be uploaded here." } });
      return;
    }
    if (!storage) { res.status(503).json({ error: { code: "unavailable", message: "File storage is not configured." } }); return; }
    res.json(await storage().signUpload(bucket, path));
  });

  app.post("/api/portal/remove-files", admin, requireJson, json, async (req, res) => {
    const { bucket, paths } = req.body ?? {};
    if (!isWebsiteBucket(bucket) || !Array.isArray(paths) || !paths.length || paths.length > 50 ||
      !paths.every((path) => typeof path === "string" && BUCKET_RULES[bucket].path.test(path))) {
      res.status(422).json({ error: { code: "invalid", message: "Choose files from the website buckets." } });
      return;
    }
    if (!storage) { res.status(503).json({ error: { code: "unavailable", message: "File storage is not configured." } }); return; }
    await storage().remove(bucket, paths);
    res.json({ removed: paths.length });
  });

  // One guard per function so the role check happens before the body is parsed.
  for (const name of BROWSER_FUNCTIONS) {
    const definition = STAFF_FUNCTIONS[name];
    app.post("/api/portal/" + name, requireStaff(store, config, { roles: definition.roles }), requireJson, json, async (req, res) => {
      try {
        const data = await callStaffFunction(store, res.locals.staff as StaffSession, name, req.body);
        res.json({ data });
      } catch (error) {
        if (error instanceof StaffFunctionInputError) { res.status(422).json({ error: { code: "invalid", message: error.message } }); return; }
        const mapped = functionErrorResponse(error);
        if (!mapped) throw error;
        res.status(mapped.status).json({ error: mapped.body });
      }
    });
  }
  app.post("/api/portal/:name", (_req, res) => { res.status(404).json({ error: { code: "not_found", message: "Unknown portal action." } }); });
  return app;
}
