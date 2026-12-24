#!/usr/bin/env python3
"""一条命令跑完整构建：词典内容 -> 例句 -> 音频 -> app.db。

书签先自己导出（需要能读词典 App 容器的权限）：
    python3 extract_bookmarks.py
再跑：
    python3 tools/build_all.py
"""
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from common import BUILD  # noqa: E402

STEPS = [
    ("build_dict.py", []),
    ("build_examples.py", []),
    ("build_audio.py", ["--examples", os.path.join(BUILD, "examples.json")]),
    ("build_db.py", []),
    # edge-tts 音频要读 app.db 里的 tts_text / 例句，所以放在 build_db 之后
    ("build_audio_edge.py", ["--what", "all"]),
]

for script, extra in STEPS:
    print(f"\n=== {script} ===", flush=True)
    subprocess.run([sys.executable, os.path.join(HERE, script), *extra], check=True)
print("\n完成。构建是增量的：复习状态、反馈、人工补的内容都不会丢。")
