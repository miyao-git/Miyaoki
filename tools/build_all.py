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
    # open_jtalk 只取读音元数据（振假名 / 朗读文本 / 音调），不合成音频
    ("build_audio.py", []),
    ("build_db.py", []),
    # 异读判定（模型）先算好放进 data/build/verdicts.json，VPS 上合并时直接用缓存
    # （VPS 连不到 Mac 的 magpie）。只算判定，不改库；真正的合并由 sync.py push 在 VPS 上跑。
    ("merge_variants.py", ["--verdicts-only"]),
]
# edge-tts 音频在 VPS 上生成（tools/sync.py push 时跑），本地不再生成，也不再推音频

for script, extra in STEPS:
    print(f"\n=== {script} ===", flush=True)
    subprocess.run([sys.executable, os.path.join(HERE, script), *extra], check=True)
print("\n完成。构建是增量的：复习状态、反馈、人工补的内容都不会丢。")
