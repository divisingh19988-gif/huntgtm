// Runs the packages under plain Node (no bundler) so runtime-only breakage
// that vitest hides, like extensionless imports or non-erasable TS, fails CI.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "huntgtm-smoke-"));
process.env.HUNTGTM_HOME = home;
try {
  const core = await import("../packages/core/src/index.ts");
  const signals = await import("../packages/signals/src/index.ts");
  const score = await import("../packages/score/src/index.ts");
  core.createWorkspace("smoke", {
    name: "Smoke",
    offer: "test",
    personas: [{ name: "Founders", titles: ["Founder"] }],
  });
  const ws = core.openWorkspace("smoke");
  const writer = await import("../packages/writer/src/index.ts");
  const t = writer.templateDraft({ channel: "email", step: "first", language: "de", person: { name: "Jana Berg" }, company: "Smoke GmbH", signal: { type: "hiring", summary: "Smoke GmbH sucht eine GTM Engineer", evidenceUrl: "x" }, offer: "GTM-Systeme", sender: { name: "S" } });
  if (!t.body.includes("Smoke GmbH")) throw new Error("writer smoke failed");
  const cli = await import("../apps/cli/src/cli.ts");
  const out = [];
  if ((await cli.main(["list"], { out: (l) => out.push(l), err: () => {}, home })) !== 0 || out[0] !== "smoke") throw new Error(`cli smoke failed: ${out}`);
  const migrations = ws.db.prepare("SELECT count(*) AS n FROM schema_migrations").get().n;
  if (migrations < 1) throw new Error("no migrations applied");
  if (!Array.isArray(signals.SOURCES) || signals.SOURCES.length < 9) throw new Error("job sources missing");
  const r = score.scoreCandidate(
    { person: { title: "Founder" }, account: { name: "Smoke GmbH" }, signals: [{ type: "hiring", strength: 0.9, observedAt: new Date().toISOString() }] },
    ws.config,
  );
  if (r.tier !== "hot") throw new Error(`score smoke expected hot, got ${r.tier} ${r.score}`);
  console.log(`smoke ok: score=${r.score}`);
  console.log(`smoke ok: workspaces=${core.listWorkspaces()} migrations=${migrations} sources=${signals.SOURCES.length}`);
} finally {
  rmSync(home, { recursive: true, force: true });
}
