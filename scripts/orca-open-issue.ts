// ワークスペースに紐付いた GitHub の Issue を Orca の内蔵ブラウザのタブで開く（scripts/orca-setup.sh から呼ぶ）。
// 作業の補助なので、取得・表示に失敗しても、警告を出して 0 で終わる（docs/orca-workspace.md）。
// エージェントは、Orca が作成画面の指示を付けて起動するので、ここでは起動しない（起動すると 2 つ動く）。
import { spawnSync } from "node:child_process";

/**
 * GitHub の owner と repo の名前。GitHub が名前に許す文字（英数字・`_`・`.`・`-`）だけを、100 文字まで受け、改行などを入れさせない。
 * `.` と `..` のような、`.` と `-` だけの名前は、URL のパスの意味を変えるので、先読みで受けない
 * （`[\w.-]*\w[\w.-]*` のように書くと、合わない長い名前で照合に時間がかかる）。
 */
const NAME = String.raw`(?![.-]*(?:/|$))[\w.-]{1,100}`;

/** タブで開くのは、GitHub の Issue のページの URL だけにする。 */
const ISSUE_URL = new RegExp(String.raw`^https://github\.com/${NAME}/${NAME}/issues/[1-9]\d*$`);

/** Orca の projectId のうち、GitHub のリポジトリを表すもの（`github:<owner>/<repo>`）。 */
const GITHUB_PROJECT = new RegExp(String.raw`^github:(${NAME}/${NAME})$`);

/** orca の呼び出しの上限（ミリ秒）。待ち続けて、セットアップが止まらないようにする。 */
const CALL_TIMEOUT_MS = 30_000;

type IssueRef = { url: string | undefined; number: string | undefined };

/**
 * `orca reference list` の出力の references から、最初の GitHub の Issue の URL か番号を取り出す。無ければ undefined。
 * Orca は Issue の番号だけを返し、URL を返さないことがある（Orca 1.4.302 で確かめられている。shoji9x9/quipcam#217）。
 */
function issueRef(refs: unknown): IssueRef | undefined {
  if (!Array.isArray(refs)) return undefined;
  for (const ref of refs as { provider?: unknown; type?: unknown; url?: unknown; number?: unknown }[]) {
    if (ref?.provider !== "github" || ref.type !== "issue") continue;
    // URL があって GitHub の Issue のページでなければ、番号からも URL を組み立てない（別のリポジトリや別のホストの Issue かもしれないため）。
    if (ref.url !== undefined && ref.url !== null && !(typeof ref.url === "string" && ISSUE_URL.test(ref.url))) continue;
    const url = typeof ref.url === "string" ? ref.url : undefined;
    // 番号は、数値でも文字列でも、正の整数だけを受ける。
    const n = typeof ref.number === "number" || typeof ref.number === "string" ? String(ref.number) : "";
    const number = /^[1-9]\d*$/.test(n) ? n : undefined;
    if (url !== undefined || number !== undefined) return { url, number };
  }
  return undefined;
}

/**
 * `orca reference list` の出力の worktree から、ワークスペースの GitHub のリポジトリ（projectId の `github:<owner>/<repo>`）を取り出す。
 * 取り出せなければ undefined。
 * projectId は `orca worktree show` と同じ値で、形は Orca の文書に書かれていない（Orca 1.4.308 で確かめた）。
 * projectId の形が変わると、番号だけが返るときに URL を決められなくなる。
 */
function workspaceRepo(value: unknown): string | undefined {
  const projectId = (value as { projectId?: unknown } | null | undefined)?.projectId;
  return typeof projectId === "string" ? GITHUB_PROJECT.exec(projectId)?.[1] : undefined;
}

function run(cmd: string, args: string[]) {
  return spawnSync(cmd, args, { encoding: "utf8", timeout: CALL_TIMEOUT_MS });
}

function failure(res: ReturnType<typeof run>): string {
  if ((res.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT") return `${CALL_TIMEOUT_MS / 1000} 秒待っても終わらない`;
  return `終了コード ${res.status ?? res.signal ?? res.error?.message}: ${res.stderr ?? ""}`;
}

/** `orca reference list --json` を呼び、紐付いた Issue とワークスペースのリポジトリを返す。失敗すれば例外を投げる。 */
function linked(orca: string, selector: string): { ref: IssueRef | undefined; repo: string | undefined } {
  const res = run(orca, ["reference", "list", "--worktree", selector, "--json"]);
  if (res.status !== 0) throw new Error(failure(res));
  const parsed: unknown = JSON.parse(res.stdout);
  const result = (parsed as { result?: { references?: unknown; worktree?: unknown } } | null)?.result;
  return { ref: issueRef(result?.references), repo: workspaceRepo(result?.worktree) };
}

/**
 * Issue の URL を決める。Orca が番号だけを返したときは、ワークスペースのリポジトリの Issue とみなして URL を組み立てる。
 * 決められなければ、警告を出して undefined を返す。
 */
function issueUrl(ref: IssueRef, repo: string | undefined): string | undefined {
  if (ref.url !== undefined) return ref.url;
  if (repo === undefined) {
    console.error(
      `警告: ワークスペースのリポジトリが分からないので、紐付いた Issue（番号: ${ref.number}）の URL を決められず、タブを開かない`,
    );
    return undefined;
  }
  return `https://github.com/${repo}/issues/${ref.number}`;
}

function main() {
  const worktree = process.env.ORCA_WORKTREE_PATH || process.cwd();
  const orca = process.env.ORCA_CLI_COMMAND || "orca";
  const selector = `path:${worktree}`;

  let ref: IssueRef | undefined;
  let repo: string | undefined;
  try {
    ({ ref, repo } = linked(orca, selector));
  } catch (e) {
    console.error(`警告: ワークスペースに紐付いた Issue を取得できないので、タブを開かない: ${String(e)}`);
    return;
  }
  if (ref === undefined) {
    console.log("ワークスペースに GitHub の Issue が紐付いていないので、タブを開かない");
    return;
  }

  const url = issueUrl(ref, repo);
  if (url === undefined) return;

  const tab = run(orca, ["tab", "create", "--url", url, "--worktree", selector, "--json"]);
  if (tab.status === 0) {
    console.log(`内蔵ブラウザのタブで Issue を開いた: ${url}`);
  } else {
    console.error(`警告: 内蔵ブラウザのタブで Issue を開けなかった: ${url} ${failure(tab)}`);
  }
}

main();
