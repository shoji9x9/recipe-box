#!/usr/bin/env bash
# Orca がワークスペースを削除する前に実行する（orca.yaml の scripts.archive）。primary checkout のこのファイルが呼ばれる。
# 判定は scripts/orca-archive.ts にある（docs/orca-workspace.md）。Orca は、失敗するとワークスペースを削除しない。
set -euo pipefail

primary="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# mise -C は子のプロセスの作業ディレクトリも primary checkout にするので、ワークスペースのパスを先に渡す。
ORCA_WORKTREE_PATH="${ORCA_WORKTREE_PATH:-$PWD}"
export ORCA_WORKTREE_PATH
# primary checkout の mise.toml の node で動かす（ワークスペースが mise の信頼を持たないことがあるため）。
exec mise -C "$primary" exec -- node "$primary/scripts/orca-archive.ts"
