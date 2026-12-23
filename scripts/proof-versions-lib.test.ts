// scripts/proof-versions-lib.ts の単体テスト（mise run test の vitest で実行する）。
import { describe, expect, test } from "vitest";
import { versionProblems } from "./proof-versions-lib.ts";

function sources({ lean = "4.37.0", toolchain = "4.37.0", verus = "0.2026.12.13.c2ee748", vstd = "=0.0.0-2026-12-13-1030" } = {}) {
  return {
    miseToml: `[tools]\nlean = "${lean}"\n"github:verus-lang/verus" = { version = "${verus}", version_prefix = "release/" }\n`,
    cargoToml: `[dependencies]\nvstd = { version = "${vstd}", default-features = false }\n`,
    leanToolchain: `leanprover/lean4:v${toolchain}\n`,
  };
}

describe("versionProblems", () => {
  test("そろっていれば、問題は無い", () => {
    expect(versionProblems(sources())).toEqual([]);
  });

  test("vstd の日付が 1 日前の Release も、そろっているとみなす", () => {
    expect(versionProblems(sources({ verus: "0.2026.11.02.8bf68ee", vstd: "=0.0.0-2026-11-01-0251" }))).toEqual([]);
  });

  test.each([
    ["vstd だけを上げる", { vstd: "=0.0.0-2026-12-20-0236" }],
    ["Verus だけを上げる", { verus: "0.2026.12.20.7c69201" }],
    ["vstd の日付が Verus より 1 日新しい", { vstd: "=0.0.0-2026-12-14-0000" }],
  ])("%sと、失敗する", (_, versions) => {
    expect(versionProblems(sources(versions))).toEqual([expect.stringContaining("Verus と vstd の版が合っていません")]);
  });

  test("Lean の片方だけを上げたら、失敗する", () => {
    expect(versionProblems(sources({ lean: "4.37.1" }))).toEqual([expect.stringContaining("Lean の版が違います")]);
  });

  test("vstd を = で固定していなければ、失敗する", () => {
    expect(() => versionProblems(sources({ vstd: "0.0.0-2026-12-13-1030" }))).toThrow("vstd の版");
  });
});
