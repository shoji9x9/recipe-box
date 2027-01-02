#!/usr/bin/env bash
# Orca が新しいワークスペースを作った後に、そのワークスペースで実行する（orca.yaml の scripts.setup）。primary checkout のこのファイルが呼ばれる。
# 何をするかと、失敗したときの扱いは docs/orca-workspace.md にある。
set -euo pipefail

cd "${ORCA_WORKTREE_PATH:-$PWD}"

# mise install・pnpm install は、ワークスペースの mise.toml・package.json に書かれたコードを動かす。
# 公開リポジトリなので、fork の PR などのブランチは誰でも作れる。main に取り込まれた commit のときだけ動かす。
# ここで失敗しても、Orca はエージェントに指示を送る。エージェントが動くことは、この確認では防げない。
if ! git merge-base --is-ancestor HEAD refs/remotes/origin/main; then
	echo "エラー: ワークスペースの commit が origin/main に入っていないので、依存を入れない（docs/orca-workspace.md）" >&2
	exit 1
fi

# 新しいパスの worktree は、mise の信頼の設定を引き継がない。
mise trust
mise install
# Orca が実行する bash は、mise を有効にしたシェルとは限らないので、mise exec で起動する。
mise exec -- pnpm install --frozen-lockfile
# 紐付いた Issue を内蔵ブラウザのタブで開く。
# エージェントは、Orca が作成画面の指示を付けて起動するので、ここでは起動しない（起動すると 2 つ動く）。
# 作業の補助なので、失敗しても警告を出して 0 で終わる。
# スクリプトはワークスペースのものなので、無いとき（primary checkout と版がずれたときなど）や異常終了したときも、セットアップを失敗させない。
if ! mise exec -- node scripts/orca-open-issue.ts; then
	echo "警告: scripts/orca-open-issue.ts が失敗したので、Issue のタブが要るなら手で開く（docs/orca-workspace.md）" >&2
fi
