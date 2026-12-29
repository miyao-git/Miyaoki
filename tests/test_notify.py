#!/usr/bin/env python3
"""每日通知的回归测试：.venv/bin/python tests/test_notify.py
覆盖：通知時刻前に送らない / 時刻を過ぎたら残量入りの通知を1回だけ送る（同一学習日は
二重送信しない） / 複数 connection の同時 tick でも1回だけ送る（複数 worker の競態） /
通知時刻が day_start より前の場合は翌暦日に置かれる /
設定 API の時刻検証と、VAPID 秘密鍵がフロントへ返らないこと / 購読の登録・解除。
送信自体はモックし、実際の到達確認は実機のテスト通知で行う。"""
import datetime as dt
import importlib.util
import json
import os
import sqlite3
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
tmp = tempfile.mkdtemp(prefix="mk-notify-test-")
os.environ["MONOKAKIDO_DB"] = os.path.join(tmp, "app.db")
os.environ["MONOKAKIDO_AUDIO"] = os.path.join(tmp, "audio")
os.makedirs(os.environ["MONOKAKIDO_AUDIO"], exist_ok=True)

fails = []


def check(name, ok, detail=""):
    print(("PASS " if ok else "FAIL ") + name + (("  " + str(detail)) if detail else ""))
    if not ok:
        fails.append(name)


con = sqlite3.connect(os.environ["MONOKAKIDO_DB"])
con.executescript("""
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE words (identifier TEXT PRIMARY KEY, archived INT NOT NULL DEFAULT 0,
                    archive_reason TEXT, alt_readings TEXT);
CREATE TABLE cards (identifier TEXT PRIMARY KEY, state INT NOT NULL DEFAULT 0,
                    suspended INT NOT NULL DEFAULT 0, due TEXT, introduced_at TEXT);
INSERT INTO words VALUES ('due-1', 0, NULL, NULL), ('new-1', 0, NULL, NULL);
INSERT INTO cards VALUES ('due-1', 1, 0, '2026-01-15T00:00:00+00:00', '2026-01-01T00:00:00+00:00');
INSERT INTO cards VALUES ('new-1', 0, 0, NULL, '2026-01-15T10:00:00+00:00');
""")
for k, v in [("notify_enabled", True), ("notify_time", "21:00"),
             ("day_start_hour", 4), ("new_per_day", 20)]:
    con.execute("insert into settings values (?,?)", (k, json.dumps(v)))
con.commit()
con.close()

spec = importlib.util.spec_from_file_location("mk_server_notify_test", os.path.join(ROOT, "app", "server.py"))
srv = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srv)

sent = []
srv.send_push_all = lambda con_, payload: (sent.append(payload), (1, 0))[1]

# 購読が1件ある前提で数える（購読ゼロの日は「まだ送らない」仕様）
_c = srv.db()
_c.execute("insert into push_subscriptions values ('https://example.com/push/abc', 'p', 'a', NULL)")
_c.commit()
_c.close()

UTC = dt.timezone.utc
early = dt.datetime(2026, 1, 15, 20, 0, tzinfo=UTC)
evening = dt.datetime(2026, 1, 15, 22, 0, tzinfo=UTC)

check("通知時刻前は送らない", srv.due_reminder_check(early) is False and not sent)
check("時刻を過ぎたら残量入りで送る", srv.due_reminder_check(evening) is True and len(sent) == 1, sent)
if sent:
    check("本文に復習と新規の残量が入る",
          "復習 1 語" in sent[0]["body"] and "新規 19 語" in sent[0]["body"], sent[0]["body"])
check("同一学習日は二度送らない",
      srv.due_reminder_check(dt.datetime(2026, 1, 15, 23, 0, tzinfo=UTC)) is False and len(sent) == 1)
check("通知時刻が day_start より前なら翌暦日",
      srv._notify_instant("2026-01-15", "02:00", 4, UTC) == dt.datetime(2026, 1, 16, 2, 0, tzinfo=UTC))

# worker が複数あるとそれぞれ _notify_loop を回す。記録を「読んでから書く」と
# 同刻 tick で両方とも未送信と判定して二重送信になるため、Barrier で揃えて並行実行し、
# 勝者は1件だけ・送信は1回だけであることを確かめる。
import threading
from concurrent.futures import ThreadPoolExecutor

_c = srv.db()
_c.execute("delete from settings where key='notify_last_sent'")
_c.commit()
_c.close()
sent.clear()
_barrier = threading.Barrier(8)
def _race_once(_):
    _barrier.wait()
    return srv.due_reminder_check(evening)
with ThreadPoolExecutor(max_workers=8) as _ex:
    _results = list(_ex.map(_race_once, range(8)))
check("同時tickでも送るのは1件だけ", _results.count(True) == 1 and len(sent) == 1, (_results, sent))

try:
    import cryptography  # noqa: F401
    cfg = srv.push_config()
    check("push config が公開鍵を返す", cfg.get("available") and len(cfg.get("public_key", "")) > 80)
    try:
        srv.save_settings(srv.SettingsIn(notify_time="25:00"))
        check("不正な通知時刻は 422", False)
    except srv.HTTPException as e:
        check("不正な通知時刻は 422", e.status_code == 422)
    body = srv.save_settings(srv.SettingsIn(notify_time="07:30", notify_enabled=True))
    check("通知設定が保存され秘密鍵は漏れない",
          body["settings"]["notify_time"] == "07:30" and "vapid_private" not in body["settings"])
    srv.push_subscribe(srv.PushSubIn(
        endpoint="https://example.com/push/abc",
        keys={"p256dh": "p", "auth": "a"}, origin="https://example.com"))
    check("テスト通知の送信件数を返す", srv.push_test().get("sent") == 1)
    srv.push_unsubscribe(srv.PushEndpointIn(endpoint="https://example.com/push/abc"))
    con = sqlite3.connect(os.environ["MONOKAKIDO_DB"])
    left = con.execute("select count(*) from push_subscriptions").fetchone()[0]
    con.close()
    check("購読を解除できる", left == 0)
except ImportError:
    print("SKIP push API（cryptography/pywebpush 未インストール）")

print("\n%d FAILURES" % len(fails) if fails else "\nALL PASS")
sys.exit(1 if fails else 0)
