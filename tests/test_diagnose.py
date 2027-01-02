#!/usr/bin/env python3
"""苦手診断の回帰テスト：.venv/bin/python tests/test_diagnose.py

  - weak_profiles：直近10回窓・卒業（直近5回全できた）・方向ラベル（単一題型のみ悪い時だけ付く）
  - ensure_hints：モデル出力の検証・整形・キャッシュ（語データ不変なら再問しない）・
    語データ変化で再生成・畸形出力は入れず次回再試行
  - weak_payload：統計とヒントの統合、非苦手語は None
モデル境界（llm_judge._call / reachable）だけモック：それ以外は本物の実装を走らせる。
"""
import importlib.util
import json
import os
import sqlite3
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
fails = []


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + (("  " + str(detail)) if detail else ""))
    if not ok:
        fails.append(name)


def load_module(name, rel):
    spec = importlib.util.spec_from_file_location(name, os.path.join(ROOT, rel))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


diagnose = load_module("mk_diagnose_under_test", "tools/diagnose.py")
server = load_module("mk_server_for_weak", "app/server.py")
llm_judge = sys.modules["llm_judge"]


def make_db():
    con = sqlite3.connect(":memory:")
    con.execute("create table words (identifier text primary key, headline text, reading text,"
                " alt_readings text, senses text, jpn_defs text)")
    con.execute("create table reviews (id integer primary key autoincrement, identifier text,"
                " rating integer, mode text, reviewed_at text, answer text)")
    return con


def add_word(con, ident, senses='[{"zh":["规模"]}]'):
    con.execute("insert into words values (?,?,?,?,?,?)",
                (ident, "きぼ【規模】", "きぼ", "[]", senses, '[{"text":"物事の大きさ"}]'))


def add_reviews(con, ident, ratings, mode="kanji", answers=None):
    for i, r in enumerate(ratings):
        con.execute("insert into reviews (identifier, rating, mode, reviewed_at, answer) values (?,?,?,?,?)",
                    (ident, r, mode, "2026-01-01T00:00:00",
                     answers[i] if answers and i < len(answers) else None))


con = make_db()
# A：早期に2回失敗したが直近5回全てできた → 卒業
add_word(con, "A")
add_reviews(con, "A", [1, 2, 3, 3, 3, 4, 3, 4, 3, 4])
# B：ほぼ全部失敗 → 苦手
add_word(con, "B")
add_reviews(con, "B", [1, 2, 1, 2, 1, 3, 2, 1, 3, 2])
# C：漢字題型だけ連敗、他はできている → 読み方向
add_word(con, "C")
add_reviews(con, "C", [3, 4], "reading")
add_reviews(con, "C", [4], "audio")
add_reviews(con, "C", [1, 2], "kanji")
# D：漢字・読み両方連敗 → 方向なし
add_word(con, "D")
add_reviews(con, "D", [1, 2], "kanji")
add_reviews(con, "D", [1, 2], "reading")
# E：1回だけ失敗 → 苦手ではない
add_word(con, "E")
add_reviews(con, "E", [1, 3, 4, 3, 3, 4, 4, 3, 4, 4])

prof = diagnose.weak_profiles(con)
check("卒業（直近5回できた語は外れる）", "A" not in prof)
check("苦手判定", "B" in prof and prof["B"]["bad"] == 8)
check("単一題型なら方向ラベル", prof.get("C", {}).get("dir") == "読みに弱い")
check("複数題型が悪ければ方向なし", prof.get("D", {}).get("dir") is None)
check("1回失敗は苦手ではない", "E" not in prof)


# ---- ensure_hints（モデル境界だけ差し替え） ----
tmp = tempfile.mkdtemp()
diagnose.HINTS_PATH = os.path.join(tmp, "hints.json")
diagnose.VERDICTS_PATH = os.path.join(tmp, "verdicts.json")

calls = []


def fake_call(prompt, url=None, model=None):
    # 本物の llm_judge._call と同じく「解析済みオブジェクト」を返す
    calls.append(prompt)
    return {
        "confusions": [
            {"word": "工場", "type": "同音", "hint": "工場は場所、規模は物事の大きさ。"},
            {"word": "", "hint": "空の word は捨てられる"},
            {"word": "公証", "hint": ""},
        ],
        "hook": " きぼの『模』に『う』はない。 "}


llm_judge.reachable = lambda *a, **k: True
llm_judge._call = fake_call

diagnose.ensure_hints(con, prof)
hints = json.load(open(diagnose.HINTS_PATH, encoding="utf-8"))
n0 = len(calls)
check("新規問い合わせは苦手語の分だけ", n0 == len([k for k in prof if k in ("B", "C", "D")]), n0)
check("ヒントは検証を通った項だけ残る", hints["B"]["confusions"] == [
    {"word": "工場", "hint": "工場は場所、規模は物事の大きさ。"}], hints["B"].get("confusions"))
check("hook は trim されて保存", hints["B"]["hook"] == "きぼの『模』に『う』はない。")
check("confusions 付き hash 記録", all("hash" in hints[k] for k in ("B", "C", "D")))

diagnose.ensure_hints(con)
check("語データ不変なら再問しない", len(calls) == n0)

# 語データ（senses）を変える → その語だけ再生成
con.execute("update words set senses=? where identifier='C'", ('[{"zh":["气派"]}]',))
diagnose.ensure_hints(con)
check("語データ変化で再問", len(calls) == n0 + 1)

# 畸形出力 → エントリ不入り・クラッシュせず、次回再試行
bad = json.load(open(diagnose.HINTS_PATH, encoding="utf-8"))
con.execute("update words set senses=? where identifier='D'", ('[{"zh":["另一义"]}]',))
llm_judge._call = lambda *a, **k: None   # _parse が畸形テキストを弾いたのと同じ状態
diagnose.ensure_hints(con)
bad = json.load(open(diagnose.HINTS_PATH, encoding="utf-8"))
check("畸形出力はクラッシュせずエントリ不入り", "D" not in bad or bad["D"]["hash"] == bad.get("D", {}).get("hash", ""))

# 空の confusions + hook は「判定済み」として保存 → 再問しない
llm_judge._call = lambda *a, **k: {"confusions": [], "hook": "語源で覚える"}
con.execute("update words set senses=? where identifier='D'", ('[{"zh":["第三义"]}]',))
diagnose.ensure_hints(con)
n1 = len(calls)
diagnose.ensure_hints(con)
after = json.load(open(diagnose.HINTS_PATH, encoding="utf-8"))
check("空判定も保存されて再問しない", len(calls) == n1 and after["D"]["hook"] == "語源で覚える")


# ---- weak_payload（server 側の統合） ----
w = server.weak_payload(prof, hints, "B")
check("weak_payload 統計+ヒント統合",
      w["bad"] == 8 and w["confusions"][0]["word"] == "工場" and w["hook"])
check("非苦手語は None", server.weak_payload(prof, hints, "A") is None)
check("苦手だがヒント未生成でも統計は出る",
      server.weak_payload({"A": prof["B"]}, {}, "A")["bad"] == 8)

# ---- 実際の誤読が prompt と key に入る ----
con2 = make_db()
add_word(con2, "F")
add_reviews(con2, "F", [1, 2], "kanji", answers=["きぼう", "キボ"])
prof2 = diagnose.weak_profiles(con2)
llm_judge._call = lambda p, *a, **k: {"confusions": [], "hook": "x"}
prompts = []
def spy_call(p, *a, **k):
    prompts.append(p)
    return {"confusions": [], "hook": "x"}
llm_judge._call = spy_call
diagnose.ensure_hints(con2, prof2)
check("誤読（正規化済み・重複除去）が prompt に乗る",
      prompts and "誤読" in prompts[0] and "きぼう" in prompts[0] and "きぼ" + "\n" not in prompts[0])
n2 = len(prompts)
diagnose.ensure_hints(con2, prof2)
check("誤読が変わらなければ再問しない", len(prompts) == n2)
add_reviews(con2, "F", [2], "kanji", answers=["きむ"])      # 新たな別の誤読
diagnose.ensure_hints(con2, prof2)
check("新しい誤読でヒントを作り直す", len(prompts) == n2 + 1 and "きむ" in prompts[-1])
# 正解を打った記録は誤読に数えない
con3 = make_db()
add_word(con3, "G")
add_reviews(con3, "G", [1, 2], "kanji", answers=["きぼ", "きぼ"])
p3 = diagnose._prompt("{}", diagnose.weak_profiles(con3)["G"],
                      diagnose._wrong_answers(con3, "G", {"きぼ"}))
check("正解と一致する入力は誤読に入れない", "誤読" not in p3)

print()
print("FAILURES:", fails if fails else "none")
sys.exit(1 if fails else 0)
