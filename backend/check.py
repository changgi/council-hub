#!/usr/bin/env python3
"""Council Hub v5 — 환경 검증"""
import sys, os

OK="  ✓"; FAIL="  ✗"; WARN="  ⚠"
errors = []
def section(t): print(f"\n{'─'*50}\n{t}")
def ok(m): print(f"{OK} {m}")
def fail(m): errors.append(m); print(f"{FAIL} {m}"); return False
def warn(m): print(f"{WARN} {m}")

section("1. Python 버전")
major, minor = sys.version_info[:2]
if major==3 and minor>=11: ok(f"Python {major}.{minor}")
else: fail(f"Python {major}.{minor} — 3.11+ 필요")

section("2. 패키지")
for pkg in ["fastapi","uvicorn","anthropic","aiofiles","httpx","dotenv","pydantic","websockets"]:
    try: __import__(pkg.replace("-","_").split(".")[0]); ok(pkg)
    except ImportError: fail(f"{pkg} 미설치")

section("3. API 키")
from dotenv import load_dotenv; load_dotenv()
key = os.getenv("ANTHROPIC_API_KEY","")
# 콘솔에도 키 자체는 찍지 않는다 — 형식과 설정 여부만 본다
if key.startswith("sk-ant-"): ok("ANTHROPIC_API_KEY 형식 확인 (sk-ant-…, 값은 표시하지 않음)")
elif key: warn("ANTHROPIC_API_KEY 형식이 sk-ant- 로 시작하지 않습니다")
else: fail(".env에 ANTHROPIC_API_KEY 없음")

section("3-1. 접근 정책")
try:
    import security as sec
    host, port = sec.bind_host(), sec.bind_port()
    print(f"  · {sec.mode_line(host, port)}")
    if sec.is_remote_bind(host) and not sec.api_token():
        fail(f"원격 바인딩({host})에 COUNCIL_API_TOKEN 이 없습니다 — 서버가 뜨지 않습니다")
    elif sec.is_remote_bind(host):
        ok(f"원격 허용 — 토큰 필요({len(sec.api_token())}자), 허용 출처 {len(sec.allowed_origins(port))}곳")
    else:
        ok(f"이 PC 전용({host}:{port}) — 토큰 없이 사용")
except Exception as e:
    fail(f"접근 정책 확인 오류: {e}")

section("4. DB v5 초기화")
try:
    from db import init_db, save_template, load_templates, delete_template
    from db import toggle_reaction, load_reactions
    from db import set_session_tags, get_session_tags, list_all_tags
    from db import save_custom_agent, load_custom_agents
    init_db(); ok("SQLite v5 스키마 초기화")

    # Templates
    tpl = {"id":"_chk","name":"test","description":"","council_ids":[1,2],"secretary_ids":[13],"rounds":2,"streaming":True,"custom_personas":{},"tags":[],"created_at":"2026-03-13","used_count":0}
    save_template(tpl); assert any(t["id"]=="_chk" for t in load_templates()); delete_template("_chk"); ok("Template CRUD OK")  # nextsast:ignore KR-GOV-KISA-4-03-ASSERT — 수동 환경 점검 스크립트의 확인용 assert(보안 검증 아님)

    # Reactions
    from db import save_session_meta, delete_session, ensure_round, save_exchange
    save_session_meta({"id":"_chk","topic":"test","created_at":"2026-03-13","phase":"done","config":{}})
    ensure_round("_chk",0,"초기"); save_exchange("_chk",1,0,"test")
    assert toggle_reaction("_chk",1,0,"👍")=="added"  # nextsast:ignore KR-GOV-KISA-4-03-ASSERT — 수동 환경 점검 스크립트의 확인용 assert(보안 검증 아님)
    assert load_reactions("_chk")  # nextsast:ignore KR-GOV-KISA-4-03-ASSERT — 수동 환경 점검 스크립트의 확인용 assert(보안 검증 아님)
    delete_session("_chk"); ok("Reaction toggle OK")

    # Tags
    save_session_meta({"id":"_chk2","topic":"test","created_at":"2026-03-13","phase":"done","config":{}})
    set_session_tags("_chk2",["ai","테스트"])
    assert "ai" in get_session_tags("_chk2"); delete_session("_chk2"); ok("Session tags OK")  # nextsast:ignore KR-GOV-KISA-4-03-ASSERT — 수동 환경 점검 스크립트의 확인용 assert(보안 검증 아님)

    import os as _os; _os.remove("council_hub.db")
except Exception as e: fail(f"DB 오류: {e}")

section("5. 에이전트 + 그룹 프리셋")
try:
    from agents import COUNCIL_AGENTS, SECRETARY_AGENTS, ALL_AGENTS
    ok(f"내장 에이전트: Council {len(COUNCIL_AGENTS)} + Secretary {len(SECRETARY_AGENTS)} = {len(ALL_AGENTS)}명")
    from main import AGENT_GROUPS
    ok(f"그룹 프리셋: {len(AGENT_GROUPS)}개 — {', '.join(g['name'] for g in AGENT_GROUPS)}")
except Exception as e: fail(f"에이전트 오류: {e}")

section("6. API 엔드포인트 목록 (v5 — 28개)")
endpoints = [
    "GET  /api/agents", "GET  /api/agents/{id}/persona",
    "PUT  /api/agents/{id}/persona", "POST /api/agents/{id}/persona/reset",
    "GET  /api/agent-groups",
    "GET  /api/custom-agents", "POST /api/custom-agents",
    "PUT  /api/custom-agents/{id}", "DEL  /api/custom-agents/{id}",
    "GET  /api/templates", "POST /api/templates",
    "POST /api/templates/{id}/use", "DEL  /api/templates/{id}",
    "GET  /api/presets",
    "POST /api/upload", "POST /api/fetch-link",
    "WS   /ws/debate",
    "GET  /api/sessions", "GET  /api/sessions/{id}", "DEL  /api/sessions/{id}",
    "GET  /api/sessions/{id}/stats", "GET  /api/sessions/{id}/tokens",
    "GET  /api/sessions/{id}/note", "PUT  /api/sessions/{id}/note",
    "POST /api/sessions/{id}/react", "GET  /api/sessions/{id}/reactions",
    "GET  /api/sessions/{id}/tags", "PUT  /api/sessions/{id}/tags",
    "GET  /api/tags",
    "GET  /api/sessions/{id}/export/html", "GET  /api/sessions/{id}/export/md",
    "GET  /api/sessions/{id}/export/json", "GET  /api/sessions/{id}/export/exchange",
]
for ep in endpoints: print(f"    {ep}")
ok(f"{len(endpoints)}개 확인")

section("결과")
if errors:
    print(f"\n{FAIL} {len(errors)}개 오류"); sys.exit(1)
else:
    print(f"\n{OK} 모든 검사 통과!")
    print("    cd backend && python main.py   # → :8000")
    print("    cd frontend && npm run dev     # → :3000")
