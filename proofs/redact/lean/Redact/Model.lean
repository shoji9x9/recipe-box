/-
# モデル: 証明の対象

Rust の `redact`（crates/redact/src/lib.rs）を Lean の関数として書いたもの。
Rust の String は「文字の並び」なので、Lean では `List Char` で表す。
-/

/-- ID に使う文字（16 進数の小文字）か。Rust の `is_id_char` に当たる。 -/
def isIdChar (c : Char) : Bool :=
  c.isDigit || ('a' ≤ c && c ≤ 'f')

/-- たまった並び `run` を書き出す形にする。Rust の `flush` に当たる。 -/
def flush (run : List Char) : List Char :=
  if run.length ≥ 32 then ['*', '*', '*'] else run

/-- Rust の `for` ループに当たる。`run` は、いま続いている ID の文字の並び。 -/
def go (run : List Char) : List Char → List Char
  | []      => flush run
  | c :: cs =>
    if isIdChar c then
      go (run ++ [c]) cs
    else
      flush run ++ c :: go [] cs

/-- 文の中の、ID の形の並びを `***` に置き換える。 -/
def redact (text : List Char) : List Char :=
  go [] text
