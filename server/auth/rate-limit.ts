/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// express-rate-limit with a Postgres-backed store. The default memory store would reset on
// every cold start and is not shared between Vercel Function instances.
import type { Request } from "express";
import { ipKeyGenerator, rateLimit, type ClientRateLimitInfo, type Options, type Store } from "express-rate-limit";
import type { AuthStore } from "./store.js";
import { rateLimitKey } from "./tokens.js";

export class PostgresRateLimitStore implements Store {
  windowMs = 60_000;
  readonly localKeys = false;
  constructor(private readonly store: AuthStore, private readonly secret: string, readonly prefix: string) {}
  init(options: Options) { this.windowMs = options.windowMs; }
  private key(key: string) { return rateLimitKey(this.secret, this.prefix, key); }
  async increment(key: string): Promise<ClientRateLimitInfo> {
    const { hits, resetAt } = await this.store.rateLimitHit(this.key(key), this.windowMs);
    return { totalHits: hits, resetTime: resetAt };
  }
  async decrement(key: string) { await this.store.rateLimitDecrement(this.key(key)); }
  async resetKey(key: string) { await this.store.rateLimitReset(this.key(key)); }
}

export type ClientIp = (req: Request) => string;

export function limiter(input: {
  store: Store; windowMs: number; limit: number; message: string;
  key: (req: Request) => string; skipSuccessfulRequests?: boolean;
}) {
  return rateLimit({
    windowMs: input.windowMs,
    limit: input.limit,
    store: input.store,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: input.skipSuccessfulRequests ?? false,
    keyGenerator: input.key,
    // Keys are built from an explicitly chosen client address (see ClientIp), not X-Forwarded-For.
    // creationStack: limiters are built once, on the first request, by the lazy wiring in index.ts.
    validate: { xForwardedForHeader: false, trustProxy: false, keyGeneratorIpFallback: false, creationStack: false },
    handler: (_req, res, _next, options) => {
      res.status(options.statusCode).json({ message: input.message });
    },
  });
}

// IPv6 clients are grouped by /56 so one host cannot rotate through its own address range.
export function ipKey(clientIp: ClientIp, req: Request) {
  return ipKeyGenerator(clientIp(req), 56);
}
