#!/usr/bin/env python3
"""本地调试用的简化构建：词典内容 -> 例句 -> 读音 meta -> app.db
（不含 merge_pending / edge 音频 / merge_variants；正式链路在 VPS 上跑，见 tools/sync.py）。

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
    # open_jtalk 只取读音元数据（振假名 / 朗读文本 / 音调），不合成音频
    ("build_audio.py", []),
    ("build_db.py", []),
]
# edge-tts 音频在 VPS 上生成（tools/sync.py push 时跑），本地不再生成，也不再推音频

for script, extra in STEPS:
    print(f"\n=== {script} ===", flush=True)
    subprocess.run([sys.executable, os.path.join(HERE, script), *extra], check=True)
print("\n完成。构建是增量的：复习状态、人工补的内容都不会丢。")
