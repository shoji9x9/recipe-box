// ワークスペースに紐付いた GitHub の Issue を Orca の内蔵ブラウザのタブで開き、
// 作成の画面で選んだエージェントを、その Issue に着手する指示を付けて起動する（scripts/orca-setup.sh から呼ぶ）。
// どちらも作業の補助なので、取得・表示・起動に失敗しても、警告を出して 0 で終わる（docs/orca-workspace.md）。
import { spawnSync } from "node:child_process";

/** タブで開き、エージェントに渡すのは、GitHub の Issue のページの URL だけにする。 */
const ISSUE_URL = /^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/[1-9]\d*$/;

/** 環境変数の値が正の整数ならその値を、そうでなければ既定の値を返す（spawnSync は負の値や Infinity で例外を投げる）。 */
function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** orca と gh の呼び出しの上限（ミリ秒）。待ち続けて、セットアップ（とエージェントの起動）が止まらないようにする。 */
const CALL_TIMEOUT_MS = 30_000;

/** launch がセットアップの終わりを待って、セットアップが止まらないように置く上限（ミリ秒）。 */
const LAUNCH_TIMEOUT_MS = positiveInt(process.env.ORCA_SETUP_LAUNCH_TIMEOUT_MS, 60_000);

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

type Workspace = { agent: string | undefined; repo: string | undefined };

/**
 * `orca worktree show --json` の出力から、作成の画面で選んだエージェント（createdWithAgent）と、
 * ワークスペースの GitHub のリポジトリ（projectId の `github:<owner>/<repo>`）を取り出す。
 */
function workspace(json: string): Workspace {
  const parsed: unknown = JSON.parse(json);
  const wt = (parsed as { result?: { worktree?: { createdWithAgent?: unknown; projectId?: unknown } } } | null)?.result
    ?.worktree;
  const agent = typeof wt?.createdWithAgent === "string" && wt.createdWithAgent !== "" ? wt.createdWithAgent : undefined;
  const project = typeof wt?.projectId === "string" ? /^github:([\w.-]+\/[\w.-]+)$/.exec(wt.projectId) : null;
  return { agent, repo: project?.[1] };
}

/** 起動したエージェントに送る、Issue に着手する指示。 */
function startPrompt(url: string): string {
  return `${url} に着手して下さい。Orca が作った今のブランチで作業し、別のブランチを作らないで下さい。`;
}

function run(cmd: string, args: string[], timeout = CALL_TIMEOUT_MS) {
  return spawnSync(cmd, args, { encoding: "utf8", timeout });
}

function timedOut(res: ReturnType<typeof run>): boolean {
  return (res.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
}

function failure(res: ReturnType<typeof run>): string {
  if (timedOut(res)) return "上限の時間に終わらない";
  return `終了コード ${res.status ?? res.signal ?? res.error?.message}: ${res.stderr}`;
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

  // 取得できなくても、Issue のタブは開く。
  let ws: Workspace | undefined;
  try {
    const show = run(orca, ["worktree", "show", "--worktree", selector, "--json"]);
    if (show.status !== 0) throw new Error(failure(show));
    ws = workspace(show.stdout);
  } catch (e) {
    console.error(`警告: ワークスペースの情報（作ったエージェントとリポジトリ）を取得できない: ${String(e)}`);
  }

  // URL が無ければ、番号から gh で取得する。番号はワークスペースのリポジトリの Issue とみなし、
  // gh が git remote から選ぶリポジトリ（fork の upstream など）と取り違えないよう、--repo で指し、返った URL も確かめる。
  let url = ref.url;
  if (url === undefined && ref.number !== undefined) {
    if (ws?.repo === undefined) {
      console.error(`警告: ワークスペースのリポジトリが分からないので、紐付いた Issue（番号: ${ref.number}）の URL を決められない`);
    } else {
      const view = run("gh", ["issue", "view", ref.number, "--repo", ws.repo, "--json", "url", "--jq", ".url"]);
      const got = view.stdout?.trim() ?? "";
      if (view.status === 0 && got === `https://github.com/${ws.repo}/issues/${ref.number}`) {
        url = got;
      } else {
        console.error(
          `警告: 紐付いた Issue（番号: ${ref.number}）の URL を gh で取得できない: ${view.status === 0 ? `想定と違う URL: ${got}` : failure(view)}`,
        );
      }
    }
  }
  if (url === undefined) {
    console.error("警告: 紐付いた Issue の URL を決められないので、タブを開かず、エージェントも起動しない");
    return;
  }

  const tab = run(orca, ["tab", "create", "--url", url, "--worktree", selector, "--json"]);
  if (tab.status === 0) {
    console.log(`内蔵ブラウザのタブで Issue を開いた: ${url}`);
  } else {
    console.error(`警告: 内蔵ブラウザのタブで Issue を開けなかった: ${url} ${failure(tab)}`);
  }

  // Issue の一覧から作ると、Orca はエージェントのチャットの入力欄に Issue の URL を入れるだけで送らず、orca.yaml の issueCommand も使わない。
  // そのチャットは、最初のメッセージを送るまでエージェントのセッションにならないので、orca agent send で送れない。
  // そのため、作成の画面で選んだエージェントを、指示を付けて orca agent launch で別に起動する（shoji9x9/quipcam#224）。
  if (ws === undefined) {
    console.error("警告: ワークスペースを作ったエージェントが分からないので、エージェントを起動しない");
    return;
  }
  if (ws.agent === undefined) {
    console.log("ワークスペースを作るときにエージェントが選ばれていないので、エージェントを起動しない");
    return;
  }

  // --surface を付けないので、Chat と CLI のどちらで起動するかは、Orca の設定に従う。
  const prompt = startPrompt(url);
  const launch = run(
    orca,
    ["agent", "launch", "--agent", ws.agent, "--worktree", selector, "--prompt", prompt, "--json"],
    LAUNCH_TIMEOUT_MS,
  );
  if (launch.status !== 0) {
    const reason = timedOut(launch) ? `${LAUNCH_TIMEOUT_MS / 1000} 秒待っても終わらない` : failure(launch);
    console.error(
      `警告: ${ws.agent} を起動できなかった（${reason}）。エージェントが起動していないことを確かめてから、次の指示を手で送る: ${prompt}`,
    );
    return;
  }
  console.log(`${ws.agent} を起動し、Issue に着手する指示を送った: ${url}`);
}

main();
