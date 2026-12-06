"""
scorer.py — 발언 자동 채점 (Argument Quality Scoring)

■ 채점 기준 3가지
─────────────────────────────────────────────────────────────────
1. 논리성 (Logic)      1-10: 전제→결론 흐름, 모순 없음
2. 증거력 (Evidence)   1-10: 구체적 사례/데이터/인용 제시 여부
3. 설득력 (Persuasion) 1-10: 반대 입장 인정 + 자기 주장 강화

종합 점수 = (Logic*0.4 + Evidence*0.3 + Persuasion*0.3)

■ 트레이드오프
─────────────────────────────────────────────────────────────────
- 채점도 Claude 호출 → 발언 1건당 추가 토큰 ~300 입력 + ~100 출력 ≈ $0.0024
- 전체 채점 시 비용 증가. "선택적 채점" 옵션 제공.
- AI 채점의 주관성: 동일 발언도 프롬프트 변화에 따라 점수 달라질 수 있음
  → 여러 번 채점하면 평균으로 안정화 (미구현, 향후 과제)
─────────────────────────────────────────────────────────────────
"""

import json
import asyncio
import anthropic
import db as database


SCORER_SYSTEM = """당신은 논증 품질 평가 전문가입니다.
주어진 토론 발언을 아래 3가지 기준으로 각각 1~10점 채점하고,
반드시 JSON만 반환하세요 (설명 텍스트 없이).

채점 기준:
- logic: 논리성 — 전제와 결론의 흐름, 내부 모순 없음, 논리적 오류 없음
- evidence: 증거력 — 구체적 사례, 데이터, 인용, 역사적 사실 등 근거 제시
- persuasion: 설득력 — 반대 입장 인정 후 자기 주장 강화, 청중 설득 효과

출력 형식 (JSON only, no markdown):
{"logic":7,"evidence":5,"persuasion":8,"logic_reason":"...","evidence_reason":"...","persuasion_reason":"..."}
"""


async def score_exchange(
    client: anthropic.Anthropic,
    topic: str,
    agent_name: str,
    agent_role: str,
    exchange_text: str,
) -> dict:
    """
    발언 1건 채점. Claude mini 호출.
    반환: {"logic":int, "evidence":int, "persuasion":int, "total":float,
           "logic_reason":str, "evidence_reason":str, "persuasion_reason":str}
    """
    prompt = (
        f"토론 주제: {topic}\n\n"
        f"발언자: {agent_name} ({agent_role})\n\n"
        f"발언 내용:\n{exchange_text[:3000]}"  # 3000자 제한
    )

    loop = asyncio.get_event_loop()

    def _call():
        resp = client.messages.create(
            model="claude-haiku-4-5-20251001",  # 채점은 저렴한 모델 사용
            max_tokens=300,
            system=SCORER_SYSTEM,
            messages=[{"role": "user", "content": prompt}],
        )
        return resp.content[0].text if resp.content else "{}"

    raw = await loop.run_in_executor(None, _call)

    try:
        clean = raw.strip().replace("```json", "").replace("```", "").strip()
        data = json.loads(clean)
    except Exception:
        data = {"logic": 5, "evidence": 5, "persuasion": 5}

    logic = max(1, min(10, int(data.get("logic", 5))))
    evidence = max(1, min(10, int(data.get("evidence", 5))))
    persuasion = max(1, min(10, int(data.get("persuasion", 5))))
    total = round(logic * 0.4 + evidence * 0.3 + persuasion * 0.3, 2)

    return {
        "logic": logic,
        "evidence": evidence,
        "persuasion": persuasion,
        "total": total,
        "logic_reason": data.get("logic_reason", ""),
        "evidence_reason": data.get("evidence_reason", ""),
        "persuasion_reason": data.get("persuasion_reason", ""),
    }


async def score_session(
    client: anthropic.Anthropic,
    session_id: str,
    topic: str,
    exchanges: list[dict],  # [{"agent_id":int, "agent_name":str, "agent_role":str, "text":str, "round":int}]
    on_progress=None,        # async (done:int, total:int) -> None
) -> list[dict]:
    """
    세션 전체 발언 채점. DB에 저장.
    비용 절감을 위해 Council 발언만 채점 (간사단 제외 옵션).
    """
    results = []
    for i, ex in enumerate(exchanges):
        score = await score_exchange(
            client=client,
            topic=topic,
            agent_name=ex["agent_name"],
            agent_role=ex.get("agent_role", ""),
            exchange_text=ex["text"],
        )
        score.update({
            "session_id": session_id,
            "agent_id": ex["agent_id"],
            "agent_name": ex["agent_name"],
            "round_num": ex["round"],
        })
        database.save_score(score)
        results.append(score)
        if on_progress:
            await on_progress(i + 1, len(exchanges))

    return results


def load_scores(session_id: str) -> list[dict]:
    return database.load_scores(session_id)


def get_score_leaderboard(session_id: str) -> list[dict]:
    """에이전트별 평균 점수 순위."""
    scores = load_scores(session_id)
    if not scores:
        return []

    agg: dict[int, dict] = {}
    for s in scores:
        aid = s["agent_id"]
        if aid not in agg:
            agg[aid] = {
                "agent_id": aid,
                "agent_name": s["agent_name"],
                "count": 0,
                "logic_sum": 0.0,
                "evidence_sum": 0.0,
                "persuasion_sum": 0.0,
                "total_sum": 0.0,
            }
        agg[aid]["count"] += 1
        agg[aid]["logic_sum"] += s["logic"]
        agg[aid]["evidence_sum"] += s["evidence"]
        agg[aid]["persuasion_sum"] += s["persuasion"]
        agg[aid]["total_sum"] += s["total"]

    board = []
    for a in agg.values():
        n = a["count"]
        board.append({
            "agent_id": a["agent_id"],
            "agent_name": a["agent_name"],
            "rounds_scored": n,
            "avg_logic": round(a["logic_sum"] / n, 2),
            "avg_evidence": round(a["evidence_sum"] / n, 2),
            "avg_persuasion": round(a["persuasion_sum"] / n, 2),
            "avg_total": round(a["total_sum"] / n, 2),
        })

    return sorted(board, key=lambda x: -x["avg_total"])
