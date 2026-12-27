"""
llm_router.py — 멀티 LLM 프로바이더 라우터
============================================================
지원 프로바이더:
  - anthropic : Claude (기본)
  - openai    : GPT-4o, GPT-4-turbo 등
  - gemini    : Gemini 1.5 Pro/Flash
  - grok      : Grok-2 (xAI)

우선순위 (높은 순):
  1. 에이전트 개별 설정
  2. 그룹 설정
  3. 전역 설정
  4. 기본값 (Claude Sonnet)
============================================================
"""

import os
import asyncio
import json
import sqlite3
import time
from typing import Callable, AsyncIterator

import db as database

# ── 지원 프로바이더 정의 ─────────────────────────────────────────────────────

PROVIDERS = {
    "anthropic": {
        "name": "Claude (Anthropic)",
        "emoji": "🟠",
        "models": [
            {"id": "claude-sonnet-4-20250514",    "label": "Claude Sonnet 4",    "tier": "smart"},
            {"id": "claude-haiku-4-5-20251001",   "label": "Claude Haiku 4.5",   "tier": "fast"},
            {"id": "claude-opus-4-6",             "label": "Claude Opus 4.6",    "tier": "powerful"},
        ],
        "default_model": "claude-sonnet-4-20250514",
        "env_key": "ANTHROPIC_API_KEY",
    },
    "openai": {
        "name": "GPT (OpenAI)",
        "emoji": "🟢",
        "models": [
            {"id": "gpt-4o",                "label": "GPT-4o",              "tier": "smart"},
            {"id": "gpt-4o-mini",           "label": "GPT-4o Mini",         "tier": "fast"},
            {"id": "gpt-4-turbo",           "label": "GPT-4 Turbo",         "tier": "powerful"},
            {"id": "o1-preview",            "label": "o1 Preview",          "tier": "reasoning"},
        ],
        "default_model": "gpt-4o",
        "env_key": "OPENAI_API_KEY",
    },
    "gemini": {
        "name": "Gemini (Google)",
        "emoji": "🔵",
        "models": [
            {"id": "gemini-1.5-pro",        "label": "Gemini 1.5 Pro",      "tier": "smart"},
            {"id": "gemini-1.5-flash",      "label": "Gemini 1.5 Flash",    "tier": "fast"},
            {"id": "gemini-2.0-flash",      "label": "Gemini 2.0 Flash",    "tier": "fast"},
            {"id": "gemini-2.0-pro-exp",    "label": "Gemini 2.0 Pro Exp",  "tier": "powerful"},
        ],
        "default_model": "gemini-1.5-flash",
        "env_key": "GEMINI_API_KEY",
    },
    "grok": {
        "name": "Grok (xAI)",
        "emoji": "⚫",
        "models": [
            {"id": "grok-2",                "label": "Grok-2",              "tier": "smart"},
            {"id": "grok-2-mini",           "label": "Grok-2 Mini",         "tier": "fast"},
            {"id": "grok-3",                "label": "Grok-3 (Beta)",       "tier": "powerful"},
        ],
        "default_model": "grok-2",
        "env_key": "GROK_API_KEY",
    },
    "upstage": {
        "name": "Solar (Upstage)",
        "emoji": "☀️",
        "models": [
            {"id": "solar-pro",             "label": "Solar Pro",           "tier": "smart"},
            {"id": "solar-mini",            "label": "Solar Mini",          "tier": "fast"},
            {"id": "solar-docvision",       "label": "Solar DocVision",     "tier": "vision"},
        ],
        "default_model": "solar-pro",
        "env_key": "UPSTAGE_API_KEY",
        "base_url": "https://api.upstage.ai/v1/solar",
    },
}

DEFAULT_PROVIDER = "anthropic"
DEFAULT_MODEL    = "claude-sonnet-4-20250514"

# ── 프로바이더별 비용 테이블 ($/1M tokens) ────────────────────────────────────
# 출처: 각 공식 가격 페이지 기준 (2025년 기준, 변동 가능)
COST_TABLE: dict[str, dict[str, tuple[float, float]]] = {
    "anthropic": {
        "claude-sonnet-4-20250514":  (3.0,   15.0),
        "claude-haiku-4-5-20251001": (0.8,    4.0),
        "claude-opus-4-6":           (15.0,  75.0),
        "default":                   (3.0,   15.0),
    },
    "openai": {
        "gpt-4o":        (2.5,   10.0),
        "gpt-4o-mini":   (0.15,   0.6),
        "gpt-4-turbo":   (10.0,  30.0),
        "o1-preview":    (15.0,  60.0),
        "default":       (2.5,   10.0),
    },
    "gemini": {
        "gemini-1.5-pro":      (3.5,  10.5),
        "gemini-1.5-flash":    (0.075, 0.3),
        "gemini-2.0-flash":    (0.075, 0.3),
        "gemini-2.0-pro-exp":  (3.5,  10.5),
        "default":             (0.075, 0.3),
    },
    "grok": {
        "grok-2":       (2.0,  10.0),
        "grok-2-mini":  (0.2,   1.0),
        "grok-3":       (3.0,  15.0),
        "default":      (2.0,  10.0),
    },
    "upstage": {
        "solar-pro":        (3.0,  12.0),
        "solar-mini":       (0.15,  0.6),
        "solar-docvision":  (3.0,  12.0),
        "default":          (3.0,  12.0),
    },
}

def get_cost_per_token(provider: str, model: str) -> tuple[float, float]:
    """(input_cost_per_M, output_cost_per_M) 반환. 알 수 없으면 기본값."""
    p_table = COST_TABLE.get(provider, {})
    costs = p_table.get(model) or p_table.get("default") or (3.0, 15.0)
    return costs

def calc_cost_usd(provider: str, model: str, inp_tokens: int, out_tokens: int) -> float:
    """실제 비용(USD) 계산."""
    inp_ppm, out_ppm = get_cost_per_token(provider, model)
    return (inp_tokens * inp_ppm + out_tokens * out_ppm) / 1_000_000

def estimate_cost_krw(provider: str, model: str, exchanges: int,
                       avg_tokens: int = 300, krw_per_usd: int = 1380) -> int:
    """발언 수 기반 예상 비용(원) 추정."""
    inp_ppm, out_ppm = get_cost_per_token(provider, model)
    # 입력(컨텍스트 포함) ≈ avg_tokens*4, 출력 ≈ avg_tokens
    cost_usd = exchanges * (avg_tokens * 4 * inp_ppm + avg_tokens * out_ppm) / 1_000_000
    return max(1, round(cost_usd * krw_per_usd))


# ── DB 테이블 초기화 ────────────────────────────────────────────────────────

def ensure_tables():
    with database.db() as conn:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS llm_provider_settings (
                scope       TEXT NOT NULL,
                provider    TEXT NOT NULL,
                model       TEXT NOT NULL,
                api_key_enc TEXT,
                temperature REAL DEFAULT 0.9,
                max_tokens  INTEGER DEFAULT 4096,
                enabled     INTEGER DEFAULT 1,
                created_at  TEXT DEFAULT (datetime('now')),
                updated_at  TEXT DEFAULT (datetime('now')),
                PRIMARY KEY (scope)
            );
            CREATE TABLE IF NOT EXISTS llm_custom_providers (
                key         TEXT PRIMARY KEY,
                name        TEXT NOT NULL,
                emoji       TEXT DEFAULT '🔧',
                base_url    TEXT NOT NULL,
                api_type    TEXT DEFAULT 'openai',
                models_json TEXT DEFAULT '[]',
                default_model TEXT DEFAULT '',
                env_key     TEXT DEFAULT '',
                created_at  TEXT DEFAULT (datetime('now')),
                updated_at  TEXT DEFAULT (datetime('now'))
            );
        """)

ensure_tables()


# ── 커스텀 프로바이더 CRUD ────────────────────────────────────────────────────

def get_all_providers() -> dict:
    """내장 + 커스텀 프로바이더 통합 반환."""
    combined = {**PROVIDERS}
    with database.db() as conn:
        rows = conn.execute("SELECT * FROM llm_custom_providers").fetchall()
    for row in rows:
        r = dict(row)
        try:
            import json as _json
            models = _json.loads(r.get("models_json", "[]"))
        except Exception:
            models = []
        combined[r["key"]] = {
            "name": r["name"],
            "emoji": r["emoji"],
            "models": models,
            "default_model": r["default_model"],
            "env_key": r["env_key"],
            "base_url": r["base_url"],
            "api_type": r["api_type"],
            "custom": True,
        }
    return combined

def save_custom_provider(key: str, name: str, emoji: str, base_url: str,
                          api_type: str, models: list, default_model: str, env_key: str):
    import json as _json
    with database.db() as conn:
        conn.execute("""
            INSERT INTO llm_custom_providers
                (key, name, emoji, base_url, api_type, models_json, default_model, env_key, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(key) DO UPDATE SET
                name=excluded.name, emoji=excluded.emoji, base_url=excluded.base_url,
                api_type=excluded.api_type, models_json=excluded.models_json,
                default_model=excluded.default_model, env_key=excluded.env_key,
                updated_at=datetime('now')
        """, (key, name, emoji, base_url, api_type, _json.dumps(models, ensure_ascii=False),
              default_model, env_key))

def delete_custom_provider(key: str):
    with database.db() as conn:
        conn.execute("DELETE FROM llm_custom_providers WHERE key=?", (key,))

def list_custom_providers() -> list[dict]:
    with database.db() as conn:
        rows = conn.execute("SELECT * FROM llm_custom_providers ORDER BY created_at").fetchall()
    import json as _json
    result = []
    for r in rows:
        d = dict(r)
        try:
            d["models"] = _json.loads(d.get("models_json", "[]"))
        except Exception:
            d["models"] = []
        result.append(d)
    return result


# ── 설정 CRUD ──────────────────────────────────────────────────────────────

def _encode_key(key: str) -> str:
    import base64
    return base64.b64encode(key.encode()).decode()

def _decode_key(enc: str) -> str:
    import base64
    try:
        return base64.b64decode(enc.encode()).decode()
    except Exception:
        return enc

def save_provider_setting(scope: str, provider: str, model: str,
                           api_key: str = "", temperature: float = 0.9,
                           max_tokens: int = 4096):
    enc = _encode_key(api_key) if api_key else ""
    with database.db() as conn:
        conn.execute("""
            INSERT INTO llm_provider_settings
                (scope, provider, model, api_key_enc, temperature, max_tokens, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(scope) DO UPDATE SET
                provider=excluded.provider,
                model=excluded.model,
                api_key_enc=CASE WHEN excluded.api_key_enc != '' THEN excluded.api_key_enc
                                 ELSE api_key_enc END,
                temperature=excluded.temperature,
                max_tokens=excluded.max_tokens,
                updated_at=datetime('now')
        """, (scope, provider, model, enc, temperature, max_tokens))

def load_provider_setting(scope: str) -> dict | None:
    with database.db() as conn:
        row = conn.execute(
            "SELECT * FROM llm_provider_settings WHERE scope=? AND enabled=1", (scope,)
        ).fetchone()
    if not row:
        return None
    return dict(row)

def delete_provider_setting(scope: str):
    with database.db() as conn:
        conn.execute("DELETE FROM llm_provider_settings WHERE scope=?", (scope,))

def list_provider_settings() -> list[dict]:
    with database.db() as conn:
        rows = conn.execute(
            "SELECT scope, provider, model, temperature, max_tokens, updated_at "
            "FROM llm_provider_settings WHERE enabled=1 ORDER BY scope"
        ).fetchall()
    return [dict(r) for r in rows]

# ── 우선순위 결정 ───────────────────────────────────────────────────────────

def resolve_provider(agent_id: int | None = None, group_key: str | None = None) -> dict:
    """
    에이전트/그룹/전역 순서로 설정 조회.
    반환: { provider, model, api_key, temperature, max_tokens }
    """
    scopes = []
    if agent_id is not None:
        scopes.append(f"agent:{agent_id}")
    if group_key:
        scopes.append(f"group:{group_key}")
    scopes.append("global")

    for scope in scopes:
        row = load_provider_setting(scope)
        if row:
            prov = row["provider"]
            model = row["model"]
            enc   = row.get("api_key_enc", "")
            # API 키: DB 저장 키 > 환경변수
            api_key = _decode_key(enc) if enc else ""
            if not api_key:
                env_name = PROVIDERS.get(prov, {}).get("env_key", "")
                api_key  = os.getenv(env_name, "")
            return {
                "provider":    prov,
                "model":       model,
                "api_key":     api_key,
                "temperature": row.get("temperature", 0.9),
                "max_tokens":  row.get("max_tokens", 4096),
                "scope":       scope,
            }

    # 기본값: 환경변수에서 Claude
    return {
        "provider":    DEFAULT_PROVIDER,
        "model":       DEFAULT_MODEL,
        "api_key":     os.getenv("ANTHROPIC_API_KEY", ""),
        "temperature": 0.9,
        "max_tokens":  4096,
        "scope":       "default",
    }

# ── 통합 호출 함수 ──────────────────────────────────────────────────────────

async def call_llm(
    system: str,
    user_content: str,
    agent_id: int | None = None,
    group_key: str | None = None,
    max_tokens: int | None = None,
    on_chunk: Callable | None = None,
) -> tuple[str, int, int]:
    """
    프로바이더를 자동 결정해 LLM 호출.
    반환: (text, input_tokens, output_tokens)
    """
    cfg = resolve_provider(agent_id, group_key)
    prov = cfg["provider"]
    model = cfg["model"]
    api_key = cfg["api_key"]
    temperature = cfg["temperature"]
    mt = max_tokens or cfg["max_tokens"]

    if not api_key:
        return f"(⚠ {prov} API 키 미설정)", 0, 0

    async def _do_call():
        if prov == "anthropic":
            return await _call_anthropic(api_key, model, system, user_content, mt, temperature, on_chunk)
        elif prov == "openai":
            return await _call_openai(api_key, model, system, user_content, mt, temperature, on_chunk)
        elif prov == "gemini":
            return await _call_gemini(api_key, model, system, user_content, mt, temperature, on_chunk)
        elif prov == "grok":
            return await _call_grok(api_key, model, system, user_content, mt, temperature, on_chunk)
        elif prov == "upstage":
            return await _call_upstage(api_key, model, system, user_content, mt, temperature, on_chunk)
        else:
            all_p = get_all_providers()
            if prov in all_p and all_p[prov].get("custom"):
                cp = all_p[prov]
                base_url = cp.get("base_url", "")
                return await _call_openai_compatible(api_key, model, system, user_content,
                                                      mt, temperature, on_chunk, base_url)
            return f"(⚠ 지원하지 않는 프로바이더: {prov})", 0, 0

    # fallback: 오류 발생 시 Claude Sonnet으로 자동 전환
    try:
        result = await _do_call()
        text_check = result[0] if isinstance(result, tuple) else ""
        if text_check.startswith("(⚠") or text_check.startswith("(⚠"):
            raise RuntimeError(text_check)
        return result
    except Exception as e:
        if prov != "anthropic":
            import logging as _log
            _log.warning(f"[llm_router] {prov}/{model} 오류 → Claude Sonnet fallback: {e}")
            fallback_key = os.getenv("ANTHROPIC_API_KEY", "")
            if fallback_key:
                return await _call_anthropic(
                    fallback_key, DEFAULT_MODEL,
                    system, user_content, mt, temperature, on_chunk
                )
        raise


# ── Anthropic ───────────────────────────────────────────────────────────────

async def _call_anthropic(api_key, model, system, user_content, max_tokens, temperature, on_chunk):
    import anthropic as _anthropic
    client = _anthropic.Anthropic(api_key=api_key)
    loop = asyncio.get_event_loop()
    full_text = ""; inp = out = 0

    if on_chunk:
        queue: asyncio.Queue = asyncio.Queue()
        usage_box = {}

        def _stream():
            try:
                with client.messages.stream(
                    model=model, max_tokens=max_tokens,
                    system=system,
                    messages=[{"role": "user", "content": user_content}],
                ) as s:
                    for tok in s.text_stream:
                        loop.call_soon_threadsafe(queue.put_nowait, tok)
                    final = s.get_final_message()
                    if final.usage:
                        usage_box["in"]  = final.usage.input_tokens
                        usage_box["out"] = final.usage.output_tokens
            except Exception as e:
                loop.call_soon_threadsafe(queue.put_nowait, e)

        future = loop.run_in_executor(None, _stream)
        chunks = []
        while True:
            try:
                item = await asyncio.wait_for(queue.get(), timeout=120.0)
            except asyncio.TimeoutError:
                break
            if isinstance(item, Exception):
                raise item
            chunks.append(item)
            await on_chunk(item)
            if future.done() and queue.empty():
                break
        await future
        full_text = "".join(chunks)
        inp  = usage_box.get("in", 0)
        out  = usage_box.get("out", 0)
    else:
        def _call():
            return client.messages.create(
                model=model, max_tokens=max_tokens, system=system,
                messages=[{"role": "user", "content": user_content}],
            )
        resp = await loop.run_in_executor(None, _call)
        full_text = resp.content[0].text if resp.content else ""
        inp  = resp.usage.input_tokens  if resp.usage else 0
        out  = resp.usage.output_tokens if resp.usage else 0

    return full_text, inp, out


# ── OpenAI ──────────────────────────────────────────────────────────────────

async def _call_openai(api_key, model, system, user_content, max_tokens, temperature, on_chunk):
    try:
        import openai as _openai
    except ImportError:
        return "(⚠ openai 패키지 미설치: pip install openai)", 0, 0  # nextsast:ignore PREDICT-SHADOW-RAPID — openai 패키지 미설치 안내 문자열(Shadow AI 아님)

    client = _openai.AsyncOpenAI(api_key=api_key)
    messages = [
        {"role": "system", "content": system},
        {"role": "user",   "content": user_content},
    ]

    if on_chunk:
        stream = await client.chat.completions.create(
            model=model, max_tokens=max_tokens, temperature=temperature,
            messages=messages, stream=True,
        )
        chunks = []
        async for chunk in stream:
            delta = chunk.choices[0].delta.content or ""
            if delta:
                chunks.append(delta)
                await on_chunk(delta)
        text = "".join(chunks)
        # OpenAI stream은 usage를 별도 제공 안 함 — 추정
        inp = len(system + user_content) // 4
        out = len(text) // 4
        return text, inp, out
    else:
        resp = await client.chat.completions.create(
            model=model, max_tokens=max_tokens, temperature=temperature,
            messages=messages,
        )
        text = resp.choices[0].message.content or ""
        inp  = resp.usage.prompt_tokens     if resp.usage else 0
        out  = resp.usage.completion_tokens if resp.usage else 0
        return text, inp, out


# ── Gemini ──────────────────────────────────────────────────────────────────

async def _call_gemini(api_key, model, system, user_content, max_tokens, temperature, on_chunk):
    try:
        import google.generativeai as genai
    except ImportError:
        return "(⚠ google-generativeai 패키지 미설치: pip install google-generativeai)", 0, 0

    genai.configure(api_key=api_key)
    gmodel = genai.GenerativeModel(
        model_name=model,
        system_instruction=system,
        generation_config=genai.GenerationConfig(
            max_output_tokens=max_tokens,
            temperature=temperature,
        ),
    )
    loop = asyncio.get_event_loop()

    if on_chunk:
        def _stream():
            return gmodel.generate_content(user_content, stream=True)
        stream = await loop.run_in_executor(None, _stream)
        chunks = []
        for chunk in stream:
            delta = chunk.text or ""
            if delta:
                chunks.append(delta)
                loop.call_soon_threadsafe(asyncio.ensure_future, on_chunk(delta))
        text = "".join(chunks)
        inp = len(system + user_content) // 4
        out = len(text) // 4
        return text, inp, out
    else:
        def _call():
            return gmodel.generate_content(user_content)
        resp = await loop.run_in_executor(None, _call)
        text = resp.text or ""
        inp  = getattr(resp.usage_metadata, "prompt_token_count", 0) or (len(system+user_content)//4)
        out  = getattr(resp.usage_metadata, "candidates_token_count", 0) or (len(text)//4)
        return text, inp, out


# ── Grok (xAI — OpenAI 호환 엔드포인트) ──────────────────────────────────────

async def _call_grok(api_key, model, system, user_content, max_tokens, temperature, on_chunk):
    try:
        import openai as _openai
    except ImportError:
        return "(⚠ openai 패키지 미설치: pip install openai)", 0, 0  # nextsast:ignore PREDICT-SHADOW-RAPID — openai 패키지 미설치 안내 문자열(Shadow AI 아님)

    client = _openai.AsyncOpenAI(
        api_key=api_key,
        base_url="https://api.x.ai/v1",
    )
    messages = [
        {"role": "system", "content": system},
        {"role": "user",   "content": user_content},
    ]

    if on_chunk:
        stream = await client.chat.completions.create(
            model=model, max_tokens=max_tokens, temperature=temperature,
            messages=messages, stream=True,
        )
        chunks = []
        async for chunk in stream:
            delta = chunk.choices[0].delta.content or ""
            if delta:
                chunks.append(delta)
                await on_chunk(delta)
        text = "".join(chunks)
        inp = len(system + user_content) // 4
        out = len(text) // 4
        return text, inp, out
    else:
        resp = await client.chat.completions.create(
            model=model, max_tokens=max_tokens, temperature=temperature,
            messages=messages,
        )
        text = resp.choices[0].message.content or ""
        inp  = resp.usage.prompt_tokens     if resp.usage else 0
        out  = resp.usage.completion_tokens if resp.usage else 0
        return text, inp, out


# ── Upstage Solar (OpenAI 호환 엔드포인트) ──────────────────────────────────────

async def _call_upstage(api_key, model, system, user_content, max_tokens, temperature, on_chunk):
    try:
        import openai as _openai
    except ImportError:
        return "(⚠ openai 패키지 미설치: pip install openai)", 0, 0  # nextsast:ignore PREDICT-SHADOW-RAPID — openai 패키지 미설치 안내 문자열(Shadow AI 아님)

    client = _openai.AsyncOpenAI(
        api_key=api_key,
        base_url="https://api.upstage.ai/v1/solar",
    )
    messages = [
        {"role": "system", "content": system},
        {"role": "user",   "content": user_content},
    ]

    if on_chunk:
        stream = await client.chat.completions.create(
            model=model, max_tokens=max_tokens, temperature=temperature,
            messages=messages, stream=True,
        )
        chunks = []
        async for chunk in stream:
            delta = chunk.choices[0].delta.content or ""
            if delta:
                chunks.append(delta)
                await on_chunk(delta)
        text = "".join(chunks)
        inp = len(system + user_content) // 4
        out = len(text) // 4
        return text, inp, out
    else:
        resp = await client.chat.completions.create(
            model=model, max_tokens=max_tokens, temperature=temperature,
            messages=messages,
        )
        text = resp.choices[0].message.content or ""
        inp  = resp.usage.prompt_tokens     if resp.usage else 0
        out  = resp.usage.completion_tokens if resp.usage else 0
        return text, inp, out


# ── OpenAI Compatible (커스텀 프로바이더용) ────────────────────────────────────

async def _call_openai_compatible(api_key, model, system, user_content,
                                   max_tokens, temperature, on_chunk, base_url: str):
    try:
        import openai as _openai
    except ImportError:
        return "(⚠ openai 패키지 미설치: pip install openai)", 0, 0  # nextsast:ignore PREDICT-SHADOW-RAPID — openai 패키지 미설치 안내 문자열(Shadow AI 아님)

    client = _openai.AsyncOpenAI(api_key=api_key, base_url=base_url)
    messages = [
        {"role": "system", "content": system},
        {"role": "user",   "content": user_content},
    ]

    if on_chunk:
        stream = await client.chat.completions.create(
            model=model, max_tokens=max_tokens, temperature=temperature,
            messages=messages, stream=True,
        )
        chunks = []
        async for chunk in stream:
            delta = chunk.choices[0].delta.content or ""
            if delta:
                chunks.append(delta)
                await on_chunk(delta)
        text = "".join(chunks)
        return text, len(system + user_content) // 4, len(text) // 4
    else:
        resp = await client.chat.completions.create(
            model=model, max_tokens=max_tokens, temperature=temperature,
            messages=messages,
        )
        text = resp.choices[0].message.content or ""
        inp  = resp.usage.prompt_tokens     if resp.usage else 0
        out  = resp.usage.completion_tokens if resp.usage else 0
        return text, inp, out

