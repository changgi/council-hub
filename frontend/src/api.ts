import type {
  Agent, Attachment, DebateConfig, SessionMeta, SessionStats,
  TokenStats, PresetTopic, CustomAgentDraft, DebateTemplate, AgentGroup, AgentGroupMeta, Reactions,
} from "./types";

// ── 서버 주소 ────────────────────────────────────────────────────────────
// 기본은 **같은 출처**(빈 문자열) — 백엔드가 frontend/dist 를 직접 서빙할 때(/:8765)와
// Vite 개발 서버의 프록시(/:3000 → :8000) 모두 이대로 동작한다.
// 다른 곳의 API 를 쓰려면 .env 의 VITE_API_URL 로 지정한다.
const BASE = (import.meta as any).env?.VITE_API_URL || "";
const WS_ORIGIN = BASE
  ? BASE.replace(/^http/, "ws")
  : `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}`;

// ── 원격 접근 토큰 ────────────────────────────────────────────────────────
// 원격(HOST=0.0.0.0)으로 띄운 서버는 /api 에 COUNCIL_API_TOKEN 을 요구한다.
// http://<서버>/?token=<토큰> 으로 한 번 열면 여기에 저장되고 주소창에서는 지운다.
const TOKEN_KEY = "council_api_token";
function loadTokenFromUrl(): void {
  try {
    const u = new URL(location.href);
    const t = u.searchParams.get("token");
    if (!t) return;
    localStorage.setItem(TOKEN_KEY, t);
    u.searchParams.delete("token");
    history.replaceState(null, "", u.pathname + (u.search || "") + u.hash);
  } catch { /* localStorage 없이도 동작에는 지장 없음 */ }
}
loadTokenFromUrl();

export const apiToken = (): string => {
  try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; }
};
export const setApiToken = (t: string): void => {
  try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch {}
};
/** 원격 접근용 헤더 — App.tsx 의 직접 fetch() 도 이걸 쓴다. */
export const authHeaders = (): Record<string, string> => {
  const t = apiToken();
  return t ? { "X-API-Token": t } : {};
};

// ── 프론트엔드 로거 ──────────────────────────────────────────────────────
const LOG_LEVEL = (import.meta as any).env?.VITE_LOG_LEVEL || "debug";
type LogLevel = "debug"|"info"|"warn"|"error";
const LEVELS: Record<LogLevel,number> = { debug:0, info:1, warn:2, error:3 };
const minLv = LEVELS[LOG_LEVEL as LogLevel] ?? 0;

const fmtTime = () => new Date().toISOString().slice(11,23);

const clog = {
  debug: (...a: any[]) => minLv<=0 && console.debug(`%c${fmtTime()} [API] DEBUG`, "color:#888", ...a),
  info:  (...a: any[]) => minLv<=1 && console.info (`%c${fmtTime()} [API] INFO `, "color:#4caf50", ...a),
  warn:  (...a: any[]) => minLv<=2 && console.warn (`%c${fmtTime()} [API] WARN `, "color:#ff9800", ...a),
  error: (...a: any[]) => minLv<=3 && console.error(`%c${fmtTime()} [API] ERROR`, "color:#f44336", ...a),
};

export { clog as apiLog };

const req = async (path: string, opts: RequestInit = {}) => {
  const t0 = performance.now();
  const method = (opts.method || "GET").toUpperCase();
  clog.debug(`→ ${method} ${path}`);
  const headers = new Headers(opts.headers as HeadersInit | undefined);
  const t = apiToken();
  if (t && !headers.has("X-API-Token")) headers.set("X-API-Token", t);
  try {
    const res = await fetch(`${BASE}${path}`, { ...opts, headers });
    const ms = Math.round(performance.now() - t0);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const msg = (err as any).detail || `HTTP ${res.status}`;
      const hint = (res.status === 401 && !t)
        ? " — 주소 뒤에 ?token=<토큰> 을 붙여 한 번 열면 기억합니다"
        : "";
      clog.error(`✗ ${method} ${path} → ${res.status}  ${ms}ms  "${msg}"`);
      throw new Error(msg + hint);
    }
    clog.debug(`✓ ${method} ${path} → ${res.status}  ${ms}ms`);
    return res;
  } catch(e: any) {
    const ms = Math.round(performance.now() - t0);
    if (!e.message.startsWith("HTTP")) {
      clog.error(`✗ ${method} ${path} 네트워크 오류  ${ms}ms  ${e.message}`);
    }
    throw e;
  }
};
const j = (path: string, opts?: RequestInit) => req(path, opts).then(r => r.json());
const dl = (blob: Blob, name: string) => {
  const u = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: u, download: name }).click();
  URL.revokeObjectURL(u);
};
const JSON_OPTS = { "Content-Type": "application/json" };

// ─── Agents ──────────────────────────────────────────────────────────────────
export const fetchAgents = (): Promise<Agent[]> => j("/api/agents").then(d => d.agents);
export const fetchAgentPersona = (id: number): Promise<string> => j(`/api/agents/${id}/persona`).then(d => d.persona);
export const updateAgentPersona = (id: number, persona: string) => req(`/api/agents/${id}/persona`, { method: "PUT", headers: JSON_OPTS, body: JSON.stringify({ persona }) });
export const resetAgentPersona = (id: number) => req(`/api/agents/${id}/persona/reset`, { method: "POST" });
export const fetchAgentGroups = (): Promise<AgentGroup[]> => j("/api/agent-groups").then(d => d.groups);
export const fetchAgentGroupMeta = () => j("/api/agent-group-meta").then(d => d.groups as import("./types").AgentGroupMeta[]);

// ─── Custom Agents ────────────────────────────────────────────────────────────
export const fetchCustomAgents = (): Promise<any[]> => j("/api/custom-agents").then(d => d.agents);
export const createCustomAgent = (body: CustomAgentDraft): Promise<Agent> => j("/api/custom-agents", { method: "POST", headers: JSON_OPTS, body: JSON.stringify(body) });
export const updateCustomAgent = (id: number, body: CustomAgentDraft): Promise<Agent> => j(`/api/custom-agents/${id}`, { method: "PUT", headers: JSON_OPTS, body: JSON.stringify(body) });
export const deleteCustomAgent = (id: number) => req(`/api/custom-agents/${id}`, { method: "DELETE" });

// ─── Templates ────────────────────────────────────────────────────────────────
export const fetchTemplates = (): Promise<DebateTemplate[]> => j("/api/templates").then(d => d.templates);
export const createTemplate = (body: Omit<DebateTemplate, "id"|"created_at"|"used_count">): Promise<DebateTemplate> => j("/api/templates", { method: "POST", headers: JSON_OPTS, body: JSON.stringify(body) });
export const deleteTemplate = (id: string) => req(`/api/templates/${id}`, { method: "DELETE" });
export const useTemplate = (id: string): Promise<DebateTemplate> => j(`/api/templates/${id}/use`, { method: "POST" });

// ─── Presets & Tags ───────────────────────────────────────────────────────────
export const fetchPresets = (): Promise<PresetTopic[]> => j("/api/presets").then(d => d.presets);
export const fetchAllTags = (): Promise<string[]> => j("/api/tags").then(d => d.tags);
export const getSessionTags = (id: string): Promise<string[]> => j(`/api/sessions/${id}/tags`).then(d => d.tags);
export const setSessionTags = (id: string, tags: string[]) => req(`/api/sessions/${id}/tags`, { method: "PUT", headers: JSON_OPTS, body: JSON.stringify({ tags }) });

// ─── Reactions ────────────────────────────────────────────────────────────────
export const fetchReactions = (sessionId: string): Promise<Reactions> => j(`/api/sessions/${sessionId}/reactions`).then(d => d.reactions);
export const toggleReaction = (sessionId: string, agentId: number, roundNum: number, reaction: string): Promise<{ result: string; reactions: Reactions }> =>
  j(`/api/sessions/${sessionId}/react`, { method: "POST", headers: JSON_OPTS, body: JSON.stringify({ agent_id: agentId, round_num: roundNum, reaction }) });

// ─── Sessions ─────────────────────────────────────────────────────────────────
export const fetchSessionsList = (search = "", tag = "", fullText = false): Promise<SessionMeta[]> => {
  const p = new URLSearchParams({ limit: "100" });
  if (search) p.set("search", search);
  if (tag) p.set("tag", tag);
  if (fullText) p.set("full_text", "true");
  return j(`/api/sessions?${p}`).then(d => d.sessions);
};
export const fetchSessionFull = (id: string) => j(`/api/sessions/${id}`);
export const deleteSession = (id: string) => req(`/api/sessions/${id}`, { method: "DELETE" });
export const fetchSessionStats = (id: string): Promise<SessionStats> => j(`/api/sessions/${id}/stats`);
export const fetchTokenStats = (id: string): Promise<TokenStats> => j(`/api/sessions/${id}/tokens`);
export const fetchNote = (id: string): Promise<string> => j(`/api/sessions/${id}/note`).then(d => d.note);
export const saveNote = (id: string, note: string) => req(`/api/sessions/${id}/note`, { method: "PUT", headers: JSON_OPTS, body: JSON.stringify({ note }) });

// ─── Files ────────────────────────────────────────────────────────────────────
export const uploadFile = async (file: File): Promise<Attachment> => {
  const form = new FormData(); form.append("file", file);
  const d = await j("/api/upload", { method: "POST", body: form });
  return { id: d.file_id, type: /\.(jpg|jpeg|png|gif|webp)$/i.test(file.name) ? "image" : "file", filename: d.filename, path: d.path, size: d.size };
};
export const fetchLink = async (url: string): Promise<Attachment> => {
  const d = await j(`/api/fetch-link?url=${encodeURIComponent(url)}`, { method: "POST" });
  return { id: crypto.randomUUID(), type: "link", url: d.url, title: d.title || url, content: d.content || "" };
};

// ─── Export ───────────────────────────────────────────────────────────────────
export const exportHtml = async (id: string) => dl(await (await req(`/api/sessions/${id}/export/html`)).blob(), `council-${id.slice(0,8)}.html`);
export const exportMd   = async (id: string) => dl(await (await req(`/api/sessions/${id}/export/md`)).blob(), `council-${id.slice(0,8)}-speeches.zip`);
export const exportJson = async (id: string) => dl(await (await req(`/api/sessions/${id}/export/json`)).blob(), `council-${id.slice(0,8)}.json`);
export const exportSingleExchange = async (sid: string, agentId: number, roundNum: number, name: string, label: string) => {
  const p = new URLSearchParams({ agent_id: String(agentId), round_num: String(roundNum) });
  dl(await (await req(`/api/sessions/${sid}/export/exchange?${p}`)).blob(), `${name}-${label}.md`);
};

// ─── WebSocket with auto-reconnect (v5) ──────────────────────────────────────
export function createDebateWS(
  config: DebateConfig,
  handlers: {
    onSessionStart: (id: string, meta: any) => void;
    onAgentThinking: (agentId: number, round: number) => void;
    onExchange: (agentId: number, round: number, label: string, text: string, inp: number, out: number) => void;
    onExchangeStart: (agentId: number, round: number, label: string, isSec: boolean, secMode: string) => void;
    onExchangeChunk: (agentId: number, round: number, text: string, secMode: string) => void;
    onExchangeEnd: (agentId: number, round: number, label: string, text: string, isSec: boolean, inp: number, out: number, cost: number, secMode: string, provider?: string, model?: string, ts?: number) => void;
    onSecretary: (agentId: number, text: string) => void;
    onDone: (id: string) => void;
    onError: (message: string) => void;
    onReconnect?: (attempt: number) => void;
    // v5 new
    onParticipation?: (evt: any) => void;
    onDigestUpdate?: (round: number, digest: string, charsSaved: number) => void;
    onRoundEvent?: (evt: any) => void;
    onThinkingProgress?: (evt: any) => void;
    onParallelDone?: (evt: any) => void;
  }
): { close: () => void } {
  let closed = false;
  let sessionStarted = false;
  let attempt = 0;
  let ws: WebSocket;

  function connect() {
    const t = apiToken();
    const wsUrl = `${WS_ORIGIN}/ws/debate${t ? `?token=${encodeURIComponent(t)}` : ""}`;
    clog.info(`[WS] 연결 시도  attempt=${attempt+1}  url=${WS_ORIGIN}/ws/debate`);
    ws = new WebSocket(wsUrl);
    const t0 = performance.now();

    ws.onopen = () => {
      attempt = 0;
      clog.info(`[WS] 연결 성공  ${Math.round(performance.now()-t0)}ms`);
      clog.debug(`[WS] 설정 전송  topic=${(config as any).topic?.slice(0,30)}  rounds=${(config as any).rounds}  streaming=${(config as any).streaming}`);
      ws.send(JSON.stringify(config));
    };

    ws.onmessage = ({ data }) => {
      try {
        const msg = JSON.parse(data);
        // 청크는 debug만, 나머지는 info
        if (msg.type === "exchange_chunk") {
          clog.debug(`[WS] ← exchange_chunk  agent=${msg.agent_id}  chars=${msg.text?.length||0}`);
        } else if (msg.type === "exchange_end") {
          clog.info(`[WS] ← exchange_end  agent=${msg.agent_id}  R${msg.round}  in=${msg.input_tokens} out=${msg.output_tokens} cost=$${(msg.cost_usd||0).toFixed(4)}  chars=${msg.full_text?.length||0}`);
        } else if (msg.type === "error") {
          clog.error(`[WS] ← error  "${msg.message}"`);
        } else {
          clog.info(`[WS] ← ${msg.type}`, msg.session_id ? `sid=${msg.session_id.slice(0,8)}` : "");
        }

        switch (msg.type) {
          case "session_start":
            sessionStarted = true;
            handlers.onSessionStart(msg.session_id!, msg);
            break;
          case "resume_start":
            sessionStarted = true;
            clog.info(`[WS] 세션 재개  completed=${JSON.stringify(msg.completed_rounds)}  from=R${msg.resume_from_round}  exchanges=${msg.restored_exchanges}`);
            handlers.onSessionStart(msg.session_id!, msg);
            break;
          case "checkpoint_saved":
            clog.info(`[WS] 체크포인트  R${msg.round}  exchanges=${msg.exchange_count}  tokens=${msg.estimated_tokens}`);
            break;
          case "agent_thinking":  handlers.onAgentThinking(msg.agent_id!, msg.round!); break;
          case "exchange":        handlers.onExchange(msg.agent_id!, msg.round!, msg.round_label!, msg.text!, msg.input_tokens??0, msg.output_tokens??0); break;
          case "exchange_start":  handlers.onExchangeStart(msg.agent_id!, msg.round!, msg.round_label!, !!msg.is_secretary, msg.sec_mode||""); break;
          case "exchange_chunk":  handlers.onExchangeChunk(msg.agent_id!, msg.round!, msg.text!, msg.sec_mode||""); break;
          case "exchange_end":    handlers.onExchangeEnd(msg.agent_id!, msg.round!, msg.round_label!, msg.full_text!, !!msg.is_secretary, msg.input_tokens??0, msg.output_tokens??0, msg.cost_usd??0, msg.sec_mode||"", msg.provider, msg.model, msg.ts); break;
          case "secretary":       handlers.onSecretary(msg.agent_id!, msg.text!); break;
          case "done":            closed = true; clog.info(`[WS] 토론 완료  sid=${msg.session_id?.slice(0,8)}`); handlers.onDone(msg.session_id!); break;
          case "error":           handlers.onError(msg.message || "오류"); break;
          // v5
          case "participation_event": handlers.onParticipation?.(msg); break;
          case "digest_update":   clog.info(`[WS] 다이제스트  R${msg.round}  saved=${msg.chars_saved}chars`); handlers.onDigestUpdate?.(msg.round!, msg.digest!, msg.chars_saved||0); break;
          case "round_event":     handlers.onRoundEvent?.(msg); break;
          case "thinking_progress":
            clog.debug(`[WS] ⏱ 진행  R${msg.round}  ${msg.done_n}/${msg.total_n}  ${msg.elapsed_ms}ms  label=${msg.label}`);
            handlers.onThinkingProgress?.(msg);
            break;
          case "parallel_done":
            clog.info(`[WS] ⚡ 병렬완료  R${msg.round}  n=${msg.n}  ${msg.total_ms}ms  label=${msg.label}`);
            handlers.onParallelDone?.(msg);
            break;
          default:
            clog.warn(`[WS] 알 수 없는 메시지 타입: ${msg.type}`);
        }
      } catch(e) {
        clog.error("[WS] 메시지 파싱 오류", e);
      }
    };

    ws.onerror = (e) => {
      clog.error(`[WS] 소켓 오류  sessionStarted=${sessionStarted}`, e);
      if (!sessionStarted) handlers.onError("WebSocket 연결 오류");
    };

    ws.onclose = (e) => {
      const ms = Math.round(performance.now()-t0);
      clog.warn(`[WS] 연결 종료  code=${e.code}  clean=${e.wasClean}  reason=${e.reason||"-"}  uptime=${ms}ms`);
      if (!closed && !sessionStarted && attempt < 3) {
        const delay = Math.min(1000 * 2 ** attempt, 8000);
        clog.info(`[WS] 재연결 예약  delay=${delay}ms  attempt=${attempt+1}`);
        setTimeout(connect, delay);
        handlers.onReconnect?.(++attempt);
      } else if (!closed && !sessionStarted) {
        clog.error("[WS] 재연결 한도 초과");
        handlers.onError("연결 재시도 실패");
      }
    };
  }
  connect();
  return { close: () => { closed = true; ws?.close(); } };
}


// ─── Pipeline / RAG ───────────────────────────────────────────────────────────
export const fetchPipelineDocs = () => j("/api/pipeline/documents");

export const ingestFile = async (file: File): Promise<any> => {
  const form = new FormData();
  form.append("file", file);
  return j("/api/pipeline/ingest-file", { method: "POST", body: form });
};

export const ingestText = (text: string, title: string): Promise<any> =>
  j("/api/pipeline/ingest-text", { method: "POST", headers: JSON_OPTS, body: JSON.stringify({ text, title }) });

export const deleteDoc = (docId: string) =>
  req(`/api/pipeline/documents/${docId}`, { method: "DELETE" });

export const searchRAG = (q: string, topK = 5): Promise<any> =>
  j(`/api/pipeline/search?q=${encodeURIComponent(q)}&top_k=${topK}`);

// ─── Observability ────────────────────────────────────────────────────────────
export const fetchObsSummary = (sessionId: string): Promise<any> =>
  j(`/api/observability/sessions/${sessionId}`);

export const fetchObsTraces = (sessionId: string): Promise<any> =>
  j(`/api/observability/sessions/${sessionId}/traces`);

export const purgeTraces = (days = 30) =>
  req(`/api/observability/purge?days=${days}`, { method: "POST" });

// ─── Scoring ─────────────────────────────────────────────────────────────────
export const scoreSession = (sessionId: string) =>
  req(`/api/sessions/${sessionId}/score`, { method: "POST" });
export const fetchScores = (sessionId: string): Promise<any> =>
  j(`/api/sessions/${sessionId}/scores`);

// ─── Stance ──────────────────────────────────────────────────────────────────
export const trackStance = (sessionId: string) =>
  req(`/api/sessions/${sessionId}/stance`, { method: "POST" });
export const fetchStances = (sessionId: string): Promise<any> =>
  j(`/api/sessions/${sessionId}/stances`);

// ─── Summary ─────────────────────────────────────────────────────────────────
export const summarizeSession = (sessionId: string): Promise<any> =>
  req(`/api/sessions/${sessionId}/summarize`, { method: "POST" }).then(r => r.json());
export const fetchSummary = (sessionId: string): Promise<any> =>
  j(`/api/sessions/${sessionId}/summary`);

// ─── Queue ───────────────────────────────────────────────────────────────────
export const fetchQueue = (): Promise<any> => j("/api/queue");
export const enqueueDebate = (body: object): Promise<any> =>
  j("/api/queue", { method: "POST", headers: JSON_OPTS, body: JSON.stringify(body) });
export const cancelQueueItem = (jobId: string) =>
  req(`/api/queue/${jobId}`, { method: "DELETE" });

// ─── Analytics ───────────────────────────────────────────────────────────────
export const fetchGlobalStats = (): Promise<any> => j("/api/analytics/global");
export const fetchTopicKeywords = (limit = 20): Promise<any> =>
  j(`/api/analytics/topic-keywords?limit=${limit}`);

// ─── Keywords ────────────────────────────────────────────────────────────────
export const fetchSessionKeywords = (sessionId: string, topK = 20): Promise<any> =>
  j(`/api/sessions/${sessionId}/keywords?top_k=${topK}`);
export const fetchMentionNetwork = (sessionId: string): Promise<any> =>
  j(`/api/sessions/${sessionId}/mention-network`);

// ─── Compare ─────────────────────────────────────────────────────────────────
export const compareSessions = (ids: string[]): Promise<any> =>
  j(`/api/compare?ids=${ids.join(",")}`);

// ─── v5 Engine ───────────────────────────────────────────────────────────────
export const fetchRoundDigests = (sessionId: string): Promise<any> =>
  j(`/api/sessions/${sessionId}/round-digests`);
export const fetchParticipation = (sessionId: string): Promise<any> =>
  j(`/api/sessions/${sessionId}/participation`);

// ─── 세션 재개 / 체크포인트 ───────────────────────────────────────────────────
export const fetchInterruptedSessions = (): Promise<any> =>
  j("/api/sessions/interrupted");
export const fetchCheckpoint = (sessionId: string): Promise<any> =>
  j(`/api/sessions/${sessionId}/checkpoint`);

// ─── Custom Groups ────────────────────────────────────────────────────────────
export const fetchCustomGroups = (): Promise<import("./types").CustomGroup[]> =>
  j("/api/custom-groups").then(d => d.groups);

export const createCustomGroup = (body: Omit<import("./types").CustomGroup, "created_at"|"isBuiltin">): Promise<import("./types").CustomGroup> =>
  j("/api/custom-groups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const updateCustomGroup = (key: string, body: Omit<import("./types").CustomGroup, "created_at"|"isBuiltin">): Promise<import("./types").CustomGroup> =>
  j(`/api/custom-groups/${key}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const deleteCustomGroup = (key: string): Promise<any> =>
  j(`/api/custom-groups/${key}`, { method: "DELETE" });

// ─── AI 페르소나 생성 ─────────────────────────────────────────────────────────
export const generatePersona = (body: {
  name: string; role?: string; group?: string; context?: string;
}): Promise<{ persona: string }> =>
  j("/api/generate-persona", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

// ─── 그룹·에이전트 내보내기 / 가져오기 ──────────────────────────────────────
export const exportGroupsAgents = (): Promise<any> =>
  j("/api/export/groups-agents");

export const importGroupsAgents = (data: any, overwrite = false): Promise<any> =>
  j("/api/import/groups-agents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data, overwrite }),
  });

// ─── 에이전트 단일 채팅 / 순서 변경 ─────────────────────────────────────────
export const agentChat = (body: {
  agent_id: number; message: string; context?: string;
  history?: { role: string; content: string }[];
}): Promise<{
  agent_id: number; agent_name: string; agent_emoji: string;
  agent_color: string; reply: string;
  input_tokens: number; output_tokens: number;
}> =>
  j("/api/agent-chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export const reorderCustomAgents = (orders: { id: number; sort_order: number }[]): Promise<any> =>
  j("/api/custom-agents/reorder", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orders }),
  });

// ─── 그룹별 토론 주제 추천 ────────────────────────────────────────────────────
export const suggestTopics = (body: {
  groups?: string[]; agent_names?: string[]; context?: string; count?: number;
}): Promise<{ topics: { topic: string; category: string; tension: string }[] }> =>
  j("/api/suggest-topics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

// ─── 그룹별 에이전트 통계 ─────────────────────────────────────────────────────
export const fetchAgentGroupStats = (): Promise<{groups: any[]}> =>
  j("/api/analytics/agent-groups");

// ─── 에이전트 채팅 세션 저장 ─────────────────────────────────────────────────
export const saveChatSession = (body: {
  agent_id: number;
  messages: { role: string; content: string; tokens?: number }[];
  summary?: string;
}): Promise<{ session_id: string; saved: number }> =>
  j("/api/agent-chat/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export const fetchChatSessions = (agent_id?: number): Promise<{ sessions: any[] }> =>
  j(`/api/agent-chat/sessions${agent_id ? `?agent_id=${agent_id}` : ""}`);

export const deleteChatSession = (session_id: string): Promise<any> =>
  j(`/api/agent-chat/sessions/${session_id}`, { method: "DELETE" });

// ─── 에이전트 그룹 이동 ────────────────────────────────────────────────────────
export const moveAgentGroup = (agent_id: number, new_group: string): Promise<any> =>
  j(`/api/custom-agents/${agent_id}/group`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agent_id, new_group }),
  });

// ─── 에이전트 CSV 일괄 가져오기 ──────────────────────────────────────────────
export const bulkImportAgents = (agents: {
  name: string; role?: string; group?: string;
  emoji?: string; color?: string; handle?: string;
  persona?: string; sort_order?: number;
}[], overwrite = false): Promise<{ imported: number; skipped: number; errors: string[] }> =>
  j("/api/custom-agents/bulk", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agents, overwrite }),
  });

// ─── 토론 회고 ────────────────────────────────────────────────────────────────
export const generateRetrospective = (session_id: string): Promise<{
  key_arguments: string[];
  consensus: string;
  main_conflict: string;
  strongest_point: string;
  blind_spots: string;
  implications: string;
  followup_questions: string[];
  topic?: string;
  exchange_count?: number;
  raw?: string;
}> =>
  j(`/api/sessions/${session_id}/retrospective`, { method: "POST" });

// ─── 발언 품질 점수 ────────────────────────────────────────────────────────────
export const scoreExchange = (body: {
  text: string; topic?: string; agent_role?: string;
}): Promise<{
  logic: number; evidence: number; originality: number;
  engagement: number; clarity: number; total: number; brief_reason: string;
}> =>
  j("/api/score-exchange", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

// ─── 에이전트 전체 순위 ────────────────────────────────────────────────────────
export const fetchAgentLeaderboard = (limit = 20): Promise<{
  leaderboard: {
    rank: number; agent_id: number; name: string; name_ko: string;
    emoji: string; color: string; role: string; group: string;
    exchange_count: number; session_count: number;
    avg_length: number; total_chars: number;
  }[]
}> =>
  j(`/api/analytics/agent-leaderboard?limit=${limit}`);

// ─── 최종 판정 & 상호작용 네트워크 ──────────────────────────────────────────
export const getFinalVerdict = (session_id: string): Promise<{
  winner: string; winner_reason: string; mvp_argument: string;
  biggest_fallacy: string; key_discovery: string; lesson: string;
  debate_quality: number; quality_reason: string;
}> =>
  j(`/api/sessions/${session_id}/final-verdict`, { method: "POST" });

export const getInteractionNetwork = (session_id: string): Promise<{
  nodes: { id: number; name: string; emoji: string; color: string; exchanges: number }[];
  edges: { source: number; target: number; weight: number }[];
}> =>
  j(`/api/sessions/${session_id}/interaction-network`);

// ─── LLM 프로바이더 설정 ──────────────────────────────────────────────────────
export const fetchLLMProviders = (): Promise<{
  providers: Record<string, { name:string; emoji:string; models:{id:string;label:string;tier:string}[]; default_model:string }>;
}> => j("/api/llm/providers");

export const fetchLLMSettings = (): Promise<{
  settings: { scope:string; provider:string; model:string; temperature:number; max_tokens:number; has_api_key?:boolean }[];
}> => j("/api/llm/settings");

export const saveLLMSetting = (scope: string, body: {
  provider: string; model: string; api_key?: string;
  temperature?: number; max_tokens?: number;
}): Promise<{ ok:boolean }> =>
  j(`/api/llm/settings/${scope}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export const deleteLLMSetting = (scope: string): Promise<{ ok:boolean }> =>
  j(`/api/llm/settings/${scope}`, { method: "DELETE" });

export const resolveLLM = (agentId?: number, groupKey?: string): Promise<{
  provider:string; model:string; temperature:number; max_tokens:number; scope:string;
}> => {
  const params = new URLSearchParams();
  if (agentId !== undefined) params.set("agent_id", String(agentId));
  if (groupKey) params.set("group_key", groupKey);
  return j(`/api/llm/resolve?${params}`);
};

export const testLLMConnection = (body: {
  provider: string; model: string; api_key: string;
}): Promise<{ ok:boolean; response?:string; error?:string }> =>
  j("/api/llm/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

// ─── 커스텀 프로바이더 ──────────────────────────────────────────────────────
export const fetchCustomProviders = (): Promise<{ providers: any[] }> =>
  j("/api/llm/custom-providers");

export const saveCustomProvider = (key: string, body: {
  name: string; emoji: string; base_url: string; api_type: string;
  models: {id:string; label:string; tier:string}[];
  default_model: string; env_key: string;
}): Promise<{ ok:boolean }> =>
  j(`/api/llm/custom-providers/${key}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export const deleteCustomProvider = (key: string): Promise<{ ok:boolean }> =>
  j(`/api/llm/custom-providers/${key}`, { method: "DELETE" });

// ─── 웹훅 ────────────────────────────────────────────────────────────────────
export const fetchWebhooks = (): Promise<{
  webhooks: { id:number; url:string; enabled:boolean; events:string[]; has_secret:boolean }[];
}> => j("/api/webhooks");

export const addWebhook = (body: {
  url: string; enabled?: boolean; events?: string[]; secret?: string;
}): Promise<{ ok:boolean }> =>
  j("/api/webhooks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export const deleteWebhook = (id: number): Promise<{ ok:boolean }> =>
  j(`/api/webhooks/${id}`, { method: "DELETE" });
