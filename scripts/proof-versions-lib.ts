// 証明に使うもの（Lean・Verus・vstd）の版がそろっているかの判定。mise run lint が scripts/check-proof-versions.ts から呼ぶ。

/** 版を書いているファイルの中身。 */
export type Sources = {
  /** proofs/mise.toml */
  miseToml: string;
  /** crates/redact/Cargo.toml */
  cargoToml: string;
  /** proofs/redact/lean/lean-toolchain */
  leanToolchain: string;
};

const DAY = 24 * 60 * 60 * 1000;

function find(text: string, pattern: RegExp, what: string): RegExpExecArray {
  const match = pattern.exec(text);
  if (match === null) {
    throw new Error(`${what}を読めません。書き方が変わっていないか確かめてください`);
  }
  return match;
}

function date(match: RegExpExecArray): number {
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** 食い違いの説明。そろっていれば空。版を読めなければ、黙って通さずに例外にする。 */
export function versionProblems({ miseToml, cargoToml, leanToolchain }: Sources): string[] {
  const problems: string[] = [];

  const lean = find(miseToml, /^lean = "([^"]+)"/m, "proofs/mise.toml の lean の版")[1];
  if (leanToolchain.trim() !== `leanprover/lean4:v${lean}`) {
    problems.push(`Lean の版が違います: proofs/mise.toml は ${lean}、lean-toolchain は ${leanToolchain.trim()}`);
  }

  // Verus の Release に入っている vstd は、日付が Verus と同じか、1 日前である（例: Verus 2026.11.02 の vstd は 2026-11-01）。
  // Release は 1 週間ほど空くので、隣の Release のものとは取り違えない。
  const verus = find(miseToml, /^"github:verus-lang\/verus" = \{ version = "0\.(\d{4})\.(\d{2})\.(\d{2})\.[0-9a-f]+"/m, "proofs/mise.toml の Verus の版");
  // `=` で 1 つの版に固定していることも、ここで確かめる。
  const vstd = find(cargoToml, /^vstd = \{ version = "=0\.0\.0-(\d{4})-(\d{2})-(\d{2})-\d{4}"/m, "crates/redact/Cargo.toml の vstd の版（= で固定したもの）");
  const days = (date(verus) - date(vstd)) / DAY;
  if (days !== 0 && days !== 1) {
    problems.push(
      `Verus と vstd の版が合っていません: Verus は ${verus.slice(1).join("-")}、vstd は ${vstd.slice(1).join("-")}。一緒に上げてください（docs/development.md の「放っておくと古くなるもの」）`,
    );
  }
  return problems;
}
