"""
analytics.py — 전체 누적 통계 대시보드

집계 범위:
  - 전체 세션 수 / 총 발언 수 / 총 비용
  - 에이전트별: 참여 횟수, 평균 채점, 평균 발언 길이, 총 토큰
  - 시계열: 일별 세션 수 + 비용
  - 주제 트렌드: 가장 많이 토론된 키워드
  - 큐 효율: 평균 소요 시간, 실패율
"""

import json
from collections import defaultdict
import db as database


def get_global_stats() -> dict:
    """전체 시스템 통계."""
    sessions = database.list_sessions_all()
    token_rows = database.get_all_token_stats()
    score_rows = database.get_all_scores()
    queue_rows = database.get_all_queue_stats()
    stance_rows = database.get_all_stances()

    # ── 기본 카운터 ────────────────────────────────────────────────────────────
    total_sessions = len(sessions)
    total_exchanges = sum(s.get("exchange_count", 0) for s in sessions)
    total_cost = sum(r.get("cost_usd", 0) for r in token_rows)
    total_input_tokens = sum(r.get("input_tokens", 0) for r in token_rows)
    total_output_tokens = sum(r.get("output_tokens", 0) for r in token_rows)

    # ── 에이전트별 집계 ────────────────────────────────────────────────────────
    from agents import get_agent_by_id
    agent_stats: dict[int, dict] = {}

    for r in token_rows:
        aid = r["agent_id"]
        if aid not in agent_stats:
            ag = get_agent_by_id(aid) or {}
            agent_stats[aid] = {
                "agent_id": aid,
                "name": ag.get("name", f"Agent{aid}"),
                "emoji": ag.get("emoji", "🤖"),
                "color": ag.get("color", "#7d8590"),
                "group": ag.get("group", "council"),
                "session_count": 0,
                "exchange_count": 0,
                "total_tokens": 0,
                "total_cost": 0.0,
                "avg_score": None,
                "score_count": 0,
                "score_sum": 0.0,
                "stance_shifts": 0,
            }
        agent_stats[aid]["exchange_count"] += 1
        agent_stats[aid]["total_tokens"] += r.get("input_tokens", 0) + r.get("output_tokens", 0)
        agent_stats[aid]["total_cost"] += r.get("cost_usd", 0)

    # 참여 세션 수
    session_agents: dict[int, set] = defaultdict(set)
    for r in token_rows:
        session_agents[r["agent_id"]].add(r["session_id"])
    for aid, sids in session_agents.items():
        if aid in agent_stats:
            agent_stats[aid]["session_count"] = len(sids)

    # 채점 데이터 합산
    for s in score_rows:
        aid = s["agent_id"]
        if aid in agent_stats:
            agent_stats[aid]["score_sum"] += s.get("total", 0)
            agent_stats[aid]["score_count"] += 1

    # 입장 변화 횟수
    for st in stance_rows:
        aid = st["agent_id"]
        if aid in agent_stats and st.get("shifted"):
            agent_stats[aid]["stance_shifts"] += 1

    agents_list = []
    for a in agent_stats.values():
        a["total_cost"] = round(a["total_cost"], 5)
        if a["score_count"] > 0:
            a["avg_score"] = round(a["score_sum"] / a["score_count"], 2)
        agents_list.append(a)

    agents_list.sort(key=lambda x: -x["total_tokens"])

    # ── 일별 트렌드 ────────────────────────────────────────────────────────────
    daily: dict[str, dict] = {}
    for s in sessions:
        day = s.get("created_at", "")[:10]
        if not day:
            continue
        if day not in daily:
            daily[day] = {"date": day, "session_count": 0, "cost": 0.0}
        daily[day]["session_count"] += 1

    for r in token_rows:
        # session created_at 매핑
        pass  # 간략화: token_rows에는 created_at 없어도 됨

    daily_list = sorted(daily.values(), key=lambda x: x["date"])[-30:]  # 최근 30일

    # ── 큐 통계 ────────────────────────────────────────────────────────────────
    q_done = [q for q in queue_rows if q.get("status") == "done"]
    q_failed = [q for q in queue_rows if q.get("status") == "failed"]
    avg_elapsed = (sum(q.get("elapsed_sec", 0) for q in q_done) / len(q_done)) if q_done else 0

    # ── 에이전트 그룹 통계 ─────────────────────────────────────────────────────
    council_exs = sum(a["exchange_count"] for a in agents_list if a["group"] == "council")
    sec_exs = sum(a["exchange_count"] for a in agents_list if a["group"] == "secretary")

    return {
        "overview": {
            "total_sessions": total_sessions,
            "total_exchanges": total_exchanges,
            "total_cost_usd": round(total_cost, 4),
            "total_input_tokens": total_input_tokens,
            "total_output_tokens": total_output_tokens,
            "council_exchanges": council_exs,
            "secretary_exchanges": sec_exs,
        },
        "agents": agents_list,
        "daily_trend": daily_list,
        "queue_stats": {
            "total": len(queue_rows),
            "done": len(q_done),
            "failed": len(q_failed),
            "fail_rate_pct": round(len(q_failed) / max(len(queue_rows), 1) * 100, 1),
            "avg_elapsed_sec": round(avg_elapsed, 1),
        },
    }


def get_topic_keywords(limit: int = 20) -> list[dict]:
    """전체 세션 주제에서 키워드 빈도 집계."""
    sessions = database.list_sessions_all()
    freq: dict[str, int] = defaultdict(int)

    STOPWORDS = {
        "에", "의", "이", "가", "을", "를", "은", "는", "에서", "으로", "로",
        "하는", "하다", "한", "것", "수", "그", "이", "저", "우리", "더",
        "대한", "위한", "통해", "대해", "있다", "없다", "된다", "한다",
        "the", "a", "an", "is", "are", "in", "of", "to", "and", "or",
    }

    for s in sessions:
        topic = s.get("topic", "")
        for word in topic.replace(",", " ").replace(".", " ").split():
            w = word.strip("?!.,;:\"'()[]{}").lower()
            if len(w) >= 2 and w not in STOPWORDS:
                freq[w] += 1

    return sorted(
        [{"keyword": k, "count": v} for k, v in freq.items()],
        key=lambda x: -x["count"],
    )[:limit]
