// scripts/orca-archive.ts が、squash で merge した PR のブランチだけを local と remote から消し、それ以外を残すこと（Issue #99）。
//
// fixture は、使い捨ての bare リポジトリを origin にしたクローンである。gh は偽の CLI に差し替え、PR の一覧を環境変数で渡す。
// GitHub と同じく、PR の head を origin の refs/pull/<番号>/head に置き、squash した commit を origin の main に push する。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, test } from "vitest";

const scripts = resolve(import.meta.dirname);
const BRANCH = "shoji9x9/issue-12";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  const res = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    cwd,
    encoding: "utf8",
  });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")}: ${res.stderr}`);
  return res.stdout.trim();
}

function commitFile(repo: string, name: string) {
  writeFileSync(join(repo, name), `${name}\n`);
  git(repo, "add", name);
  git(repo, "commit", "--quiet", "-m", name);
}

/** origin（bare）と、main と BRANCH を push したクローン。BRANCH を checkout している。 */
function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), "orca-archive-"));
  roots.push(root);
  const origin = join(root, "origin.git");
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  mkdirSync(bin);
  git(root, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  git(root, "clone", "--quiet", origin, repo);
  git(repo, "checkout", "--quiet", "-b", "main");
  commitFile(repo, "a.txt");
  git(repo, "push", "--quiet", "origin", "main");
  git(repo, "checkout", "--quiet", "-b", BRANCH);
  commitFile(repo, "b.txt");
  commitFile(repo, "c.txt");
  git(repo, "push", "--quiet", "origin", BRANCH);
  // 偽の gh。PR の一覧は FAKE_GH_PRS で、終了コードは FAKE_GH_RC で決める。
  writeFileSync(
    join(bin, "gh"),
    '#!/bin/sh\necho "$*" >>"$FAKE_GH_LOG"\nprintf \'%s\' "$FAKE_GH_PRS"\nexit "${FAKE_GH_RC:-0}"\n',
  );
  chmodSync(join(bin, "gh"), 0o755);
  return { root, origin, repo, bin };
}

type Repo = ReturnType<typeof makeRepo>;

/** BRANCH を PR #number として、origin の main に squash で取り込む（GitHub の squash merge と同じ形）。PR の head を返す。 */
function squashIntoOriginMain(fx: Repo, number = 7): string {
  const head = git(fx.repo, "rev-parse", BRANCH);
  git(fx.repo, "push", "--quiet", "origin", `${head}:refs/pull/${number}/head`);
  const other = join(fx.root, `squash-${number}`);
  git(fx.root, "clone", "--quiet", fx.origin, other);
  git(other, "merge", "--quiet", "--squash", `origin/${BRANCH}`);
  git(other, "commit", "--quiet", "-m", `squash (#${number})`);
  git(other, "push", "--quiet", "origin", "main");
  return head;
}

function pr(state: string, headRefOid: string, extra: Record<string, unknown> = {}) {
  return { number: 7, state, headRefName: BRANCH, headRefOid, isCrossRepository: false, ...extra };
}

function run(fx: Repo, prs: unknown[], env: NodeJS.ProcessEnv = {}) {
  const res = spawnSync(process.execPath, [join(scripts, "orca-archive.ts")], {
    cwd: fx.root,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${fx.bin}:${process.env.PATH}`,
      ORCA_WORKTREE_PATH: fx.repo,
      // Orca の中でテストを実行しても、Orca の primary checkout と比べないようにする。
      ORCA_ROOT_PATH: "",
      FAKE_GH_PRS: JSON.stringify(prs),
      FAKE_GH_LOG: join(fx.root, "gh.log"),
      ...env,
    },
  });
  return { ...res, out: `${res.stdout}${res.stderr}` };
}

function localBranches(repo: string): string[] {
  return git(repo, "branch", "--format=%(refname:short)").split("\n").filter(Boolean);
}

function remoteHas(fx: Repo, branch: string): boolean {
  return git(fx.origin, "branch", "--format=%(refname:short)").split("\n").includes(branch);
}

/** BRANCH をもう 1 つの worktree にも checkout する。git worktree add は checkout 済みのブランチを断るので、--force を付ける（Issue #101）。 */
function addOtherWorktree(fx: Repo): string {
  const other = join(fx.root, "other");
  git(fx.repo, "worktree", "add", "--quiet", "--force", other, BRANCH);
  return other;
}

function assertKept(fx: Repo) {
  assert.ok(localBranches(fx.repo).includes(BRANCH), "local のブランチが残る");
  assert.ok(remoteHas(fx, BRANCH), "remote のブランチが残る");
}

test("squash で merge 済みの PR に今の commit が入っていれば、local と remote のブランチを消す", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  const res = run(fx, [pr("MERGED", head)]);
  assert.equal(res.status, 0, res.out);
  assert.ok(!localBranches(fx.repo).includes(BRANCH));
  assert.ok(!remoteHas(fx, BRANCH));
  assert.equal(git(fx.repo, "rev-parse", "HEAD"), head);
});

test("ほかの worktree も同じブランチを checkout していれば、local と remote のブランチを残して 0 で終わる", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  const other = addOtherWorktree(fx);
  const res = run(fx, [pr("MERGED", head)]);
  assert.equal(res.status, 0, res.out);
  assert.match(res.out, /ほかの worktree も使っている/);
  assertKept(fx);
  assert.equal(git(fx.repo, "branch", "--show-current"), BRANCH, "detached HEAD にしない");
  assert.equal(git(other, "rev-parse", "HEAD"), head);
});

test("ほかの worktree が同じブランチを rebase の途中なら（detached と出ても）、ブランチを残して 0 で終わる", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  const other = addOtherWorktree(fx);
  // exec が失敗すると、rebase は最初の pick の後で止まり、worktree は detached になる。
  const rebase = spawnSync("git", ["rebase", "--exec", "false", "HEAD~1"], { cwd: other, encoding: "utf8" });
  assert.notEqual(rebase.status, 0, "rebase が途中で止まる");
  assert.equal(git(other, "branch", "--show-current"), "", "rebase の途中は detached になる");
  const res = run(fx, [pr("MERGED", head)]);
  assert.equal(res.status, 0, res.out);
  assert.match(res.out, /ほかの worktree も使っている/);
  assertKept(fx);
});

test("ほかの worktree が同じブランチを bisect の途中なら、ブランチを残して 0 で終わる", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  const other = addOtherWorktree(fx);
  git(other, "bisect", "start", "HEAD", "HEAD~2");
  const res = run(fx, [pr("MERGED", head)]);
  assert.equal(res.status, 0, res.out);
  assert.match(res.out, /ほかの worktree も使っている/);
  assertKept(fx);
});

test("ほかの worktree が同じブランチを rebase --apply の途中なら、ブランチを残して 0 で終わる", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  const other = addOtherWorktree(fx);
  // BRANCH の b.txt とぶつかる commit の上へ rebase --apply すると、衝突で止まり、rebase-apply/head-name が残る。
  git(other, "checkout", "--quiet", "--detach", "main");
  writeFileSync(join(other, "b.txt"), "conflict\n");
  git(other, "add", "b.txt");
  git(other, "commit", "--quiet", "-m", "conflict");
  const onto = git(other, "rev-parse", "HEAD");
  git(other, "checkout", "--quiet", "--ignore-other-worktrees", BRANCH);
  const rebase = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "rebase", "--apply", onto], {
    cwd: other,
    encoding: "utf8",
  });
  assert.notEqual(rebase.status, 0, "rebase が衝突で止まる");
  assert.ok(existsSync(join(git(other, "rev-parse", "--absolute-git-dir"), "rebase-apply", "head-name")));
  const res = run(fx, [pr("MERGED", head)]);
  assert.equal(res.status, 0, res.out);
  assert.match(res.out, /ほかの worktree も使っている/);
  assertKept(fx);
});

test("消すワークスペースが linked worktree で、main worktree も同じブランチを checkout していれば、ブランチを残す", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  const other = addOtherWorktree(fx);
  const res = run(fx, [pr("MERGED", head)], { ORCA_WORKTREE_PATH: other });
  assert.equal(res.status, 0, res.out);
  assert.match(res.out, /ほかの worktree も使っている/);
  assertKept(fx);
  assert.equal(git(other, "branch", "--show-current"), BRANCH, "detached HEAD にしない");
});

test("同じブランチを checkout した worktree のフォルダが消えていても、git dir が残っていればブランチを残す", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  rmSync(addOtherWorktree(fx), { recursive: true, force: true });
  const res = run(fx, [pr("MERGED", head)]);
  assert.equal(res.status, 0, res.out);
  assert.match(res.out, /ほかの worktree も使っている/);
  assertKept(fx);
});

test("同じブランチを checkout していない worktree があっても、ブランチを消す", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  git(fx.repo, "worktree", "add", "--quiet", "--detach", join(fx.root, "other"), head);
  const res = run(fx, [pr("MERGED", head)]);
  assert.equal(res.status, 0, res.out);
  assert.ok(!localBranches(fx.repo).includes(BRANCH));
  assert.ok(!remoteHas(fx, BRANCH));
});

test("remote のブランチを GitHub が既に消していれば、local だけを消して 0 で終わる", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  git(fx.repo, "push", "--quiet", "origin", "--delete", BRANCH);
  const res = run(fx, [pr("MERGED", head)]);
  assert.equal(res.status, 0, res.out);
  assert.match(res.out, /既に無い/);
  assert.ok(!localBranches(fx.repo).includes(BRANCH));
});

test("local が PR の head より古くても（GitHub の画面で commit を足したなど）、PR に入っているので消す", () => {
  const fx = makeRepo();
  const other = join(fx.root, "suggest");
  git(fx.root, "clone", "--quiet", "--branch", BRANCH, fx.origin, other);
  commitFile(other, "d.txt");
  git(other, "push", "--quiet", "origin", BRANCH);
  git(fx.repo, "fetch", "--quiet", "origin");
  const prHead = git(fx.repo, "rev-parse", `origin/${BRANCH}`);
  git(fx.repo, "push", "--quiet", "origin", `${prHead}:refs/pull/7/head`);
  git(fx.repo, "update-ref", "-d", `refs/remotes/origin/${BRANCH}`);
  const res = run(fx, [pr("MERGED", prHead)]);
  assert.equal(res.status, 0, res.out);
  assert.ok(!localBranches(fx.repo).includes(BRANCH));
  // remote は local と違う commit を指すので、remote は残す。
  assert.ok(remoteHas(fx, BRANCH));
});

test("merge の後に足した commit があれば、ブランチを残して 0 で終わる", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  commitFile(fx.repo, "late.txt");
  const res = run(fx, [pr("MERGED", head)]);
  assert.equal(res.status, 0, res.out);
  assert.match(res.out, /入っていない commit/);
  assertKept(fx);
});

test.each([
  ["PR が無い", (_head: string) => []],
  ["open の PR だけ", (head: string) => [pr("OPEN", head)]],
  ["closed の PR だけ", (head: string) => [pr("CLOSED", head)]],
  ["merge 済みと open の PR がある", (head: string) => [pr("MERGED", head), pr("OPEN", head, { number: 8 })]],
  [
    "merge 済みの PR は名前が前方一致する別のブランチ",
    (head: string) => [pr("MERGED", head, { headRefName: `${BRANCH}-2` })],
  ],
  ["merge 済みの PR は fork の同じ名前のブランチ", (head: string) => [pr("MERGED", head, { isCrossRepository: true })]],
])("%s なら、local と remote のブランチを残して 0 で終わる", (_name, prs) => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  const res = run(fx, prs(head));
  assert.equal(res.status, 0, res.out);
  assertKept(fx);
});

test("merge 済みでも、commit していない変更があれば、何も消さずに 0 以外で終わる", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  writeFileSync(join(fx.repo, "a.txt"), "changed\n");
  const res = run(fx, [pr("MERGED", head)]);
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /commit していない変更/);
  assertKept(fx);
});

test("PR の head を取得できなければ、何も消さずに 0 以外で終わる", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  const res = run(fx, [pr("MERGED", head, { number: 99 })]);
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /取得できない/);
  assertKept(fx);
});

test("PR の一覧を取得できなければ、何も消さずに 0 以外で終わる", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  const res = run(fx, [pr("MERGED", head)], { FAKE_GH_RC: "1" });
  assert.equal(res.status, 1, res.out);
  assertKept(fx);
});

test("remote のブランチを消せなければ、local のブランチも残して 0 以外で終わる", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  git(fx.origin, "config", "receive.denyDeletes", "true");
  const res = run(fx, [pr("MERGED", head)]);
  assert.notEqual(res.status, 0, res.out);
  assertKept(fx);
});

/** git を包み、サブコマンドが trigger のときに、実行の後で action（シェルの文）を実行する。エージェントが途中で変えた状態を作る。 */
function wrapGit(fx: Repo, trigger: string, action: string) {
  const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(
    join(fx.bin, "git"),
    `#!/bin/sh\n"${realGit}" "$@"\nrc=$?\nif [ "$1" = ${trigger} ]; then ${action.replaceAll("GIT", `"${realGit}"`)}; fi\nexit $rc\n`,
  );
  chmodSync(join(fx.bin, "git"), 0o755);
}

test.each([["merge-base"], ["ls-remote"]])(
  "%s の後にブランチへ commit されていれば、local のブランチを消さずに 0 以外で終わる",
  (trigger) => {
    const fx = makeRepo();
    const head = squashIntoOriginMain(fx);
    wrapGit(fx, trigger, "GIT -c user.name=t -c user.email=t@example.com commit --quiet --allow-empty -m late");
    const res = run(fx, [pr("MERGED", head)]);
    assert.notEqual(res.status, 0, res.out);
    assertKept(fx);
    assert.equal(git(fx.repo, "branch", "--show-current"), BRANCH);
    assert.equal(git(fx.repo, "log", "-1", "--format=%s", BRANCH), "late");
  },
);

test("ls-remote の後に commit していない変更が入れば、何も消さずに 0 以外で終わる", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  wrapGit(fx, "ls-remote", `printf 'late\\n' >"${join(fx.repo, "a.txt")}"`);
  const res = run(fx, [pr("MERGED", head)]);
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /commit していない変更/);
  assertKept(fx);
});

test("detached HEAD にした後にブランチが動かされれば、ブランチを checkout し直して 0 以外で終わる", () => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  wrapGit(fx, "checkout", `GIT branch --quiet -f ${BRANCH} HEAD~1 2>/dev/null`);
  const res = run(fx, [pr("MERGED", head)]);
  assert.equal(res.status, 1, res.out);
  assert.ok(localBranches(fx.repo).includes(BRANCH));
  assert.equal(git(fx.repo, "branch", "--show-current"), BRANCH);
});

test.each([
  ["別のブランチ（PR が無い）", (fx: Repo) => git(fx.repo, "checkout", "--quiet", "-b", "other")],
  ["detached HEAD", (fx: Repo) => git(fx.repo, "checkout", "--quiet", "--detach")],
])("%s なら、ブランチを残して 0 で終わる", (_name, setup) => {
  const fx = makeRepo();
  const head = squashIntoOriginMain(fx);
  setup(fx);
  const res = run(fx, [pr("MERGED", head, { headRefName: "unrelated" })]);
  assert.equal(res.status, 0, res.out);
  assertKept(fx);
});

/** fx.repo を primary checkout にし、.worktreeinclude で local.json を運んだワークスペース（BRANCH2）を作る。 */
const BRANCH2 = "shoji9x9/issue-13";
function makeWorktree(fx: Repo, copied: string) {
  git(fx.repo, "checkout", "--quiet", "main");
  writeFileSync(join(fx.repo, ".gitignore"), "local.json\n");
  writeFileSync(join(fx.repo, ".worktreeinclude"), "# comment\nlocal.json\n");
  git(fx.repo, "add", ".gitignore", ".worktreeinclude");
  git(fx.repo, "commit", "--quiet", "-m", "include");
  writeFileSync(join(fx.repo, "local.json"), "original\n");
  const wt = join(fx.root, "wt");
  git(fx.repo, "worktree", "add", "--quiet", "-b", BRANCH2, wt);
  writeFileSync(join(wt, "local.json"), copied);
  return wt;
}

test("運んだファイルが primary checkout と違えば、ワークスペースを削除させずに 0 以外で終わる", () => {
  const fx = makeRepo();
  const wt = makeWorktree(fx, "changed\n");
  const res = run(fx, [], { ORCA_WORKTREE_PATH: wt });
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /local\.json/);
});

test("ワークスペースの .worktreeinclude を消していても、primary checkout の一覧で運んだファイルを確かめる", () => {
  const fx = makeRepo();
  const wt = makeWorktree(fx, "changed\n");
  rmSync(join(wt, ".worktreeinclude"));
  const res = run(fx, [], { ORCA_WORKTREE_PATH: wt });
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /local\.json/);
});

test("運んだファイルがワークスペースに無ければ、何も失わないので、削除を止めない", () => {
  const fx = makeRepo();
  const wt = makeWorktree(fx, "original\n");
  rmSync(join(wt, "local.json"));
  const res = run(fx, [], { ORCA_WORKTREE_PATH: wt });
  assert.equal(res.status, 0, res.out);
});

test("運んだファイルがワークスペースにだけあれば、ワークスペースを削除させずに 0 以外で終わる", () => {
  const fx = makeRepo();
  const wt = makeWorktree(fx, "original\n");
  writeFileSync(join(fx.repo, ".worktreeinclude"), "local.json\nonly-wt.json\n");
  writeFileSync(join(wt, "only-wt.json"), "x\n");
  const res = run(fx, [], { ORCA_WORKTREE_PATH: wt });
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /only-wt\.json/);
});

test("運んだパスがワークスペースでディレクトリなら、比べられないので、削除を止める", () => {
  const fx = makeRepo();
  const wt = makeWorktree(fx, "original\n");
  writeFileSync(join(fx.repo, ".worktreeinclude"), "local.json\ndir\n");
  mkdirSync(join(wt, "dir"));
  const res = run(fx, [], { ORCA_WORKTREE_PATH: wt });
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /dir はファイルでない/);
});

test("運んだファイルが primary checkout と同じなら、削除を止めない", () => {
  const fx = makeRepo();
  const wt = makeWorktree(fx, "original\n");
  const res = run(fx, [], { ORCA_WORKTREE_PATH: wt });
  assert.equal(res.status, 0, res.out);
});

test("ORCA_ROOT_PATH があれば、git の main worktree ではなく、そのフォルダと比べる", () => {
  const fx = makeRepo();
  const wt = makeWorktree(fx, "original\n");
  const registered = join(fx.root, "registered");
  mkdirSync(registered);
  writeFileSync(join(registered, ".worktreeinclude"), "local.json\n");
  writeFileSync(join(registered, "local.json"), "registered\n");
  const res = run(fx, [], { ORCA_WORKTREE_PATH: wt, ORCA_ROOT_PATH: registered });
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /local\.json/);
});

test("最初に確かめた後に運んだファイルが変えられれば、ブランチを消さずに 0 以外で終わる", () => {
  const fx = makeRepo();
  const wt = makeWorktree(fx, "original\n");
  git(wt, "push", "--quiet", "origin", BRANCH2);
  const head = git(wt, "rev-parse", "HEAD");
  git(wt, "push", "--quiet", "origin", `${head}:refs/pull/7/head`);
  wrapGit(fx, "merge-base", `printf 'late\\n' >"${join(wt, "local.json")}"`);
  const res = run(fx, [pr("MERGED", head, { headRefName: BRANCH2 })], { ORCA_WORKTREE_PATH: wt });
  assert.equal(res.status, 1, res.out);
  assert.match(res.out, /local\.json/);
  assert.ok(localBranches(fx.repo).includes(BRANCH2));
  assert.ok(remoteHas(fx, BRANCH2));
});

test("orca-archive.sh は、作業ディレクトリのワークスペースを判定する（merge していなければ残す）", () => {
  const fx = makeRepo();
  const res = spawnSync("bash", [join(scripts, "orca-archive.sh")], {
    cwd: fx.repo,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${fx.bin}:${process.env.PATH}`,
      ORCA_WORKTREE_PATH: "",
      ORCA_ROOT_PATH: "",
      FAKE_GH_PRS: "[]",
      FAKE_GH_LOG: join(fx.root, "gh.log"),
    },
  });
  assert.equal(res.status, 0, `${res.stdout}${res.stderr}`);
  assert.match(res.stdout, new RegExp(`${BRANCH} には merge 済みの PR が無い`));
  assert.ok(existsSync(join(fx.root, "gh.log")), "gh を呼んだ");
  assertKept(fx);
});
