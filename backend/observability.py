"""
observability.py — Data Flow Tracing for Council Hub

■ 왜 Observability가 필요한가 (포스트의 핵심 주장 적용)
─────────────────────────────────────────────────────────────────
"AI가 왜 잘못된 답을 했는지 Data 흐름(Trace)을 추적하고 개선"

이 모듈이 답하는 질문들:
  Q1. 에이전트가 환각한 이유가 RAG 검색 실패 때문인가?
      → retrieved_chunks 가 비어 있으면 YES
  Q2. 특정 에이전트가 유독 비용이 높은 이유는?
      → token_trace의 injected_tokens 항목 확인
  Q3. 검색된 청크가 실제로 답변에 기여했는가?
      → context_used = True 이고 답변에 출처 파일명 언급되면 기여
  Q4. 어느 문서가 가장 많이 참조되었는가?
      → doc_citation_count 집계

TRADEOFF: Trace 저장 비용
  토론 1회(에이전트 19명) → 최대 19개 trace row
  세션 100회 → 1,900 rows
  → 30일 TTL 자동 정리로 관리 (db.purge_old_traces)
─────────────────────────────────────────────────────────────────
"""

import json
import time
from typing import Any
import db as database


# ─── Trace 기록 ───────────────────────────────────────────────────────────────

def record_trace(
    *,
    session_id: str,
    agent_id: int,
    agent_name: str,
    round_num: int,
    query_text: str,
    retrieved_chunks: list[dict],
    injected_chars: int,
    injected_tokens_est: int,
    retrieval_ms: int,
    generation_ms: int,
    input_tokens: int,
    output_tokens: int,
    cost_usd: float,
    rag_warning: str = "",
    rag_enabled: bool = True,
) -> int:
    """
    에이전트 1회 발언의 전체 데이터 흐름을 기록.
    반환: trace_id
    """
    # 각 청크에서 파일명과 스코어만 추출 (텍스트 전체 저장은 중복 낭비)
    chunk_summary = [
        {
            "chunk_id": c.get("chunk_id"),
            "filename": c.get("filename"),
            "bm25_score": c.get("bm25_score"),
            "chars": len(c.get("text", "")),
        }
        for c in retrieved_chunks
    ]

    # 환각 위험도 추정 (단순 휴리스틱)
    hallucination_risk = _estimate_hallucination_risk(
        rag_enabled=rag_enabled,
        retrieved_count=len(retrieved_chunks),
        retrieval_warning=rag_warning,
        injected_chars=injected_chars,
    )

    trace = {
        "session_id": session_id,
        "agent_id": agent_id,
        "agent_name": agent_name,
        "round_num": round_num,
        "query_text": query_text[:300],
        "rag_enabled": int(rag_enabled),
        "retrieved_count": len(retrieved_chunks),
        "chunk_summary_json": json.dumps(chunk_summary, ensure_ascii=False),
        "injected_chars": injected_chars,
        "injected_tokens_est": injected_tokens_est,
        "retrieval_ms": retrieval_ms,
        "generation_ms": generation_ms,
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "cost_usd": cost_usd,
        "rag_warning": rag_warning[:500] if rag_warning else "",
        "hallucination_risk": hallucination_risk,
        "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    return database.save_trace(trace)


def _estimate_hallucination_risk(
    rag_enabled: bool,
    retrieved_count: int,
    retrieval_warning: str,
    injected_chars: int,
) -> str:
    """
    환각 위험도 추정 (낮음/보통/높음).

    한계: 실제 출력 텍스트를 분석하지 않는 단순 휴리스틱.
    정확한 팩트체킹은 별도 Verification Agent 필요.
    """
    if not rag_enabled:
        return "보통"  # RAG 없이 학습 지식만 사용
    if retrieved_count == 0:
        return "높음"  # 관련 문서 없어서 학습 지식에만 의존
    if retrieval_warning and "잘림" in retrieval_warning:
        return "보통"  # 컨텍스트 일부 누락
    if retrieved_count >= 2 and injected_chars >= 500:
        return "낮음"  # 충분한 참조 문서 제공
    return "보통"


# ─── Trace 조회 ───────────────────────────────────────────────────────────────

def get_session_traces(session_id: str) -> list[dict]:
    """세션의 전체 trace 반환 (에이전트별 데이터 흐름)."""
    rows = database.load_traces(session_id)
    result = []
    for r in rows:
        d = dict(r)
        try:
            d["chunk_summary"] = json.loads(d.pop("chunk_summary_json", "[]"))
        except Exception:
            d["chunk_summary"] = []
        result.append(d)
    return result


def get_session_observability_summary(session_id: str) -> dict:
    """
    세션 전체 Observability 요약.

    포함 정보:
    - 총 토큰 / 비용
    - RAG 기여율 (retrieved > 0 인 발언 비율)
    - 환각 위험 분포
    - 가장 많이 참조된 문서
    - 평균 검색 지연 / 생성 지연
    """
    traces = get_session_traces(session_id)
    if not traces:
        return {"session_id": session_id, "trace_count": 0, "summary": "데이터 없음"}

    total_input = sum(t["input_tokens"] for t in traces)
    total_output = sum(t["output_tokens"] for t in traces)
    total_cost = sum(t["cost_usd"] for t in traces)

    rag_assisted = sum(1 for t in traces if t["retrieved_count"] > 0)
    avg_retrieval_ms = sum(t["retrieval_ms"] for t in traces) / len(traces)
    avg_generation_ms = sum(t["generation_ms"] for t in traces) / len(traces)

    # 환각 위험 분포
    risk_dist: dict[str, int] = {"낮음": 0, "보통": 0, "높음": 0}
    for t in traces:
        risk = t.get("hallucination_risk", "보통")
        risk_dist[risk] = risk_dist.get(risk, 0) + 1

    # 문서별 참조 횟수
    doc_citations: dict[str, int] = {}
    for t in traces:
        for c in t.get("chunk_summary", []):
            fn = c.get("filename", "unknown")
            doc_citations[fn] = doc_citations.get(fn, 0) + 1

    top_docs = sorted(doc_citations.items(), key=lambda x: -x[1])[:5]

    # 비용 절감 시뮬레이션: RAG 없었다면 토큰이 얼마나 줄었을까?
    injected_token_total = sum(t.get("injected_tokens_est", 0) for t in traces)

    return {
        "session_id": session_id,
        "trace_count": len(traces),
        "total_input_tokens": total_input,
        "total_output_tokens": total_output,
        "total_cost_usd": round(total_cost, 5),
        "rag_assisted_exchanges": rag_assisted,
        "rag_assist_rate_pct": round(rag_assisted / len(traces) * 100, 1),
        "hallucination_risk_distribution": risk_dist,
        "top_cited_documents": [{"filename": fn, "citations": cnt} for fn, cnt in top_docs],
        "avg_retrieval_ms": round(avg_retrieval_ms, 1),
        "avg_generation_ms": round(avg_generation_ms, 1),
        "total_injected_tokens_est": injected_token_total,
        "rag_cost_overhead_usd": round(injected_token_total * 3 / 1_000_000, 5),
        "tradeoff_note": (
            "RAG 비용 오버헤드는 검색 토큰(입력)에만 반영됨. "
            "출력 품질 향상으로 재질의 감소 효과는 미측정."
        ),
        "agents": _per_agent_summary(traces),
    }


def _per_agent_summary(traces: list[dict]) -> list[dict]:
    from agents import get_agent_by_id
    agents: dict[int, dict] = {}
    for t in traces:
        aid = t["agent_id"]
        if aid not in agents:
            a = get_agent_by_id(aid) or {}
            agents[aid] = {
                "agent_id": aid,
                "agent_name": t["agent_name"],
                "emoji": a.get("emoji", "🤖"),
                "color": a.get("color", "#7d8590"),
                "trace_count": 0,
                "total_tokens": 0,
                "total_cost_usd": 0.0,
                "rag_hits": 0,
                "high_risk_count": 0,
                "avg_retrieval_ms": 0.0,
            }
        agents[aid]["trace_count"] += 1
        agents[aid]["total_tokens"] += t["input_tokens"] + t["output_tokens"]
        agents[aid]["total_cost_usd"] += t["cost_usd"]
        if t["retrieved_count"] > 0:
            agents[aid]["rag_hits"] += 1
        if t.get("hallucination_risk") == "높음":
            agents[aid]["high_risk_count"] += 1
        agents[aid]["avg_retrieval_ms"] += t["retrieval_ms"]

    result = []
    for a in agents.values():
        if a["trace_count"] > 0:
            a["avg_retrieval_ms"] = round(a["avg_retrieval_ms"] / a["trace_count"], 1)
            a["total_cost_usd"] = round(a["total_cost_usd"], 5)
        result.append(a)

    return sorted(result, key=lambda x: -x["total_tokens"])
