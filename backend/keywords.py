"""
keywords.py — 발언 키워드 추출 (TF-IDF, 의존성 없음)

■ 구현 방식
─────────────────────────────────────────────────────────────────
TF-IDF (Term Frequency × Inverse Document Frequency):
  TF  = 단어가 이 발언에 나타난 횟수 / 발언 총 단어 수
  IDF = log(전체 발언 수 / 해당 단어가 나타난 발언 수)
  → 흔한 단어는 낮은 점수, 이 발언만의 특징적 단어는 높은 점수

■ 트레이드오프
─────────────────────────────────────────────────────────────────
- 형태소 분석기(Mecab, Konlpy) 없이 단순 공백 분리
  → "민주주의"는 OK, "민주주의적"은 별도 단어로 처리 (어간 미추출)
  → 영한 혼용 텍스트에서 정밀도 저하 가능
- 단어 2자 이상 + 불용어 제거로 최소한의 필터링
- 단점: "기후 변화"(복합어)는 "기후"+"변화"로 분리됨
─────────────────────────────────────────────────────────────────
"""

import re
import math
from collections import Counter, defaultdict
import db as database


STOPWORDS_KO = {
    "에", "의", "이", "가", "을", "를", "은", "는", "에서", "으로", "로",
    "하는", "하다", "한", "것", "수", "그", "이", "저", "우리", "더", "또",
    "대한", "위한", "통해", "대해", "있다", "없다", "된다", "한다", "합니다",
    "하지", "않는", "있는", "없는", "되는", "이런", "저런", "그런", "어떤",
    "때문", "경우", "부분", "측면", "방면", "입장", "관점", "생각", "주장",
    "따라", "따른", "통한", "위해", "같은", "다른", "여러", "많은", "적인",
    "또한", "하지만", "그러나", "따라서", "결국", "실제", "사실", "만약",
    "아니라", "뿐만", "뿐", "아니다", "있습니다", "없습니다",
}
STOPWORDS_EN = {
    "the", "a", "an", "is", "are", "was", "were", "be", "been", "being",
    "in", "of", "to", "and", "or", "but", "for", "not", "on", "at", "by",
    "this", "that", "it", "we", "they", "our", "their", "its",
    "have", "has", "had", "do", "does", "did", "will", "would", "can", "could",
    "with", "from", "also", "as", "so", "if", "more", "very",
}
STOPWORDS = STOPWORDS_KO | STOPWORDS_EN


def _tokenize(text: str) -> list[str]:
    """최소한의 토크나이저 (형태소 분석기 없음)."""
    # 한국어는 2자 이상, 영어는 3자 이상
    tokens = re.findall(r'[가-힣]{2,}|[a-zA-Z]{3,}', text)
    return [t.lower() for t in tokens if t.lower() not in STOPWORDS]


def extract_keywords_tfidf(
    documents: list[str],
    top_k: int = 15,
) -> list[dict]:
    """
    여러 문서(발언)에서 TF-IDF 기반 키워드 추출.
    반환: [{"keyword": str, "tfidf": float, "tf": float, "idf": float, "doc_freq": int}, ...]
    """
    if not documents:
        return []

    N = len(documents)
    tokenized = [_tokenize(doc) for doc in documents]

    # DF: 몇 개의 문서에 등장하는가
    df: dict[str, int] = defaultdict(int)
    for tokens in tokenized:
        for word in set(tokens):
            df[word] += 1

    # 전체 TF-IDF 합산 (문서 집합 전체 관점)
    tfidf_sum: dict[str, float] = defaultdict(float)
    tf_sum: dict[str, float] = defaultdict(float)

    for tokens in tokenized:
        if not tokens:
            continue
        token_count = Counter(tokens)
        total = len(tokens)
        for word, cnt in token_count.items():
            tf = cnt / total
            idf = math.log((N + 1) / (df[word] + 1)) + 1  # smoothed IDF
            tfidf_sum[word] += tf * idf
            tf_sum[word] += tf

    results = [
        {
            "keyword": word,
            "tfidf": round(score / N, 4),
            "tf": round(tf_sum[word] / N, 4),
            "idf": round(math.log((N + 1) / (df[word] + 1)) + 1, 4),
            "doc_freq": df[word],
            "doc_freq_pct": round(df[word] / N * 100, 1),
        }
        for word, score in tfidf_sum.items()
        if df[word] >= 1  # 최소 1개 문서 이상
    ]

    return sorted(results, key=lambda x: -x["tfidf"])[:top_k]


def get_session_keywords(session_id: str, top_k: int = 20) -> dict:
    """
    세션의 모든 발언에서 키워드 추출.
    에이전트별 특징 키워드도 포함.
    """
    exchanges = database.load_exchanges_for_session(session_id)
    if not exchanges:
        return {"session_id": session_id, "keywords": [], "by_agent": {}}

    # 전체 키워드
    all_texts = [ex["text"] for ex in exchanges]
    keywords = extract_keywords_tfidf(all_texts, top_k=top_k)

    # 에이전트별 특징 키워드 (에이전트 고유 발언 vs 전체)
    from agents import get_agent_by_id
    by_agent: dict[str, list] = {}

    agent_texts: dict[int, list[str]] = defaultdict(list)
    for ex in exchanges:
        agent_texts[ex["agent_id"]].append(ex["text"])

    for aid, texts in agent_texts.items():
        ag = get_agent_by_id(aid) or {}
        # 이 에이전트의 문서 vs 전체 문서로 TF-IDF
        agent_docs = texts
        kws = extract_keywords_tfidf(agent_docs, top_k=8)
        by_agent[f"{ag.get('emoji','🤖')} {ag.get('name', f'Agent{aid}')}"] = kws

    # 공동 출현 분석 (같은 발언에 함께 등장하는 단어 쌍)
    top_words = {k["keyword"] for k in keywords[:10]}
    cooccur: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for text in all_texts:
        tokens = set(_tokenize(text)) & top_words
        words = list(tokens)
        for i in range(len(words)):
            for j in range(i + 1, len(words)):
                w1, w2 = sorted([words[i], words[j]])
                cooccur[w1][w2] += 1

    cooccur_list = []
    for w1, partners in cooccur.items():
        for w2, cnt in partners.items():
            if cnt >= 2:
                cooccur_list.append({"word1": w1, "word2": w2, "count": cnt})
    cooccur_list.sort(key=lambda x: -x["count"])

    return {
        "session_id": session_id,
        "exchange_count": len(exchanges),
        "keywords": keywords,
        "by_agent": by_agent,
        "cooccurrence": cooccur_list[:15],
        "method": "TF-IDF (공백 기반 토크나이저, 형태소 분석 없음)",
        "limitation": "복합어 미지원 — '기후 변화'는 '기후'+'변화'로 분리됨",
    }


def get_mention_network(session_id: str) -> dict:
    """
    에이전트간 멘션 네트워크 추출.
    발언 텍스트에서 다른 에이전트 이름을 언급하는지 감지.
    반환: {"nodes": [...], "edges": [...]}
    """
    from agents import ALL_AGENTS
    exchanges = database.load_exchanges_for_session(session_id)
    if not exchanges:
        return {"session_id": session_id, "nodes": [], "edges": []}

    # 참여 에이전트 파악
    participating_ids = {ex["agent_id"] for ex in exchanges}
    participating = [a for a in ALL_AGENTS if a["id"] in participating_ids]
    agent_map = {a["id"]: a for a in participating}

    # 노드
    nodes = [
        {
            "id": a["id"], "name": a["name"], "emoji": a["emoji"],
            "color": a["color"], "group": a["group"],
        }
        for a in participating
    ]

    # 엣지: speaker → mentioned 횟수
    edge_counts: dict[tuple, int] = defaultdict(int)

    for ex in exchanges:
        speaker_id = ex["agent_id"]
        text = ex["text"].lower()
        for ag in participating:
            if ag["id"] == speaker_id:
                continue
            # 이름, 역할, handle로 멘션 감지
            search_terms = [ag["name"].lower()]
            if ag.get("role"):
                search_terms.append(ag["role"].lower()[:4])
            for term in search_terms:
                if term in text:
                    edge_counts[(speaker_id, ag["id"])] += 1
                    break

    edges = [
        {"from": src, "to": tgt, "weight": cnt}
        for (src, tgt), cnt in edge_counts.items()
    ]
    edges.sort(key=lambda x: -x["weight"])

    return {
        "session_id": session_id,
        "nodes": nodes,
        "edges": edges,
        "total_mentions": sum(e["weight"] for e in edges),
    }
