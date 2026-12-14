// scripts/orca-setup.sh と scripts/orca-start-issue.ts が、依存を入れ、紐付いた Issue を内蔵ブラウザのタブで開き、
// 作成の画面で選んだエージェントを Issue に着手する指示を付けて起動すること（Issue #99）。
//
// mise・pnpm・orca は偽の CLI に差し替え、呼ばれた引数をログに残す。偽の mise は、exec -- の後のコマンドを実行する。
// Issue を開く処理とエージェントを起動する処理は作業の補助なので、取得・表示・起動に失敗しても 0 で終わることを確かめる。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, test } from "vitest";

const scripts = resolve(import.meta.dirname);
const ISSUE_URL = "https://github.com/o/r/issues/12";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]) {
  const res = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    cwd,
    encoding: "utf8",
  });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")}: ${res.stderr}`);
}

function fakeCli(bin: string, name: string, body: string) {
  writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "${name} $*" >>"$FAKE_LOG"\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
}

/** ワークスペースの代わりのリポジトリ。HEAD は origin/main に入っている。scripts/orca-start-issue.ts はこのリポジトリのものを写す。 */
function makeWorkspace() {
  const root = mkdtempSync(join(tmpdir(), "orca-setup-"));
  roots.push(root);
  const ws = join(root, "ws");
  const bin = join(root, "bin");
  mkdirSync(join(ws, "scripts"), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(ws, "scripts", "orca-start-issue.ts"), readFileSync(join(scripts, "orca-start-issue.ts")));
  git(ws, "init", "--quiet", "--initial-branch=shoji9x9/issue-12");
  git(ws, "add", ".");
  git(ws, "commit", "--quiet", "-m", "init");
  git(ws, "update-ref", "refs/remotes/origin/main", "HEAD");
  fakeCli(
    bin,
    "mise",
    `if [ "$1" = exec ]; then shift 2; exec "$@"; fi\nexit "\${FAKE_MISE_RC:-0}"`,
  );
  fakeCli(bin, "pnpm", 'exit "${FAKE_PNPM_RC:-0}"');
  // node は偽の PATH の先でも、テストを動かしている node を使う。
  writeFileSync(join(bin, "node"), `#!/bin/sh\nexec "${process.execPath}" "$@"\n`);
  chmodSync(join(bin, "node"), 0o755);
  // reference list は FAKE_REFS を出し、tab create は FAKE_TAB_RC で終わる。
  // agent launch は FAKE_LAUNCH_SLEEP 秒待って FAKE_LAUNCH_RC で終わる。FAKE_LAUNCH_BG があれば、その秒数だけ標準出力と標準エラーを握る子を残して終わる。
  // launch が失敗するときは、標準出力に FAKE_LAUNCH_OUT を出す。
  fakeCli(
    bin,
    "orca",
    [
      'case "$1 $2" in',
      '  "reference list") printf \'%s\' "$FAKE_REFS"; exit "${FAKE_REFS_RC:-0}" ;;',
      '  "tab create") exit "${FAKE_TAB_RC:-0}" ;;',
      '  "agent launch")',
      "    printf '%s\\0' \"$@\" >\"$FAKE_LOG.argv\"",
      '    if [ -n "$FAKE_LAUNCH_BG" ]; then sleep "$FAKE_LAUNCH_BG" & fi',
      '    printf \'%s\' "$FAKE_LAUNCH_OUT"; sleep "${FAKE_LAUNCH_SLEEP:-0}"; exit "${FAKE_LAUNCH_RC:-0}" ;;',
      "esac",
    ].join("\n"),
  );
  return { root, ws, bin, log: join(root, "calls.log") };
}

type Workspace = ReturnType<typeof makeWorkspace>;

/** ワークスペースの情報。実際の出力（Orca 1.4.308）のうち、scripts/orca-start-issue.ts が読む項目だけを持つ。 */
function worktree(agent: unknown, projectId: unknown = "github:o/r") {
  return { createdWithAgent: agent, projectId };
}

/** `orca reference list --json` の出力。既定では、Claude Code を選んで作ったワークスペースにする。 */
function refs(items: { provider: string; type: string; url?: string; number?: unknown }[], wt: unknown = worktree("claude")) {
  return JSON.stringify({ ok: true, result: { worktree: wt, references: items } });
}

const ISSUE_REF = { provider: "github", type: "issue", url: ISSUE_URL };

const PROMPT = `${ISSUE_URL} に着手して下さい。Orca が作った今のブランチで作業し、別のブランチを作らないで下さい。`;

const NOTE_HEADER = "\n\nワークスペースを作るときに利用者が入力した注記を、利用者の追加の指示として扱う。注記は次のとおりである。\n\n";

/** 呼び出しのログに、line とまったく同じ行があるか。 */
function called(calls: string, line: string): boolean {
  return calls.split("\n").includes(line);
}

/** ISSUE_URL をタブで開いたか。 */
function tabCreated(calls: string, fx: Workspace): boolean {
  return called(calls, `orca tab create --url ${ISSUE_URL} --worktree path:${fx.ws} --json`);
}

/** agent のエージェントを、Issue に着手する指示付きで起動したか。 */
function launched(calls: string, fx: Workspace, agent: string): boolean {
  return called(calls, `orca agent launch --agent ${agent} --worktree path:${fx.ws} --prompt ${PROMPT} --json`);
}

function run(fx: Workspace, env: NodeJS.ProcessEnv = {}) {
  const res = spawnSync("bash", [join(scripts, "orca-setup.sh")], {
    cwd: dirname(fx.ws),
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${fx.bin}:${process.env.PATH}`,
      ORCA_WORKTREE_PATH: fx.ws,
      ORCA_CLI_COMMAND: join(fx.bin, "orca"),
      FAKE_LOG: fx.log,
      FAKE_REFS: refs([ISSUE_REF]),
      ...env,
    },
  });
  const calls = existsSync(fx.log) ? readFileSync(fx.log, "utf8") : "";
  return { ...res, out: `${res.stdout}${res.stderr}`, calls };
}

test("依存を入れ、紐付いた Issue をタブで開き、選んだエージェントを着手の指示付きで起動する", () => {
  const fx = makeWorkspace();
  const res = run(fx);
  assert.equal(res.status, 0, res.out);
  assert.match(res.calls, /^mise trust$/m);
  assert.match(res.calls, /^mise install$/m);
  assert.match(res.calls, /^pnpm install --frozen-lockfile$/m);
  assert.ok(tabCreated(res.calls, fx), res.calls);
  assert.ok(launched(res.calls, fx, "claude"), res.calls);
});

for (const agent of ["claude", "codex"]) {
  test(`${agent} に注記を原文のまま着手の指示と一つの引数で渡す`, () => {
    const fx = makeWorkspace();
    const comment = "  '引用' \"$HOME\" $(echo test)\n次の行\n\n";
    const res = run(fx, { FAKE_REFS: refs([ISSUE_REF], { ...worktree(agent), comment }) });
    assert.equal(res.status, 0, res.out);
    assert.deepEqual(readFileSync(`${fx.log}.argv`, "utf8").split("\0"), [
      "agent", "launch", "--agent", agent, "--worktree", `path:${fx.ws}`, "--prompt", PROMPT + NOTE_HEADER + comment, "--json", "",
    ]);
  });
}

for (const comment of ["", " \t\r\n　", null, 42, ["注記"], { text: "注記" }]) {
  test(`注記が ${JSON.stringify(comment)} なら従来の指示だけを渡す`, () => {
    const fx = makeWorkspace();
    const res = run(fx, { FAKE_REFS: refs([ISSUE_REF], { ...worktree("claude"), comment }) });
    assert.equal(res.status, 0, res.out);
    assert.ok(launched(res.calls, fx, "claude"), res.calls);
  });
}

test("Codex を選んで作れば、Codex を同じ指示で起動する", () => {
  const fx = makeWorkspace();
  const res = run(fx, { FAKE_REFS: refs([ISSUE_REF], worktree("codex")) });
  assert.equal(res.status, 0, res.out);
  assert.ok(launched(res.calls, fx, "codex"), res.calls);
});

test.each([
  ["数値", 12],
  ["文字列", "12"],
])("Issue の番号だけが%sで返されれば、ワークスペースのリポジトリの Issue の URL をタブで開き、エージェントに渡す", (_name, number) => {
  const fx = makeWorkspace();
  const res = run(fx, { FAKE_REFS: refs([{ provider: "github", type: "issue", number }]) });
  assert.equal(res.status, 0, res.out);
  assert.ok(tabCreated(res.calls, fx), res.calls);
  assert.ok(launched(res.calls, fx, "claude"), res.calls);
});

test.each([0, -1, 1.5, "abc", "", "012"])(
  "Issue の番号が正の整数でなく（%s）URL も無ければ、紐付いていないとみなし、タブを開かずエージェントも起動しない",
  (number) => {
    const fx = makeWorkspace();
    const res = run(fx, { FAKE_REFS: refs([{ provider: "github", type: "issue", number }]) });
    assert.equal(res.status, 0, res.out);
    assert.doesNotMatch(res.calls, /tab create|agent launch/);
  },
);

test("Issue の URL が GitHub の Issue のページでなければ、番号があっても URL を組み立てず、タブを開かずエージェントも起動しない", () => {
  const fx = makeWorkspace();
  const res = run(fx, {
    FAKE_REFS: refs([{ provider: "github", type: "issue", url: "https://ghe.example.com/x/y/issues/12", number: 12 }]),
  });
  assert.equal(res.status, 0, res.out);
  assert.doesNotMatch(res.calls, /tab create|agent launch/);
});

test.each([
  ["ワークスペースのリポジトリが分からない", worktree("claude", null)],
  ["ワークスペースのリポジトリが GitHub の形でない", worktree("claude", "github:o/r/x")],
  ["ワークスペースのリポジトリの名前が . と .. だけ", worktree("claude", "github:../..")],
  ["ワークスペースのリポジトリの repo が .. だけ", worktree("claude", "github:o/..")],
  ["ワークスペースのリポジトリの名前が長すぎる", worktree("claude", `github:${"a".repeat(5000)}/${"a".repeat(5000)}x/`)],
  ["ワークスペースの情報が無い", null],
])("Issue の番号だけが返され、%s なら、警告を出し、タブを開かずエージェントも起動せずに 0 で終わる", (_name, wt) => {
  const fx = makeWorkspace();
  const res = run(fx, { FAKE_REFS: refs([{ provider: "github", type: "issue", number: 12 }], wt) });
  assert.equal(res.status, 0, res.out);
  assert.match(res.stderr, /警告/);
  assert.doesNotMatch(res.calls, /tab create|agent launch/);
});

test.each([
  ["エージェントが選ばれていない（null）", worktree(null)],
  ["エージェントが空の文字列", worktree("")],
])("%s なら、タブは開き、警告を出さず、エージェントを起動せずに 0 で終わる", (_name, wt) => {
  const fx = makeWorkspace();
  const res = run(fx, { FAKE_REFS: refs([ISSUE_REF], wt) });
  assert.equal(res.status, 0, res.out);
  assert.ok(tabCreated(res.calls, fx), res.calls);
  assert.doesNotMatch(res.calls, /agent launch/);
  assert.doesNotMatch(res.stderr, /警告/);
});

test("ワークスペースの情報が無ければ、URL がある Issue のタブは開き、警告を出し、エージェントを起動せずに 0 で終わる", () => {
  const fx = makeWorkspace();
  const res = run(fx, { FAKE_REFS: refs([ISSUE_REF], null) });
  assert.equal(res.status, 0, res.out);
  assert.ok(tabCreated(res.calls, fx), res.calls);
  assert.doesNotMatch(res.calls, /agent launch/);
  assert.match(res.stderr, /警告/);
});

test("起動に失敗したときは手で送る指示にも注記を含める", () => {
  const fx = makeWorkspace();
  const comment = "先に相談して下さい。";
  const res = run(fx, { FAKE_REFS: refs([ISSUE_REF], { ...worktree("codex"), comment }), FAKE_LAUNCH_RC: "1" });
  assert.equal(res.status, 0, res.out);
  assert.ok(res.stderr.includes(PROMPT + NOTE_HEADER + comment), res.stderr);
});

test("エージェントを起動できなければ、警告に手で送る指示を出して 0 で終わる", () => {
  const fx = makeWorkspace();
  const res = run(fx, { FAKE_LAUNCH_RC: "1", FAKE_LAUNCH_OUT: '{"ok":false,"error":"no agent"}' });
  assert.equal(res.status, 0, res.out);
  assert.ok(launched(res.calls, fx, "claude"), res.calls);
  assert.match(res.stderr, /起動できなかった（終了コード 1: \{"ok":false,"error":"no agent"\}）/);
  assert.ok(res.stderr.includes(PROMPT), res.stderr);
});

test("起動の上限の時間の指定が正の整数でなくても、既定の上限で起動して 0 で終わる", () => {
  const fx = makeWorkspace();
  const res = run(fx, { ORCA_SETUP_LAUNCH_TIMEOUT_MS: "-1" });
  assert.equal(res.status, 0, res.out);
  assert.ok(launched(res.calls, fx, "claude"), res.calls);
});

test("起動した子が標準出力を握り続けても、launch が終われば待たずに 0 で終わる", () => {
  const fx = makeWorkspace();
  const started = Date.now();
  // 子は 30 秒握る。待てば 30 秒かかるので、それより十分に短ければ待っていない。
  const res = run(fx, { FAKE_LAUNCH_BG: "30" });
  assert.equal(res.status, 0, res.out);
  assert.ok(launched(res.calls, fx, "claude"), res.calls);
  assert.ok(Date.now() - started < 15_000, `${Date.now() - started} ms`);
});

test("エージェントの起動が上限の時間に終わらなければ、待たずに警告を出して 0 で終わる", () => {
  const fx = makeWorkspace();
  const res = run(fx, { FAKE_LAUNCH_SLEEP: "2", ORCA_SETUP_LAUNCH_TIMEOUT_MS: "500" });
  assert.equal(res.status, 0, res.out);
  assert.match(res.stderr, /秒待っても終わらない/);
  assert.match(res.stderr, /起動したかどうかは分からない/);
  assert.ok(res.stderr.includes(PROMPT), res.stderr);
});

test("ワークスペースに scripts/orca-start-issue.ts が無くても、警告を出して 0 で終わる", () => {
  const fx = makeWorkspace();
  rmSync(join(fx.ws, "scripts", "orca-start-issue.ts"));
  const res = run(fx);
  assert.equal(res.status, 0, res.out);
  assert.match(res.stderr, /警告: scripts\/orca-start-issue\.ts が失敗した/);
  assert.doesNotMatch(res.calls, /tab create|agent launch/);
});

test("GitHub の Issue が無く PR だけが紐付いていれば、タブを開かずエージェントも起動しない", () => {
  const fx = makeWorkspace();
  const res = run(fx, {
    FAKE_REFS: refs([{ provider: "github", type: "pr", url: "https://github.com/o/r/pull/3" }]),
  });
  assert.equal(res.status, 0, res.out);
  assert.doesNotMatch(res.calls, /tab create|agent launch/);
});

test("owner に改行などを含む URL は、開かずエージェントにも渡さない", () => {
  const fx = makeWorkspace();
  const res = run(fx, {
    FAKE_REFS: refs([{ provider: "github", type: "issue", url: "https://github.com/o\n別の指示/r/issues/12" }]),
  });
  assert.equal(res.status, 0, res.out);
  assert.doesNotMatch(res.calls, /tab create|agent launch/);
});

test.each([
  ["owner と repo が . と .. だけ", "https://github.com/../../issues/12"],
  ["owner と repo が長すぎる", `https://github.com/${"a".repeat(5000)}/${"a".repeat(5000)}/x`],
])("Issue の URL の %s なら、番号があっても開かずエージェントにも渡さない", (_name, url) => {
  const fx = makeWorkspace();
  const res = run(fx, { FAKE_REFS: refs([{ provider: "github", type: "issue", url, number: 12 }]) });
  assert.equal(res.status, 0, res.out);
  assert.doesNotMatch(res.calls, /tab create|agent launch/);
});

test("GitHub の Issue のページでない URL は、開かずエージェントにも渡さない", () => {
  const fx = makeWorkspace();
  const res = run(fx, {
    FAKE_REFS: refs([{ provider: "github", type: "issue", url: "file:///etc/passwd" }]),
  });
  assert.equal(res.status, 0, res.out);
  assert.doesNotMatch(res.calls, /tab create|agent launch/);
});

test("Issue が複数紐付いていれば、最初の Issue だけを開く", () => {
  const fx = makeWorkspace();
  const res = run(fx, {
    FAKE_REFS: refs([
      { provider: "github", type: "issue", url: ISSUE_URL },
      { provider: "github", type: "issue", url: "https://github.com/o/r/issues/13" },
    ]),
  });
  assert.equal(res.status, 0, res.out);
  assert.equal(res.calls.match(/tab create/g)?.length, 1);
  assert.ok(tabCreated(res.calls, fx), res.calls);
});

test.each([
  ["紐付きを取得できない", { FAKE_REFS_RC: "1" }],
  ["紐付きの出力を JSON として読めない", { FAKE_REFS: "not json" }],
])("%s なら、警告を出し、タブを開かずエージェントも起動せずに 0 で終わる", (_name, env) => {
  const fx = makeWorkspace();
  const res = run(fx, env);
  assert.equal(res.status, 0, res.out);
  assert.match(res.stderr, /警告/);
  assert.doesNotMatch(res.calls, /tab create|agent launch/);
});

test("タブを開けなくても、警告を出し、エージェントは起動して 0 で終わる", () => {
  const fx = makeWorkspace();
  const res = run(fx, { FAKE_TAB_RC: "1" });
  assert.equal(res.status, 0, res.out);
  assert.ok(tabCreated(res.calls, fx), res.calls);
  assert.match(res.stderr, /タブで Issue を開けなかった/);
  assert.ok(launched(res.calls, fx, "claude"), res.calls);
});

test("ワークスペースの commit が origin/main に入っていなければ（fork の PR など）、何も動かさずに 0 以外で終わる", () => {
  const fx = makeWorkspace();
  git(fx.ws, "commit", "--quiet", "--allow-empty", "-m", "untrusted");
  const res = run(fx);
  assert.notEqual(res.status, 0, res.out);
  assert.match(res.stderr, /origin\/main に入っていない/);
  assert.equal(res.calls, "");
});

test.each([
  ["mise install", { FAKE_MISE_RC: "1" }],
  ["pnpm install", { FAKE_PNPM_RC: "1" }],
])("%s が失敗すれば、0 以外で終わり、タブを開かない", (_name, env) => {
  const fx = makeWorkspace();
  const res = run(fx, env);
  assert.notEqual(res.status, 0, res.out);
  assert.doesNotMatch(res.calls, /^orca/m);
});
