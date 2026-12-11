// Orca がワークスペースを削除する前に、merge 済みの PR のブランチを local と remote から消す（scripts/orca-archive.sh から呼ぶ）。
// 消す条件と、失敗したときの扱いは docs/orca-workspace.md にある。0 以外で終わると、Orca はワークスペースを削除しない。
//
// PR は squash で取り込むので、ブランチの commit は main の祖先にならない。
// そこで、今の commit が merge 済みの PR の head（GitHub が refs/pull/<番号>/head に残す）の祖先か同じであれば、
// ブランチの変更はすべてその PR に入っていて、main に取り込まれたと判定する。
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const worktree = process.env.ORCA_WORKTREE_PATH || process.cwd();

/** 判定を終える。code は終了コード。 */
class Stop extends Error {
  readonly code: number;
  constructor(code: number) {
    super();
    this.code = code;
  }
}

function run(cmd: string, args: string[]) {
  const res = spawnSync(cmd, args, { cwd: worktree, encoding: "utf8" });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

/** git を実行し、0 以外で終われば例外にする。 */
function git(...args: string[]): string {
  const res = run("git", args);
  if (res.status !== 0) throw new Error(`git ${args.join(" ")}: ${res.stderr}`);
  return res.stdout.trim();
}

function fail(message: string): never {
  console.error(`エラー: ${message}`);
  throw new Stop(1);
}

function done(message: string): never {
  console.log(message);
  throw new Stop(0);
}

/** primary checkout。Orca に登録したフォルダ（ORCA_ROOT_PATH）である。無ければ git の main worktree を使う（main() で決める）。 */
let primary = "";

/**
 * primary checkout の .worktreeinclude で運んだファイルは git が無視するので、git worktree remove は変更があっても消す。
 * ワークスペースのファイルが primary checkout のものと違うか、ワークスペースにだけあれば、変更を失わないように削除を止める。
 * ワークスペースに無いファイルは、削除しても何も失わないので止めない。
 * 挙げられるのはファイルだけである。ディレクトリは比べられないので、削除を止める。
 */
function checkIncludedFiles() {
  const top = git("rev-parse", "--show-toplevel");
  const list = join(primary, ".worktreeinclude");
  if (primary === "" || !existsSync(list) || primary === top) return;
  const changed = readFileSync(list, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((path) => path !== "" && !path.startsWith("#"))
    .filter((path) => {
      const mine = join(top, path);
      if (!existsSync(mine)) return false;
      if (!statSync(mine).isFile()) fail(`.worktreeinclude の ${path} はファイルでないので、比べられない`);
      const theirs = join(primary, path);
      return !existsSync(theirs) || !statSync(theirs).isFile() || !readFileSync(mine).equals(readFileSync(theirs));
    });
  if (changed.length > 0) {
    fail(
      `次のファイルが primary checkout（${primary}）と違うので、ワークスペースを削除しない。` +
        `残すなら primary checkout へコピーし、要らなければ消してから削除する: ${changed.join(" ")}`,
    );
  }
}

type Pr = { number: number; state: string; headRefName: string; headRefOid: string; isCrossRepository: boolean };

/**
 * 確かめた後にエージェントが変えていないかを確かめる。運んだファイル・commit していない変更・ブランチの指す commit。
 * 消す前に毎回呼ぶ（git worktree remove は、commit していない変更があっても、Orca の削除で消えるため）。
 */
function checkUnchanged(branch: string, head: string) {
  checkIncludedFiles();
  const dirty = git("status", "--porcelain");
  if (dirty !== "") fail(`${branch} の PR は merge 済みだが、commit していない変更があるので、ブランチを消さない\n${dirty}`);
  if (git("rev-parse", `refs/heads/${branch}`) !== head) fail(`確かめた後に ${branch} へ commit されたので、ブランチを消さない`);
}

/** worktree の git dir のファイルを読む。無ければ空にする。 */
function readGitFile(gitDir: string, name: string): string {
  const path = join(gitDir, name);
  return existsSync(path) ? readFileSync(path, "utf8").trim() : "";
}

/**
 * ほかの worktree も同じブランチを使っていれば、ブランチを消さずに 0 で終わる。
 * git update-ref -d は、ほかの worktree が checkout しているブランチも消すので、その worktree が commit の無いブランチに残る（Issue #101）。
 * rebase か bisect の途中の worktree は、git worktree list で detached と出るが、git はそのブランチを使用中とみなすので、
 * git dir の rebase-merge/head-name・rebase-apply/head-name・BISECT_START も見る。
 * kept は、止めたときに残るブランチの説明（remote を消した後は local だけが残る）。
 */
function checkOtherWorktrees(branch: string, kept: string) {
  const ref = `refs/heads/${branch}`;
  let count = 0;
  for (const block of git("worktree", "list", "--porcelain").split(/\n\s*\n/)) {
    const lines = block.split("\n");
    if (lines.includes(`branch ${ref}`)) {
      count++;
      continue;
    }
    const path = lines.find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
    // フォルダが消えた worktree（prunable）は、rebase などの途中かを確かめられないが、作業もできない。
    if (path === undefined || !existsSync(path)) continue;
    const res = spawnSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: path, encoding: "utf8" });
    if (res.status !== 0) fail(`worktree ${path} の git dir を取得できないので、${branch} を使っているかを判定できない`);
    const gitDir = res.stdout.trim();
    if (
      readGitFile(gitDir, "rebase-merge/head-name") === ref ||
      readGitFile(gitDir, "rebase-apply/head-name") === ref ||
      readGitFile(gitDir, "BISECT_START") === branch
    ) {
      count++;
    }
  }
  if (count > 1) done(`${branch} はほかの worktree も使っているので、${kept}`);
}

function main() {
  primary = process.env.ORCA_ROOT_PATH || git("worktree", "list", "--porcelain").match(/^worktree (.*)$/m)?.[1] || "";
  // 確かめた後にエージェントが変えることがあるので、最初とブランチを消す直前の 2 回確かめる。
  checkIncludedFiles();

  const branch = git("branch", "--show-current");
  if (branch === "") done("detached HEAD なので、消すブランチは無い");

  const list = run("gh", [
    "pr",
    "list",
    "--head",
    branch,
    "--state",
    "all",
    "--json",
    "number,state,headRefName,headRefOid,isCrossRepository",
  ]);
  let prs: Pr[];
  try {
    if (list.status !== 0) throw new Error(list.stderr);
    prs = JSON.parse(list.stdout) as Pr[];
  } catch (e) {
    fail(`${branch} の PR を取得できないので、merge 済みかを判定できない: ${String(e)}`);
  }
  // --head は fork の同じ名前のブランチにも一致するので、このリポジトリのブランチの PR だけを見る。
  const own = prs.filter((pr) => pr.headRefName === branch && !pr.isCrossRepository);
  if (own.some((pr) => pr.state === "OPEN")) done(`${branch} には open の PR があるので、ブランチを残す`);
  const merged = own.filter((pr) => pr.state === "MERGED");
  if (merged.length === 0) done(`${branch} には merge 済みの PR が無いので、ブランチを残す`);

  // 確かめる commit を先に決める。確かめた後に commit されると、ブランチを消すときの update-ref が拒否する。
  const head = git("rev-parse", "HEAD");
  checkUnchanged(branch, head);

  let included: Pr | undefined;
  for (const pr of merged) {
    // PR の head の commit を取ってくる。remote のブランチが消えていても、refs/pull/<番号>/head は残る。
    if (run("git", ["fetch", "--quiet", "origin", `refs/pull/${pr.number}/head`]).status !== 0) {
      fail(`PR #${pr.number} の head を取得できないので、${branch} が PR に入ったかを判定できない`);
    }
    const res = run("git", ["merge-base", "--is-ancestor", head, pr.headRefOid]);
    if (res.status === 0) {
      included = pr;
      break;
    }
    if (res.status !== 1) fail(`${branch} が PR #${pr.number} に入ったかを判定できない: ${res.stderr}`);
  }
  // merge の後に commit を足していれば、その commit は PR に入っていないので消さない。
  if (included === undefined) done(`${branch} に merge 済みの PR へ入っていない commit があるので、ブランチを残す`);

  checkOtherWorktrees(branch, "local と remote のブランチを残す");

  // remote のブランチを local より先に消す。local を消した後に remote の削除が失敗すると、再実行で判定できない。
  const remote = run("git", ["ls-remote", "--exit-code", "--heads", "origin", `refs/heads/${branch}`]);
  checkUnchanged(branch, head);
  if (remote.status === 2) {
    console.log(`remote のブランチ ${branch} は既に無い`);
  } else if (remote.status !== 0) {
    fail(`remote のブランチ ${branch} があるかを確かめられない: ${remote.stderr}`);
  } else if (remote.stdout.split(/\s/)[0] !== head) {
    // 別の場所から push した commit は、PR に入ったかを確かめていないので消さない。
    console.log(`remote のブランチ ${branch} は local と違う commit を指すので、remote のブランチを残す`);
  } else {
    // 確かめた後に push されていれば、--force-with-lease が削除を拒否する。
    git("push", "--quiet", `--force-with-lease=refs/heads/${branch}:${head}`, "origin", "--delete", branch);
    console.log(`remote のブランチ ${branch} を消した`);
  }

  // checkout しているブランチは消せないので、確かめた commit で detached HEAD にしてから消す。
  // 確かめた後に commit されていれば、ブランチが確かめた commit を指さないので、update-ref が削除を拒否する。
  checkUnchanged(branch, head);
  checkOtherWorktrees(branch, "local のブランチを残す（remote のブランチは上の出力のとおり）");
  git("checkout", "--quiet", "--detach", head);
  const del = run("git", ["update-ref", "-d", `refs/heads/${branch}`, head]);
  if (del.status !== 0) {
    // ブランチを checkout し直し、再実行で判定できるようにする（detached HEAD のままだと、消すブランチが無いとみなす）。
    git("checkout", "--quiet", branch);
    fail(`確かめた後に ${branch} へ commit されたので、local のブランチを消さない: ${del.stderr}`);
  }
  console.log(`local のブランチ ${branch} を消した（PR #${included.number} は merge 済み）`);
}

try {
  main();
} catch (e) {
  if (e instanceof Stop) {
    process.exitCode = e.code;
  } else {
    console.error(`エラー: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  }
}
