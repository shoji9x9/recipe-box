//! ログに出す前に、文の中の ID を伏せる。
//!
//! `redact` が正しく動くことを、Verus で証明している。`requires`・`ensures`・`invariant`・`proof` などの注釈は
//! 証明のときだけ使い、アプリのビルドでは消える。証明した性質と動かし方は proofs/redact/README.md にある。
//! 注釈の中で使う仕様（`redacted` など）と補題は `proof` モジュールにある。

use vstd::prelude::*;

mod proof;
// 注釈の中だけで使うので、アプリのビルドでは使われない。
#[allow(unused_imports)]
use proof::*;

verus! {
/// ID の文字数。
pub const LEN: usize = 32;

/// ID に使う文字（16 進数の小文字）かを返す。
#[must_use]
pub const fn is_id_char(c: char) -> (r: bool)
    ensures r == is_id(c)
{
    c.is_ascii_digit() || matches!(c, 'a'..='f')
}

/// 文の中の、ID の形の文字の並び（16 進数の小文字 32 文字以上）を `***` に置き換える。
///
/// ワークスペースの ID は持ち主の証なので、ログに出す前に伏せる。
/// ID が続けて並んでいても伏せるよう、32 文字以上の並びをまとめて伏せる（ID でない長い 16 進数も伏せる）。
#[must_use]
// semicolon_if_nothing_returned: アプリのビルドで `proof { ... }` が空のブロックになり、`;` を付けるよう指摘されるため。
// needless_as_bytes: `as_bytes` を通す理由は、使う行のコメントにある。
#[allow(clippy::semicolon_if_nothing_returned, clippy::needless_as_bytes)]
// guide:start redact-ensures
pub fn redact(text: &str) -> (r: String)
    ensures
        r@ == redacted(text@),                      // 性質 3
        no_long_run(r@),                            // 性質 1
        no_long_run(text@) ==> r@ == text@,         // 性質 2
// guide:end redact-ensures
{
    let mut out = String::new();
    let mut run = String::new();
    let flush = |run: &mut String, out: &mut String|
        requires forall|k: int| 0 <= k < old(run)@.len() ==> is_id(#[trigger] old(run)@[k]),
        ensures
            final(run)@ == Seq::<char>::empty(),
            final(out)@ == old(out)@ + flushed(old(run)@),
    {
        proof { vstd::utf8::is_ascii_chars_encode_utf8(run@); reveal_strlit("***"); assert("***"@ =~= stars()); }
        // run.len() と同じバイト数。vstd の仕様では、String::len は無く、str::len は長さが usize に収まることを言っていないので、
        // どちらも分かる as_bytes を通して数える。
        if run.as_str().as_bytes().len() >= LEN {
            out.push_str("***");
        } else {
            out.push_str(run);
        }
        run.clear();
    };
    proof {
        assert(run@ + text@.subrange(0, text@.len() as int) =~= text@);
        assert(out@ + redacted(text@) =~= redacted(text@));
    }
    for c in it: text.chars()
        invariant
            it.seq() == text@,
            forall|k: int| 0 <= k < run@.len() ==> is_id(#[trigger] run@[k]),
            redacted(text@) == out@ + redacted(run@ + text@.subrange(it.index() as int, text@.len() as int)),
            forall|r: &mut String, o: &mut String| (forall|k: int| 0 <= k < r@.len() ==> is_id(#[trigger] r@[k])) ==> #[trigger] flush.requires((r, o)),
            forall|r: &mut String, o: &mut String| #[trigger] flush.ensures((r, o), ()) ==> final(r)@ == Seq::<char>::empty() && final(o)@ == o@ + flushed(r@),
    {
        let ghost rest = text@.subrange(it.index() as int, text@.len() as int);
        let ghost rest2 = text@.subrange(it.index() + 1, text@.len() as int);
        let ghost run0 = run@;
        let ghost out0 = out@;
        proof { assert(rest[0] == c); assert(rest =~= seq![c] + rest2); }
        if is_id_char(c) {
            run.push(c);
            proof { assert(run@ + rest2 =~= run0 + rest); }
        } else {
            proof { redacted_flush(run0, rest); assert(rest.drop_first() =~= rest2); }
            flush(&mut run, &mut out);
            out.push(c);
            proof {
                assert(run@ + rest2 =~= rest2);
                assert(out@ + redacted(rest2) =~= out0 + (flushed(run0) + (seq![c] + redacted(rest2))));
            }
        }
    }
    proof {
        redacted_flush(run@, Seq::empty());
        assert(run@ + text@.subrange(text@.len() as int, text@.len() as int) =~= run@ + Seq::<char>::empty());
        assert(out@ + (flushed(run@) + Seq::<char>::empty()) =~= out@ + flushed(run@));
        prop1(text@);
        if no_long_run(text@) { prop2(text@); }
    }
    flush(&mut run, &mut out);
    out
}

} // verus!

#[cfg(test)]
mod tests {
    use super::redact;

    #[test]
    fn ids_are_redacted() {
        let id = "0123456789abcdef0123456789abcdef";
        assert_eq!(
            redact(&format!("cannot delete photos/{id}/{id}/{id}: 500")),
            "cannot delete photos/***/***/***: 500"
        );
        // 続けて並んだ ID も伏せる。短い 16 進数（31 文字以下）は残す。
        let short = &id[1..];
        assert_eq!(
            redact(&format!("{id}{id} 1f {short}")),
            format!("*** 1f {short}")
        );
    }
}
