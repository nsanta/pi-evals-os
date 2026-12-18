import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  checkExpContract,
  EXP_MIN_VERSION,
  expContractFor,
  parseSemver,
  resolveExpPackage,
  versionAtLeast,
} from "../templates/evals/lib/exp.ts";
import { Refused } from "../templates/evals/lib/types.ts";
import { tempDir } from "./helpers.mjs";

function installFakeExp(root, version, help = "pi-evals exp --suite <suite.json> --trials k\n") {
  const pkgDir = join(root, "node_modules", "pi-evals");
  mkdirSync(join(pkgDir, "bin"), { recursive: true });
  writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ name: "pi-evals", version, bin: { "pi-evals": "bin/exp.mjs" } }));
  const bin = join(pkgDir, "bin", "exp.mjs");
  writeFileSync(bin, `#!/usr/bin/env node\nconsole.log(${JSON.stringify(help)});\n`, { mode: 0o755 });
  return { pkgDir, bin };
}

test("semver comparison enforces the 0.14.0 floor", () => {
  assert.equal(EXP_MIN_VERSION, "0.14.0");
  assert.deepEqual(parseSemver("v0.14.0"), [0, 14, 0]);
  assert.equal(versionAtLeast("0.14.0", "0.14.0"), true);
  assert.equal(versionAtLeast("0.14.1", "0.14.0"), true);
  assert.equal(versionAtLeast("0.15.0", "0.14.0"), true);
  assert.equal(versionAtLeast("0.13.9", "0.14.0"), false);
  assert.throws(() => parseSemver("nope"), Refused);
});

test("expContracFor is null when absent and fails loud on version or CLI drift", () => {
  const empty = tempDir();
  writeFileSync(join(empty, "package.json"), '{"name":"demo"}');
  assert.equal(resolveExpPackage(empty), null);
  assert.equal(expContractFor(empty), null);

  const old = tempDir();
  writeFileSync(join(old, "package.json"), '{"name":"demo"}');
  installFakeExp(old, "0.13.0");
  assert.throws(() => expContractFor(old), /older than the minimum 0\.14\.0/);

  const good = tempDir();
  writeFileSync(join(good, "package.json"), '{"name":"demo"}');
  const fake = installFakeExp(good, "0.14.2");
  const pkg = resolveExpPackage(good);
  assert.equal(pkg.binPath, fake.bin);
  const contract = expContractFor(good);
  assert.equal(contract.version, "0.14.2");
  assert.match(contract.help, /--suite/);

  assert.throws(() => checkExpContract({ pkg, help: "unrelated cli" }), /contract drift/);
  assert.throws(() => checkExpContract({ pkg, help: "exp only" }), /names neither suite nor task/);
});
