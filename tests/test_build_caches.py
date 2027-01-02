#!/usr/bin/env python3
"""构建管线缓存的回归测试：.venv/bin/python tests/test_build_caches.py
覆盖（PITFALLS.md 构建/缓存条目）：
  - sync.py push --detach 的远程命令确实是 setsid+nohup、默认路径仍是前台直跑
  - build_dict 跑完后 tomoshi.db 的 forms/jpn_defs 索引存在
  - build_audio 的 _sig 跳过：未变全跳过、headline 变了只重算那词
  - build_examples 的匹配/复核缓存：冷跑建缓存、热跑全命中路径不崩且产物一致
    （热跑全命中路径曾经因 zh_ids 未定义崩溃、还被旧产物比对测出假通过，故这里先删产物再跑）
"""
import importlib.util
import json
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import types

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PY = sys.executable
fails = []


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + (("  " + str(detail)) if detail else ""))
    if not ok:
        fails.append(name)


def run(cmd, **kw):
    return subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=600, **kw)


FIXTURE = [
    {"identifier": "test-taisaku", "headline": "対策【たいさく】"},
    {"identifier": "test-masumasu", "headline": "ますます【ますます】"},
]


def write_fixture(path, rows=FIXTURE):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False)


def test_sync_detach():
    spec = importlib.util.spec_from_file_location("mk_sync_under_test", os.path.join(ROOT, "tools", "sync.py"))
    sync = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sync)
    recorded = []
    sync.ssh = lambda c, cmd: recorded.append(cmd)
    sync.rsync = lambda *a, **k: None
    sync.code_hash = lambda: "deadbeef"
    orig_run = sync.subprocess.run
    sync.subprocess.run = lambda *a, **k: types.SimpleNamespace(stdout="", stderr="", returncode=0)
    cfg = {"host": "u@h", "key": "k", "dir": "/opt/monokakido"}
    try:
        recorded.clear()
        sync.push(cfg, detach=True)
        cmd = recorded[-1] if recorded else ""
        check("sync --detach 用 setsid+nohup 后台启动",
              "setsid nohup bash -c" in cmd and "/tmp/mk-build.log" in cmd, cmd[:80])
        recorded.clear()
        sync.push(cfg, detach=False)
        cmd = recorded[-1] if recorded else ""
        check("sync 默认路径仍前台直跑构建链", "merge_pending.py" in cmd and "nohup" not in cmd, cmd[:80])
        # pull_db 回拉备份走 rsync（原 rsync_back 已合并进 rsync，delete=False 默认即原行为）
        sync_root_bak = sync.ROOT
        sync.ROOT = tempfile.mkdtemp(prefix="mk-sync-test-")
        sync.subprocess.run = lambda *a, **k: types.SimpleNamespace(stdout="/opt/monokakido/data/backup/x.db\n", stderr="", returncode=0)
        rsync_calls = []
        sync.rsync = lambda c, src, dst, delete=False: rsync_calls.append((src, dst, delete))
        try:
            sync.pull_db(cfg)
            check("pull_db 用 rsync 回拉备份", len(rsync_calls) == 1 and rsync_calls[0][1].endswith("vps_backup/"), rsync_calls)
        finally:
            sync.ROOT = sync_root_bak
    finally:
        sync.subprocess.run = orig_run


def test_build_dict_indexes(tmp):
    bm = os.path.join(tmp, "bm-dict.json")
    write_fixture(bm)
    out = os.path.join(tmp, "dict.json")
    r = run([PY, "tools/build_dict.py", "--bookmarks", bm, "--out", out])
    ok = r.returncode == 0 and os.path.exists(out)
    n = len(json.load(open(out))) if ok else -1
    check("build_dict 跑通(子集书签)", ok and n == 2, r.stderr.strip().splitlines()[-1:] )
    con = sqlite3.connect(f"file:{ROOT}/sources/tomoshi.db?mode=ro", uri=True)
    names = {row[0] for row in con.execute("select name from sqlite_master where type='index'")}
    con.close()
    check("tomoshi 索引存在", {"idx_forms_text", "idx_jpn_defs_entry"} <= names, sorted(names & {"idx_forms_text", "idx_jpn_defs_entry"}))


def test_build_audio_sig(tmp):
    bm = os.path.join(tmp, "bm-audio.json")
    write_fixture(bm)
    meta = os.path.join(tmp, "audio.json")
    r1 = run([PY, "tools/build_audio.py", "--bookmarks", bm, "--meta", meta])
    check("build_audio 冷跑", r1.returncode == 0 and "缓存跳过 0/2" in r1.stderr, r1.stderr.strip().splitlines()[-2:])
    data1 = json.load(open(meta)) if os.path.exists(meta) else {}
    r2 = run([PY, "tools/build_audio.py", "--bookmarks", bm, "--meta", meta])
    data2 = json.load(open(meta)) if os.path.exists(meta) else {}
    check("build_audio 热跑全跳过", r2.returncode == 0 and "缓存跳过 2/2" in r2.stderr, r2.stderr.strip().splitlines()[-2:])
    check("build_audio 跳过后产物不变", data1 == data2)
    rows = [dict(x) for x in FIXTURE]
    rows[0]["headline"] = "対策【たいざく】"
    write_fixture(bm, rows)
    r3 = run([PY, "tools/build_audio.py", "--bookmarks", bm, "--meta", meta])
    check("build_audio headline 变了只重算那词", r3.returncode == 0 and "缓存跳过 1/2" in r3.stderr, r3.stderr.strip().splitlines()[-2:])


def test_build_examples_cache(tmp):
    sys.path.insert(0, os.path.join(ROOT, "tools"))
    import build_examples as be

    bdir = os.path.join(tmp, "build")
    os.makedirs(bdir, exist_ok=True)
    bm = os.path.join(tmp, "bm-ex.json")
    write_fixture(bm)
    out = os.path.join(tmp, "examples.json")
    argv = ["build_examples.py", "--bookmarks", bm, "--out", out, "--no-llm"]
    real_dict = os.path.join(ROOT, "data", "build", "dict.json")
    if os.path.exists(real_dict):
        argv += ["--dict", real_dict]
    old_argv, old_build = sys.argv, be.BUILD
    be.BUILD = bdir
    try:
        sys.argv = argv
        be.main()  # 冷跑：建 ranked/verify 缓存
        cold = json.load(open(out)) if os.path.exists(out) else {}
        check("build_examples 冷跑产出例句", len(cold.get("test-taisaku", [])) >= 1, f"entries={len(cold)}")
        check("ranked/verify 缓存已落盘",
              os.path.exists(os.path.join(bdir, "ranked_cache.json")) and os.path.exists(os.path.join(bdir, "verify_cache.json")))
        # 热跑（全命中路径）：先删产物，崩溃时必然露馅，不许拿旧文件比对
        os.remove(out)
        sys.argv = argv
        be.main()
        check("build_examples 热跑全命中不崩且重写产物", os.path.exists(out))
        warm = json.load(open(out)) if os.path.exists(out) else {}
        check("build_examples 热跑产物与冷跑一致", warm == cold)
    except Exception as e:
        check("build_examples 缓存路径无异常", False, repr(e))
    finally:
        sys.argv = old_argv
        be.BUILD = old_build


def test_common_and_build_db(tmp):
    sys.path.insert(0, os.path.join(ROOT, "tools"))
    import common

    check("common.jdump(None) 是 SQL NULL 而不是 \"null\"", common.jdump(None) is None)
    check("common.jdump/jload 往返", common.jload(common.jdump({"a": 1}), {}) == {"a": 1})
    check("common.jload 坏数据回 default", common.jload("{坏", []) == [] and common.jload(None, {}) == {})
    con = sqlite3.connect(":memory:")
    con.execute("create table words (identifier text)")
    common.ensure_column(con, "alt_readings")
    common.ensure_column(con, "alt_readings")   # 幂等：重复调用不报错、不重复加列
    cols = [r[1] for r in con.execute("pragma table_info(words)")]
    con.close()
    check("common.ensure_column 幂等", cols.count("alt_readings") == 1, cols)

    bm = os.path.join(tmp, "bm-db.json")
    write_fixture(bm)
    empty = os.path.join(tmp, "empty.json")
    with open(empty, "w") as f:
        f.write("{}")
    db = os.path.join(tmp, "smoke.db")
    r = run([PY, "tools/build_db.py", "--bookmarks", bm, "--dict", empty, "--examples", empty,
             "--audio-meta", empty, "--audio-dir", os.path.join(tmp, "noaudio"), "--db", db])
    n = cards = -1
    if os.path.exists(db):
        c = sqlite3.connect(db)
        n = c.execute("select count(*) from words").fetchone()[0]
        cards = c.execute("select count(*) from cards").fetchone()[0]
        c.close()
    check("build_db 子集冒烟：词与卡片入库", r.returncode == 0 and n == 2 and cards == 2, (r.returncode, n, cards))


def test_overrides(tmp):
    """修复持久层：改读音（音频善后）/删例句记进 overrides.json，重建不被冲掉，
    merge_variants 后续并入的异读也不丢。隔离用 MONOKAKIDO_OVERRIDES 指到 tmp。"""
    sys.path.insert(0, os.path.join(ROOT, "tools"))
    import overrides

    ov_path = os.path.join(tmp, "overrides.json")
    # 进程内的调用也指到 tmp（只靠环境变量的话，子进程隔离了、这里还是写真实 data/）
    overrides.PATH = ov_path
    audio_dir = os.path.join(tmp, "audio")
    os.makedirs(os.path.join(audio_dir, "words_edge"), exist_ok=True)
    env = {**os.environ, "MONOKAKIDO_OVERRIDES": ov_path}

    # headline 格式和生产数据一致：読み【漢字】。例句用真实的 examples.json 路径
    # （传空文件会把例句重导成空，删例句的修复就调不出效果）
    bm = os.path.join(tmp, "bm-ov.json")
    write_fixture(bm, [{"identifier": "test-taisaku", "headline": "たいさく【対策】"}])
    empty = os.path.join(tmp, "empty-ov.json")
    with open(empty, "w") as f:
        f.write("{}")
    exf = os.path.join(tmp, "examples-ov.json")
    with open(exf, "w") as f:
        json.dump({"test-taisaku": [{"id": "111", "ja": "x"}, {"id": "222", "ja": "y"}]}, f)
    db = os.path.join(tmp, "ov.db")
    build = [PY, "tools/build_db.py", "--bookmarks", bm, "--dict", empty, "--examples", exf,
             "--audio-meta", empty, "--audio-dir", audio_dir, "--db", db]
    r = run(build, env=env)
    check("overrides: build_db 首次跑通", r.returncode == 0, r.stderr.strip().splitlines()[-1:])

    con = sqlite3.connect(db)
    con.row_factory = sqlite3.Row
    ident = "test-taisaku"
    # 旧音频是照旧读音念的（kana 来源）→ 改读音时改名当异读音频，不删
    old_mp3 = os.path.join(audio_dir, "words_edge", f"{ident}.mp3")
    open(old_mp3, "wb").write(b"fake")
    con.execute("update words set tts_source='kana', audio=? where identifier=?",
                (f"audio/words_edge/{ident}.mp3", ident))
    con.commit()

    ok, msg = overrides.set_reading(con, ident, "たいざく", audio_dir)
    con.commit()
    row = con.execute("select * from words where identifier=?", (ident,)).fetchone()
    alt = json.loads(row["alt_readings"])
    check("overrides: 改读音生效 + 旧读音进异读", ok and row["reading"] == "たいざく" and [a["r"] for a in alt] == ["たいさく"], msg)
    check("overrides: 旧音频改名当异读音频",
          not os.path.exists(old_mp3) and os.path.exists(os.path.join(audio_dir, "words_edge", f"{ident}.alt0.mp3")))

    ok, msg = overrides.drop_example(con, ident, "111", audio_dir)
    con.commit()
    row = con.execute("select examples, has_example from words where identifier=?", (ident,)).fetchone()
    check("overrides: 删例句生效", ok and [e["id"] for e in json.loads(row[0])] == ["222"] and row[1] == 1, msg)

    # 模拟 merge_variants 后来又并入一个异读（带自己的音频路径）
    alt.append({"r": "げんかい", "audio": "audio/words_edge/other.mp3"})
    con.execute("update words set alt_readings=? where identifier=?", (json.dumps(alt), ident))
    con.commit()
    con.close()

    # 重建（同书签再跑一遍 build_db）：修复不能被全量重导冲掉，合并进来的异读也不能丢
    open(os.path.join(audio_dir, "words_edge", f"{ident}.mp3"), "wb").write(b"new")
    r = run(build, env=env)
    ok = r.returncode == 0
    con = sqlite3.connect(db)
    row = con.execute("select reading, alt_readings, examples, audio from words where identifier=?", (ident,)).fetchone()
    alt = json.loads(row[1])
    con.close()
    check("overrides: 重建后修复仍在（读音/例句）",
          ok and row[0] == "たいざく" and [e["id"] for e in json.loads(row[2])] == ["222"],
          r.stderr.strip().splitlines()[-1:])
    check("overrides: 重建后异读都在（修复的 + 合并的）",
          {a["r"] for a in alt} == {"たいさく", "げんかい"}, alt)
    check("overrides: 重建后主音频路径挂上", row[3] == f"audio/words_edge/{ident}.mp3", row[3])

    # 人工补录（manual 列）：重导不覆盖该列，但 status 曾被打回 no_dict——补了释义的词重建后仍应是 ok
    con = sqlite3.connect(db)
    con.row_factory = sqlite3.Row
    man = {"senses": [{"pos": [], "zh": ["对策"], "note": None}],
           "jpn_defs": [{"source": "manual", "text": "問題に対処すること。", "tokens": None}]}
    con.execute("update words set manual=?, status='no_dict', has_jpn_def=0 where identifier=?",
                (json.dumps(man), ident))
    con.commit(); con.close()
    r = run(build, env=env)
    con = sqlite3.connect(db)
    row = con.execute("select status, has_jpn_def, manual from words where identifier=?", (ident,)).fetchone()
    con.close()
    check("manual: 重建后补录保留且 status 不回退", r.returncode == 0 and row[0] == "ok"
          and row[1] == 1 and json.loads(row[2]) == man, (r.returncode, row[0], row[1]))


def test_examples_pool_diversity():
    """词典表记里混进假名短形（如迫る条目的「せる」）时，其动词词干匹配器会把满语料
    的使役形高分命中进候选池，把真表记的例句挤出 top 名单（实测迫る因此零例句）。
    同一匹配文本在池中限额后，真命中应能进入榜单。"""
    spec = importlib.util.spec_from_file_location(
        "mk_examples_under_test", os.path.join(ROOT, "tools", "build_examples.py"))
    be = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(be)
    jpn = {}
    for i, s in enumerate(["彼女は私を行かせた。", "彼にそれを行かせるな。", "私を泣かせるのはやめなさい。",
                           "彼を行かせるべきだ。", "彼女は私を驚かせる。", "俺を行かせろよ。",
                           "人を怒らせるな。", "私を行かせるつもりか。"]):
        jpn[str(9000 + i)] = s
    for i, s in enumerate(["約束の日が迫っている。", "試験が目前に迫った。"]):
        jpn[str(8000 + i)] = s
    bookmarks = [{"identifier": "test-semaru", "headline": "せまる【迫る・逼る】"}]
    dictinfo = {"test-semaru": {"entry_forms": ["迫る", "逼る", "せまる", "せる"], "pos_class": "verb_godan"}}
    ranked, _ = be.compute_ranked([0], bookmarks, dictinfo, jpn, set(jpn), set(), 2, 4)
    texts = [t for _, (_, _, _, t, _) in ranked[0][1]] if ranked else []
    check("examples池多样性: 假名短形扎堆时真例句仍进榜单",
          any("迫っ" in t for t in texts), texts)
    # 近似重复句（只差「とても」）应被选句去重跳过，明显不同的句子则放行
    # 名詞＋「的」派生形（積極的…）：右边界放行「的」一种汉字后缀，其它汉字仍挡
    _, det_teki, _ = be.make_matcher("積極", "noun")
    check("noun matcher: 積極的… 放行、積極＋其它汉字仍挡",
          bool(re.search(det_teki, "中国がより積極的な役割を発揮していくものと信じる。"))
          and not re.search(det_teki, "積極分子が集まった。"))
    check("too_similar: 只差一个副詞的重复句拦截、不同例句放行",
          be.too_similar("私たちはとても活発な討論をした。", ["私たちは活発な討論をした。"])
          and not be.too_similar("父は活発な人です。", ["私たちは活発な討論をした。"]))


def test_manual_example_audio(tmp):
    """手工例句（manual.examples）也要进 edge 音频的生成队列：老数据 id=None 时
    按文本哈希键（common.manual_example_key，与服务端下发时找文件的算法一致）。"""
    sys.path.insert(0, os.path.join(ROOT, "tools"))
    sys.modules.setdefault("edge_tts", types.ModuleType("edge_tts"))  # 本地没装 edge-tts，只测 collect
    import common
    spec = importlib.util.spec_from_file_location(
        "mk_edge_under_test", os.path.join(ROOT, "tools", "build_audio_edge.py"))
    be = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(be)
    db = os.path.join(tmp, "edge.db")
    con = sqlite3.connect(db)
    con.execute("""create table words (identifier text, tts_text text, tts_source text,
        primary_form text, reading text, alt_readings text, examples text, manual text,
        has_example int, archived int)""")
    text = "テストの例句です。"
    man = json.dumps({"examples": [{"id": None, "ja": text}]}, ensure_ascii=False)
    con.execute("insert into words values ('w1','テスト','kanji','テスト','テスト',null,'[]',?,1,0)", (man,))
    con.commit(); con.close()
    jobs = be.collect(db, "examples", tmp)
    check("manual例句进音频队列且键为文本哈希",
          ("examples_edge", common.manual_example_key(text), text, False) in jobs, jobs)
    # 语境朗读文本（表記＋空格＋が）：标记 ctx，合成后要裁掉助词只留目标词
    con = sqlite3.connect(db)
    con.execute("insert into words values ('w2','端 が','custom','端','はし',null,'[]',null,0,0)")
    con.execute("insert into words values ('w3','はし','kana','橋','はし',null,'[]',null,0,0)")
    con.commit(); con.close()
    jobs = be.collect(db, "words", tmp)
    check("空格朗读文本标记语境裁剪、普通词不标",
          ("words_edge", "w2", "端 が。", True) in jobs
          and ("words_edge", "w3", "はし。", False) in jobs, jobs)


def test_restored_stays_restored(tmp):
    """手动恢复的异读（archive_reason='restored'）：build_db 重建要保留标记，merge_variants 不再合回去。"""
    bm = os.path.join(tmp, "bm-restored.json")
    rows = [
        {"identifier": "test-kan-a", "headline": "かん【漢】", "kanji": "漢"},
        {"identifier": "test-kan-b", "headline": "かん2【漢】", "kanji": "漢"},
    ]
    with open(bm, "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False)
    empty = os.path.join(tmp, "empty-restored.json")
    with open(empty, "w") as f:
        f.write("{}")
    db = os.path.join(tmp, "restored.db")
    build = [PY, "tools/build_db.py", "--bookmarks", bm, "--dict", empty, "--examples", empty,
             "--audio-meta", empty, "--audio-dir", os.path.join(tmp, "noaudio"), "--db", db]
    run(build)
    con = sqlite3.connect(db)
    con.execute("update words set archived=0, archive_reason='restored', jpn_defs=? where identifier='test-kan-b'",
                (json.dumps([{"text": "同じ意味"}], ensure_ascii=False),))
    con.execute("update words set jpn_defs=? where identifier='test-kan-a'",
                (json.dumps([{"text": "同じ意味"}], ensure_ascii=False),))
    con.commit(); con.close()
    r = run(build)
    con = sqlite3.connect(db)
    b = con.execute("select archived, archive_reason from words where identifier='test-kan-b'").fetchone()
    con.close()
    check("restored: build_db 重建后保留 restored 标记", r.returncode == 0 and b == (0, "restored"), (r.returncode, b))
    r = run([PY, "tools/merge_variants.py", "--db", db, "--apply", "--no-llm"])
    con = sqlite3.connect(db)
    b = con.execute("select archived from words where identifier='test-kan-b'").fetchone()
    con.close()
    check("restored: merge_variants 不再合并恢复过的词", r.returncode == 0 and b == (0,), (r.returncode, b, r.stdout[-120:]))


def main():
    with tempfile.TemporaryDirectory(prefix="mk-test-") as tmp:
        test_sync_detach()
        test_build_dict_indexes(tmp)
        test_build_audio_sig(tmp)
        test_common_and_build_db(tmp)
        test_build_examples_cache(tmp)
        test_overrides(tmp)
        test_restored_stays_restored(tmp)
        test_examples_pool_diversity()
        test_manual_example_audio(tmp)
    print("\n" + (f"{len(fails)} FAILURES: {fails}" if fails else "ALL PASS"))
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
