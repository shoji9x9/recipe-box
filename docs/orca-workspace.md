# Orca でワークスペースを作って削除する

[Orca](https://orca.dev/) の画面から、Issue に着手するワークスペース（git worktree）を作り、作業が終わったら削除する手順。
Orca が読む設定は、リポジトリの直下の `orca.yaml` と `.worktreeinclude` に置く。

## 設定の中身

| ファイル | 設定 | 役割 |
| --- | --- | --- |
| `orca.yaml` | `scripts.setup` | ワークスペースを作った後に、primary checkout の `scripts/orca-setup.sh` を実行する |
| `orca.yaml` | `scripts.archive` | ワークスペースを削除する前に、primary checkout の `scripts/orca-archive.sh` を実行する |
| `orca.yaml` | `setupAgentStartupPolicy` | `wait-for-setup` にして、依存のインストールが終わってからエージェントを起動する |
| `.worktreeinclude` | — | git が無視するローカルの設定のうち、新しいワークスペースにコピーするもの（下の「コピーするファイル」） |

設定の項目と書き方は、Orca のドキュメント（<https://orca.dev/docs/model/orca-yaml>）にある。
`orca.yaml` に `issueCommand`（Issue から作るときにエージェントへ渡す最初の指示）は書かない。
Issue の一覧から作ると、Orca は `issueCommand` を使わず、エージェントのチャットの入力欄に Issue の URL を入れるだけで送らないため（[shoji9x9/quipcam#217](https://github.com/shoji9x9/quipcam/issues/217) で確かめた）。
着手の指示は、セットアップが、選んだエージェントを起動するときに渡す（下の「作る」）。

### Orca の設定

コマンドの出所（`orca.yaml` とローカルの設定のどちらのスクリプトを実行するか）は、`orca.yaml` には書けず、Orca の設定で決める。
設定の「Project Settings」でプロジェクト（`recipe-box`）を開き、「Hooks & cleanup」の「詳細設定」の「コマンドソース」で「orca.yaml のみ」を選ぶ。
選んでいなければ、Orca はローカルの設定の setup が空でないときにローカルのほうを実行し、`orca.yaml` の setup を実行しない。
同じ画面の「セットアップが完了するまで待ってから Agent を開始してください」もオンにする（`setupAgentStartupPolicy` とそろえる）。

### ブランチ

作業には、Orca がワークスペースを作るときに作って checkout するブランチ（`<利用者名>/<ワークスペースの名前>` の形）をそのまま使い、別のブランチを作らない（AGENTS.md の「ブランチと PR」）。
こうすると、Issue の作業のブランチは local に 1 つだけになり、使わないブランチが残らない。
Issue と PR は、PR の本文の `Closes #<番号>` で結び付ける。

### コピーするファイル

`.worktreeinclude` は、git が無視するファイルのうち、primary checkout から新しいワークスペースにコピーするものを、1 行に 1 つのパスで挙げる（glob は使えない）。
挙げるのはファイルだけにする。削除のときにワークスペースのものと primary checkout のものを比べるが、ディレクトリは比べられないので、削除が止まる。

| パス | 中身 |
| --- | --- |
| `.claude/settings.local.json` | Claude Code の、人ごとの設定 |
| `.config/skills/shoji9x9/browser-test.local.jsonc` | `browser-test` スキルの、人ごとの設定（本番の URL など） |
| `apps/recipe-box-rs/.dev.vars` | `wrangler dev` が読む、ローカル用の値（共有のデモの ID。`docs/development.md` の「CI と CD」） |

スキルの人ごとの設定（`.config/skills/shoji9x9/*.local.jsonc`）を足したら、ここにも足す。

## 作る

1. Orca の画面で、Issue からワークスペースを作る画面を開き、対象の Issue を選ぶ。
2. エージェント（Claude Code など）を選び、作成する。

Orca が作ったワークスペースで、primary checkout の `scripts/orca-setup.sh` が次のことを行う。

1. ワークスペースの commit が `origin/main` に入っているかを確かめ、入っていなければ何もせずに失敗する。
   `mise install`・`pnpm install` は、ワークスペースの `mise.toml`・`package.json` に書かれたコードを動かす。公開リポジトリなので、fork の PR などのブランチは誰でも作れるため、main に取り込まれた commit でだけ動かす。
   main より進んだブランチ（PR など）でワークスペースを作ったときは、中身を確かめてから、ターミナルで `mise trust`・`mise install`・`pnpm install` を実行する。
   スクリプトをブランチで書き換えてこの確認を外せないよう、`orca.yaml` は primary checkout のスクリプトを指す。
   Orca が setup のときに、primary checkout とワークスペースのどちらの `orca.yaml` を読むかは、Orca のドキュメントに書かれていない。
   ワークスペースのものを読むなら、ブランチで `orca.yaml` を書き換えてこの確認を外せるので、信頼できない PR のワークスペースは Orca で作らない。
2. `mise trust`・`mise install`・`pnpm install --frozen-lockfile` を実行する（`pnpm install` が lefthook の git フックも有効にする）。
3. ワークスペースに紐付いた GitHub の Issue を `orca reference list` で調べ、`orca tab create` で内蔵ブラウザのタブに開く（`scripts/orca-start-issue.ts`。4 も同じ）。
   Orca は Issue の番号だけを返し、URL を返さないことがあるので、そのときは番号を、ワークスペースのリポジトリ（`orca reference list` が一緒に返す `worktree` の `projectId`）の Issue とみなして URL を組み立てる。
4. 作成の画面で選んだエージェント（同じく `worktree` の `createdWithAgent`）を、`orca agent launch --agent <エージェント> --prompt "<指示>"` で起動する。
   指示は「`<Issue の URL>` に着手して下さい。Orca が作った今のブランチで作業し、別のブランチを作らないで下さい。」で、どのエージェントでも通じる、ふつうの文にしている。
   作成の画面で入力した注記（`worktree.comment`）が空白以外の文字を含む文字列なら、この文の後に、利用者の追加の指示として扱うことを明記して注記を付ける。
   着手の指示と注記は一つの `--prompt` 引数で渡し、末尾の改行・引用符・ドル記号もそのまま残す。
   `--surface` を付けないので、Chat と CLI のどちらで起動するかは、Orca の設定に従う。
   `orca agent launch` がセットアップの終わりを待ってセットアップが止まらないように、60 秒の上限を置く。

1 か 2 が失敗すると、セットアップは失敗し、エージェントは起動しない。
3 と 4 は作業の補助なので、紐付きを取得できないとき・タブを開けないとき・エージェントを起動できないとき（上限に達したときも）は、警告を出してセットアップを終える。
`scripts/orca-start-issue.ts` はワークスペースのものを動かすので、それが無いとき（primary checkout と版がずれたときなど）や異常終了したときも、警告を出してセットアップを終える。
起動できなかったときと上限に達したとき（Orca が起動を受け付けた後かもしれない）は、警告に出た指示を、エージェントが起動していないことを確かめてから手で送る。
注記を入力したときは、警告に含まれる注記も消さずに指示と一緒に送る。
Orca が返した Issue の URL が GitHub の Issue のページでなければ、番号があっても URL を組み立てず、その紐付きを使わない（別のリポジトリの Issue かもしれないため）。
Issue が紐付いていないときと、作成の画面でエージェントを選ばなかったときは、エージェントを起動しない。

Issue の一覧から作ると、作成の画面で選んだエージェントのチャットも開くが、その入力欄には Issue の URL が入っているだけで、送られない。
このチャットは、最初のメッセージを送るまでエージェントのセッションにならず、外から指示を送れない。
そのため、4 で同じエージェントを別に起動し、そちらが Issue の作業を始める（[shoji9x9/quipcam#224](https://github.com/shoji9x9/quipcam/pull/224) と同じ方法）。
入力欄に URL が入っただけのチャットは使わないので、送らずに閉じる。送ると、同じ Issue で 2 つのエージェントが動く。
セットアップは、エージェントがすでに指示を受け取ったかを見分けられないので、Issue とエージェントを指定して作ったワークスペースでは、いつもエージェントを起動する。
そのため、CLI で `orca worktree create --issue <番号> --agent <エージェント> --prompt <指示>` のように指示も付けて作ると、同じ Issue で 2 つのエージェントが動く。CLI で作るときは `--prompt` を付けない。

ターミナルはセットアップのもの（Setup）で足りるので、`orca.yaml` に `defaultTabs` を書かず、ターミナルのタブを足さない。ほかのターミナルが要るときは、画面から開く。

## 削除する

PR を merge した後に、Orca の画面で、ワークスペースの「ワークツリーを削除」を選ぶ。

Orca は、primary checkout の `orca.yaml` の archive を、ワークスペースを作業ディレクトリにして実行する。
archive は、ブランチで変えたスクリプトで削除を判定しないように、primary checkout の `scripts/orca-archive.sh` を指す。
primary checkout は Orca に登録したフォルダ（`ORCA_ROOT_PATH`）で、この変数が無ければ git の main worktree を使う。
`scripts/orca-archive.sh` は、primary checkout の mise の node で `scripts/orca-archive.ts` を動かす。
primary checkout は main を checkout し、`git pull` で最新にしておく。primary checkout にこのスクリプトが無いと、archive が失敗し、Orca はワークスペースを削除しない。

`scripts/orca-archive.ts` は、今のブランチを、次のすべてを満たすときに消す。

- このリポジトリの同じ名前のブランチの PR が merge 済みである。fork の PR は数えない。
- このリポジトリの同じ名前のブランチの open の PR が無い。
- 今の commit が、merge 済みの PR の head（GitHub が `refs/pull/<番号>/head` に残す commit）と同じか、その祖先である。
- ほかの worktree が、同じブランチを checkout していない。rebase か bisect の途中で使っていることもない。
  git はほかの worktree が使っているブランチも消せてしまい、その worktree は commit の無いブランチに残るため。
  各 worktree の git dir の `HEAD`・`rebase-merge/head-name`・`rebase-apply/head-name`・`BISECT_START` で確かめる（git が使用中とみなすときに見るファイルのうち、主なもの。`git worktree list` では、rebase と bisect の途中は detached と出るため）。フォルダが消えた worktree も、git dir が残っていれば数える（`git worktree prune` で外してから、ブランチを手で消す）。

PR は squash で取り込むので、ブランチの commit は main の祖先にならない。
そのため、main ではなく PR の head と比べる。PR の head までの変更は、squash した commit で main に入っている。
merge の後にブランチへ commit を足していれば、その commit は PR に入っていないので、ブランチを残す。

消すときは、remote を消してから local を消す。

- remote のブランチは、GitHub が merge したときに消す（「merge したブランチを自動で削除する」設定）。残っていて、local と同じ commit を指すときだけ、このスクリプトが消す。
  local と違う commit を指すときは、別の場所から push した commit が PR に入ったかを確かめていないので、残す。
- local のブランチは、squash で取り込んだので git が merge 済みとみなさず、Orca の削除では残る。このスクリプトが、同じ commit の detached HEAD にしてから消す。

満たさなければ、ブランチを残して 0 で終わり、Orca はワークスペース（フォルダ）を削除する。
Orca もワークスペースを削除するときに local のブランチを消そうとするが、git が merge 済みとみなさない commit を持つブランチは消さない（<https://orca.dev/docs/model/worktrees>）。
そのため、merge していない commit を持つブランチは、local も remote も残る。

### 削除を止めるとき

次のときは、ブランチを消さずにスクリプトが失敗し、Orca はワークスペースを削除しない。失敗の理由はスクリプトの出力にある。理由を取り除いてから、もう一度削除する。

- `.worktreeinclude` に挙げたファイルが、ワークスペースで primary checkout のものと違うか、ワークスペースにだけある。
  これらのファイルは git が無視するので、git はワークスペースを消すときに変更を確かめないからである。残すなら primary checkout へコピーし、要らなければ消してから削除する。
  ワークスペースに無いファイルは、消しても何も失わないので、削除を止めない。確かめた後にエージェントが変えることがあるので、最初とブランチを消す直前の 2 回比べる。
- PR の一覧を `gh` で取得できない。
- PR の head を fetch できず、PR に入ったかを判定できない。
- PR は merge 済みだが、commit していない変更が残っている。
- remote のブランチを消せない。
- 確かめた後に、local のブランチへ commit されたか、commit していない変更が入った。
  remote のブランチを消す直前と、local のブランチを消す直前にも確かめる。remote を消した後に commit されたときは、remote のブランチは消えたままで、local のブランチを checkout し直して失敗する。
