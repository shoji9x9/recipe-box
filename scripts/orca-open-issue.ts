// ワークスペースに紐付いた GitHub の Issue を、Orca の内蔵ブラウザのタブで開く（scripts/orca-setup.sh から呼ぶ）。
// 画面の補助なので、紐付きを取得できないときやタブを開けないときも、警告を出して 0 で終わる（docs/orca-workspace.md）。
import { spawnSync } from "node:child_process";

/** `orca reference list --json` の出力から、最初の GitHub の Issue の URL を取り出す。無ければ undefined。 */
function issueUrl(json: string): string | undefined {
  const parsed: unknown = JSON.parse(json);
  const refs = (parsed as { result?: { references?: unknown } } | null)?.result?.references;
  if (!Array.isArray(refs)) return undefined;
  for (const ref of refs as { provider?: unknown; type?: unknown; url?: unknown }[]) {
    if (ref?.provider === "github" && ref.type === "issue" && typeof ref.url === "string") {
      // タブで開くのは GitHub の Issue のページだけにする。
      if (/^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/\d+$/.test(ref.url)) return ref.url;
    }
  }
  return undefined;
}

function main() {
  const worktree = process.env.ORCA_WORKTREE_PATH || process.cwd();
  const orca = process.env.ORCA_CLI_COMMAND || "orca";
  const list = spawnSync(orca, ["reference", "list", "--worktree", `path:${worktree}`, "--json"], {
    encoding: "utf8",
  });
  let url: string | undefined;
  try {
    if (list.status !== 0) throw new Error(`終了コード ${list.status ?? list.error?.message}: ${list.stderr}`);
    url = issueUrl(list.stdout);
  } catch (e) {
    console.error(`警告: ワークスペースに紐付いた Issue を取得できないので、内蔵ブラウザのタブを開かない: ${String(e)}`);
    return;
  }
  if (url === undefined) {
    console.log("ワークスペースに GitHub の Issue が紐付いていないので、内蔵ブラウザのタブを開かない");
    return;
  }
  const tab = spawnSync(orca, ["tab", "create", "--url", url, "--worktree", `path:${worktree}`, "--json"], {
    encoding: "utf8",
  });
  if (tab.status !== 0) {
    console.error(`警告: 内蔵ブラウザのタブで Issue を開けなかった: ${url} ${tab.stderr}`);
    return;
  }
  console.log(`内蔵ブラウザのタブで Issue を開いた: ${url}`);
}

main();
