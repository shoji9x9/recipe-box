// scripts/orca-setup.sh と scripts/orca-open-issue.ts が、依存を入れ、紐付いた Issue を内蔵ブラウザのタブで開くこと（Issue #99）。
//
// mise・pnpm・orca は偽の CLI に差し替え、呼ばれた引数をログに残す。偽の mise は、exec -- の後のコマンドを実行する。
// Issue を開く処理は画面の補助なので、取得や表示に失敗しても 0 で終わることを確かめる。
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

/** ワークスペースの代わりのリポジトリ。HEAD は origin/main に入っている。scripts/orca-open-issue.ts はこのリポジトリのものを写す。 */
function makeWorkspace() {
  const root = mkdtempSync(join(tmpdir(), "orca-setup-"));
  roots.push(root);
  const ws = join(root, "ws");
  const bin = join(root, "bin");
  mkdirSync(join(ws, "scripts"), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(ws, "scripts", "orca-open-issue.ts"), readFileSync(join(scripts, "orca-open-issue.ts")));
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
  fakeCli(
    bin,
    "orca",
    'case "$1 $2" in\n  "reference list") printf \'%s\' "$FAKE_REFS"; exit "${FAKE_REFS_RC:-0}" ;;\n  "tab create") exit "${FAKE_TAB_RC:-0}" ;;\nesac',
  );
  return { root, ws, bin, log: join(root, "calls.log") };
}

type Workspace = ReturnType<typeof makeWorkspace>;

function refs(items: { provider: string; type: string; url: string }[]) {
  return JSON.stringify({ ok: true, result: { references: items } });
}

/** 呼び出しのログに、ISSUE_URL をタブで開いた行がそのままあるか。 */
function tabCreated(calls: string, fx: Workspace): boolean {
  return calls.split("\n").some((line) => line === `orca tab create --url ${ISSUE_URL} --worktree path:${fx.ws} --json`);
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
      FAKE_REFS: refs([{ provider: "github", type: "issue", url: ISSUE_URL }]),
      ...env,
    },
  });
  const calls = existsSync(fx.log) ? readFileSync(fx.log, "utf8") : "";
  return { ...res, out: `${res.stdout}${res.stderr}`, calls };
}

test("依存を入れ、紐付いた Issue をタブで開く", () => {
  const fx = makeWorkspace();
  const res = run(fx);
  assert.equal(res.status, 0, res.out);
  assert.match(res.calls, /^mise trust$/m);
  assert.match(res.calls, /^mise install$/m);
  assert.match(res.calls, /^pnpm install --frozen-lockfile$/m);
  assert.ok(tabCreated(res.calls, fx), res.calls);
});

test("GitHub の Issue が無く PR だけが紐付いていれば、タブを開かない", () => {
  const fx = makeWorkspace();
  const res = run(fx, {
    FAKE_REFS: refs([{ provider: "github", type: "pr", url: "https://github.com/o/r/pull/3" }]),
  });
  assert.equal(res.status, 0, res.out);
  assert.doesNotMatch(res.calls, /tab create/);
});

test("GitHub の Issue のページでない URL は開かない", () => {
  const fx = makeWorkspace();
  const res = run(fx, {
    FAKE_REFS: refs([{ provider: "github", type: "issue", url: "file:///etc/passwd" }]),
  });
  assert.equal(res.status, 0, res.out);
  assert.doesNotMatch(res.calls, /tab create/);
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
])("%s なら、警告を出し、タブを開かずに 0 で終わる", (_name, env) => {
  const fx = makeWorkspace();
  const res = run(fx, env);
  assert.equal(res.status, 0, res.out);
  assert.match(res.stderr, /警告/);
  assert.doesNotMatch(res.calls, /tab create/);
});

test("タブを開けなくても、警告を出して 0 で終わる", () => {
  const fx = makeWorkspace();
  const res = run(fx, { FAKE_TAB_RC: "1" });
  assert.equal(res.status, 0, res.out);
  assert.ok(tabCreated(res.calls, fx), res.calls);
  assert.match(res.stderr, /タブで Issue を開けなかった/);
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
