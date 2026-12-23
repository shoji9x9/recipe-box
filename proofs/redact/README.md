# `redact` の証明

ログに出す前に ID を伏せる `redact`（[`crates/redact/src/lib.rs`](../../crates/redact/src/lib.rs)）が、**どんな文字列に対しても**正しく動くことの証明である（[Issue #128](https://github.com/shoji9x9/recipe-box/issues/128)）。
同じ性質を、Verus と Lean の 2 つで証明し、CI（`ci.yml` の Proofs）で PR ごとに確かめる。

## 証明した性質

ID の文字は、16 進数の小文字（`0-9`・`a-f`）を指す。

1. 結果に、ID の文字が 32 文字以上続く箇所は無い（隠し漏れが無い）。
2. ID の文字が 32 文字以上続く箇所が無い文字列は、そのまま返る（余計に変えない）。
3. ID の文字が 32 文字以上続く箇所は、それぞれ 1 つの `***` になり、ほかの文字は順番も含めて変わらない。

## 全体の形

```text
Verus: 仕様 ──（証明）── 本番の redact
Lean:  仕様 ──（証明）── Lean のモデル ‥‥（差分テスト: 同じ動きか）‥‥ 本番の redact
```

| | Verus | Lean |
| --- | --- | --- |
| 置き場所 | [`crates/redact/src/`](../../crates/redact/src/) | [`lean/`](lean/) |
| 証明の対象 | 本番の Rust のコードそのもの | Rust を手で写した Lean の関数（モデル） |
| 証明の書き方 | 注釈を書くと、多くを Z3 が自動で解く | 自分で 1 歩ずつ組み立てる |
| 本番のコードとのずれ | 起きない | 差分テストで見つける（試した入力についてだけ） |

`redact` の保証は Verus が担い、Lean は学習のために併用している。道具を選んだ理由は [docs/architecture.md の「証明の道具を選んだ理由」](../../docs/architecture.md#証明の道具を選んだ理由)にある。

## 動かし方

証明用のツールは [`proofs/mise.toml`](../mise.toml) にあり、ルートの `mise install` では入らない（Lean が 3 GB を超えるため）。Linux（x64）で動かす。

```sh
mise trust proofs/mise.toml   # 初めてのときだけ
mise -C proofs install        # 初めてのときと、版を上げたとき
mise run proofs               # 証明と差分テストをすべて実行する
```

1 つだけ動かすときは、`mise -C proofs run lean`・`diff`・`verus` を使う。

## Verus

- `src/lib.rs`: 本番のコードと、その注釈。`ensures` が証明した性質である。
- `src/proof.rs`: 仕様（`redacted`・`no_long_run` など）と、証明に使う補題。

注釈はアプリのビルドで消えるので、動きは変わらず、wasm の大きさもほぼ変わらない。
注釈を読むために、Verus の標準ライブラリの `vstd` が本番の依存に入る。

### 前提にしていること

- `vstd` が標準ライブラリの関数に付けた仕様。このリポジトリで足した前提は無い。
- Verus・Z3・Rust のコンパイラが正しいこと。wasm にした後の動きは証明していない。
- 仕様（`redacted`・`no_long_run`・`is_id`）そのものが、望む動きを表していること。

## Lean

| ファイル | 内容 |
| --- | --- |
| `Redact/Model.lean` | 証明の対象（モデル） |
| `Redact/Spec.lean` | 証明すること（`RedactSpec`）。まずこれを読む |
| `Redact/Proof.lean` | 証明。仕様を満たす関数は `redact` と同じ結果を返すこと（`spec_unique`）も示す |
| `Redact/Check.lean` | 証明の忘れと、証明なしに認めた前提が無いことの確認 |
| `Main.lean` | 差分テストから呼ぶ実行ファイル |

### 差分テスト

[`crates/redact/tests/lean_model.rs`](../../crates/redact/tests/lean_model.rs) が、モデルと本番の `redact` に同じ入力を渡し、結果を比べる。
確かめるのは、2 つが同じ動きをすることだけで、仕様を満たすことではない（それは証明が確かめる）。

- `redact`: 32 文字の前後など境目の長さの並びと、範囲のすぐ外の文字・日本語・絵文字などを混ぜた乱数の文字列（種を固定しているので、毎回同じ）。
- `is_id_char`: Unicode のすべての文字。

## 証明が骨抜きになるのを防ぐ設定

書き方や設定によっては、間違ったコードでも「証明できた」と出る。次のものは `mise run proofs` が失敗させる。

| 抜け道 | 防ぐもの |
| --- | --- |
| Verus: 証明を飛ばす（`assume`・`admit`・`axiom`・`external_body`・`assume_specification`） | `--no-cheating` |
| Verus: `ensures` を消す・弱める、`requires` を足す、`redact` を証明の対象から外す | `src/proof.rs` の `check_redact`（約束をもう一度書いて確かめる） |
| Verus: `Cargo.toml` の `verify = true` を外す（何も証明せずに成功する） | `proofs/mise.toml` の `verus` の検査 |
| Verus: 証明のときと本番で違うコードを使う（`cfg`。`target_arch` などの条件も含む） | 同上（`cfg(test)` だけを認める） |
| Lean: 証明の穴（`sorry`）や、証明なしの前提（`axiom`） | `warningAsError` と、`Redact/Check.lean` の `#print axioms` |
| Lean: 定理の主張を弱める | `Redact/Check.lean`（主張をもう一度書いて確かめる） |
| Lean: `Check.lean` を読み込みから外す | `lakefile.toml` の `globs`（`Redact/` の下をすべて確かめる） |
| Lean: `set_option` で上の設定を打ち消す、`implemented_by` などで実行ファイルだけ違う関数にする | `proofs/mise.toml` の `lean` の検査 |
| Lean: 書き間違えた名前が「任意の値」とみなされる | `autoImplicit = false` |

それでも、仕様と確認（`proof.rs`・`Spec.lean`・`Check.lean`）と設定（`proofs/mise.toml`・`lakefile.toml`）を一緒に書き換えれば通る。これらの変更は、レビューで見る。

## `redact` を変えたとき

- 証明が通らなければ、`mise run proofs` と CI の Proofs が失敗する。注釈を直すか、コードの間違いを直す。
- 動きを変えたら、`lean/Redact/Model.lean` も同じように直す（直さないと、差分テストが失敗する）。
