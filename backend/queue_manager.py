"""
queue_manager.py — 배치 토론 큐 (Batch Debate Queue)

■ 사용 목적
─────────────────────────────────────────────────────────────────
여러 토론 주제를 큐에 등록하고 순차 실행.
각 토론 완료 시 자동 요약 + 채점 + 입장 추적 옵션.

■ 큐 상태
  pending  → running → done | failed

■ 트레이드오프
─────────────────────────────────────────────────────────────────
- SQLite 기반 단순 큐. Celery/Redis 수준의 분산 처리 아님.
  → 동시 실행 불가 (항목 1개씩 순차). 동시성 필요하면 Redis Queue 전환 권장.
- 서버 재시작 시 running → pending 복구 처리 포함.
─────────────────────────────────────────────────────────────────
"""

import json
import time
import asyncio
from pathlib import Path
import db as database


# ─── 큐 아이템 ────────────────────────────────────────────────────────────────

def enqueue(
    *,
    topic: str,
    council_ids: list[int],
    secretary_ids: list[int],
    rounds: int = 3,
    streaming: bool = False,   # 배치는 스트리밍 OFF 기본
    rag_enabled: bool = True,
    auto_score: bool = True,
    auto_stance: bool = True,
    auto_summary: bool = True,
    priority: int = 0,         # 높을수록 먼저 실행
    label: str = "",
) -> str:
    """큐에 토론 추가. job_id 반환."""
    import uuid
    job_id = str(uuid.uuid4())[:10]
    config = {
        "topic": topic,
        "council_ids": council_ids,
        "secretary_ids": secretary_ids,
        "rounds": rounds,
        "streaming": streaming,
        "rag_enabled": rag_enabled,
        "auto_score": auto_score,
        "auto_stance": auto_stance,
        "auto_summary": auto_summary,
    }
    database.save_queue_item({
        "id": job_id,
        "label": label or topic[:40],
        "config_json": json.dumps(config, ensure_ascii=False),
        "status": "pending",
        "priority": priority,
        "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    })
    return job_id


def list_queue() -> list[dict]:
    items = database.list_queue_items()
    for item in items:
        try:
            item["config"] = json.loads(item.get("config_json", "{}"))
        except Exception:
            item["config"] = {}
    return items


def get_queue_item(job_id: str) -> dict | None:
    item = database.get_queue_item(job_id)
    if item:
        try:
            item["config"] = json.loads(item.get("config_json", "{}"))
        except Exception:
            item["config"] = {}
    return item


def cancel_queue_item(job_id: str) -> bool:
    """pending 상태만 취소 가능."""
    return database.update_queue_status(job_id, "cancelled", condition_status="pending")


def delete_queue_item(job_id: str) -> bool:
    return database.delete_queue_item(job_id)


def recover_stale_running() -> int:
    """서버 재시작 시 running 상태로 남은 항목을 pending으로 복구."""
    return database.reset_running_queue_items()


# ─── 큐 실행기 ────────────────────────────────────────────────────────────────

class QueueRunner:
    """
    단일 워커 큐 실행기.
    FastAPI lifespan에서 백그라운드 태스크로 실행.
    """
    def __init__(self):
        self._running = False
        self._stop_event = asyncio.Event()
        self._current_job_id: str | None = None

    @property
    def is_running(self) -> bool:
        return self._running

    @property
    def current_job_id(self) -> str | None:
        return self._current_job_id

    def stop(self):
        self._stop_event.set()

    async def run_forever(self, sessions_dir: Path, api_key: str):
        """큐를 지속적으로 폴링하며 처리."""
        import anthropic
        from debate import run_debate_session
        import scorer as scorer_module
        import stance as stance_module
        import summary as summary_module
        from agents import ALL_AGENTS

        recover_stale_running()
        self._running = True

        while not self._stop_event.is_set():
            item = database.pop_next_queue_item()
            if not item:
                await asyncio.sleep(3)
                continue

            job_id = item["id"]
            self._current_job_id = job_id
            config: dict = {}
            try:
                config = json.loads(item.get("config_json", "{}"))
            except Exception:
                pass

            database.update_queue_status(job_id, "running")
            start_t = time.time()

            try:
                import uuid
                client = anthropic.Anthropic(api_key=api_key)
                session_id = str(uuid.uuid4())
                session: dict = {
                    "id": session_id, "topic": config.get("topic", ""),
                    "rounds": [], "sec_responses": [],
                    "created_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                    "config": config,
                }

                # 배치 모드: WebSocket 대신 더미 ws
                class _DummyWS:
                    async def send_json(self, _): pass

                await run_debate_session(
                    config=config, session=session,
                    websocket=_DummyWS(), client=client,
                    sessions_dir=sessions_dir,
                )

                # 자동 후처리
                post_tasks: list[str] = []
                all_exs = []
                agent_map = {a["id"]: a for a in ALL_AGENTS}

                for rnd in session.get("rounds", []):
                    for ex in rnd.get("exchanges", []):
                        ag = agent_map.get(ex["agent_id"], {})
                        all_exs.append({
                            "agent_id": ex["agent_id"],
                            "agent_name": ag.get("name", ""),
                            "agent_role": ag.get("role", ""),
                            "text": ex["text"],
                            "round": rnd["num"],
                        })

                if config.get("auto_score") and all_exs:
                    await scorer_module.score_session(
                        client=client, session_id=session_id,
                        topic=config["topic"], exchanges=all_exs,
                    )
                    post_tasks.append("scored")

                if config.get("auto_stance") and all_exs:
                    by_round = {}
                    for ex in all_exs:
                        r = ex["round"]
                        by_round.setdefault(r, []).append(ex)
                    await stance_module.track_session_stances(
                        client=client, session_id=session_id,
                        topic=config["topic"],
                        exchanges_by_round=list(by_round.values()),
                    )
                    post_tasks.append("stance")

                if config.get("auto_summary"):
                    await summary_module.generate_summary(
                        client=client, session_id=session_id,
                        topic=config["topic"], session=session,
                    )
                    post_tasks.append("summary")

                elapsed = int(time.time() - start_t)
                database.update_queue_done(job_id, session_id, elapsed, ",".join(post_tasks))

            except Exception as e:
                elapsed = int(time.time() - start_t)
                database.update_queue_failed(job_id, str(e)[:500], elapsed)

            finally:
                self._current_job_id = None
                await asyncio.sleep(1)

        self._running = False


# 전역 싱글턴
queue_runner = QueueRunner()
