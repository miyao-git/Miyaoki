#!/usr/bin/env python3
"""统一的 LLM 端点配置 + 调用：app/server.py 的 /api/ask 和 tools/llm_judge.py 共用。

配置优先级（高到低）：
  1. 环境变量 MAGPIE_URL / MAGPIE_KEY / MAGPIE_MODEL（测试和临时覆盖用）
  2. 线上库 settings 表的 llm_url / llm_key / llm_model（设置页里改，用户自己填）
  3. data/magpie.json（{"url":..., "key":...}）+ data/magpie.key（历史格式，兜底）
  4. 默认本机 magpie：http://127.0.0.1:3425/v1/chat/completions，不需要 key

URL 三种写法都收：完整 .../v1/chat/completions、.../v1 基地址、裸主机名
（自动补 /v1/chat/completions）。key 只进库（data/ 已 gitignore），不回传前端、不进仓库。
"""
import json
import os
import sqlite3
import urllib.error
import urllib.request
import urllib.request

DEFAULT_URL = "http://127.0.0.1:3425/v1/chat/completions"
DEFAULT_MODEL = "group/deepseek"

# magpie 栈的占位文本：模型幻觉出工具调用时它会被塞进 content 当回复（非空、
# 看着像正常回答），必须显式识别。
TOOL_PLACEHOLDER = "(The model asked for a tool this session doesn't have.)"


def _settings_cfg(db_path):
    """线上库 settings 表里的 llm 配置（表还不存在 / 没设置过就当没有）。"""
    if not db_path or not os.path.exists(db_path):
        return {}
    try:
        con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=5)
        rows = dict(con.execute("select key, value from settings where key like 'llm_%'"))
        con.close()
    except sqlite3.Error:
        return {}
    out = {}
    for k, v in rows.items():
        try:
            val = json.loads(v)
        except ValueError:
            continue
        if val:
            out[k[4:]] = val          # llm_url -> url
    return out


def load_config(db_path=None):
    """返回 {"url":..., "key":..., "model":...}，按上面说的优先级合并。"""
    cfg = {}
    try:
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        cfg = json.load(open(os.path.join(root, "data", "magpie.json"), encoding="utf-8"))
    except Exception:
        pass
    cfg = {**cfg, **_settings_cfg(db_path)}
    url = os.environ.get("MAGPIE_URL") or cfg.get("url") or DEFAULT_URL
    key = os.environ.get("MAGPIE_KEY") or cfg.get("key") or ""
    if not key:
        try:
            root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
            key = open(os.path.join(root, "data", "magpie.key"), encoding="utf-8").read().strip()
        except Exception:
            pass
    model = os.environ.get("MAGPIE_MODEL") or cfg.get("model") or DEFAULT_MODEL
    return {"url": chat_url(url), "key": key, "model": model}


def chat_url(url):
    """.../chat/completions 原样；.../v1 或裸主机补全成完整端点。"""
    url = url.rstrip("/")
    if url.endswith("/chat/completions"):
        return url
    if url.endswith("/v1"):
        return url + "/chat/completions"
    return url + "/v1/chat/completions"


def models_url(url):
    """chat 端点对应的 /v1/models（列模型用）。"""
    base = url.rsplit("/chat/completions", 1)[0]
    return base + "/models"


def _headers(key, json_body=True):
    h = {"Content-Type": "application/json"} if json_body else {}
    if key:
        h["Authorization"] = "Bearer " + key
    return h


def _post(url, body, key, timeout):
    req = urllib.request.Request(url, json.dumps(body).encode("utf-8"), _headers(key))
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def _get(url, key, timeout):
    headers = {"Authorization": "Bearer " + key} if key else {}
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def chat(messages, cfg=None, temperature=0.4, timeout=120):
    """一轮对话（messages: [{role, content}]），返回模型文本。

    两个坑都在这里处理，调用方（/api/ask、llm_judge）不用管：
    - 带函数调用训练的模型偶尔会幻觉出工具调用，magpie 会把占位文本塞进
      content 当回复（非空、看着像正常回答其实什么都没说）→ 请求显式 tools=[] +
      tool_choice=none 挤掉；拿到占位/空文本再重试一轮，仍不行就抛错
    - 个别 OpenAI 兼容端点不认这两个字段（400）→ 去掉字段重发
    """
    cfg = cfg or load_config()
    body = {"model": cfg["model"], "temperature": temperature, "messages": messages,
            "tools": [], "tool_choice": "none"}
    content = ""
    for _ in range(3):
        try:
            out = _post(cfg["url"], body, cfg["key"], timeout)
        except urllib.error.HTTPError as e:
            if e.code == 400 and "tools" in body:
                body.pop("tools")
                body.pop("tool_choice")
                continue
            raise
        content = out["choices"][0]["message"].get("content") or ""
        if content.strip() and TOOL_PLACEHOLDER not in content:
            return content
    raise RuntimeError("モデルがテキストを返しませんでした（ツール呼び出しを試みた可能性）")


def chat_stream(messages, cfg=None, temperature=0.4, timeout=120):
    """流式版 chat：逐个 yield 文本增量（SSE data: 行里的 delta.content）。

    工具抑制和 400 兑容跟 chat 一样；占位文本检测只能看全文，交给调用方
    （服务端 /api/ask 拿到增量后自己判断）。
    """
    cfg = cfg or load_config()
    body = {"model": cfg["model"], "temperature": temperature, "messages": messages,
            "stream": True, "tools": [], "tool_choice": "none"}
    while True:
        try:
            req = urllib.request.Request(cfg["url"], json.dumps(body).encode("utf-8"), _headers(cfg["key"]))
            with urllib.request.urlopen(req, timeout=timeout) as r:
                for raw in r:                     # SSE 按行到达，读到就 yield，不等整段
                    line = raw.decode("utf-8", "replace").strip()
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        return
                    try:
                        obj = json.loads(data)
                    except ValueError:
                        continue
                    delta = (obj.get("choices") or [{}])[0].get("delta", {}).get("content")
                    if delta:
                        yield delta
            return
        except urllib.error.HTTPError as e:
            if e.code == 400 and "tools" in body:
                body.pop("tools")
                body.pop("tool_choice")
                continue
            raise


def list_models(cfg=None, timeout=8):
    """端点 /v1/models 列表（设置页下拉用）；失败抛异常。"""
    cfg = cfg or load_config()
    out = _get(models_url(cfg["url"]), cfg["key"], timeout)
    return [m.get("id") for m in out.get("data", []) if m.get("id")]
