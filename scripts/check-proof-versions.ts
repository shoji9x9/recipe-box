#!/usr/bin/env node
// 証明に使うもの（Lean・Verus・vstd）の版がそろっているかを確かめる（mise run lint）。違えば終了コード 1 で止まる。
// 片方だけを上げたときに気づくため。判定は scripts/proof-versions-lib.ts。
//
// 使い方: node scripts/check-proof-versions.ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { versionProblems } from "./proof-versions-lib.ts";

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

const problems = versionProblems({
  miseToml: read("proofs/mise.toml"),
  cargoToml: read("crates/redact/Cargo.toml"),
  leanToolchain: read("proofs/redact/lean/lean-toolchain"),
});
for (const problem of problems) {
  console.error(problem);
}
if (problems.length > 0) {
  process.exit(1);
}
console.log("証明に使うもの（Lean・Verus・vstd）の版はそろっています");
