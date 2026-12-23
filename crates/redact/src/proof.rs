//! `redact` の仕様と、証明に使う補題。
//!
//! ここにあるものは証明のときだけ使い、アプリのビルドでは消える。

use vstd::prelude::*;

verus! {

// ---- 仕様 ----
/// ID の文字（0-9 と a-f）。
pub open spec fn is_id(c: char) -> bool {
    ('0' <= c && c <= '9') || ('a' <= c && c <= 'f')
}

/// 先頭から続く ID の文字の数。
pub open spec fn run_len(s: Seq<char>) -> nat
    decreases s.len()
{
    if s.len() > 0 && is_id(s[0]) { 1 + run_len(s.drop_first()) } else { 0 }
}

pub open spec fn stars() -> Seq<char> { seq!['*', '*', '*'] }

/// 性質 3: ID の文字の極大の並びは、32 文字以上なら 1 つの ***、31 文字以下ならそのまま。ほかの文字はそのまま。
pub open spec fn redacted(s: Seq<char>) -> Seq<char>
    decreases s.len() via redacted_dec
{
    if s.len() == 0 {
        s
    } else if is_id(s[0]) {
        let n = run_len(s) as int;
        (if n >= 32 { stars() } else { s.subrange(0, n) }) + redacted(s.subrange(n, s.len() as int))
    } else {
        seq![s[0]] + redacted(s.drop_first())
    }
}

#[via_fn]
proof fn redacted_dec(s: Seq<char>) {
    run_len_props(s);
}

/// 32 文字以上続く ID の文字が無い: どの 32 文字の窓にも、ID でない文字がある。
pub open spec fn no_long_run(s: Seq<char>) -> bool {
    forall|i: int| 0 <= i && i + 32 <= s.len() ==> #[trigger] window_ok(s, i)
}

/// i 文字目からの 32 文字に、ID でない文字がある。
pub open spec fn window_ok(s: Seq<char>, i: int) -> bool {
    exists|j: int| i <= j < i + 32 && !is_id(#[trigger] s[j])
}

// ---- 補題 ----
proof fn run_len_props(s: Seq<char>)
    ensures
        run_len(s) <= s.len(),
        forall|k: int| 0 <= k < run_len(s) ==> is_id(#[trigger] s[k]),
        run_len(s) < s.len() ==> !is_id(s[run_len(s) as int]),
        s.len() > 0 && is_id(s[0]) ==> run_len(s) >= 1,
    decreases s.len()
{
    if s.len() > 0 && is_id(s[0]) {
        let t = s.drop_first();
        run_len_props(t);
        assert forall|k: int| 0 <= k < run_len(s) implies is_id(#[trigger] s[k]) by {
            if k > 0 { assert(s[k] == t[k - 1]); }
        }
        if run_len(s) < s.len() { assert(s[run_len(s) as int] == t[run_len(t) as int]); }
    }
}

/// 並び run（全部 ID の文字）の後ろが、空か ID でない文字なら、run_len はちょうど run の長さ。
proof fn run_len_exact(run: Seq<char>, rest: Seq<char>)
    requires
        forall|k: int| 0 <= k < run.len() ==> is_id(#[trigger] run[k]),
        rest.len() > 0 ==> !is_id(rest[0]),
    ensures run_len(run + rest) == run.len(),
{
    let s = run + rest;
    run_len_props(s);
    let n = run_len(s) as int;
    if n < run.len() { assert(s[n] == run[n]); }
    if n > run.len() { assert(s[run.len() as int] == rest[0]); }
}

/// flush が書くもの。
pub open spec fn flushed(run: Seq<char>) -> Seq<char> {
    if run.len() >= 32 { stars() } else { run }
}

pub proof fn redacted_flush(run: Seq<char>, rest: Seq<char>)
    requires
        forall|k: int| 0 <= k < run.len() ==> is_id(#[trigger] run[k]),
        rest.len() > 0 ==> !is_id(rest[0]),
    ensures redacted(run + rest) == flushed(run) + redacted(rest),
{
    let s = run + rest;
    run_len_exact(run, rest);
    if run.len() == 0 {
        assert(s =~= rest);
        assert(flushed(run) + redacted(rest) =~= redacted(rest));
    } else {
        assert(s[0] == run[0]);
        assert(s.subrange(0, run.len() as int) =~= run);
        assert(s.subrange(run.len() as int, s.len() as int) =~= rest);
    }
}

/// 性質 1: 結果に、32 文字以上続く ID の文字は無い。
pub proof fn prop1(s: Seq<char>)
    ensures
        no_long_run(redacted(s)),
        s.len() > 0 && !is_id(s[0]) ==> redacted(s).len() > 0 && !is_id(redacted(s)[0]),
        s.len() == 0 ==> redacted(s).len() == 0,
    decreases s.len()
{
    let r = redacted(s);
    if s.len() == 0 {
    } else {
        run_len_props(s);
        let n = run_len(s) as int;
        let (head, rest) = if is_id(s[0]) {
            (if n >= 32 { stars() } else { s.subrange(0, n) }, s.subrange(n, s.len() as int))
        } else {
            (seq![s[0]], s.drop_first())
        };
        prop1(rest);
        let q = redacted(rest);
        assert(r == head + q);
        assert forall|i: int| 0 <= i && i + 32 <= r.len() implies #[trigger] window_ok(r, i) by {
            if i >= head.len() {
                let i2 = i - head.len();
                assert(window_ok(q, i2));
                let j2 = choose|j: int| i2 <= j < i2 + 32 && !is_id(#[trigger] q[j]);
                assert(r[j2 + head.len()] == q[j2]);
            } else if !is_id(s[0]) || n >= 32 {
                assert(r[i] == head[i]);
                assert(!is_id(r[i]));
            } else {
                // 短い並びの直後の文字は ID の文字でない
                assert(rest.len() > 0);
                assert(rest[0] == s[n]);
                assert(r[head.len() as int] == q[0]);
            }
        }
    }
}

/// 性質 2: 32 文字以上続く ID の文字が無ければ、そのまま。
pub proof fn prop2(s: Seq<char>)
    requires no_long_run(s),
    ensures redacted(s) == s,
    decreases s.len()
{
    if s.len() > 0 {
        run_len_props(s);
        let n = if is_id(s[0]) { run_len(s) as int } else { 1 };
        if n >= 32 {
            assert(window_ok(s, 0));
            let j = choose|j: int| 0 <= j < 32 && !is_id(#[trigger] s[j]);
            assert(false);
        }
        let rest = s.subrange(n, s.len() as int);
        assert forall|i: int| 0 <= i && i + 32 <= rest.len() implies #[trigger] window_ok(rest, i) by {
            assert(window_ok(s, i + n));
            let j = choose|j: int| i + n <= j < i + n + 32 && !is_id(#[trigger] s[j]);
            assert(rest[j - n] == s[j]);
        }
        prop2(rest);
        if !is_id(s[0]) { assert(s.drop_first() =~= rest); }
        assert(redacted(s) =~= s);
    }
}

// ---- 確認: redact の約束が弱められていないこと ----
/// `redact` を呼ぶ側に立って、証明した性質をもう一度書く。`redact` の `ensures` を消す・弱める、`requires` を足す、
/// `redact` を証明の対象から外す（`verus!` の外に出すなど）のどれをしても、ここで失敗する。
#[allow(dead_code)]
fn check_redact(text: &str) {
    let _r = crate::redact(text);
    assert(_r@ == redacted(text@));
    assert(no_long_run(_r@));
    assert(no_long_run(text@) ==> _r@ == text@);
}

} // verus!
