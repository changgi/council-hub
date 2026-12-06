"""
summary.py — 토론 자동 요약 (합의점 + 쟁점 + 결론)

■ 생성 내용
─────────────────────────────────────────────────────────────────
1. 합의점 (Consensus Points)   — 대부분 동의한 것
2. 주요 쟁점 (Key Issues)      — 끝까지 의견이 갈린 것
3. 최고 논거 (Best Arguments)  — 가장 설득력 있었던 발언 3개
4. 결론 제안 (Suggested Next)  — 후속 액션 또는 추가 탐구 주제
5. 한 줄 요약 (One-liner)      — 트위터 스레드 첫 문장 수준
─────────────────────────────────────────────────────────────────
"""

import json
import asyncio
import time
import anthropic
import db as database


SUMMARY_SYSTEM = """당신은 토론 분석 및 요약 전문가입니다.
전체 토론을 분석하여 아래 형식의 JSON을 반환하세요. 마크다운 코드 블록 없이 JSON만 반환하세요.

{
  "one_liner": "토론 전체를 한 문장으로",
  "consensus": ["합의된 사항 1", "합의된 사항 2", ...],
  "open_issues": ["미해결 쟁점 1", "미해결 쟁점 2", ...],
  "best_arguments": [
    {"agent": "이름", "quote": "발언 일부 (50자 이내)", "reason": "이 논거가 강력한 이유"},
    ...
  ],
  "suggested_next": ["후속 질문 또는 액션 1", "후속 질문 또는 액션 2", ...],
  "overall_verdict": "토론 결론을 2~3문장으로"
}
"""

# 토론 모드별 추가 요약 가이드
MODE_SUMMARY_HINTS = {
    "oxford": "찬성 측과 반대 측의 최강 논거를 각각 명시하고, 어느 쪽이 더 설득력 있었는지 판정하세요.",
    "socratic": "제기된 질문들이 어떤 전제를 드러냈는지, 무엇이 밝혀지고 무엇이 여전히 불분명한지 정리하세요.",
    "panel": "각 전문 분야의 관점이 서로 어떻게 교차하고 보완했는지, 학제적 통찰을 정리하세요.",
    "free": "",
}


async def generate_summary(
    client: anthropic.Anthropic,
    session_id: str,
    topic: str,
    session: dict,
    debate_mode: str = "free",
) -> dict:
    """
    세션 전체 토론을 읽어 요약 생성 + DB 저장.
    반환: 요약 dict
    """
    # 전체 발언 텍스트 수집 (최대 12000자)
    from agents import get_agent_by_id
    parts: list[str] = []
    char_budget = 10000

    for rnd in session.get("rounds", []):
        for ex in rnd.get("exchanges", []):
            ag = get_agent_by_id(ex["agent_id"]) or {}
            name = ag.get("name", f"Agent{ex['agent_id']}")
            snippet = ex["text"][:600]
            parts.append(f"[{name} / {rnd['label']}]\n{snippet}")

    for resp in session.get("sec_responses", []):
        ag = get_agent_by_id(resp["agent_id"]) or {}
        name = ag.get("name", f"Agent{resp['agent_id']}")
        parts.append(f"[간사 {name}]\n{resp['text'][:800]}")

    full_text = "\n\n---\n\n".join(parts)
    if len(full_text) > char_budget:
        full_text = full_text[:char_budget] + "\n\n[... 길이 제한으로 이후 내용 생략]"

    mode_hint = MODE_SUMMARY_HINTS.get(debate_mode, "")
    prompt = (
        f"토론 주제: {topic}\n"
        + (f"토론 방식: {debate_mode.upper()}\n{mode_hint}\n\n" if mode_hint else "\n")
        + f"전체 토론 내용:\n\n{full_text}"
    )

    loop = asyncio.get_event_loop()

    def _call():
        resp = client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=1500,
            system=SUMMARY_SYSTEM,
            messages=[{"role": "user", "content": prompt}],
        )
        return resp.content[0].text if resp.content else "{}"

    raw = await loop.run_in_executor(None, _call)

    try:
        clean = raw.strip().replace("```json", "").replace("```", "").strip()
        data = json.loads(clean)
    except Exception:
        data = {
            "one_liner": "요약 생성 실패",
            "consensus": [], "open_issues": [],
            "best_arguments": [], "suggested_next": [],
            "overall_verdict": raw[:500],
        }

    result = {
        "session_id": session_id,
        "one_liner": data.get("one_liner", ""),
        "consensus_json": json.dumps(data.get("consensus", []), ensure_ascii=False),
        "open_issues_json": json.dumps(data.get("open_issues", []), ensure_ascii=False),
        "best_arguments_json": json.dumps(data.get("best_arguments", []), ensure_ascii=False),
        "suggested_next_json": json.dumps(data.get("suggested_next", []), ensure_ascii=False),
        "overall_verdict": data.get("overall_verdict", ""),
        "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }

    database.save_summary(result)
    return _deserialize(result)


def load_summary(session_id: str) -> dict | None:
    raw = database.load_summary(session_id)
    if not raw:
        return None
    return _deserialize(dict(raw))


def _deserialize(d: dict) -> dict:
    for field in ("consensus_json", "open_issues_json", "best_arguments_json", "suggested_next_json"):
        key = field.replace("_json", "")
        try:
            d[key] = json.loads(d.pop(field, "[]"))
        except Exception:
            d[key] = []
    return d
