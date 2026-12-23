//! 差分テスト: Lean のモデル（proofs/redact/lean/Redact/Model.lean）と Rust の `redact` に同じ入力を渡し、結果を比べる。
//!
//! Lean の証明はモデルについてのものなので、モデルが Rust と同じ動きをすることを、ここで確かめる。
//! Lean が要るので、`cargo test` では飛ばす。`mise run proofs` が、モデルをビルドしてから動かす。
//! proptest などの専用のライブラリを使わない理由は、docs/architecture.md の「証明の道具を選んだ理由」にある。

use std::io::Write as _;
use std::process::{Command, Stdio};

use redact::{LEN, is_id_char, redact};

/// 乱数で作る入力の数。
const RANDOM_CASES: usize = 20_000;

/// 乱数の種。失敗を同じ入力で再現できるよう、固定する。
const SEED: u64 = 128;

/// 範囲のすぐ外の文字（`/`・`:`・`` ` ``・`g`）、大文字、置き換えた後の文字、改行、数字に見える文字、日本語、絵文字。
const OTHERS: [char; 13] = [
    '/', ':', '`', 'g', 'A', 'F', '*', ' ', '\n', '\0', '０', 'あ', '🍳',
];

const ID_CHARS: [char; 16] = [
    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f',
];

/// Lean のモデルを動かし、標準出力を行ごとに返す。
fn run_model(mode: &str, input: String) -> Vec<String> {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../proofs/redact/lean/.lake/build/bin/redact-model"
    );
    let mut child = Command::new(path)
        .arg(mode)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("Lean のモデルを動かせない（mise run proofs で動かす）");
    let mut stdin = child.stdin.take().expect("標準入力がある");
    // 書き終わる前に出力がたまって止まらないよう、別のスレッドで書く。
    let writer = std::thread::spawn(move || stdin.write_all(input.as_bytes()));
    let output = child
        .wait_with_output()
        .expect("Lean のモデルの終わりを待てる");
    assert!(output.status.success(), "Lean のモデルが失敗した");
    writer
        .join()
        .expect("書き込みのスレッドが終わる")
        .expect("入力を書ける");
    String::from_utf8(output.stdout)
        .expect("出力は UTF-8")
        .lines()
        .map(str::to_owned)
        .collect()
}

/// 文字列を、文字の番号を空白で区切った 1 行にする。
fn encode(text: &str) -> String {
    let codes: Vec<String> = text.chars().map(|c| u32::from(c).to_string()).collect();
    codes.join(" ")
}

/// 乱数（splitmix64）。
struct Random(u64);

impl Random {
    fn below(&mut self, limit: usize) -> usize {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^= z >> 31;
        usize::try_from(z % limit as u64).expect("limit より小さい")
    }

    fn pick<T: Copy>(&mut self, items: &[T]) -> T {
        items[self.below(items.len())]
    }
}

/// 境目の長さの並びの前後に、ほかの文字を置いたもの。
fn boundary_cases() -> Vec<String> {
    let mut cases = vec![String::new()];
    for len in [0, 1, LEN - 1, LEN, LEN + 1, LEN * 2] {
        let run: String = ID_CHARS.iter().cycle().take(len).collect();
        cases.push(run.clone());
        for other in OTHERS {
            cases.push(format!("{other}{run}"));
            cases.push(format!("{run}{other}"));
            cases.push(format!("{run}{other}{run}"));
        }
    }
    cases
}

/// ID の文字の並び（境目の長さを多めにする）と、ほかの文字を、交互に並べたもの。
fn random_case(random: &mut Random) -> String {
    let mut text = String::new();
    for _ in 0..random.below(5) {
        let len = match random.below(3) {
            0 => random.below(LEN * 2 + 2),
            _ => LEN - 2 + random.below(5),
        };
        text.extend((0..len).map(|_| random.pick(&ID_CHARS)));
        text.extend((0..random.below(3)).map(|_| random.pick(&OTHERS)));
    }
    text
}

#[test]
#[ignore = "Lean が要る（mise run proofs で動かす）"]
fn redact_matches_lean_model() {
    let mut random = Random(SEED);
    let mut cases = boundary_cases();
    cases.extend((0..RANDOM_CASES).map(|_| random_case(&mut random)));

    let input: String = cases.iter().map(|case| encode(case) + "\n").collect();
    let results = run_model("redact", input);

    assert_eq!(results.len(), cases.len(), "結果の数が入力の数と違う");
    for (case, result) in cases.iter().zip(&results) {
        assert_eq!(&encode(&redact(case)), result, "入力: {case:?}");
    }
}

#[test]
#[ignore = "Lean が要る（mise run proofs で動かす）"]
fn is_id_char_matches_lean_model_for_every_char() {
    let expected: String = (char::MIN..=char::MAX).filter(|&c| is_id_char(c)).collect();
    assert_eq!(run_model("id-chars", String::new()), [encode(&expected)]);
}
