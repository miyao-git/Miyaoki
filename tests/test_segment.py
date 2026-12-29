#!/usr/bin/env python3
"""长按选词服务端分词回归测试：.venv/bin/python tests/test_segment.py

覆盖 _segment_at（SudachiPy 取词典形）与 /api/lookup 的候选合并：
  - 生じ→生じる（normalized_form）、感じ→感じる：前端 Intl.Segmenter+手写还原漏检的那类词
  - 两形并存（生ずる/生じる、降りる/下りる）候选里两个都在，在库命中哪个用哪个
  - 标点落点 / 空文本 / 越界落点不返回 seg；UTF-16 落点（含 emoji 前缀）映射正确
依赖 sudachipy + sudachidict_core（见 requirements.txt），缺依赖时整组 FAIL 而不是静默跳过。
"""
import importlib.util
import os
import sqlite3
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fails = []


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + (("  " + str(detail)) if detail else ""))
    if not ok:
        fails.append(name)


def load_server(db_path):
    os.environ["MONOKAKIDO_DB"] = db_path
    spec = importlib.util.spec_from_file_location("mk_server_seg_test", os.path.join(ROOT, "app/server.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


tmp = tempfile.mkdtemp()
db_path = os.path.join(tmp, "t.db")
con = sqlite3.connect(db_path)
con.executescript("""
CREATE TABLE words (identifier text, headline text, reading text, primary_form text,
                    forms text, jlpt text, freq_rank int, archived int, archive_reason text, alt_readings text);
CREATE TABLE cards (identifier text, state int, reps int);
INSERT INTO words VALUES ('w-shojiru', '生じる', 'しょうじる', '生じる', '[]', null, null, 0, null, '');
INSERT INTO words VALUES ('w-kanzuru', '感ずる', 'かんずる', '感ずる', '[]', null, null, 0, null, '');
INSERT INTO cards VALUES ('w-shojiru', 0, 0), ('w-kanzuru', 0, 0);
""")
con.commit()
con.close()

server = load_server(db_path)
seg_at = server._segment_at

S = "初めての例が生じ、新しい規則をそれに適用した。"
r = seg_at(S, S.index("生"))
check("生じ→lemma 生じる", r is not None and r[0]["lemma"] == "生じる" and r[0]["surface"] == "生じ", r)
check("生じ 候选含 生ずる/生じる/生じ", r is not None and r[1][:3] == ["生じる", "生ずる", "生じ"], r and r[1])

r = seg_at("彼は感じて起きた。", 3)
check("感じ→lemma 感じる, 候选含感ずる", r is not None and r[0]["lemma"] == "感じる" and "感ずる" in r[1], r)

r = seg_at("彼は降りた。", 3)
check("降り 候选含 降りる/下りる 两形", r is not None and "降りる" in r[1] and "下りる" in r[1], r)

check("标点落点无 seg", seg_at(S, S.index("、")) is None)
check("空文本/负落点无 seg", seg_at("", 0) is None and seg_at(S, -1) is None)
check("文末落点夹到末字", seg_at("生じ", 99) is not None and seg_at("生じ", 99)[0]["lemma"] == "生じる")

E = "😀生じ"
r = seg_at(E, 2)   # emoji 占 2 个 UTF-16 code unit，落点在 生 上
check("emoji 前缀的 UTF-16 落点映射", r is not None and r[0]["lemma"] == "生じる", r)

# /api/lookup 合并：前端只传切错的候选「生」，服务端 seg 也能命中词典形
r = server.lookup(server.LookupIn(texts=["生"], text=S, offset=S.index("生")))
ids = [it["identifier"] for it in r["items"]]
check("lookup 经 seg 命中生じる（前端候选是错的 生）", "w-shojiru" in ids, r)
check("lookup 返回 seg.lemma", r.get("seg", {}).get("lemma") == "生じる", r.get("seg"))

r = server.lookup(server.LookupIn(texts=["感じ"], text="彼は感じて起きた。", offset=3))
ids = [it["identifier"] for it in r["items"]]
check("lookup 经 dictionary_form 变体命中感ずる", "w-kanzuru" in ids, r)

r = server.lookup(server.LookupIn(texts=["生じる"]))
check("无 text 时 seg 为 None（旧调用兼容）", r.get("seg") is None and "w-shojiru" in [it["identifier"] for it in r["items"]], r.get("seg"))

print(f"\n{len(fails)} FAILURES" if fails else "\nALL PASS")
sys.exit(1 if fails else 0)
