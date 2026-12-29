#!/usr/bin/env python3
"""内置 AI 协议/校验回归测试：.venv/bin/python tests/test_ask.py

覆盖：
  - 普通回答 / 代码示例里的 actions 不执行；只有 @@ACTION 独占回复才进动作模式
  - 动作入口校验（空读音、汉字读音、未知动作、数量上限）与结构化结果
  - history 角色白名单 / 长度 / 条数限制
  - 跨 chunk 的工具占位文本不流出、不重试污染；已流式后不再静默重试
  - 离线判定严格 boolean 校验、坏结果不入缓存、旧 key 迁移
"""
import importlib.util
import json
import os
import asyncio
import sqlite3
import sys
import tempfile
import time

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


server = load_module("mk_server_under_test", "app/server.py")
llm_judge = load_module("mk_llm_judge_under_test", "tools/llm_judge.py")
import overrides  # noqa: E402
from pydantic import ValidationError  # noqa: E402


def make_db(path):
    con = sqlite3.connect(path)
    con.execute("""create table words (
        identifier text primary key, headline text, reading text, primary_form text,
        forms text, tts_text text, tts_source text, ruby text, accent text, audio text,
        senses text, jpn_defs text, examples text, has_example int, alt_readings text)""")
    con.execute("""insert into words values (
        'w1', 'はたけ【畑】', 'はたけ', '畑', '["畑"]', '畑', 'kanji', '[]', '0/3', null,
        '[]', '[]', ?, 1, ?)""", (
        json.dumps([{"id": "e1", "ja": "畑で働く。"}], ensure_ascii=False),
        json.dumps([{"r": "はた", "accent": "1/2"}], ensure_ascii=False)))
    con.commit()
    con.close()


def test_prompt_and_context(tmp):
    db = os.path.join(tmp, "ctx.db")
    make_db(db)
    con = sqlite3.connect(db)
    con.row_factory = sqlite3.Row
    ctx = server.ask_context(con, "w1")
    con.close()
    check("context 带异读 accent", ctx["alt_readings"] == [{"reading": "はた", "accent": "1/2"}], ctx["alt_readings"])
    check("context 例句带来源标记（非数字 id=added）",
          ctx["examples"][0]["origin"] == "added", ctx["examples"])
    check("context 带已删/已加例句记录字段",
          "removed_examples" in ctx and "added_examples" in ctx, ctx)
    check("prompt 纠正 accent 说明", "0＝平板型" in server.ASK_PROMPT and "而不是頭高型" in server.ASK_PROMPT)
    check("prompt 声明 @@ACTION 动作前缀", "@@ACTION" in server.ASK_PROMPT)
    check("prompt 说明动作结果可信/旧词卡状态", "服务端真实执行结果" in server.ASK_PROMPT and "origin：corpus" in server.ASK_PROMPT)


def test_parsing_and_validation():
    ok, err = server.validate_actions([{"do": "set_reading", "reading": "コッキョウ"}])
    check("动作校验：片假名归一为平假名", ok and ok[0]["reading"] == "こっきょう" and err is None, (ok, err))
    ok, err = server.validate_actions([{"type": "add_alt_reading", "reading": "はた"}])
    check("动作校验：兼容 type 字段", ok is not None and ok[0]["do"] == "add_alt_reading", (ok, err))
    for raw, label in [
        ([{"do": "set_reading", "reading": ""}], "空读音"),
        ([{"do": "set_reading", "reading": "国境"}], "汉字读音"),
        ([{"do": "add_alt_reading", "reading": "abc"}], "英文读音"),
        ([{"do": "add_alt_reading", "reading": "はた", "oops": 1}], "多余字段"),
        ([{"do": "nope"}], "未知动作"),
        ([{"do": "add_example", "ja": "x" * 301}], "超长例句"),
        ([{"do": "drop_example", "id": "x\n" + "y"}], "换行 id"),
        ([{"do": "drop_example", "id": "1"}] * (server.MAX_ACTIONS + 1), "动作过多"),
        ([], "空动作列表"),
        ("not a list", "非列表"),
    ]:
        ok, err = server.validate_actions(raw)
        check("动作校验拒绝：" + label, ok is None and bool(err), err)

    check("动作解析：无 @@ACTION 的示例 JSON 不执行",
          server.parse_action_reply('{"actions":[{"do":"drop_example","id":"e1"}]}') is None)
    check("动作解析：普通文字里的 @@ACTION 不执行",
          server.parse_action_reply('可以这样：\n@@ACTION\n{"actions":[]}') is None)
    p = server.parse_action_reply('@@ACTION\n```json\n{"actions":[{"do":"drop_example","id":"e1"}],"reply":"ok"}\n```')
    check("动作解析：@@ACTION 独占回复 + 围栏 JSON", p and p["reply"] == "ok" and len(p["actions"]) == 1, p)
    check("动作解析：@@ACTION 后坏 JSON 不执行", server.parse_action_reply("@@ACTION\n{bad") is None)
    p = server.parse_action_reply('@@ACTION\n```JSON\n{"actions":[{"do":"drop_example","id":"e1"}],"reply":"ok"}\n```\n补充说明')
    check("动作解析：围栏大小写/尾部说明容错", p and p["reply"] == "ok", p)


def test_ask_models():
    server.AskIn.model_validate({"identifier": "w1", "message": "hi", "conv_id": 3})
    check("AskIn：正常请求通过", True)

    def bad(payload, label):
        try:
            server.AskIn.model_validate(payload)
            check("AskIn 拒绝：" + label, False, "通过了")
        except ValidationError:
            check("AskIn 拒绝：" + label, True)

    bad({"identifier": "w1", "message": "hi", "history": [{"role": "user", "content": "a"}]}, "客户端 history 字段")
    bad({"identifier": "w1", "message": "hi", "conv_id": 0}, "非法 conv_id")
    bad({"identifier": "w1", "message": "x" * 4001}, "超长用户消息")
    bad({"identifier": "", "message": "hi"}, "空 identifier")

    # 老库迁移：ask_msgs 缺 model_content / turn_meta 时补列，旧行保持 NULL
    con = sqlite3.connect(":memory:")
    con.execute("create table ask_convs (id integer primary key autoincrement, identifier text not null, "
                "created_at text not null, updated_at text not null)")
    con.execute("create table ask_msgs (id integer primary key autoincrement, conv_id integer not null, "
                "role text not null, content text not null, created_at text not null)")
    con.execute("insert into ask_msgs(conv_id, role, content, created_at) "
                "values (1, 'assistant', '旧', '2026-01-01')")
    server._ensure_ask_tables(con)
    cols = {r[1] for r in con.execute("pragma table_info(ask_msgs)")}
    old = con.execute("select model_content, turn_meta from ask_msgs").fetchone()
    con.execute("alter table ask_msgs add column model_content text") if "model_content" not in cols else None
    # 存量行清洗：带 turn_meta 的行剥掉 ✓/✗ 尾行（畸形轮剥成空串）；NULL 的老行不动；重复执行幂等
    done = [{"ok": False, "message": "例文 nope が見つかりません", "sec": 0.01},
            {"ok": True, "message": "例文を追加しました：「畑は広い。」", "sec": 0.02}]
    tail = "\n".join(("✓ " if r["ok"] else "✗ ") + r["message"] for r in done)
    mal = [{"ok": False, "message": "动作格式错误，未执行任何修改", "sec": 0}]
    cases = [(11, "assistant", "処理結果\n" + tail, {"done": done}, "処理結果"),
             (12, "assistant", "\n✗ 动作格式错误，未执行任何修改", {"done": mal}, ""),
             (13, "assistant", "✓ 手写的老正文", None, "✓ 手写的老正文"),
             (14, "assistant", "── 我不以尾巴结尾", {"done": done}, "── 我不以尾巴结尾")]
    for mid, role, content, meta, _ in cases:
        con.execute("insert into ask_msgs(id, conv_id, role, content, created_at, turn_meta) "
                    "values (?, 1, ?, ?, '2026-01-02', ?)",
                    (mid, role, content, json.dumps(meta, ensure_ascii=False) if meta else None))
    server._ensure_ask_tables(con)
    got = {r[0]: r[1] for r in con.execute("select id, content from ask_msgs where id > 10")}
    server._ensure_ask_tables(con)   # 再跑一次：幂等
    got2 = {r[0]: r[1] for r in con.execute("select id, content from ask_msgs where id > 10")}
    con.close()
    check("ask_msgs 迁移：补 model_content / turn_meta 列，旧行 NULL",
          {"model_content", "turn_meta"} <= cols and old == (None, None), (cols, old))
    check("存量行清洗：剥掉 ✓/✗ 尾行、畸形轮为空串、NULL 老行不动、幂等",
          got == {c[0]: c[4] for c in cases} and got2 == got, (got, got2))


def test_stream_events():
    orig = server.llm_client.chat_stream

    def run(chunks_per_call):
        calls = []

        def fake_stream(messages, cfg=None):
            calls.append(1)
            yield from chunks_per_call[len(calls) - 1]

        server.llm_client.chat_stream = fake_stream
        try:
            events = list(server._chat_events([], {}))
        finally:
            server.llm_client.chat_stream = orig
        return events, calls

    events, calls = run([
        ["(The ", "model asked for a tool this session doesn't have.)"],
        ["こん", "にちは"],
    ])
    deltas = [e[1] for e in events if e[0] == "delta"]
    final = [e for e in events if e[0] == "final"]
    check("占位跨 chunk：不流出占位、静默重试成功",
          deltas == ["こん", "にちは"] and len(calls) == 2
          and final and final[0][1] == "こんにちは" and final[0][2] is True, (deltas, calls, final))

    events, calls = run([["普通の回答", " (The model asked for a tool this session doesn't have.)"]])
    deltas = [e[1] for e in events if e[0] == "delta"]
    check("已流式后不静默重试（不重复显示）",
          len(calls) == 1 and "".join(deltas).startswith("普通の回答")
          and [e for e in events if e[0] == "final"][0][2] is True, (deltas, calls))

    events, calls = run([["@@", "ACT", "ION\n", '{"actions": []}']])
    check("@@ACTION 跨 chunk：整段缓冲不流原始 JSON",
          not any(e[0] == "delta" for e in events)
          and [e for e in events if e[0] == "final"][0][2] is False, events)

    events, calls = run([["例：", '{"actions": []}']])
    check("普通回答带 JSON 时走流式文本",
          "".join(e[1] for e in events if e[0] == "delta") == '例：{"actions": []}'
          and [e for e in events if e[0] == "final"][0][2] is True, events)


def test_ask_events_actions(tmp):
    db = os.path.join(tmp, "ask.db")
    make_db(db)
    ov_path = os.path.join(tmp, "overrides.json")
    audio_dir = os.path.join(tmp, "audio")
    os.makedirs(os.path.join(audio_dir, "words_edge"), exist_ok=True)
    old_db, old_audio, old_ov, old_root = server.DB, server.AUDIO, overrides.PATH, server.ROOT
    old_ensure = server.ensure_audio
    spawned = []
    server.DB, server.AUDIO, server.ROOT = db, audio_dir, tmp
    overrides.PATH = ov_path
    server.ensure_audio = lambda ident: (time.sleep(0.05), spawned.append(ident))
    orig_stream = server.llm_client.chat_stream

    def ask_once(chunks, msg="测试问题"):
        def fake_stream(messages, cfg=None):
            yield from chunks
        server.llm_client.chat_stream = fake_stream
        return list(server._ask_events([], "w1", {}, "はたけ【畑】", msg))

    try:
        # 1) 普通回答（含 action JSON 代码示例）不得改库
        evs = ask_once(['可以这样写：\n```json\n{"actions":[{"do":"remove_alt_reading","reading":"はた"}]}\n```'])
        end = evs[-1]
        con = sqlite3.connect(db)
        alt = con.execute("select alt_readings from words where identifier='w1'").fetchone()[0]
        con.close()
        check("普通回答里 actions 不执行、不改库",
              end["t"] == "end" and end["done"] == [] and "はた" in alt, (end, alt))

        # 2) @@ACTION 动作模式：先发 tool（动作参数）再执行，end 里返回结构化结果
        evs = ask_once(['@@ACTION\n{"actions":[{"do":"remove_alt_reading","reading":"はた"}],"reply":"已删除"}'])
        end = evs[-1]
        con = sqlite3.connect(db)
        alt = con.execute("select alt_readings from words where identifier='w1'").fetchone()[0]
        con.close()
        check("@@ACTION 动作模式：tool + tool_start/tool_done 逐条 + 执行成功",
              [e["t"] for e in evs] == ["tool", "tool_start", "tool_done", "end"]
              and evs[0]["calls"] == [{"do": "remove_alt_reading", "reading": "はた"}]
              and evs[1] == {"t": "tool_start", "i": 0,
                             "call": {"do": "remove_alt_reading", "reading": "はた"}}
              and evs[2]["i"] == 0 and evs[2]["ok"] is True
              and end["reply"] == "已删除"
              and end["done"] and end["done"][0]["ok"] is True and alt is None, (evs, alt))

        # 3) 畸形动作整条拒绝、不改库、结果为失败
        before = open(ov_path, encoding="utf-8").read() if os.path.exists(ov_path) else ""
        evs = ask_once(['@@ACTION\n{"actions":[{"do":"add_alt_reading","reading":""}],"reply":"x"}'])
        end = evs[-1]
        after = open(ov_path, encoding="utf-8").read() if os.path.exists(ov_path) else ""
        check("畸形动作拒绝执行且标记失败",
              end["done"] and end["done"][0]["ok"] is False and before == after
              and not any(e["t"] == "tool" for e in evs), (evs, end))

        # 3b) 畸形 @@ACTION JSON：不改库、不显示协议原文，但原文记入 ask.log / ask.jsonl 供回查
        evs = ask_once(['@@ACTION\n{bad'], "坏动作问题")
        end = evs[-1]
        log_path = os.path.join(tmp, "data", "logs", "ask.log")
        log_text = open(log_path, encoding="utf-8").read() if os.path.exists(log_path) else ""
        check("畸形 @@ACTION 明确失败且不显示协议原文",
              end["done"] and end["done"][0]["ok"] is False
              and "@@ACTION" not in (end["reply"] or "") and "bad" not in (end["reply"] or ""),
              end)
        check("畸形 @@ACTION 原文写入 data/logs/ask.log",
              "@@ACTION" in log_text and "{bad" in log_text and "w1" in log_text, log_text[:200])

        # 4) 组合动作部分失败：逐项结果，不算全成功；成功的动作仍落库并触发音频
        spawned.clear()
        evs = ask_once(['@@ACTION\n{"actions":[{"do":"drop_example","id":"nope"},'
                        '{"do":"add_example","ja":"畑は広い。"}],"reply":"处理结果"}'])
        end = evs[-1]
        con = sqlite3.connect(db)
        ex = json.loads(con.execute("select examples from words where identifier='w1'").fetchone()[0])
        con.close()
        check("组合动作部分失败：逐项 ok 标记、成功的生效、tool 与 done 对位",
              [r["ok"] for r in end["done"]] == [False, True]
              and any(e["ja"] == "畑は広い。" for e in ex) and spawned == ["w1"]
              and [c["do"] for c in evs[0]["calls"]] == ["drop_example", "add_example"],
              (evs, ex, spawned))
        # 逐条事件严格串行：tool_done(i) 之后才 tool_start(i+1)；音频另用 phase 事件
        check("逐条事件顺序与对位：tool_start/done 串行、音频走 phase",
              [e["t"] for e in evs]
              == ["tool", "tool_start", "tool_done", "tool_start", "tool_done", "phase", "end"]
              and [e["i"] for e in evs if e["t"].startswith("tool_")] == [0, 0, 1, 1]
              and evs[1]["call"]["do"] == "drop_example" and evs[3]["call"]["do"] == "add_example"
              and evs[5] == {"t": "phase", "name": "audio"}
              and evs[2]["ok"] is False and evs[4]["ok"] is True, evs)
        # tool_done.sec 只算动作本身（不含 0.05s 的音频桩），done 里的 sec 与之一致
        check("sec 只算动作耗时、不含音频生成",
              all(isinstance(r.get("sec"), (int, float)) for r in end["done"])
              and all(e["sec"] < 0.05 for e in evs if e["t"] == "tool_done")
              and [r["sec"] for r in end["done"]]
              == [e["sec"] for e in evs if e["t"] == "tool_done"], (evs, end["done"]))

        # 5) 服务端对话 JSONL：每轮一行，含单词、问题、回复、结果/错误/原始畸形动作
        jpath = os.path.join(tmp, "data", "logs", "ask.jsonl")
        lines = [json.loads(x) for x in open(jpath, encoding="utf-8").read().splitlines() if x.strip()]
        check("对话 JSONL：每轮一条、字段完整",
              len(lines) == 5 and all(x.get("identifier") == "w1" and x.get("headline") == "はたけ【畑】" for x in lines)
              and lines[0]["message"] == "测试问题" and lines[0]["reply"].startswith("可以这样写")
              and lines[1]["reply"] == "已删除" and lines[1]["done"][0]["ok"] is True,
              lines[:2])
        bad = next(x for x in lines if x["message"] == "坏动作问题")
        check("对话 JSONL：畸形动作带 error/raw",
              bad.get("error") and "@@ACTION" in bad.get("raw", "") and bad["done"][0]["ok"] is False, bad)
        check("对话 JSONL：组合动作记录逐项结果",
              [r["ok"] for r in lines[-1]["done"]] == [False, True], lines[-1])
    finally:
        server.DB, server.AUDIO, server.ROOT = old_db, old_audio, old_root
        overrides.PATH = old_ov
        server.ensure_audio = old_ensure
        server.llm_client.chat_stream = orig_stream


def test_ask_persistence(tmp):
    db = os.path.join(tmp, "persist.db")
    make_db(db)
    audio_dir = os.path.join(tmp, "audio-p")
    os.makedirs(os.path.join(audio_dir, "words_edge"), exist_ok=True)
    old_db, old_audio, old_root, old_ov = server.DB, server.AUDIO, server.ROOT, overrides.PATH
    old_mig, old_cfg, old_stream, old_ensure = server._MIGRATED, server.llm_client.load_config, server.llm_client.chat_stream, server.ensure_audio
    server.DB, server.AUDIO, server.ROOT = db, audio_dir, tmp
    overrides.PATH = os.path.join(tmp, "overrides-p.json")
    server._MIGRATED = False
    server.llm_client.load_config = lambda db_path=None: {"url": "u", "key": "", "model": "m"}
    server.ensure_audio = lambda ident: None
    submitted = []

    def call_ask(message, conv_id=None, chunks=("回答",)):
        def fake_stream(messages, cfg=None):
            submitted.append(messages)
            yield from chunks
        server.llm_client.chat_stream = fake_stream
        resp = server.ask(server.AskIn(identifier="w1", message=message, conv_id=conv_id))

        async def collect():
            return [x async for x in resp.body_iterator]

        raw = "".join(asyncio.run(collect()))
        evs = [json.loads(x) for x in raw.splitlines() if x.strip()]
        return evs, submitted[-1]

    try:
        evs, sent = call_ask("第一问", chunks=("第一", "回答"))
        cid = evs[0]["id"] if evs and evs[0].get("t") == "conv" else None
        sent1 = sent
        hist = server.ask_history(identifier="w1", conv_id=None)
        check("会话落库：首轮事件带 conv id、消息可读回",
              cid and evs[0]["t"] == "conv" and hist["conv_id"] == cid
              and hist["messages"] == [{"role": "user", "content": "第一问", "meta": None},
                                       {"role": "ai", "content": "第一回答",
                                        "meta": hist["messages"][1]["meta"]}]
              and isinstance(hist["messages"][1]["meta"].get("thought_sec"), (int, float))
              and len(hist["convs"]) == 1 and hist["convs"][0]["snippet"] == "第一问",
              (cid, hist))
        check("首轮上下文：静态 system + word_card + 用户消息",
              [m["role"] for m in sent1] == ["system", "user", "user"]
              and sent1[1]["content"].startswith("<word_card>")
              and sent1[2]["content"] == "第一问", sent1)

        evs, sent = call_ask("第二问", conv_id=cid, chunks=("第二回答",))
        hist = server.ask_history(identifier="w1", conv_id=None)
        check("会话落库：第二轮把上一轮 user+assistant 作为上下文、不重发当前问题",
              [m["role"] for m in sent] == ["system", "user", "user", "assistant", "user"]
              and sent[2]["content"] == "第一问" and sent[3]["content"] == "第一回答"
              and sent[4]["content"] == "第二问" and len(hist["messages"]) == 4
              and hist["messages"][-1]["role"] == "ai"
              and hist["messages"][-1]["content"] == "第二回答"
              and isinstance(hist["messages"][-1]["meta"]["thought_sec"], (int, float)),
              (sent, hist))
        check("前缀稳定：词卡没变时不重新注入，后续请求以上一轮为严格前缀",
              sent[:len(sent1)] == sent1, (sent, sent1))

        evs, sent = call_ask("新会话", conv_id=None, chunks=("另一回答",))
        cid2 = evs[0]["id"]
        hist_default = server.ask_history(identifier="w1", conv_id=None)
        hist_old = server.ask_history(identifier="w1", conv_id=cid)
        check("新会话独立建 conv，默认取最新，可恢复旧会话",
              cid2 != cid and hist_default["conv_id"] == cid2
              and hist_default["messages"][0]["content"] == "新会话"
              and hist_old["messages"][0]["content"] == "第一问"
              and [c["id"] for c in hist_default["convs"]] == [cid2, cid],
              (hist_default, hist_old))

        # 错误也落 assistant 失败消息，保证刷新后能看到
        def boom(messages, cfg=None):
            raise RuntimeError("boom")
        server.llm_client.chat_stream = boom
        resp = server.ask(server.AskIn(identifier="w1", message="会失败", conv_id=cid2))

        async def collect2():
            return [x async for x in resp.body_iterator]
        evs = [json.loads(x) for x in "".join(asyncio.run(collect2())).splitlines() if x.strip()]
        hist_err = server.ask_history(identifier="w1", conv_id=cid2)
        check("请求失败：保存失败回复、返回 err 事件",
              evs[-1]["t"] == "err" and hist_err["messages"][-1]["content"].startswith("失敗しました：")
              and set(hist_err["messages"][-1]["meta"]) == {"thought_sec"}, (evs, hist_err))

        server.delete_ask_conv(cid2)
        hist_after = server.ask_history(identifier="w1", conv_id=None)
        check("删除会话：消息级联删除、默认回退到剩余会话",
              hist_after["conv_id"] == cid and [c["id"] for c in hist_after["convs"]] == [cid], hist_after)
        server.delete_ask_conv(cid)
        hist_empty = server.ask_history(identifier="w1", conv_id=None)
        check("删除最后一个会话后为空", hist_empty["conv_id"] is None and hist_empty["convs"] == []
              and hist_empty["messages"] == [], hist_empty)

        con = sqlite3.connect(db)
        cur = con.execute(
            "insert into ask_convs(identifier, created_at, updated_at) values ('w1', '2026-12-29T00:00:00+00:00', '2026-12-29T00:00:00+00:00')")
        cid3 = cur.lastrowid
        for i in range(12):
            con.execute(
                "insert into ask_msgs(conv_id, role, content, created_at) values (?, ?, ?, '2026-12-29T00:00:00+00:00')",
                (cid3, "user" if i % 2 == 0 else "assistant", f"m{i}"))
        con.commit()
        con.close()
        evs, sent = call_ask("最后一问", conv_id=cid3)
        check("全部历史拼进上下文（不截断到 10 条）",
              len(sent) == 1 + 12 + 2 and sent[1]["content"] == "m0"
              and sent[-3]["content"] == "m11" and sent[-2]["content"].startswith("<word_card>")
              and sent[-1]["content"] == "最后一问", len(sent))

        evs, s1 = call_ask("前缀一", conv_id=None, chunks=("回答一",))
        cidp = evs[0]["id"]
        evs, s2 = call_ask("前缀二", conv_id=cidp, chunks=("回答二",))
        check("前缀稳定：第二轮以上一轮为前缀（未改卡不注入新 word_card）",
              s2[:len(s1)] == s1 and len(s2) == len(s1) + 2, (len(s1), len(s2)))
        con = sqlite3.connect(db)
        con.execute("update words set alt_readings=null where identifier='w1'")
        con.commit()
        con.close()
        evs, s3 = call_ask("前缀三", conv_id=cidp, chunks=("回答三",))
        check("词卡变化：新 word_card 追加在历史末尾，旧前缀完全保留",
              s3[:len(s2)] == s2 and len(s3) == len(s2) + 3
              and s3[-2]["content"].startswith("<word_card>")
              and '"alt_readings": []' in s3[-2]["content"]
              and s3[-1]["content"] == "前缀三", (len(s2), len(s3)))
        raw_action = '@@ACTION\n{"actions":[{"do":"add_example","ja":"畑は広い。"}],"reply":"追加しました"}'
        evs, s4 = call_ask("加一条", conv_id=cidp, chunks=(raw_action,))
        evs, s5 = call_ask("下一条", conv_id=cidp, chunks=("好",))
        check("动作轮历史用模型原始输出（模型前缀一致），UI 正文只存 reply（无 ✓/✗ 行）",
              any(m["role"] == "assistant" and m["content"] == raw_action for m in s5)
              and not any("✓ " in m["content"] for m in s5[1:])
              and any(m["role"] == "ai" and m["content"] == "追加しました"
                      and m["meta"]["done"][0]["ok"] is True
                      and "例文" in m["meta"]["done"][0]["message"]
                      for m in server.ask_history(identifier="w1", conv_id=cidp)["messages"]),
              s5[-4:])
        hm = server.ask_history(identifier="w1", conv_id=cidp)["messages"]
        act_meta = next(m["meta"] for m in hm
                        if m["role"] == "ai" and m["meta"] and m["meta"].get("calls"))
        check("动作轮 turn_meta：calls/done/audio/total_sec/thought_sec",
              act_meta["calls"] == [{"do": "add_example", "ja": "畑は広い。"}]
              and act_meta["done"][0]["ok"] is True and "sec" in act_meta["done"][0]
              and act_meta["audio"] is True
              and act_meta["total_sec"] >= act_meta["thought_sec"] >= 0,
              act_meta)
        call_ask("坏参数", conv_id=cidp,
                 chunks=('@@ACTION\n{"actions":[{"do":"add_alt_reading","reading":""}],"reply":"だめ"}',))
        call_ask("畸形", conv_id=cidp, chunks=('@@ACTION\n{bad',))
        bad_ai = [m for m in server.ask_history(identifier="w1", conv_id=cidp)["messages"]
                  if m["role"] == "ai"][-2:]
        check("校验失败/畸形轮：正文只存 reply（畸形为空）、无 ✗ 行、失败在 meta.done",
              bad_ai[0]["content"] == "だめ" and bad_ai[0]["meta"]["calls"] == []
              and bad_ai[0]["meta"]["done"][0]["ok"] is False
              and not any("✗ " in m["content"] for m in bad_ai)
              and bad_ai[1]["content"] == "" and bad_ai[1]["meta"]["done"][0]["ok"] is False,
              bad_ai)
        # 旧行 turn_meta 为 NULL：history 里 meta 返回 null
        con = sqlite3.connect(db)
        cur = con.execute(
            "insert into ask_convs(identifier, created_at, updated_at) values ('w1', '2026-12-29T00:00:00+00:00', '2026-12-29T00:00:00+00:00')")
        oldcid = cur.lastrowid
        con.execute("insert into ask_msgs(conv_id, role, content, created_at) values (?, 'assistant', '旧回复', '2026-12-29T00:00:00+00:00')",
                    (oldcid,))
        con.commit(); con.close()
        oldhist = server.ask_history(identifier="w1", conv_id=oldcid)
        check("旧消息 turn_meta 为 NULL 时 meta 返回 null",
              oldhist["messages"] == [{"role": "ai", "content": "旧回复", "meta": None}], oldhist)
        server.delete_ask_conv(oldcid)
    finally:
        server.DB, server.AUDIO, server.ROOT = old_db, old_audio, old_root
        overrides.PATH = old_ov
        server._MIGRATED = old_mig
        server.llm_client.load_config, server.llm_client.chat_stream = old_cfg, old_stream
        server.ensure_audio = old_ensure


def test_llm_judge_schema(tmp):
    orig_call, orig_reachable, orig_sleep = llm_judge._call, llm_judge.reachable, time.sleep
    time.sleep = lambda s: None
    cache_path = os.path.join(tmp, "verdicts.json")
    validate = lambda k, v: llm_judge.bool_field(v, "match") is not None
    try:
        calls = []
        llm_judge.reachable = lambda url: True
        llm_judge._call = lambda p, url=None, model=None: (calls.append(p) or {"match": "false"})
        res = llm_judge.judge([("ex:2:bad", "p", None)], url="u", model="m",
                              cache_path=cache_path, quiet=True, validate=validate)
        cache = llm_judge.load_cache(cache_path)
        check("离线判定：字符串 false 视为无判定、不入缓存",
              res == {} and "ex:2:bad" not in cache and len(calls) == 3, (res, calls))

        llm_judge._call = lambda p, url=None, model=None: {"match": False}
        res = llm_judge.judge([("ex:2:good", "p", None)], url="u", model="m",
                              cache_path=cache_path, quiet=True, validate=validate)
        check("离线判定：严格 boolean 通过并缓存",
              res.get("ex:2:good", {}).get("match") is False
              and llm_judge.load_cache(cache_path)["ex:2:good"]["match"] is False, res)

        # 旧 key 缓存迁移：通过校验的直接复制到新 key，不再请求模型
        legacy_path = os.path.join(tmp, "legacy.json")
        with open(legacy_path, "w", encoding="utf-8") as f:
            json.dump({"ex:v1:old": {"match": False}}, f)
        llm_judge._call = lambda p, url=None, model=None: (_ for _ in ()).throw(RuntimeError("不该再问"))
        res = llm_judge.judge([("ex:2:new", "p", "ex:v1:old")], url="u", model="m",
                              cache_path=legacy_path, quiet=True, validate=validate)
        cache = llm_judge.load_cache(legacy_path)
        check("离线判定：合法旧缓存迁移到新 key 且不重问",
              res.get("ex:2:new", {}).get("match") is False and "ex:2:new" in cache, (res, cache))

        # 当前 key 下已有坏缓存：不能既不采用也不重问，必须重新请求并覆盖
        cur_path = os.path.join(tmp, "curbad.json")
        with open(cur_path, "w", encoding="utf-8") as f:
            json.dump({"ex:2:cur": {"match": "false"}}, f)
        calls2 = []
        llm_judge._call = lambda p, url=None, model=None: (calls2.append(p) or {"match": True})
        res = llm_judge.judge([("ex:2:cur", "p", None)], url="u", model="m",
                              cache_path=cur_path, quiet=True, validate=validate)
        entry = llm_judge.load_cache(cur_path).get("ex:2:cur", {})
        check("离线判定：当前 key 坏缓存会重问并覆盖",
              res.get("ex:2:cur", {}).get("match") is True and len(calls2) == 1
              and entry.get("match") is True and "_prev" not in entry, (res, calls2, entry))

        # 旧缓存里的坏类型不能迁移
        with open(legacy_path, "w", encoding="utf-8") as f:
            json.dump({"ex:v1:old": {"match": "false"}}, f)
        llm_judge._call = lambda p, url=None, model=None: {"match": True}
        res = llm_judge.judge([("ex:2:new", "p", "ex:v1:old")], url="u", model="m",
                              cache_path=legacy_path, quiet=True, validate=validate)
        check("离线判定：坏类型旧缓存不迁移、重新问模型",
              res.get("ex:2:new", {}).get("match") is True
              and llm_judge.load_cache(legacy_path)["ex:2:new"]["match"] is True, res)

        p = llm_judge._parse('说明文字 {"match": false} 尾巴')
        check("离线判定解析：前后带文字也能取到 JSON", p == {"match": False}, p)
    finally:
        llm_judge._call, llm_judge.reachable, time.sleep = orig_call, orig_reachable, orig_sleep


def main():
    tmp = tempfile.mkdtemp(prefix="mk-ask-test-")
    test_prompt_and_context(tmp)
    test_parsing_and_validation()
    test_ask_models()
    test_stream_events()
    test_ask_events_actions(tmp)
    test_ask_persistence(tmp)
    test_llm_judge_schema(tmp)
    print("\n" + ("ALL PASS" if not fails else "FAILED: " + ", ".join(fails)))
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
