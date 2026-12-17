import json
import os
import asyncio
import re
import uuid
import zipfile
from datetime import datetime
from io import BytesIO
from pathlib import Path
import time as _time

import aiofiles
import anthropic
import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from typing import Optional

load_dotenv()

from logger import setup_logging, get_logger, Timer
setup_logging()
log = get_logger("main")

import agents as agent_module
from agents import ALL_AGENTS
import db as database
from debate import run_debate_session
from export import export_html, export_md_files
import pipeline as pipeline_module
import rag as rag_module
import observability as obs_module
import scorer as scorer_module
import stance as stance_module
import summary as summary_module
import llm_router
import queue_manager
from queue_manager import queue_runner
import analytics as analytics_module
import keywords as keywords_module
import compare as compare_module
import security as sec

app = FastAPI(title="Council Hub API", version="5.0.0")

# ── HTTP 요청/응답 로깅 미들웨어 ─────────────────────────────────────────
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request as _Req

class _ReqLog(BaseHTTPMiddleware):
    async def dispatch(self, req: _Req, call_next):
        t0 = _time.perf_counter()
        resp = await call_next(req)
        ms = int(((_time.perf_counter() - t0) * 1000))
        code = resp.status_code
        lvl = log.warning if code >= 400 else log.debug
        lvl(f"HTTP {req.method} {req.url.path} → {code}  {ms}ms")
        return resp

class _RemoteGuard(BaseHTTPMiddleware):
    """이 PC 밖에서 오는 /api/* 요청을 토큰으로 막고, 허용되지 않은 출처를 끊는다.

    정책과 환경변수는 security.py 머리말 참조. 여기서는 판정만 한다.
      · Origin 이 있는데 같은 출처도 허용 목록도 아니면 → 403 (교차 출처 호출 차단)
      · 루프백이 아닌 클라이언트의 /api/* 는 COUNCIL_API_TOKEN 필요 → 없거나 틀리면 401
    루프백(이 PC) 요청과 정적 파일(frontend/dist)은 그대로 통과한다.
    """

    async def dispatch(self, req: _Req, call_next):
        origin = req.headers.get("origin")
        if origin and not sec.origin_allowed(origin, req.headers.get("host"), sec.bind_port()):
            log.warning(f"차단: 허용되지 않은 출처  origin={sec.redact(origin, 80)}")
            return JSONResponse({"detail": "허용되지 않은 출처입니다."}, status_code=403)

        client_host = req.client.host if req.client else None
        if req.url.path.startswith("/api/") and not sec.is_loopback(client_host):
            if not sec.token_ok(sec.extract_token(req.headers, req.query_params)):
                log.warning(f"차단: 원격 API 요청에 유효한 토큰 없음  {req.method} {req.url.path}")
                return JSONResponse(
                    {"detail": "원격 접근에는 X-API-Token 헤더(COUNCIL_API_TOKEN)가 필요합니다."},
                    status_code=401,
                    headers={"WWW-Authenticate": "Bearer"},
                )
        return await call_next(req)


# 미들웨어는 나중에 붙인 것이 바깥이다 — CORS 가 가장 바깥이어야 401·403 에도 CORS 헤더가 붙는다.
app.add_middleware(_RemoteGuard)
app.add_middleware(_ReqLog)
app.add_middleware(
    CORSMiddleware,
    allow_origins=sec.allowed_origins(sec.bind_port()),   # 같은 출처 + 이 PC 개발 서버 + COUNCIL_ALLOWED_ORIGINS
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-API-Token", "X-Auth-Token", "Authorization"],
    max_age=600,
)

UPLOAD_DIR = Path("uploads")
SESSIONS_DIR = Path("sessions")
UPLOAD_DIR.mkdir(exist_ok=True)
SESSIONS_DIR.mkdir(exist_ok=True)

log.info("=" * 60)
log.info("Council Hub API v9.5 시작")
log.info(f"  UPLOAD_DIR   = {UPLOAD_DIR.resolve()}")
log.info(f"  SESSIONS_DIR = {SESSIONS_DIR.resolve()}")
log.info(f"  Claude 키     = {'설정됨' if os.getenv('ANTHROPIC_API_KEY') else '미설정'}")
log.info(f"  {sec.mode_line(sec.bind_host(), sec.bind_port())}")
log.info("=" * 60)

database.init_db()
agent_module.load_custom_agents_from_db()
agent_module.load_custom_groups_from_db()   # 커스텀 그룹 메타 로드

_active_sessions: dict[str, dict] = {}


# ─── Agents ──────────────────────────────────────────────────────────────────

@app.get("/api/agents")   # nextsast:ignore VIBE-AUTH-MISSING — 인증은 _RemoteGuard 미들웨어(security.py)가 /api 전체에 건다
def get_agents(group: str = ""):
    agents_ = ALL_AGENTS if not group else [a for a in ALL_AGENTS if a.get("group") == group]
    return {"agents": [{k: v for k, v in a.items() if k != "persona"} for a in agents_]}


@app.get("/api/agents/{agent_id}/persona")
def get_persona(agent_id: int):
    a = next((x for x in ALL_AGENTS if x["id"] == agent_id), None)
    if not a: raise HTTPException(404, "에이전트 없음")
    return {"id": agent_id, "name": a["name"], "persona": a["persona"]}


class PersonaBody(BaseModel):
    persona: str


@app.put("/api/agents/{agent_id}/persona")
def set_persona(agent_id: int, body: PersonaBody):
    a = next((x for x in ALL_AGENTS if x["id"] == agent_id), None)
    if not a: raise HTTPException(404, "에이전트 없음")
    a["persona"] = body.persona
    return {"id": agent_id, "persona": body.persona}


@app.post("/api/agents/{agent_id}/persona/reset")
def reset_persona(agent_id: int):
    from agents import COUNCIL_AGENTS, SECRETARY_AGENTS
    orig = next((x for x in COUNCIL_AGENTS + SECRETARY_AGENTS if x["id"] == agent_id), None)
    if not orig: raise HTTPException(404, "내장 에이전트가 아닙니다")
    live = next((x for x in ALL_AGENTS if x["id"] == agent_id), None)
    if live: live["persona"] = orig["persona"]
    return {"id": agent_id, "reset": True}


# ─── Agent Group Presets ──────────────────────────────────────────────────────

AGENT_GROUPS = [
    {"id": "all-council",     "name": "전체 Council",    "emoji": "⬡",  "council_ids": list(range(1, 13)), "secretary_ids": []},
    {"id": "sharp-trio",      "name": "날카로운 3인방",    "emoji": "⚔️", "council_ids": [1, 3, 8],           "secretary_ids": []},
    {"id": "future-panel",    "name": "미래 패널 4인",    "emoji": "🚀", "council_ids": [2, 5, 6, 11],        "secretary_ids": []},
    {"id": "philosophy",      "name": "철학 토론 5인",    "emoji": "⚖️", "council_ids": [4, 7, 10, 12, 9],    "secretary_ids": []},
    {"id": "creative",        "name": "창의 6인",         "emoji": "🎨", "council_ids": [2, 5, 8, 9, 10, 12], "secretary_ids": []},
    {"id": "with-summary",    "name": "Core + 정리자",    "emoji": "📋", "council_ids": [1, 2, 3, 7],         "secretary_ids": [13, 14]},
    {"id": "full-board",      "name": "Full Board",       "emoji": "🏛️", "council_ids": list(range(1, 13)),   "secretary_ids": list(range(13, 20))},
    # ── 법그룹 프리셋
    {"id": "legal-full",      "name": "법그룹 전체",      "emoji": "⚖️", "council_ids": list(range(20, 32)), "secretary_ids": []},
    {"id": "legal-court",     "name": "법정 3인",         "emoji": "👨‍⚖️","council_ids": [20, 21, 28],          "secretary_ids": []},  # 판사, 변호사, 검사
    {"id": "legal-tax",       "name": "세금 전문가",       "emoji": "🧾", "council_ids": [23, 24, 25],          "secretary_ids": []},  # 세무사, 회계사, 국세청
    # ── 기록전문가 프리셋
    {"id": "records-full",    "name": "기록전문가 전체",   "emoji": "📚", "council_ids": list(range(32, 36)), "secretary_ids": []},
    # ── 영구기록물관리기관 프리셋
    {"id": "archives-full",   "name": "기록물관리기관 전체","emoji": "🏛️","council_ids": list(range(36, 42)), "secretary_ids": []},
    {"id": "archives-local",  "name": "지방 기록관리",     "emoji": "🗺️", "council_ids": [38, 39, 40],          "secretary_ids": []},
    # ── 복합 프리셋
    {"id": "law-records",     "name": "법·기록 합동",      "emoji": "📜", "council_ids": [20, 21, 28, 32, 33, 36], "secretary_ids": [13]},
]


@app.get("/api/agent-groups")
def get_agent_groups():
    return {"groups": AGENT_GROUPS}


@app.get("/api/agent-group-meta")
def get_agent_group_meta():
    """참여 가능한 그룹 메타데이터 목록 반환"""
    from agents import AGENT_GROUP_META
    return {"groups": [
        {"key": k, **v} for k, v in AGENT_GROUP_META.items()
    ]}


# ─── Custom Agents ────────────────────────────────────────────────────────────

CUSTOM_ID_BASE = 100


class CustomAgentBody(BaseModel):
    name: str
    handle: str = ""
    color: str = "#7d8590"
    emoji: str = "🤖"
    role: str = ""
    group: str = "council"
    persona: str = ""
    sort_order: int = 100


@app.get("/api/custom-agents")
def list_custom_agents():
    return {"agents": database.load_custom_agents()}


@app.post("/api/custom-agents")
def create_custom_agent(body: CustomAgentBody):
    existing = database.load_custom_agents()
    used_ids = {a["id"] for a in existing}
    new_id = CUSTOM_ID_BASE
    while new_id in used_ids:
        new_id += 1
    agent = {
        "id": new_id, "name": body.name,
        "handle": body.handle or f"@custom-{new_id:03d}",
        "color": body.color, "emoji": body.emoji,
        "role": body.role, "group": body.group,
        "persona": body.persona or f"당신은 {body.name}입니다. 한국어로 응답하세요.",
        "sort_order": body.sort_order,
        "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }
    database.save_custom_agent(agent)
    agent_module.add_runtime_agent(agent)
    return agent


@app.put("/api/custom-agents/{agent_id}")
def update_custom_agent(agent_id: int, body: CustomAgentBody):
    existing = database.load_custom_agents()
    if not any(a["id"] == agent_id for a in existing):
        raise HTTPException(404, "커스텀 에이전트 없음")
    agent = {
        "id": agent_id, "name": body.name,
        "handle": body.handle or f"@custom-{agent_id:03d}",
        "color": body.color, "emoji": body.emoji,
        "role": body.role, "group": body.group,
        "persona": body.persona,
        "sort_order": body.sort_order,
        "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }
    database.save_custom_agent(agent)
    agent_module.remove_runtime_agent(agent_id)
    agent_module.add_runtime_agent(agent)
    return agent


@app.delete("/api/custom-agents/{agent_id}")
def delete_custom_agent(agent_id: int):
    if not database.delete_custom_agent(agent_id):
        raise HTTPException(404, "커스텀 에이전트 없음")
    agent_module.remove_runtime_agent(agent_id)
    return {"deleted": agent_id}


# ─── Custom Groups ────────────────────────────────────────────────────────────

# 빌트인 그룹 키 (삭제·수정 불가)
_BUILTIN_GROUP_KEYS = {"council", "secretary", "legal", "records", "archives"}


class CustomGroupBody(BaseModel):
    key: str
    label: str
    emoji: str = "⬡"
    color: str = "#7d8590"
    description: str = ""
    sort_order: int = 100


@app.get("/api/custom-groups")
def list_custom_groups():
    return {"groups": database.load_custom_groups()}


@app.post("/api/custom-groups")
def create_custom_group(body: CustomGroupBody):
    # key 유효성 검사
    import re
    if not re.match(r'^[a-z0-9_-]{2,32}$', body.key):
        raise HTTPException(400, "key는 영소문자·숫자·_·-만 허용 (2~32자)")
    if body.key in _BUILTIN_GROUP_KEYS:
        raise HTTPException(400, "빌트인 그룹 키는 사용 불가")
    if database.group_key_exists(body.key):
        raise HTTPException(409, f"이미 존재하는 그룹 키: {body.key}")
    from agents import AGENT_GROUP_META
    if body.key in AGENT_GROUP_META:
        raise HTTPException(409, "이미 등록된 그룹 키")
    group = {
        "key": body.key, "label": body.label,
        "emoji": body.emoji, "color": body.color,
        "description": body.description, "sort_order": body.sort_order,
        "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }
    database.save_custom_group(group)
    # 런타임 메타에 즉시 반영
    AGENT_GROUP_META[body.key] = {
        "label": body.label, "emoji": body.emoji,
        "color": body.color, "description": body.description,
    }
    return group


@app.put("/api/custom-groups/{key}")
def update_custom_group(key: str, body: CustomGroupBody):
    if key in _BUILTIN_GROUP_KEYS:
        raise HTTPException(403, "빌트인 그룹은 수정 불가")
    if not database.group_key_exists(key):
        raise HTTPException(404, "그룹 없음")
    group = {
        "key": key, "label": body.label,
        "emoji": body.emoji, "color": body.color,
        "description": body.description, "sort_order": body.sort_order,
        "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }
    database.save_custom_group(group)
    from agents import AGENT_GROUP_META
    AGENT_GROUP_META[key] = {
        "label": body.label, "emoji": body.emoji,
        "color": body.color, "description": body.description,
    }
    return group


@app.delete("/api/custom-groups/{key}")
def delete_custom_group(key: str):
    if key in _BUILTIN_GROUP_KEYS:
        raise HTTPException(403, "빌트인 그룹은 삭제 불가")
    if not database.delete_custom_group(key):
        raise HTTPException(404, "그룹 없음")
    agent_module.remove_custom_group_from_meta(key)
    return {"deleted": key}


# ─── AI 페르소나 자동 생성 ─────────────────────────────────────────────────────

class PersonaGenBody(BaseModel):
    name: str
    role: str = ""
    group: str = "council"
    context: str = ""   # 추가 설명 (선택)


@app.post("/api/generate-persona")
async def generate_persona(body: PersonaGenBody):
    """에이전트 이름·역할을 받아 Claude가 토론용 페르소나를 자동 생성."""
    api_key = os.getenv("ANTHROPIC_API_KEY", "")
    if not api_key:
        raise HTTPException(503, "ANTHROPIC_API_KEY 미설정")

    group_hint = {
        "council":   "일반 토론 참여자",
        "secretary": "토론 정리·진행 담당 간사",
        "legal":     "법률·행정·사법 분야 전문가",
        "records":   "기록관리학 전문가 또는 학자",
        "archives":  "공공 기록물관리기관 담당자",
    }.get(body.group, f"{body.group} 그룹 소속 참여자")

    prompt = f"""당신은 AI 다중에이전트 토론 시스템의 페르소나 작성 전문가입니다.
아래 정보를 바탕으로 한국어 토론용 시스템 프롬프트(페르소나)를 작성하세요.

에이전트 이름: {body.name}
역할: {body.role or body.name}
그룹 분류: {group_hint}
{("추가 설명: " + body.context) if body.context else ""}

요구사항:
1. 2~4문장으로 간결하게 작성
2. 해당 직업/역할의 핵심 관점과 발언 방식을 정의
3. 다른 에이전트와 어떻게 상호작용하는지 포함
4. 마지막에 반드시 "한국어로 응답하세요." 포함
5. "당신은 {body.name}입니다." 로 시작

페르소나만 작성하고, 설명이나 부연은 붙이지 마세요."""

    client = anthropic.Anthropic(api_key=api_key)
    msg = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=300,
        messages=[{"role": "user", "content": prompt}],
    )
    persona = msg.content[0].text.strip()
    return {"persona": persona}


# ─── 그룹별 토론 주제 추천 ────────────────────────────────────────────────────

class TopicSuggestBody(BaseModel):
    groups: list[str] = []      # 참여 그룹 키 목록
    agent_names: list[str] = [] # 참여 에이전트 이름 목록
    context: str = ""           # 추가 컨텍스트 (선택)
    count: int = 5              # 추천 수


@app.post("/api/suggest-topics")
async def suggest_topics(body: TopicSuggestBody):
    """참여 그룹/에이전트 기반 맞춤 토론 주제 추천."""
    api_key = os.getenv("ANTHROPIC_API_KEY", "")
    if not api_key:
        raise HTTPException(503, "ANTHROPIC_API_KEY 미설정")

    from agents import AGENT_GROUP_META
    group_labels = [
        AGENT_GROUP_META.get(g, {}).get("label", g)
        for g in body.groups if g != "secretary"
    ]

    prompt = f"""다음 참여자들이 토론할 주제 {body.count}개를 추천하세요.

참여 그룹: {', '.join(group_labels) if group_labels else '일반'}
참여 에이전트: {', '.join(body.agent_names[:8]) if body.agent_names else '미지정'}
{('추가 맥락: ' + body.context) if body.context else ''}

요구사항:
- 각 그룹의 전문성이 충분히 발휘될 수 있는 주제
- 찬반이 명확히 갈릴 수 있는 논쟁적 주제
- 한국 사회·제도 맥락에 맞는 실질적 주제

JSON만 반환하세요 (설명 없이):
{{"topics": [{{"topic": "주제문장", "category": "분야", "tension": "핵심 갈등점"}}]}}"""

    client = anthropic.Anthropic(api_key=api_key)
    msg = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=800,
        messages=[{"role": "user", "content": prompt}],
    )
    import json as _json
    try:
        text = msg.content[0].text.strip()
        text = text.replace("```json", "").replace("```", "").strip()
        data = _json.loads(text)
        return {"topics": data.get("topics", [])}
    except Exception:
        return {"topics": [], "raw": msg.content[0].text}


# ─── 에이전트 CSV 일괄 가져오기 ─────────────────────────────────────────────────

class BulkAgentRow(BaseModel):
    name: str
    role: str = ""
    group: str = "council"
    emoji: str = "🤖"
    color: str = "#7d8590"
    handle: str = ""
    persona: str = ""
    sort_order: int = 100


class BulkImportBody(BaseModel):
    agents: list[BulkAgentRow]
    overwrite: bool = False


@app.post("/api/custom-agents/bulk")
def bulk_import_agents(body: BulkImportBody):
    """에이전트 여러 명을 한 번에 추가."""
    from agents import AGENT_GROUP_META
    existing = database.load_custom_agents()
    used_ids = {a["id"] for a in existing}
    existing_names = {a["name"]: a["id"] for a in existing}

    new_id = CUSTOM_ID_BASE
    imported = 0
    skipped = 0
    errors = []

    for row in body.agents:
        if not row.name.strip():
            skipped += 1
            continue

        # 그룹 유효성 검사
        if row.group not in AGENT_GROUP_META:
            row.group = "council"

        # 중복 이름 처리
        if row.name in existing_names and not body.overwrite:
            skipped += 1
            continue

        while new_id in used_ids:
            new_id += 1

        agent = {
            "id": new_id,
            "name": row.name.strip(),
            "handle": row.handle or f"@custom-{new_id:03d}",
            "color": row.color,
            "emoji": row.emoji,
            "role": row.role,
            "group": row.group,
            "persona": row.persona or f"당신은 {row.name}입니다. 한국어로 응답하세요.",
            "sort_order": row.sort_order,
            "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        }
        try:
            database.save_custom_agent(agent)
            agent_module.add_runtime_agent(agent)
            used_ids.add(new_id)
            new_id += 1
            imported += 1
        except Exception as e:
            errors.append(str(e))

    return {"imported": imported, "skipped": skipped, "errors": errors}


# ─── 에이전트 순서 일괄 변경 ──────────────────────────────────────────────────

class ReorderBody(BaseModel):
    orders: list[dict]   # [{"id": 101, "sort_order": 1}, ...]


@app.put("/api/custom-agents/reorder")
def reorder_custom_agents(body: ReorderBody):
    """커스텀 에이전트 sort_order 일괄 업데이트."""
    from db import save_custom_agent, load_custom_agents
    existing = {a["id"]: a for a in load_custom_agents()}
    for item in body.orders:
        aid = item.get("id")
        so  = item.get("sort_order", 100)
        if aid in existing:
            updated = {**existing[aid], "sort_order": so}
            save_custom_agent(updated)
            # 런타임 에이전트 갱신
            agent_module.remove_runtime_agent(aid)
            agent_module.add_runtime_agent({
                **updated,
                "group": updated.get("group_name", updated.get("group", "council")),
            })
    return {"updated": len(body.orders)}


# ─── 에이전트 단일 채팅 (테스트) ──────────────────────────────────────────────

class ChatMessage(BaseModel):
    role: str   # "user" | "assistant"
    content: str

class AgentChatBody(BaseModel):
    agent_id: int
    message: str
    context: str = ""
    history: list[ChatMessage] = []   # 이전 대화 히스토리


@app.post("/api/agent-chat")
async def agent_chat(body: AgentChatBody):
    """단일 에이전트와 멀티턴 채팅 — 페르소나 테스트용."""
    api_key = os.getenv("ANTHROPIC_API_KEY", "")
    if not api_key:
        raise HTTPException(503, "ANTHROPIC_API_KEY 미설정")

    agent = next((a for a in ALL_AGENTS if a["id"] == body.agent_id), None)
    if not agent:
        raise HTTPException(404, "에이전트 없음")

    system = agent["persona"]
    if body.context.strip():
        system += f"\n\n[참고 컨텍스트]\n{body.context.strip()}"

    # 히스토리 + 현재 메시지 조합
    messages = [
        {"role": h.role, "content": h.content}
        for h in body.history
    ] + [{"role": "user", "content": body.message}]

    # llm_router로 에이전트별 프로바이더 적용
    # 채팅은 멀티턴이므로 시스템 + 마지막 유저 메시지만 라우터에 전달
    # (히스토리는 system 프롬프트에 포함)
    history_text = ""
    if len(messages) > 1:
        history_text = "\n\n[이전 대화]\n" + "\n".join(
            f"{'사용자' if m['role']=='user' else '나'}: {m['content'][:200]}"
            for m in messages[:-1]
        )
    full_system = system + history_text

    cfg = llm_router.resolve_provider(body.agent_id, agent.get("group", "council"))
    text, inp, out = await llm_router.call_llm(
        system=full_system,
        user_content=body.message,
        agent_id=body.agent_id,
        group_key=agent.get("group", "council"),
        max_tokens=800,
    )
    return {
        "agent_id": body.agent_id,
        "agent_name": agent["name"],
        "agent_emoji": agent["emoji"],
        "agent_color": agent["color"],
        "reply": text.strip(),
        "input_tokens": inp,
        "output_tokens": out,
        "provider": cfg["provider"],
        "model": cfg["model"],
    }


# ─── 에이전트 채팅 세션 저장 ─────────────────────────────────────────────────

class SaveChatBody(BaseModel):
    agent_id: int
    messages: list[dict]   # [{role, content, tokens?}]
    summary: str = ""


@app.post("/api/agent-chat/sessions")
def save_chat_session(body: SaveChatBody):
    """에이전트 채팅 대화를 DB에 저장."""
    agent = next((a for a in ALL_AGENTS if a["id"] == body.agent_id), None)
    name = agent["name"] if agent else f"agent-{body.agent_id}"
    sid = database.create_chat_session(body.agent_id, name)
    for m in body.messages:
        database.add_chat_message(sid, m["role"], m["content"], m.get("tokens", 0))
    if body.summary:
        database.update_chat_summary(sid, body.summary)
    return {"session_id": sid, "saved": len(body.messages)}


@app.get("/api/agent-chat/sessions")
def list_chat_sessions(agent_id: int = 0, limit: int = 20):
    aid = agent_id if agent_id > 0 else None
    return {"sessions": database.load_chat_sessions(aid, limit)}


@app.get("/api/agent-chat/sessions/{session_id}")
def get_chat_session(session_id: str):
    messages = database.load_chat_messages(session_id)
    sessions = database.load_chat_sessions(limit=100)
    meta = next((s for s in sessions if s["id"] == session_id), None)
    if not meta:
        raise HTTPException(404, "채팅 세션 없음")
    return {"session": meta, "messages": messages}


@app.delete("/api/agent-chat/sessions/{session_id}")
def delete_chat_session(session_id: str):
    if not database.delete_chat_session(session_id):
        raise HTTPException(404, "채팅 세션 없음")
    return {"deleted": session_id}


# ─── 에이전트 그룹 이동 ────────────────────────────────────────────────────────

class MoveGroupBody(BaseModel):
    agent_id: int
    new_group: str


@app.put("/api/custom-agents/{agent_id}/group")
def move_agent_group(agent_id: int, body: MoveGroupBody):
    """커스텀 에이전트의 그룹을 변경."""
    from agents import AGENT_GROUP_META
    if body.new_group not in AGENT_GROUP_META:
        raise HTTPException(400, f"존재하지 않는 그룹: {body.new_group}")
    existing = database.load_custom_agents()
    agent = next((a for a in existing if a["id"] == agent_id), None)
    if not agent:
        raise HTTPException(404, "커스텀 에이전트만 그룹 이동 가능")
    updated = {**agent, "group": body.new_group, "group_name": body.new_group}
    database.save_custom_agent(updated)
    agent_module.remove_runtime_agent(agent_id)
    agent_module.add_runtime_agent({
        **updated,
        "group": body.new_group,
    })
    return {"agent_id": agent_id, "new_group": body.new_group}


# ─── 그룹·에이전트 내보내기 / 가져오기 ───────────────────────────────────────

@app.get("/api/export/groups-agents")
def export_groups_agents():
    """커스텀 그룹 + 커스텀 에이전트 전체를 JSON으로 내보내기."""
    groups  = database.load_custom_groups()
    agents_ = database.load_custom_agents()
    # 민감 정보(created_at) 제외 선택
    return {
        "version": 1,
        "exported_at": datetime.now().isoformat(),
        "groups": groups,
        "agents": agents_,
    }


class ImportBody(BaseModel):
    data: dict          # export JSON 그대로
    overwrite: bool = False


@app.post("/api/import/groups-agents")
def import_groups_agents(body: ImportBody):
    """내보내기 JSON을 가져와서 그룹과 에이전트를 복원."""
    data = body.data
    if data.get("version") != 1:
        raise HTTPException(400, "지원하지 않는 버전")

    imported_groups  = 0
    imported_agents  = 0
    skipped_groups   = 0
    skipped_agents   = 0

    for g in data.get("groups", []):
        key = g.get("key", "")
        if not key or key in _BUILTIN_GROUP_KEYS:
            skipped_groups += 1
            continue
        if database.group_key_exists(key) and not body.overwrite:
            skipped_groups += 1
            continue
        database.save_custom_group(g)
        from agents import AGENT_GROUP_META
        AGENT_GROUP_META[key] = {
            "label": g.get("label", key),
            "emoji": g.get("emoji", "⬡"),
            "color": g.get("color", "#7d8590"),
            "description": g.get("description", ""),
        }
        imported_groups += 1

    existing_custom = {a["id"] for a in database.load_custom_agents()}
    for a in data.get("agents", []):
        if a.get("id") in existing_custom and not body.overwrite:
            skipped_agents += 1
            continue
        database.save_custom_agent(a)
        # 런타임 에이전트 갱신
        agent_module.remove_runtime_agent(a["id"])
        agent_module.add_runtime_agent({
            "id": a["id"], "name": a["name"],
            "handle": a.get("handle", ""),
            "color": a.get("color", "#7d8590"),
            "emoji": a.get("emoji", "🤖"),
            "role": a.get("role", ""),
            "group": a.get("group_name", a.get("group", "council")),
            "persona": a.get("persona", ""),
        })
        imported_agents += 1

    return {
        "imported_groups": imported_groups,
        "imported_agents": imported_agents,
        "skipped_groups":  skipped_groups,
        "skipped_agents":  skipped_agents,
    }


# ─── Debate Templates ─────────────────────────────────────────────────────────

class TemplateBody(BaseModel):
    name: str
    description: str = ""
    council_ids: list[int] = Field(default_factory=list)
    secretary_ids: list[int] = Field(default_factory=list)
    rounds: int = 3
    streaming: bool = True
    custom_personas: dict = Field(default_factory=dict)
    tags: list[str] = Field(default_factory=list)


@app.get("/api/templates")
def list_templates():
    return {"templates": database.load_templates()}


@app.post("/api/templates")
def create_template(body: TemplateBody):
    tpl = {
        "id": str(uuid.uuid4())[:8],
        "name": body.name,
        "description": body.description,
        "council_ids": body.council_ids,
        "secretary_ids": body.secretary_ids,
        "rounds": body.rounds,
        "streaming": body.streaming,
        "custom_personas": body.custom_personas,
        "tags": body.tags,
        "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "used_count": 0,
    }
    database.save_template(tpl)
    return tpl


@app.post("/api/templates/{tpl_id}/use")
def use_template(tpl_id: str):
    tpls = database.load_templates()
    tpl = next((t for t in tpls if t["id"] == tpl_id), None)
    if not tpl: raise HTTPException(404, "템플릿 없음")
    database.increment_template_use(tpl_id)
    return tpl


@app.delete("/api/templates/{tpl_id}")
def delete_template(tpl_id: str):
    if not database.delete_template(tpl_id):
        raise HTTPException(404, "템플릿 없음")
    return {"deleted": tpl_id}


# ─── Reactions ────────────────────────────────────────────────────────────────

class ReactionBody(BaseModel):
    agent_id: int
    round_num: int
    reaction: str  # "👍", "👎", "🔥", "🤔", "💡"


@app.post("/api/sessions/{session_id}/react")
def react(session_id: str, body: ReactionBody):
    VALID = {"👍", "👎", "🔥", "🤔", "💡"}
    if body.reaction not in VALID:
        raise HTTPException(400, f"허용되지 않는 리액션. 가능: {VALID}")
    result = database.toggle_reaction(session_id, body.agent_id, body.round_num, body.reaction)
    reactions = database.load_reactions(session_id)
    return {"result": result, "reactions": reactions}


@app.get("/api/sessions/{session_id}/reactions")
def get_reactions(session_id: str):
    return {"reactions": database.load_reactions(session_id)}


# ─── Session Tags ─────────────────────────────────────────────────────────────

class TagsBody(BaseModel):
    tags: list[str]


@app.get("/api/sessions/{session_id}/tags")
def get_tags(session_id: str):
    return {"session_id": session_id, "tags": database.get_session_tags(session_id)}


@app.put("/api/sessions/{session_id}/tags")
def set_tags(session_id: str, body: TagsBody):
    # Normalize tags
    clean = [t.strip().lower().replace(" ", "-") for t in body.tags if t.strip()][:10]
    database.set_session_tags(session_id, clean)
    return {"session_id": session_id, "tags": clean}


@app.get("/api/tags")
def all_tags():
    return {"tags": database.list_all_tags()}


# ─── Session Notes ────────────────────────────────────────────────────────────

class NoteBody(BaseModel):
    note: str


@app.get("/api/sessions/{session_id}/note")
def get_note(session_id: str):
    return {"session_id": session_id, "note": database.load_session_note(session_id)}


@app.put("/api/sessions/{session_id}/note")
def set_note(session_id: str, body: NoteBody):
    database.upsert_session_note(session_id, body.note)
    return {"session_id": session_id, "note": body.note}


# ─── Token Stats ──────────────────────────────────────────────────────────────

@app.get("/api/sessions/{session_id}/tokens")
def get_token_stats(session_id: str):
    totals = database.load_session_total_tokens(session_id)
    breakdown = database.load_token_usage(session_id)
    agent_map = {a["id"]: a for a in ALL_AGENTS}
    per_agent: dict[int, dict] = {}
    for row in breakdown:
        aid = row["agent_id"]
        if aid not in per_agent:
            agent = agent_map.get(aid, {})
            per_agent[aid] = {"agent_id": aid, "name": agent.get("name", f"Agent {aid}"),
                              "emoji": agent.get("emoji", "🤖"), "color": agent.get("color", "#7d8590"),
                              "input_tokens": 0, "output_tokens": 0}
        per_agent[aid]["input_tokens"] += row["input_tokens"]
        per_agent[aid]["output_tokens"] += row["output_tokens"]
    for a in per_agent.values():
        a["cost_usd"] = round(a["input_tokens"] * 3 / 1_000_000 + a["output_tokens"] * 15 / 1_000_000, 5)
    return {**totals, "session_id": session_id,
            "per_agent": sorted(per_agent.values(), key=lambda x: -x["output_tokens"])}


# ─── Session Stats ────────────────────────────────────────────────────────────

@app.get("/api/sessions/{session_id}/stats")
def get_session_stats(session_id: str):
    session = _active_sessions.get(session_id) or database.load_session(session_id)
    if not session: raise HTTPException(404, "세션 없음")
    agent_map = {a["id"]: a for a in ALL_AGENTS}
    stats: dict[int, dict] = {}

    def _add(aid, text, rnum):
        agent = agent_map.get(aid)
        if not agent: return
        if aid not in stats:
            stats[aid] = {"agent_id": aid, "name": agent["name"], "emoji": agent["emoji"],
                          "color": agent["color"], "role": agent["role"], "group": agent["group"],
                          "total_exchanges": 0, "total_words": 0, "total_chars": 0,
                          "rounds_participated": [], "mentions_made": {}, "mentions_received": {}}
        s = stats[aid]
        s["total_exchanges"] += 1; s["total_words"] += len(text.split()); s["total_chars"] += len(text)
        if rnum not in s["rounds_participated"]: s["rounds_participated"].append(rnum)
        for oid, oagent in agent_map.items():
            if oid != aid and oagent["name"].lower() in text.lower():
                s["mentions_made"][oid] = s["mentions_made"].get(oid, 0) + 1

    for rnd in session.get("rounds", []):
        for ex in rnd.get("exchanges", []): _add(ex["agent_id"], ex["text"], rnd["num"])
    for resp in session.get("sec_responses", []): _add(resp["agent_id"], resp["text"], -1)

    for aid, s in stats.items():
        for oid, count in s.get("mentions_made", {}).items():
            if oid in stats:
                stats[oid]["mentions_received"][aid] = stats[oid]["mentions_received"].get(aid, 0) + count

    total_words = sum(s["total_words"] for s in stats.values())
    for s in stats.values():
        s["word_pct"] = round(s["total_words"] / total_words * 100, 1) if total_words else 0

    return {"session_id": session_id, "topic": session.get("topic", ""),
            "total_rounds": len(session.get("rounds", [])),
            "total_exchanges": sum(len(r.get("exchanges", [])) for r in session.get("rounds", [])),
            "total_sec_responses": len(session.get("sec_responses", [])),
            "total_words": total_words,
            "agents": sorted(stats.values(), key=lambda x: -x["total_words"])}


# ─── Presets ─────────────────────────────────────────────────────────────────

PRESET_TOPICS = [
    # ── 기술·미래
    {"id": "ai-jobs",    "category": "기술·미래", "topic": "AI는 일자리를 뺏는가, 아니면 새 일자리를 만드는가?"},
    {"id": "agi",        "category": "기술·미래", "topic": "AGI 개발을 일시적으로 멈춰야 하는가?"},
    {"id": "meta",       "category": "기술·미래", "topic": "AI가 인간보다 더 공정한 의사결정을 할 수 있는가?"},
    {"id": "ai-judge",   "category": "기술·미래", "topic": "AI 판사는 인간 판사를 대체할 수 있는가?"},
    {"id": "ai-create",  "category": "기술·미래", "topic": "AI가 만든 창작물에 저작권을 부여해야 하는가?"},
    # ── 경제·사회
    {"id": "ubi",        "category": "경제·사회", "topic": "기본소득(UBI)은 실현 가능하고 바람직한가?"},
    {"id": "gig",        "category": "경제·사회", "topic": "긱 이코노미는 노동자에게 자유를 주는가, 착취하는가?"},
    {"id": "wealthtax",  "category": "경제·사회", "topic": "부유세 도입은 불평등 해소에 효과적인가?"},
    # ── 환경·에너지
    {"id": "climate",    "category": "환경·에너지", "topic": "기후 위기 해결을 위해 경제 성장을 포기해야 하는가?"},
    {"id": "nuke",       "category": "환경·에너지", "topic": "원자력 발전은 탈탄소 에너지 전환의 핵심이어야 하는가?"},
    # ── 교육·학술
    {"id": "edu",        "category": "교육·학술", "topic": "대학 교육은 앞으로도 필수적인가?"},
    {"id": "ai-edu",     "category": "교육·학술", "topic": "AI 튜터는 교사를 대체할 수 있는가?"},
    {"id": "openaccess", "category": "교육·학술", "topic": "학술 논문은 모두 오픈 액세스여야 하는가?"},
    {"id": "phd-worth",  "category": "교육·학술", "topic": "현대 사회에서 박사 학위는 여전히 가치 있는가?"},
    # ── 거버넌스·정치
    {"id": "social",     "category": "거버넌스", "topic": "소셜미디어 플랫폼은 표현의 자유를 제한할 권리가 있는가?"},
    {"id": "national",   "category": "거버넌스", "topic": "민족주의는 현대 세계에서 긍정적인 힘인가?"},
    {"id": "e-vote",     "category": "거버넌스", "topic": "전자투표 시스템은 민주주의를 강화하는가?"},
    # ── 개인정보·윤리
    {"id": "data",       "category": "윤리·철학", "topic": "개인 데이터 주권은 어디까지 보장되어야 하는가?"},
    {"id": "longevity",  "category": "윤리·철학", "topic": "수명 연장 기술은 평등하게 접근 가능해야 하는가?"},
    {"id": "gene-edit",  "category": "윤리·철학", "topic": "인간 유전자 편집(생식세포 수준)은 허용되어야 하는가?"},
    # ── 업무·조직
    {"id": "remote",     "category": "업무·조직", "topic": "완전 원격근무는 사무실 근무보다 생산적인가?"},
    {"id": "4dayweek",   "category": "업무·조직", "topic": "주 4일제 근무는 생산성을 높이는가?"},
    # ── 법그룹 전용
    {"id": "legal-ai",      "category": "⚖️ 법그룹", "topic": "AI가 작성한 법률 문서는 법적 효력을 가져야 하는가?"},
    {"id": "death-penalty", "category": "⚖️ 법그룹", "topic": "사형제도는 폐지되어야 하는가?"},
    {"id": "tax-fairness",  "category": "⚖️ 법그룹", "topic": "플랫폼 기업에 대한 디지털세 부과는 정당한가?"},
    {"id": "jury-system",   "category": "⚖️ 법그룹", "topic": "배심원제는 전문 판사 재판보다 더 공정한가?"},
    {"id": "whistleblow",   "category": "⚖️ 법그룹", "topic": "내부고발자(공익신고자) 보호는 충분한가?"},
    {"id": "ai-liability",  "category": "⚖️ 법그룹", "topic": "AI 시스템의 피해에 대해 개발사는 무한 책임을 져야 하는가?"},
    # ── 기록전문가 전용
    {"id": "rec-ai",      "category": "📚 기록전문가", "topic": "전자기록 보존에서 AI의 역할은 어디까지여야 하는가?"},
    {"id": "rec-open",    "category": "📚 기록전문가", "topic": "공공기록물의 전면 공개가 민주주의를 강화하는가?"},
    {"id": "rec-privacy", "category": "📚 기록전문가", "topic": "기록관리에서 개인정보보호와 역사적 투명성은 양립 가능한가?"},
    {"id": "rec-digital", "category": "📚 기록전문가", "topic": "디지털 기록의 보존 기간은 영구여야 하는가?"},
    {"id": "rec-cloud",   "category": "📚 기록전문가", "topic": "공공기록물의 클라우드 보관은 안전한가?"},
    # ── 영구기록물관리기관 전용
    {"id": "arch-transfer", "category": "🏛️ 기록물관리기관", "topic": "기록물 이관 의무 미이행에 대한 제재를 강화해야 하는가?"},
    {"id": "arch-budget",   "category": "🏛️ 기록물관리기관", "topic": "지방 기록물관리기관의 독립적 예산 확보가 필요한가?"},
    {"id": "arch-standard", "category": "🏛️ 기록물관리기관", "topic": "기록관리 표준의 중앙 통제는 지방 자율성을 침해하는가?"},
    {"id": "arch-pres",     "category": "🏛️ 기록물관리기관", "topic": "대통령기록물 열람 제한 기간은 현행 30년이 적절한가?"},
    {"id": "arch-disaster", "category": "🏛️ 기록물관리기관", "topic": "재난·재해 시 기록물 보호를 위한 분산 보존이 의무화되어야 하는가?"},
]


@app.get("/api/presets")
def get_presets():
    return {"presets": PRESET_TOPICS}


# ─── 발언 품질 점수 ───────────────────────────────────────────────────────────

class ScoreExchangeBody(BaseModel):
    text: str
    topic: str = ""
    agent_role: str = ""

@app.post("/api/score-exchange")
async def score_exchange(body: ScoreExchangeBody):
    """발언 품질 점수 분석 (Claude Haiku — 경량)."""
    api_key = os.getenv("ANTHROPIC_API_KEY", "")
    if not api_key:
        raise HTTPException(503, "ANTHROPIC_API_KEY 미설정")

    prompt = (
        f"주제: {body.topic}\n발언자 역할: {body.agent_role}\n\n"
        f"발언:\n{body.text[:1000]}\n\n"
        "이 발언을 다음 기준으로 0-10 점수로 평가하세요. JSON만 반환:\n"
        '{"logic": 점수, "evidence": 점수, "originality": 점수, '
        '"engagement": 점수, "clarity": 점수, "brief_reason": "한 줄 평"}'
    )

    client = anthropic.Anthropic(api_key=api_key)
    loop = asyncio.get_event_loop()

    def _call():
        resp = client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=200,
            messages=[{"role": "user", "content": prompt}],
        )
        return resp.content[0].text if resp.content else "{}"

    raw = await loop.run_in_executor(None, _call)
    try:
        import json as _json
        data = _json.loads(raw.strip().replace("```json","").replace("```",""))
        total = round(sum([
            data.get("logic", 5),
            data.get("evidence", 5),
            data.get("originality", 5),
            data.get("engagement", 5),
            data.get("clarity", 5),
        ]) / 5, 1)
        data["total"] = total
        return data
    except Exception:
        return {"total": 5, "brief_reason": "분석 불가", "raw": raw[:200]}


# ─── Upload ───────────────────────────────────────────────────────────────────

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".gif", ".webp"}
TEXT_EXTS = {".txt", ".md", ".csv", ".json", ".py", ".ts", ".tsx", ".js", ".html", ".xml", ".yaml", ".toml", ".sh", ".sql"}


@app.post("/api/upload")
async def upload_file(file: UploadFile = File(...)):
    if not file.filename: raise HTTPException(400, "파일명 없음")
    file_id = str(uuid.uuid4())
    ext = Path(file.filename).suffix.lower()
    save_path = UPLOAD_DIR / f"{file_id}{ext}"
    content = await file.read()
    async with aiofiles.open(save_path, "wb") as f:
        await f.write(content)
    preview = content[:500].decode("utf-8", errors="ignore") if ext in TEXT_EXTS else ""
    return {"file_id": file_id, "filename": file.filename, "path": str(save_path),
            "type": "image" if ext in IMAGE_EXTS else "file", "size": len(content), "preview": preview}


@app.post("/api/fetch-link")
async def fetch_link(url: str = Query(...)):
    try:
        target = sec.check_fetch_url(url)      # http(s) 만 · 메타데이터 주소 차단(SSRF)
    except ValueError as e:
        raise HTTPException(400, str(e))
    try:
        async with httpx.AsyncClient(follow_redirects=True, timeout=15,
                                      headers={"User-Agent": "Mozilla/5.0"}) as c:
            r = await c.get(target); r.raise_for_status()
            text = re.sub(r'<(script|style)[^>]*>.*?</\1>', '', r.text, flags=re.DOTALL|re.IGNORECASE)
            text = re.sub(r'<[^>]+>', ' ', text)
            text = re.sub(r'\s+', ' ', text).strip()[:8000]
            title_m = re.search(r'<title[^>]*>(.*?)</title>', r.text, re.IGNORECASE|re.DOTALL)
            title = re.sub(r'\s+', ' ', title_m.group(1)).strip()[:120] if title_m else ""
            return {"url": url, "content": text, "title": title}
    except Exception as e:
        raise HTTPException(400, str(e))


# ─── WebSocket ────────────────────────────────────────────────────────────────

@app.websocket("/ws/debate")
async def debate_ws(websocket: WebSocket):
    """
    신규 토론 시작.
    config에 resume=True + session_id 포함 시 세션 재개.
    """
    origin = websocket.headers.get("origin")
    allowed, why = sec.ws_allowed(origin, websocket.headers.get("host"),
                                  websocket.client.host if websocket.client else None,
                                  websocket.headers, websocket.query_params, sec.bind_port())
    if not allowed:
        log.warning(f"[WS] 거부: {why}  origin={sec.redact(origin, 80)}")
        await websocket.close(code=1008)
        return
    await websocket.accept()
    ws_id = uuid.uuid4().hex[:6]
    log.info(f"[WS:{ws_id}] WebSocket 연결 수락")

    api_key = os.getenv("ANTHROPIC_API_KEY", "")
    if not api_key:
        log.error(f"[WS:{ws_id}] Claude 키 미설정 — 연결 종료")
        await websocket.send_json({"type": "error", "message": "ANTHROPIC_API_KEY 미설정"})
        await websocket.close()
        return
    client = anthropic.Anthropic(api_key=api_key)

    try:
        t0 = _time.time()
        raw = await websocket.receive_text()
        config = json.loads(raw)
        config.setdefault("rag_enabled", True)

        log.info(f"[WS:{ws_id}] 설정 수신  topic={config.get('topic','')[:30]!r}"
                 f"  rounds={config.get('rounds',3)}"
                 f"  council={len(config.get('council_ids',[]))}"
                 f"  sec={len(config.get('secretary_ids',[]))}"
                 f"  streaming={config.get('streaming',True)}"
                 f"  rag={config.get('rag_enabled',True)}"
                 f"  resume={config.get('resume',False)}")

        # ── 세션 재개 모드 ─────────────────────────────────────────────────
        resume = config.get("resume", False)
        if resume:
            session_id = config.get("session_id", "")
            log.info(f"[WS:{ws_id}] 세션 재개 요청  sid={session_id[:8]}")
            if not session_id:
                log.error(f"[WS:{ws_id}] 재개 실패 — session_id 없음")
                await websocket.send_json({"type":"error","message":"재개할 session_id 없음"})
                return
            existing = database.load_session(session_id)
            if not existing:
                log.error(f"[WS:{ws_id}] 재개 실패 — 세션 없음 sid={session_id[:8]}")
                await websocket.send_json({"type":"error","message":"세션을 찾을 수 없음"})
                return
            # checkpoint에서 config 복원 (원래 설정 유지)
            checkpoint = database.load_checkpoint(session_id)
            if checkpoint:
                config = {**checkpoint["config"], **{k:v for k,v in config.items()
                          if k not in ("resume","session_id")}}
                log.info(f"[WS:{ws_id}] 체크포인트 복원  completed={checkpoint.get('completed_rounds')}")
            config["topic"] = existing["topic"]
            session = {
                "id": session_id, "topic": existing["topic"],
                "rounds": [], "sec_responses": [],
                "created_at": existing.get("created_at",""),
                "config": config,
            }
        else:
            # ── 신규 세션 ────────────────────────────────────────────────────
            if tpl_id := config.get("template_id"):
                database.increment_template_use(tpl_id)
                log.info(f"[WS:{ws_id}] 템플릿 사용  tpl={tpl_id}")
            session_id = str(uuid.uuid4())
            log.info(f"[WS:{ws_id}] 신규 세션 생성  sid={session_id[:8]}")
            session = {
                "id": session_id, "topic": config.get("topic",""),
                "rounds": [], "sec_responses": [],
                "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "config": config,
            }

        _active_sessions[session_id] = session
        log.info(f"[WS:{ws_id}] 토론 엔진 시작  sid={session_id[:8]}  설정수신={int((_time.time()-t0)*1000)}ms")
        await run_debate_session(config=config, session=session, websocket=websocket,
                                 client=client, sessions_dir=SESSIONS_DIR, resume=resume)
        log.info(f"[WS:{ws_id}] 토론 정상 완료  sid={session_id[:8]}  총={int((_time.time()-t0)*1000)}ms")

    except WebSocketDisconnect:
        log.warning(f"[WS:{ws_id}] 클라이언트 연결 끊김 (WebSocketDisconnect)")
    except Exception as e:
        import traceback
        log.error(f"[WS:{ws_id}] 예외 발생  {type(e).__name__}: {e}")
        log.error(traceback.format_exc())
        try: await websocket.send_json({"type": "error", "message": str(e)})
        except Exception: pass


@app.get("/api/sessions/interrupted")
def interrupted_sessions_ep():
    """비정상 종료된 세션 목록 (재개 가능)."""
    return {"sessions": database.list_interrupted_sessions()}


@app.get("/api/sessions/{session_id}/checkpoint")
def get_checkpoint_ep(session_id: str):
    """세션 체크포인트 조회."""
    cp = database.load_checkpoint(session_id)
    return {"checkpoint": cp}


# ─── Pipeline / RAG / Observability ─────────────────────────────────────────

class IngestTextBody(BaseModel):
    text: str
    title: str = "직접 입력"


@app.post("/api/pipeline/ingest-file")
async def ingest_file_ep(file: UploadFile = File(...)):
    """파일 업로드 → 청킹 → FTS5 인덱스 저장."""
    content = await file.read()
    ext = Path(file.filename or "f.txt").suffix.lower()
    save_path = UPLOAD_DIR / f"pipe_{uuid.uuid4().hex[:8]}{ext}"
    async with aiofiles.open(save_path, "wb") as f:
        await f.write(content)

    result = pipeline_module.ingest_document(
        filename=file.filename or "upload",
        path=str(save_path),
    )
    return result


@app.post("/api/pipeline/ingest-text")
async def ingest_text_ep(body: IngestTextBody):
    """웹링크 내용이나 직접 텍스트를 인덱스에 추가."""
    return pipeline_module.ingest_text(body.text, body.title)


@app.get("/api/pipeline/documents")
def list_docs_ep():
    """인덱싱된 문서 목록 + 파이프라인 실행 이력."""
    docs = pipeline_module.list_documents()
    runs = database.list_pipeline_runs(limit=20)
    total_chunks = sum(d.get("total_chunks", 0) for d in docs)
    return {
        "documents": docs,
        "total_chunks": total_chunks,
        "pipeline_runs": runs,
        "search_engine": "SQLite FTS5 (BM25)",
        "tradeoff": (
            "현재 검색 엔진: BM25 키워드 매칭. "
            "의미적 유사도 필요 시 Vector DB(chromadb)로 교체 권장. "
            "한국어 동의어(예: '자동차'↔'차량')는 매칭 안 됨."
        ),
    }


@app.delete("/api/pipeline/documents/{doc_id}")
def delete_doc_ep(doc_id: str):
    if not pipeline_module.delete_document(doc_id):
        raise HTTPException(404, "문서 없음")
    return {"deleted": doc_id}


@app.get("/api/pipeline/search")
def search_ep(q: str = Query(..., description="검색 키워드"), top_k: int = 5):
    """
    RAG 검색 미리보기 — 토론 시작 전 어떤 청크가 주입될지 확인.
    TRADEOFF: BM25 = 키워드 매칭. 유사어 검색 안 됨.
    """
    chunks = rag_module.rag_query(q)[:top_k]
    return {
        "query": q,
        "results": chunks,
        "count": len(chunks),
        "engine": "BM25/FTS5",
        "limitation": "키워드 정확 매칭만 수행. 의미적 유사도 없음.",
    }


# ─── Observability ────────────────────────────────────────────────────────────

@app.get("/api/observability/sessions/{session_id}")
def get_obs_summary(session_id: str):
    """세션 전체 데이터 흐름 요약 (RAG 기여율, 환각 위험, 비용 분석)."""
    return obs_module.get_session_observability_summary(session_id)


@app.get("/api/observability/sessions/{session_id}/traces")
def get_obs_traces(session_id: str):
    """에이전트별 발언 trace (어떤 청크를 참조했는지)."""
    traces = obs_module.get_session_traces(session_id)
    return {"session_id": session_id, "traces": traces, "count": len(traces)}


@app.post("/api/observability/purge")
def purge_traces_ep(days: int = 30):
    """오래된 trace 정리. TRADEOFF: 삭제 후 복구 불가."""
    deleted = database.purge_old_traces(days)
    return {"deleted_rows": deleted, "older_than_days": days}




# ─── Scoring ──────────────────────────────────────────────────────────────────

@app.post("/api/sessions/{session_id}/score")
async def score_session_ep(session_id: str):
    """세션 전체 발언 자동 채점 (claude-haiku). 배경: 발언당 ~$0.0024."""
    session = database.load_session(session_id)
    if not session:
        raise HTTPException(404, "세션 없음")
    from agents import get_agent_by_id
    exchanges = []
    for rnd in session.get("rounds", []):
        for ex in rnd.get("exchanges", []):
            ag = get_agent_by_id(ex["agent_id"]) or {}
            exchanges.append({
                "agent_id": ex["agent_id"],
                "agent_name": ag.get("name", ""),
                "agent_role": ag.get("role", ""),
                "text": ex.get("text", ""),
                "round": rnd["num"],
            })
    if not exchanges:
        raise HTTPException(400, "채점할 발언 없음")
    results = await scorer_module.score_session(
        client=anthropic_client, session_id=session_id,
        topic=session["topic"], exchanges=exchanges,
    )
    return {"scored": len(results), "scores": results}


@app.get("/api/sessions/{session_id}/scores")
def get_scores_ep(session_id: str):
    scores = scorer_module.load_scores(session_id)
    leaderboard = scorer_module.get_score_leaderboard(session_id)
    return {"scores": scores, "leaderboard": leaderboard}


# ─── Stance Tracking ──────────────────────────────────────────────────────────

@app.post("/api/sessions/{session_id}/stance")
async def track_stance_ep(session_id: str):
    """세션 전체 입장 변화 추적 (claude-haiku)."""
    session = database.load_session(session_id)
    if not session:
        raise HTTPException(404, "세션 없음")
    from agents import get_agent_by_id
    by_round: dict[int, list] = {}
    for rnd in session.get("rounds", []):
        ag_exs = []
        for ex in rnd.get("exchanges", []):
            ag = get_agent_by_id(ex["agent_id"]) or {}
            ag_exs.append({
                "agent_id": ex["agent_id"],
                "agent_name": ag.get("name", ""),
                "text": ex.get("text", ""),
            })
        if ag_exs:
            by_round[rnd["num"]] = ag_exs
    if not by_round:
        raise HTTPException(400, "발언 없음")
    results = await stance_module.track_session_stances(
        client=anthropic_client, session_id=session_id,
        topic=session["topic"],
        exchanges_by_round=list(by_round.values()),
    )
    return {"tracked": sum(len(v) for v in results.values()), "agents": len(results)}


@app.get("/api/sessions/{session_id}/stances")
def get_stances_ep(session_id: str):
    return stance_module.get_stance_summary(session_id)



# ─── 웹훅 설정 ────────────────────────────────────────────────────────────────

class WebhookSettingBody(BaseModel):
    url:        str
    enabled:    bool = True
    events:     list[str] = ["debate_done"]  # debate_done | round_end | session_error
    secret:     str = ""

def _get_webhook_db():
    with database.db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS webhook_settings (
                id      INTEGER PRIMARY KEY AUTOINCREMENT,
                url     TEXT NOT NULL,
                enabled INTEGER DEFAULT 1,
                events  TEXT DEFAULT '["debate_done"]',
                secret  TEXT DEFAULT '',
                created_at TEXT DEFAULT (datetime('now'))
            )
        """)
    return database.db

@app.get("/api/webhooks")
def list_webhooks():
    """등록된 웹훅 목록."""
    _get_webhook_db()
    with database.db() as conn:
        rows = conn.execute("SELECT * FROM webhook_settings ORDER BY id").fetchall()
    import json as _json
    return {"webhooks": [{"id":r["id"],"url":r["url"],"enabled":bool(r["enabled"]),
                          "events":_json.loads(r["events"]),"has_secret":bool(r["secret"])} for r in rows]}

@app.post("/api/webhooks")
def add_webhook(body: WebhookSettingBody):
    """웹훅 추가."""
    _get_webhook_db()
    import json as _json
    with database.db() as conn:
        conn.execute(
            "INSERT INTO webhook_settings (url, enabled, events, secret) VALUES (?,?,?,?)",
            (body.url, int(body.enabled), _json.dumps(body.events), body.secret)
        )
    return {"ok": True}

@app.delete("/api/webhooks/{webhook_id}")
def delete_webhook(webhook_id: int):
    """웹훅 삭제."""
    with database.db() as conn:
        conn.execute("DELETE FROM webhook_settings WHERE id=?", (webhook_id,))
    return {"ok": True}

async def fire_webhooks(event: str, payload: dict):
    """이벤트 발생 시 등록된 웹훅 URL에 POST 전송."""
    _get_webhook_db()
    import json as _json, hashlib, hmac
    with database.db() as conn:
        rows = conn.execute(
            "SELECT * FROM webhook_settings WHERE enabled=1"
        ).fetchall()

    body_str = _json.dumps({"event": event, **payload}, ensure_ascii=False)
    import httpx

    for row in rows:
        try:
            events = _json.loads(row["events"])
            if event not in events:
                continue
            headers = {"Content-Type": "application/json"}
            if row["secret"]:
                sig = hmac.new(row["secret"].encode(), body_str.encode(), hashlib.sha256).hexdigest()
                headers["X-Webhook-Signature"] = f"sha256={sig}"
            async with httpx.AsyncClient(timeout=5.0) as client:
                await client.post(row["url"], content=body_str, headers=headers)
        except Exception as e:
            log.warning(f"[webhook] {row['url']} 전송 실패: {e}")


# ─── Debate Summary ───────────────────────────────────────────────────────────

@app.post("/api/sessions/{session_id}/summarize")
async def summarize_ep(session_id: str):
    """토론 완료 후 합의점·쟁점·결론 자동 생성."""
    session = database.load_session(session_id)
    if not session:
        raise HTTPException(404, "세션 없음")
    result = await summary_module.generate_summary(
        client=anthropic_client, session_id=session_id,
        topic=session["topic"], session=session,
    )
    return result


@app.get("/api/sessions/{session_id}/summary")
def get_summary_ep(session_id: str):
    s = summary_module.load_summary(session_id)
    if not s:
        raise HTTPException(404, "요약 없음 — /summarize 먼저 호출")
    return s


@app.post("/api/sessions/{session_id}/final-verdict")
async def final_verdict_ep(session_id: str):
    """AI 중재자의 최종 판정 — 객관적 승자·핵심 발견·교훈."""
    api_key = os.getenv("ANTHROPIC_API_KEY", "")
    if not api_key:
        raise HTTPException(503, "ANTHROPIC_API_KEY 미설정")

    session = database.load_session(session_id)
    if not session:
        raise HTTPException(404, "세션 없음")

    exchanges = database.load_exchanges(session_id)
    if not exchanges:
        raise HTTPException(400, "발언 데이터 없음")

    # 전체 발언 요약
    lines = []
    for ex in exchanges[:80]:
        agent = next((a for a in ALL_AGENTS if a["id"] == ex["agent_id"]), None)
        name = agent["name"] if agent else f"에이전트{ex['agent_id']}"
        lines.append(f"[{name}] {ex['text'][:300]}")

    debate_text = "\n".join(lines)

    prompt = f"""다음 토론을 완전히 중립적인 심판 입장에서 판정하세요.

주제: {session['topic']}

토론 내용:
{debate_text}

JSON만 반환하세요:
{{
  "winner": "가장 논리적이고 설득력 있었던 참여자 이름 (없으면 '무승부')",
  "winner_reason": "선정 이유 2문장",
  "mvp_argument": "토론 전체에서 가장 강력했던 단일 주장 (이름 + 주장 요약)",
  "biggest_fallacy": "가장 큰 논리적 오류 (이름 + 오류 설명)",
  "key_discovery": "이 토론을 통해 새롭게 발견된 통찰",
  "lesson": "이 주제에서 우리가 배운 가장 중요한 교훈",
  "debate_quality": 0에서 10 사이 점수,
  "quality_reason": "토론 품질 평가 이유"
}}"""

    client = anthropic.Anthropic(api_key=api_key)
    msg = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=800,
        messages=[{"role": "user", "content": prompt}],
    )
    import json as _json
    try:
        text = msg.content[0].text.strip().replace("```json", "").replace("```", "")
        data = _json.loads(text)
        data["session_id"] = session_id
        data["topic"] = session["topic"]
        return data
    except Exception:
        return {"raw": msg.content[0].text, "session_id": session_id}


@app.get("/api/sessions/{session_id}/interaction-network")
def interaction_network_ep(session_id: str):
    """에이전트 간 상호작용 네트워크 — 누가 누구를 얼마나 언급/반박했나."""
    exchanges = database.load_exchanges(session_id)
    if not exchanges:
        return {"nodes": [], "edges": []}

    # 에이전트 목록
    agent_ids = list({ex["agent_id"] for ex in exchanges})
    nodes = []
    for aid in agent_ids:
        agent = next((a for a in ALL_AGENTS if a["id"] == aid), None)
        if agent:
            ex_count = sum(1 for ex in exchanges if ex["agent_id"] == aid)
            nodes.append({
                "id": aid,
                "name": agent.get("name_ko", agent["name"]),
                "emoji": agent["emoji"],
                "color": agent["color"],
                "exchanges": ex_count,
            })

    # 에이전트 이름 → id 맵핑
    name_to_id = {}
    for agent in ALL_AGENTS:
        name_to_id[agent["name"].lower()] = agent["id"]
        if agent.get("name_ko"):
            name_to_id[agent["name_ko"].lower()] = agent["id"]

    # 발언 내에서 다른 에이전트 이름 언급 감지
    edges: dict[str, int] = {}
    for ex in exchanges:
        text_lower = ex["text"].lower()
        for name, target_id in name_to_id.items():
            if target_id != ex["agent_id"] and name in text_lower:
                key = f"{ex['agent_id']}->{target_id}"
                edges[key] = edges.get(key, 0) + 1

    return {
        "nodes": nodes,
        "edges": [
            {"source": int(k.split("->")[0]), "target": int(k.split("->")[1]), "weight": v}
            for k, v in edges.items() if v > 0
        ],
    }



@app.post("/api/sessions/{session_id}/retrospective")
async def retrospective_ep(session_id: str):
    """토론 회고 — 핵심 논점·합의·시사점·후속 질문 AI 분석."""
    api_key = os.getenv("ANTHROPIC_API_KEY", "")
    if not api_key:
        raise HTTPException(503, "ANTHROPIC_API_KEY 미설정")

    session = database.load_session(session_id)
    if not session:
        raise HTTPException(404, "세션 없음")

    # 발언 로드
    exchanges = database.load_exchanges(session_id)
    if not exchanges:
        raise HTTPException(400, "발언 데이터 없음")

    # 발언 텍스트 구성
    lines = []
    for ex in exchanges[:60]:  # 최대 60개
        agent = next((a for a in ALL_AGENTS if a["id"] == ex["agent_id"]), None)
        name = agent["name"] if agent else f"에이전트{ex['agent_id']}"
        lines.append(f"[{name}] {ex['text'][:200]}")
    debate_text = "\n".join(lines)

    prompt = f"""다음 토론을 분석하여 회고 보고서를 작성하세요.

주제: {session['topic']}

토론 내용:
{debate_text}

아래 JSON 형식으로만 응답하세요 (설명 없이):
{{
  "key_arguments": ["핵심 논점 1", "핵심 논점 2", "핵심 논점 3"],
  "consensus": "합의된 점 또는 공통 인식",
  "main_conflict": "핵심 대립점",
  "strongest_point": "가장 설득력 있었던 주장",
  "blind_spots": "토론에서 놓친 관점이나 쟁점",
  "implications": "이 토론의 실천적 시사점",
  "followup_questions": ["후속 토론 주제 1", "후속 토론 주제 2"]
}}"""

    client = anthropic.Anthropic(api_key=api_key)
    msg = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=1000,
        messages=[{"role": "user", "content": prompt}],
    )
    import json as _json
    try:
        text = msg.content[0].text.strip().replace("```json", "").replace("```", "")
        data = _json.loads(text)
        data["session_id"] = session_id
        data["topic"] = session["topic"]
        data["exchange_count"] = len(exchanges)
        return data
    except Exception:
        return {"raw": msg.content[0].text, "session_id": session_id}


# ─── Batch Queue ──────────────────────────────────────────────────────────────

class QueueEnqueueBody(BaseModel):
    topic: str
    council_ids: list[int] = []
    secretary_ids: list[int] = []
    rounds: int = 3
    rag_enabled: bool = True
    auto_score: bool = True
    auto_stance: bool = True
    auto_summary: bool = True
    priority: int = 0
    label: str = ""


@app.post("/api/queue")
def enqueue_ep(body: QueueEnqueueBody):
    """배치 토론 큐에 추가."""
    job_id = queue_manager.enqueue(**body.model_dump())
    return {"job_id": job_id, "status": "pending"}


@app.get("/api/queue")
def list_queue_ep():
    items = queue_manager.list_queue()
    running = queue_runner.current_job_id
    return {"items": items, "runner_active": queue_runner.is_running, "current_job": running}


@app.get("/api/queue/{job_id}")
def get_queue_item_ep(job_id: str):
    item = queue_manager.get_queue_item(job_id)
    if not item:
        raise HTTPException(404, "없음")
    return item


@app.delete("/api/queue/{job_id}")
def cancel_queue_ep(job_id: str):
    if queue_manager.cancel_queue_item(job_id):
        return {"cancelled": job_id}
    ok = queue_manager.delete_queue_item(job_id)
    return {"deleted": job_id, "ok": ok}



# ─── LLM 프로바이더 설정 ──────────────────────────────────────────────────────

class ProviderSettingBody(BaseModel):
    provider:    str
    model:       str
    api_key:     str = ""
    temperature: float = 0.9
    max_tokens:  int = 4096

@app.get("/api/llm/providers")
def get_providers():
    """지원 프로바이더 및 모델 목록 (내장 + 커스텀)."""
    return {"providers": llm_router.get_all_providers()}

@app.get("/api/llm/settings")
def get_llm_settings():
    """현재 저장된 프로바이더 설정 목록."""
    rows = llm_router.list_provider_settings()
    # API 키는 마스킹해서 반환
    for r in rows:
        if r.get("api_key_enc"):
            r["has_api_key"] = True
        r.pop("api_key_enc", None)
    return {"settings": rows}

@app.put("/api/llm/settings/{scope:path}")
def save_llm_setting(scope: str, body: ProviderSettingBody):
    """
    프로바이더 설정 저장.
    scope 예시: 'global' | 'group:council' | 'agent:1'
    """
    llm_router.save_provider_setting(
        scope=scope,
        provider=body.provider,
        model=body.model,
        api_key=body.api_key,
        temperature=body.temperature,
        max_tokens=body.max_tokens,
    )
    return {"ok": True, "scope": scope}

@app.delete("/api/llm/settings/{scope:path}")
def delete_llm_setting(scope: str):
    """프로바이더 설정 삭제 (해당 스코프를 상위 설정으로 폴백)."""
    llm_router.delete_provider_setting(scope)
    return {"ok": True}

@app.get("/api/llm/resolve")
def resolve_llm(agent_id: int | None = None, group_key: str | None = None):
    """특정 에이전트/그룹에 적용될 프로바이더를 미리 확인."""
    cfg = llm_router.resolve_provider(agent_id, group_key)
    cfg.pop("api_key", None)  # 키 마스킹
    return cfg

@app.post("/api/llm/test")
async def test_llm_connection(body: ProviderSettingBody):
    """API 키 연결 테스트 — 짧은 메시지를 실제로 전송."""
    import os as _os
    # 임시로 body의 api_key를 환경에 적용
    env_key = llm_router.PROVIDERS.get(body.provider, {}).get("env_key", "")
    original = _os.environ.get(env_key, "")
    if body.api_key:
        _os.environ[env_key] = body.api_key
    try:
        text, inp, out = await llm_router.call_llm(
            system="당신은 짧게 응답하는 어시스턴트입니다.",
            user_content='안녕하세요. "연결 성공"이라고만 응답하세요.',
            max_tokens=50,
        )
        # 프로바이더를 직접 지정해서 테스트
        if body.provider == "anthropic":
            text, inp, out = await llm_router._call_anthropic(
                body.api_key or _os.getenv("ANTHROPIC_API_KEY",""),
                body.model, "당신은 짧게 응답합니다.",
                "안녕. '연결 성공'이라고만.", 50, 0.5, None)
        elif body.provider == "openai":
            text, inp, out = await llm_router._call_openai(
                body.api_key, body.model, "당신은 짧게 응답합니다.",
                "안녕. '연결 성공'이라고만.", 50, 0.5, None)
        elif body.provider == "gemini":
            text, inp, out = await llm_router._call_gemini(
                body.api_key, body.model, "당신은 짧게 응답합니다.",
                "안녕. '연결 성공'이라고만.", 50, 0.5, None)
        elif body.provider == "grok":
            text, inp, out = await llm_router._call_grok(
                body.api_key, body.model, "당신은 짧게 응답합니다.",
                "안녕. '연결 성공'이라고만.", 50, 0.5, None)
        return {"ok": True, "response": text[:200], "tokens": {"in": inp, "out": out}}
    except Exception as e:
        # 제공자 오류 문장에 키가 섞여 나오는 경우가 있어 가리고 길이를 줄인다
        return {"ok": False, "error": sec.redact(e)}
    finally:
        if original:
            _os.environ[env_key] = original
        elif env_key in _os.environ and body.api_key:
            del _os.environ[env_key]


class CustomProviderBody(BaseModel):
    key:           str
    name:          str
    emoji:         str = "🔧"
    base_url:      str
    api_type:      str = "openai"
    models:        list = []
    default_model: str = ""
    env_key:       str = ""

@app.get("/api/llm/custom-providers")
def list_custom_providers():
    """커스텀 프로바이더 목록."""
    return {"providers": llm_router.list_custom_providers()}

@app.put("/api/llm/custom-providers/{key}")
def save_custom_provider(key: str, body: CustomProviderBody):
    """커스텀 프로바이더 저장/수정."""
    llm_router.save_custom_provider(
        key=key, name=body.name, emoji=body.emoji,
        base_url=body.base_url, api_type=body.api_type,
        models=body.models, default_model=body.default_model,
        env_key=body.env_key,
    )
    return {"ok": True, "key": key}

@app.delete("/api/llm/custom-providers/{key}")
def delete_custom_provider(key: str):
    """커스텀 프로바이더 삭제."""
    llm_router.delete_custom_provider(key)
    return {"ok": True}


# ─── Debate Modes ──────────────────────────────────────────────────────────────

@app.get("/api/debate-modes")
def get_debate_modes():
    """사용 가능한 토론 모드 목록."""
    from debate import DEBATE_MODES
    return {"modes": [
        {"key": k, **v} for k, v in DEBATE_MODES.items()
    ]}


# ─── 에이전트 전체 순위 (누적) ──────────────────────────────────────────────────

@app.get("/api/analytics/agent-leaderboard")
def agent_leaderboard(limit: int = 20):
    """전체 세션 누적 에이전트 순위 (발언 수·세션 수·평균 길이 기준)."""
    with database.db() as conn:
        rows = conn.execute("""
            SELECT
                e.agent_id,
                COUNT(*) AS exchange_count,
                COUNT(DISTINCT e.session_id) AS session_count,
                AVG(LENGTH(e.text)) AS avg_length,
                SUM(LENGTH(e.text)) AS total_chars,
                MAX(LENGTH(e.text)) AS max_length
            FROM exchanges e
            GROUP BY e.agent_id
            ORDER BY exchange_count DESC
            LIMIT ?
        """, (limit,)).fetchall()

    result = []
    for r in rows:
        agent = next((a for a in ALL_AGENTS if a["id"] == r["agent_id"]), None)
        if not agent:
            continue
        result.append({
            "rank": len(result) + 1,
            "agent_id": r["agent_id"],
            "name": agent.get("name", ""),
            "name_ko": agent.get("name_ko", ""),
            "emoji": agent.get("emoji", "🤖"),
            "color": agent.get("color", "#7d8590"),
            "role": agent.get("role", ""),
            "group": agent.get("group", "council"),
            "exchange_count": r["exchange_count"],
            "session_count": r["session_count"],
            "avg_length": round(r["avg_length"] or 0),
            "total_chars": r["total_chars"] or 0,
            "max_length": r["max_length"] or 0,
        })

    return {"leaderboard": result, "total_agents": len(result)}


# ─── Analytics ────────────────────────────────────────────────────────────────

@app.get("/api/analytics/global")
def global_stats_ep():
    """전체 시스템 통계 (에이전트 성과, 비용 트렌드, 큐 효율)."""
    return analytics_module.get_global_stats()


@app.get("/api/analytics/topic-keywords")
def topic_keywords_ep(limit: int = 20):
    """전체 세션 주제에서 자주 등장한 키워드."""
    return {"keywords": analytics_module.get_topic_keywords(limit)}


@app.get("/api/analytics/agent-groups")
def agent_group_stats():
    """그룹별 에이전트 토론 참여 통계."""
    from agents import ALL_AGENTS, AGENT_GROUP_META
    # 에이전트별 발언 수 집계
    with database.db() as conn:
        rows = conn.execute("""
            SELECT agent_id, COUNT(*) as exchange_count,
                   COUNT(DISTINCT session_id) as session_count
            FROM exchanges
            GROUP BY agent_id
        """).fetchall()
    counts = {r["agent_id"]: dict(r) for r in rows}

    # 그룹별 집계
    group_stats: dict = {}
    for a in ALL_AGENTS:
        gk = a["group"]
        if gk == "secretary":
            continue
        gm = AGENT_GROUP_META.get(gk, {})
        if gk not in group_stats:
            group_stats[gk] = {
                "key": gk,
                "label": gm.get("label", gk),
                "emoji": gm.get("emoji", "⬡"),
                "color": gm.get("color", "#7d8590"),
                "total_agents": 0,
                "total_exchanges": 0,
                "total_sessions": 0,
                "agents": [],
            }
        c = counts.get(a["id"], {})
        group_stats[gk]["total_agents"] += 1
        group_stats[gk]["total_exchanges"] += c.get("exchange_count", 0)
        group_stats[gk]["total_sessions"] += c.get("session_count", 0)
        group_stats[gk]["agents"].append({
            "id": a["id"],
            "name": a["name"],
            "name_ko": a.get("name_ko", ""),
            "emoji": a["emoji"],
            "color": a["color"],
            "role": a["role"],
            "exchanges": c.get("exchange_count", 0),
            "sessions": c.get("session_count", 0),
        })

    # 에이전트별 내림차순 정렬
    for gs in group_stats.values():
        gs["agents"].sort(key=lambda x: -x["exchanges"])

    return {"groups": sorted(group_stats.values(), key=lambda x: -x["total_exchanges"])}


@app.get("/api/analytics/activity-heatmap")
def activity_heatmap():
    """요일(0=월~6=일) × 시간대(0~23) 토론 활동 히트맵."""
    with database.db() as conn:
        rows = conn.execute("""
            SELECT
                CAST(strftime('%w', created_at) AS INTEGER) AS dow,
                CAST(strftime('%H', created_at) AS INTEGER) AS hour,
                COUNT(*) AS cnt
            FROM exchanges
            WHERE created_at IS NOT NULL AND created_at != ''
            GROUP BY dow, hour
        """).fetchall()

    # 0(일)~6(토) → 월~일 순으로 변환 (strftime %w: 0=일요일)
    grid: dict = {}
    for r in rows:
        dow = (r["dow"] + 6) % 7   # 0=월요일
        hour = r["hour"]
        grid[f"{dow}-{hour}"] = r["cnt"]

    max_cnt = max(grid.values(), default=1)
    return {
        "grid": grid,          # {"0-9": 12, "1-14": 5, ...}
        "max_count": max_cnt,
        "days": ["월", "화", "수", "목", "금", "토", "일"],
    }



@app.get("/api/sessions/{session_id}/keywords")
def session_keywords_ep(session_id: str, top_k: int = 20):
    """세션 발언 TF-IDF 키워드 추출 + 공동 출현 분석."""
    return keywords_module.get_session_keywords(session_id, top_k=top_k)


@app.get("/api/sessions/{session_id}/round-digests")
def round_digests_ep(session_id: str):
    """라운드별 압축 digest 목록."""
    return {"session_id": session_id, "digests": database.load_round_digests(session_id)}


@app.get("/api/sessions/{session_id}/participation")
def participation_ep(session_id: str):
    """swap/opt-in/out 참여 이벤트 목록."""
    return {"session_id": session_id, "events": database.load_participation_events(session_id)}


@app.get("/api/sessions/{session_id}/mention-network")
def mention_network_ep(session_id: str):
    """에이전트간 멘션 네트워크 (노드 + 엣지)."""
    return keywords_module.get_mention_network(session_id)


# ─── Compare ──────────────────────────────────────────────────────────────────

@app.get("/api/compare")
def compare_ep(ids: str = Query(..., description="쉼표 구분 session_id 목록")):
    """
    여러 세션 비교 — 비용, 채점, 키워드 유사도, 효율성 랭킹.
    ?ids=sess1,sess2,sess3
    """
    session_ids = [s.strip() for s in ids.split(",") if s.strip()]
    return compare_module.compare_sessions(session_ids)

# ─── Sessions ─────────────────────────────────────────────────────────────────

@app.get("/api/sessions")
def list_sessions(limit: int = 50, offset: int = 0, search: str = "",
                  tag: str = "", full_text: bool = False):
    sessions = database.list_sessions_meta(limit=limit, offset=offset)
    if search:
        q = search.lower()
        if full_text:
            # 발언 내용까지 검색
            matched_ids = set()
            with database.db() as conn:
                rows = conn.execute(
                    "SELECT DISTINCT session_id FROM exchanges WHERE LOWER(text) LIKE ?",
                    (f"%{q}%",)
                ).fetchall()
            matched_ids = {r["session_id"] for r in rows}
            sessions = [s for s in sessions if q in s["topic"].lower() or s["id"] in matched_ids]
        else:
            sessions = [s for s in sessions if q in s["topic"].lower()]
    if tag:
        tagged_ids = set(database.list_sessions_by_tag(tag))
        sessions = [s for s in sessions if s["id"] in tagged_ids]
    for s in sessions:
        s["tags"] = database.get_session_tags(s["id"])
    return {"sessions": sessions, "total": len(sessions)}


@app.get("/api/sessions/{session_id}")
def get_session(session_id: str):
    if session_id in _active_sessions: return _active_sessions[session_id]
    sess = database.load_session(session_id)
    if not sess: raise HTTPException(404, "세션 없음")
    return sess


@app.delete("/api/sessions/{session_id}")
def del_session(session_id: str):
    if not database.delete_session(session_id): raise HTTPException(404, "세션 없음")
    _active_sessions.pop(session_id, None)
    return {"success": True}


# ─── Export ───────────────────────────────────────────────────────────────────

def _sess(sid):
    if sid in _active_sessions: return _active_sessions[sid]
    s = database.load_session(sid)
    if not s: raise HTTPException(404, "세션 없음")
    return s


@app.get("/api/sessions/{session_id}/export/html")
def export_html_ep(session_id: str):
    sess = _sess(session_id)
    # 요약이 있으면 세션에 포함
    summ = summary_module.load_summary(session_id)
    if summ:
        sess = {**sess, "summary": summ}
    html = export_html(sess)
    return Response(html.encode(), media_type="text/html",
                    headers={"Content-Disposition": f'attachment; filename="council-{session_id[:8]}.html"'})


@app.get("/api/sessions/{session_id}/export/md")
def export_md_ep(session_id: str):
    buf = BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for fname, content in export_md_files(_sess(session_id)):
            zf.writestr(fname, content.encode("utf-8"))
    buf.seek(0)
    return StreamingResponse(buf, media_type="application/zip",
                              headers={"Content-Disposition": f'attachment; filename="council-{session_id[:8]}-speeches.zip"'})


@app.get("/api/sessions/{session_id}/export/json")
def export_json_ep(session_id: str):
    return Response(json.dumps(_sess(session_id), ensure_ascii=False, indent=2).encode(),
                    media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="council-{session_id[:8]}.json"'})


@app.get("/api/sessions/{session_id}/export/exchange")
def export_exchange_ep(session_id: str, agent_id: int, round_num: int):
    sess = _sess(session_id)
    agent = next((a for a in ALL_AGENTS if a["id"] == agent_id), None)
    if not agent: raise HTTPException(404, "에이전트 없음")
    text = None; round_label = "간사 처리"
    if round_num == -1:
        for resp in sess.get("sec_responses", []):
            if resp["agent_id"] == agent_id: text = resp["text"]; break
    else:
        for rnd in sess.get("rounds", []):
            if rnd["num"] == round_num:
                round_label = rnd["label"]
                for ex in rnd.get("exchanges", []):
                    if ex["agent_id"] == agent_id: text = ex["text"]; break
                break
    if text is None: raise HTTPException(404, "발언 없음")
    md = (f"# {agent['emoji']} {agent['name']} ({agent['role']})\n\n"
          f"| 항목 | 내용 |\n|------|------|\n"
          f"| **주제** | {sess.get('topic','')} |\n"
          f"| **라운드** | {round_label} |\n"
          f"| **일시** | {sess.get('created_at','')} |\n\n---\n\n{text}\n\n---\n*⬡ Council Hub 오픈크루*\n")
    fname_md = f"{agent['name']}-{round_label}.md"
    return Response(md.encode("utf-8"), media_type="text/markdown",
                    headers={"Content-Disposition": f'attachment; filename="{fname_md}"'})


frontend_dist = Path("../frontend/dist")
if frontend_dist.exists():
    app.mount("/", StaticFiles(directory=str(frontend_dist), html=True), name="frontend")

if __name__ == "__main__":
    import uvicorn, threading, webbrowser, time

    port = sec.bind_port()
    host = sec.bind_host()          # 기본 127.0.0.1 — 원격은 HOST=0.0.0.0 + COUNCIL_API_TOKEN
    url  = f"http://localhost:{port}"

    # 원격 바인딩인데 토큰이 없으면 여기서 멈춘다(fail-closed). 안내는 security.startup_report
    sec.startup_report(host, port)

    def _open_browser():
        time.sleep(1.5)   # 서버 준비 대기
        webbrowser.open(url)

    threading.Thread(target=_open_browser, daemon=True).start()
    print(f"\n  ⬡ Council Hub → {url}\n")
    # access_log=False — 원격 토큰이 ?token= 으로 한 번 주소에 실리므로 uvicorn 접속 로그에 남기지 않는다.
    # 요청 기록은 _ReqLog 미들웨어가 경로·상태·응답시간만 남긴다.
    uvicorn.run(app, host=host, port=port, reload=False, access_log=False)
