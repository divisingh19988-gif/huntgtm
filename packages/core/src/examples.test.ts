import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { WorkspaceConfigSchema } from "./workspace.ts";

// The example configs in the docs must always be valid.
const dir = fileURLToPath(new URL("../../../examples/workspaces", import.meta.url));

describe("example workspace configs", () => {
  const files = readdirSync(dir).filter((f) => f.endsWith(".yml"));
  it("exist", () => expect(files.length).toBeGreaterThanOrEqual(2));
  for (const f of files) {
    it(`${f} is valid`, () => {
      const res = WorkspaceConfigSchema.safeParse(parse(readFileSync(join(dir, f), "utf8")));
      expect(res.error?.issues ?? []).toEqual([]);
    });
  }
});
