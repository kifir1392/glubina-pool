import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../scripts/publish.mjs", import.meta.url));

for (const [scenario, args] of [
  ["without the production flag", []],
  ["with the flag but without a terminal", ["--publish-production"]],
]) {
  test(`publish refuses to run ${scenario}`, () => {
    // The child can read the script, but cannot read credentials or launch upload tools.
    const result = spawnSync(process.execPath, [
      "--permission",
      `--allow-fs-read=${script}`,
      script,
      ...args,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 5000 });

    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /--publish-production в интерактивном терминале/);
  });
}
