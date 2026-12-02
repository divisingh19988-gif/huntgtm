import { createHash } from "node:crypto";
import type { Db } from "./db.ts";
import { tx } from "./db.ts";
import { HuntError } from "./errors.ts";

const REQUEST_ID = /^[A-Za-z0-9._:-]{8,120}$/;

function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  const keys = Object.keys(v as object).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`).join(",")}}`;
}

export const hashBody = (body: unknown) => createHash("sha256").update(stableStringify(body)).digest("hex");

/**
 * Run a write once per requestId. A retry with the same id and body returns the
 * stored result without running fn again; same id with a different body is a 409.
 */
export function idempotent<T>(db: Db, requestId: string, body: unknown, fn: () => T): T {
  if (!REQUEST_ID.test(requestId)) {
    throw new HuntError(400, "bad_request_id", "requestId must be 8 to 120 chars of [A-Za-z0-9._:-]");
  }
  const bodyHash = hashBody(body);
  return tx(db, () => {
    const prior = db
      .prepare("SELECT body_hash, result FROM idempotency WHERE request_id = ?")
      .get(requestId) as { body_hash: string; result: string } | undefined;
    if (prior) {
      if (prior.body_hash !== bodyHash) {
        throw new HuntError(409, "request_id_reused", `requestId ${requestId} was used with a different body`);
      }
      return JSON.parse(prior.result) as T;
    }
    const result = fn();
    db.prepare("INSERT INTO idempotency (request_id, body_hash, result) VALUES (?, ?, ?)").run(
      requestId,
      bodyHash,
      JSON.stringify(result ?? null),
    );
    return result;
  });
}
