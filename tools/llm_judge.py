#!/usr/bin/env python3
"""本地模型（magpie）判「规则拿不准」的东西，结果缓存到 data/build/verdicts.json。

端点配置见 tools/llm_client.py（环境变量 > 设置页 > magpie.json，共用同一入口）。
环境变量：MAGPIE_URL / MAGPIE_KEY / MAGPIE_MODEL（另 MAGPIE_WORKERS / MAGPIE_MIN_INTERVAL 调并发与间隔）

约定（都为了不让模型变成流水线的单点故障）：

  - 只在**构建时**调用，不在请求路径上 → 不影响手机上的延迟
  - 只判规则筛出来的**可疑项**（几十到几百条），不判全量
  - 结果按 key 缓存（key 里带提示词版本），**不绑模型**：判定是关于数据的结论，
    换模型不会把已问过的丢掉；每条判定记 `_model` 标明是谁判的。
    确实要重判就传 rejudge=True 或改提示词版本号；换模型后想统一，传 recheck_stale=True
    （只重问「不是当前模型判的」，旧判定留在 `_prev` 里）
  - 模型不可用 / 超时 / 解析失败 → 该项**没有判定**，调用方沿用规则结果，
    绝不阻断构建（和 edge-tts 一样的策略）
"""
import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import llm_client  # noqa: E402
from common import APP_DB  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "data", "build", "verdicts.json")


_cfg = llm_client.load_config(APP_DB)
URL, KEY, MODEL = _cfg["url"], _cfg["key"], _cfg["model"]
TIMEOUT = 90
# 并发和节奏：宁可慢也别触发风控。默认 3 个线程 + 全局请求间隔 0.5s（硬上限 2 req/s）。
# 实际速度受模型延迟限制（每条约 2s），约 1.5 req/s；3000 条要半小时左右。
# 想更保守：MAGPIE_WORKERS=2 MAGPIE_MIN_INTERVAL=1
WORKERS = int(os.environ.get("MAGPIE_WORKERS", "3"))
MIN_INTERVAL = float(os.environ.get("MAGPIE_MIN_INTERVAL", "0.5"))

_LOCK = threading.Lock()
_LAST = [0.0]


def _throttle():
    """全局请求间隔：所有线程共用一个节流阀，不管并发多少都不会超速。"""
    with _LOCK:
        wait = _LAST[0] + MIN_INTERVAL - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        _LAST[0] = time.monotonic()


def load_cache(path=CACHE):
    try:
        return json.load(open(path, encoding="utf-8"))
    except Exception:
        return {}


def save_cache(cache, path=CACHE):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(cache, f, ensure_ascii=False, indent=1)


def task_key(prefix, version, prompt):
    """缓存 key = 类别 + 提示词版本 + 完整判定输入的哈希（输入任一字段变了自动失效）。"""
    h = hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:16]
    return f"{prefix}:{version}:{h}"


def bool_field(v, name):
    """严格取 JSON boolean：类型不对 / 缺字段都返回 None（当作没有判定，回退规则）。"""
    if not isinstance(v, dict):
        return None
    x = v.get(name)
    return x if isinstance(x, bool) else None


def _parse(text):
    """模型偶尔会包 ```json 围栏或前后带话，取出第一个 JSON 对象。"""
    s = text.strip()
    m = re.match(r"^```(?:json)?\s*(.*?)\s*```$", s, re.S)
    if m:
        s = m.group(1).strip()
    i = s.find("{")
    if i < 0:
        return None
    try:
        obj, _ = json.JSONDecoder().raw_decode(s[i:])
        return obj
    except Exception:
        return None


def _call(prompt, url=URL, model=MODEL):
    # 走 llm_client.chat：工具抑制 / 占位文本重试 / 400 兑容都在那边处理
    _throttle()
    text = llm_client.chat([{"role": "user", "content": prompt}],
                           cfg={"url": url, "key": KEY, "model": model}, temperature=0,
                           timeout=TIMEOUT)
    return _parse(text)


def reachable(url=URL, timeout=5):
    """端点通不通（带着 key 探，局域网端点会校验）。不通就直接用缓存 / 规则，
    不去一个个请求超时——magpie 没开也不阻断构建。"""
    try:
        req = urllib.request.Request(llm_client.models_url(url),
                                     headers={"Authorization": "Bearer " + KEY} if KEY else {})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status == 200
    except Exception:
        return False


def judge(tasks, workers=WORKERS, url=URL, model=MODEL, cache_path=CACHE, quiet=False,
          rejudge=False, recheck_stale=False, validate=None):
    """tasks: [(key, prompt)] 或 [(key, prompt, legacy_key)]，key 要自带提示词版本。

    validate(key, verdict) 返回 True 才接受/入缓存（严格 schema 校验，坏结果当没判定）；
    带 legacy_key 的旧缓存条目若通过校验会迁移到新 key 下，不用重问。
    返回 {key: 判定}；拿不到判定的 key 不在结果里（调用方按「没判定」处理）。

    缓存 key **不带模型 id**：判定是关于「这句话/这个词」的事实，不是关于模型的事实，
    所以换模型不该把已经问过的结果丢掉。每条判定里记 `_model` 标明是谁判的。
    确实想用新模型重判时传 rejudge=True（或者改提示词版本号）。
    """
    norm = []
    for t in tasks:
        if len(t) == 3:
            norm.append(t)
        else:
            norm.append((t[0], t[1], None))
    tasks = norm
    cache = load_cache(cache_path)

    def valid(k, v):
        return v is not None and (validate is None or validate(k, v))

    migrated = False
    for k, _, legacy in tasks:
        if k not in cache and legacy and valid(k, cache.get(legacy)):
            cache[k] = cache[legacy]
            migrated = True
    if migrated:
        save_cache(cache, cache_path)

    def stale(k):
        """缓存里的判定是别的模型（或者没记来源）做的 → 想让当前模型复核一遍。"""
        v = cache.get(k)
        return isinstance(v, dict) and v.get("_model") != model

    todo = [(k, p) for k, p, _ in tasks
            if rejudge or not valid(k, cache.get(k)) or (recheck_stale and stale(k))]
    fail = 0

    def work(item):
        k, p = item
        for attempt in (1, 2, 3):             # 失败重试，间隔拉长
            try:
                v = _call(p, url, model)
                if valid(k, v):
                    return k, v
            except Exception:
                pass
            if attempt < 3:
                time.sleep(2.0 * attempt)
        return k, None

    if todo and not reachable(url):
        if not quiet:
            print("  模型端点不通（%s），只用手上的缓存" % url, file=sys.stderr, flush=True)
        todo = []
    if todo and not quiet:
        print("  要问 %d 条（%d 并发，间隔 %.1fs）..." % (len(todo), workers, MIN_INTERVAL),
              file=sys.stderr, flush=True)
    if todo:
        done = 0
        with ThreadPoolExecutor(max_workers=workers) as ex:
            for k, v in ex.map(work, todo):
                done += 1
                if v is None:
                    fail += 1
                else:
                    v["_model"] = model
                    old = cache.get(k)
                    if isinstance(old, dict) and valid(k, old) and old.get("_model") != model:
                        v["_prev"] = old           # 复核：旧判定留在 _prev，不丢
                    cache[k] = v
                if done % 100 == 0:
                    save_cache(cache, cache_path)      # 中途也存一下，断了不用重头
                    if not quiet:
                        print("    进度 %d/%d（失败 %d）" % (done, len(todo), fail),
                              file=sys.stderr, flush=True)
        save_cache(cache, cache_path)

    res = {k: cache[k] for k, _, _ in tasks if valid(k, cache.get(k))}
    if not quiet:
        print("  模型判定：缓存命中 %d，新判 %d，失败 %d" % (
            len(tasks) - len(todo), len(todo) - fail, fail), file=sys.stderr, flush=True)
    return res


if __name__ == "__main__":
    # 冒烟测试：确认端点和模型能通
    print("端点:", URL)
    print("模型:", MODEL)
    r = judge([("smoke:v1:test", '只输出 JSON：{"ok": true}')], cache_path="/tmp/_smoke.json")
    print("结果:", r)
