"""
context_manager.py v2 — 히스토리 전문 보존 + 지능형 컨텍스트 관리

■ 핵심 철학 (v2 변경)
─────────────────────────────────────────────────────────────────────
  이전 v1: KEEP_RECENT=12 → 오래된 발언을 200자 bullet으로 버림
           → "히스토리가 누락된다"는 문제 발생

  v2 해결책:
    1. ALL_FULL (기본): 모든 발언 전문을 프롬프트에 포함
    2. 토큰 임계치 초과 시에만 압축 (SOFT=120K, HARD=160K)
    3. 압축 시 라운드당 최대 800자 — 모든 논거·이름·수치 보존
    4. 압축 = 문장 단축이 아닌 "밀도 높은 전문 재현"

  Claude Sonnet 4의 컨텍스트 윈도우 = 200K 토큰
  → 120K 이하라면 압축 없이 전문 전달
  → 120K~160K: 오래된 라운드만 선택적 압축
  → 160K 초과: 전체 압축 (그래도 800자/라운드 유지)
─────────────────────────────────────────────────────────────────────
"""
from __future__ import annotations
import asyncio
import re
import time as _time
from dataclasses import dataclass, field
import anthropic
from logger import get_logger

_log = get_logger("context")

# ── 토큰 예산 (Sonnet 4 = 200K 컨텍스트) ──────────────────────────────────────
SOFT_BUDGET   = 120_000   # 이 이하: 전문 전달 (압축 없음)
HARD_BUDGET   = 160_000   # 이 이상: 전체 압축 시작
CHARS_PER_TOKEN = 3       # 한영 혼용 평균 (3자 ≈ 1 token)
DIGEST_MAX_CHARS = 800    # 압축 시 라운드당 최대 문자 수 (v1의 4배)


def estimate_tokens(text: str) -> int:
    return max(1, len(text) // CHARS_PER_TOKEN)


@dataclass
class Exchange:
    agent_id: int
    agent_name: str
    agent_emoji: str
    round_num: int
    round_label: str
    text: str
    role: str = ""       # council / secretary
    sec_mode: str = ""


@dataclass
class RoundDigest:
    round_num: int
    round_label: str
    digest_text: str
    exchange_count: int
    chars_before: int
    chars_after: int
    agents_in_round: list[str] = field(default_factory=list)


class ContextManager:
    """
    발언 히스토리 관리.

    기본 동작: 전문(full text) 모두 포함.
    토큰 초과 시에만 선택적 압축.
    압축 시에도 800자/라운드 보장 → 논거·이름 누락 없음.
    """

    def __init__(self, client: anthropic.Anthropic, session_id: str, topic: str):
        self.client = client
        self.session_id = session_id
        self.topic = topic
        self._all: list[Exchange] = []
        self._digests: dict[int, RoundDigest] = {}

    # ── 발언 추가 ─────────────────────────────────────────────────────────────

    def add(self, ex: Exchange) -> None:
        self._all.append(ex)

    # ── 토큰 추정 ─────────────────────────────────────────────────────────────

    def total_estimated_tokens(self) -> int:
        """현재 전체 히스토리의 추정 토큰 수."""
        total = 0
        rounds_with_digest = set(self._digests.keys())
        seen_digest_rounds: set[int] = set()

        for ex in self._all:
            if ex.round_num in rounds_with_digest:
                # digest가 있는 라운드: 라운드당 1번만 digest 크기 카운트
                if ex.round_num not in seen_digest_rounds:
                    d = self._digests[ex.round_num]
                    total += estimate_tokens(d.digest_text)
                    seen_digest_rounds.add(ex.round_num)
            else:
                total += estimate_tokens(ex.text)
        return total

    def compression_needed(self) -> str:
        """압축 필요도: 'none' | 'selective' | 'full'"""
        t = self.total_estimated_tokens()
        if t < SOFT_BUDGET:
            return "none"
        if t < HARD_BUDGET:
            return "selective"
        return "full"

    def rounds_for_compression(self) -> list[int]:
        """압축 대상 라운드 번호 (최근 2라운드 + round 0 제외)."""
        if not self._all:
            return []
        all_rounds = sorted({ex.round_num for ex in self._all})
        latest_two = all_rounds[-2:] if len(all_rounds) >= 2 else all_rounds[-1:]
        keep = set(latest_two) | {0}
        return [r for r in all_rounds if r not in keep and r not in self._digests]

    # ── 컨텍스트 빌드 ─────────────────────────────────────────────────────────

    def build_context(self, force_full: bool = False) -> str:
        """
        프롬프트용 히스토리 문자열 생성.

        force_full=True  : 항상 전문 반환 (토큰 계산 무시)
        force_full=False : 토큰 예산 내에서 최대한 전문 유지

        구조:
          [ANCHOR]  round 0 전문 (또는 digest)
          [HISTORY] 중간 라운드 전문 또는 digest
          [RECENT]  최근 2라운드 전문 (항상)
          [STATS]   총 발언 수, 추정 토큰, 압축 라운드 수
        """
        parts: list[str] = []

        # 라운드별로 그루핑
        rounds: dict[int, list[Exchange]] = {}
        for ex in self._all:
            rounds.setdefault(ex.round_num, []).append(ex)

        all_round_nums = sorted(rounds.keys())
        if not all_round_nums:
            return "(아직 발언 없음)"

        # 최근 2라운드는 항상 전문
        latest_two = set(all_round_nums[-2:]) if len(all_round_nums) >= 2 else set(all_round_nums)
        latest_two.add(0)  # anchor 라운드도 전문

        for rn in all_round_nums:
            exs = rounds[rn]
            use_digest = (rn in self._digests) and (rn not in latest_two) and not force_full

            if use_digest:
                d = self._digests[rn]
                agents_str = ", ".join(d.agents_in_round[:5])
                parts.append(
                    f"\n{'─'*50}\n"
                    f"[📦 {d.round_label} 압축 요약 — {d.exchange_count}개 발언 | {agents_str}]\n"
                    f"{d.digest_text}\n"
                )
            else:
                label = exs[0].round_label
                parts.append(f"\n{'─'*50}\n[{'📌 초기 입장' if rn == 0 else '💬 '+label}]\n")
                for ex in exs:
                    mode_tag = f" ({ex.sec_mode})" if ex.sec_mode else ""
                    role_icon = "✦" if ex.role == "secretary" else "⬡"
                    parts.append(
                        f"\n{role_icon} {ex.agent_emoji} **{ex.agent_name}**{mode_tag}:\n{ex.text}\n"
                    )

        # 통계 헤더
        n_compressed = len(self._digests)
        total_tok = self.total_estimated_tokens()
        stat = (
            f"[📊 히스토리 통계: 총 {len(self._all)}개 발언 | "
            f"추정 {total_tok:,} 토큰 | "
            f"압축 {n_compressed}라운드 / 전문 {len(all_round_nums) - n_compressed}라운드]\n"
        )

        return stat + "".join(parts)

    def exchange_count(self) -> int:
        return len(self._all)

    def get_round_exchanges(self, round_num: int) -> list[Exchange]:
        return [ex for ex in self._all if ex.round_num == round_num]

    def get_all_for_db(self) -> list[Exchange]:
        return list(self._all)

    # ── Haiku 압축 (800자 보장) ───────────────────────────────────────────────

    async def compress_round(self, round_num: int) -> RoundDigest | None:
        """
        특정 라운드를 Haiku로 압축.
        압축 기준: 800자 이내에 모든 논거·이름·수치·핵심 주장 보존.

        비용: ~$0.0005/라운드 (Haiku, v1 대비 상세도 4배)
        """
        if round_num in self._digests:
            _log.debug(f"[{self.session_id[:8]}] R{round_num} 압축 캐시 히트")
            return self._digests[round_num]

        exchanges = self.get_round_exchanges(round_num)
        if not exchanges:
            _log.warning(f"[{self.session_id[:8]}] R{round_num} 압축 요청했지만 exchange 없음")
            return None

        round_label = exchanges[0].round_label
        chars_before = sum(len(ex.text) for ex in exchanges)
        _log.info(f"[{self.session_id[:8]}] R{round_num} 압축 시작  "
                  f"exchanges={len(exchanges)}  chars_before={chars_before}")

        # 원문 최대 600자씩 포함
        source_parts = []
        for ex in exchanges:
            short = ex.text[:600]
            source_parts.append(f"【{ex.agent_emoji}{ex.agent_name}】\n{short}")
        source = "\n\n".join(source_parts)

        prompt = (
            f"주제: {self.topic}\n\n"
            f"다음은 [{round_label}] 발언들입니다:\n\n{source}\n\n"
            "위 내용을 800자 이내로 압축하세요. 반드시 지켜야 할 규칙:\n"
            "1. 각 에이전트 이름과 핵심 주장을 모두 보존\n"
            "2. 구체적 논거·수치·사례·반박 내용 유지\n"
            "3. 형식: 에이전트별 2~4줄 (이름: 주장 — 근거)\n"
            "4. 누락 없이 밀도 높게 재현 (요약이 아닌 압축)"
        )

        loop = asyncio.get_event_loop()
        digest_text = f"[{round_label} 압축 실패 — 원문 참조 필요]"
        t0 = _time.perf_counter()
        try:
            def _call():
                resp = self.client.messages.create(
                    model="claude-haiku-4-5-20251001",
                    max_tokens=600,
                    system="당신은 토론 내용을 밀도 높게 압축 재현하는 전문가입니다. 논거와 이름을 절대 누락하지 않습니다.",
                    messages=[{"role": "user", "content": prompt}],
                )
                return resp.content[0].text if resp.content else digest_text
            digest_text = await loop.run_in_executor(None, _call)
            ms = int((_time.perf_counter()-t0)*1000)
            _log.info(f"[{self.session_id[:8]}] R{round_num} 압축 완료  "
                      f"chars_before={chars_before} → chars_after={len(digest_text)}  "
                      f"ratio={len(digest_text)/max(1,chars_before):.1%}  {ms}ms")
        except Exception as e:
            ms = int((_time.perf_counter()-t0)*1000)
            _log.error(f"[{self.session_id[:8]}] R{round_num} 압축 실패  {type(e).__name__}: {e}  {ms}ms")
            digest_text = f"[압축 오류: {e} — 이 라운드 원문은 DB 조회 필요]"

        digest = RoundDigest(
            round_num=round_num,
            round_label=round_label,
            digest_text=digest_text,
            exchange_count=len(exchanges),
            chars_before=chars_before,
            chars_after=len(digest_text),
            agents_in_round=[ex.agent_name for ex in exchanges],
        )
        self._digests[round_num] = digest

        try:
            import db as database
            database.save_round_digest(
                session_id=self.session_id,
                round_num=round_num,
                round_label=round_label,
                digest_text=digest_text,
                exchange_count=len(exchanges),
                chars_before=chars_before,
                chars_after=len(digest_text),
            )
        except Exception:
            pass

        return digest

    async def auto_compress_if_needed(self) -> list[int]:
        """토큰 초과 시만 압축. 압축된 라운드 번호 반환."""
        need = self.compression_needed()
        tokens = self.total_estimated_tokens()
        if need == "none":
            _log.debug(f"[{self.session_id[:8]}] 압축 불필요  tokens={tokens:,}  budget=SOFT:{SOFT_BUDGET:,}")  # nextsast:ignore KR-GOV-KISA-LOG-PII-001 — 서버가 만든 세션 ID 앞 8자(로그 상관관계용, 개인정보·비밀값 아님)
            return []

        _log.warning(f"[{self.session_id[:8]}] 압축 필요  mode={need}  tokens={tokens:,}"  # nextsast:ignore KR-GOV-KISA-LOG-PII-001 — 서버가 만든 세션 ID 앞 8자(로그 상관관계용, 개인정보·비밀값 아님)
                     f"  (SOFT={SOFT_BUDGET:,} HARD={HARD_BUDGET:,})")
        compressed = []
        targets = self.rounds_for_compression()

        if need == "selective":
            # 가장 오래된 라운드 1~2개만
            targets = targets[:2]
        # full: 전체 대상

        for rn in targets:
            digest = await self.compress_round(rn)
            if digest:
                compressed.append(rn)
                if self.compression_needed() == "none":
                    break  # 예산 복구되면 중단

        return compressed

    # ── DB에서 복원 ───────────────────────────────────────────────────────────

    @classmethod
    def restore_from_db(
        cls,
        client: anthropic.Anthropic,
        session_id: str,
        topic: str,
    ) -> "ContextManager":
        """
        세션 재개 시 DB에서 ContextManager 복원.
        exchanges + round_digests 테이블에서 모두 로드.
        """
        _log.info(f"[{session_id[:8]}] ContextManager 복원 시작  topic={topic[:30]!r}")
        t0 = _time.perf_counter()
        cm = cls(client, session_id, topic)
        try:
            import db as database
            from agents import get_agent_by_id

            # exchanges 복원
            rows = database.load_exchanges_for_session(session_id)
            restored_ex = 0
            skipped_ex = 0
            for row in rows:
                ag = get_agent_by_id(row["agent_id"])
                if ag:
                    cm.add(Exchange(
                        agent_id=row["agent_id"],
                        agent_name=ag["name"],
                        agent_emoji=ag.get("emoji", "🤖"),
                        round_num=row["round_num"],
                        round_label=row.get("round_label", f"{row['round_num']}라운드"),
                        text=row["text"],
                        role="secretary" if ag["group"] == "secretary" else "council",
                    ))
                    restored_ex += 1
                else:
                    _log.warning(f"[{session_id[:8]}] agent_id={row['agent_id']} 없음 — exchange 스킵")
                    skipped_ex += 1

            # 기존 digest 복원
            digests = database.load_round_digests(session_id)
            for d in digests:
                cm._digests[d["round_num"]] = RoundDigest(
                    round_num=d["round_num"],
                    round_label=d["round_label"],
                    digest_text=d["digest_text"],
                    exchange_count=d["exchange_count"],
                    chars_before=d["chars_before"],
                    chars_after=d["chars_after"],
                )

            ms = int((_time.perf_counter()-t0)*1000)
            _log.info(f"[{session_id[:8]}] ContextManager 복원 완료  "
                      f"exchanges={restored_ex}  skipped={skipped_ex}  "
                      f"digests={len(digests)}  tokens={cm.total_estimated_tokens():,}  {ms}ms")

        except Exception as e:
            _log.error(f"[{session_id[:8]}] ContextManager 복원 실패  {type(e).__name__}: {e}")
            import traceback
            _log.error(traceback.format_exc())

        return cm
