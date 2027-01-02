# Orca でワークスペースを作って削除する

[Orca](https://orca.dev/) の画面から、Issue に着手するワークスペース（git worktree）を作り、作業が終わったら削除する手順。
Orca が読む設定は、リポジトリの直下の `orca.yaml` と `.worktreeinclude` に置く。

## 設定の中身

| ファイル | 設定 | 役割 |
| --- | --- | --- |
| `orca.yaml` | `scripts.setup` | ワークスペースを作った後に、primary checkout の `scripts/orca-setup.sh` を実行する |
| `orca.yaml` | `scripts.archive` | ワークスペースを削除する前に、primary checkout の `scripts/orca-archive.sh` を実行する |
| `orca.yaml` | `setupAgentStartupPolicy` | `wait-for-setup` にして、作成画面で選んだエージェントに、セットアップが終わってから作業を始めさせる |
| `.worktreeinclude` | — | git が無視するローカルの設定のうち、新しいワークスペースにコピーするもの（下の「コピーするファイル」） |

設定の項目と書き方は、Orca のドキュメント（<https://orca.dev/docs/model/orca-yaml>）にある。
`orca.yaml` に `issueCommand`（Issue から作るときにエージェントへ渡す最初の指示）は書かない。
作成画面で書いた指示を、Orca が Issue の URL を付けてエージェントに送るので、要らない（下の「作る」）。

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

1. Orca の作成画面の入力欄で `#` を入力し、対象の Issue を選ぶ。
   Issue の URL は貼らない。URL を貼るだけでは Issue がワークスペースに紐付かず、タブが開かない。
2. エージェント（Claude Code など）を選ぶ。
3. 指示に「この Issue に着手して」と書く。追加の指示があれば、続けて書く。注記の欄に書いても、セットアップはエージェントに渡さない。
4. 送信する。

Orca は、指示の後に空行と Issue の URL を付けて、選んだエージェントに送る（Orca 1.4.326 で確かめた）。エージェントは、セットアップが終わってから作業を始める。
指示を書かずに Issue だけを選ぶと、Orca は URL をエージェントの入力欄に入れるだけで送らないので、作業は始まらない。
そのときは、入力欄の URL の前に指示を書き足して送る。
ブランチは Orca が作ったものをそのまま使う。AGENTS.md に決まりがあるので、指示には書かなくてよい。

CLI で作るときは、`orca worktree create --issue <番号> --agent <エージェント> --prompt <指示>` のように指示を付ける。Orca は URL を足さないので、指示の後に空行と Issue の URL も書く。

Orca が作ったワークスペースで、primary checkout の `scripts/orca-setup.sh` が次のことを行う。

1. ワークスペースの commit が `origin/main` に入っているかを確かめ、入っていなければ何もせずに失敗する。
   `mise install`・`pnpm install` は、ワークスペースの `mise.toml`・`package.json` に書かれたコードを動かす。公開リポジトリなので、fork の PR などのブランチは誰でも作れるため、main に取り込まれた commit でだけ動かす。
   main より進んだブランチ（自分の PR など）でワークスペースを作ったときは、中身を確かめてから、ターミナルで `mise trust`・`mise install`・`pnpm install` を実行する。
   スクリプトをブランチで書き換えてこの確認を外せないよう、`orca.yaml` は primary checkout のスクリプトを指す。
   Orca が setup のときに、primary checkout とワークスペースのどちらの `orca.yaml` を読むかは、Orca のドキュメントに書かれていない。
   ワークスペースのものを読むなら、ブランチで `orca.yaml` を書き換えてこの確認を外せる。
   この確認が止めるのは、セットアップが依存を入れることだけで、エージェントは止めない（下の「信頼できない PR」）。
2. `mise trust`・`mise install`・`pnpm install --frozen-lockfile` を実行する（`pnpm install` が lefthook の git フックも有効にする）。
3. ワークスペースに紐付いた GitHub の Issue を `orca reference list` で調べ、`orca tab create` で内蔵ブラウザのタブに開く（`scripts/orca-open-issue.ts`）。
   Orca は Issue の番号だけを返し、URL を返さないことがあるので、そのときは番号を、ワークスペースのリポジトリ（`orca reference list` が一緒に返す `worktree` の `projectId`）の Issue とみなして URL を組み立てる。

エージェントは起動しない。Orca が作成画面の指示を付けて起動するので、セットアップも起動すると、同じ Issue で 2 つのエージェントが動く。

3 は作業の補助なので、紐付きを取得できないときとタブを開けないときは、警告を出してセットアップを終える。
`scripts/orca-open-issue.ts` はワークスペースのものを動かすので、それが無いとき（primary checkout と版がずれたときなど）や異常終了したときも、警告を出してセットアップを終える。
primary checkout が古いままだと、毎回この警告が出てタブが開かないことがあるので、primary checkout の main を `git pull` で最新にしておく。
Orca が返した Issue の URL が GitHub の Issue のページでなければ、番号があっても URL を組み立てず、その紐付きを使わない（別のリポジトリの Issue かもしれないため）。

ターミナルはセットアップのもの（Setup）で足りるので、`orca.yaml` に `defaultTabs` を書かず、ターミナルのタブを足さない。ほかのターミナルが要るときは、画面から開く。

### セットアップが失敗したとき

1 か 2 が失敗すると、セットアップは失敗する。
それでも Orca はエージェントに指示を送るので（Orca 1.4.326 で、Claude Code を使って確かめた）、依存がそろわないまま作業が始まる。
「Setup」のターミナルに失敗が出ていたら、次のように対処する。

1. エージェントを止める。
2. 原因を直す。`origin/main` に入っていない commit で失敗したときは、上の 1 のとおり、中身を確かめてから手で依存を入れる。
   ほかの失敗なら、ワークスペースで `bash <primary checkout のパス>/scripts/orca-setup.sh` を実行し直す。
3. エージェントに、作業を続けるよう送る。

### 信頼できない PR

信頼できない PR（fork の PR など）のブランチからは、Orca でワークスペースを作らない。
セットアップは依存を入れずに失敗するが、指示を書いて作っていれば、エージェントはそのワークスペースで動く。指示を書いていなくても、エージェントを選んで作れば、起動するときにブランチの設定が読まれるおそれがある。
エージェントは、ブランチにある `AGENTS.md`・`CLAUDE.md`・`.claude/`（フックなど）・`.mcp.json` を読むので、PR の作者が書いた指示やコマンドが動くおそれがある。
中身は、GitHub の画面か `gh pr diff` で読む。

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
