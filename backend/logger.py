"""
Council Hub — 구조화 로거 (logger.py)
모든 단계/시간/오류를 단계 번호와 함께 기록
"""
import logging
import sys
import time
import traceback
from datetime import datetime
from functools import wraps
from typing import Any

# ── ANSI 색상 ──────────────────────────────────────────────────────────────
CLR = {
    "RESET":   "\033[0m",
    "BOLD":    "\033[1m",
    "RED":     "\033[91m",
    "GREEN":   "\033[92m",
    "YELLOW":  "\033[93m",
    "BLUE":    "\033[94m",
    "MAGENTA": "\033[95m",
    "CYAN":    "\033[96m",
    "WHITE":   "\033[97m",
    "DIM":     "\033[2m",
}

def _c(text: str, *colors: str) -> str:
    return "".join(CLR[c] for c in colors) + str(text) + CLR["RESET"]

# ── 포매터 ─────────────────────────────────────────────────────────────────
class CouncilFormatter(logging.Formatter):
    LEVEL_COLORS = {
        "DEBUG":    ("DIM",),
        "INFO":     ("GREEN",),
        "WARNING":  ("YELLOW", "BOLD"),
        "ERROR":    ("RED", "BOLD"),
        "CRITICAL": ("RED", "BOLD"),
    }

    def format(self, record: logging.LogRecord) -> str:
        ts = datetime.now().strftime("%H:%M:%S.%f")[:-3]
        lvl = record.levelname
        colors = self.LEVEL_COLORS.get(lvl, ("WHITE",))
        lvl_str = _c(f"{lvl:<8}", *colors)
        name_str = _c(record.name[:18], "CYAN")
        msg = record.getMessage()

        # 단계 번호 강조
        if "STEP" in msg or "단계" in msg:
            msg = _c(msg, "BOLD", "WHITE")

        # 오류 강조
        if record.exc_info:
            msg += "\n" + _c(self.formatException(record.exc_info), "RED")

        return f"{_c(ts,'DIM')} {lvl_str} {name_str} | {msg}"

# ── 루트 설정 ──────────────────────────────────────────────────────────────
def setup_logging(level: int = logging.DEBUG) -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(CouncilFormatter())
    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(level)
    # 외부 라이브러리 노이즈 억제
    for noisy in ("httpx","httpcore","anthropic","asyncio","uvicorn.access"):
        logging.getLogger(noisy).setLevel(logging.WARNING)

def get_logger(name: str) -> logging.Logger:
    return logging.getLogger(name)

# ── 타이머 컨텍스트 ────────────────────────────────────────────────────────
class Timer:
    """with Timer("작업명") as t: ... → t.elapsed_ms"""
    def __init__(self, label: str, logger: logging.Logger | None = None):
        self.label = label
        self.logger = logger
        self.elapsed_ms = 0.0

    def __enter__(self):
        self._start = time.perf_counter()
        return self

    def __exit__(self, *_):
        self.elapsed_ms = (time.perf_counter() - self._start) * 1000
        if self.logger:
            self.logger.debug(f"⏱  {self.label} → {self.elapsed_ms:.1f}ms")

# ── 단계 추적기 ────────────────────────────────────────────────────────────
class StepTracker:
    """
    토론 세션 한 건의 단계별 진행을 추적.
    사용: st = StepTracker(session_id, logger)
          st.step("설정 로드")
          st.ok("설정 로드 완료", council=5, rounds=3)
          st.err("API 오류", exc)
    """
    def __init__(self, session_id: str, logger: logging.Logger):
        self.sid = session_id[:8]
        self.log = logger
        self._n = 0
        self._start = time.perf_counter()

    def _elapsed(self) -> str:
        ms = (time.perf_counter() - self._start) * 1000
        if ms < 1000:
            return f"{ms:.0f}ms"
        return f"{ms/1000:.1f}s"

    def step(self, desc: str, **kw) -> int:
        self._n += 1
        kw_str = "  " + "  ".join(f"{k}={v}" for k,v in kw.items()) if kw else ""
        self.log.info(f"[{self.sid}] STEP {self._n:02d} ▶ {desc}{kw_str}  +{self._elapsed()}")
        return self._n

    def ok(self, desc: str, **kw) -> None:
        kw_str = "  " + "  ".join(f"{k}={v}" for k,v in kw.items()) if kw else ""
        self.log.info(f"[{self.sid}]      ✓ {desc}{kw_str}  +{self._elapsed()}")

    def warn(self, desc: str, **kw) -> None:
        kw_str = "  " + "  ".join(f"{k}={v}" for k,v in kw.items()) if kw else ""
        self.log.warning(f"[{self.sid}]      ⚠ {desc}{kw_str}  +{self._elapsed()}")

    def err(self, desc: str, exc: Exception | None = None, **kw) -> None:
        kw_str = "  " + "  ".join(f"{k}={v}" for k,v in kw.items()) if kw else ""
        self.log.error(f"[{self.sid}]      ✗ {desc}{kw_str}  +{self._elapsed()}")
        if exc:
            self.log.error(f"[{self.sid}]        {type(exc).__name__}: {exc}")
            tb = traceback.format_exc()
            for line in tb.strip().splitlines():
                self.log.error(f"[{self.sid}]          {line}")

    def done(self, desc: str = "완료") -> None:
        self.log.info(
            f"[{self.sid}] ━━━ {desc} (총 {self._n}단계, {self._elapsed()}) ━━━"
        )

# ── 데코레이터 ────────────────────────────────────────────────────────────
def log_call(logger: logging.Logger, level: int = logging.DEBUG):
    """함수 호출/반환/오류를 자동 기록하는 데코레이터"""
    def decorator(fn):
        @wraps(fn)
        async def async_wrapper(*args, **kw):
            t0 = time.perf_counter()
            logger.log(level, f"→ {fn.__name__}() 호출")
            try:
                result = await fn(*args, **kw)
                ms = (time.perf_counter()-t0)*1000
                logger.log(level, f"← {fn.__name__}() 완료  {ms:.1f}ms")
                return result
            except Exception as e:
                ms = (time.perf_counter()-t0)*1000
                logger.error(f"✗ {fn.__name__}() 실패  {ms:.1f}ms  {type(e).__name__}: {e}")
                raise
        @wraps(fn)
        def sync_wrapper(*args, **kw):
            t0 = time.perf_counter()
            logger.log(level, f"→ {fn.__name__}() 호출")
            try:
                result = fn(*args, **kw)
                ms = (time.perf_counter()-t0)*1000
                logger.log(level, f"← {fn.__name__}() 완료  {ms:.1f}ms")
                return result
            except Exception as e:
                ms = (time.perf_counter()-t0)*1000
                logger.error(f"✗ {fn.__name__}() 실패  {ms:.1f}ms  {type(e).__name__}: {e}")
                raise
        import asyncio
        if asyncio.iscoroutinefunction(fn):
            return async_wrapper
        return sync_wrapper
    return decorator
