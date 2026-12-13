// ワークスペースに紐付いた GitHub の Issue を Orca の内蔵ブラウザのタブで開き、
// 作成の画面で選んだエージェントを、その Issue に着手する指示を付けて起動する（scripts/orca-setup.sh から呼ぶ）。
// どちらも作業の補助なので、取得・表示・起動に失敗しても、警告を出して 0 で終わる（docs/orca-workspace.md）。
import { spawnSync } from "node:child_process";

/** タブで開き、エージェントに渡すのは、GitHub の Issue のページの URL だけにする。 */
const ISSUE_URL = /^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/[1-9]\d*$/;

/** launch がセットアップの終わりを待って、セットアップが止まらないように置く上限（ミリ秒）。 */
const LAUNCH_TIMEOUT_MS = Number(process.env.ORCA_SETUP_LAUNCH_TIMEOUT_MS) || 60_000;

type IssueRef = { url: string | undefined; number: string | undefined };

/**
 * `orca reference list --json` の出力から、最初の GitHub の Issue の URL か番号を取り出す。無ければ undefined。
 * Orca は Issue の番号だけを返し、URL を返さないことがある（Orca 1.4.302 で確かめられている。shoji9x9/quipcam#217）。
 */
function issueRef(json: string): IssueRef | undefined {
  const parsed: unknown = JSON.parse(json);
  const refs = (parsed as { result?: { references?: unknown } } | null)?.result?.references;
  if (!Array.isArray(refs)) return undefined;
  for (const ref of refs as { provider?: unknown; type?: unknown; url?: unknown; number?: unknown }[]) {
    if (ref?.provider !== "github" || ref.type !== "issue") continue;
    const url = typeof ref.url === "string" && ISSUE_URL.test(ref.url) ? ref.url : undefined;
    // 番号は、数値でも文字列でも、正の整数だけを受ける。
    const n = typeof ref.number === "number" || typeof ref.number === "string" ? String(ref.number) : "";
    const number = /^[1-9]\d*$/.test(n) ? n : undefined;
    if (url !== undefined || number !== undefined) return { url, number };
  }
  return undefined;
}

/** `orca worktree show --json` の出力から、作成の画面で選んだエージェント（createdWithAgent）を取り出す。無ければ undefined。 */
function createdWithAgent(json: string): string | undefined {
  const parsed: unknown = JSON.parse(json);
  const agent = (parsed as { result?: { worktree?: { createdWithAgent?: unknown } } } | null)?.result?.worktree
    ?.createdWithAgent;
  return typeof agent === "string" && agent !== "" ? agent : undefined;
}

/** 起動したエージェントに送る、Issue に着手する指示。 */
function startPrompt(url: string): string {
  return `${url} に着手して下さい。Orca が作った今のブランチで作業し、別のブランチを作らないで下さい。`;
}

function run(cmd: string, args: string[], timeout?: number) {
  return spawnSync(cmd, args, { encoding: "utf8", timeout });
}

function failure(res: ReturnType<typeof run>): string {
  return `終了コード ${res.status ?? res.error?.message}: ${res.stderr}`;
}

function main() {
  const worktree = process.env.ORCA_WORKTREE_PATH || process.cwd();
  const orca = process.env.ORCA_CLI_COMMAND || "orca";
  const selector = `path:${worktree}`;

  let ref: IssueRef | undefined;
  try {
    const list = run(orca, ["reference", "list", "--worktree", selector, "--json"]);
    if (list.status !== 0) throw new Error(failure(list));
    ref = issueRef(list.stdout);
  } catch (e) {
    console.error(`警告: ワークスペースに紐付いた Issue を取得できないので、タブを開かず、エージェントも起動しない: ${String(e)}`);
    return;
  }
  if (ref === undefined) {
    console.log("ワークスペースに GitHub の Issue が紐付いていないので、タブを開かず、エージェントも起動しない");
    return;
  }

  // URL が無ければ、番号から gh で取得する。gh は、ワークスペースの git remote から GitHub のリポジトリを決める。
  let url = ref.url;
  if (url === undefined && ref.number !== undefined) {
    const view = run("gh", ["issue", "view", ref.number, "--json", "url", "--jq", ".url"]);
    const got = view.stdout?.trim() ?? "";
    if (view.status === 0 && ISSUE_URL.test(got)) url = got;
  }
  if (url === undefined) {
    console.error(`警告: 紐付いた Issue（番号: ${ref.number}）の URL を決められないので、タブを開かず、エージェントも起動しない`);
    return;
  }

  const tab = run(orca, ["tab", "create", "--url", url, "--worktree", selector, "--json"]);
  if (tab.status === 0) {
    console.log(`内蔵ブラウザのタブで Issue を開いた: ${url}`);
  } else {
    console.error(`警告: 内蔵ブラウザのタブで Issue を開けなかった: ${url} ${tab.stderr}`);
  }

  // Issue の一覧から作ると、Orca はエージェントのチャットの入力欄に Issue の URL を入れるだけで送らず、orca.yaml の issueCommand も使わない。
  // そのチャットは、最初のメッセージを送るまでエージェントのセッションにならないので、orca agent send で送れない。
  // そのため、作成の画面で選んだエージェントを、指示を付けて orca agent launch で別に起動する（shoji9x9/quipcam#224）。
  let agent: string | undefined;
  try {
    const show = run(orca, ["worktree", "show", "--worktree", selector, "--json"]);
    if (show.status !== 0) throw new Error(failure(show));
    agent = createdWithAgent(show.stdout);
  } catch (e) {
    console.error(`警告: ワークスペースを作ったエージェントを取得できないので、エージェントを起動しない: ${String(e)}`);
    return;
  }
  if (agent === undefined) {
    console.log("ワークスペースを作るときにエージェントが選ばれていないので、エージェントを起動しない");
    return;
  }

  // --surface を付けないので、Chat と CLI のどちらで起動するかは、Orca の設定に従う。
  const prompt = startPrompt(url);
  const launch = run(
    orca,
    ["agent", "launch", "--agent", agent, "--worktree", selector, "--prompt", prompt, "--json"],
    LAUNCH_TIMEOUT_MS,
  );
  if (launch.status !== 0) {
    const reason =
      launch.error !== undefined && (launch.error as NodeJS.ErrnoException).code === "ETIMEDOUT"
        ? `${LAUNCH_TIMEOUT_MS / 1000} 秒待っても終わらない`
        : failure(launch);
    console.error(
      `警告: ${agent} を起動できなかった（${reason}）。エージェントが起動していないことを確かめてから、次の指示を手で送る: ${prompt}`,
    );
    return;
  }
  console.log(`${agent} を起動し、Issue に着手する指示を送った: ${url}`);
}

main();
