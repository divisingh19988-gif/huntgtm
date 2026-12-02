import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createWorkspace,
  HuntError,
  idempotent,
  listWorkspaces,
  migrate,
  openDb,
  openWorkspace,
  suppress,
  suppressedReason,
  updateWithRevision,
  type Db,
} from "./index.ts";

const baseConfig = {
  name: "Job hunt",
  offer: "GTM Engineer who builds signal-led outbound systems",
  personas: [{ name: "Founders", titles: ["Founder", "CEO"] }],
  exclusions: { companies: ["Former Employer GmbH"], domains: ["former-employer.example"] },
};

describe("migrations", () => {
  it("applies once and is a no-op the second time", () => {
    const db = openDb(":memory:");
    expect(migrate(db)).toEqual([]);
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(
      (r) => r.name,
    );
    for (const t of ["accounts", "people", "signals", "plays", "sequences", "leads", "messages", "replies", "suppressions", "cost_ledger"]) {
      expect(tables).toContain(t);
    }
  });

  it("rejects a signal without evidence", () => {
    const db = openDb(":memory:");
    expect(() =>
      db
        .prepare("INSERT INTO signals (id, dedup_key, type, summary, evidence_url, strength, observed_at) VALUES ('s','k','hiring','x',NULL,0.5,'2026-12-01')")
        .run(),
    ).toThrow();
  });
});

describe("updateWithRevision", () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(":memory:");
    db.prepare("INSERT INTO accounts (id, name) VALUES ('a1', 'Acme')").run();
  });

  it("bumps revision on a matching write", () => {
    expect(updateWithRevision(db, "accounts", "a1", 1, { name: "Acme GmbH" })).toBe(2);
    const row = db.prepare("SELECT name, revision FROM accounts WHERE id='a1'").get() as { name: string; revision: number };
    expect(row).toEqual({ name: "Acme GmbH", revision: 2 });
  });

  it("refuses a stale write with 409 and leaves the row alone", () => {
    updateWithRevision(db, "accounts", "a1", 1, { name: "B" });
    try {
      updateWithRevision(db, "accounts", "a1", 1, { name: "C" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(HuntError);
      expect((e as HuntError).status).toBe(409);
      expect((e as HuntError).changed).toBe(false);
    }
    expect((db.prepare("SELECT name FROM accounts WHERE id='a1'").get() as { name: string }).name).toBe("B");
  });

  it("404s on a missing row and rejects unsafe table or column names", () => {
    expect(() => updateWithRevision(db, "accounts", "nope", 1, { name: "x" })).toThrow(/not found/);
    expect(() => updateWithRevision(db, "suppressions", "a1", 1, { reason: "x" })).toThrow(/not editable/);
    expect(() => updateWithRevision(db, "accounts", "a1", 1, { "name; DROP TABLE accounts": "x" })).toThrow(/bad column/);
    expect(() => updateWithRevision(db, "accounts", "a1", 1, { revision: 9 })).toThrow(/bad column/);
  });
});

describe("idempotent", () => {
  it("runs once per requestId and replays the stored result", () => {
    const db = openDb(":memory:");
    let calls = 0;
    const run = () => idempotent(db, "req-00000001", { a: 1, b: 2 }, () => ++calls);
    expect(run()).toBe(1);
    expect(idempotent(db, "req-00000001", { b: 2, a: 1 }, () => ++calls)).toBe(1);
    expect(calls).toBe(1);
  });

  it("409s when the same id comes with a different body", () => {
    const db = openDb(":memory:");
    idempotent(db, "req-00000002", { a: 1 }, () => "ok");
    expect(() => idempotent(db, "req-00000002", { a: 2 }, () => "ok")).toThrow(/different body/);
  });

  it("rejects malformed request ids", () => {
    const db = openDb(":memory:");
    expect(() => idempotent(db, "short", {}, () => 1)).toThrow(/requestId/);
  });

  it("stores nothing when the write throws", () => {
    const db = openDb(":memory:");
    expect(() => idempotent(db, "req-00000003", {}, () => { throw new Error("boom"); })).toThrow("boom");
    expect(idempotent(db, "req-00000003", {}, () => "second")).toBe("second");
  });
});

describe("workspaces", () => {
  let home: string;
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), "huntgtm-")); });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it("creates, reopens and lists isolated workspaces", () => {
    const me = createWorkspace("me", baseConfig, home);
    me.db.prepare("INSERT INTO accounts (id, name) VALUES ('x', 'Only in me')").run();
    const acme = createWorkspace("acme", { ...baseConfig, name: "Acme sales" }, home);
    expect(acme.db.prepare("SELECT count(*) AS n FROM accounts").get()).toEqual({ n: 0 });
    expect(listWorkspaces(home)).toEqual(["acme", "me"]);
    const again = openWorkspace("me", home);
    expect(again.config.timezone).toBe("Europe/Berlin");
    expect(again.db.prepare("SELECT count(*) AS n FROM accounts").get()).toEqual({ n: 1 });
  });

  it("refuses duplicates, bad slugs and path traversal", () => {
    createWorkspace("me", baseConfig, home);
    expect(() => createWorkspace("me", baseConfig, home)).toThrow(/exists/);
    for (const slug of ["../evil", "Me", "", "a/b", "x".repeat(41)]) {
      expect(() => createWorkspace(slug, baseConfig, home)).toThrow(/slug/);
    }
  });

  it("rejects invalid config", () => {
    expect(() => createWorkspace("bad", { name: "x" }, home)).toThrow();
  });

  it("turns config exclusions into suppressions", () => {
    const ws = createWorkspace("me", baseConfig, home);
    expect(suppressedReason(ws.db, { company: " former employer gmbh " })).toMatch(/exclusion/);
    expect(suppressedReason(ws.db, { email: "someone@Former-Employer.example" })).toMatch(/exclusion/);
    expect(suppressedReason(ws.db, { email: "someone@acme.de", company: "Acme" })).toBeNull();
  });
});

describe("suppression", () => {
  it("matches LinkedIn URL variants", () => {
    const db = openDb(":memory:");
    suppress(db, "linkedin", "https://www.linkedin.com/in/Jane-Doe/", "opt_out");
    expect(suppressedReason(db, { linkedinUrl: "linkedin.com/in/jane-doe?utm=x" })).toBe("opt_out");
    expect(suppressedReason(db, { linkedinUrl: "https://de.linkedin.com/in/jane-doe" })).toBe("opt_out");
    expect(suppressedReason(db, { linkedinUrl: "https://linkedin.com/in/john" })).toBeNull();
  });
});
