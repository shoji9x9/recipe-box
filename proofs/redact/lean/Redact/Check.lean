import Redact.Proof

/-
# 確認: 証明の忘れや弱まりと、証明なしに認めた前提が無いこと

- 定理が無ければ、`Unknown constant` のエラーになる。
- 出てよいのは、Lean の標準の 3 つ（`propext`・`Classical.choice`・`Quot.sound`）だけである。
  違うものが使われると、表示が下の期待と変わり、`#guard_msgs` がエラーにする。
-/

/-! ## 定理が、証明したいことをそのまま述べていること -/

example : RedactSpec redact := redact_meets_spec

example : ∀ f, RedactSpec f → ∀ text, f text = redact text := spec_unique

/-- 仕様とモデルが同じ `isIdChar` を使うので、それが 16 進数の小文字であることは、別の書き方で確かめる。 -/
example (c : Char) : isIdChar c = true ↔ c ∈ "0123456789abcdef".toList := by
  have key : ∀ n < 128, isIdChar (Char.ofNat n) = true ↔ Char.ofNat n ∈ "0123456789abcdef".toList := by decide
  by_cases h : c.toNat < 128
  · have := key c.toNat h
    rwa [Char.ofNat_toNat] at this
  · constructor
    · intro hc
      simp only [isIdChar, Char.isDigit, Bool.or_eq_true, Bool.and_eq_true, decide_eq_true_eq] at hc
      have h' : ¬ c.val.toNat < 128 := h
      rcases hc with ⟨_, h2⟩ | ⟨_, h2⟩
      · have : c.val.toNat ≤ 57 := h2
        omega
      · have : c.val.toNat ≤ 102 := h2
        omega
    · intro hc
      have all : ∀ d ∈ "0123456789abcdef".toList, d.toNat < 128 := by decide
      exact absurd (all c hc) h

/-! ## 証明なしに認めた前提が無いこと -/

/-- info: 'redact_meets_spec' depends on axioms: [propext, Classical.choice, Quot.sound] -/
#guard_msgs in
#print axioms redact_meets_spec

/-- info: 'spec_unique' depends on axioms: [propext, Classical.choice, Quot.sound] -/
#guard_msgs in
#print axioms spec_unique
