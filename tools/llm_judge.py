#!/usr/bin/env python3
"""本地模型（magpie）判「规则拿不准」的东西，结果缓存到 data/build/verdicts.json。

  默认 http://127.0.0.1:3425/v1/chat/completions（OpenAI 兼容，不需要 key）
  环境变量：MAGPIE_URL / MAGPIE_MODEL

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
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "data", "build", "verdicts.json")


def _load_cfg():
    """端点配置：本机 127.0.0.1 不需要 key；局域网/Tailscale 访问要带 key。

    优先级：环境变量 > data/magpie.json（{"url":..., "key":...}）> data/magpie.key > 默认
    两个文件都在 data/ 下，已 gitignore，不会进仓库。
    """
    cfg = {}
    try:
        cfg = json.load(open(os.path.join(ROOT, "data", "magpie.json"), encoding="utf-8"))
    except Exception:
        pass
    url = os.environ.get("MAGPIE_URL") or cfg.get("url") or "http://127.0.0.1:3425/v1/chat/completions"
    key = os.environ.get("MAGPIE_KEY") or cfg.get("key") or ""
    if not key:
        try:
            key = open(os.path.join(ROOT, "data", "magpie.key"), encoding="utf-8").read().strip()
        except Exception:
            pass
    return url, key


URL, KEY = _load_cfg()
MODEL = os.environ.get("MAGPIE_MODEL", "opencode-go/deepseek-v4.1-flash")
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


def _parse(text):
    """模型偶尔会包 ```json 围栏或前后带话，取出第一个 JSON 对象。"""
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except Exception:
        return None


def _call(prompt, url=URL, model=MODEL):
    body = {"model": model, "temperature": 0,
            "messages": [{"role": "user", "content": prompt}]}
    headers = {"Content-Type": "application/json"}
    if KEY:
        headers["Authorization"] = "Bearer " + KEY
    req = urllib.request.Request(url, json.dumps(body).encode("utf-8"), headers)
    _throttle()
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            out = json.load(r)
    except urllib.error.HTTPError as e:
        if e.code == 429:                     # 限流：按 Retry-After 退避，让外层重试
            try:
                time.sleep(float(e.headers.get("Retry-After") or 5))
            except ValueError:
                time.sleep(5)
        raise
    return _parse(out["choices"][0]["message"]["content"])


def reachable(url=URL, timeout=5):
    """端点通不通。VPS 上跑合并时 magpie 在 Mac 本地，这里会很快失败，
    所以先探一下，不通就直接用缓存 / 规则，不去一个个超时。"""
    base = url.rsplit("/v1/", 1)[0] + "/v1/models"
    headers = {"Authorization": "Bearer " + KEY} if KEY else {}
    try:
        req = urllib.request.Request(base, headers=headers)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status == 200
    except Exception:
        return False


def judge(tasks, workers=WORKERS, url=URL, model=MODEL, cache_path=CACHE, quiet=False,
          rejudge=False, recheck_stale=False):
    """tasks: [(key, prompt)]，key 要自带提示词版本。

    返回 {key: 判定}；拿不到判定的 key 不在结果里（调用方按「没判定」处理）。

    缓存 key **不带模型 id**：判定是关于「这句话/这个词」的事实，不是关于模型的事实，
    所以换模型不该把已经问过的结果丢掉。每条判定里记 `_model` 标明是谁判的。
    确实想用新模型重判时传 rejudge=True（或者改提示词版本号）。
    """
    cache = load_cache(cache_path)

    def stale(k):
        """缓存里的判定是别的模型（或者没记来源）做的 → 想让当前模型复核一遍。"""
        v = cache.get(k)
        return bool(v) and v.get("_model") != model

    todo = [(k, p) for k, p in tasks
            if rejudge or k not in cache or (recheck_stale and stale(k))]
    fail = 0

    def work(item):
        k, p = item
        for attempt in (1, 2, 3):             # 失败重试，间隔拉长
            try:
                v = _call(p, url, model)
                if v is not None:
                    return k, v
            except Exception:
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
                    if k in cache and cache[k].get("_model") != model:
                        v["_prev"] = cache[k]      # 复核：旧判定留在 _prev，不丢
                    cache[k] = v
                if done % 100 == 0:
                    save_cache(cache, cache_path)      # 中途也存一下，断了不用重头
                    if not quiet:
                        print("    进度 %d/%d（失败 %d）" % (done, len(todo), fail),
                              file=sys.stderr, flush=True)
        save_cache(cache, cache_path)

    res = {k: cache[k] for k, _ in tasks if k in cache}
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
