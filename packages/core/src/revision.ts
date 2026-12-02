import type { Db } from "./db.ts";
import { notFound, staleRevision } from "./errors.ts";

// Tables whose rows people edit. Whitelisted because table and column names
// cannot be bound as SQL parameters.
const EDITABLE = new Set([
  "accounts",
  "people",
  "plays",
  "sequences",
  "senders",
  "leads",
  "messages",
  "opportunities",
]);
const COLUMN = /^[a-z_][a-z0-9_]*$/;
const HAS_UPDATED_AT = new Set(["accounts", "people", "plays", "sequences", "leads", "opportunities"]);

export type SqlValue = string | number | null;

/**
 * Optimistic-concurrency update. Succeeds only if the row is still at
 * `expectedRevision`; returns the new revision.
 */
export function updateWithRevision(
  db: Db,
  table: string,
  id: string,
  expectedRevision: number,
  patch: Record<string, SqlValue>,
): number {
  if (!EDITABLE.has(table)) throw new Error(`table not editable: ${table}`);
  const cols = Object.keys(patch);
  if (cols.length === 0) throw new Error("empty patch");
  for (const c of cols) {
    if (!COLUMN.test(c) || c === "id" || c === "revision") throw new Error(`bad column: ${c}`);
  }
  const sets = cols.map((c) => `${c} = ?`);
  if (HAS_UPDATED_AT.has(table)) sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')");
  sets.push("revision = revision + 1");

  const res = db
    .prepare(`UPDATE ${table} SET ${sets.join(", ")} WHERE id = ? AND revision = ?`)
    .run(...cols.map((c) => patch[c] as SqlValue), id, expectedRevision);

  if (res.changes === 0) {
    const row = db.prepare(`SELECT revision FROM ${table} WHERE id = ?`).get(id) as
      | { revision: number }
      | undefined;
    if (!row) throw notFound(table, id);
    throw staleRevision(table, id, expectedRevision, row.revision);
  }
  return expectedRevision + 1;
}
