import Redact.Model

/-
# 仕様: 証明すること

`redact` は、ログに ID を残さないための関数である。間違え方は 2 通りある。

- 隠し漏れ: ID がログに残る      → 性質 1 で防ぐ
- 隠しすぎ: ほかの文字まで変わる  → 性質 2 と 3 で防ぐ

性質 1 だけでは足りない。いつも空の文字列を返す関数でも、性質 1 は成り立つためである。

このファイルには主張だけを書く。証明は `Proof.lean` にある。
`AllId` と `NoLongRun` は、`go` と `flush` を使わずに書く。実装を使って書くと、
実装の間違いまで正しいことになりうるためである。
-/

/-! ## 主張に使う言葉 -/

/-- `text` のすべての文字が、ID の文字である。 -/
def AllId (text : List Char) : Prop :=
  ∀ c ∈ text, isIdChar c = true

/-- `text` に、ID の文字が 32 文字以上続く箇所が無い。

`text` をどう 3 つ（前 `a`・中 `m`・後ろ `b`）に切っても、
中がすべて ID の文字なら、その長さは 32 未満である。 -/
def NoLongRun (text : List Char) : Prop :=
  ∀ a m b, text = a ++ m ++ b → AllId m → m.length < 32

/-! ## 証明すること -/

/-- 関数 `f` が、ID を隠す関数として正しいこと。

性質を 1 つの `structure` にまとめているので、`Proof.lean` で 1 つでも証明を忘れるとエラーになる。
性質を足すときは、ここにフィールドを足す。 -/
structure RedactSpec (f : List Char → List Char) : Prop where
  /-- **性質 1（隠し漏れが無い）**
  どんな文字列でも、結果に ID の文字が 32 文字以上続く箇所は無い。 -/
  noLeak : ∀ text, NoLongRun (f text)

  /-- **性質 2（余計に変えない）**
  長い並びが無い文字列は、そのまま返る。 -/
  same : ∀ text, NoLongRun text → f text = text

  /-- **性質 3 の前半（ID の文字だけの文字列）**
  32 文字以上なら 1 つの `***` になり、短ければそのまま返る。 -/
  ids : ∀ ids, AllId ids →
    f ids = if ids.length ≥ 32 then ['*', '*', '*'] else ids

  /-- **性質 3 の後半（ID の文字の並び `ids` の後に、ID でない文字 `c` が続く文字列）**
  `ids` は前半と同じように変わり、`c` はそのまま残り、残りの `rest` も同じように処理される。 -/
  idsCons : ∀ ids c rest, AllId ids → isIdChar c = false →
    f (ids ++ c :: rest) =
      (if ids.length ≥ 32 then ['*', '*', '*'] else ids) ++ c :: f rest

/-
## 証明しないこと

- Rust の `redact` が `Model.lean` の `redact` と同じ動きをすること（証明の代わりに、差分テストで確かめる）。
- メモリーや速さ。
- 32 文字未満に切れた ID や、大文字の 16 進数を隠すこと（もともと隠さない）。
-/
