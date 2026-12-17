"""
pipeline.py — Document ingestion & chunking for Council Hub RAG

■ 설계 철학: 트레이드오프를 코드에 명시한다
─────────────────────────────────────────────────────────────────
TRADEOFF 1: 청크 크기 (Chunk Size)
  작게(~300자) → 검색 정밀도 ↑, 문맥 손실 ↑
  크게(~1200자) → 문맥 보존 ↑, 노이즈 ↑, 토큰 비용 ↑
  → 본 구현: 500자 기본, 100자 오버랩. 변경 가능.

TRADEOFF 2: 코드 vs 자연어 청킹
  자연어: 문단/문장 기준 분리 → 의미 단위 보존
  코드: 함수/클래스 기준 분리 → 논리 단위 보존
  → 본 구현: 확장자 감지 후 전략 분기

TRADEOFF 3: PDF 처리
  pdfplumber 설치 시 → 정확한 텍스트 추출
  미설치 시 → 바이너리 스킵, 텍스트 파일만 처리
  → 솔직하게 이 한계를 사용자에게 노출한다

TRADEOFF 4: FTS5(BM25) vs Vector DB
  BM25: 키워드 매칭, 영어/한국어 모두 즉시 동작, 의존성 제로
  Vector: 의미적 유사도, chromadb/sentence-transformers 필요
  → 본 구현은 FTS5. "자동차"로 검색하면 "car"는 안 잡힌다.
     이 한계를 UI와 API 응답에 명시한다.
─────────────────────────────────────────────────────────────────
"""

import re
import json
import time
import hashlib
from pathlib import Path
from typing import Iterator
import db as database


# ─── 청크 파라미터 (변경 가능) ────────────────────────────────────────────────

CHUNK_SIZE = 500         # 기본 청크 크기 (자)
CHUNK_OVERLAP = 100      # 오버랩 (문맥 연속성)
MAX_CHUNKS_PER_DOC = 500 # 문서당 최대 청크


# ─── 소스 타입별 청킹 전략 ────────────────────────────────────────────────────

CODE_EXTENSIONS = {".py", ".ts", ".tsx", ".js", ".jsx", ".go", ".rs",
                   ".java", ".cpp", ".c", ".cs", ".rb", ".swift", ".kt",
                   ".sql", ".sh", ".yaml", ".yml", ".toml", ".json"}

TEXT_EXTENSIONS = {".txt", ".md", ".markdown", ".rst", ".csv", ".html",
                   ".xml", ".log", ".ini", ".cfg", ".env"}


def _chunk_by_size(text: str, size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP) -> Iterator[tuple[str, int, int]]:
    """고정 크기 청킹. (text, char_start, char_end) 반환."""
    start = 0
    while start < len(text):
        end = min(start + size, len(text))
        # 단어 경계 맞추기 (한국어: 공백/줄바꿈 기준)
        if end < len(text):
            boundary = text.rfind("\n", start, end)
            if boundary == -1:
                boundary = text.rfind(" ", start, end)
            if boundary > start:
                end = boundary
        chunk = text[start:end].strip()
        if chunk:
            yield chunk, start, end
        start = end - overlap
        if start >= len(text) - overlap:
            break


def _chunk_natural_language(text: str) -> Iterator[tuple[str, int, int]]:
    """문단 기반 청킹. 문단이 너무 길면 재분할."""
    paragraphs = re.split(r'\n{2,}', text.strip())
    buf = ""
    buf_start = 0
    pos = 0

    for para in paragraphs:
        para = para.strip()
        if not para:
            pos += 2
            continue
        if len(buf) + len(para) > CHUNK_SIZE * 1.5:
            if buf:
                yield from _chunk_by_size(buf, CHUNK_SIZE, CHUNK_OVERLAP)
                buf = ""
        if not buf:
            buf_start = pos
        buf = (buf + "\n\n" + para).strip() if buf else para
        pos += len(para) + 2

    if buf:
        yield from _chunk_by_size(buf, CHUNK_SIZE, CHUNK_OVERLAP)


def _chunk_code(text: str) -> Iterator[tuple[str, int, int]]:
    """
    함수/클래스 단위 청킹.
    TRADEOFF: 단순 regex → 중첩 클래스/복잡한 구조에서 경계 오류 가능.
    정확도보다 의존성 없는 동작을 우선한다.
    """
    # 함수/클래스 시작 위치 찾기
    pattern = re.compile(
        r'^(def |async def |class |function |const |export function |module\.)',
        re.MULTILINE,
    )
    positions = [m.start() for m in pattern.finditer(text)]

    if len(positions) < 2:
        yield from _chunk_by_size(text)
        return

    for i, start in enumerate(positions):
        end = positions[i + 1] if i + 1 < len(positions) else len(text)
        chunk = text[start:end].strip()
        if not chunk:
            continue
        # 함수가 너무 길면 재분할
        if len(chunk) > CHUNK_SIZE * 2:
            yield from _chunk_by_size(chunk)
        else:
            yield chunk, start, end


# ─── 소스 타입 감지 ───────────────────────────────────────────────────────────

def _detect_chunk_type(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    if ext in CODE_EXTENSIONS:
        return "code"
    if ext == ".pdf":
        return "pdf"
    return "text"


# ─── PDF 처리 (의존성 옵션) ───────────────────────────────────────────────────

def _extract_pdf_text(path: str) -> tuple[str, str]:
    """
    TRADEOFF: PDF 처리 옵션
    - pdfplumber (권장): pip install pdfplumber
    - PyPDF2 (대안):     pip install PyPDF2
    - 미설치:            건너뜀 + 경고 반환
    returns (text, warning_message)
    """
    try:
        import pdfplumber
        with pdfplumber.open(path) as pdf:
            pages = []
            for i, page in enumerate(pdf.pages):
                t = page.extract_text() or ""
                if t.strip():
                    pages.append(f"[페이지 {i+1}]\n{t}")
        return "\n\n".join(pages), ""
    except ImportError:
        pass

    try:
        import PyPDF2
        text = []
        with open(path, "rb") as f:
            reader = PyPDF2.PdfReader(f)
            for i, page in enumerate(reader.pages):
                t = page.extract_text() or ""
                if t.strip():
                    text.append(f"[페이지 {i+1}]\n{t}")
        return "\n\n".join(text), ""
    except ImportError:
        pass

    warning = (
        "PDF 텍스트 추출 라이브러리가 없습니다. "
        "'pip install pdfplumber' 실행 후 재업로드하세요. "
        "현재 이 파일은 RAG 인덱스에서 제외됩니다."
    )
    return "", warning


# ─── 문서 해시 (중복 방지) ────────────────────────────────────────────────────

def _content_hash(text: str) -> str:
    # 문서 식별자(중복 방지) — 충돌 공격에 강한 SHA-256 을 쓴다(MD5 는 지문 용도라도 쓰지 않는다)
    return hashlib.sha256(text.encode()).hexdigest()[:12]


# ─── 핵심: ingest_document ────────────────────────────────────────────────────

def ingest_document(
    *,
    text: str = "",
    filename: str = "unnamed.txt",
    path: str = "",
    source_type: str = "",
    metadata: dict | None = None,
    chunk_size: int = CHUNK_SIZE,
) -> dict:
    """
    문서를 청크로 분리하고 FTS5 인덱스에 저장.

    반환:
        {
          "doc_id": str,
          "filename": str,
          "chunk_count": int,
          "chunk_type": str,
          "warning": str,         # 빈 문자열이면 문제 없음
          "tradeoffs": list[str]  # 사용자에게 보여줄 트레이드오프 설명
        }
    """
    t0 = time.time()
    warning = ""
    tradeoffs: list[str] = []

    # ── 텍스트 소싱 ──────────────────────────────────────────────────────────
    if not text:
        if path:
            chunk_type = source_type or _detect_chunk_type(filename)
            if chunk_type == "pdf":
                text, warning = _extract_pdf_text(path)
            else:
                try:
                    text = Path(path).read_text(encoding="utf-8", errors="ignore")
                except Exception as e:
                    return {"error": str(e), "doc_id": "", "chunk_count": 0}
        else:
            return {"error": "text 또는 path 필요", "doc_id": "", "chunk_count": 0}

    if not text.strip():
        return {
            "doc_id": "", "filename": filename, "chunk_count": 0,
            "chunk_type": "empty", "warning": warning or "빈 문서",
            "tradeoffs": [],
        }

    chunk_type = source_type or _detect_chunk_type(filename)
    doc_id = f"doc_{_content_hash(text[:500] + filename)}"

    # ── 중복 체크 ────────────────────────────────────────────────────────────
    existing = database.get_document(doc_id)
    if existing:
        return {
            "doc_id": doc_id, "filename": filename,
            "chunk_count": existing["total_chunks"], "chunk_type": chunk_type,
            "warning": "이미 인덱싱된 문서입니다 (내용 동일). 스킵합니다.",
            "tradeoffs": [],
        }

    # ── 청킹 전략 선택 ───────────────────────────────────────────────────────
    if chunk_type == "code":
        chunks_iter = _chunk_code(text)
        tradeoffs.append(
            f"코드 청킹: 함수/클래스 경계 기준 분리 적용 "
            f"(단순 regex — 복잡한 중첩 구조에서 경계 오류 가능)"
        )
    else:
        chunks_iter = _chunk_natural_language(text)
        tradeoffs.append(
            f"텍스트 청킹: 문단 기준 분리 (목표 청크 크기 {chunk_size}자, 오버랩 {CHUNK_OVERLAP}자)"
        )

    tradeoffs.append(
        "검색 엔진: SQLite FTS5 (BM25 알고리즘) — "
        "키워드 정확 매칭. '자동차'로 검색 시 '차량'은 미검색. "
        "의미적 유사도가 필요하면 Vector DB(chromadb) 전환 권장."
    )

    # ── 청크 저장 ────────────────────────────────────────────────────────────
    chunks_data: list[dict] = []
    for idx, item in enumerate(chunks_iter):
        if idx >= MAX_CHUNKS_PER_DOC:
            warning = (warning + " " if warning else "") + \
                f"청크 수 한계({MAX_CHUNKS_PER_DOC}) 초과 — 이후 내용 제외됨."
            break
        if isinstance(item, tuple):
            chunk_text, char_start, char_end = item
        else:
            chunk_text, char_start, char_end = item, 0, 0
        if len(chunk_text.strip()) < 20:   # 너무 짧은 청크 제거
            continue
        chunks_data.append({
            "doc_id": doc_id, "chunk_idx": idx,
            "text": chunk_text, "chunk_type": chunk_type,
            "char_start": char_start, "char_end": char_end,
        })

    doc_meta = {
        "id": doc_id, "filename": filename,
        "source_type": chunk_type,
        "total_chunks": len(chunks_data),
        "ingested_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "metadata_json": json.dumps(metadata or {}),
    }

    duration_ms = int((time.time() - t0) * 1000)

    database.save_document(doc_meta, chunks_data)
    database.save_pipeline_run({
        "filename": filename, "source_type": chunk_type,
        "chunk_count": len(chunks_data), "status": "ok",
        "error_msg": warning, "duration_ms": duration_ms,
    })

    return {
        "doc_id": doc_id, "filename": filename,
        "chunk_count": len(chunks_data), "chunk_type": chunk_type,
        "char_count": len(text), "warning": warning,
        "tradeoffs": tradeoffs, "duration_ms": duration_ms,
    }


def ingest_text(text: str, title: str = "직접 입력") -> dict:
    """웹링크나 직접 텍스트를 인덱스에 추가."""
    return ingest_document(text=text, filename=title, source_type="text")


def delete_document(doc_id: str) -> bool:
    return database.delete_document(doc_id)


def list_documents() -> list[dict]:
    return database.list_documents()
