"""
stance.py — 에이전트 입장 변화 추적 (Stance Tracking)

■ 개념
─────────────────────────────────────────────────────────────────
토론이 진행될수록 에이전트의 입장이 바뀌는가?
  - 초기 입장: 찬성/반대/중립/복합
  - 라운드별 변화: 상대 논거에 설득되거나 더 강경해지는가

스펙트럼: -5 (강한 반대) ~ 0 (중립) ~ +5 (강한 찬성)

■ 트레이드오프
─────────────────────────────────────────────────────────────────
- 각 발언에서 입장 추출 → Claude haiku 호출 (채점과 마찬가지로 추가 비용)
- "입장"은 주제에 따라 달라지므로 topic 컨텍스트 필수
- 텍스트만으로 "설득됨"과 "전략적 양보" 구분은 매우 어려움
  → 단순 스펙트럼 위치만 추적, 해석은 사용자에게
─────────────────────────────────────────────────────────────────
"""

import json
import asyncio
import anthropic
import db as database


STANCE_SYSTEM = """당신은 토론 분석 전문가입니다.
주어진 토론 발언에서 화자의 입장을 분석하고 JSON만 반환하세요.

스펙트럼:
-5: 매우 강한 반대 (절대 반대, 타협 불가)
-3: 반대 (반대하지만 일부 인정)
-1: 약한 반대 (약간 부정적)
 0: 중립 (양쪽 모두 유효)
+1: 약한 찬성 (약간 긍정적)
+3: 찬성 (찬성하지만 우려 있음)
+5: 매우 강한 찬성 (전적으로 지지)

출력 (JSON only, no markdown):
{"score":-3,"label":"반대","key_claim":"핵심 주장 한 문장","shifted":false,"shift_reason":""}

shifted: 이전 라운드와 비교해 입장이 바뀌었으면 true
shift_reason: 바뀐 이유 (바뀌지 않았으면 빈 문자열)
"""


async def extract_stance(
    client: anthropic.Anthropic,
    topic: str,
    agent_name: str,
    exchange_text: str,
    prev_score: float | None = None,
) -> dict:
    """
    발언 1건의 입장 추출.
    반환: {"score":float, "label":str, "key_claim":str, "shifted":bool, "shift_reason":str}
    """
    prev_info = f"\n\n이전 라운드 입장 점수: {prev_score}" if prev_score is not None else ""
    prompt = (
        f"토론 주제: {topic}\n\n"
        f"발언자: {agent_name}\n{prev_info}\n\n"
        f"발언 내용:\n{exchange_text[:2500]}"
    )

    loop = asyncio.get_event_loop()

    def _call():
        resp = client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=200,
            system=STANCE_SYSTEM,
            messages=[{"role": "user", "content": prompt}],
        )
        return resp.content[0].text if resp.content else "{}"

    raw = await loop.run_in_executor(None, _call)

    try:
        clean = raw.strip().replace("```json", "").replace("```", "").strip()
        data = json.loads(clean)
    except Exception:
        data = {"score": 0, "label": "중립", "key_claim": "", "shifted": False, "shift_reason": ""}

    score = max(-5.0, min(5.0, float(data.get("score", 0))))
    return {
        "score": score,
        "label": data.get("label", _score_to_label(score)),
        "key_claim": data.get("key_claim", "")[:200],
        "shifted": bool(data.get("shifted", False)),
        "shift_reason": data.get("shift_reason", "")[:300],
    }


def _score_to_label(score: float) -> str:
    if score <= -4: return "강한 반대"
    if score <= -2: return "반대"
    if score <= -0.5: return "약한 반대"
    if score < 0.5: return "중립"
    if score < 2: return "약한 찬성"
    if score < 4: return "찬성"
    return "강한 찬성"


async def track_session_stances(
    client: anthropic.Anthropic,
    session_id: str,
    topic: str,
    exchanges_by_round: list[list[dict]],  # [[{agent_id,agent_name,text},...], ...]
    on_progress=None,
) -> dict[int, list[dict]]:
    """
    라운드별로 각 에이전트의 입장 추적.
    반환: {agent_id: [{"round":0, "score":2.0, "label":"찬성", ...}, ...]}
    """
    # agent_id → 이전 라운드 score
    prev_scores: dict[int, float] = {}
    results: dict[int, list[dict]] = {}
    total = sum(len(r) for r in exchanges_by_round)
    done = 0

    for round_num, exchanges in enumerate(exchanges_by_round):
        for ex in exchanges:
            aid = ex["agent_id"]
            prev = prev_scores.get(aid)
            stance = await extract_stance(
                client=client,
                topic=topic,
                agent_name=ex.get("agent_name", f"Agent {aid}"),
                exchange_text=ex["text"],
                prev_score=prev,
            )
            stance.update({
                "session_id": session_id,
                "agent_id": aid,
                "agent_name": ex.get("agent_name", ""),
                "round_num": round_num,
            })
            database.save_stance(stance)
            prev_scores[aid] = stance["score"]
            if aid not in results:
                results[aid] = []
            results[aid].append(stance)
            done += 1
            if on_progress:
                await on_progress(done, total)

    return results


def load_stances(session_id: str) -> list[dict]:
    return database.load_stances(session_id)


def get_stance_summary(session_id: str) -> dict:
    """
    세션 전체 입장 변화 요약.
    - 에이전트별 초기/최종 입장
    - 가장 많이 변한 에이전트
    - 전체 평균 입장 변화 방향
    """
    stances = load_stances(session_id)
    if not stances:
        return {"session_id": session_id, "agents": [], "most_shifted": None}

    by_agent: dict[int, list] = {}
    for s in stances:
        aid = s["agent_id"]
        if aid not in by_agent:
            by_agent[aid] = []
        by_agent[aid].append(s)

    agents = []
    for aid, history in by_agent.items():
        history_sorted = sorted(history, key=lambda x: x["round_num"])
        initial = history_sorted[0]
        final = history_sorted[-1]
        total_shift = abs(final["score"] - initial["score"])
        shift_direction = "→" if abs(final["score"] - initial["score"]) < 0.5 else (
            "찬성 방향 ↗" if final["score"] > initial["score"] else "반대 방향 ↘"
        )
        agents.append({
            "agent_id": aid,
            "agent_name": history_sorted[0]["agent_name"],
            "initial_score": initial["score"],
            "initial_label": initial["label"],
            "final_score": final["score"],
            "final_label": final["label"],
            "total_shift": round(total_shift, 2),
            "shift_direction": shift_direction,
            "shifted_count": sum(1 for h in history_sorted if h.get("shifted")),
            "history": [
                {"round": h["round_num"], "score": h["score"],
                 "label": h["label"], "key_claim": h.get("key_claim", "")}
                for h in history_sorted
            ],
        })

    agents.sort(key=lambda x: -x["total_shift"])
    most_shifted = agents[0] if agents else None

    return {
        "session_id": session_id,
        "agents": agents,
        "most_shifted": most_shifted,
        "consensus_direction": _consensus_direction(agents),
    }


def _consensus_direction(agents: list[dict]) -> str:
    if not agents:
        return "데이터 없음"
    avg_final = sum(a["final_score"] for a in agents) / len(agents)
    avg_initial = sum(a["initial_score"] for a in agents) / len(agents)
    delta = avg_final - avg_initial
    if abs(delta) < 0.3:
        return f"전체 평균 입장 변화 없음 (Δ{delta:+.2f})"
    dir_str = "찬성 방향으로 수렴" if delta > 0 else "반대 방향으로 수렴"
    return f"{dir_str} (Δ{delta:+.2f})"
