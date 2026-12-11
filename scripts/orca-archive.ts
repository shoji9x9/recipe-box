// Orca がワークスペースを削除する前に、merge 済みの PR のブランチを local と remote から消す（scripts/orca-archive.sh から呼ぶ）。
// 消す条件と、失敗したときの扱いは docs/orca-workspace.md にある。0 以外で終わると、Orca はワークスペースを削除しない。
//
// PR は squash で取り込むので、ブランチの commit は main の祖先にならない。
// そこで、今の commit が merge 済みの PR の head（GitHub が refs/pull/<番号>/head に残す）の祖先か同じであれば、
// ブランチの変更はすべてその PR に入っていて、main に取り込まれたと判定する。
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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

// primary checkout は Orca に登録したフォルダ（ORCA_ROOT_PATH）である。無ければ git の main worktree を使う。
const primary = process.env.ORCA_ROOT_PATH || git("worktree", "list", "--porcelain").match(/^worktree (.*)$/m)?.[1] || "";

/**
 * primary checkout の .worktreeinclude で運んだファイルは git が無視するので、git worktree remove は変更があっても消す。
 * ワークスペースのファイルが primary checkout のものと違うか、ワークスペースにだけあれば、変更を失わないように削除を止める。
 * ワークスペースに無いファイルは、削除しても何も失わないので止めない。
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
      const theirs = join(primary, path);
      return !existsSync(theirs) || !readFileSync(mine).equals(readFileSync(theirs));
    });
  if (changed.length > 0) {
    fail(
      `次のファイルが primary checkout（${primary}）と違うので、ワークスペースを削除しない。` +
        `残すなら primary checkout へコピーし、要らなければ消してから削除する: ${changed.join(" ")}`,
    );
  }
}

type Pr = { number: number; state: string; headRefName: string; headRefOid: string; isCrossRepository: boolean };

function main() {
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
  const dirty = git("status", "--porcelain");
  if (dirty !== "") fail(`${branch} の PR は merge 済みだが、commit していない変更があるので、ブランチを消さない\n${dirty}`);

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

  // remote のブランチを local より先に消す。local を消した後に remote の削除が失敗すると、再実行で判定できない。
  checkIncludedFiles();
  const remote = run("git", ["ls-remote", "--exit-code", "--heads", "origin", `refs/heads/${branch}`]);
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
  git("checkout", "--quiet", "--detach", head);
  git("update-ref", "-d", `refs/heads/${branch}`, head);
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
