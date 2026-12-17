"""backend/ 를 sys.path 에 둔다 — `pytest` 를 저장소 루트나 backend/ 어디서 돌려도 `main`·`security` 를 찾게."""
import sys
from pathlib import Path

_HERE = Path(__file__).resolve().parent
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))
