#!/usr/bin/env python3
"""苦手語の診断：reviews から失敗プロファイルを算出し、モデルに混同候補と記憶の手がかりを生成させる。

  weak_profiles(con)   統計（確定的・毎回現算、キャッシュしない）：語ごとに「直近10回で
                       忘れた+難しい」を数え、bad>=2 かつ直近5回に1回以上失敗なら苦手とする
                       （良い評価が続けば自動卒業）。単一題型だけ悪い場合のみ方向ラベルを付ける。
  ensure_hints(con)    苦手語のうちヒント未生成・語データ変化分だけモデルに問い、
                       data/diagnosis_hints.json に {identifier: {hash, confusions, hook}} を蓄積。
                       判定は llm_judge と同じ作法（キャッシュ・検証・失敗しても落とさない）。
                       サーバの常駐ループが毎時間呼ぶ。手動: python tools/diagnose.py [--force]
"""
import json
import os
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import llm_judge  # noqa: E402
from common import APP_DB, kata2hira  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HINTS_PATH = os.path.join(ROOT, "data", "diagnosis_hints.json")
VERDICTS_PATH = os.path.join(ROOT, "data", "build", "diag_verdicts.json")

TRAIL, TRAIL_RECENT = 10, 5
DIR_LABEL = {"kanji": "読みに弱い", "reading": "表記に弱い", "audio": "聴解に弱い"}

MODE_DESC = {   # プロンプト用：各題型で何を問われているか
    "kanji": "漢字問題（漢字を見て読みを思い出す）",
    "reading": "読み問題（かなを見て漢字表記を思い出す）",
    "audio": "聴解（音を聞いて語と意味を思い出す）",
}


def weak_profiles(con):
    """{identifier: {bad, n, by_mode, n_mode, dir}}。苦手でない語は含めない。"""
    per = {}
    for ident, rating, mode in con.execute(
            "select identifier, rating, mode from reviews order by id"):
        per.setdefault(ident, []).append((rating, mode))
    out = {}
    for ident, rs in per.items():
        rs = rs[-TRAIL:]
        bad = [m for r, m in rs if r <= 2]
        if len(bad) < 2 or not any(True for _ in rs[-TRAIL_RECENT:] if _[0] <= 2):
            continue
        by, nb = {}, {}
        for r, m in rs:
            nb[m] = nb.get(m, 0) + 1
            if r <= 2:
                by[m] = by.get(m, 0) + 1
        # 方向ラベルは「その題型だけ半分以上失敗」のときのみ（複数題型が悪いなら全面弱とみなす）
        dirs = [m for m, b in by.items() if b >= 2 and nb[m] >= 2 and b * 2 >= nb[m]]
        out[ident] = {"bad": len(bad), "n": len(rs), "by_mode": by, "n_mode": nb,
                      "dir": DIR_LABEL[dirs[0]] if len(dirs) == 1 else None}
    return out


def load_hints(path=None):
    # デフォルト引数にすると定義時のパスに固定される（テストで差し替えた時こっそり読みに行く）ので呼び出し時に解決
    try:
        return json.load(open(path or HINTS_PATH, encoding="utf-8"))
    except Exception:
        return {}


def _word_data(row):
    """モデルに見せる語データ（兼キャッシュハッシュの入力）。senses は中文の意味列。"""
    return json.dumps({
        "headline": row[0], "reading": row[1], "alt": json.loads(row[2] or "[]"),
        "senses": json.loads(row[3] or "[]"), "jpn_defs": json.loads(row[4] or "[]"),
    }, ensure_ascii=False, sort_keys=True)


def _wrong_answers(con, ident, readings):
    """漢字問題で実際に入力して外れた読み（新しい順・重複除去）。個人化辨析の原料。"""
    out, seen = [], set()
    for (a,) in con.execute(
            "select answer from reviews where identifier=? and answer is not null order by id desc limit 12",
            (ident,)):
        norm = kata2hira(a.replace(" ", "").replace("　", "").strip())
        if norm and norm not in readings and norm not in seen:
            seen.add(norm)
            out.append(norm)
    return out[:4]


def _prompt(word, prof, wrong):
    parts = [f"{MODE_DESC.get(m, m)}で {b}/{prof['n_mode'][m]} 回失敗" for m, b in prof["by_mode"].items()]
    wrong_line = (f"\nこの学習者が漢字問題で実際に入力した誤読（新しい順）：{'、'.join(wrong)}"
                  "\n→ hook はまずこの誤読を直接矯正すること（なぜそう打ちがちか、正しい読みとの差を一句で）。"
                  if wrong else "")
    return f"""ユーザーは中国語母語の日本語学習者。以下の単語を繰り返し忘れている
（直近{prof['n']}回の復習で「忘れた/難しい」{prof['bad']}回：{'、'.join(parts)}）。

単語データ：
{word}
{wrong_line}

この学習者がこの単語を何と混同しそうか、なかなか覚えられない理由を推測し、
混同候補と記憶の手がかりを JSON だけで出力せよ（前後に説明文を書かない）：
{{"confusions": [{{"word": "混同しそうな語（和文表記）", "type": "同音|形近|日中同形異義|送り仮名|類義", "hint": "中国語で一行、違いを突く説明"}}], "hook": "中国語一句の記憶の手がかり（語源・連想・構造）。なければ空文字列"}}

要件：
- confusions は学習者の語彙リストに限らず実在する常用語・常见表現のみ。最大3件、ありそうな順に。
- 日中同形異義（中国語と字面が同じで意味がずれる）は学習者の典型ミスなので真っ先にチェックする。
- hook/hint はどれも短く。確信のないものは作らない。何もなければ空リスト・空文字でよい。"""


def _clean(verdict):
    """モデル出力の入口検証＋整形。confusions の各項は word/hint が非空文字列のみ残す。"""
    if not isinstance(verdict, dict):
        return None
    cs = verdict.get("confusions")
    if not isinstance(cs, list):
        return None
    clean = []
    for c in cs[:3]:
        if isinstance(c, dict) and isinstance(c.get("word"), str) and isinstance(c.get("hint"), str) \
                and c["word"].strip() and c["hint"].strip():
            clean.append({"word": c["word"].strip(), "hint": c["hint"].strip()})
    hook = verdict.get("hook")
    if not isinstance(hook, str):
        hook = ""
    return {"confusions": clean, "hook": hook.strip()}


def ensure_hints(con, profiles=None, force=False):
    """苦手語のヒントを最新化する。モデル不可達・検証落ちの語は次回（1時間後）再試行。"""
    profiles = profiles if profiles is not None else weak_profiles(con)
    if not profiles:
        return
    hints = load_hints()
    tasks, meta = [], {}
    for ident in profiles:
        row = con.execute(
            "select headline, reading, alt_readings, senses, jpn_defs from words where identifier=?",
            (ident,)).fetchone()
        if row is None:
            continue
        word = _word_data(row)
        # 実際の誤読は判定対象の一部：誤答が増えたら（翌日の）ヒントも作り直す
        readings = {kata2hira(r) for r in [row[1]] +
                    [a.get("r") for a in json.loads(row[2] or "[]") if a.get("r")]}
        wrong = _wrong_answers(con, ident, readings)
        # key に ident を含める：語データが同じでも別々の語は別々に判定する。
        # 誤読サフィックスは中身がある時だけ付ける（空なら旧 key のまま＝既存キャッシュがそのまま生きる）
        key = llm_judge.task_key("diag:" + ident, "v1",
                                 word + ("\n誤読:" + ",".join(wrong) if wrong else ""))
        h = key.split(":")[-1]
        entry = hints.get(ident)
        if not force and entry and entry.get("hash") == h:
            continue
        tasks.append((key, _prompt(word, profiles[ident], wrong)))
        meta[key] = (ident, h)

    if tasks:
        verdicts = llm_judge.judge(tasks, cache_path=VERDICTS_PATH, quiet=True,
                                    rejudge=force, validate=lambda k, v: _clean(v) is not None)
        made = []
        for key, (ident, h) in meta.items():
            clean = _clean(verdicts.get(key))
            if clean:
                hints[ident] = {"hash": h, **clean}
                made.append(ident)
        _save(hints)
        # 検証落ちの語はエントリを書かない → 次回の tick で再試行（一時的な失敗は自然に回復）
        print(f"苦手ヒント生成: 試行 {len(tasks)} / 成立 {len(made)}（苦手語 {len(profiles)}）", flush=True)


def _save(hints):
    os.makedirs(os.path.dirname(HINTS_PATH), exist_ok=True)
    tmp = HINTS_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(hints, f, ensure_ascii=False, indent=1)
    os.replace(tmp, HINTS_PATH)


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", default=APP_DB)
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    con = sqlite3.connect(args.db)
    profiles = weak_profiles(con)
    print(f"苦手語 {len(profiles)} 語（直近{TRAIL}回で2回以上忘れた+難しい、直近{TRAIL_RECENT}回に1回以上失敗）")
    for ident, p in sorted(profiles.items(), key=lambda x: -x[1]["bad"]):
        row = con.execute("select headline from words where identifier=?", (ident,)).fetchone()
        name = row[0] if row else ident
        print(f"  {name}  bad={p['bad']}/{p['n']}  by={p['by_mode']}"
              + (f"  dir={p['dir']}" if p["dir"] else ""))
    ensure_hints(con, profiles, force=args.force)
