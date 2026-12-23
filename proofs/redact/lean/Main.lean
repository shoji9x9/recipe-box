import Redact.Model

/-
# 差分テストの Lean の側

`Model.lean` の関数を、Rust のテスト（crates/redact/tests/lean_model.rs）から呼べるようにする。
文字列は、改行などもそのまま渡せるよう、文字の番号（10 進数）を空白で区切って 1 行に書く。

- `redact-model redact`: 標準入力の 1 行ごとに、`redact` の結果を 1 行で書く。
- `redact-model id-chars`: すべての文字のうち、`isIdChar` が真になるものを 1 行で書く。
-/

/-- 番号を文字にする。文字の番号でなければ失敗する（`Char.ofNat` は、黙って別の文字にする）。 -/
def parseChar (s : String) : IO Char := do
  let some n := s.toNat? | throw <| IO.userError s!"数でない: {s}"
  if n.isValidChar then return Char.ofNat n
  throw <| IO.userError s!"文字の番号でない: {s}"

def parseLine (line : String) : IO (List Char) :=
  ((line.splitOn " ").filter (· ≠ "")).mapM parseChar

def showLine (cs : List Char) : String :=
  " ".intercalate (cs.map (toString ·.toNat))

partial def redactLines (input output : IO.FS.Stream) : IO Unit := do
  let line ← input.getLine
  -- 空の文字列も「改行だけの行」なので、長さ 0 は入力の終わりだけである。
  if line.isEmpty then return
  let text ← parseLine (line.dropEndWhile (· == '\n')).toString
  output.putStrLn (showLine (redact text))
  redactLines input output

def main (args : List String) : IO UInt32 := do
  let output ← IO.getStdout
  match args with
  | ["redact"] =>
    redactLines (← IO.getStdin) output
    return 0
  | ["id-chars"] =>
    let mut found := #[]
    for n in [0:0x110000] do
      if n.isValidChar && isIdChar (Char.ofNat n) then
        found := found.push (Char.ofNat n)
    output.putStrLn (showLine found.toList)
    return 0
  | _ =>
    IO.eprintln "使い方: redact-model (redact | id-chars)"
    return 2
