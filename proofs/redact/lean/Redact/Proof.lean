import Redact.Spec

/-
# 証明

`redact` が `Spec.lean` の `RedactSpec` を満たすことを証明する。読む順は、性質 2 → 1 → 3 がよい。
最後の「まとめ」で、性質ごとの証明を 1 つに集める。
-/

/-! ## 性質 1: 結果に、ID の文字が 32 文字以上続く箇所は無い -/

/-- 全体が 32 文字未満なら、長い並びは無い。 -/
theorem noLongRun_of_short (text : List Char) (h : text.length < 32) : NoLongRun text := by
  intro a m b ht _
  simp [ht] at h
  omega

/-- `flush` の結果は、いつも 32 文字未満である。 -/
theorem flush_length (run : List Char) : (flush run).length < 32 := by
  by_cases h : run.length ≥ 32
  · simp [flush, h]
  · simp [flush, h]
    omega

/-- 長い並びの無い 2 つを、ID でない文字でつないでも、長い並びはできない。 -/
theorem noLongRun_join (x y : List Char) (c : Char) (hc : isIdChar c = false)
    (hx : NoLongRun x) (hy : NoLongRun y) : NoLongRun (x ++ c :: y) := by
  intro a m b h hm
  -- `m` は `c` を含まないので、`x` の中か `y` の中に収まる。
  rw [List.append_assoc, List.append_eq_append_iff] at h
  rcases h with ⟨a', ha, hcy⟩ | ⟨x', hx', hmb⟩
  · cases a' with
    | nil =>
      cases m with
      | nil => simp
      | cons d m' =>
        simp at hcy
        have hd := hm d (by simp)
        simp [← hcy.1, hc] at hd
    | cons d a'' =>
      simp at hcy
      exact hy a'' m b (by simp [hcy.2]) hm
  · rw [List.append_eq_append_iff] at hmb
    rcases hmb with ⟨x'', hx'', _⟩ | ⟨m', hm', hcy⟩
    · exact hx a m x'' (by simp [hx', hx'']) hm
    · cases m' with
      | nil => exact hx a m [] (by simp [hx', hm']) hm
      | cons d m'' =>
        simp at hcy
        have hd := hm d (by simp [hm'])
        simp [← hcy.1, hc] at hd

theorem go_noLongRun (run text : List Char) : NoLongRun (go run text) := by
  induction text generalizing run with
  | nil => exact noLongRun_of_short _ (flush_length run)
  | cons c cs ih =>
    by_cases hc : isIdChar c = true
    · simpa [go, hc] using ih (run ++ [c])
    · simp only [go, hc]
      exact noLongRun_join _ _ c (by simpa using hc)
        (noLongRun_of_short _ (flush_length run)) (ih [])

/-- **性質 1** -/
theorem redact_noLeak (text : List Char) : NoLongRun (redact text) :=
  go_noLongRun [] text

/-! ## 性質 2: 長い並びが無い文字列は、そのまま返る -/

theorem flush_short (run : List Char) (h : run.length < 32) : flush run = run := by
  simp [flush]
  omega

theorem go_same (run text : List Char) (hrun : AllId run) (h : NoLongRun (run ++ text)) :
    go run text = run ++ text := by
  induction text generalizing run with
  | nil =>
    have hlen : run.length < 32 := h [] run [] (by simp) hrun
    simp [go, flush_short run hlen]
  | cons c cs ih =>
    by_cases hc : isIdChar c = true
    · -- `c` をためて進む。`run ++ [c]` もすべて ID の文字である。
      have hrun' : AllId (run ++ [c]) := by
        intro d hd
        simp at hd
        cases hd with
        | inl hd => exact hrun d hd
        | inr hd => simp [hd, hc]
      have h' : NoLongRun ((run ++ [c]) ++ cs) := by simpa using h
      simp [go, hc, ih (run ++ [c]) hrun' h']
    · -- `run` を書き出し、空にして進む。
      have hlen : run.length < 32 := h [] run (c :: cs) (by simp) hrun
      have h' : NoLongRun ([] ++ cs) := by
        intro a m b hm hid
        exact h (run ++ c :: a) m b (by simp at hm; simp [hm]) hid
      simp [go, hc, flush_short run hlen, ih [] (by simp [AllId]) h']

/-- **性質 2** -/
theorem redact_same (text : List Char) (h : NoLongRun text) : redact text = text := by
  simpa [redact] using go_same [] text (by simp [AllId]) (by simpa using h)

/-! ## 性質 3: 長い並びはそれぞれ 1 つの `***` になり、他の文字は順番も含めて変わらない -/

/-- ID の文字が続く間は、`run` にたまるだけである。 -/
theorem go_ids (run ids rest : List Char) (h : AllId ids) :
    go run (ids ++ rest) = go (run ++ ids) rest := by
  induction ids generalizing run with
  | nil => simp
  | cons c cs ih =>
    have hc : isIdChar c = true := h c (by simp)
    have hcs : AllId cs := fun d hd => h d (by simp [hd])
    simp [go, hc, ih (run ++ [c]) hcs]

/-- **性質 3（並びで終わる場合）** -/
theorem redact_ids (ids : List Char) (h : AllId ids) :
    redact ids = if ids.length ≥ 32 then ['*', '*', '*'] else ids := by
  simpa [redact, go, flush] using go_ids [] ids [] h

/-- **性質 3（並びの後に ID でない文字が続く場合）** -/
theorem redact_idsCons (ids : List Char) (c : Char) (rest : List Char)
    (h : AllId ids) (hc : isIdChar c = false) :
    redact (ids ++ c :: rest) =
      (if ids.length ≥ 32 then ['*', '*', '*'] else ids) ++ c :: redact rest := by
  simp [redact, go_ids [] ids (c :: rest) h, go, hc, flush]

/-! ## まとめ -/

/-- **`redact` は仕様を満たす。** -/
theorem redact_meets_spec : RedactSpec redact where
  noLeak := redact_noLeak
  same := redact_same
  ids := redact_ids
  idsCons := redact_idsCons

/-! ## 仕様に抜けが無いこと

仕様を満たす関数は、どれも `redact` と同じ結果を返す。
つまり、仕様を満たすのに `redact` と違う動きをする関数は無い。 -/

/-- どんな文字列も、ID の文字だけか、「ID の文字の並び `ids`（空でもよい）の後に、
ID でない文字 `c` と残り `rest` が続く形」のどちらかである。 -/
theorem split_ids (text : List Char) :
    AllId text ∨ ∃ ids c rest, text = ids ++ c :: rest ∧ AllId ids ∧ isIdChar c = false := by
  induction text with
  | nil => exact Or.inl (by simp [AllId])
  | cons d ds ih =>
    by_cases hd : isIdChar d = true
    · rcases ih with h | ⟨ids, c, rest, ht, hids, hc⟩
      · exact Or.inl (by simpa [AllId, hd] using h)
      · exact Or.inr ⟨d :: ids, c, rest, by simp [ht], by simpa [AllId, hd] using hids, hc⟩
    · exact Or.inr ⟨[], d, ds, by simp, by simp [AllId], by simpa using hd⟩

/-- **仕様を満たす関数 `f` は、どの文字列でも `redact` と同じ結果を返す。**
使うのは性質 3（`ids` と `idsCons`）だけである。
`split_ids` で文字列を 2 つの形に分け、後半の形では、短くなった `rest` について同じことを使う。 -/
theorem spec_unique (f : List Char → List Char) (hf : RedactSpec f) (text : List Char) :
    f text = redact text := by
  rcases split_ids text with h | ⟨ids, c, rest, ht, hids, hc⟩
  · rw [hf.ids text h, redact_ids text h]
  · have : rest.length < text.length := by simp [ht]; omega
    rw [ht, hf.idsCons ids c rest hids hc, redact_idsCons ids c rest hids hc,
      spec_unique f hf rest]
termination_by text.length
