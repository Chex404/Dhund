"""Copy data/ into agent/data/ so the agent Lambda package carries the scenario files.

Run before `sam build`:  python scripts/prepare_build.py
"""
import shutil
from pathlib import Path

root = Path(__file__).resolve().parent.parent
dst = root / "agent" / "data"
shutil.rmtree(dst, ignore_errors=True)
shutil.copytree(root / "data", dst)
print(f"copied {root / 'data'} -> {dst}")
