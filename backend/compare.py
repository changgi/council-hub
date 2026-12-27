"""
compare.py — 세션 비교 분석

■ 비교 관점
─────────────────────────────────────────────────────────────────
1. 참여 비용 비교 (어느 세션이 비쌌나)
2. 발언 길이 / 토큰 분포 비교
3. 채점 결과 비교 (같은 에이전트가 두 세션에서 점수가 달랐나)
4. 입장 변화 비교 (같은 에이전트가 두 주제에서 다른 방향으로 움직였나)
5. 키워드 겹침 (두 세션이 얼마나 비슷한 논의를 했나)
─────────────────────────────────────────────────────────────────
"""

import math
from collections import defaultdict
import db as database
from keywords import _tokenize


def compare_sessions(session_ids: list[str]) -> dict:
    """
    2~5개 세션 비교.
    session_ids 순서대로 비교 결과 반환.
    """
    if len(session_ids) < 2:
        return {"error": "비교는 최소 2개 세션 필요"}
    if len(session_ids) > 5:
        session_ids = session_ids[:5]

    sessions = []
    for sid in session_ids:
        s = database.load_session(sid)
        if s:
            sessions.append(s)

    if len(sessions) < 2:
        return {"error": "유효한 세션이 2개 미만"}

    # ── 기본 정보 ──────────────────────────────────────────────────────────────
    session_info = []
    for s in sessions:
        exchanges = []
        for rnd in s.get("rounds", []):
            exchanges.extend(rnd.get("exchanges", []))

        token_rows = database.get_token_stats_for_session(s["id"])
        total_cost = sum(r.get("cost_usd", 0) for r in token_rows)
        total_tokens = sum(r.get("input_tokens", 0) + r.get("output_tokens", 0) for r in token_rows)
        avg_len = sum(len(ex.get("text", "")) for ex in exchanges) / max(len(exchanges), 1)

        score_rows = database.load_scores(s["id"])
        avg_score = sum(r.get("total", 0) for r in score_rows) / max(len(score_rows), 1) if score_rows else None

        all_text = " ".join(ex.get("text", "") for ex in exchanges)
        keywords = _tokenize(all_text)
        from collections import Counter
        top_kw = [w for w, _ in Counter(keywords).most_common(10)]

        session_info.append({
            "session_id": s["id"],
            "topic": s.get("topic", ""),
            "created_at": s.get("created_at", ""),
            "exchange_count": len(exchanges),
            "total_cost_usd": round(total_cost, 5),
            "total_tokens": total_tokens,
            "avg_exchange_length": round(avg_len, 0),
            "avg_score": round(avg_score, 2) if avg_score else None,
            "top_keywords": top_kw,
            "council_ids": [a["agent_id"] for a in token_rows if True],  # 단순화
        })

    # ── 에이전트별 성과 비교 ────────────────────────────────────────────────────
    # 두 세션 모두 참여한 에이전트의 채점 비교
    agent_comparison = []
    score_by_session: dict[str, dict[int, float]] = {}
    for s in sessions:
        sid = s["id"]
        score_by_session[sid] = {}  # nextsast:ignore KR-GOV-KISA-3-02-WEAK-SESSION — 세션별 채점 집계용 사전(세션 ID 를 발급·관리하는 코드 아님)
        for row in database.load_scores(sid):
            aid = row["agent_id"]
            score_by_session[sid][aid] = row.get("total", 0)  # nextsast:ignore KR-GOV-KISA-3-02-WEAK-SESSION — 세션별 에이전트 점수 집계(세션 ID 발급 아님)

    # 모든 에이전트 ID 수집
    all_agent_ids: set[int] = set()
    for d in score_by_session.values():
        all_agent_ids.update(d.keys())

    from agents import get_agent_by_id
    for aid in all_agent_ids:
        ag = get_agent_by_id(aid) or {}
        entry = {
            "agent_id": aid,
            "agent_name": ag.get("name", f"Agent{aid}"),
            "emoji": ag.get("emoji", "🤖"),
            "scores": {},
        }
        appeared_in = 0
        for sid, scores in score_by_session.items():
            if aid in scores:
                entry["scores"][sid] = scores[aid]
                appeared_in += 1
        if appeared_in >= 2:  # 두 세션 이상 참여한 에이전트만
            vals = list(entry["scores"].values())
            entry["score_delta"] = round(max(vals) - min(vals), 2)
            entry["best_session"] = max(entry["scores"], key=lambda x: entry["scores"][x])
            agent_comparison.append(entry)

    agent_comparison.sort(key=lambda x: -x.get("score_delta", 0))

    # ── 키워드 유사도 (Jaccard) ─────────────────────────────────────────────────
    kw_sets = [set(s["top_keywords"]) for s in session_info]
    jaccard_matrix = []
    for i in range(len(kw_sets)):
        row = []
        for j in range(len(kw_sets)):
            if i == j:
                row.append(1.0)
            else:
                inter = len(kw_sets[i] & kw_sets[j])
                union = len(kw_sets[i] | kw_sets[j])
                row.append(round(inter / union, 3) if union > 0 else 0.0)
        jaccard_matrix.append(row)

    common_keywords = list(kw_sets[0].intersection(*kw_sets[1:]))[:10]

    # ── 비용 / 성과 효율 ────────────────────────────────────────────────────────
    efficiency = []
    for s in session_info:
        cost = s["total_cost_usd"]
        exchanges = s["exchange_count"]
        score = s["avg_score"] or 0
        efficiency.append({
            "session_id": s["session_id"],
            "topic": s["topic"][:30],
            "cost_per_exchange": round(cost / max(exchanges, 1), 5),
            "score_per_dollar": round(score / max(cost, 0.0001), 1),
        })

    efficiency.sort(key=lambda x: -x["score_per_dollar"])

    return {
        "session_count": len(sessions),
        "sessions": session_info,
        "agent_comparison": agent_comparison,
        "keyword_similarity": {
            "jaccard_matrix": jaccard_matrix,
            "session_ids": [s["session_id"] for s in session_info],
            "common_keywords": common_keywords,
        },
        "efficiency_ranking": efficiency,
        "note": (
            "채점 데이터 없는 세션은 agent_comparison에서 제외됨. "
            "키워드 유사도는 Jaccard 계수 (0=완전 다름, 1=완전 같음)."
        ),
    }
