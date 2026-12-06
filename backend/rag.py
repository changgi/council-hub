"""
rag.py — Retrieval-Augmented Generation for Council Hub

■ 핵심 트레이드오프 (솔직하게)
─────────────────────────────────────────────────────────────────
TRADEOFF 1: BM25(FTS5) vs Semantic Vector Search
  BM25  → 의존성 없음, 빠름, 키워드 매칭, 한국어 OK
           "민주주의" → "민주주의" 검색됨
           "민주주의" → "democracy"  검색 안 됨  ← 이 한계 존재
  Vector → 의미 유사도, chromadb+sentence-transformers 필요
           설치 비용, 임베딩 계산 지연

TRADEOFF 2: 검색 → 주입 시 토큰 비용
  청크 3개(각 500자) ≈ 추가 300~500 토큰/에이전트
  에이전트 10명 × 500토큰 = +5,000 토큰/라운드 ≈ +$0.075
  관련 데이터가 없을 때도 무조건 주입하면 낭비
  → 최소 스코어 임계값(MIN_SCORE)으로 품질 게이팅

TRADEOFF 3: TOP_K 개수
  많이 → 더 많은 컨텍스트, 토큰 비용 ↑, 모델 주의력 분산
  적게 → 핵심만, 관련 정보 누락 가능
  → 기본 TOP_K=3. 주제 복잡도에 따라 조정 가능

TRADEOFF 4: RAG가 해결 못하는 것
  - 수치/사실 환각: 검색된 문서 내 오류는 그대로 전달
  - 최신성: 인덱스 시점 이후 변경사항 미반영
  - 언어 간 검색: 한국어 문서 + 영어 질의 시 누락
─────────────────────────────────────────────────────────────────
"""

import time
import db as database

TOP_K = 3           # 기본 검색 결과 수
MIN_SCORE = 0.5     # 이 점수 미만 청크는 주입 제외 (노이즈 방어)
MAX_INJECT_CHARS = 1800  # 에이전트에게 주입할 최대 문자수 (토큰 비용 방어)


# ─── 쿼리 전처리 (한국어 + 영어) ─────────────────────────────────────────────

def _build_fts_query(raw: str) -> str:
    """
    FTS5 쿼리 문자열 생성.
    TRADEOFF: 단순 OR 조합 — 복잡한 의미 파싱 없음
    "AI 데이터 파이프라인" → "AI" OR "데이터" OR "파이프라인"
    """
    import re
    # 특수문자 제거
    clean = re.sub(r'[^\w\s가-힣]', ' ', raw)
    tokens = [t.strip() for t in clean.split() if len(t.strip()) >= 2]
    if not tokens:
        return f'"{raw[:50]}"'
    # 각 토큰을 FTS5 prefix search로
    return " OR ".join(f'"{t}"' for t in tokens[:8])


def retrieve(query: str, top_k: int = TOP_K, min_score: float = MIN_SCORE) -> list[dict]:
    """
    BM25(FTS5)로 관련 청크 검색.

    반환: [
        {
          "chunk_id": int,
          "doc_id": str,
          "filename": str,
          "text": str,
          "chunk_type": str,
          "bm25_score": float,
          "rank": int,
        },
        ...
    ]

    주의: bm25_score는 FTS5 rank (음수, 절댓값이 클수록 관련도 높음)
    정규화하여 양수 0~1로 변환해서 반환.
    """
    if not query.strip():
        return []

    fts_q = _build_fts_query(query)
    raw = database.search_chunks_fts(fts_q, limit=top_k * 3)  # 여유분 검색 후 필터링

    if not raw:
        return []

    # FTS5 rank는 음수 → 양수 정규화
    scores = [abs(r["rank"]) for r in raw if r.get("rank") is not None]
    max_s = max(scores) if scores else 1.0
    min_s = min(scores) if scores else 0.0
    range_s = max_s - min_s if max_s != min_s else 1.0

    results = []
    for i, r in enumerate(raw):
        raw_rank = abs(r.get("rank", 0))
        normalized = (raw_rank - min_s) / range_s  # 0~1
        if normalized < min_score:
            continue
        results.append({
            "chunk_id": r["id"],
            "doc_id": r["doc_id"],
            "filename": r["filename"],
            "text": r["text"],
            "chunk_type": r["chunk_type"],
            "bm25_score": round(normalized, 3),
            "rank": i + 1,
        })
        if len(results) >= top_k:
            break

    return results


def build_rag_context(query: str, top_k: int = TOP_K) -> dict:
    """
    에이전트 프롬프트에 삽입할 RAG 컨텍스트 블록 생성.

    반환:
        {
          "context_block": str,       # 프롬프트에 삽입할 텍스트
          "chunks_used": list[dict],  # 사용된 청크 목록
          "injected_chars": int,
          "warning": str,             # 트레이드오프 경고
          "retrieval_ms": int,
        }
    """
    t0 = time.time()
    chunks = retrieve(query, top_k=top_k)
    retrieval_ms = int((time.time() - t0) * 1000)

    if not chunks:
        return {
            "context_block": "",
            "chunks_used": [],
            "injected_chars": 0,
            "warning": "검색 결과 없음 — RAG 컨텍스트 미주입",
            "retrieval_ms": retrieval_ms,
        }

    # 컨텍스트 블록 조립
    parts: list[str] = []
    total_chars = 0
    used_chunks: list[dict] = []
    warning = ""

    for chunk in chunks:
        snippet = chunk["text"]
        # 문자수 한도 초과 방어
        if total_chars + len(snippet) > MAX_INJECT_CHARS:
            remaining = MAX_INJECT_CHARS - total_chars
            if remaining > 100:
                snippet = snippet[:remaining] + "... [길이 제한으로 잘림]"
                warning = (
                    f"RAG 컨텍스트 길이 한도({MAX_INJECT_CHARS}자) 초과 — "
                    "일부 청크 내용이 잘렸습니다. "
                    "TOP_K를 줄이거나 MAX_INJECT_CHARS를 늘리세요."
                )
            else:
                break
        src = chunk["filename"]
        score_pct = int(chunk["bm25_score"] * 100)
        parts.append(
            f"[📄 출처: {src} | BM25 관련도: {score_pct}%]\n{snippet}"
        )
        total_chars += len(snippet)
        used_chunks.append(chunk)

    context_block = (
        "\n\n═══ RAG 참고 문서 (BM25 키워드 검색 결과) ═══\n"
        "⚠ 주의: 키워드 기반 검색으로 의미적 유사도는 보장 못함.\n"
        "아래 내용이 질문과 관련 없으면 무시하고 기존 지식으로 답하세요.\n\n"
        + "\n\n---\n".join(parts)
        + "\n═══════════════════════════════════════════\n\n"
    )

    return {
        "context_block": context_block,
        "chunks_used": used_chunks,
        "injected_chars": total_chars,
        "warning": warning,
        "retrieval_ms": retrieval_ms,
    }


def rag_query(text: str) -> list[dict]:
    """단순 검색 API용 (엔드포인트 전용)."""
    return retrieve(text, top_k=10, min_score=0.0)
