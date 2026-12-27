"""
debate.py v5.1 — 고급 토론 엔진
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

■ 기능
  SWAP IN/OUT   : N라운드마다 council 자동 교체
  OPT IN/OUT    : 발전자 초대 / 중재자 제외
  간사 동시 참여 : frame/synthesize/moderate/develop/summarize/minutes/report
  히스토리 전문  : ContextManager v2 — 120K 토큰 이하 전문 전달
  세션 체크포인트: 매 라운드 종료 후 자동 저장 → 재개 지원
  세션 재개      : run_debate_session(resume=True) 로 중단 지점부터 계속
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
"""
from __future__ import annotations
import asyncio, base64, json, re, time as _time
from pathlib import Path
from typing import Callable
import anthropic
import llm_router
from agents import ALL_AGENTS, get_agent_by_id
import db as database
import rag as rag_module
import observability as obs
from export import export_html
from context_manager import ContextManager, Exchange
from logger import get_logger, StepTracker, Timer

log = get_logger("debate")

INPUT_PPT  = 3.0  / 1_000_000
OUTPUT_PPT = 15.0 / 1_000_000

SEC_MODE_MAP = {
    13: "summarize", 14: "moderate", 15: "develop",
    16: "minutes",   17: "report",   18: "frame",   19: "synthesize",
}
ROUND_LABELS = {0: "초기 입장"}
for _i in range(1, 30):
    ROUND_LABELS[_i] = f"{_i}라운드"

# ── 토론 모드 정의 ─────────────────────────────────────────────────────────────

DEBATE_MODES = {
    "free": {
        "name": "자유 토론",
        "description": "제한 없이 자유롭게 반론·동의·새 논거 제시",
        "emoji": "🗣️",
    },
    "oxford": {
        "name": "옥스포드 방식",
        "description": "찬반 두 팀이 번갈아 논증, 명확한 입장 고수",
        "emoji": "⚖️",
    },
    "socratic": {
        "name": "소크라테스 방식",
        "description": "연속 질문으로 개념을 해체하고 전제를 검증",
        "emoji": "🔍",
    },
    "panel": {
        "name": "패널 토론",
        "description": "각 전문가가 자신의 분야 전문성 중심으로 발언",
        "emoji": "🎓",
    },
}

def assign_oxford_sides(agents: list) -> dict:
    """옥스포드 방식: 에이전트를 찬성/반대 두 팀으로 균등 배정. {agent_id: 'pro'|'con'}"""
    sides = {}
    for i, agent in enumerate(agents):
        sides[agent["id"]] = "pro" if i % 2 == 0 else "con"
    return sides


def get_mode_directive(mode: str, agent: dict, round_num: int, debate_rounds: int,
                       oxford_side: str = "") -> str:
    """토론 모드별 추가 지시사항 반환."""
    if mode == "oxford":
        side_label = "찬성(Pro)" if oxford_side == "pro" else "반대(Con)" if oxford_side == "con" else "찬성"
        emoji = "✅" if oxford_side == "pro" else "❌"
        return (
            f"**[옥스포드 방식 — {emoji} {side_label}]** 당신은 이 주제에 **{side_label}** 입장입니다.\n"
            "• 이 입장을 끝까지 옹호하고 절대 바꾸지 마세요\n"
            "• 반대 측 논거의 약점을 정확히 집어내 반박\n"
            "• '그러나', '반면에', '틀렸다'를 적극 활용\n"
            "• 감정 없이 논리로만 승부하세요"
        )
    elif mode == "socratic":
        if round_num == debate_rounds:
            return (
                "**[소크라테스 방식 - 최종]** 지금까지 질문들을 통해 드러난 것을 정리하세요.\n"
                "• 논의 과정에서 밝혀진 핵심 통찰 1가지\n"
                "• 여전히 풀리지 않는 근본 물음 1가지"
            )
        return (
            "**[소크라테스 방식]** 주장하지 말고 질문하세요.\n"
            "• 상대 발언의 전제를 의심하는 날카로운 질문 2개\n"
            "• '왜 그것이 사실인가?', '그 근거는 무엇인가?'\n"
            "• 질문만으로 논리적 허점을 드러내세요\n"
            "• 직접 반박은 금지. 오직 질문만."
        )
    elif mode == "panel":
        role = agent.get("role", "전문가")
        return (
            f"**[패널 토론 - {role}]** 당신의 전문 분야 관점에서만 발언하세요.\n"
            f"• {role}로서 이 주제에 가장 중요한 것이 무엇인지\n"
            f"• 다른 분야 전문가의 발언을 {role} 시각으로 보완\n"
            f"• 자신의 전문성이 드러나는 구체적 근거 활용"
        )
    else:  # free
        return ""

# 라운드 수별 드라마틱 레이블
ROUND_LABEL_SETS = {
    2: {1: "첫 번째 충돌", 2: "최후 논쟁"},
    3: {1: "첫 번째 충돌", 2: "심화 논쟁", 3: "최후 결전"},
    4: {1: "첫 번째 충돌", 2: "관점 확장", 3: "압박 심화", 4: "최후 결전"},
    5: {1: "첫 번째 충돌", 2: "관점 확장", 3: "정면 대결", 4: "압박 심화", 5: "최후 결전"},
}

def get_round_label(round_num: int, total_rounds: int) -> str:
    if round_num == 0:
        return "초기 입장"
    label_set = ROUND_LABEL_SETS.get(total_rounds, {})
    return label_set.get(round_num, f"{round_num}라운드")


# ── 실시간 스트리밍 ──────────────────────────────────────────────────────────

async def call_claude_streaming(
    client, system, user_content, on_chunk,
    max_tokens=4096, model="claude-sonnet-4-20250514",
):
    loop = asyncio.get_event_loop()
    full_text = ""; total_in = total_out = 0
    messages = [{"role": "user", "content": user_content}]

    for _ in range(5):
        queue: asyncio.Queue = asyncio.Queue()
        usage_box: dict = {}

        def _stream(msgs=messages):
            try:
                with client.messages.stream(
                    model=model, max_tokens=max_tokens,
                    system=system, messages=msgs,
                ) as s:
                    for tok in s.text_stream:
                        loop.call_soon_threadsafe(queue.put_nowait, tok)
                    final = s.get_final_message()
                    if final.usage:
                        usage_box["in"]  = final.usage.input_tokens
                        usage_box["out"] = final.usage.output_tokens
                    return final
            except Exception as e:
                loop.call_soon_threadsafe(queue.put_nowait, e)
                return None

        future = loop.run_in_executor(None, _stream)
        chunks: list[str] = []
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

        final = await future
        seg = "".join(chunks)
        full_text += seg
        total_in  += usage_box.get("in", 0)
        total_out += usage_box.get("out", 0)
        if final is None or not chunks: break
        if final.stop_reason == "end_turn": break
        if final.stop_reason == "max_tokens":
            plain = user_content if isinstance(user_content, str) else "[계속]"
            messages = [
                {"role": "user", "content": plain},
                {"role": "assistant", "content": full_text},
                {"role": "user", "content": "자연스럽게 이어서만 써주세요. 중복 없이."},
            ]
        else:
            break

    return full_text or "(응답 없음)", total_in, total_out


# ── 헬퍼 ─────────────────────────────────────────────────────────────────────

def build_user_content(text, attachments):
    if not attachments: return text
    content = [{"type": "text", "text": text}]
    for att in attachments:
        t = att.get("type", "")
        if t == "image" and att.get("path"):
            try:
                with open(att["path"], "rb") as f:
                    img = base64.b64encode(f.read()).decode()
                ext = att["path"].rsplit(".", 1)[-1].lower()
                mt = {"jpg":"image/jpeg","jpeg":"image/jpeg","png":"image/png",
                      "gif":"image/gif","webp":"image/webp"}.get(ext,"image/jpeg")
                content.append({"type":"image","source":{"type":"base64","media_type":mt,"data":img}})
            except Exception as e:
                content.append({"type":"text","text":f"[이미지 실패:{e}]"})
        elif t == "link":
            content.append({"type":"text","text":f"\n[링크:{att.get('url','')}]\n{att.get('content','')[:3000]}"})
        elif t == "file" and att.get("path"):
            try:
                with open(att["path"], encoding="utf-8", errors="ignore") as f:
                    content.append({"type":"text","text":f"\n[파일:{att.get('filename','')}]\n{f.read()[:5000]}"})
            except Exception as e:
                content.append({"type":"text","text":f"[파일 실패:{e}]"})
    return content


def _save_md(sessions_dir, sid, agent, round_num, round_label, text, topic):
    sub = sessions_dir / sid / ("secretary" if agent["group"] == "secretary" else "council")
    fname = (f"sec_{agent['id']:02d}_{agent['name']}_r{round_num}.md"
             if agent["group"] == "secretary"
             else f"r{round_num:02d}_{agent['id']:02d}_{agent['name']}.md")
    sub.mkdir(parents=True, exist_ok=True)
    (sub / fname).write_text(
        f"# {agent.get('emoji','🤖')} {agent['name']} — {round_label}\n\n"
        f"**주제**: {topic}\n\n---\n\n{text}\n", encoding="utf-8")


def _detect_repetition(exchanges: list[Exchange], threshold=0.55) -> bool:
    """다차원 반복 감지: 키워드 중복 + 발언 길이 수렴 + 논점 다양성."""
    if len(exchanges) < 3:
        return False

    stop = {"있다","없다","한다","하지만","따라서","그러나","또한","이런","그런",
            "이것","저것","우리","그들","때문","경우","통해","위해","대해","관련"}

    def kws(t: str) -> set:
        return {w for w in re.findall(r'[가-힣]{2,}|[a-zA-Z]{4,}', t) if w not in stop}

    recent = exchanges[-6:]
    sets = [kws(ex.text) for ex in recent]

    # 1. 키워드 유사도 (기존)
    scores = []
    for i in range(len(sets) - 1):
        u = sets[i] | sets[i+1]
        if u:
            scores.append(len(sets[i] & sets[i+1]) / len(u))
    sim_score = sum(scores) / len(scores) if scores else 0

    # 2. 전체 키워드 다양성 — 최근 발언 전체 키워드 중 유니크 비율
    all_kws = []
    for s in sets:
        all_kws.extend(s)
    diversity = len(set(all_kws)) / max(len(all_kws), 1)

    # 3. 발언 길이 수렴 — 모두 비슷하게 짧아지면 탈진 신호
    lengths = [len(ex.text) for ex in recent]
    avg_len = sum(lengths) / len(lengths)
    length_tired = avg_len < 120 and len(recent) >= 4

    # 종합 판단
    return (sim_score >= threshold) or (diversity < 0.35 and len(recent) >= 5) or length_tired


def _parse_opt_in(text, bench):
    matches = re.findall(r'(?:초대|추천|invite)[:\s]+([^\n.]{2,40})', text, re.IGNORECASE)
    names = set()
    for m in matches:
        for part in re.split(r'[,，、\s]+', m):
            n = part.strip().strip('"\'')
            if len(n) >= 2: names.add(n.lower())
    return [ag for ag in bench
            if ag["name"].lower() in names or ag["role"].lower() in names][:2]


async def _send_participation(ws, sid, event_type, agent, round_num, reason=""):
    await ws.send_json({
        "type": "participation_event", "event_type": event_type,
        "agent_id": agent["id"], "agent_name": agent["name"],
        "agent_emoji": agent.get("emoji","🤖"), "agent_color": agent.get("color","#7d8590"),
        "round": round_num, "reason": reason,
    })
    try:
        database.save_participation_event(
            session_id=sid, round_num=round_num, agent_id=agent["id"],
            agent_name=agent["name"], event_type=event_type, reason=reason)
    except Exception: pass


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
# 메인 토론 러너
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async def run_debate_session(
    config: dict, session: dict, websocket,
    client: anthropic.Anthropic, sessions_dir: Path,
    resume: bool = False,
) -> None:
    topic         = config["topic"]
    debate_rounds = config.get("rounds", 3)
    attachments   = config.get("attachments", [])
    use_streaming = config.get("streaming", True)
    custom_personas = {int(k): v for k, v in config.get("custom_personas", {}).items()}

    from db import list_documents
    rag_enabled = config.get("rag_enabled", True) and bool(list_documents())

    council_ids      = config.get("council_ids", [])
    sec_ids          = config.get("secretary_ids", [])
    council_pool_ids = config.get("council_pool", council_ids)
    max_active       = max(2, config.get("max_active", 6))
    swap_every_n     = config.get("swap_every_n", 2)
    swap_count       = min(config.get("swap_count", 2), max_active // 2)
    enable_opt       = config.get("enable_opt", True)
    sec_frame        = config.get("sec_frame", True)
    sec_interject    = config.get("sec_interject", True)
    debate_mode      = config.get("debate_mode", "free")   # free|oxford|socratic|panel

    # ── 로깅 초기화 ──────────────────────────────────────────────────────────
    sid = session["id"]
    st = StepTracker(sid, log)
    st.step("세션 초기화",
            mode="재개" if resume else "신규",
            topic=topic[:30],
            rounds=debate_rounds,
            council_n=len(council_ids),
            sec_n=len(sec_ids),
            streaming=use_streaming,
            rag=rag_enabled,
            swap_every=swap_every_n,
            opt=enable_opt)

    from agents import AGENT_GROUP_META
    NON_SEC_GROUPS = {k for k in AGENT_GROUP_META if k != "secretary"}
    pool = [a for a in ALL_AGENTS if a["id"] in council_pool_ids and a["group"] in NON_SEC_GROUPS]
    if not pool:
        pool = [a for a in ALL_AGENTS if a["group"] == "council"]

    active_council: list[dict] = pool[:max_active]
    bench_council:  list[dict] = [a for a in pool if a not in active_council]

    # 옥스포드 모드: 찬반 사이드 배정
    oxford_sides: dict[int, str] = {}
    if debate_mode == "oxford":
        oxford_sides = assign_oxford_sides(active_council)
        log.info(f"[oxford] 사이드 배정: " +
                 " ".join(f"{a.get('emoji','')} {a['name']}={'✅' if oxford_sides[a['id']]=='pro' else '❌'}"
                          for a in active_council))

    all_sec = [a for a in ALL_AGENTS if a["id"] in sec_ids and a["group"] == "secretary"]
    sec_by_mode: dict[str, list[dict]] = {}
    for ag in all_sec:
        mode = SEC_MODE_MAP.get(ag["id"], "summarize")
        sec_by_mode.setdefault(mode, []).append(ag)

    # ── ContextManager: 재개 시 DB에서 복원 ─────────────────────────────────
    if resume:
        st.step("세션 재개 — DB에서 컨텍스트 복원")
        try:
            cm = ContextManager.restore_from_db(client, session["id"], topic)
            checkpoint = database.load_checkpoint(session["id"])
            completed_rounds = set(checkpoint["completed_rounds"]) if checkpoint else set()
            start_round = max(completed_rounds) + 1 if completed_rounds else 1
            st.ok("컨텍스트 복원 완료",
                  exchanges=cm.exchange_count(),
                  tokens=cm.total_estimated_tokens(),
                  completed=sorted(completed_rounds),
                  resume_from=start_round)
            await websocket.send_json({
                "type": "resume_start",
                "session_id": session["id"],
                "topic": topic,
                "completed_rounds": list(completed_rounds),
                "resume_from_round": start_round,
                "restored_exchanges": cm.exchange_count(),
                "estimated_tokens": cm.total_estimated_tokens(),
            })
        except Exception as e:
            st.err("세션 재개 실패", e)
            raise
    else:
        st.step("신규 세션 — DB 메타 저장")
        cm = ContextManager(client, session["id"], topic)
        completed_rounds: set[int] = set()
        start_round = 1
        try:
            database.save_session_meta(session)
            if attachments:
                database.save_attachments(session["id"], attachments)
            st.ok("DB 저장 완료", attachments=len(attachments))
        except Exception as e:
            st.err("DB 저장 실패", e)
            raise

    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    # _prepare_content: RAG 주입 (병렬 실행 전 공통 전처리)
    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    def _prepare_content(user_content):
        rag_result = {"context_block": "", "chunks_used": [], "injected_chars": 0,
                      "warning": "", "retrieval_ms": 0}
        if rag_enabled:
            rag_result = rag_module.build_rag_context(topic, top_k=3)
            if rag_result["context_block"]:
                if isinstance(user_content, str):
                    user_content = rag_result["context_block"] + user_content
                else:
                    user_content = [{"type": "text", "text": rag_result["context_block"]}] + user_content
        return user_content, rag_result

    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    # _run_buffered: API 호출 → 청크를 메모리에 버퍼링 (WS 전송 안 함)
    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    async def _run_buffered(agent, user_content, round_num, round_label,
                            sec_mode="", max_tok=4096, done_counter=None, total_n=1):
        """API 호출을 병렬로 실행하고 결과를 메모리에 버퍼링. WS 전송 없음."""
        sid_short = session["id"][:8]
        persona = custom_personas.get(agent["id"], agent.get("persona", ""))
        is_sec  = agent["group"] == "secretary"
        user_content, rag_result = _prepare_content(user_content)

        inp = out = 0; cost = 0.0; text = "(응답 없음)"
        chunks_buf: list[str] = []
        t0 = _time.time()

        log.info(f"[{sid_short}] ⚡ [{agent.get('emoji','')} {agent['name']}] API 시작  "
                 f"R{round_num}  max_tok={max_tok}  rag={bool(rag_result['context_block'])}")

        # ── 프로바이더 결정 (에이전트 > 그룹 > 전역 > 기본)
        agent_group = agent.get("group", "council")
        llm_cfg = llm_router.resolve_provider(agent["id"], agent_group)
        prov_label = f"{llm_cfg['provider']}/{llm_cfg['model'].split('-')[0]}"

        if use_streaming:
            try:
                async def on_chunk_buf(tok):
                    chunks_buf.append(tok)
                text, inp, out = await llm_router.call_llm(
                    system=persona,
                    user_content=user_content,
                    agent_id=agent["id"],
                    group_key=agent_group,
                    max_tokens=max_tok,
                    on_chunk=on_chunk_buf,
                )
                cost = llm_router.calc_cost_usd(llm_cfg['provider'], llm_cfg['model'], inp, out)
                gen_ms = int((_time.time() - t0) * 1000)
            except Exception as e:
                gen_ms = int((_time.time() - t0) * 1000)
                text = f"(⚠ 오류: {e})"
                chunks_buf = [text]
                log.error(f"[{sid_short}] ✗ [{agent['name']}] 스트리밍 오류  "
                          f"R{round_num}  {prov_label}  {type(e).__name__}: {e}  {gen_ms}ms")
        else:
            try:
                text, inp, out = await llm_router.call_llm(
                    system=persona,
                    user_content=user_content,
                    agent_id=agent["id"],
                    group_key=agent_group,
                    max_tokens=max_tok,
                )
                cost = llm_router.calc_cost_usd(llm_cfg['provider'], llm_cfg['model'], inp, out)
                gen_ms = int((_time.time() - t0) * 1000)
                chunks_buf = [text]
            except Exception as e:
                gen_ms = int((_time.time() - t0) * 1000)
                text = f"(⚠ 오류: {e})"
                chunks_buf = [text]
                log.error(f"[{sid_short}] ✗ [{agent['name']}] 비스트리밍 오류  "
                          f"R{round_num}  {prov_label}  {type(e).__name__}: {e}  {gen_ms}ms")

        if done_counter is not None:
            done_counter[0] += 1
        log.info(f"[{sid_short}] ✓ [{agent.get('emoji','')} {agent['name']}] 완료  "
                 f"R{round_num}  in={inp} out={out} ${cost:.4f}  {gen_ms}ms  chars={len(text)}"
                 + (f"  [{done_counter[0]}/{total_n}]" if done_counter else ""))

        return {
            "agent": agent, "text": text, "inp": inp, "out": out,
            "cost": cost, "chunks_buf": chunks_buf,
            "rag_result": rag_result, "gen_ms": gen_ms,
            "round_num": round_num, "round_label": round_label,
            "is_sec": is_sec, "sec_mode": sec_mode,
        }

    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    # _flush_result: 버퍼된 결과를 WS로 방출 + DB 저장
    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    async def _flush_result(r):
        """_run_buffered 결과를 WS로 순서대로 방출하고 CM/DB에 저장."""
        agent = r["agent"]; text = r["text"]
        rn = r["round_num"]; rl = r["round_label"]
        is_sec = r["is_sec"]; sec_mode = r["sec_mode"]
        inp = r["inp"]; out = r["out"]; cost = r["cost"]
        rag_result = r["rag_result"]

        # 청크 방출 (스트리밍이면 replay, 비스트리밍이면 전체 1개)
        for tok in r["chunks_buf"]:
            await websocket.send_json({
                "type": "exchange_chunk", "agent_id": agent["id"],
                "round": rn, "text": tok, "sec_mode": sec_mode,
            })

        await websocket.send_json({
            "type": "exchange_end", "agent_id": agent["id"],
            "round": rn, "round_label": rl,
            "is_secretary": is_sec, "sec_mode": sec_mode,
            "full_text": text, "input_tokens": inp,
            "output_tokens": out, "cost_usd": round(cost, 5),
        })

        cm.add(Exchange(
            agent_id=agent["id"], agent_name=agent["name"],
            agent_emoji=agent.get("emoji", "🤖"),
            round_num=rn, round_label=rl, text=text,
            role="secretary" if is_sec else "council", sec_mode=sec_mode,
        ))
        database.save_exchange(session["id"], agent["id"], rn, text)
        database.save_token_usage(session["id"], agent["id"], rn, inp, out)
        obs.record_trace(
            session_id=session["id"], agent_id=agent["id"],
            agent_name=agent["name"], round_num=rn,
            query_text=topic, retrieved_chunks=rag_result["chunks_used"],
            injected_chars=rag_result["injected_chars"],
            injected_tokens_est=rag_result["injected_chars"] // 4,
            retrieval_ms=rag_result["retrieval_ms"], generation_ms=r["gen_ms"],
            input_tokens=inp, output_tokens=out, cost_usd=cost,
            rag_warning=rag_result["warning"], rag_enabled=rag_enabled,
        )
        _save_md(sessions_dir, session["id"], agent, rn, rl, text, topic)
        return text

    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    # run_parallel: 여러 에이전트 동시 실행 (핵심 병렬화)
    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    async def run_parallel(agents_and_prompts: list[tuple], round_num, round_label,
                           sec_mode="", max_tok=4096, label="council"):
        """
        agents_and_prompts: [(agent, user_content), ...]
        - 1개면 live streaming (exchange_start → chunk → exchange_end 실시간)
        - 2개+면 병렬 버퍼링 → 2초마다 진행 핑 → 완료 순서대로 WS 방출
        """
        n = len(agents_and_prompts)
        sid_short = session["id"][:8]

        if n == 0:
            return []

        if n == 1:
            # 단독: live streaming 그대로
            agent, uc = agents_and_prompts[0]
            log.info(f"[{sid_short}] 단독 실행  [{agent.get('emoji','')} {agent['name']}]  R{round_num}")
            return [await run_one(agent, uc, round_num, round_label, sec_mode, max_tok)]

        # ── 병렬 실행 ─────────────────────────────────────────────────────
        names = [f"{ag.get('emoji','')}{ag['name']}" for ag, _ in agents_and_prompts]
        log.info(f"[{sid_short}] ⚡ 병렬 시작  label={label}  n={n}  R{round_num}  "
                 f"agents={names}")
        t_par_start = _time.time()
        done_counter = [0]

        # 모든 에이전트 thinking 상태 알림 (UI 즉시 반응)
        for agent, _ in agents_and_prompts:
            await websocket.send_json({
                "type": "exchange_start", "agent_id": agent["id"],
                "round": round_num, "round_label": round_label,
                "is_secretary": agent["group"] == "secretary",
                "sec_mode": sec_mode, "parallel": True,
            })

        # 진행 핑 태스크 (2초마다 상태 전송)
        stop_ping = asyncio.Event()

        async def _progress_ping():
            ping_n = 0
            while not stop_ping.is_set():
                await asyncio.sleep(2)
                if stop_ping.is_set():
                    break
                ping_n += 1
                elapsed_ms = int((_time.time() - t_par_start) * 1000)
                done_n = done_counter[0]
                remaining = [names[i] for i in range(n) if i >= done_n]
                log.debug(f"[{sid_short}] ⏱ 진행 핑 #{ping_n}  "
                          f"{done_n}/{n} 완료  {elapsed_ms}ms  대기={remaining}")
                try:
                    await websocket.send_json({
                        "type": "thinking_progress",
                        "round": round_num,
                        "label": label,
                        "done_n": done_n,
                        "total_n": n,
                        "elapsed_ms": elapsed_ms,
                        "waiting_agents": remaining,
                        "ping_n": ping_n,
                    })
                except Exception:
                    break

        ping_task = asyncio.create_task(_progress_ping())

        # gather: 모든 에이전트 동시 API 호출
        try:
            results = await asyncio.gather(*[
                _run_buffered(agent, uc, round_num, round_label,
                              sec_mode, max_tok, done_counter, n)
                for agent, uc in agents_and_prompts
            ], return_exceptions=True)
        finally:
            stop_ping.set()
            ping_task.cancel()
            try:
                await ping_task
            except asyncio.CancelledError:
                pass

        total_ms = int((_time.time() - t_par_start) * 1000)
        costs = [r["cost"] for r in results if isinstance(r, dict)]
        log.info(f"[{sid_short}] ⚡ 병렬 완료  n={n}  총{total_ms}ms  "
                 f"병렬이득={(sum(r['gen_ms'] for r in results if isinstance(r,dict)))//max(1,total_ms)}x  "
                 f"총비용=${sum(costs):.4f}")

        # WS 방출 (완료 순서대로 flush)
        texts = []
        for i, r in enumerate(results):
            if isinstance(r, Exception):
                agent = agents_and_prompts[i][0]
                log.error(f"[{sid_short}] ✗ [{agent['name']}] 병렬 실행 예외: {r}")
                await websocket.send_json({
                    "type": "exchange_end", "agent_id": agent["id"],
                    "round": round_num, "round_label": round_label,
                    "is_secretary": False, "sec_mode": sec_mode,
                    "full_text": f"(⚠ 오류: {r})",
                    "input_tokens": 0, "output_tokens": 0, "cost_usd": 0,
                })
                texts.append(f"(⚠ 오류: {r})")
            else:
                texts.append(await _flush_result(r))

        await websocket.send_json({
            "type": "parallel_done",
            "round": round_num, "label": label,
            "n": n, "total_ms": total_ms,
        })
        return texts

    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    # run_one: 단일 발언 (live streaming, 하위 호환)
    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    async def run_one(agent, user_content, round_num, round_label,
                      sec_mode="", max_tok=4096):
        persona = custom_personas.get(agent["id"], agent.get("persona", ""))
        is_sec  = agent["group"] == "secretary"
        user_content, rag_result = _prepare_content(user_content)
        inp = out = 0; cost = 0.0; text = "(응답 없음)"

        if use_streaming:
            await websocket.send_json({
                "type":"exchange_start","agent_id":agent["id"],"round":round_num,
                "round_label":round_label,"is_secretary":is_sec,"sec_mode":sec_mode,
            })
            async def on_chunk(tok):
                await websocket.send_json({
                    "type":"exchange_chunk","agent_id":agent["id"],
                    "round":round_num,"text":tok,"sec_mode":sec_mode,
                })
            try:
                t0 = _time.time()
                text, inp, out = await llm_router.call_llm(
                    system=persona, user_content=user_content,
                    agent_id=agent["id"], group_key=agent.get("group","council"),
                    max_tokens=max_tok, on_chunk=on_chunk,
                )
                cost = inp*INPUT_PPT + out*OUTPUT_PPT
                database.save_token_usage(session["id"], agent["id"], round_num, inp, out)
                gen_ms = int((_time.time()-t0)*1000)
            except Exception as e:
                text = f"(⚠ 오류: {e})"; gen_ms = 0
                await websocket.send_json({
                    "type":"exchange_chunk","agent_id":agent["id"],
                    "round":round_num,"text":text,"sec_mode":sec_mode,
                })
            obs.record_trace(
                session_id=session["id"], agent_id=agent["id"],
                agent_name=agent["name"], round_num=round_num,
                query_text=topic, retrieved_chunks=rag_result["chunks_used"],
                injected_chars=rag_result["injected_chars"],
                injected_tokens_est=rag_result["injected_chars"]//4,
                retrieval_ms=rag_result["retrieval_ms"], generation_ms=gen_ms,
                input_tokens=inp, output_tokens=out, cost_usd=cost,
                rag_warning=rag_result["warning"], rag_enabled=rag_enabled,
            )
            log.info(f'[{session["id"][:8]}] ✓ {agent["name"]} R{round_num} in={inp} out={out} ${cost:.4f} {gen_ms}ms chars={len(text)}')
            _llm_cfg_r = llm_router.resolve_provider(agent["id"], agent.get("group","council"))
            await websocket.send_json({
                "type":"exchange_end","agent_id":agent["id"],"round":round_num,
                "round_label":round_label,"is_secretary":is_sec,"sec_mode":sec_mode,
                "full_text":text,"input_tokens":inp,"output_tokens":out,"cost_usd":round(cost,5),
                "provider":_llm_cfg_r["provider"],"model":_llm_cfg_r["model"],
            })
        else:
            # 비스트리밍: exchange_start 먼저 → UI 즉시 반응
            await websocket.send_json({
                "type":"exchange_start","agent_id":agent["id"],"round":round_num,
                "round_label":round_label,"is_secretary":is_sec,"sec_mode":sec_mode,
            })
            log.info(f"[{sid[:8]}] ⏳ API 대기  {_role}  R{round_num}  max_tok={max_tok}")
            loop = asyncio.get_event_loop()
            t0_b = _time.time()
            try:
                _t0b = _time.time()
                text, inp, out = await llm_router.call_llm(
                    system=persona, user_content=user_content,
                    agent_id=agent["id"], group_key=agent.get("group","council"),
                    max_tokens=max_tok,
                )
                cost = inp*INPUT_PPT + out*OUTPUT_PPT
                gen_ms_b = int((_time.time()-t0_b)*1000)
                database.save_token_usage(session["id"], agent["id"], round_num, inp, out)
                log.info(f"[{sid[:8]}] ✓ {_role}  R{round_num}  in={inp} out={out} ${cost:.4f}  {gen_ms_b}ms  chars={len(text)}")
            except Exception as e:
                gen_ms_b = int((_time.time()-t0_b)*1000)
                log.error(f'[{sid[:8]}] ✗ 비스트리밍 오류  {_role}  R{round_num}  {type(e).__name__}: {e}  {gen_ms_b}ms')
                text = f"(⚠ 오류: {e})"
            import time as _ts_time
            llm_cfg_cur = llm_router.resolve_provider(agent["id"], agent.get("group","council"))
            await websocket.send_json({
                "type":"exchange_end","agent_id":agent["id"],"round":round_num,
                "round_label":round_label,"is_secretary":is_sec,"sec_mode":sec_mode,
                "full_text":text,"input_tokens":inp,"output_tokens":out,"cost_usd":round(cost,5),
                "provider":llm_cfg_cur["provider"],"model":llm_cfg_cur["model"],
                "ts": int(_ts_time.time() * 1000),
            })

        cm.add(Exchange(
            agent_id=agent["id"], agent_name=agent["name"],
            agent_emoji=agent.get("emoji","🤖"),
            round_num=round_num, round_label=round_label, text=text,
            role="secretary" if is_sec else "council", sec_mode=sec_mode,
        ))
        database.save_exchange(session["id"], agent["id"], round_num, text)
        _save_md(sessions_dir, session["id"], agent, round_num, round_label, text, topic)
        return text

    # ── 간사 모드별 실행 ─────────────────────────────────────────────────────

    async def run_sec(mode, round_num, round_label, hint=""):
        agents = sec_by_mode.get(mode, [])
        if not agents: return []
        context = cm.build_context()
        total_ex = cm.exchange_count()
        results = []
        tasks = []   # (ag, prompt, max_tok)
        log.info(f"[{sid[:8]}] run_sec  mode={mode}  n={len(agents)}  R{round_num}")
        for ag in agents:
            if mode == "frame":
                p = (
                    f'주제: "{topic}"\n\n{context}\n\n'
                    f"[{round_label} 프레이밍]\n"
                    "이번 라운드를 시작하기 전에 다음을 제시하세요:\n"
                    "1. 지난 라운드에서 가장 날카로웠던 대립 1개 — 아직 해결 안 된 이유\n"
                    "2. 이번 라운드에서 탐구해야 할 핵심 질문 2개 (답이 아닌 질문)\n"
                    "3. 지금 토론에서 아무도 꺼내지 않은 사각지대 1개\n"
                    "250자 이내로 간결하게."
                )
                mt = 1024
            elif mode == "synthesize":
                p = (
                    f'주제: "{topic}"\n\n{context}\n\n'
                    f"[{round_label} 합의 각도]\n"
                    "지금까지 토론을 분석해 다음을 정리하세요:\n"
                    "• 참여자들이 실제로 동의하는 공통 전제 1~2개\n"
                    "• 여전히 좁혀지지 않는 핵심 간극 1개 — 왜 평행선인가?\n"
                    "• 양측이 받아들일 수 있는 부분 합의 제안 1개\n"
                    "300자 이내."
                )
                mt = 1024
            elif mode == "moderate":
                p = (
                    f'주제: "{topic}"\n\n{context}\n\n'
                    f"[중재 개입] 상황: {hint}\n"
                    "다음 중 하나를 선택해 개입하세요:\n"
                    "A) 반복되는 논점을 명확히 짚고 새 각도 질문\n"
                    "B) 아직 발언 없는 측면을 강제로 끌어올리는 도발\n"
                    "C) 가장 극단적 두 입장의 공통 전제를 드러내기\n"
                    "150자 이내."
                )
                mt = 512
            elif mode == "develop":
                p = (
                    f'주제: "{topic}"\n\n{context}\n\n'
                    f"[{round_label} 발전 평가]\n"
                    "이번 라운드 총평:\n"
                    f"• 가장 설득력 있었던 발언 1개 — 이름 명시 + 이유\n"
                    f"• 가장 취약했던 논거 1개 — 이름 명시 + 보완 방향\n"
                    f"• 다음 라운드 권장 탐구 방향 1개\n"
                    f"대기 에이전트 중 필요 시 '투입 추천: [이름] — 이유'\n"
                    "300자 이내."
                )
                mt = 1024
            elif mode == "summarize":
                p = (
                    f'주제: "{topic}"\n\n{context}\n\n'
                    f"[{round_label} 공식 요약] 총 {total_ex}개 발언 기준\n"
                    "다음 형식으로 정리하세요:\n"
                    "**핵심 논점** (bullet 3~4개)\n"
                    "**합의된 것** (있다면)\n"
                    "**여전한 쟁점** (가장 날카로운 대립)\n"
                    "**미해결 질문** 1개\n"
                    "400자 이내."
                )
                mt = 1500
            elif mode == "minutes":
                p = (
                    f'주제: "{topic}"\n\n{context}\n\n'
                    "공식 회의록을 작성하세요:\n"
                    "## 토론 회의록\n"
                    f"- 주제: {topic}\n"
                    f"- 참여 에이전트: (목록)\n"
                    f"- 총 발언 수: {total_ex}\n"
                    "\n### 주요 논점\n"
                    "### 핵심 대립 구도\n"
                    "### 부분 합의 사항\n"
                    "### 미결 사항 및 후속 과제\n"
                    "형식에 맞게 완성하세요."
                )
                mt = 4096
            elif mode == "report":
                p = (
                    f'주제: "{topic}"\n\n{context}\n\n'
                    "구조화 보고서를 작성하세요:\n"
                    "## 토론 분석 보고서\n"
                    "### 1. 배경 및 쟁점\n"
                    "### 2. 주요 논거 (찬성/반대/중립)\n"
                    "### 3. 핵심 대립 구도 분석\n"
                    "### 4. 부분 합의 가능 영역\n"
                    "### 5. 결론 및 시사점\n"
                    "### 6. 향후 탐구 과제\n"
                    "각 섹션을 충실히 작성하세요."
                )
                mt = 4096
            else:
                p = f'주제: "{topic}"\n\n{context}\n\n역할에 충실하게 응답하세요.'
                mt = 2048
            tasks.append((ag, p, mt))

        if not tasks:
            return results

        if len(tasks) == 1:
            ag, p, mt = tasks[0]
            log.debug(f"[{sid[:8]}] 간사 단독 실행  {ag['name']}  mode={mode}")
            text = await run_one(ag, p, round_num, round_label, sec_mode=mode, max_tok=mt)
            results.append(text)
        else:
            # 같은 모드 간사 여러 명 → 병렬
            log.info(f"[{sid[:8]}] 간사 병렬 실행  mode={mode}  n={len(tasks)}")
            async def _run_sec_one(ag, p, mt):
                return await run_one(ag, p, round_num, round_label, sec_mode=mode, max_tok=mt)
            results = list(await asyncio.gather(*[_run_sec_one(ag,p,mt) for ag,p,mt in tasks]))
        return results

    # ── SWAP ─────────────────────────────────────────────────────────────────

    async def do_swap(round_num):
        nonlocal active_council, bench_council
        if not bench_council: return
        n = min(swap_count, len(bench_council), len(active_council))
        if n == 0: return
        round_texts = {
            ag["id"]: sum(len(ex.text) for ex in cm.get_round_exchanges(round_num-1)
                          if ex.agent_id == ag["id"])
            for ag in active_council
        }
        swap_out = sorted(active_council, key=lambda a: round_texts.get(a["id"],0))[:n]
        swap_in  = bench_council[:n]
        for ag in swap_out:
            active_council.remove(ag); bench_council.append(ag)
            await _send_participation(websocket, session["id"], "swap_out", ag, round_num,
                                      f"{round_num}라운드 교체 퇴장")
        for ag in swap_in:
            bench_council.remove(ag); active_council.append(ag)
            await _send_participation(websocket, session["id"], "swap_in", ag, round_num,
                                      f"{round_num}라운드 신규 투입")
        await websocket.send_json({
            "type":"round_event","event":"swap_complete","round":round_num,
            "active_agents":[{"id":a["id"],"name":a["name"],"emoji":a.get("emoji","")} for a in active_council],
            "bench_agents": [{"id":a["id"],"name":a["name"],"emoji":a.get("emoji","")} for a in bench_council],
        })

    # ── 체크포인트 저장 ───────────────────────────────────────────────────────

    async def save_checkpoint(round_num: int):
        completed_rounds.add(round_num)
        log.info(f"[{session['id'][:8]}] 체크포인트 저장 — R{round_num} 완료  누적={sorted(completed_rounds)}")
        try:
            database.save_checkpoint(
                session_id=session["id"],
                round_num=round_num,
                config=config,
                phase="debate",
                completed_rounds=list(completed_rounds),
            )
            # 자동 컨텍스트 압축
            compressed = await cm.auto_compress_if_needed()
            if compressed:
                log.info(f"[{session['id'][:8]}] 컨텍스트 압축 — rounds={compressed}  tokens={cm.total_estimated_tokens()}")  # nextsast:ignore KR-GOV-KISA-LOG-PII-001 — 서버가 만든 세션 ID 앞 8자(로그 상관관계용, 개인정보·비밀값 아님)
            for rn in compressed:
                d = cm._digests.get(rn)
                if d:
                    await websocket.send_json({
                        "type":"digest_update","round":rn,
                        "digest":d.digest_text,"chars_saved":d.chars_before-d.chars_after,
                    })
            await websocket.send_json({
                "type":"checkpoint_saved",
                "session_id":session["id"],
                "round":round_num,
                "completed_rounds":list(completed_rounds),
                "exchange_count":cm.exchange_count(),
                "estimated_tokens":cm.total_estimated_tokens(),
                "compression_state":cm.compression_needed(),
            })
            st.ok(f"R{round_num} 체크포인트 저장 완료",
                  exchanges=cm.exchange_count(), tokens=cm.total_estimated_tokens())
        except Exception as e:
            st.err(f"R{round_num} 체크포인트 저장 실패", e)
            log.error(f"[{session['id'][:8]}] ✗ 체크포인트 실패: {type(e).__name__}: {e}")

    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    # 세션 시작 알림
    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    if not resume:
        await websocket.send_json({
            "type":"session_start","session_id":session["id"],"topic":topic,
            "rounds":debate_rounds,"engine":"v5.1",
            "active_agents":[{"id":a["id"],"name":a["name"],"emoji":a.get("emoji",""),"color":a.get("color","")} for a in active_council],
            "bench_agents": [{"id":a["id"],"name":a["name"],"emoji":a.get("emoji","")} for a in bench_council],
            "secretary_agents":[{"id":a["id"],"name":a["name"],"emoji":a.get("emoji",""),
                                  "mode":SEC_MODE_MAP.get(a["id"],"?")} for a in all_sec],
            "config":{"swap_every_n":swap_every_n,"max_active":max_active,
                      "enable_opt":enable_opt,"sec_frame":sec_frame,"sec_interject":sec_interject},
        })

    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    # PHASE 0: 초기 입장 (재개 시 스킵)
    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    if 0 not in completed_rounds:
        database.ensure_round(session["id"], 0, "초기 입장")
        session["rounds"].append({"num":0,"label":"초기 입장","exchanges":[]})
        database.update_session_phase(session["id"], "initial")
        await websocket.send_json({"type":"round_event","event":"round_start",
                                   "round":0,"round_label":"초기 입장"})

        if sec_frame:
            for ag in sec_by_mode.get("frame", []):
                p = (f'주제:"{topic}"\n\n'
                     "토론 오프닝. 핵심 쟁점과 방향을 제시하고 초기 입장 발언을 유도하세요. 150자 이내.")
                await run_one(ag, build_user_content(p, attachments), 0, "오프닝", "frame", 1024)

        # ⚡ 초기 입장: 전원 병렬 실행
        # ⚡ 초기 입장: 모드에 따라 다른 지시
        if debate_mode == "oxford":
            phase0_pairs = []
            for ag in active_council:
                side = oxford_sides.get(ag["id"], "pro")
                side_label = "찬성(Pro)" if side == "pro" else "반대(Con)"
                emoji = "✅" if side == "pro" else "❌"
                p = (
                    f'주제: "{topic}"\n\n'
                    f"**[옥스포드 방식 — {emoji} {side_label}]**\n"
                    f"당신은 이 주제에 **{side_label}** 입장입니다.\n"
                    "• 자신의 입장을 지지하는 핵심 논거 3가지\n"
                    "• 예상되는 반대 측 공격에 대한 선제 방어\n"
                    "• 상대방에게 던질 가장 날카로운 도전 질문 1개\n"
                    "이 입장은 토론 내내 변하지 않습니다."
                )
                phase0_pairs.append((ag, build_user_content(p, attachments)))
        elif debate_mode == "socratic":
            p_template = (
                f'주제: "{topic}"\n\n'
                "**[소크라테스 방식]** 오늘 토론은 질문으로만 진행됩니다.\n"
                "초기 발언으로 다음을 제시하세요:\n"
                "• 이 주제의 핵심 전제를 의심하는 근본 질문 2개\n"
                "• 주장이나 답변 없이 오직 깊은 질문만 던지세요"
            )
            phase0_pairs = [(ag, build_user_content(p_template, attachments)) for ag in active_council]
        elif debate_mode == "panel":
            phase0_pairs = []
            for ag in active_council:
                role = ag.get("role", "전문가")
                p = (
                    f'주제: "{topic}"\n\n'
                    f"**[패널 토론 — {role}]**\n"
                    f"{role}로서 이 주제의 핵심 관점을 제시하세요.\n"
                    f"• {role} 분야에서 이 주제가 갖는 의미와 중요성\n"
                    f"• {role}의 시각에서 가장 중요한 논점 2가지\n"
                    "자신의 전문성이 드러나는 구체적 지식을 활용하세요."
                )
                phase0_pairs.append((ag, build_user_content(p, attachments)))
        else:  # free
            p_template = (
                f'주제: "{topic}"\n\n'
                "**초기 입장**을 밝혀주세요.\n"
                "• 핵심 논거 3가지 — 주장마다 한 문장으로 압축\n"
                "• 이 주제에서 자신이 가장 날카롭게 파고들 각도 1개\n"
                "• 다른 참여자에게 던지고 싶은 도발적 질문 1개\n"
                "• 자신의 페르소나(역할)에 충실하게 응답하세요"
            )
            phase0_pairs = [(ag, build_user_content(p_template, attachments)) for ag in active_council]

        log.info(f"[{session['id'][:8]}] Phase0 병렬 시작  n={len(phase0_pairs)}  mode={debate_mode}")
        await run_parallel(phase0_pairs, 0, "초기 입장", label="phase0")

        await save_checkpoint(0)
        await websocket.send_json({
            "type":"round_event","event":"round_end","round":0,"round_label":"초기 입장",
            "exchange_count":cm.exchange_count(),"estimated_tokens":cm.total_estimated_tokens(),
        })

    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    # PHASE 1+: 라운드별 토론
    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    database.update_session_phase(session["id"], "debate")

    for round_num in range(start_round if resume else 1, debate_rounds + 1):
        if round_num in completed_rounds:
            log.debug(f"[{session['id'][:8]}] 라운드 {round_num} 이미 완료 — 스킵")
            continue

        round_label = get_round_label(round_num, debate_rounds)
        st.step(f"라운드 {round_num} 시작 ({round_label})",
                active=len(active_council), bench=len(bench_council))
        database.ensure_round(session["id"], round_num, round_label)
        session["rounds"].append({"num":round_num,"label":round_label,"exchanges":[]})

        await websocket.send_json({
            "type":"round_event","event":"round_start","round":round_num,
            "round_label":round_label,
            "active_agents":[{"id":a["id"],"name":a["name"],"emoji":a.get("emoji","")} for a in active_council],
        })

        # SWAP
        if swap_every_n > 0 and round_num > 1 and (round_num-1) % swap_every_n == 0:
            await do_swap(round_num)

        # 토론 리더 프레이밍
        if sec_frame and round_num >= 1:
            await run_sec("frame", round_num, round_label)
        if sec_frame and round_num >= 2:
            await run_sec("synthesize", round_num, round_label)

        # ⚡ Council 발언: 히스토리는 gather 전 1회 빌드해 공유
        context  = cm.build_context()
        total_ex = cm.exchange_count()
        bench_str = (", ".join(f"{a.get('emoji','')} {a['name']}" for a in bench_council)
                     if bench_council else "없음")
        token_est = cm.total_estimated_tokens()
        log.info(f"[{session['id'][:8]}] R{round_num} 컨텍스트  "
                 f"exchanges={total_ex}  tokens≈{token_est:,}  bench={bench_str[:40]}")

        council_pairs = []
        # 라운드별 긴장도 설계
        if round_num == 1:
            round_directive = (
                "이전 발언들을 읽고 **한 명 이상을 직접 호명**하며 반박 또는 동의하세요.\n"
                "• 상대 주장의 어느 부분이 왜 틀렸는지 명시\n"
                "• 새로운 근거·데이터 추가\n"
                "• 자신의 핵심 주장 한 문장으로 정리"
            )
        elif round_num < debate_rounds:
            fire = "🔥" * min(round_num, 4)
            round_directive = (
                f"심화 단계 {fire} — **반드시 한 명을 지목해 논리적 약점을 파고드세요**.\n"
                "• '@이름' 형식으로 직접 호명하여 반박\n"
                "• 상대 논거의 허점 또는 반례 제시\n"
                "• 아직 아무도 꺼내지 않은 새 관점 1개 필수"
            )
        else:
            round_directive = (
                "**최종 라운드** — 자신의 최종 입장을 선명히 하세요.\n"
                "• 가장 강력했던 반론에 대한 최종 답변\n"
                "• 인정할 부분이 있다면 솔직히 밝히기\n"
                "• 핵심 주장을 3문장 이하로 압축\n"
                "• 이 토론에서 해결되지 않은 핵심 질문 1개 제시"
            )

        for agent in list(active_council):
            recent_others = [
                f"{a.get('emoji','')} {a['name']}"
                for a in active_council if a["id"] != agent["id"]
            ]
            mention_hint = f"대화 상대: {', '.join(recent_others[:3])}" if recent_others else ""
            mode_directive = get_mode_directive(debate_mode, agent, round_num, debate_rounds,
                                                oxford_side=oxford_sides.get(agent["id"], ""))

            p = (f'주제: "{topic}"\n\n'
                 f"=== 전체 토론 히스토리 ({total_ex}개 발언) ===\n{context}\n\n"
                 f"=== {round_label} · {agent.get('emoji','')} **{agent['name']}** 차례 ===\n"
                 f"{mention_hint}\n\n"
                 f"{round_directive}\n"
                 + (f"\n{mode_directive}\n" if mode_directive else "")
                 + f"\n[벤치 에이전트: {bench_str}]")
            council_pairs.append((agent, p))

        await run_parallel(council_pairs, round_num, round_label, label="council")

        # 중재자
        if sec_interject:
            round_exs = cm.get_round_exchanges(round_num)
            if _detect_repetition(round_exs):
                await run_sec("moderate", round_num, round_label,
                              hint=f"{round_num}라운드 반복 패턴 감지")

        # 발전자 + opt-in
        if sec_interject:
            dev_results = await run_sec("develop", round_num, round_label)
            if enable_opt and dev_results:
                for dt in dev_results:
                    for ag in _parse_opt_in(dt, bench_council):
                        if ag in bench_council:
                            bench_council.remove(ag); active_council.append(ag)
                            await _send_participation(
                                websocket, session["id"], "opt_in", ag, round_num,
                                "발전자 초대")

        # 정리자 + digest
        if sec_interject:
            await run_sec("summarize", round_num, round_label)
            if round_num >= 2:
                digest = await cm.compress_round(round_num-1)
                if digest:
                    await websocket.send_json({
                        "type":"digest_update","round":round_num-1,
                        "digest":digest.digest_text,
                        "chars_saved":digest.chars_before-digest.chars_after,
                    })

        # ★ 체크포인트 저장 (매 라운드 종료 후)
        await save_checkpoint(round_num)

        await websocket.send_json({
            "type":"round_event","event":"round_end","round":round_num,
            "round_label":round_label,"exchange_count":cm.exchange_count(),
            "estimated_tokens":cm.total_estimated_tokens(),
            "active_agents":[{"id":a["id"],"name":a["name"],"emoji":a.get("emoji","")} for a in active_council],
            "bench_agents": [{"id":a["id"],"name":a["name"],"emoji":a.get("emoji","")} for a in bench_council],
        })

    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    # PHASE 2: 세션 종료 간사
    # ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

    database.update_session_phase(session["id"], "secretary")

    final_digest = await cm.compress_round(debate_rounds)
    if final_digest:
        await websocket.send_json({
            "type":"digest_update","round":debate_rounds,
            "digest":final_digest.digest_text,
            "chars_saved":final_digest.chars_before-final_digest.chars_after,
        })

    database.update_session_phase(session["id"], "secretary")

    final_digest = await cm.compress_round(debate_rounds)
    if final_digest:
        await websocket.send_json({
            "type":"digest_update","round":debate_rounds,
            "digest":final_digest.digest_text,
            "chars_saved":final_digest.chars_before-final_digest.chars_after,
        })

    # ── 최종 평결 라운드 (새 추가) ──────────────────────────────────────────
    # 각 에이전트가 토론 결과에 대한 최종 한 줄 평결 제출
    if active_council:
        verdict_context = cm.build_context()
        verdict_pairs = []
        for agent in active_council:
            if debate_mode == "oxford":
                side = oxford_sides.get(agent["id"], "pro")
                side_label = "찬성(Pro)" if side == "pro" else "반대(Con)"
                emoji = "✅" if side == "pro" else "❌"
                vp = (
                    f'주제: "{topic}"\n\n{verdict_context}\n\n'
                    f"**[최종 평결 — {emoji} {side_label}]**\n"
                    f"당신은 {side_label} 팀으로 토론했습니다. 다음에 답하세요:\n"
                    "1. 자신의 팀이 가장 강력했던 논거 1개\n"
                    "2. 상대 팀에서 가장 인정할 수밖에 없었던 논거 1개\n"
                    "3. 이 토론의 최종 승자는 어느 팀이라 생각하는가?\n"
                    "3문장 이내로 간결하게."
                )
            elif debate_mode == "socratic":
                vp = (
                    f'주제: "{topic}"\n\n{verdict_context}\n\n'
                    "**[소크라테스 최종 평결]**\n"
                    "이 토론을 통해 다음을 정리하세요:\n"
                    "1. 우리가 당연하다고 여겼으나 실제로는 검증이 필요한 전제 1개\n"
                    "2. 이 토론에서 가장 깊이 파고들었던 질문이 드러낸 핵심 통찰\n"
                    "3. 아직 우리가 묻지 못한 가장 중요한 질문\n"
                    "3문장 이내로 간결하게."
                )
            else:
                vp = (
                    f'주제: "{topic}"\n\n{verdict_context}\n\n'
                    "**[최종 평결]** 토론이 끝났습니다. 다음에 답하세요:\n"
                    "1. 이 토론에서 가장 설득력 있었던 주장 (이름 + 이유 한 줄)\n"
                    "2. 자신의 최종 입장 (처음과 변했다면 무엇이 바뀌었나)\n"
                    "3. 이 주제에서 가장 중요한 미해결 질문 한 가지\n"
                    "3문장 이내로 간결하게."
                )
            verdict_pairs.append((agent, vp))

        log.info(f"[{session['id'][:8]}] 최종 평결 라운드 시작  n={len(verdict_pairs)}")
        await run_parallel(verdict_pairs, debate_rounds+1, "최종 평결", label="verdict")

    await run_sec("minutes", debate_rounds+1, "회의록")
    await run_sec("report",  debate_rounds+1, "보고서")

    # 완료 처리
    database.update_session_phase(session["id"], "done")
    database.delete_checkpoint(session["id"])  # 완료 시 체크포인트 삭제

    html = export_html(session)
    hp = sessions_dir / session["id"] / "full_conversation.html"
    hp.parent.mkdir(parents=True, exist_ok=True)
    hp.write_text(html, encoding="utf-8")
    (sessions_dir / session["id"] / "session.json").write_text(
        json.dumps(session, ensure_ascii=False, indent=2), encoding="utf-8")

    st.done(f"세션 완료 — {debate_rounds}라운드  총발언={cm.exchange_count()}  tokens={cm.total_estimated_tokens()}")
    await websocket.send_json({"type":"done","session_id":session["id"]})

    # 웹훅 발화 (비동기, 오류 무시)
    try:
        import main as _main
        await _main.fire_webhooks("debate_done", {
            "session_id": session["id"],
            "topic": topic,
            "rounds": debate_rounds,
            "exchanges": cm.exchange_count(),
            "mode": debate_mode,
        })
    except Exception:
        pass
