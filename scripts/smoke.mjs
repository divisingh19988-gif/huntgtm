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
  core.createWorkspace("smoke", {
    name: "Smoke",
    offer: "test",
    personas: [{ name: "Founders", titles: ["Founder"] }],
  });
  const ws = core.openWorkspace("smoke");
  const migrations = ws.db.prepare("SELECT count(*) AS n FROM schema_migrations").get().n;
  if (migrations < 1) throw new Error("no migrations applied");
  if (!Array.isArray(signals.SOURCES) || signals.SOURCES.length < 9) throw new Error("job sources missing");
  console.log(`smoke ok: workspaces=${core.listWorkspaces()} migrations=${migrations} sources=${signals.SOURCES.length}`);
} finally {
  rmSync(home, { recursive: true, force: true });
}
