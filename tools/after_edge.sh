#!/bin/sh
# 等 edge-tts 批量跑完后自动重新汇总数据库，把音频路径切到 edge 版本。
# 用法：nohup sh tools/after_edge.sh > data/logs/after_edge.log 2>&1 &
set -eu
cd /Users/miyao/pi-work/monokakido

while pgrep -f "tools/build_audio_edge.py" >/dev/null 2>&1; do
  sleep 30
done

echo "=== $(date '+%F %T') edge 批量已结束，开始汇总 ==="
.venv/bin/python tools/build_db.py
echo "=== $(date '+%F %T') 完成 ==="
