// ワークスペースに紐付いた GitHub の Issue を Orca の内蔵ブラウザのタブで開き、
// 作成の画面で選んだエージェントを、その Issue に着手する指示を付けて起動する（scripts/orca-setup.sh から呼ぶ）。
// どちらも作業の補助なので、取得・表示・起動に失敗しても、警告を出して 0 で終わる（docs/orca-workspace.md）。
import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * GitHub の owner と repo の名前。GitHub が名前に許す文字（英数字・`_`・`.`・`-`）だけを、100 文字まで受け、改行などを入れさせない。
 * `.` と `..` のような、`.` と `-` だけの名前は、URL のパスの意味を変えるので、先読みで受けない
 * （`[\w.-]*\w[\w.-]*` のように書くと、合わない長い名前で照合に時間がかかる）。
 */
const NAME = String.raw`(?![.-]*(?:/|$))[\w.-]{1,100}`;

/** タブで開き、エージェントに渡す（指示に入れる）のは、GitHub の Issue のページの URL だけにする。 */
const ISSUE_URL = new RegExp(String.raw`^https://github\.com/${NAME}/${NAME}/issues/[1-9]\d*$`);

/** Orca の projectId のうち、GitHub のリポジトリを表すもの（`github:<owner>/<repo>`）。 */
const GITHUB_PROJECT = new RegExp(String.raw`^github:(${NAME}/${NAME})$`);

/** 環境変数の値が正の整数ならその値を、そうでなければ既定の値を返す（spawnSync は負の値や Infinity で例外を投げる）。 */
function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** orca の呼び出しの上限（ミリ秒）。待ち続けて、セットアップ（とエージェントの起動）が止まらないようにする。 */
const CALL_TIMEOUT_MS = 30_000;

/** launch がセットアップの終わりを待って、セットアップが止まらないように置く上限（ミリ秒）。 */
const LAUNCH_TIMEOUT_MS = positiveInt(process.env.ORCA_SETUP_LAUNCH_TIMEOUT_MS, 60_000);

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

type Workspace = { agent: string | undefined; repo: string | undefined; comment: string | undefined };

/**
 * `orca reference list` の出力の worktree から、作成の画面で選んだエージェント（createdWithAgent）と、
 * ワークスペースの GitHub のリポジトリ（projectId の `github:<owner>/<repo>`）を取り出す。worktree が無ければ undefined。
 * 注記（comment）は空白以外の文字を含むときだけ原文を使う。
 * createdWithAgent と projectId は `orca worktree show` と同じ値で、形は Orca の文書に書かれていない（Orca 1.4.308 で確かめた）。
 * projectId の形が変わると、番号だけが返るときに URL を決められなくなる。
 */
function workspace(value: unknown): Workspace | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const wt = value as { createdWithAgent?: unknown; projectId?: unknown; comment?: unknown };
  const agent = typeof wt?.createdWithAgent === "string" && wt.createdWithAgent !== "" ? wt.createdWithAgent : undefined;
  const project = typeof wt?.projectId === "string" ? GITHUB_PROJECT.exec(wt.projectId) : null;
  const comment = typeof wt.comment === "string" && /\S/.test(wt.comment) ? wt.comment : undefined;
  return { agent, repo: project?.[1], comment };
}

/** 起動したエージェントに送る、Issue に着手する指示。 */
function startPrompt(url: string, comment: string | undefined): string {
  const prompt = `${url} に着手して下さい。Orca が作った今のブランチで作業し、別のブランチを作らないで下さい。`;
  if (comment === undefined) return prompt;
  return `${prompt}\n\nワークスペースを作るときに利用者が入力した注記を、利用者の追加の指示として扱う。注記は次のとおりである。\n\n${comment}`;
}

function run(cmd: string, args: string[], timeout = CALL_TIMEOUT_MS) {
  return spawnSync(cmd, args, { encoding: "utf8", timeout });
}

/**
 * run と同じく呼ぶが、出力をパイプでなく一時ファイルで受け、その中身を stderr に入れて返す。
 * 呼んだコマンドが起動した子（エージェントなど）が出力を握り続けると、パイプで受ける spawnSync は、上限で親を止めても戻らないため。
 */
function runToFile(cmd: string, args: string[], timeout: number) {
  const dir = mkdtempSync(join(tmpdir(), "orca-start-issue-"));
  try {
    const file = join(dir, "output");
    const fd = openSync(file, "w");
    let res;
    try {
      res = spawnSync(cmd, args, { encoding: "utf8", timeout, stdio: ["ignore", fd, fd] });
    } finally {
      closeSync(fd);
    }
    return { ...res, stderr: readFileSync(file, "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function failure(res: Pick<ReturnType<typeof run>, "error" | "status" | "signal" | "stderr">, timeout = CALL_TIMEOUT_MS): string {
  if ((res.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT") return `${timeout / 1000} 秒待っても終わらない`;
  return `終了コード ${res.status ?? res.signal ?? res.error?.message}: ${res.stderr ?? ""}`;
}

/** `orca reference list --json` を呼び、紐付いた Issue とワークスペースの情報を返す。失敗すれば例外を投げる。 */
function linked(orca: string, selector: string): { ref: IssueRef | undefined; ws: Workspace | undefined } {
  const res = run(orca, ["reference", "list", "--worktree", selector, "--json"]);
  if (res.status !== 0) throw new Error(failure(res));
  const parsed: unknown = JSON.parse(res.stdout);
  const result = (parsed as { result?: { references?: unknown; worktree?: unknown } } | null)?.result;
  return { ref: issueRef(result?.references), ws: workspace(result?.worktree) };
}

/**
 * Issue の URL を決める。Orca が番号だけを返したときは、ワークスペースのリポジトリの Issue とみなして URL を組み立てる。
 * 決められなければ、警告を出して undefined を返す。
 */
function issueUrl(ref: IssueRef, ws: Workspace | undefined): string | undefined {
  if (ref.url !== undefined) return ref.url;
  if (ws?.repo === undefined) {
    console.error(
      `警告: ワークスペースのリポジトリが分からないので、紐付いた Issue（番号: ${ref.number}）の URL を決められず、タブを開かず、エージェントも起動しない`,
    );
    return undefined;
  }
  return `https://github.com/${ws.repo}/issues/${ref.number}`;
}

function main() {
  const worktree = process.env.ORCA_WORKTREE_PATH || process.cwd();
  const orca = process.env.ORCA_CLI_COMMAND || "orca";
  const selector = `path:${worktree}`;

  let ref: IssueRef | undefined;
  let ws: Workspace | undefined;
  try {
    ({ ref, ws } = linked(orca, selector));
  } catch (e) {
    console.error(`警告: ワークスペースに紐付いた Issue を取得できないので、タブを開かず、エージェントも起動しない: ${String(e)}`);
    return;
  }
  if (ref === undefined) {
    console.log("ワークスペースに GitHub の Issue が紐付いていないので、タブを開かず、エージェントも起動しない");
    return;
  }

  const url = issueUrl(ref, ws);
  if (url === undefined) return;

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
  const prompt = startPrompt(url, ws.comment);
  const launch = runToFile(
    orca,
    ["agent", "launch", "--agent", ws.agent, "--worktree", selector, "--prompt", prompt, "--json"],
    LAUNCH_TIMEOUT_MS,
  );
  if (launch.status !== 0) {
    // 上限に達したときは、Orca が起動を受け付けた後かもしれないので、起動できなかったとは書かない。
    const timedOut = (launch.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
    const what = timedOut
      ? `${ws.agent} の起動が ${failure(launch, LAUNCH_TIMEOUT_MS)}。起動したかどうかは分からない`
      : `${ws.agent} を起動できなかった（${failure(launch, LAUNCH_TIMEOUT_MS)}）`;
    console.error(`警告: ${what}。エージェントが起動していないことを確かめてから、次の指示を手で送る: ${prompt}`);
    return;
  }
  console.log(`${ws.agent} を起動し、Issue に着手する指示を送った: ${url}`);
}

main();
