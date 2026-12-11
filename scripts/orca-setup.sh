#!/usr/bin/env bash
# Orca が新しいワークスペースを作った後に、そのワークスペースで実行する（orca.yaml の scripts.setup）。
# 何をするかと、失敗したときの扱いは docs/orca-workspace.md にある。
set -euo pipefail

cd "${ORCA_WORKTREE_PATH:-$PWD}"

# 新しいパスの worktree は、mise の信頼の設定を引き継がない。
mise trust
mise install
# Orca が実行する bash は、mise を有効にしたシェルとは限らないので、mise exec で起動する。
mise exec -- pnpm install --frozen-lockfile
# 紐付いた Issue を内蔵ブラウザのタブで開く。画面の補助なので、失敗しても警告を出して 0 で終わる。
mise exec -- node scripts/orca-open-issue.ts
