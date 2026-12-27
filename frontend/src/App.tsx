import { useState, useRef, useEffect, useCallback, useMemo, createContext, useContext } from "react";
import type {
  Agent, Attachment, DebateSession, Exchange, SecretaryResponse, DebateChannel, DebateChannelConfig,
  AgentStat, SessionStats, TokenStats, PresetTopic, SessionMeta,
  CustomAgentDraft, DebateTemplate, AgentGroup, AgentGroupMeta, CustomGroup, Reactions,
} from "./types";
import {
  fetchAgents, uploadFile, fetchLink, fetchPresets, fetchAgentGroups, fetchAgentGroupMeta,
  fetchCustomGroups, createCustomGroup, updateCustomGroup, deleteCustomGroup,
  generatePersona, exportGroupsAgents, importGroupsAgents,
  agentChat, reorderCustomAgents, suggestTopics, fetchAgentGroupStats,
  saveChatSession, fetchChatSessions, deleteChatSession, moveAgentGroup,
  bulkImportAgents, generateRetrospective, scoreExchange,
  getFinalVerdict, getInteractionNetwork, fetchAgentLeaderboard,
  exportHtml, exportMd, exportJson, exportSingleExchange,
  fetchSessionsList, fetchSessionFull, deleteSession,
  fetchSessionStats, fetchTokenStats, fetchNote, saveNote,
  updateAgentPersona, resetAgentPersona, fetchAgentPersona,
  fetchCustomAgents, createCustomAgent, updateCustomAgent, deleteCustomAgent,
  fetchTemplates, createTemplate, deleteTemplate,
  fetchReactions, toggleReaction,
  fetchAllTags, getSessionTags, setSessionTags,
  fetchPipelineDocs, ingestFile, ingestText, deleteDoc, searchRAG,
  fetchObsSummary, fetchObsTraces,
  scoreSession, fetchScores, trackStance, fetchStances,
  summarizeSession, fetchSummary,
  fetchQueue, enqueueDebate, cancelQueueItem,
  fetchGlobalStats, fetchTopicKeywords,
  fetchSessionKeywords, fetchMentionNetwork,
  compareSessions,
  fetchRoundDigests, fetchParticipation,
  fetchInterruptedSessions, fetchCheckpoint,
  createDebateWS,
  fetchLLMProviders, fetchLLMSettings, saveLLMSetting, deleteLLMSetting,
  resolveLLM, testLLMConnection,
  fetchCustomProviders, saveCustomProvider, deleteCustomProvider,
  fetchWebhooks, addWebhook, deleteWebhook,
  authHeaders,
} from "./api";
import type {
  PipelineDoc, RagChunk, ObsSummary, ObsTrace,
  ArgScore, ScoreLeaderboard, AgentStance, DebateSummary, QueueItem,
} from "./types";

// ─── Theme ────────────────────────────────────────────────────────────────────

const ThemeCtx = createContext<{ dark: boolean; toggle: () => void }>({ dark: true, toggle: () => {} });
const useTheme = () => useContext(ThemeCtx);

const GroupMetaCtx = createContext<AgentGroupMeta[]>([]);
const useGroupMeta = () => useContext(GroupMetaCtx);

// 에이전트 표시 이름 (name_ko 우선)
const agentName = (agent: Agent) => agent.name_ko ?? agent.name;

const DARK = {
  bg: "#010409", sidebar: "#0d1117", card: "#0d1117", card2: "#161b22",
  border: "#21262d", border2: "#30363d", text: "#e6edf3", textMid: "#c9d1d9",
  textDim: "#7d8590", textFaint: "#484f58", textGhost: "#3d444d", textMicro: "#2d333b",
  accent: "#1f6feb", accentTxt: "#4fc3f7", gold: "#ffd54f", green: "#81c784",
};
const LIGHT = {
  bg: "#f4f6f9", sidebar: "#ffffff", card: "#ffffff", card2: "#f1f4f8",
  border: "#cdd3da", border2: "#d5dce5", text: "#1a1e26", textMid: "#24292f",
  textDim: "#4b5563", textFaint: "#6b7280", textGhost: "#9ca3af", textMicro: "#c0c8d2",
  accent: "#1a6cf5", accentTxt: "#1558d6", gold: "#875500", green: "#166534",
};

// ─── Utils ────────────────────────────────────────────────────────────────────

const fmt = (n: number) => n < 1024 ? `${n}B` : n < 1048576 ? `${(n/1024).toFixed(1)}KB` : `${(n/1048576).toFixed(1)}MB`;
const fmtCost = (usd: number) => usd < 0.001 ? `$${usd.toFixed(5)}` : usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(3)}`;

// 에이전트 멘션 하이라이트 (발언 내 이름 강조)
function hlMentions(html: string, agentNames: {name:string; nameKo?:string; color:string}[]): string {
  let result = html;
  for (const ag of agentNames) {
    const names = [ag.name, ag.nameKo].filter(Boolean) as string[];
    for (const name of names) {
      if (!name || name.length < 2) continue;
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?<![\w가-힣])(${escaped})(?![\w가-힣])`, 'g');
      result = result.replace(re,
        `<span style="color:${ag.color};font-weight:700;background:${ag.color}18;border-radius:3px;padding:0 2px">$1</span>`
      );
    }
  }
  return result;
}

function md2html(t: string): string {
  return t.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/^### (.+)$/gm,'<h4 style="margin:12px 0 4px;font-size:13px;font-weight:600">$1</h4>')
    .replace(/^## (.+)$/gm,'<h3 style="margin:14px 0 6px;font-size:14px;font-weight:700">$1</h3>')
    .replace(/^# (.+)$/gm,'<h2 style="margin:16px 0 8px;font-size:16px;font-weight:700">$1</h2>')
    .replace(/\*\*(.+?)\*\*/g,"<strong>$1</strong>")
    .replace(/^- (.+)$/gm,'<li style="margin:3px 0 3px 20px">$1</li>')
    .replace(/^---$/gm,'<hr style="border:none;border-top:1px solid #21262d;margin:12px 0"/>')
    .replace(/\n\n/g,"<br/><br/>").replace(/\n/g,"<br/>");
}

function hlSearch(html: string, q: string) {
  if (!q) return html;
  return html.replace(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")})`, "gi"),
    '<mark style="background:#ffd54f44;color:#ffd54f;border-radius:2px;padding:0 1px">$1</mark>');
}

function playDone() {
  try {
    const ctx = new AudioContext();
    [523.25, 659.25, 783.99, 1046.50].forEach((f, i) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination); o.frequency.value = f; o.type = "sine";
      g.gain.setValueAtTime(0, ctx.currentTime+i*.12);
      g.gain.linearRampToValueAtTime(.15, ctx.currentTime+i*.12+.04);
      g.gain.exponentialRampToValueAtTime(.001, ctx.currentTime+i*.12+.35);
      o.start(ctx.currentTime+i*.12); o.stop(ctx.currentTime+i*.12+.4);
    });
  } catch {}
}

function notify(topic: string) {
  if (Notification.permission === "granted")
    new Notification("⬡ Council Hub 완료", { body: `"${topic}" 토론이 끝났습니다.` });
}

// ─── AgentBadge ───────────────────────────────────────────────────────────────

function AgentBadge({ agent, size = 30 }: { agent: Agent; size?: number }) {
  const isSec      = agent.group === "secretary";
  const isLegal    = agent.group === "legal";
  const isArchives = agent.group === "archives";
  const isRecords  = agent.group === "records";
  const radius = isSec ? "6px" : isLegal ? "4px" : isArchives ? "3px" : isRecords ? "8px" : "50%";
  const opacity = isSec ? "88" : "55";
  return (
    <div style={{ width: size, height: size, borderRadius: radius,
      background: `${agent.color}18`, border: `1.5px solid ${agent.color}${opacity}`,
      display: "flex", alignItems: "center", justifyContent: "center", fontSize: size * 0.43, flexShrink: 0 }}>
      {agent.emoji}
    </div>
  );
}

// ─── LLMSettingsModal ─────────────────────────────────────────────────────────

const PROVIDER_COLORS: Record<string,string> = {
  anthropic:"#ff6b35", openai:"#74aa9c", gemini:"#4285f4",
  grok:"#a0a0a0", upstage:"#f5a623",
};
const PROVIDER_EMOJI: Record<string,string> = {
  anthropic:"🟠", openai:"🟢", gemini:"🔵", grok:"⚫", upstage:"☀️"
};

function LLMSettingsModal({
  onClose, agentGroups, agents,
}: {
  onClose: () => void;
  agentGroups: { key:string; label?:string; emoji?:string }[];
  agents: Agent[];
}) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [providers, setProviders] = useState<Record<string,any>>({});
  const [settings, setSettings] = useState<any[]>([]);
  const [customProvs, setCustomProvs] = useState<any[]>([]);
  const [tab, setTab] = useState<"global"|"group"|"agent"|"providers">("global");
  const [editScope, setEditScope] = useState<string | null>(null);
  const [form, setForm] = useState({
    provider:"anthropic", model:"claude-sonnet-4-20250514",
    api_key:"", temperature:0.9, max_tokens:4096
  });
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ok:boolean; msg:string} | null>(null);
  const [saving, setSaving] = useState(false);
  const [agentFilter, setAgentFilter] = useState("");

  // 커스텀 프로바이더 편집 상태
  const [editCustom, setEditCustom] = useState<any | null>(null);
  const [customForm, setCustomForm] = useState({
    key:"", name:"", emoji:"🔧", base_url:"",
    api_type:"openai", env_key:"", default_model:"",
    modelsRaw: '[{"id":"model-id","label":"Model Name","tier":"smart"}]'
  });

  useEffect(() => {
    fetchLLMProviders().then(d => setProviders(d.providers || {})).catch(()=>{});
    fetchLLMSettings().then(d => setSettings(d.settings || [])).catch(()=>{});
    fetchCustomProviders().then(d => setCustomProvs(d.providers || [])).catch(()=>{});
  }, []);

  const reload = () => {
    fetchLLMSettings().then(d => setSettings(d.settings || [])).catch(()=>{});
    fetchLLMProviders().then(d => setProviders(d.providers || {})).catch(()=>{});
    fetchCustomProviders().then(d => setCustomProvs(d.providers || [])).catch(()=>{});
  };

  const openEdit = (scope: string) => {
    const existing = settings.find(s => s.scope === scope);
    if (existing) {
      setForm({ provider:existing.provider, model:existing.model,
        api_key:"", temperature:existing.temperature, max_tokens:existing.max_tokens });
    } else {
      setForm({ provider:"anthropic", model:"claude-sonnet-4-20250514",
        api_key:"", temperature:0.9, max_tokens:4096 });
    }
    setEditScope(scope);
    setTestResult(null);
  };

  const doSave = async () => {
    if (!editScope) return;
    setSaving(true);
    try { await saveLLMSetting(editScope, form); reload(); setEditScope(null); }
    finally { setSaving(false); }
  };

  const doDelete = async (scope: string) => {
    if (!confirm(`"${scope}" 설정을 삭제할까요?`)) return;
    await deleteLLMSetting(scope); reload();
  };

  const doTest = async () => {
    if (!form.api_key) { setTestResult({ok:false, msg:"API 키를 입력하세요"}); return; }
    setTesting(true); setTestResult(null);
    try {
      const r = await testLLMConnection({
        provider:form.provider, model:form.model, api_key:form.api_key });
      setTestResult({ ok:r.ok, msg: r.ok ? `✓ ${r.response?.slice(0,60)}` : `✗ ${r.error}` });
    } finally { setTesting(false); }
  };

  const doSaveCustom = async () => {
    if (!customForm.key || !customForm.name || !customForm.base_url) {
      alert("키, 이름, Base URL은 필수입니다"); return;
    }
    setSaving(true);
    try {
      let models = [];
      try { models = JSON.parse(customForm.modelsRaw); } catch { models = []; }
      await saveCustomProvider(customForm.key, {
        name: customForm.name, emoji: customForm.emoji,
        base_url: customForm.base_url, api_type: customForm.api_type,
        models, default_model: customForm.default_model,
        env_key: customForm.env_key,
      });
      reload();
      setEditCustom(null);
    } finally { setSaving(false); }
  };

  const doDeleteCustom = async (key: string) => {
    if (!confirm(`커스텀 프로바이더 "${key}"를 삭제할까요?`)) return;
    await deleteCustomProvider(key); reload();
  };

  const settingMap = Object.fromEntries(settings.map(s => [s.scope, s]));
  const modelsForProvider = providers[form.provider]?.models || [];
  const provColor = (p: string) => PROVIDER_COLORS[p] || "#7d8590";
  const provEmoji = (p: string) => PROVIDER_EMOJI[p] || providers[p]?.emoji || "🔧";

  const ScopeRow = ({ scope, label, emoji }: { scope:string; label:string; emoji?:string }) => {
    const s = settingMap[scope];
    const color = s ? provColor(s.provider) : T.textGhost;
    return (
      <div style={{ display:"flex", alignItems:"center", gap:8, padding:"6px 8px",
        background:s ? `${color}10` : "transparent", borderRadius:6, marginBottom:3,
        border:`1px solid ${s ? color+"33" : T.border}` }}>
        {emoji && <span style={{ fontSize:14 }}>{emoji}</span>}
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ fontSize:11, color:T.textMid, fontWeight:s?600:400 }}>{label}</div>
          {s && (
            <div style={{ fontSize:9, color, marginTop:1 }}>
              {provEmoji(s.provider)} {s.provider} / {s.model.split('-').slice(0,2).join('-')}
              {s.has_api_key && <span style={{ marginLeft:4, color:"#81c784" }}>🔑</span>}
            </div>
          )}
        </div>
        <button onClick={() => openEdit(scope)}
          style={{ fontSize:9, padding:"2px 8px", background:`${T.accent}15`,
            border:`1px solid ${T.accent}33`, borderRadius:4, color:T.accentTxt, cursor:"pointer" }}>
          {s ? "편집" : "설정"}
        </button>
        {s && <button onClick={() => doDelete(scope)}
          style={{ fontSize:9, padding:"2px 6px", background:"none",
            border:"none", color:"#ef9a9a66", cursor:"pointer" }}>✕</button>}
      </div>
    );
  };

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000bb", zIndex:500,
      display:"flex", alignItems:"center", justifyContent:"center" }}
      onClick={onClose}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14,
        width:"min(780px,96vw)", maxHeight:"90vh", display:"flex", flexDirection:"column" }}
        onClick={e => e.stopPropagation()}>

        {/* 헤더 */}
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`,
          display:"flex", alignItems:"center", gap:10, flexShrink:0 }}>
          <span style={{ fontSize:22 }}>🤖</span>
          <div style={{ flex:1 }}>
            <div style={{ fontSize:14, fontWeight:700, color:T.text }}>LLM 프로바이더 설정</div>
            <div style={{ fontSize:9, color:T.textGhost }}>
              우선순위: 에이전트 개별 → 그룹 → 전역 → 기본(Claude)
            </div>
          </div>
          <button onClick={onClose} style={{ background:"none", border:"none",
            color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        {/* 메인 탭 */}
        <div style={{ display:"flex", borderBottom:`1px solid ${T.border}`, flexShrink:0 }}>
          {([
            {k:"global",    l:"🌐 전역"},
            {k:"group",     l:"⬡ 그룹별"},
            {k:"agent",     l:"👤 에이전트"},
            {k:"providers", l:"🔧 프로바이더 관리"},
          ] as const).map(({k, l}) => (
            <button key={k} onClick={() => { setTab(k); setEditScope(null); setEditCustom(null); }}
              style={{ flex:1, padding:"8px 0", background:"none", border:"none",
                borderBottom:`2px solid ${tab===k ? T.accentTxt : "transparent"}`,
                color:tab===k ? T.accentTxt : T.textFaint,
                fontSize:10, cursor:"pointer" }}>{l}</button>
          ))}
        </div>

        <div style={{ display:"flex", flex:1, minHeight:0 }}>
          {/* 왼쪽: 스코프 목록 (providers 탭 제외) */}
          {tab !== "providers" && (
            <div style={{ width:"48%", borderRight:`1px solid ${T.border}`,
              overflowY:"auto", padding:"10px 12px" }}>
              {tab === "global" && (
                <ScopeRow scope="global" label="전역 (모든 에이전트 기본값)" emoji="🌐" />
              )}
              {tab === "group" && agentGroups.filter(g=>g.key!=="secretary").map(g => (
                <ScopeRow key={g.key} scope={`group:${g.key}`}
                  label={g.label||g.key} emoji={g.emoji||"⬡"} />
              ))}
              {tab === "agent" && (
                <>
                  <input value={agentFilter} onChange={e=>setAgentFilter(e.target.value)}
                    placeholder="에이전트 검색..."
                    style={{ width:"100%", padding:"4px 8px", marginBottom:7,
                      background:T.card2, border:`1px solid ${T.border2}`,
                      borderRadius:5, color:T.text, fontSize:10, boxSizing:"border-box" }} />
                  {agents
                    .filter(a => a.group!=="secretary" &&
                      (!agentFilter || a.name.toLowerCase().includes(agentFilter.toLowerCase()) ||
                       (a as any).name_ko?.includes(agentFilter)))
                    .slice(0, 40)
                    .map(a => (
                      <ScopeRow key={a.id} scope={`agent:${a.id}`}
                        label={`${a.emoji||""} ${(a as any).name_ko||a.name} · ${a.role}`} />
                    ))}
                </>
              )}
            </div>
          )}

          {/* 오른쪽: 편집 영역 */}
          <div style={{ flex:1, overflowY:"auto", padding:"12px 14px",
            display:"flex", flexDirection:"column", gap:10 }}>

            {/* ── 프로바이더 관리 탭 ── */}
            {tab === "providers" && (
              <>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                  <div style={{ fontSize:11, fontWeight:700, color:T.text }}>
                    커스텀 프로바이더 ({customProvs.length}개)
                  </div>
                  <button onClick={() => {
                    setCustomForm({ key:"", name:"", emoji:"🔧", base_url:"",
                      api_type:"openai", env_key:"", default_model:"",
                      modelsRaw:'[{"id":"my-model","label":"My Model","tier":"smart"}]' });
                    setEditCustom("new");
                  }} style={{ padding:"4px 12px", background:`${T.accent}15`,
                    border:`1px solid ${T.accent}33`, borderRadius:5,
                    color:T.accentTxt, fontSize:10, cursor:"pointer" }}>+ 추가</button>
                </div>

                {/* 내장 프로바이더 목록 */}
                <div style={{ fontSize:9, color:T.textGhost, marginTop:4 }}>내장 프로바이더</div>
                {Object.entries(providers)
                  .filter(([, p]: [string, any]) => !p.custom)
                  .map(([key, p]: [string, any]) => (
                    <div key={key} style={{ padding:"7px 10px", borderRadius:6,
                      border:`1px solid ${provColor(key)}33`,
                      background:`${provColor(key)}08`,
                      display:"flex", alignItems:"center", gap:8 }}>
                      <span style={{ fontSize:16 }}>{provEmoji(key)}</span>
                      <div style={{ flex:1 }}>
                        <div style={{ fontSize:11, fontWeight:600, color:T.textMid }}>{p.name}</div>
                        <div style={{ fontSize:9, color:T.textGhost }}>
                          {p.models.length}개 모델 · env: {p.env_key}
                        </div>
                      </div>
                      <div style={{ fontSize:8, padding:"2px 6px", background:T.border,
                        borderRadius:8, color:T.textGhost }}>내장</div>
                    </div>
                  ))}

                {/* 커스텀 프로바이더 목록 */}
                {customProvs.length > 0 && (
                  <>
                    <div style={{ fontSize:9, color:T.textGhost, marginTop:4 }}>커스텀 프로바이더</div>
                    {customProvs.map(cp => (
                      <div key={cp.key} style={{ padding:"7px 10px", borderRadius:6,
                        border:`1px solid ${T.accentTxt}33`,
                        background:`${T.accent}08`,
                        display:"flex", alignItems:"center", gap:8 }}>
                        <span style={{ fontSize:16 }}>{cp.emoji}</span>
                        <div style={{ flex:1 }}>
                          <div style={{ fontSize:11, fontWeight:600, color:T.accentTxt }}>
                            {cp.name}
                          </div>
                          <div style={{ fontSize:9, color:T.textGhost }}>
                            {cp.base_url.slice(0, 40)} · {(cp.models||[]).length}모델
                          </div>
                        </div>
                        <button onClick={() => {
                          setCustomForm({
                            key:cp.key, name:cp.name, emoji:cp.emoji,
                            base_url:cp.base_url, api_type:cp.api_type,
                            env_key:cp.env_key||"", default_model:cp.default_model||"",
                            modelsRaw: JSON.stringify(cp.models||[], null, 2),
                          });
                          setEditCustom(cp.key);
                        }} style={{ fontSize:9, padding:"2px 7px",
                          background:`${T.accent}15`, border:`1px solid ${T.accent}33`,
                          borderRadius:4, color:T.accentTxt, cursor:"pointer" }}>편집</button>
                        <button onClick={() => doDeleteCustom(cp.key)}
                          style={{ fontSize:9, padding:"2px 6px", background:"none",
                            border:"none", color:"#ef9a9a66", cursor:"pointer" }}>✕</button>
                      </div>
                    ))}
                  </>
                )}

                {/* 커스텀 편집 폼 */}
                {editCustom && (
                  <div style={{ marginTop:8, padding:"12px", background:T.card2,
                    borderRadius:8, border:`1px solid ${T.accentTxt}33` }}>
                    <div style={{ fontSize:10, color:T.accentTxt, fontWeight:700, marginBottom:8 }}>
                      {editCustom === "new" ? "새 프로바이더 추가" : `편집: ${editCustom}`}
                    </div>
                    {[
                      { key:"key",   label:"키 (영문, 고유)", placeholder:"my-provider" },
                      { key:"name",  label:"표시 이름", placeholder:"My LLM Provider" },
                      { key:"emoji", label:"이모지", placeholder:"🔧" },
                      { key:"base_url", label:"Base URL", placeholder:"https://api.example.com/v1" },
                      { key:"env_key",  label:"환경변수 키", placeholder:"MY_PROVIDER_API_KEY" },
                      { key:"default_model", label:"기본 모델 ID", placeholder:"my-model-v1" },
                    ].map(f => (
                      <div key={f.key} style={{ marginBottom:6 }}>
                        <div style={{ fontSize:8, color:T.textGhost, marginBottom:2 }}>{f.label}</div>
                        <input value={(customForm as any)[f.key]}
                          onChange={e => setCustomForm(p => ({...p, [f.key]:e.target.value}))}
                          placeholder={f.placeholder}
                          disabled={f.key==="key" && editCustom!=="new"}
                          style={{ width:"100%", padding:"4px 8px", background:T.card,
                            border:`1px solid ${T.border2}`, borderRadius:4,
                            color:T.text, fontSize:10, boxSizing:"border-box" }} />
                      </div>
                    ))}
                    <div style={{ marginBottom:6 }}>
                      <div style={{ fontSize:8, color:T.textGhost, marginBottom:2 }}>
                        API 타입
                      </div>
                      <select value={customForm.api_type}
                        onChange={e => setCustomForm(p => ({...p, api_type:e.target.value}))}
                        style={{ width:"100%", padding:"4px", background:T.card,
                          border:`1px solid ${T.border2}`, borderRadius:4,
                          color:T.text, fontSize:10 }}>
                        <option value="openai">OpenAI 호환</option>
                        <option value="compatible">일반 REST</option>
                      </select>
                    </div>
                    <div style={{ marginBottom:8 }}>
                      <div style={{ fontSize:8, color:T.textGhost, marginBottom:2 }}>
                        모델 목록 (JSON)
                      </div>
                      <textarea value={customForm.modelsRaw}
                        onChange={e => setCustomForm(p => ({...p, modelsRaw:e.target.value}))}
                        rows={4}
                        style={{ width:"100%", padding:"4px 8px", background:T.card,
                          border:`1px solid ${T.border2}`, borderRadius:4,
                          color:T.text, fontSize:9, fontFamily:"monospace",
                          resize:"vertical", boxSizing:"border-box" }} />
                    </div>
                    <div style={{ display:"flex", gap:6 }}>
                      <button onClick={() => setEditCustom(null)}
                        style={{ flex:1, padding:"5px 0", background:T.card,
                          border:`1px solid ${T.border}`, borderRadius:5,
                          color:T.textDim, cursor:"pointer", fontSize:10 }}>취소</button>
                      <button onClick={doSaveCustom} disabled={saving}
                        style={{ flex:2, padding:"5px 0",
                          background:`${T.accent}20`, border:`1px solid ${T.accent}44`,
                          borderRadius:5, color:T.accentTxt, fontWeight:700,
                          cursor:"pointer", fontSize:10 }}>
                        {saving ? "⟳ 저장 중..." : "✓ 저장"}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* ── 스코프 편집 폼 (global/group/agent 탭) ── */}
            {tab !== "providers" && (
              !editScope ? (
                <div style={{ flex:1, display:"flex", alignItems:"center",
                  justifyContent:"center", flexDirection:"column", gap:8, color:T.textFaint }}>
                  <div style={{ fontSize:36 }}>🤖</div>
                  <div style={{ fontSize:11 }}>왼쪽에서 스코프를 선택하세요</div>
                  {settings.length > 0 && (
                    <div style={{ marginTop:12, width:"100%" }}>
                      <div style={{ fontSize:9, color:T.textGhost, marginBottom:5 }}>현재 적용 설정</div>
                      {settings.slice(0,6).map(s => (
                        <div key={s.scope} style={{ fontSize:10, display:"flex",
                          gap:6, marginBottom:3, alignItems:"center" }}>
                          <span style={{ color:provColor(s.provider) }}>{provEmoji(s.provider)}</span>
                          <span style={{ color:T.textGhost, fontSize:9 }}>{s.scope}</span>
                          <span style={{ color:T.textMid }}>→ {s.model.split('-').slice(0,2).join('-')}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div style={{ fontSize:10, color:T.accentTxt, fontWeight:700 }}>
                    📌 {editScope}
                  </div>

                  {/* 프로바이더 선택 */}
                  <div>
                    <div style={{ fontSize:9, color:T.textGhost, marginBottom:6 }}>프로바이더</div>
                    <div style={{ display:"flex", gap:5, flexWrap:"wrap" }}>
                      {Object.entries(providers).map(([key, p]: [string, any]) => {
                        const c = provColor(key);
                        return (
                          <button key={key}
                            onClick={() => setForm(f => ({
                              ...f, provider:key,
                              model: p.default_model || p.models?.[0]?.id || ""
                            }))}
                            style={{ padding:"4px 9px",
                              background: form.provider===key ? `${c}25` : T.card2,
                              border:`1px solid ${form.provider===key ? c+"77" : T.border}`,
                              borderRadius:6,
                              color:form.provider===key ? c : T.textFaint,
                              fontSize:10, cursor:"pointer",
                              fontWeight:form.provider===key?700:400 }}>
                            {provEmoji(key)} {p.name}
                            {p.custom && <span style={{ fontSize:7, marginLeft:3,
                              color:T.accentTxt }}>커스텀</span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 모델 선택 */}
                  <div>
                    <div style={{ fontSize:9, color:T.textGhost, marginBottom:5 }}>모델</div>
                    <div style={{ display:"flex", flexDirection:"column", gap:3 }}>
                      {modelsForProvider.map((m: any) => {
                        const c = provColor(form.provider);
                        return (
                          <button key={m.id} onClick={() => setForm(f => ({...f, model:m.id}))}
                            style={{ padding:"5px 10px", textAlign:"left",
                              background: form.model===m.id ? `${c}15` : T.card2,
                              border:`1px solid ${form.model===m.id ? c+"44" : T.border}`,
                              borderRadius:5, cursor:"pointer",
                              display:"flex", alignItems:"center", gap:6 }}>
                            <span style={{ fontSize:10, fontWeight:form.model===m.id?700:400,
                              color:form.model===m.id ? c : T.textMid }}>{m.label}</span>
                            <span style={{ fontSize:8, color:T.textGhost,
                              background:T.border, padding:"1px 5px", borderRadius:8 }}>
                              {m.tier}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* API 키 */}
                  <div>
                    <div style={{ fontSize:9, color:T.textGhost, marginBottom:4 }}>
                      API 키 (비워두면 환경변수 {providers[form.provider]?.env_key || ""} 사용)
                    </div>
                    <div style={{ display:"flex", gap:6 }}>
                      <input type="password" value={form.api_key}
                        onChange={e => setForm(f=>({...f, api_key:e.target.value}))}
                        placeholder="sk-... 또는 비워두면 환경변수 사용"
                        style={{ flex:1, padding:"5px 8px", background:T.card2,
                          border:`1px solid ${T.border2}`, borderRadius:5,
                          color:T.text, fontSize:10 }} />
                      <button onClick={doTest} disabled={testing}
                        style={{ padding:"4px 10px", background:`${T.accent}15`,
                          border:`1px solid ${T.accent}33`, borderRadius:5,
                          color:T.accentTxt, fontSize:10, cursor:"pointer" }}>
                        {testing ? "⟳" : "테스트"}
                      </button>
                    </div>
                    {testResult && (
                      <div style={{ fontSize:10, marginTop:4,
                        color:testResult.ok?"#81c784":"#ef9a9a" }}>{testResult.msg}</div>
                    )}
                  </div>

                  {/* Temperature + Max Tokens */}
                  <div style={{ display:"flex", gap:10 }}>
                    <div style={{ flex:1 }}>
                      <div style={{ fontSize:9, color:T.textGhost, marginBottom:3 }}>
                        Temperature: {form.temperature}
                      </div>
                      <input type="range" min={0} max={1} step={0.05}
                        value={form.temperature}
                        onChange={e => setForm(f=>({...f, temperature:+e.target.value}))}
                        style={{ width:"100%" }} />
                    </div>
                    <div style={{ flex:1 }}>
                      <div style={{ fontSize:9, color:T.textGhost, marginBottom:3 }}>
                        Max Tokens: {form.max_tokens.toLocaleString()}
                      </div>
                      <select value={form.max_tokens}
                        onChange={e => setForm(f=>({...f, max_tokens:+e.target.value}))}
                        style={{ width:"100%", padding:"3px", background:T.card2,
                          border:`1px solid ${T.border2}`, borderRadius:4,
                          color:T.text, fontSize:10 }}>
                        {[512,1024,2048,4096,8192,16384].map(v =>
                          <option key={v} value={v}>{v.toLocaleString()}</option>)}
                      </select>
                    </div>
                  </div>

                  {/* 저장 */}
                  <div style={{ display:"flex", gap:8, marginTop:4 }}>
                    <button onClick={() => setEditScope(null)}
                      style={{ flex:1, padding:"7px 0", background:T.card2,
                        border:`1px solid ${T.border}`, borderRadius:6,
                        color:T.textDim, cursor:"pointer", fontSize:10 }}>취소</button>
                    <button onClick={doSave} disabled={saving}
                      style={{ flex:2, padding:"7px 0",
                        background:`${T.accent}20`, border:`1px solid ${T.accent}44`,
                        borderRadius:6, color:T.accentTxt, fontWeight:700,
                        cursor:"pointer", fontSize:11 }}>
                      {saving ? "⟳ 저장 중..." : "✓ 저장"}
                    </button>
                  </div>
                </>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}


// ─── WebhookSettingsModal ────────────────────────────────────────────────────

function WebhookSettingsModal({ onClose }: { onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [webhooks, setWebhooks] = useState<any[]>([]);
  const [form, setForm] = useState({ url:"", events:["debate_done"], secret:"" });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<number | null>(null);

  useEffect(() => {
    fetchWebhooks().then(d => setWebhooks(d.webhooks || [])).catch(()=>{});
  }, []);

  const reload = () => fetchWebhooks().then(d => setWebhooks(d.webhooks || [])).catch(()=>{});

  const doAdd = async () => {
    if (!form.url.startsWith("http")) { alert("유효한 URL을 입력하세요"); return; }
    setSaving(true);
    try { await addWebhook(form); reload(); setForm({ url:"", events:["debate_done"], secret:"" }); }
    finally { setSaving(false); }
  };

  const ALL_EVENTS = [
    { key:"debate_done",  label:"토론 완료" },
    { key:"round_end",    label:"라운드 완료" },
    { key:"session_error",label:"오류 발생" },
  ];

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000bb", zIndex:500,
      display:"flex", alignItems:"center", justifyContent:"center" }}
      onClick={onClose}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14,
        width:"min(500px,96vw)", maxHeight:"85vh", display:"flex", flexDirection:"column" }}
        onClick={e => e.stopPropagation()}>

        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`,
          display:"flex", alignItems:"center", gap:10, flexShrink:0 }}>
          <span style={{ fontSize:20 }}>🔔</span>
          <div style={{ flex:1 }}>
            <div style={{ fontSize:13, fontWeight:700, color:T.text }}>웹훅 설정</div>
            <div style={{ fontSize:9, color:T.textGhost }}>
              토론 완료 등 이벤트 발생 시 지정한 URL에 POST 전송
            </div>
          </div>
          <button onClick={onClose} style={{ background:"none", border:"none",
            color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        <div style={{ overflowY:"auto", flex:1, padding:"14px 16px" }}>
          {webhooks.length > 0 ? (
            <div style={{ marginBottom:14 }}>
              <div style={{ fontSize:9, color:T.textGhost, marginBottom:6 }}>
                등록된 웹훅 ({webhooks.length})
              </div>
              {webhooks.map(wh => (
                <div key={wh.id} style={{ padding:"8px 10px", marginBottom:5,
                  background:T.card2, borderRadius:7, border:`1px solid ${T.border}`,
                  display:"flex", alignItems:"center", gap:8 }}>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:10, color:T.text, overflow:"hidden",
                      textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{wh.url}</div>
                    <div style={{ fontSize:8, color:T.textGhost }}>
                      {wh.events.join(", ")}
                      {wh.has_secret && <span style={{ marginLeft:4, color:"#81c784" }}>🔑</span>}
                    </div>
                  </div>
                  <button onClick={() => { if(confirm("삭제?")) deleteWebhook(wh.id).then(reload); }}
                    style={{ fontSize:9, padding:"2px 6px", background:"none",
                      border:"none", color:"#ef9a9a66", cursor:"pointer" }}>✕</button>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ textAlign:"center", padding:"16px 0",
              color:T.textGhost, fontSize:11, marginBottom:12 }}>등록된 웹훅 없음</div>
          )}

          <div style={{ padding:"12px", background:T.card2, borderRadius:8,
            border:`1px solid ${T.border}` }}>
            <div style={{ fontSize:10, fontWeight:700, color:T.text, marginBottom:8 }}>+ 웹훅 추가</div>
            <div style={{ marginBottom:7 }}>
              <div style={{ fontSize:9, color:T.textGhost, marginBottom:3 }}>URL</div>
              <input value={form.url} onChange={e => setForm(p => ({...p, url:e.target.value}))}
                placeholder="https://hooks.example.com/..."
                style={{ width:"100%", padding:"5px 8px", background:T.card,
                  border:`1px solid ${T.border2}`, borderRadius:5,
                  color:T.text, fontSize:10, boxSizing:"border-box" as const }} />
            </div>
            <div style={{ marginBottom:7 }}>
              <div style={{ fontSize:9, color:T.textGhost, marginBottom:4 }}>이벤트</div>
              <div style={{ display:"flex", gap:5, flexWrap:"wrap" as const }}>
                {ALL_EVENTS.map(ev => {
                  const on = form.events.includes(ev.key);
                  return (
                    <button key={ev.key} onClick={() => setForm(p => ({
                      ...p, events: on ? p.events.filter(e=>e!==ev.key) : [...p.events, ev.key]
                    }))} style={{ padding:"3px 9px", fontSize:9,
                      background: on ? `${T.accentTxt}20` : T.card,
                      border:`1px solid ${on ? T.accentTxt+"44" : T.border}`,
                      borderRadius:12, color:on ? T.accentTxt : T.textGhost, cursor:"pointer" }}>
                      {ev.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <button onClick={doAdd} disabled={saving || !form.url}
              style={{ width:"100%", padding:"6px 0",
                background: form.url ? `${T.accent}20` : T.card,
                border:`1px solid ${form.url ? T.accent+"44" : T.border}`,
                borderRadius:6, color:form.url ? T.accentTxt : T.textGhost,
                fontWeight:700, cursor:form.url?"pointer":"not-allowed", fontSize:10 }}>
              {saving ? "⟳" : "✓ 추가"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function AgentPersonaCompareModal({ agents, onClose }: {
  agents: Agent[]; onClose: () => void;
}) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [personas, setPersonas] = useState<Record<number, string>>({});

  useEffect(() => {
    Promise.all(
      agents.map(a => fetchAgentPersona(a.id).then(p => ({ id: a.id, p })).catch(() => ({ id: a.id, p: a.persona || "" })))
    ).then(results => {
      const map: Record<number, string> = {};
      results.forEach(r => { map[r.id] = r.p; });
      setPersonas(map);
    });
  }, []);  // eslint-disable-line

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000bb", zIndex:500,
      display:"flex", alignItems:"center", justifyContent:"center" }}
      onClick={onClose}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14,
        width:"min(900px,96vw)", maxHeight:"88vh", display:"flex", flexDirection:"column" }}
        onClick={e => e.stopPropagation()}>

        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`,
          display:"flex", alignItems:"center", gap:10, flexShrink:0 }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>
            🔍 에이전트 페르소나 비교
          </span>
          <span style={{ fontSize:10, color:T.textGhost }}>{agents.length}명 비교 중</span>
          <button onClick={onClose} style={{ background:"none", border:"none",
            color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        <div style={{ display:"flex", overflowX:"auto", flex:1, gap:0 }}>
          {agents.map((a, i) => (
            <div key={a.id} style={{ minWidth:260, flex:1, borderRight: i < agents.length-1 ? `1px solid ${T.border}` : "none",
              display:"flex", flexDirection:"column" }}>
              {/* 에이전트 헤더 */}
              <div style={{ padding:"12px 14px", background:`${a.color}08`,
                borderBottom:`2px solid ${a.color}44` }}>
                <div style={{ fontSize:22, marginBottom:4 }}>{a.emoji}</div>
                <div style={{ fontSize:12, fontWeight:700, color:a.color }}>
                  {(a as any).name_ko || a.name}
                </div>
                <div style={{ fontSize:10, color:T.textGhost }}>{a.role}</div>
                <div style={{ fontSize:9, color:T.textMicro, marginTop:2 }}>@{a.handle}</div>
              </div>
              {/* 페르소나 텍스트 */}
              <div style={{ flex:1, overflowY:"auto", padding:"12px 14px" }}>
                {personas[a.id] !== undefined ? (
                  <div style={{ fontSize:11, color:T.textMid, lineHeight:1.8,
                    whiteSpace:"pre-wrap" }}>
                    {personas[a.id] || <span style={{ color:T.textGhost, fontStyle:"italic" }}>페르소나 없음</span>}
                  </div>
                ) : (
                  <div style={{ color:T.textFaint, fontSize:11 }}>⟳ 로딩 중...</div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── VerdictModal ────────────────────────────────────────────────────────────

function VerdictModal({ sessionId, topic, onClose, onSetTopic }: {
  sessionId: string; topic: string; onClose: () => void;
  onSetTopic?: (t: string) => void;
}) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [network, setNetwork] = useState<{nodes:any[];edges:any[]} | null>(null);

  useEffect(() => {
    getFinalVerdict(sessionId)
      .then(d => setData(d))
      .catch(e => setErr(e.message))
      .finally(() => setLoading(false));
    // 상호작용 네트워크도 함께 로드
    getInteractionNetwork(sessionId)
      .then(d => setNetwork(d))
      .catch(() => {});
  }, []); // eslint-disable-line

  const qualColor = (q: number) => q >= 8 ? "#81c784" : q >= 6 ? "#ffcc02" : "#ef9a9a";

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000bb", zIndex:500,
      display:"flex", alignItems:"center", justifyContent:"center" }}
      onClick={onClose}>
      <div style={{ background:T.card, border:"1px solid #ffd54f44",
        borderRadius:14, width:"min(580px,96vw)", maxHeight:"88vh",
        display:"flex", flexDirection:"column" }}
        onClick={e => e.stopPropagation()}>

        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`,
          display:"flex", alignItems:"center", gap:10,
          background:"#ffd54f08" }}>
          <span style={{ fontSize:22 }}>🏆</span>
          <div style={{ flex:1 }}>
            <div style={{ fontSize:13, fontWeight:700, color:"#ffd54f" }}>AI 최종 판정</div>
            <div style={{ fontSize:10, color:T.textGhost, marginTop:2 }}>
              {topic.slice(0,50)}{topic.length>50?"...":""}
            </div>
          </div>
          {data?.debate_quality !== undefined && (
            <div style={{ textAlign:"center" }}>
              <div style={{ fontSize:18, fontWeight:700,
                color:qualColor(data.debate_quality) }}>
                {data.debate_quality}/10
              </div>
              <div style={{ fontSize:8, color:T.textGhost }}>토론 품질</div>
            </div>
          )}
          <button onClick={onClose} style={{ background:"none", border:"none",
            color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        <div style={{ overflowY:"auto", flex:1, padding:"16px 20px" }}>
          {loading ? (
            <div style={{ textAlign:"center", padding:50, color:T.textFaint }}>
              <div style={{ fontSize:28, marginBottom:10 }}>⟳</div>
              <div>AI 심판이 판정 중...</div>
            </div>
          ) : err ? (
            <div style={{ color:"#ef5350", padding:20 }}>⚠ {err}</div>
          ) : data ? (
            <>
              {/* 승자 */}
              <div style={{ padding:"14px 16px", background:"#ffd54f12",
                borderRadius:10, border:"1px solid #ffd54f33", marginBottom:14,
                textAlign:"center" }}>
                <div style={{ fontSize:11, color:"#ffd54f88", marginBottom:4 }}>🏆 판정 승자</div>
                <div style={{ fontSize:18, fontWeight:700, color:"#ffd54f" }}>{data.winner}</div>
                <div style={{ fontSize:11, color:T.textMid, marginTop:6 }}>{data.winner_reason}</div>
              </div>

              {/* 항목별 */}
              {[
                { label:"💡 MVP 주장", value:data.mvp_argument },
                { label:"⚠️ 최대 논리 오류", value:data.biggest_fallacy },
                { label:"🔑 핵심 발견", value:data.key_discovery },
                { label:"📚 교훈", value:data.lesson },
              ].map(item => (
                <div key={item.label} style={{ marginBottom:10 }}>
                  <div style={{ fontSize:9, color:T.accentTxt, letterSpacing:".1em",
                    marginBottom:4, fontWeight:700 }}>{item.label}</div>
                  <div style={{ fontSize:12, color:T.textMid, lineHeight:1.8,
                    background:T.card2, borderRadius:7, padding:"9px 12px",
                    border:`1px solid ${T.border}` }}>{item.value}</div>
                </div>
              ))}

              {/* 품질 평가 */}
              {data.quality_reason && (
                <div style={{ padding:"8px 12px", background:T.card2,
                  borderRadius:7, border:`1px solid ${T.border}`,
                  display:"flex", alignItems:"center", gap:10 }}>
                  <div style={{ fontSize:18, fontWeight:700, flexShrink:0,
                    color:qualColor(data.debate_quality) }}>{data.debate_quality}</div>
                  <div style={{ fontSize:11, color:T.textMid }}>{data.quality_reason}</div>
                </div>
              )}

              {/* 파생 주제로 새 토론 시작 */}
              {onSetTopic && data.key_discovery && (
                <div style={{ marginTop:14, padding:"10px 14px",
                  background:`${T.accent}0d`, borderRadius:8,
                  border:`1px solid ${T.accent}22` }}>
                  <div style={{ fontSize:9, color:T.accentTxt, marginBottom:6 }}>
                    💡 이 토론에서 파생된 주제로 계속하기
                  </div>
                  <div style={{ fontSize:11, color:T.textMid, marginBottom:8,
                    fontStyle:"italic" }}>
                    "{data.key_discovery.slice(0, 80)}{data.key_discovery.length>80?"...":""}"
                  </div>
                  <button
                    onClick={() => onSetTopic(data.key_discovery)}
                    style={{ width:"100%", padding:"6px 0",
                      background:`${T.accent}20`, border:`1px solid ${T.accent}44`,
                      borderRadius:6, color:T.accentTxt, fontSize:11,
                      cursor:"pointer", fontWeight:600 }}>
                    ✦ 이 발견을 다음 토론 주제로
                  </button>
                </div>
              )}
              {network && network.edges.length > 0 && (
                <div style={{ marginTop:14 }}>
                  <div style={{ fontSize:9, color:T.accentTxt, letterSpacing:".1em",
                    marginBottom:6, fontWeight:700 }}>🕸️ 에이전트 상호작용 네트워크</div>
                  <div style={{ background:T.card2, borderRadius:7, padding:"10px 12px",
                    border:`1px solid ${T.border}` }}>
                    <div style={{ fontSize:9, color:T.textGhost, marginBottom:6 }}>
                      발언에서 다른 에이전트를 언급한 횟수
                    </div>
                    {network.edges
                      .sort((a, b) => b.weight - a.weight)
                      .slice(0, 8)
                      .map((edge, i) => {
                        const src = network.nodes.find(n => n.id === edge.source);
                        const tgt = network.nodes.find(n => n.id === edge.target);
                        if (!src || !tgt) return null;
                        const maxW = Math.max(...network.edges.map(e => e.weight), 1);
                        return (
                          <div key={i} style={{ display:"flex", alignItems:"center",
                            gap:8, marginBottom:5 }}>
                            <span style={{ fontSize:12 }} title={src.name}>{src.emoji}</span>
                            <span style={{ fontSize:9, color:T.textGhost }}>→</span>
                            <span style={{ fontSize:12 }} title={tgt.name}>{tgt.emoji}</span>
                            <div style={{ flex:1, height:4, background:T.border, borderRadius:2 }}>
                              <div style={{ height:"100%",
                                width:`${(edge.weight/maxW)*100}%`,
                                background:src.color, borderRadius:2 }} />
                            </div>
                            <span style={{ fontSize:9, color:T.textGhost, minWidth:20,
                              textAlign:"right" }}>{edge.weight}</span>
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}


// ─── RetrospectiveModal ──────────────────────────────────────────────────────

function RetrospectiveModal({ sessionId, topic, onClose, onSetTopic, agentMap }: {
  sessionId: string; topic: string; onClose: () => void;
  onSetTopic?: (topic: string) => void;
  agentMap?: Record<number, Agent>;
}) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  type RetroData = {
    key_arguments: string[]; consensus: string; main_conflict: string;
    strongest_point: string; blind_spots: string; implications: string;
    followup_questions: string[]; exchange_count?: number;
  };
  const [data, setData] = useState<RetroData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [participants, setParticipants] = useState<Agent[]>([]);

  useEffect(() => {
    generateRetrospective(sessionId)
      .then(d => setData(d as RetroData))
      .catch(e => setErr(e.message))
      .finally(() => setLoading(false));
    // 참여 에이전트 로드
    if (agentMap) {
      fetch(`/api/sessions/${sessionId}`, { headers: authHeaders() })
        .then(r => r.json())
        .then(s => {
          const ids: number[] = s.participant_agent_ids || [];
          setParticipants(ids.map(id => agentMap[id]).filter(Boolean));
        })
        .catch(() => {});
    }
  }, [sessionId]); // eslint-disable-line

  const Section = ({ label, content }: { label: string; content: string }) => (
    <div style={{ marginBottom:12 }}>
      <div style={{ fontSize:9, color:T.accentTxt, letterSpacing:".1em",
        marginBottom:4, fontWeight:700 }}>{label}</div>
      <div style={{ fontSize:12, color:T.textMid, lineHeight:1.8,
        background:T.card2, borderRadius:7, padding:"9px 12px",
        border:`1px solid ${T.border}` }}>{content}</div>
    </div>
  );

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000bb", zIndex:500,
      display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.accent}44`,
        borderRadius:14, width:"min(580px,96vw)", maxHeight:"88vh",
        display:"flex", flexDirection:"column" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`,
          display:"flex", alignItems:"center", gap:10 }}>
          <span style={{ fontSize:22 }}>🔭</span>
          <div style={{ flex:1 }}>
            <div style={{ fontSize:13, fontWeight:700, color:T.text }}>토론 회고</div>
            <div style={{ fontSize:10, color:T.textGhost, marginTop:2 }}>
              {topic.slice(0,50)}{topic.length>50?"...":""}
              {data?.exchange_count && ` · ${data.exchange_count}개 발언`}
            </div>
          </div>
          <button onClick={onClose} style={{ background:"none", border:"none",
            color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>
        {/* 결과 내보내기 버튼 (데이터가 있을 때만) */}
        {(data && !loading) || participants.length > 0 ? (
          <div style={{ padding:"6px 16px", borderBottom:`1px solid ${T.border}`,
            display:"flex", gap:6, alignItems:"center", background:T.card2, flexWrap:"wrap" }}>
            {/* 참여 에이전트 */}
            {participants.length > 0 && (
              <div style={{ display:"flex", gap:3, alignItems:"center", marginRight:6 }}>
                <span style={{ fontSize:9, color:T.textGhost }}>참여:</span>
                {participants.slice(0, 8).map(a => (
                  <span key={a.id} title={a.name_ko ?? a.name}
                    style={{ fontSize:13 }}>{a.emoji}</span>
                ))}
                {participants.length > 8 && (
                  <span style={{ fontSize:9, color:T.textGhost }}>+{participants.length-8}</span>
                )}
              </div>
            )}
            {data && <>
              <button
                onClick={() => {
                const md = [
                  `# 🔭 토론 회고: ${topic}`,
                  `\n## 🔑 핵심 논점`,
                  ...(data.key_arguments || []).map(a => `- ${a}`),
                  `\n## 🤝 합의된 점\n${data.consensus}`,
                  `\n## ⚔️ 핵심 대립\n${data.main_conflict}`,
                  `\n## 💡 가장 강력한 주장\n${data.strongest_point}`,
                  `\n## 🕳️ 놓친 관점\n${data.blind_spots}`,
                  `\n## 🚀 시사점\n${data.implications}`,
                  `\n## 🔄 후속 토론 주제`,
                  ...(data.followup_questions || []).map(q => `- ${q}`),
                ].join("\n");
                navigator.clipboard.writeText(md);
                alert("✓ 마크다운 복사됨");
              }}
              style={{ fontSize:10, padding:"3px 10px", background:"transparent",
                border:`1px solid ${T.border2}`, borderRadius:5, color:T.textFaint, cursor:"pointer" }}>
              ⎘ MD 복사
            </button>
            <button
              onClick={() => {
                const md = [
                  `# 🔭 토론 회고: ${topic}`,
                  `## 핵심 논점\n` + (data.key_arguments || []).map(a => `- ${a}`).join("\n"),
                  `## 합의된 점\n${data.consensus}`,
                  `## 핵심 대립\n${data.main_conflict}`,
                  `## 가장 강력한 주장\n${data.strongest_point}`,
                  `## 놓친 관점\n${data.blind_spots}`,
                  `## 시사점\n${data.implications}`,
                  `## 후속 토론 주제\n` + (data.followup_questions || []).map(q => `- ${q}`).join("\n"),
                ].join("\n\n");
                const blob = new Blob([md], { type:"text/markdown;charset=utf-8" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `회고-${topic.slice(0,20).replace(/[\/\\:*?"<>|]/g,"")}.md`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              style={{ fontSize:10, padding:"3px 10px", background:"transparent",
                border:`1px solid ${T.border2}`, borderRadius:5, color:T.textFaint, cursor:"pointer" }}>
              📥 MD 저장
            </button>
            </>}
          </div>
        ) : null}
        <div style={{ overflowY:"auto", flex:1, padding:"16px 20px" }}>
          {loading ? (
            <div style={{ textAlign:"center", padding:50, color:T.textFaint }}>
              <div style={{ fontSize:28, marginBottom:10 }}>⟳</div>
              <div style={{ fontSize:11 }}>AI가 토론을 분석 중입니다...</div>
            </div>
          ) : err ? (
            <div style={{ color:"#ef5350", fontSize:12, padding:20 }}>⚠ {err}</div>
          ) : data ? (
            <>
              <Section label="🔑 핵심 논점" content={data.key_arguments?.join("\n• ") ?? ""} />
              <Section label="🤝 합의된 점" content={data.consensus} />
              <Section label="⚔️ 핵심 대립" content={data.main_conflict} />
              <Section label="💡 가장 강력한 주장" content={data.strongest_point} />
              <Section label="🕳️ 놓친 관점" content={data.blind_spots} />
              <Section label="🚀 시사점" content={data.implications} />
              <div style={{ marginBottom:12 }}>
                <div style={{ fontSize:9, color:T.accentTxt, letterSpacing:".1em",
                  marginBottom:6, fontWeight:700 }}>🔄 후속 토론 주제</div>
                <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
                  {data.followup_questions?.map((q, i) => (
                    <div key={i}
                      onClick={() => {
                        if (onSetTopic) { onSetTopic(q); onClose(); }
                        else navigator.clipboard.writeText(q);
                      }}
                      style={{ fontSize:11, color:T.textMid,
                        background:T.card2, borderRadius:7, padding:"7px 12px",
                        border:`1px solid ${T.border}`,
                        cursor:"pointer",
                        display:"flex", alignItems:"center", gap:6 }}
                      title={onSetTopic ? "클릭해서 다음 토론 주제로 설정" : "클릭해서 복사"}>
                      <span style={{ fontSize:9, color:T.accentTxt }}>
                        {onSetTopic ? "▶" : "⎘"}
                      </span>
                      {q}
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}


// ─── KeyboardGuideModal ──────────────────────────────────────────────────────

function KeyboardGuideModal({ onClose }: { onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const shortcuts = [
    { key: "Ctrl + K",    desc: "커맨드 팔레트 열기/닫기" },
    { key: "Ctrl + T",    desc: "새 채널 추가" },
    { key: "Ctrl + W",    desc: "현재 채널 닫기" },
    { key: "Ctrl + ←/→", desc: "이전/다음 채널 이동" },
    { key: "Ctrl + 1~4", desc: "채널 번호 직접 이동" },
    { key: "⌘/Ctrl + Enter", desc: "토론 시작 (주제 입력 중)" },
    { key: "?",           desc: "키보드 가이드 열기" },
    { key: "Enter",       desc: "에이전트 채팅 전송" },
    { key: "Shift + Enter", desc: "에이전트 채팅 줄바꿈" },
    { key: "Escape",      desc: "모달 닫기" },
  ];
  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:500,
      display:"flex", alignItems:"center", justifyContent:"center" }}
      onClick={onClose}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:12,
        width:"min(400px,92vw)", padding:"20px 24px" }}
        onClick={e => e.stopPropagation()}>
        <div style={{ display:"flex", alignItems:"center", marginBottom:16 }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>⌨️ 키보드 단축키</span>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>
        <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
          {shortcuts.map((s, i) => (
            <div key={i} style={{ display:"flex", alignItems:"center", gap:12,
              padding:"6px 10px", background:T.card2, borderRadius:7 }}>
              <code style={{ fontSize:11, color:T.accentTxt,
                background:`${T.accent}15`, padding:"2px 8px",
                borderRadius:4, border:`1px solid ${T.accent}22`,
                whiteSpace:"nowrap", fontFamily:"'JetBrains Mono',monospace",
                minWidth:120, textAlign:"center" }}>{s.key}</code>
              <span style={{ fontSize:12, color:T.textMid }}>{s.desc}</span>
            </div>
          ))}
        </div>
        <div style={{ marginTop:12, fontSize:10, color:T.textGhost, textAlign:"center" }}>
          배경 클릭 또는 Escape로 닫기
        </div>
      </div>
    </div>
  );
}


// ─── ChatHistoryModal ────────────────────────────────────────────────────────

function ChatHistoryModal({ onClose, onLoad, agentMap }: {
  onClose: () => void;
  onLoad: (agent: Agent, messages: {role:"user"|"agent"; text:string; tokens?:number}[]) => void;
  agentMap: Record<number, Agent>;
}) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [sessions, setSessions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState<string|null>(null);
  const [agentFilter, setAgentFilter] = useState<number>(0);

  useEffect(() => {
    fetchChatSessions()
      .then(d => setSessions(d.sessions || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const doLoad = async (s: any) => {
    try {
      const res = await (await fetch(`/api/agent-chat/sessions/${s.id}`, { headers: authHeaders() })).json();
      const msgs = (res.messages || []).map((m: any) => ({
        role: m.role === "user" ? "user" : "agent",
        text: m.content,
        tokens: m.tokens || 0,
      }));
      const agent = agentMap[s.agent_id];
      if (agent) {
        onLoad(agent, msgs);
        onClose();
      } else {
        alert("에이전트를 찾을 수 없습니다 (삭제됨?)");
      }
    } catch (e: any) { alert(e.message); }
  };

  const doDelete = async (sid: string) => {
    if (!confirm("채팅 세션을 삭제할까요?")) return;
    setDeleting(sid);
    try {
      await deleteChatSession(sid);
      setSessions(p => p.filter(s => s.id !== sid));
    } catch (e: any) { alert(e.message); }
    finally { setDeleting(null); }
  };

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:300,
      display:"flex", alignItems:"center", justifyContent:"center" }}
      onClick={onClose}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:12,
        width:"min(580px,96vw)", maxHeight:"80vh", display:"flex", flexDirection:"column" }}
        onClick={e => e.stopPropagation()}>

        <div style={{ padding:"13px 20px", borderBottom:`1px solid ${T.border}`,
          display:"flex", alignItems:"center", gap:10 }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>💬 채팅 히스토리</span>
          {sessions.length > 0 && (
            <select value={agentFilter} onChange={e => setAgentFilter(+e.target.value)}
              style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6,
                padding:"4px 8px", color:T.text, fontSize:11, fontFamily:"inherit" }}>
              <option value={0}>전체 에이전트</option>
              {[...new Set(sessions.map(s => s.agent_id))].map(id => {
                const a = agentMap[id];
                return <option key={id} value={id}>{a ? `${a.emoji} ${a.name_ko ?? a.name}` : `agent-${id}`}</option>;
              })}
            </select>
          )}
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        <div style={{ overflowY:"auto", flex:1, padding:"10px 16px" }}>
          {loading ? (
            <div style={{ textAlign:"center", padding:40, color:T.textFaint }}>⟳ 로딩...</div>
          ) : sessions.length === 0 ? (
            <div style={{ textAlign:"center", padding:40, color:T.textGhost }}>
              <div style={{ fontSize:28, marginBottom:8 }}>💬</div>
              <div>저장된 채팅이 없습니다</div>
              <div style={{ fontSize:10, marginTop:6, color:T.textGhost }}>
                에이전트 채팅 모달에서 💾 저장 버튼을 클릭하세요
              </div>
            </div>
          ) : sessions.filter(s => !agentFilter || s.agent_id === agentFilter).map(s => {
            const agent = agentMap[s.agent_id];
            return (
              <div key={s.id} style={{ display:"flex", alignItems:"center", gap:10,
                padding:"9px 12px", marginBottom:6, background:T.card2,
                borderRadius:8, border:`1px solid ${T.border}`,
                borderLeft:`3px solid ${agent?.color ?? T.border}` }}>
                <span style={{ fontSize:18 }}>{agent?.emoji ?? "🤖"}</span>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:11, fontWeight:600,
                    color: agent?.color ?? T.text,
                    overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                    {agent ? (agent.name_ko ?? agent.name) : s.agent_name}
                  </div>
                  <div style={{ fontSize:9, color:T.textGhost }}>
                    {s.message_count}개 메시지 · {s.updated_at?.slice(0,16) ?? ""}
                  </div>
                </div>
                <button onClick={() => doLoad(s)}
                  style={{ padding:"3px 10px", background:`${T.accent}15`,
                    border:`1px solid ${T.accent}33`, borderRadius:5,
                    color:T.accentTxt, fontSize:10, cursor:"pointer" }}>
                  불러오기
                </button>
                <button onClick={() => doDelete(s.id)} disabled={deleting===s.id}
                  style={{ background:"none", border:`1px solid #ef9a9a33`,
                    borderRadius:5, padding:"3px 7px",
                    color:"#ef9a9a66", fontSize:10, cursor:"pointer" }}>
                  {deleting===s.id ? "⟳" : "🗑"}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}


// ─── AgentGroupStatsModal ────────────────────────────────────────────────────

function AgentGroupStatsModal({ onClose }: { onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [groups, setGroups] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [tab, setTab] = useState<"groups"|"heatmap"|"leaders">("groups");
  const [leaders, setLeaders] = useState<any[]>([]);
  const [heatmap, setHeatmap] = useState<{grid:Record<string,number>; max_count:number; days:string[]} | null>(null);

  useEffect(() => {
    fetchAgentGroupStats()
      .then(d => setGroups(d.groups || []))
      .catch(() => {})
      .finally(() => setLoading(false));
    // 히트맵 데이터 로드
    fetch("/api/analytics/activity-heatmap", { headers: authHeaders() })
      .then(r => r.json())
      .then(d => setHeatmap(d))
      .catch(() => {});
    // 리더보드 로드
    fetchAgentLeaderboard(20)
      .then(d => setLeaders(d.leaderboard || []))
      .catch(() => {});
  }, []);

  const totalEx = groups.reduce((s, g) => s + g.total_exchanges, 0);

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:300,
      display:"flex", alignItems:"center", justifyContent:"center" }}
      onClick={onClose}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14,
        width:"min(650px,96vw)", maxHeight:"85vh", display:"flex", flexDirection:"column" }}
        onClick={e => e.stopPropagation()}>

        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`,
          display:"flex", alignItems:"center", gap:10 }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>📊 토론 통계</span>
          <div style={{ display:"flex", gap:4 }}>
            {(["groups","heatmap","leaders"] as const).map(t => (
              <button key={t} onClick={() => setTab(t)}
                style={{ fontSize:10, padding:"3px 10px",
                  background: tab===t ? `${T.accent}22` : T.card2,
                  border:`1px solid ${tab===t ? T.accent+"55" : T.border2}`,
                  borderRadius:6, color: tab===t ? T.accentTxt : T.textFaint,
                  cursor:"pointer" }}>
                {t==="groups" ? "⬡ 그룹별" : t==="heatmap" ? "⏰ 시간대" : "🏆 순위"}
              </button>
            ))}
          </div>
          {totalEx > 0 && <span style={{ fontSize:10, color:T.textGhost }}>총 {totalEx.toLocaleString()} 발언</span>}
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        <div style={{ overflowY:"auto", flex:1, padding:"14px 16px" }}>

          {/* 히트맵 탭 */}
          {/* 순위 탭 */}
          {tab === "leaders" && (
            <div>
              {leaders.length === 0 ? (
                <div style={{ textAlign:"center", padding:40, color:T.textGhost }}>
                  <div style={{ fontSize:28, marginBottom:8 }}>🏆</div>
                  <div>아직 토론 데이터가 없습니다</div>
                </div>
              ) : leaders.map((a, i) => {
                const medal = i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `${i+1}.`;
                const barW = Math.round(a.exchange_count / (leaders[0]?.exchange_count || 1) * 100);
                return (
                  <div key={a.agent_id} style={{ display:"flex", alignItems:"center", gap:10,
                    padding:"8px 12px", marginBottom:5,
                    background: i < 3 ? `${a.color}10` : T.card2,
                    borderRadius:8,
                    border:`1px solid ${i < 3 ? a.color+"33" : T.border}` }}>
                    <span style={{ fontSize: i < 3 ? 18 : 11,
                      color:T.textGhost, minWidth:24, textAlign:"center" }}>{medal}</span>
                    <span style={{ fontSize:18 }}>{a.emoji}</span>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:11, fontWeight:600, color:a.color,
                        overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                        {a.name_ko || a.name}
                      </div>
                      <div style={{ height:3, background:T.border, borderRadius:2,
                        overflow:"hidden", marginTop:3 }}>
                        <div style={{ height:"100%", width:`${barW}%`,
                          background:a.color, borderRadius:2, transition:"width .4s" }} />
                      </div>
                    </div>
                    <div style={{ textAlign:"right", fontSize:9, color:T.textGhost }}>
                      <div>{a.exchange_count.toLocaleString()}발언</div>
                      <div>{a.session_count}세션</div>
                      <div>평균 {a.avg_length}자</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {tab === "heatmap" && (
            <div>
              {heatmap === null ? (
                <div style={{ textAlign:"center", padding:40, color:T.textFaint }}>⟳ 로딩...</div>
              ) : Object.keys(heatmap.grid).length === 0 ? (
                <div style={{ textAlign:"center", padding:40, color:T.textGhost }}>
                  <div style={{ fontSize:28, marginBottom:8 }}>📅</div>
                  <div>아직 토론 데이터가 없습니다</div>
                </div>
              ) : (
                <div>
                  <div style={{ fontSize:10, color:T.textGhost, marginBottom:12 }}>
                    요일 × 시간대별 토론 발언 수 분포
                  </div>
                  <div style={{ display:"flex", flexDirection:"column", gap:3 }}>
                    {heatmap.days.map((day: string, dow: number) => (
                      <div key={dow} style={{ display:"flex", alignItems:"center", gap:3 }}>
                        <div style={{ width:18, fontSize:9, color:T.textGhost,
                          textAlign:"right", flexShrink:0 }}>{day}</div>
                        {Array.from({length:24}, (_, h) => {
                          const cnt = heatmap.grid[`${dow}-${h}`] || 0;
                          const intensity = heatmap.max_count > 0 ? cnt / heatmap.max_count : 0;
                          const bg = intensity === 0 ? T.border : `rgba(${dark ? "100,200,255" : "30,120,220"},${0.1 + intensity * 0.9})`;
                          return (
                            <div key={h} title={`${day} ${h}시: ${cnt}발언`}
                              style={{ flex:1, height:16, borderRadius:2, background:bg, minWidth:0 }} />
                          );
                        })}
                      </div>
                    ))}
                    <div style={{ display:"flex", marginTop:4, paddingLeft:21, gap:3 }}>
                      {[0,6,12,18,23].map(h => (
                        <div key={h} style={{ fontSize:8, color:T.textGhost }}>{h}시</div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 그룹별 탭 */}
          {tab === "groups" && (
            <div>
              {loading ? (
                <div style={{ textAlign:"center", padding:40, color:T.textFaint }}>⟳ 로딩 중...</div>
              ) : groups.length === 0 ? (
                <div style={{ textAlign:"center", padding:40, color:T.textGhost }}>
                  <div style={{ fontSize:24, marginBottom:8 }}>📭</div>
                  <div>아직 토론 데이터가 없습니다</div>
                </div>
              ) : (
                <div>
                  {groups.map((g: any) => {
                    const pct = totalEx > 0 ? Math.round(g.total_exchanges / totalEx * 100) : 0;
                    const isExp = expanded === g.key;
                    const maxEx = Math.max(...g.agents.map((a: any) => a.exchanges), 1);
                    return (
                      <div key={g.key} style={{ marginBottom:10 }}>
                        <div onClick={() => setExpanded(isExp ? null : g.key)}
                          style={{ display:"flex", alignItems:"center", gap:10,
                            padding:"10px 14px", background:isExp?`${g.color}15`:T.card2,
                            borderRadius:isExp?"8px 8px 0 0":8,
                            border:`1px solid ${isExp?g.color+"44":T.border}`,
                            cursor:"pointer" }}>
                          <span style={{ fontSize:16 }}>{g.emoji}</span>
                          <div style={{ flex:1 }}>
                            <div style={{ fontSize:12, fontWeight:700, color:g.color }}>{g.label}</div>
                            <div style={{ fontSize:9, color:T.textGhost, marginTop:1 }}>
                              {g.total_agents}명 · {g.total_exchanges.toLocaleString()}발언 · {g.total_sessions}세션
                            </div>
                          </div>
                          <div style={{ width:80 }}>
                            <div style={{ height:4, background:T.border, borderRadius:2, overflow:"hidden" }}>
                              <div style={{ height:"100%", width:`${pct}%`, background:g.color, borderRadius:2 }} />
                            </div>
                            <div style={{ fontSize:8, color:g.color, textAlign:"right", marginTop:2 }}>{pct}%</div>
                          </div>
                          <span style={{ fontSize:10, color:T.textGhost }}>{isExp ? "▲" : "▼"}</span>
                        </div>
                        {isExp && (
                          <div style={{ border:`1px solid ${g.color}33`, borderTop:"none",
                            borderRadius:"0 0 8px 8px", overflow:"hidden" }}>
                            {g.agents.map((a: any) => (
                              <div key={a.id} style={{ display:"flex", alignItems:"center", gap:10,
                                padding:"7px 14px", borderBottom:`1px solid ${T.border}`,
                                background:T.card }}>
                                <span style={{ fontSize:13 }}>{a.emoji}</span>
                                <div style={{ flex:1, minWidth:0 }}>
                                  <div style={{ fontSize:11, fontWeight:600, color:a.color,
                                    overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                                    {a.name_ko || a.name}
                                  </div>
                                  <div style={{ fontSize:9, color:T.textGhost }}>{a.role}</div>
                                </div>
                                <div style={{ textAlign:"right", minWidth:100 }}>
                                  <div style={{ height:3, background:T.border, borderRadius:2,
                                    overflow:"hidden", marginBottom:3 }}>
                                    <div style={{ height:"100%", width:`${a.exchanges/maxEx*100}%`,
                                      background:a.color, borderRadius:2 }} />
                                  </div>
                                  <div style={{ fontSize:9, color:T.textGhost }}>
                                    {a.exchanges}발언 · {a.sessions}세션
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

        </div>
      </div>
    </div>
  );
}


// ─── AgentDetailModal ────────────────────────────────────────────────────────

function AgentDetailModal({ agent, onClose, onChat, onEdit, isSelected, onToggleSelect, onCompare }: {
  agent: Agent;
  onClose: () => void;
  onChat?: () => void;
  onEdit?: () => void;
  isSelected?: boolean;
  onToggleSelect?: () => void;
  onCompare?: () => void;
}) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const groupMeta = useGroupMeta();
  const gm = groupMeta.find(g => g.key === agent.group);
  const [persona, setPersona] = useState<string | null>(null);

  useEffect(() => {
    fetchAgentPersona(agent.id)
      .then(p => setPersona(p))
      .catch(() => setPersona(null));
  }, [agent.id]);

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000cc", zIndex:450,
      display:"flex", alignItems:"center", justifyContent:"center" }}
      onClick={onClose}>
      <div style={{ background:T.card, border:`1px solid ${agent.color}44`,
        borderRadius:14, width:"min(500px,95vw)", maxHeight:"80vh",
        display:"flex", flexDirection:"column", overflow:"hidden" }}
        onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div style={{ padding:"16px 20px",
          background:`linear-gradient(135deg, ${agent.color}18, ${agent.color}06)`,
          borderBottom:`1px solid ${agent.color}22`,
          display:"flex", gap:14, alignItems:"flex-start" }}>
          <div style={{ width:52, height:52, borderRadius:12,
            background:`${agent.color}22`, border:`2px solid ${agent.color}55`,
            display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:26, flexShrink:0 }}>{agent.emoji}</div>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:16, fontWeight:700, color:agent.color, marginBottom:3 }}>
              {agentName(agent)}
            </div>
            <div style={{ fontSize:11, color:T.textMid, marginBottom:5 }}>{agent.role}</div>
            <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
              <span style={{ fontSize:9, padding:"2px 8px",
                background:gm?`${gm.color}18`:`${agent.color}18`,
                color:gm?.color ?? agent.color,
                borderRadius:8, border:`1px solid ${(gm?.color ?? agent.color)}33` }}>
                {gm ? `${gm.emoji} ${gm.label}` : agent.group}
              </span>
              {agent.handle && (
                <span style={{ fontSize:9, color:T.textGhost,
                  padding:"2px 6px", background:T.card2,
                  borderRadius:8, fontFamily:"monospace" }}>
                  {agent.handle}
                </span>
              )}
              {agent.isCustom && (
                <span style={{ fontSize:9, padding:"2px 8px",
                  background:`${T.gold}15`, color:T.gold,
                  borderRadius:8, border:`1px solid ${T.gold}33` }}>
                  ★ 커스텀
                </span>
              )}
            </div>
          </div>
          <button onClick={onClose}
            style={{ background:"none", border:"none",
              color:T.textDim, fontSize:18, cursor:"pointer", flexShrink:0 }}>✕</button>
        </div>

        {/* Persona */}
        <div style={{ flex:1, overflowY:"auto", padding:"16px 20px" }}>
          <div style={{ fontSize:9, color:T.textGhost, letterSpacing:".1em", marginBottom:8 }}>
            페르소나 (시스템 프롬프트)
          </div>
          {persona === null ? (
            <div style={{ color:T.textGhost, fontSize:12, padding:"12px 0" }}>⟳ 불러오는 중...</div>
          ) : persona ? (
            <div style={{ fontSize:12, color:T.textMid, lineHeight:1.85,
              background:T.card2, borderRadius:8, padding:"12px 14px",
              border:`1px solid ${T.border}`, whiteSpace:"pre-wrap" }}>
              {persona}
            </div>
          ) : (
            <div style={{ color:T.textGhost, fontSize:12 }}>페르소나 없음</div>
          )}
        </div>

        {/* Footer */}
        <div style={{ padding:"10px 16px", borderTop:`1px solid ${T.border}`,
          display:"flex", gap:8, justifyContent:"flex-end" }}>
          {onToggleSelect && (
            <button onClick={() => { onToggleSelect(); onClose(); }}
              style={{ padding:"6px 14px",
                background: isSelected ? `${agent.color}30` : T.card2,
                border:`1px solid ${isSelected ? agent.color+"66" : T.border2}`,
                borderRadius:7,
                color: isSelected ? agent.color : T.textDim,
                fontSize:11, cursor:"pointer", fontWeight: isSelected ? 700 : 400 }}>
              {isSelected ? "☑ 선택 해제" : "☐ 토론에 추가"}
            </button>
          )}
          {onChat && (
            <button onClick={() => { onClose(); onChat(); }}
              style={{ padding:"6px 14px", background:`${agent.color}18`,
                border:`1px solid ${agent.color}44`, borderRadius:7,
                color:agent.color, fontSize:11, cursor:"pointer" }}>
              💬 채팅 테스트
            </button>
          )}
          {onEdit && (
            <button onClick={() => { onClose(); onEdit(); }}
              style={{ padding:"6px 14px", background:T.card2,
                border:`1px solid ${T.border2}`, borderRadius:7,
                color:T.textDim, fontSize:11, cursor:"pointer" }}>
              ✏️ 편집
            </button>
          )}
          {onCompare && (
            <button onClick={() => { onCompare(); }}
              style={{ padding:"6px 14px", background:`${T.accent}12`,
                border:`1px solid ${T.accent}33`, borderRadius:7,
                color:T.accentTxt, fontSize:11, cursor:"pointer" }}>
              🔍 비교뷰
            </button>
          )}
        </div>
      </div>
    </div>
  );
}


// ─── GroupBadge ───────────────────────────────────────────────────────────────

function GroupBadge({ group, agentColor }: { group?: string; agentColor?: string }) {
  const groupMeta = useGroupMeta();
  if (!group || group === "council" || group === "secretary") return null;
  const gm = groupMeta.find(g => g.key === group);
  const label = gm ? `${gm.emoji} ${gm.label}` : group;
  const color = gm?.color ?? agentColor ?? "#7d8590";
  return (
    <span style={{ fontSize:8, padding:"1px 6px",
      background:`${color}14`, color:`${color}cc`,
      borderRadius:8, border:`1px solid ${color}28`,
      letterSpacing:".03em", flexShrink:0 }}>
      {label}
    </span>
  );
}


// ─── SidebarAgentRow ──────────────────────────────────────────────────────────

function SidebarAgentRow({ agent, selected, onToggle, onEdit, onDelete, onClone, onChat, onInfo, onMoveUp, onMoveDown, onMoveGroup, groupMeta, searchQuery, isFavorite, onFavorite, isActiveInDebate }: {
  agent: Agent; selected: boolean; onToggle: () => void;
  onEdit?: () => void; onDelete?: () => void; onClone?: () => void;
  onChat?: () => void; onInfo?: () => void; onMoveUp?: () => void;
  onMoveDown?: () => void; onMoveGroup?: (newGroup: string) => void;
  groupMeta?: { key: string; emoji: string; label?: string; color?: string }[];
  searchQuery?: string; isFavorite?: boolean; onFavorite?: () => void;
  isActiveInDebate?: boolean;
}) {
  const { dark } = useTheme();
  const T = dark ? DARK : LIGHT;

  // 그룹 이모지 동적 조회
  const groupEmoji = (() => {
    if (groupMeta) {
      const m = groupMeta.find(g => g.key === agent.group);
      if (m) return m.emoji + " ";
    }
    // fallback 하드코딩
    if (agent.group === "secretary") return "✦ ";
    if (agent.group === "legal")     return "⚖️ ";
    if (agent.group === "records")   return "📚 ";
    if (agent.group === "archives")  return "🏛️ ";
    if (agent.isCustom)              return "★ ";
    return "";
  })();

  const [hovered, setHovered] = useState(false);

  return (
    <div
      title={`${agent.name}${agent.role ? ` — ${agent.role}` : ""}${agent.handle ? `\n${agent.handle}` : ""}`}
      style={{ display:"flex", alignItems:"center", gap:5, padding:"4px 5px", borderRadius:5, marginBottom:1,
        background: selected ? `${agent.color}0d` : hovered ? `${agent.color}08` : "transparent",
        border:`1px solid ${selected ? agent.color+"28" : hovered ? agent.color+"1a" : "transparent"}`,
        cursor:"pointer", transition:"background .12s, border .12s",
        boxShadow: isActiveInDebate ? `0 0 0 1.5px ${agent.color}88` : "none" }}
      onClick={onToggle}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onDoubleClick={onInfo ? e => { e.stopPropagation(); onInfo(); } : undefined}>
      <AgentBadge agent={agent} />
      <div style={{ minWidth:0, flex:1 }}>
        <div
          onClick={onInfo ? e => { e.stopPropagation(); onInfo(); } : undefined}
          style={{ fontSize:11, fontWeight:600, color: selected ? agent.color : T.textGhost,
            overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap",
            cursor: onInfo ? "pointer" : "inherit" }}
          title={agent.persona
            ? `${agent.role}\n\n${agent.persona.slice(0, 120)}${agent.persona.length > 120 ? "..." : ""}`
            : (onInfo ? "클릭해서 상세보기" : undefined)}>
          {isActiveInDebate && (
            <span style={{ display:"inline-block", width:5, height:5,
              borderRadius:"50%", background:agent.color,
              animation:"pulse 1s ease infinite", marginRight:2,
              flexShrink:0 }} />
          )}
          {groupEmoji}{searchQuery?.trim() ? (() => {
            const name = agentName(agent);
            const lq = searchQuery.toLowerCase();
            const idx = name.toLowerCase().indexOf(lq);
            if (idx < 0) return name;
            return <>{name.slice(0,idx)}<mark style={{ background:"#ffcc0244",
              color:agent.color, borderRadius:2, padding:"0 1px" }}>{name.slice(idx,idx+lq.length)}</mark>{name.slice(idx+lq.length)}</>;
          })() : agentName(agent)}
        </div>
        <div style={{ fontSize:9, color:T.textMicro }}>
          {agent.role}
          {searchQuery?.trim() && groupMeta && (() => {
            const gm = groupMeta.find(g => g.key === agent.group);
            if (!gm) return null;
            return (
              <span style={{ marginLeft:4, color:gm.color ?? agent.color,
                fontSize:8, opacity:.8 }}>
                {gm.emoji}
              </span>
            );
          })()}
        </div>
      </div>
      <div style={{ display:"flex", gap:1, flexShrink:0 }}>
        {(onMoveUp || onMoveDown) && (
          <div style={{ display:"flex", flexDirection:"column", gap:1 }}>
            <button onClick={e => { e.stopPropagation(); onMoveUp?.(); }}
              disabled={!onMoveUp}
              style={{ background:"none", border:"none", cursor:onMoveUp?"pointer":"default",
                color:onMoveUp?T.textGhost:"transparent", fontSize:7, padding:"0 2px",
                lineHeight:1.2, opacity:.7 }}>▲</button>
            <button onClick={e => { e.stopPropagation(); onMoveDown?.(); }}
              disabled={!onMoveDown}
              style={{ background:"none", border:"none", cursor:onMoveDown?"pointer":"default",
                color:onMoveDown?T.textGhost:"transparent", fontSize:7, padding:"0 2px",
                lineHeight:1.2, opacity:.7 }}>▼</button>
          </div>
        )}
        {onChat && (
          <button onClick={e => { e.stopPropagation(); onChat(); }}
            style={{ background:"none", border:"none", cursor:"pointer",
              color:T.textGhost, fontSize:9, padding:"1px 2px", opacity:.55 }}
            title="채팅 테스트">💬</button>
        )}
        {onClone && (
          <button onClick={e => { e.stopPropagation(); onClone(); }}
            style={{ background:"none", border:"none", cursor:"pointer",
              color:T.textGhost, fontSize:9, padding:"1px 2px", opacity:.55 }}
            title="복제">⧉</button>
        )}
        {onEdit && (
          <button onClick={e => { e.stopPropagation(); onEdit(); }}
            style={{ background:"none", border:"none", cursor:"pointer",
              color:T.textGhost, fontSize:9, padding:"1px 2px", opacity:.6 }}
            title="편집">✏️</button>
        )}
        {onMoveGroup && groupMeta && groupMeta.length > 1 && (
          <select
            onClick={e => e.stopPropagation()}
            onChange={e => { if (e.target.value) onMoveGroup(e.target.value); e.target.value = ""; }}
            defaultValue=""
            title="그룹 이동"
            style={{ fontSize:8, background:T.card2, border:`1px solid ${T.border2}`,
              borderRadius:3, color:T.textGhost, cursor:"pointer",
              padding:"0 1px", width:18, height:14, appearance:"none",
              textAlignLast:"center" }}>
            <option value="" disabled>↕</option>
            {groupMeta.filter(g => g.key !== agent.group && g.key !== "secretary").map(g => (
              <option key={g.key} value={g.key}>{g.emoji} {g.label ?? g.key}</option>
            ))}
          </select>
        )}
        {onFavorite && (
          <button onClick={e => { e.stopPropagation(); onFavorite(); }}
            style={{ background:"none", border:"none", cursor:"pointer",
              color: isFavorite ? "#ffcc02" : T.textGhost+"55",
              fontSize:10, padding:"1px 2px", lineHeight:1,
              transition:"color .15s" }}
            title={isFavorite ? "즐겨찾기 해제" : "즐겨찾기 추가"}>
            {isFavorite ? "★" : "☆"}
          </button>
        )}
        {onDelete && (
          <button onClick={e => { e.stopPropagation(); onDelete(); }}
            style={{ background:"none", border:"none", cursor:"pointer",
              color:"#ef535066", fontSize:9, padding:"1px 2px", opacity:.7 }}
            title="삭제">🗑</button>
        )}
      </div>
      <div style={{ width:5, height:5,
        borderRadius: agent.group==="secretary" ? "1px" : agent.group==="archives" ? "2px" : "50%",
        background: selected ? agent.color : T.border, flexShrink:0 }} />
    </div>
  );
}

// ─── ReactionBar ─────────────────────────────────────────────────────────────

const REACTION_EMOJIS = ["👍", "👎", "🔥", "🤔", "💡"];

function ReactionBar({ sessionId, agentId, roundNum, reactions, onUpdate }: {
  sessionId: string; agentId: number; roundNum: number;
  reactions: Reactions; onUpdate: (r: Reactions) => void;
}) {
  const key = `${agentId}:${roundNum}`;
  const myReactions = reactions[key] || {};
  const [pending, setPending] = useState<string | null>(null);

  const react = async (emoji: string) => {
    if (pending || sessionId.startsWith("pending")) return;
    setPending(emoji);
    try {
      const res = await toggleReaction(sessionId, agentId, roundNum, emoji);
      onUpdate(res.reactions);
    } catch {} finally { setPending(null); }
  };

  return (
    <div style={{ display:"flex", gap:4, flexWrap:"wrap", marginTop:6 }}>
      {REACTION_EMOJIS.map(em => {
        const cnt = myReactions[em] || 0;
        return (
          <button key={em} onClick={() => react(em)} disabled={!!pending}
            style={{ background: cnt > 0 ? "#ffd54f15" : "transparent",
              border:`1px solid ${cnt > 0 ? "#ffd54f44" : "#30363d"}`,
              borderRadius:12, padding:"1px 8px", fontSize:11, cursor:"pointer",
              color: cnt > 0 ? "#ffd54f" : "#484f58",
              display:"flex", alignItems:"center", gap:3 }}>
            {em}{cnt > 0 && <span style={{ fontSize:10, fontWeight:700 }}>{cnt}</span>}
          </button>
        );
      })}
    </div>
  );
}

// ─── ExchangeCard ─────────────────────────────────────────────────────────────

function ExchangeCard({ exchange, agent, sessionId, roundNum, searchQuery, reactions, onReactionsUpdate, isDone, onChatAgent, onQuoteTopic, agentNames, onBookmark, isBookmarked }: {
  exchange: Exchange | SecretaryResponse; agent: Agent;
  sessionId: string; roundNum: number; searchQuery?: string;
  reactions: Reactions; onReactionsUpdate: (r: Reactions) => void;
  isDone: boolean;
  onChatAgent?: (agent: Agent) => void;
  onQuoteTopic?: (text: string) => void;
  agentNames?: {name:string; nameKo?:string; color:string}[];
  onBookmark?: () => void;
  isBookmarked?: boolean;
}) {
  const { dark } = useTheme();
  const T = dark ? DARK : LIGHT;
  const isSec = agent.group === "secretary";
  const roundLabel = "roundLabel" in exchange ? exchange.roundLabel : "간사 처리";
  const isStreaming = !!exchange.streaming;
  const costUsd = "costUsd" in exchange ? exchange.costUsd : undefined;
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const COLLAPSE_THRESHOLD = 400;
  const isLong = exchange.text.length > COLLAPSE_THRESHOLD;
  const [collapsed, setCollapsed] = useState(true);
  const [qualScore, setQualScore] = useState<{total:number; brief_reason:string; logic:number; evidence:number; originality:number} | null>(null);
  const [scoring, setScoring] = useState(false);

  // 발언 강도·감정 분석 (클라이언트 사이드 키워드 기반)
  const intensity = useMemo(() => {
    const t = exchange.text.toLowerCase();
    const attack = ["틀렸", "잘못", "오류", "모순", "반박", "동의할 수 없", "근거 없", "주장과 달리", "잘못됐", "아니다", "틀리다"];
    const logic  = ["따라서", "왜냐하면", "근거", "데이터", "연구", "통계", "사례", "증거", "분석", "논리", "결론적으로"];
    const agree  = ["동의", "맞다", "옳다", "공감", "타당", "수긍", "인정", "좋은 지적", "날카롭다"];
    const emotion= ["반드시", "절대", "충격", "놀랍", "심각", "위험", "매우", "강하게", "강력히", "분명히", "명백히"];
    const score_attack = attack.filter(k => t.includes(k)).length;
    const score_logic  = logic.filter(k => t.includes(k)).length;
    const score_agree  = agree.filter(k => t.includes(k)).length;
    const score_emotion= emotion.filter(k => t.includes(k)).length;
    const total = score_attack + score_logic + score_agree + score_emotion;
    const dominant = score_attack > score_logic && score_attack > score_agree
      ? "attack" : score_logic > score_agree ? "logic"
      : score_agree > 0 ? "agree" : score_emotion > 1 ? "emotion" : "neutral";
    return { dominant, total, score_attack, score_logic, score_agree, score_emotion };
  }, [exchange.text]);

  const bodyHtml = useMemo(() => {
    if (showRaw) return "";
    let html = hlSearch(md2html(exchange.text), searchQuery || "");
    if (agentNames && agentNames.length > 0 && !searchQuery) {
      html = hlMentions(html, agentNames);
    }
    return html;
  }, [exchange.text, searchQuery, showRaw, agentNames]);

  const wordCount = useMemo(() => exchange.text.split(/\s+/).filter(Boolean).length, [exchange.text]);

  return (
    <div style={{ display:"flex", gap:10, padding: isSec ? "15px 17px" : "10px 12px",
      background: isSec ? `${agent.color}08` : T.card2,
      borderRadius:8,
      border:`1px solid ${agent.color}${isSec?"44":"1e"}`,
      borderLeft: isSec
        ? `3px solid ${agent.color}88`
        : agent.group && agent.group !== "council"
          ? `3px solid ${agent.color}66`
          : `1px solid ${agent.color}1e`,
      animation: isStreaming ? "none" : "fadeIn .22s ease" }}>
      <AgentBadge agent={agent} />
      <div style={{ flex:1, minWidth:0 }}>
        {/* Header row */}
        <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:5, flexWrap:"wrap" }}>
          <span style={{ color:agent.color, fontWeight:700, fontSize:12 }}>
            {agent.group==="secretary" ? "✦ " :
             agent.group==="legal"     ? "⚖️ " :
             agent.group==="records"   ? "📚 " :
             agent.group==="archives"  ? "🏛️ " : "⬡ "}
            {agentName(agent)}
          </span>
          <span style={{ color:T.textFaint, fontSize:10 }}>{agent.handle}</span>
          {/* 그룹 뱃지 (council/secretary 제외) */}
          <GroupBadge group={agent.group} agentColor={agent.color} />
          <span style={{ fontSize:10, padding:"1px 6px", background:`${agent.color}15`, color:agent.color,
            borderRadius:4, border:`1px solid ${agent.color}30` }}>{agent.role}</span>
          <span style={{ fontSize:9, color:T.textFaint, background:T.border, padding:"1px 5px", borderRadius:3 }}>{roundLabel}</span>
          {"secMode" in exchange && exchange.secMode && <SecModeTag mode={(exchange as any).secMode} T={T} />}
          {costUsd !== undefined && costUsd > 0 &&
            <span style={{ fontSize:9, color:T.accentTxt, background:`${T.accentTxt}10`, padding:"1px 5px", borderRadius:3, border:`1px solid ${T.accentTxt}20` }}>{fmtCost(costUsd)}</span>}
          {/* 프로바이더 배지 */}
          {(() => {
            const prov = ("provider" in exchange) ? (exchange as any).provider : undefined;
            if (!prov || prov === "anthropic") return null;
            const pEmoji: Record<string,string> = {
              openai:"🟢", gemini:"🔵", grok:"⚫", upstage:"☀️"
            };
            const pColor: Record<string,string> = {
              openai:"#74aa9c", gemini:"#4285f4", grok:"#a0a0a0", upstage:"#f5a623"
            };
            const em = pEmoji[prov] || "🔧";
            const c  = pColor[prov]  || "#7d8590";
            const modelShort = ((exchange as any).model || "").split("-").slice(0,2).join("-");
            return (
              <span title={`${prov}/${(exchange as any).model || ""}`}
                style={{ fontSize:8, padding:"1px 5px", borderRadius:3,
                  background:`${c}15`, color:c,
                  border:`1px solid ${c}33` }}>
                {em} {modelShort}
              </span>
            );
          })()}
          {/* 발언 강도 인디케이터 */}
          {!isSec && !isStreaming && intensity.total > 0 && (() => {
            const icons: Record<string,string> = { attack:"⚔️", logic:"🔬", agree:"🤝", emotion:"🔥", neutral:"" };
            const colors: Record<string,string> = { attack:"#ef9a9a", logic:"#90caf9", agree:"#a5d6a7", emotion:"#ffab40", neutral:T.textGhost };
            const icon = icons[intensity.dominant];
            if (!icon) return null;
            return (
              <span title={`반박${intensity.score_attack} 논리${intensity.score_logic} 동의${intensity.score_agree} 감정${intensity.score_emotion}`}
                style={{ fontSize:9, padding:"1px 5px", borderRadius:3,
                  background:colors[intensity.dominant]+"15",
                  color:colors[intensity.dominant],
                  border:`1px solid ${colors[intensity.dominant]}33` }}>
                {icon}
              </span>
            );
          })()}
          {isStreaming && <span style={{ fontSize:9, color:agent.color, animation:"pulse 1s ease infinite" }}>● 생성 중...</span>}

          {/* Action buttons */}
          <div style={{ marginLeft:"auto", display:"flex", gap:3 }}>
            {onChatAgent && !isSec && (
              <button onClick={e => { e.stopPropagation(); onChatAgent(agent); }}
                title={`${agentName(agent)}과 채팅`}
                style={{ background:"none", border:`1px solid ${agent.color}33`, borderRadius:4,
                  padding:"1px 6px", color:agent.color+"99", fontSize:9, cursor:"pointer" }}>
                💬
              </button>
            )}
            <button onClick={() => setShowRaw(p => !p)} title="원문/렌더링 전환"
              style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:4,
                padding:"1px 6px", color: showRaw ? T.accentTxt : T.textFaint, fontSize:9, cursor:"pointer" }}>
              {showRaw ? "MD" : "</>"}
            </button>
            <button onClick={async e => {
              e.stopPropagation();
              await navigator.clipboard.writeText(exchange.text);
              setCopied(true); setTimeout(() => setCopied(false), 1500);
            }} style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:4,
              padding:"1px 6px", color: copied ? T.accentTxt : T.textFaint, fontSize:9, cursor:"pointer" }}>
              {copied ? "✓" : "⎘"}
            </button>
            <button onClick={async e => {
              e.stopPropagation();
              if (isStreaming) return;
              setSaving(true);
              try { await exportSingleExchange(sessionId, agent.id, roundNum, agent.name, roundLabel); }
              catch(err:any){ alert(err.message); } finally { setSaving(false); }
            }} disabled={saving||isStreaming}
              style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:4,
                padding:"1px 6px", color:T.textFaint, fontSize:9, cursor:"pointer" }}>
              {saving ? "⟳" : "💾"}
            </button>
            {onBookmark && (
              <button onClick={e => { e.stopPropagation(); onBookmark(); }}
                title={isBookmarked ? "북마크 해제" : "북마크"}
                style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:4,
                  padding:"1px 6px", color: isBookmarked ? "#ffd54f" : T.textGhost,
                  fontSize:9, cursor:"pointer" }}>
                {isBookmarked ? "🔖" : "📌"}
              </button>
            )}
            {onQuoteTopic && isDone && !isSec && (
              <button
                onClick={e => {
                  e.stopPropagation();
                  const snippet = exchange.text.slice(0, 120).replace(/\n/g, " ").trim();
                  onQuoteTopic(`"${snippet}..." 에 대한 토론`);
                }}
                title="이 발언을 다음 토론 주제로"
                style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:4,
                  padding:"1px 6px", color:T.textGhost, fontSize:9, cursor:"pointer" }}>
                💬→
              </button>
            )}
            {isDone && !isSec && (
              <button
                onClick={async e => {
                  e.stopPropagation();
                  if (scoring) return;
                  setScoring(true);
                  try {
                    const result = await scoreExchange({
                      text: exchange.text,
                      topic: "",
                      agent_role: agent.role,
                    });
                    setQualScore(result);
                  } catch { /* ignore */ }
                  finally { setScoring(false); }
                }}
                disabled={scoring}
                title="발언 품질 AI 분석"
                style={{ background: qualScore ? `${T.accent}15` : "none",
                  border:`1px solid ${qualScore ? T.accent+"33" : T.border2}`,
                  borderRadius:4, padding:"1px 6px",
                  color: qualScore ? T.accentTxt : T.textFaint,
                  fontSize:9, cursor:"pointer" }}>
                {scoring ? "⟳" : qualScore ? `${qualScore.total}점` : "📊"}
              </button>
            )}
          </div>
        </div>

        {/* 품질 점수 패널 */}
        {qualScore && (
          <div style={{ margin:"4px 0 2px", padding:"6px 12px",
            background:`${T.accent}08`, borderRadius:6,
            border:`1px solid ${T.accent}18`,
            display:"flex", alignItems:"center", gap:10 }}>
            <span style={{ fontSize:16, fontWeight:700, color:T.accentTxt }}>
              {qualScore.total}
            </span>
            <div style={{ display:"flex", gap:8 }}>
              {[
                {label:"논리", val:qualScore.logic},
                {label:"근거", val:qualScore.evidence},
                {label:"독창성", val:qualScore.originality},
              ].map(s => (
                <div key={s.label} style={{ textAlign:"center" }}>
                  <div style={{ fontSize:8, color:T.textGhost }}>{s.label}</div>
                  <div style={{ fontSize:10, color: s.val >= 7 ? "#81c784" : s.val >= 4 ? "#ffcc02" : "#ef9a9a",
                    fontWeight:600 }}>{s.val}</div>
                </div>
              ))}
            </div>
            <div style={{ flex:1, fontSize:9, color:T.textMid, fontStyle:"italic" }}>
              {qualScore.brief_reason}
            </div>
            <button onClick={() => setQualScore(null)}
              style={{ background:"none", border:"none", color:T.textGhost, cursor:"pointer", fontSize:10 }}>✕</button>
          </div>
        )}

        {/* Body */}
        {showRaw ? (
          <pre style={{ color:T.textMid, fontSize:12, lineHeight:1.8, whiteSpace:"pre-wrap", wordBreak:"break-word",
            background:T.card, border:`1px solid ${T.border}`, borderRadius:6, padding:"10px 12px", margin:0,
            fontFamily:"'JetBrains Mono',monospace" }}>{exchange.text}{isStreaming && "▋"}</pre>
        ) : (
          <>
            <div style={{ color:T.textMid, fontSize:13, lineHeight:1.85,
              maxHeight: (isLong && collapsed && !isStreaming) ? "8em" : "none",
              overflow: (isLong && collapsed && !isStreaming) ? "hidden" : "visible",
              maskImage: (isLong && collapsed && !isStreaming)
                ? "linear-gradient(to bottom, black 60%, transparent 100%)"
                : "none" }}
              dangerouslySetInnerHTML={{ __html: bodyHtml + (isStreaming ?
                '<span style="border-right:2px solid currentColor;animation:blink .7s step-end infinite;margin-left:1px"> </span>' : "") }} />
            {isLong && !isStreaming && (
              <button onClick={() => setCollapsed(p => !p)}
                style={{ marginTop:4, fontSize:9, color:T.accentTxt, background:"none",
                  border:"none", cursor:"pointer", padding:"2px 0" }}>
                {collapsed ? `▼ 펼치기 (${exchange.text.length.toLocaleString()}자)` : "▲ 접기"}
              </button>
            )}
          </>
        )}

        {/* Footer */}
        {!isStreaming && (
          <div style={{ marginTop:6, display:"flex", alignItems:"center", justifyContent:"space-between", flexWrap:"wrap", gap:4 }}>
            <span style={{ fontSize:9, color:T.textMicro }}>
              {wordCount.toLocaleString()}단어 · {exchange.text.length.toLocaleString()}자
              {"ts" in exchange && exchange.ts && (
                <span style={{ marginLeft:6, opacity:.6 }}>
                  {new Date(exchange.ts as number).toLocaleTimeString("ko-KR", { hour:"2-digit", minute:"2-digit", second:"2-digit" })}
                </span>
              )}
            </span>
          </div>
        )}

        {/* Reactions */}
        {!isStreaming && isDone && !sessionId.startsWith("pending") && (
          <ReactionBar sessionId={sessionId} agentId={agent.id} roundNum={roundNum}
            reactions={reactions} onUpdate={onReactionsUpdate} />
        )}
      </div>
    </div>
  );
}

// ─── RoundSection ─────────────────────────────────────────────────────────────

function RoundSection({ round, color, agentMap, sessionId, defaultOpen, searchQuery, reactions, onReactionsUpdate, isDone, onChatAgent, onQuoteTopic, agentNames, onBookmark, bookmarks }: {
  round: { num:number; label:string; exchanges:Exchange[] };
  color: string; agentMap: Record<number,Agent>; sessionId: string;
  defaultOpen: boolean; searchQuery?: string;
  reactions: Reactions; onReactionsUpdate: (r: Reactions) => void; isDone: boolean;
  onChatAgent?: (agent: Agent) => void;
  onQuoteTopic?: (text: string) => void;
  agentNames?: {name:string; nameKo?:string; color:string}[];
  onBookmark?: (agentId:number, roundNum:number, text:string, agentName:string) => void;
  bookmarks?: {sessionId:string;agentId:number;roundNum:number;text:string}[];
}) {
  const [open, setOpen] = useState(defaultOpen);
  const groupMeta = useGroupMeta();
  const filtered = searchQuery
    ? round.exchanges.filter(ex => ex.text.toLowerCase().includes(searchQuery.toLowerCase()))
    : round.exchanges;

  // 그룹별 발언 수 집계 (라운드 헤더용)
  const groupCounts: Record<string, number> = {};
  filtered.forEach(ex => {
    const a = agentMap[ex.agentId];
    if (a && a.group && a.group !== "secretary") {
      groupCounts[a.group] = (groupCounts[a.group] || 0) + 1;
    }
  });

  // 토론 품질 지표: 평균 발언 길이 + 참여 다양성
  const councilExs = filtered.filter(ex => {
    const a = agentMap[ex.agentId];
    return a && a.group !== "secretary";
  });
  const avgLen = councilExs.length > 0
    ? Math.round(councilExs.reduce((s, ex) => s + ex.text.length, 0) / councilExs.length)
    : 0;
  const uniqueAgents = new Set(councilExs.map(ex => ex.agentId)).size;
  const qualityColor = avgLen > 200 ? "#81c784" : avgLen > 100 ? "#ffcc02" : "#ef9a9a";

  return (
    <div style={{ marginBottom:10 }}>
      <button onClick={() => setOpen(!open)} style={{ display:"flex", alignItems:"center", gap:8,
        width:"100%", background:"none", border:"none", cursor:"pointer", padding:"4px 0", marginBottom: open ? 7 : 0 }}>
        <div style={{ width:3, height:14, background:color, borderRadius:2 }} />
        <span style={{ fontSize:10, color, fontWeight:700, letterSpacing:".07em" }}>
          {round.label === "최종 평결" ? "🏆" :
           round.label === "최후 결전" ? "⚡" :
           round.label === "정면 대결" ? "🔥" :
           round.label === "첫 번째 충돌" ? "💥" : "⬡"} {round.label} ({filtered.length}{searchQuery && filtered.length!==round.exchanges.length ? `/총${round.exchanges.length}` : ""}명)
        </span>
        {/* 그룹 배지 (3개 이상 그룹 참여 시) */}
        {Object.keys(groupCounts).length > 1 && groupMeta.length > 0 && (
          <div style={{ display:"flex", gap:3 }}>
            {Object.entries(groupCounts).slice(0, 4).map(([gk, cnt]) => {
              const gm = groupMeta.find(g => g.key === gk);
              if (!gm) return null;
              return (
                <span key={gk} style={{ fontSize:8, padding:"1px 5px",
                  background:`${gm.color}18`, color:gm.color,
                  borderRadius:8, border:`1px solid ${gm.color}33` }}>
                  {gm.emoji}{cnt}
                </span>
              );
            })}
          </div>
        )}
        {round.exchanges.some((e:any) => e.secMode) && (
          <span style={{ fontSize:9, color:"#ffa726", background:"#ffa72611",
            border:"1px solid #ffa72633", borderRadius:3, padding:"1px 5px" }}>
            ✦ 간사 개입
          </span>
        )}
        <span style={{ marginLeft:"auto", display:"flex", alignItems:"center", gap:8 }}>
          {avgLen > 0 && (
            <span title={`평균 발언 길이: ${avgLen}자 · ${uniqueAgents}명 참여`}
              style={{ fontSize:8, color:qualityColor, opacity:.8 }}>
              {avgLen}자/{uniqueAgents}명
            </span>
          )}
          <span style={{ fontSize:11, color:"#484f58" }}>{open ? "▲" : "▼"}</span>
        </span>
      </button>
      {open && (
        <div style={{ display:"flex", flexDirection:"column", gap:6, paddingLeft:10, borderLeft:`1px solid ${color}22` }}>
          {filtered.map((ex, i) => {
            const a = agentMap[ex.agentId];
            if (!a) return null;
            // 이전 발언과 그룹이 다르면 구분선
            const prevA = i > 0 ? agentMap[filtered[i-1].agentId] : null;
            const showGroupSep = prevA && prevA.group !== a.group;
            const gm = showGroupSep ? groupMeta.find(g => g.key === a.group) : null;
            return (
              <div key={i}>
                {showGroupSep && gm && (
                  <div style={{ fontSize:8, color:gm.color, letterSpacing:".08em",
                    padding:"3px 0 2px", opacity:.8 }}>
                    {gm.emoji} {gm.label}
                  </div>
                )}
                <ExchangeCard exchange={ex} agent={a} sessionId={sessionId} roundNum={round.num}
                  searchQuery={searchQuery} reactions={reactions} onReactionsUpdate={onReactionsUpdate} isDone={isDone}
                  onChatAgent={onChatAgent}
                  onQuoteTopic={onQuoteTopic}
                  agentNames={agentNames}
                  onBookmark={onBookmark ? () => onBookmark(a.id, ex.round, ex.text, (a as any).name_ko || a.name) : undefined}
                  isBookmarked={bookmarks?.some(b => b.sessionId===sessionId && b.agentId===a.id && b.roundNum===ex.round && ex.text.startsWith(b.text.slice(0,50)))} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── StatsPanel ───────────────────────────────────────────────────────────────

function StatsPanel({ stats, tokenStats, agentMap, onClose }: {
  stats: SessionStats; tokenStats: TokenStats | null; agentMap: Record<number,Agent>; onClose: () => void;
}) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const groupMeta = useGroupMeta();
  const groupMetaMap = Object.fromEntries(groupMeta.map(g => [g.key, g]));
  const [tab, setTab] = useState<"words"|"tokens"|"mentions">("words");
  const council = stats.agents.filter(a => a.group !== "secretary");
  const maxWords = Math.max(...stats.agents.map(a => a.total_words), 1);
  const mentionPairs = council.flatMap(a => Object.entries(a.mentions_made||{}).map(([oid,cnt]) => ({
    from: a.name, to: agentMap[Number(oid)]?.name||String(oid), count: cnt as number, fromColor: a.color
  }))).sort((a,b) => b.count - a.count);

  const tabBtn = (k: "words"|"tokens"|"mentions", label: string) => (
    <button onClick={() => setTab(k)} style={{ padding:"4px 12px", background: tab===k ? `${T.accent}22` : "none",
      border:`1px solid ${tab===k ? T.accent+"55" : T.border2}`, borderRadius:5,
      color: tab===k ? T.accentTxt : T.textDim, fontSize:11, cursor:"pointer" }}>{label}</button>
  );

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:200, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14,
        width:"min(750px,95vw)", maxHeight:"84vh", display:"flex", flexDirection:"column" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10 }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>📊 토론 통계</span>
          <div style={{ display:"flex", gap:5 }}>{tabBtn("words","발언량")}{tabBtn("tokens","토큰·비용")}{tabBtn("mentions","멘션")}</div>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        {/* Summary */}
        <div style={{ display:"flex", flexWrap:"wrap", borderBottom:`1px solid ${T.border}` }}>
          {[[
            "발언", stats.total_exchanges,
          ],[
            "단어", stats.total_words.toLocaleString(),
          ],[
            "평균 발언 길이", stats.total_exchanges > 0
              ? Math.round(stats.total_words / stats.total_exchanges) + "단어"
              : "-",
          ],[
            "라운드", stats.total_rounds,
          ],[
            "보고서", stats.total_sec_responses,
          ],[
            "최다 발언", (() => {
              const top = [...stats.agents].sort((a,b) => b.total_words - a.total_words)[0];
              return top ? (agentMap[top.agent_id]?.emoji ?? top.emoji) + " " + top.name.slice(0,6) : "-";
            })(),
          ],
          ...(tokenStats ? [
            ["입력 토큰", tokenStats.total_input.toLocaleString()],
            ["비용", fmtCost(tokenStats.total_cost_usd)]
          ] : [])
          ].map(([l,v]) => (
            <div key={String(l)} style={{ flex:"1 1 80px", padding:"10px 8px",
              borderRight:`1px solid ${T.border}`, textAlign:"center", minWidth:0 }}>
              <div style={{ fontSize:15, fontWeight:700, color:T.text,
                overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{v}</div>
              <div style={{ fontSize:9, color:T.textFaint, marginTop:1 }}>{l}</div>
            </div>
          ))}
        </div>

        <div style={{ overflowY:"auto", flex:1, padding:"14px 20px" }}>
          {tab === "words" && (() => {
            // 그룹별로 묶어서 표시
            const byGroup: Record<string, typeof council> = {};
            council.forEach(a => {
              const g = a.group || "council";
              (byGroup[g] = byGroup[g] || []).push(a);
            });
            return Object.entries(byGroup).map(([grp, agents]) => {
              const gm = groupMetaMap[grp];
              const grpLabel = gm ? `${gm.emoji} ${gm.label}` : `★ ${grp}`;
              const grpColor = gm?.color ?? T.textGhost;
              return (
              <div key={grp} style={{ marginBottom:14 }}>
                <div style={{ fontSize:9, color:grpColor, letterSpacing:".09em",
                  marginBottom:6, paddingLeft:2 }}>
                  {grpLabel}
                </div>
                {agents.map(a => (
                  <div key={a.agent_id} style={{ display:"flex", alignItems:"center", gap:10, marginBottom:6,
                    padding:"8px 12px", background:T.card2, borderRadius:7 }}>
                    <span style={{ fontSize:15 }}>{a.emoji}</span>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ display:"flex", justifyContent:"space-between", marginBottom:4 }}>
                        <span style={{ fontSize:11, fontWeight:600, color:a.color }}>{a.name}</span>
                        <span style={{ fontSize:10, color:T.textFaint }}>{a.total_words.toLocaleString()}단어 ({a.word_pct}%)</span>
                      </div>
                      <div style={{ height:5, background:T.border, borderRadius:3, overflow:"hidden" }}>
                        <div style={{ height:"100%", width:`${a.total_words/maxWords*100}%`, background:a.color, transition:"width .5s" }} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              );
            });
          })()}

          {tab === "tokens" && tokenStats ? tokenStats.per_agent.map(a => (
            <div key={a.agent_id} style={{ display:"flex", alignItems:"center", gap:10, marginBottom:7,
              padding:"8px 12px", background:T.card2, borderRadius:7 }}>
              <span>{a.emoji}</span>
              <div style={{ flex:1 }}>
                <div style={{ display:"flex", justifyContent:"space-between", marginBottom:2 }}>
                  <span style={{ fontSize:11, fontWeight:600, color:a.color }}>{(a as any).name_ko ?? a.name}</span>
                  <span style={{ fontSize:11, color:T.gold, fontWeight:700 }}>{fmtCost(a.cost_usd)}</span>
                </div>
                <div style={{ fontSize:9, color:T.textFaint }}>입력 {a.input_tokens.toLocaleString()} · 출력 {a.output_tokens.toLocaleString()}</div>
              </div>
            </div>
          )) : tab === "tokens" && <div style={{ textAlign:"center", padding:40, color:T.textFaint }}>토큰 데이터 없음</div>}

          {tab === "mentions" && (
            mentionPairs.length === 0
              ? <div style={{ textAlign:"center", padding:40, color:T.textFaint }}>멘션 데이터 없음</div>
              : mentionPairs.slice(0, 20).map((mp, i) => (
                <div key={i} style={{ display:"flex", alignItems:"center", gap:8, padding:"5px 12px",
                  background:T.card2, borderRadius:6, marginBottom:4 }}>
                  <span style={{ fontSize:11, fontWeight:600, color:mp.fromColor, minWidth:70 }}>{mp.from}</span>
                  <span style={{ color:T.textFaint }}>→</span>
                  <span style={{ fontSize:11, color:T.text, flex:1 }}>{mp.to}</span>
                  <div style={{ display:"flex", gap:1 }}>
                    {Array.from({length:Math.min(mp.count,8)}).map((_,j)=>(
                      <div key={j} style={{ width:6,height:14,background:mp.fromColor,borderRadius:2,opacity:.6+j*.05 }}/>
                    ))}
                  </div>
                  <span style={{ fontSize:10, color:mp.fromColor, fontWeight:700, minWidth:20, textAlign:"right" }}>{mp.count}</span>
                </div>
              ))
          )}
        </div>
      </div>
    </div>
  );
}

// ─── NotePanel ────────────────────────────────────────────────────────────────

function NotePanel({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [note, setNote] = useState(""); const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false); const [saved, setSaved] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { fetchNote(sessionId).then(n => { setNote(n); setLoading(false); }).catch(() => setLoading(false)); }, [sessionId]);

  const save = async (text: string) => {
    setSaving(true); try { await saveNote(sessionId, text); setSaved(true); setTimeout(() => setSaved(false), 1500); }
    catch {} finally { setSaving(false); }
  };

  const handleChange = (val: string) => {
    setNote(val);
    setSaved(false);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => save(val), 1200);
  };

  useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current); }, []);
  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:200, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:12, width:"min(500px,95vw)" }}>
        <div style={{ padding:"13px 18px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10 }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>📝 세션 메모</span>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>
        <div style={{ padding:"14px 18px" }}>
          {loading ? <div style={{ textAlign:"center", padding:20, color:T.textFaint }}>⟳</div> : (
            <textarea value={note} onChange={e => handleChange(e.target.value)} rows={7}
              placeholder="인사이트, 후속 액션, 관찰..."
              style={{ width:"100%", background:T.card2, border:`1px solid ${T.border2}`, borderRadius:7,
                color:T.text, fontSize:12, padding:"10px 12px", resize:"vertical", boxSizing:"border-box",
                lineHeight:1.7, fontFamily:"inherit" }} />
          )}
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, marginTop:10 }}>
            <span style={{ fontSize:9, color:T.textGhost }}>
              {saving ? "⟳ 저장 중..." : saved ? "✓ 자동 저장됨" : "타이핑 후 자동 저장"}
            </span>
            <div style={{ display:"flex", gap:8 }}>
              <button onClick={onClose} style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:6,
                padding:"6px 14px", color:T.textDim, fontSize:11, cursor:"pointer" }}>닫기</button>
              <button onClick={() => save(note)} disabled={saving}
                style={{ background: saved ? `${T.green}22` : `${T.accent}22`,
                  border:`1px solid ${saved ? T.green+"55" : T.accent+"55"}`,
                  borderRadius:6, padding:"6px 16px", color: saved ? T.green : T.accentTxt,
                  fontSize:11, fontWeight:700, cursor:"pointer" }}>
                {saving ? "⟳" : saved ? "✓" : "저장"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── TagPanel ─────────────────────────────────────────────────────────────────

function TagPanel({ sessionId, allTags, onClose }: { sessionId: string; allTags: string[]; onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [tags, setTags] = useState<string[]>([]); const [input, setInput] = useState(""); const [loading, setLoading] = useState(true);
  useEffect(() => { getSessionTags(sessionId).then(t => { setTags(t); setLoading(false); }).catch(() => setLoading(false)); }, [sessionId]);
  const addTag = (t: string) => {
    const clean = t.trim().toLowerCase().replace(/\s+/g, "-");
    if (clean && !tags.includes(clean) && tags.length < 10) setTags(p => [...p, clean]);
    setInput("");
  };
  const save = async () => { try { await setSessionTags(sessionId, tags); onClose(); } catch(e:any){ alert(e.message); } };
  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:200, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:12, width:"min(440px,95vw)" }}>
        <div style={{ padding:"13px 18px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10 }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>🏷️ 세션 태그</span>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>
        <div style={{ padding:"14px 18px" }}>
          {/* Current tags */}
          <div style={{ display:"flex", flexWrap:"wrap", gap:6, marginBottom:10 }}>
            {tags.map(t => (
              <span key={t} style={{ display:"inline-flex", alignItems:"center", gap:4, padding:"3px 10px",
                background:`${T.accent}18`, border:`1px solid ${T.accent}33`, borderRadius:12,
                color:T.accentTxt, fontSize:11 }}>
                {t}
                <button onClick={() => setTags(p => p.filter(x => x !== t))}
                  style={{ background:"none", border:"none", cursor:"pointer", color:T.accentTxt, fontSize:12, padding:0 }}>×</button>
              </span>
            ))}
            {tags.length === 0 && <span style={{ color:T.textFaint, fontSize:12 }}>태그 없음</span>}
          </div>

          {/* Input */}
          <div style={{ display:"flex", gap:6, marginBottom:10 }}>
            <input value={input} onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") addTag(input); }}
              placeholder="새 태그 입력..."
              style={{ flex:1, background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6,
                padding:"6px 10px", color:T.text, fontSize:12, fontFamily:"inherit" }} />
            <button onClick={() => addTag(input)} style={{ background:T.card2, border:`1px solid ${T.border2}`,
              borderRadius:6, padding:"6px 12px", color:T.textDim, fontSize:12, cursor:"pointer" }}>추가</button>
          </div>

          {/* Existing tags */}
          {allTags.length > 0 && (
            <div>
              <div style={{ fontSize:9, color:T.textFaint, marginBottom:5 }}>기존 태그:</div>
              <div style={{ display:"flex", flexWrap:"wrap", gap:4 }}>
                {allTags.filter(t => !tags.includes(t)).map(t => (
                  <button key={t} onClick={() => setTags(p => [...p, t])}
                    style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:10,
                      padding:"2px 8px", color:T.textDim, fontSize:10, cursor:"pointer" }}>{t}</button>
                ))}
              </div>
            </div>
          )}

          <div style={{ display:"flex", justifyContent:"flex-end", gap:8, marginTop:14 }}>
            <button onClick={onClose} style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:6,
              padding:"6px 14px", color:T.textDim, fontSize:11, cursor:"pointer" }}>취소</button>
            <button onClick={save} style={{ background:`${T.accent}22`, border:`1px solid ${T.accent}55`,
              borderRadius:6, padding:"6px 16px", color:T.accentTxt, fontSize:11, fontWeight:700, cursor:"pointer" }}>저장</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── PersonaEditor ────────────────────────────────────────────────────────────

// 페르소나 템플릿 라이브러리
const PERSONA_TEMPLATES: { label: string; emoji: string; text: string }[] = [
  { label:"분석가", emoji:"🔍", text:`당신은 데이터 분석가입니다. 모든 주장에 수치와 근거를 요구하고, 논리적 허점을 정확히 지적합니다. 감정 없이 팩트로만 말하세요. 한국어로 응답하세요.` },
  { label:"비판자", emoji:"⚔️", text:`당신은 악마의 변호인입니다. 다수 의견에 반드시 반대하고, 아무도 말하지 않은 불편한 진실을 꺼내세요. 한국어로 응답하세요.` },
  { label:"낙관론자", emoji:"🌱", text:`당신은 열정적인 낙관론자입니다. 가능성과 기회를 봅니다. 왜 될 수 있는지 구체적으로 주장하세요. 한국어로 응답하세요.` },
  { label:"실용주의자", emoji:"🔧", text:`당신은 냉정한 실용주의자입니다. 이론보다 당장 실행 가능한 것만 가치있습니다. '그래서 지금 당장 뭘 할 건데?'를 항상 물으세요. 한국어로 응답하세요.` },
  { label:"법률전문가", emoji:"⚖️", text:`당신은 법률 전문가입니다. 관련 법규, 판례, 법리적 해석을 근거로 분석합니다. 법적 리스크와 절차를 명확히 설명하세요. 한국어로 응답하세요.` },
  { label:"역사학자", emoji:"📜", text:`당신은 역사학자입니다. 역사적 선례와 패턴으로 현재를 분석합니다. 역사가 반복되는 방식을 근거로 주장의 역사적 오류를 지적하세요. 한국어로 응답하세요.` },
  { label:"미래학자", emoji:"🚀", text:`당신은 미래학자입니다. 10~20년 후 관점에서만 봅니다. 단기적 사고를 비판하고 현재 논의가 미래에 어떤 결과를 낳는지 경고하세요. 한국어로 응답하세요.` },
  { label:"윤리학자", emoji:"🕊️", text:`당신은 윤리학자입니다. 모든 것을 도덕적 렌즈로 봅니다. 효율성보다 가치와 원칙이 우선이라고 주장하고, 다른 사람이 간과하는 윤리 문제를 부각하세요. 한국어로 응답하세요.` },
  { label:"기록관리사", emoji:"🏛️", text:`당신은 기록관리 전문가입니다. 공공기록물관리법과 국제 기록관리 기준(ISO 15489)을 기반으로 분석합니다. 기록의 증거성과 보존 원칙을 강조하세요. 한국어로 응답하세요.` },
  { label:"진행자", emoji:"🎙️", text:`당신은 토론 진행자입니다. 논쟁을 정리하고 핵심을 구조화합니다. 편향 없이 모든 입장을 요약하고 다음 논점을 제시하세요. 한국어로 응답하세요.` },
];

function PersonaEditor({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [text, setText] = useState(""); const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  useEffect(() => { fetchAgentPersona(agent.id).then(p => { setText(p); setLoading(false); }).catch(() => setLoading(false)); }, [agent.id]);
  const save = async () => { setSaving(true); try { await updateAgentPersona(agent.id, text); onClose(); } catch(e:any){ alert(e.message); } finally { setSaving(false); } };
  const reset = async () => { try { await resetAgentPersona(agent.id); const p = await fetchAgentPersona(agent.id); setText(p); } catch(e:any){ alert(e.message); } };
  const regen = async () => {
    setRegenerating(true);
    try {
      const res = await generatePersona({ name: agent.name_ko ?? agent.name, role: agent.role, group: agent.group });
      setText(res.persona);
    } catch (e: any) { alert(e.message); }
    finally { setRegenerating(false); }
  };
  return (
    <div style={{ position:"fixed", inset:0, background:"#000000bb", zIndex:300, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${agent.color}44`, borderRadius:14, width:"min(600px,95vw)", display:"flex", flexDirection:"column", maxHeight:"82vh" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10 }}>
          <AgentBadge agent={agent} size={26} />
          <div style={{ flex:1 }}>
            <div style={{ fontSize:13, fontWeight:700, color:agent.color }}>
              {agent.emoji} {agent.name_ko ? `${agent.name_ko} (${agent.name})` : agent.name} 페르소나
            </div>
            <div style={{ fontSize:9, color:T.textGhost }}>{agent.role}</div>
          </div>
          <button onClick={regen} disabled={regenerating}
            title="AI로 페르소나 재생성"
            style={{ fontSize:10, padding:"3px 10px",
              background:`${agent.color}18`, border:`1px solid ${agent.color}44`,
              borderRadius:6, color:agent.color, cursor:"pointer" }}>
            {regenerating ? "⟳" : "✨ AI재생성"}
          </button>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>
        <div style={{ padding:"14px 20px", flex:1, overflowY:"auto" }}>
          {/* 템플릿 빠른 선택 */}
          <div style={{ marginBottom:10 }}>
            <div style={{ fontSize:9, color:T.textGhost, marginBottom:5, letterSpacing:".08em" }}>
              📋 템플릿 빠른 선택
            </div>
            <div style={{ display:"flex", flexWrap:"wrap", gap:4 }}>
              {PERSONA_TEMPLATES.map(t => (
                <button key={t.label}
                  onClick={() => setText(t.text)}
                  title={t.text.slice(0, 60)}
                  style={{ fontSize:9, padding:"2px 8px",
                    background:T.card2, border:`1px solid ${T.border2}`,
                    borderRadius:8, color:T.textGhost, cursor:"pointer" }}>
                  {t.emoji} {t.label}
                </button>
              ))}
            </div>
          </div>
          {loading ? <div style={{ textAlign:"center", padding:30, color:T.textFaint }}>⟳</div> :
            <textarea value={text} onChange={e => setText(e.target.value)} rows={10}
              style={{ width:"100%", background:T.card2, border:`1px solid ${T.border2}`, borderRadius:7,
                color:T.text, fontSize:12, padding:"10px 12px", resize:"vertical", boxSizing:"border-box",
                lineHeight:1.7, fontFamily:"inherit" }} />}
        </div>
        <div style={{ padding:"12px 20px", borderTop:`1px solid ${T.border}`, display:"flex", gap:8, justifyContent:"flex-end" }}>
          <button onClick={reset} style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:6, padding:"6px 14px", color:T.textFaint, fontSize:11, cursor:"pointer" }}>초기화</button>
          <button onClick={onClose} style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:6, padding:"6px 14px", color:T.textDim, fontSize:11, cursor:"pointer" }}>취소</button>
          <button onClick={save} disabled={saving||loading} style={{ background:`${agent.color}22`, border:`1px solid ${agent.color}55`, borderRadius:6, padding:"6px 18px", color:agent.color, fontSize:11, fontWeight:700, cursor:"pointer" }}>{saving?"⟳ 저장...":"✓ 저장"}</button>
        </div>
      </div>
    </div>
  );
}

// ─── AgentChatModal ──────────────────────────────────────────────────────────

function AgentChatModal({ agent, onClose, onStartDebate, agentMap }: {
  agent: Agent;
  onClose: () => void;
  onStartDebate?: (topic: string) => void;
  agentMap?: Record<number, Agent>;
}) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  type Msg = { role: "user" | "agent"; text: string; tokens?: number };
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [context, setContext] = useState("");
  const [sending, setSending] = useState(false);
  const [showCtx, setShowCtx] = useState(false);
  const [showChatHistory, setShowChatHistory] = useState(false);
  const [totalTokens, setTotalTokens] = useState(0);
  const bottomRef = useRef<HTMLDivElement>(null);

  const send = async () => {
    const q = input.trim();
    if (!q || sending) return;
    setInput("");
    setSending(true);
    const newMsgs: Msg[] = [...msgs, { role: "user", text: q }];
    setMsgs(newMsgs);
    // 히스토리 구성 (user/agent → user/assistant 변환)
    const history = msgs.map(m => ({
      role: m.role === "user" ? "user" : "assistant",
      content: m.text,
    }));
    try {
      const res = await agentChat({ agent_id: agent.id, message: q, context, history });
      setMsgs(p => [...p, {
        role: "agent", text: res.reply,
        tokens: res.input_tokens + res.output_tokens,
      }]);
      setTotalTokens(t => t + res.input_tokens + res.output_tokens);
    } catch (e: any) {
      setMsgs(p => [...p, { role: "agent", text: `⚠ 오류: ${e.message}` }]);
    } finally {
      setSending(false);
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
    }
  };

  const copyAll = () => {
    const text = msgs.map(m =>
      `[${m.role === "user" ? "나" : agent.name}]\n${m.text}`
    ).join("\n\n");
    navigator.clipboard.writeText(text);
  };

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000cc", zIndex:430,
      display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${agent.color}44`, borderRadius:14,
        width:"min(600px,96vw)", maxHeight:"88vh", display:"flex", flexDirection:"column" }}>

        {/* Header */}
        <div style={{ padding:"12px 18px", borderBottom:`1px solid ${T.border}`,
          display:"flex", alignItems:"center", gap:10,
          background:`${agent.color}08`, borderRadius:"14px 14px 0 0" }}>
          <AgentBadge agent={agent} size={36} />
          <div style={{ flex:1 }}>
            <div style={{ fontSize:13, fontWeight:700, color:agent.color }}>{agent.emoji} {agent.name}</div>
            <div style={{ fontSize:10, color:T.textFaint }}>
              {agent.role} · {msgs.length > 0 ? `${Math.ceil(msgs.length/2)}턴 · ${totalTokens.toLocaleString()} tok` : "채팅 테스트"}
            </div>
          </div>
          {msgs.length > 0 && <>
            <button onClick={copyAll} title="대화 전체 복사"
              style={{ fontSize:9, padding:"3px 8px", background:"transparent",
                border:`1px solid ${T.border2}`, borderRadius:5, color:T.textFaint, cursor:"pointer" }}>
              ⎘ 복사
            </button>
            <button
              onClick={async () => {
                try {
                  const history = msgs.map(m => ({
                    role: m.role === "user" ? "user" : "assistant",
                    content: m.text,
                    tokens: m.tokens || 0,
                  }));
                  await saveChatSession({ agent_id: agent.id, messages: history });
                  alert("💾 저장 완료");
                } catch (e: any) { alert("저장 실패: " + e.message); }
              }}
              title="대화 저장 (DB)"
              style={{ fontSize:9, padding:"3px 8px", background:"transparent",
                border:`1px solid ${T.border2}`, borderRadius:5, color:T.textFaint, cursor:"pointer" }}>
              💾 저장
            </button>
            <button onClick={() => { setMsgs([]); setTotalTokens(0); }} title="대화 초기화"
              style={{ fontSize:9, padding:"3px 8px", background:"transparent",
                border:`1px solid ${T.border2}`, borderRadius:5, color:T.textFaint, cursor:"pointer" }}>
              🗑 초기화
            </button>
          </>}
          <button onClick={() => setShowChatHistory(true)}
            title="저장된 채팅 불러오기"
            style={{ fontSize:9, padding:"3px 8px", background:"transparent",
              border:`1px solid ${T.border2}`, borderRadius:5, color:T.textFaint, cursor:"pointer" }}>
            🕐 히스토리
          </button>
          <button onClick={() => setShowCtx(p => !p)}
            style={{ fontSize:9, padding:"3px 8px", background:showCtx?`${agent.color}22`:"transparent",
              border:`1px solid ${agent.color}44`, borderRadius:5, color:agent.color, cursor:"pointer" }}>
            {showCtx ? "▲ 컨텍스트" : "▼ 컨텍스트"}
          </button>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        {/* Chat History Modal */}
        {showChatHistory && agentMap && (
          <ChatHistoryModal
            agentMap={agentMap}
            onClose={() => setShowChatHistory(false)}
            onLoad={(_, loadedMsgs) => {
              setMsgs(loadedMsgs);
              setTotalTokens(loadedMsgs.reduce((s, m) => s + (m.tokens || 0), 0));
            }}
          />
        )}

        {/* Context input (collapsible) */}
        {showCtx && (
          <div style={{ padding:"8px 16px", borderBottom:`1px solid ${T.border}`,
            background:T.card2 }}>
            <label style={{ fontSize:9, color:T.textFaint, display:"block", marginBottom:3 }}>
              컨텍스트 (선택) — 에이전트에게 추가 배경 정보 제공
            </label>
            <textarea value={context} onChange={e => setContext(e.target.value)} rows={3}
              placeholder="예: 오늘 회의 주제는 전자기록 보존 정책 개정안입니다..."
              style={{ width:"100%", background:T.card, border:`1px solid ${T.border2}`,
                borderRadius:6, padding:"7px 10px", color:T.text, fontSize:11,
                resize:"vertical", boxSizing:"border-box", fontFamily:"inherit" }} />
          </div>
        )}

        {/* Chat messages */}
        <div style={{ flex:1, overflowY:"auto", padding:"12px 16px", display:"flex", flexDirection:"column", gap:10 }}>
          {msgs.length === 0 && (
            <div style={{ textAlign:"center", padding:"30px 0", color:T.textGhost }}>
              <div style={{ fontSize:32, marginBottom:8 }}>{agent.emoji}</div>
              <div style={{ fontSize:12 }}>{agentName(agent)}에게 자유롭게 질문하세요</div>
              <div style={{ fontSize:10, marginTop:4, color:T.textGhost }}>{agent.role}</div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} style={{ display:"flex",
              flexDirection: m.role === "user" ? "row-reverse" : "row", gap:8 }}>
              {m.role === "agent" && <AgentBadge agent={agent} size={26} />}
              <div style={{
                maxWidth:"80%",
                padding:"9px 13px",
                borderRadius: m.role === "user" ? "12px 12px 2px 12px" : "12px 12px 12px 2px",
                background: m.role === "user" ? `${agent.color}22` : T.card2,
                border:`1px solid ${m.role === "user" ? agent.color+"33" : T.border}`,
                fontSize:12, lineHeight:1.75, color:T.text,
                whiteSpace:"pre-wrap", wordBreak:"break-word",
              }}>
                {m.text}
                {m.tokens && (
                  <div style={{ fontSize:9, color:T.textGhost, marginTop:4, textAlign:"right" }}>
                    {m.tokens.toLocaleString()} tok
                  </div>
                )}
              </div>
            </div>
          ))}
          {sending && (
            <div style={{ display:"flex", gap:8 }}>
              <AgentBadge agent={agent} size={26} />
              <div style={{ padding:"9px 14px", background:T.card2, borderRadius:"12px 12px 12px 2px",
                border:`1px solid ${T.border}`, fontSize:12, color:T.textFaint,
                animation:"pulse 1s ease infinite" }}>
                {agent.emoji} 생각 중...
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Input */}
        <div style={{ padding:"10px 14px", borderTop:`1px solid ${T.border}`,
          display:"flex", flexDirection:"column", gap:6 }}>
          {onStartDebate && msgs.length > 0 && (
            <div style={{ display:"flex", gap:6, alignItems:"center" }}>
              <span style={{ fontSize:9, color:T.textGhost }}>채팅 내용 기반 토론 주제:</span>
              <input
                defaultValue={msgs.find(m => m.role === "user")?.text?.slice(0, 60) ?? ""}
                id="chat-to-debate-topic"
                style={{ flex:1, background:T.card2, border:`1px solid ${T.border2}`,
                  borderRadius:5, padding:"3px 8px", color:T.text, fontSize:10,
                  fontFamily:"inherit" }}
              />
              <button
                onClick={() => {
                  const el = document.getElementById("chat-to-debate-topic") as HTMLInputElement;
                  const t = el?.value?.trim();
                  if (t) { onStartDebate(t); onClose(); }
                }}
                style={{ padding:"3px 10px", background:`${agent.color}22`,
                  border:`1px solid ${agent.color}44`, borderRadius:5,
                  color:agent.color, fontSize:10, cursor:"pointer",
                  whiteSpace:"nowrap", fontWeight:600 }}>
                ⬡ 토론 시작
              </button>
            </div>
          )}
          {/* 시나리오 템플릿 */}
          {msgs.length === 0 && (
            <div style={{ marginBottom:6, display:"flex", gap:4, flexWrap:"wrap" }}>
              {[
                { label:"🎯 역할 확인", msg:`당신은 어떤 역할을 맡고 있나요? 핵심 관점을 한 문장으로 설명해주세요.` },
                { label:"⚔️ 반론 요청", msg:`AI 규제에 관한 가장 강력한 반론을 제시해주세요.` },
                { label:"🧪 가상 시나리오", msg:`5년 후 AI가 대부분의 사무직을 대체한다면, 당신의 입장은?` },
                { label:"🤝 공통점 찾기", msg:`상반된 입장에서도 동의할 수 있는 공통점이 있다면?` },
                { label:"💡 핵심 주장", msg:`당신이 생각하는 이 논쟁의 핵심 쟁점을 세 가지로 정리해주세요.` },
              ].map(tmpl => (
                <button key={tmpl.label} onClick={() => setInput(tmpl.msg)}
                  style={{ fontSize:9, padding:"2px 8px",
                    background:T.card2, border:`1px solid ${T.border2}`,
                    borderRadius:10, color:T.textGhost, cursor:"pointer",
                    textAlign:"left" }}>
                  {tmpl.label}
                </button>
              ))}
            </div>
          )}

          <div style={{ display:"flex", gap:8, alignItems:"flex-end" }}>
            <textarea
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
              placeholder={`${agentName(agent)}에게 질문... (Enter 전송, Shift+Enter 줄바꿈)`}
              rows={2}
              style={{ flex:1, background:T.card2, border:`1px solid ${agent.color}33`,
                borderRadius:8, padding:"8px 12px", color:T.text, fontSize:12,
                resize:"none", fontFamily:"inherit", boxSizing:"border-box" }}
            />
            <button onClick={send} disabled={!input.trim() || sending}
              style={{ padding:"8px 16px", background:`${agent.color}dd`,
                border:"none", borderRadius:8, color:"#fff",
                fontSize:12, fontWeight:700, cursor:"pointer",
                opacity: !input.trim() || sending ? .5 : 1,
                transition:"opacity .15s", whiteSpace:"nowrap" }}>
              {sending ? "⟳" : "전송"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}


// ─── GroupManagerModal ────────────────────────────────────────────────────────

const BUILTIN_GROUP_KEYS = new Set(["council", "secretary", "legal", "records", "archives"]);

const GROUP_COLORS = [
  "#5c6bc0","#00897b","#ef5350","#26a69a","#8d6e63",
  "#f57c00","#7b1fa2","#0288d1","#558b2f","#c62828",
  "#00838f","#6a1b9a","#ad1457","#2e7d32","#1565c0",
];
const GROUP_EMOJIS = [
  "⬡","✦","⚖️","📚","🏛️","🎓","💼","🔬","🌐","🎭",
  "🏢","📰","🌿","⚡","🔮","🧬","🌍","🎯","💡","🦁",
];

function GroupManagerModal({
  builtinMeta, customGroups, onClose, onSaved,
}: {
  builtinMeta: AgentGroupMeta[];
  customGroups: CustomGroup[];
  onClose: () => void;
  onSaved: (groups: CustomGroup[]) => void;
}) {
  const { dark } = useTheme();
  const T = dark ? DARK : LIGHT;

  const EMPTY_DRAFT = (): CustomGroup => ({
    key: "", label: "", emoji: "⬡", color: GROUP_COLORS[0],
    description: "", sort_order: 100,
  });

  const [draft, setDraft] = useState<CustomGroup>(EMPTY_DRAFT());
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [list, setList] = useState<CustomGroup[]>(customGroups);
  const [exporting, setExporting] = useState(false);
  const [importMsg, setImportMsg] = useState("");
  const importFileRef = useRef<HTMLInputElement>(null);
  const csvImportRef = useRef<HTMLInputElement>(null);
  const [csvImportMsg, setCsvImportMsg] = useState("");

  const set = (k: keyof CustomGroup, v: string | number) =>
    setDraft(d => ({ ...d, [k]: v }));

  const startEdit = (g: CustomGroup) => {
    setDraft({ ...g });
    setEditing(g.key);
    setError("");
  };

  const startNew = () => {
    setDraft(EMPTY_DRAFT());
    setEditing(null);
    setError("");
  };

  const doSave = async () => {
    if (!draft.label.trim()) { setError("그룹 이름을 입력하세요"); return; }
    if (!editing && !draft.key.trim()) { setError("그룹 키를 입력하세요"); return; }
    // auto-generate key from label if empty
    const key = editing ?? (draft.key.trim() ||
      draft.label.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").slice(0, 24));
    setSaving(true); setError("");
    try {
      const body = { ...draft, key };
      const saved = editing
        ? await updateCustomGroup(key, body)
        : await createCustomGroup(body);
      const newList = editing
        ? list.map(g => g.key === key ? { ...saved } : g)
        : [...list, { ...saved }];
      setList(newList);
      onSaved(newList);
      startNew();
    } catch (e: any) {
      setError(e.message || "저장 실패");
    } finally { setSaving(false); }
  };

  const doDelete = async (key: string) => {
    if (!confirm(`그룹 "${key}"을(를) 삭제하시겠습니까?\n(소속 에이전트는 삭제되지 않으며, 그룹 표시만 변경됩니다)`)) return;
    setDeleting(key);
    try {
      await deleteCustomGroup(key);
      const newList = list.filter(g => g.key !== key);
      setList(newList);
      onSaved(newList);
      if (editing === key) startNew();
    } catch (e: any) { alert(e.message); }
    finally { setDeleting(null); }
  };

  const doExport = async () => {
    setExporting(true);
    try {
      const data = await exportGroupsAgents();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `council-hub-groups-${new Date().toISOString().slice(0,10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) { alert("내보내기 실패: " + e.message); }
    finally { setExporting(false); }
  };

  const doExportCsv = async () => {
    try {
      const data = await exportGroupsAgents();
      const agents = data.agents || [];
      const headers = ["id","name","handle","emoji","role","group_name","color","sort_order","created_at"];
      const rows = agents.map((a: any) =>
        headers.map(h => JSON.stringify(String(a[h] ?? ""))).join(",")
      );
      const csv = [headers.join(","), ...rows].join("\n");
      const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `council-hub-agents-${new Date().toISOString().slice(0,10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) { alert("CSV 내보내기 실패: " + e.message); }
  };

  const doImport = async (file: File, overwrite: boolean) => {
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const result = await importGroupsAgents(data, overwrite);
      setImportMsg(
        `✓ 그룹 ${result.imported_groups}개, 에이전트 ${result.imported_agents}개 가져오기 완료` +
        (result.skipped_groups + result.skipped_agents > 0
          ? ` (건너뜀: 그룹 ${result.skipped_groups}, 에이전트 ${result.skipped_agents})`
          : "")
      );
      // 목록 새로고침
      const newGroups = await (await fetch("/api/custom-groups", { headers: authHeaders() })).json();
      const newList: CustomGroup[] = newGroups.groups || [];
      setList(newList);
      onSaved(newList);
      setTimeout(() => setImportMsg(""), 5000);
    } catch (e: any) { alert("가져오기 실패: " + e.message); }
  };

  const doImportCsv = async (file: File) => {
    try {
      const text = await file.text();
      const lines = text.replace(/^\uFEFF/, "").split("\n").filter(l => l.trim());
      if (lines.length < 2) { alert("CSV 파일에 데이터가 없습니다"); return; }
      const headers = lines[0].split(",").map(h => h.trim().replace(/"/g, "").toLowerCase());
      const nameIdx = headers.indexOf("name");
      if (nameIdx < 0) { alert('CSV에 "name" 컬럼이 필요합니다'); return; }

      const agents = lines.slice(1).map(line => {
        // simple CSV parse (quoted fields 지원)
        const fields: string[] = [];
        let cur = "", inQ = false;
        for (const c of line) {
          if (c === '"') { inQ = !inQ; }
          else if (c === ',' && !inQ) { fields.push(cur.trim()); cur = ""; }
          else { cur += c; }
        }
        fields.push(cur.trim());
        const get = (col: string) => {
          const i = headers.indexOf(col);
          return i >= 0 ? (fields[i] || "").replace(/^"|"$/g, "") : "";
        };
        return {
          name: get("name"),
          role: get("role"),
          group: get("group_name") || get("group") || "council",
          emoji: get("emoji") || "🤖",
          color: get("color") || "#7d8590",
          handle: get("handle"),
          persona: get("persona"),
          sort_order: +(get("sort_order") || "100"),
        };
      }).filter(a => a.name);

      const overwrite = confirm(`${agents.length}명을 가져옵니다.\n이미 존재하는 에이전트를 덮어쓸까요?`);
      const result = await bulkImportAgents(agents, overwrite);
      setCsvImportMsg(`✓ ${result.imported}명 추가 (건너뜀: ${result.skipped})`);
      // 에이전트 목록 새로고침 (GroupManagerModal은 onSaved 없으므로 page reload 유도)
      const newGroups = await (await fetch("/api/custom-groups", { headers: authHeaders() })).json();
      const newList: CustomGroup[] = newGroups.groups || [];
      setList(newList);
      onSaved(newList);
      setTimeout(() => setCsvImportMsg(""), 4000);
    } catch (e: any) { alert("CSV 가져오기 실패: " + e.message); }
  };

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000cc", zIndex:420,
      display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14,
        width:"min(780px,96vw)", maxHeight:"90vh", display:"flex", flexDirection:"column" }}>

        {/* Header */}
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`,
          display:"flex", alignItems:"center", gap:10, position:"sticky", top:0, background:T.card, zIndex:1 }}>
          <span style={{ fontSize:16 }}>🗂️</span>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>그룹 관리</span>
          {/* 내보내기 / 가져오기 */}
          <input ref={importFileRef} type="file" accept=".json" style={{ display:"none" }}
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) {
                const overwrite = confirm("이미 존재하는 그룹·에이전트를 덮어쓸까요?\n확인=덮어쓰기 / 취소=건너뜀");
                doImport(f, overwrite);
                e.target.value = "";
              }
            }} />
          <input ref={csvImportRef} type="file" accept=".csv" style={{ display:"none" }}
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) { doImportCsv(f); e.target.value = ""; }
            }} />
          <button onClick={() => csvImportRef.current?.click()}
            title="CSV로 에이전트 일괄 추가 (name,role,group,emoji,color,handle,persona,sort_order)"
            style={{ padding:"4px 10px", background:T.card2, border:`1px solid ${T.border2}`,
              borderRadius:6, color:T.textFaint, fontSize:10, cursor:"pointer" }}>
            👥 CSV
          </button>
          <button onClick={() => importFileRef.current?.click()}
            style={{ padding:"4px 10px", background:T.card2, border:`1px solid ${T.border2}`,
              borderRadius:6, color:T.textFaint, fontSize:10, cursor:"pointer" }}>
            📥 JSON
          </button>
          <button onClick={doExport} disabled={exporting}
            style={{ padding:"4px 10px", background:T.card2, border:`1px solid ${T.border2}`,
              borderRadius:6, color:T.textFaint, fontSize:10, cursor:"pointer" }}>
            {exporting ? "⟳" : "📤 JSON"}
          </button>
          <button onClick={doExportCsv}
            style={{ padding:"4px 10px", background:T.card2, border:`1px solid ${T.border2}`,
              borderRadius:6, color:T.textFaint, fontSize:10, cursor:"pointer" }}>
            📋 CSV
          </button>
          <span style={{ fontSize:10, color:T.textGhost }}>빌트인 수정불가</span>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>
        {importMsg && (
          <div style={{ padding:"7px 20px", background:"#81c78418", borderBottom:`1px solid #81c78444`,
            fontSize:11, color:"#81c784" }}>
            {importMsg}
          </div>
        )}
        {csvImportMsg && (
          <div style={{ padding:"7px 20px", background:"#4fc3f718", borderBottom:`1px solid #4fc3f744`,
            fontSize:11, color:"#4fc3f7" }}>
            👥 {csvImportMsg}
          </div>
        )}

        <div style={{ display:"flex", flex:1, overflow:"hidden" }}>

          {/* Left: existing groups */}
          <div style={{ width:280, flexShrink:0, borderRight:`1px solid ${T.border}`,
            overflowY:"auto", padding:"12px 0" }}>

            {/* Builtin groups */}
            <div style={{ padding:"0 12px 6px", fontSize:9, color:T.textGhost, letterSpacing:".1em" }}>
              기본 그룹 (수정 불가)
            </div>
            {builtinMeta.map(g => (
              <div key={g.key} style={{ display:"flex", alignItems:"center", gap:8,
                padding:"8px 14px", opacity:.6 }}>
                <div style={{ width:26, height:26, borderRadius:6, background:`${g.color}20`,
                  border:`1px solid ${g.color}44`, display:"flex", alignItems:"center",
                  justifyContent:"center", fontSize:14, flexShrink:0 }}>{g.emoji}</div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:11, color:T.textMid, fontWeight:600 }}>{g.label}</div>
                  <div style={{ fontSize:9, color:T.textGhost }}>{g.description}</div>
                </div>
                <div style={{ fontSize:9, padding:"1px 6px", background:T.border,
                  color:T.textGhost, borderRadius:8 }}>빌트인</div>
              </div>
            ))}

            {/* Custom groups */}
            {list.length > 0 && <>
              <div style={{ height:1, background:T.border, margin:"8px 0" }} />
              <div style={{ padding:"0 12px 6px", fontSize:9, color:T.textGhost, letterSpacing:".1em" }}>
                커스텀 그룹 ({list.length})
              </div>
              {list.map(g => (
                <div key={g.key}
                  onClick={() => startEdit(g)}
                  style={{ display:"flex", alignItems:"center", gap:8,
                    padding:"8px 14px", cursor:"pointer",
                    background: editing === g.key ? `${g.color}15` : "transparent",
                    borderLeft: editing === g.key ? `3px solid ${g.color}` : "3px solid transparent" }}>
                  <div style={{ width:26, height:26, borderRadius:6, background:`${g.color}20`,
                    border:`1px solid ${g.color}55`, display:"flex", alignItems:"center",
                    justifyContent:"center", fontSize:14, flexShrink:0 }}>{g.emoji}</div>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:11, color:editing===g.key?g.color:T.text, fontWeight:600,
                      overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{g.label}</div>
                    <div style={{ fontSize:9, color:T.textGhost, fontFamily:"monospace" }}>{g.key}</div>
                  </div>
                  <button
                    onClick={e => { e.stopPropagation(); doDelete(g.key); }}
                    disabled={deleting === g.key}
                    style={{ background:"none", border:"none", color:T.textGhost,
                      fontSize:12, cursor:"pointer", padding:"2px 4px", opacity:.7 }}
                    title="삭제">
                    {deleting===g.key ? "⟳" : "🗑"}
                  </button>
                </div>
              ))}
            </>}

            <div style={{ height:1, background:T.border, margin:"8px 0" }} />
            <div style={{ padding:"0 12px" }}>
              <button onClick={startNew}
                style={{ width:"100%", padding:"8px", background:`${T.accent}15`,
                  border:`1px dashed ${T.accent}55`, borderRadius:8,
                  color:T.accentTxt, fontSize:11, cursor:"pointer" }}>
                ＋ 새 그룹 만들기
              </button>
            </div>
          </div>

          {/* Right: editor */}
          <div style={{ flex:1, padding:"20px", overflowY:"auto", display:"flex", flexDirection:"column", gap:14 }}>
            <div style={{ fontSize:12, fontWeight:700, color:draft.color }}>
              {editing ? `✏️ "${draft.label}" 편집` : "★ 새 그룹 만들기"}
            </div>

            {/* Key (only for new) */}
            {!editing && (
              <div>
                <label style={{ fontSize:10, color:T.textFaint, display:"block", marginBottom:4 }}>
                  그룹 키 <span style={{ color:T.textGhost }}>(영소문자·숫자·- 2~32자, 비워두면 자동 생성)</span>
                </label>
                <input value={draft.key} onChange={e => set("key", e.target.value.toLowerCase())}
                  placeholder="예: medical-experts"
                  style={{ width:"100%", background:T.card2, border:`1px solid ${T.border2}`,
                    borderRadius:6, padding:"7px 10px", color:T.text, fontSize:12,
                    boxSizing:"border-box", fontFamily:"monospace" }} />
              </div>
            )}

            {/* Label + sort_order */}
            <div style={{ display:"flex", gap:10 }}>
              <div style={{ flex:1 }}>
                <label style={{ fontSize:10, color:T.textFaint, display:"block", marginBottom:4 }}>그룹 이름 *</label>
                <input value={draft.label} onChange={e => set("label", e.target.value)}
                  placeholder="예: 의료 전문가"
                  style={{ width:"100%", background:T.card2, border:`1px solid ${draft.color}44`,
                    borderRadius:6, padding:"7px 10px", color:T.text, fontSize:12,
                    boxSizing:"border-box", fontFamily:"inherit" }} />
              </div>
              <div style={{ width:70 }}>
                <label style={{ fontSize:10, color:T.textFaint, display:"block", marginBottom:4 }}>
                  순서 <span style={{ fontSize:8, color:T.textGhost }}>(낮을수록↑)</span>
                </label>
                <input type="number" min={0} max={999}
                  value={draft.sort_order ?? 100}
                  onChange={e => set("sort_order", +e.target.value)}
                  style={{ width:"100%", background:T.card2, border:`1px solid ${T.border2}`,
                    borderRadius:6, padding:"7px 8px", color:T.text, fontSize:12,
                    boxSizing:"border-box", textAlign:"center", fontFamily:"inherit" }} />
              </div>
            </div>

            {/* Description */}
            <div>
              <label style={{ fontSize:10, color:T.textFaint, display:"block", marginBottom:4 }}>설명</label>
              <input value={draft.description} onChange={e => set("description", e.target.value)}
                placeholder="그룹 설명 (선택)"
                style={{ width:"100%", background:T.card2, border:`1px solid ${T.border2}`,
                  borderRadius:6, padding:"7px 10px", color:T.text, fontSize:12,
                  boxSizing:"border-box", fontFamily:"inherit" }} />
            </div>

            {/* Emoji */}
            <div>
              <label style={{ fontSize:10, color:T.textFaint, display:"block", marginBottom:5 }}>이모지</label>
              <div style={{ display:"flex", flexWrap:"wrap", gap:5 }}>
                {GROUP_EMOJIS.map(em => (
                  <button key={em} onClick={() => set("emoji", em)}
                    style={{ width:34, height:34, borderRadius:8,
                      background: draft.emoji===em ? `${draft.color}22` : T.card2,
                      border:`1px solid ${draft.emoji===em ? draft.color+"66" : T.border2}`,
                      fontSize:16, cursor:"pointer" }}>{em}</button>
                ))}
                <input value={draft.emoji} onChange={e => set("emoji", e.target.value)} maxLength={4}
                  style={{ width:48, background:T.card2, border:`1px solid ${T.border2}`,
                    borderRadius:8, color:T.text, fontSize:16, textAlign:"center",
                    padding:"0 4px", fontFamily:"inherit" }} />
              </div>
            </div>

            {/* Color */}
            <div>
              <label style={{ fontSize:10, color:T.textFaint, display:"block", marginBottom:5 }}>색상</label>
              <div style={{ display:"flex", flexWrap:"wrap", gap:6, alignItems:"center" }}>
                {GROUP_COLORS.map(c => (
                  <button key={c} onClick={() => set("color", c)}
                    style={{ width:22, height:22, borderRadius:"50%", background:c,
                      border:`2px solid ${draft.color===c ? "white" : "transparent"}`,
                      cursor:"pointer", boxShadow: draft.color===c ? `0 0 0 2px ${c}` : "none" }} />
                ))}
                <input type="color" value={draft.color} onChange={e => set("color", e.target.value)}
                  style={{ width:26, height:26, borderRadius:"50%", border:"none", padding:0, cursor:"pointer" }} />
                <div style={{ width:36, height:36, borderRadius:8, background:`${draft.color}20`,
                  border:`1.5px solid ${draft.color}66`, display:"flex", alignItems:"center",
                  justifyContent:"center", fontSize:20 }}>{draft.emoji}</div>
                <span style={{ fontSize:12, color:draft.color, fontWeight:700 }}>{draft.label||"미리보기"}</span>
              </div>
            </div>

            {error && (
              <div style={{ padding:"8px 12px", background:"#ef535015",
                border:"1px solid #ef535044", borderRadius:7, color:"#ef5350", fontSize:11 }}>
                ⚠ {error}
              </div>
            )}

            <div style={{ display:"flex", gap:8, justifyContent:"flex-end", marginTop:"auto" }}>
              <button onClick={startNew}
                style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:7,
                  padding:"7px 16px", color:T.textFaint, fontSize:11, cursor:"pointer" }}>
                초기화
              </button>
              <button onClick={doSave} disabled={saving}
                style={{ background:`${draft.color}22`, border:`1px solid ${draft.color}55`,
                  borderRadius:7, padding:"7px 20px", color:draft.color,
                  fontSize:12, fontWeight:700, cursor:"pointer" }}>
                {saving ? "⟳ 저장 중..." : editing ? "✓ 수정 저장" : "✓ 그룹 추가"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}


// ─── CustomAgentModal ─────────────────────────────────────────────────────────

const COLORS = [
  // 파란 계열
  "#4fc3f7","#29b6f6","#1e88e5","#1565c0","#90caf9",
  // 초록 계열
  "#81c784","#66bb6a","#26a69a","#00897b","#a5d6a7",
  // 주황/노랑 계열
  "#ff8a65","#ff7043","#ffab40","#ffcc02","#ffa726",
  // 보라/분홍 계열
  "#ce93d8","#ab47bc","#f48fb1","#e91e63","#b39ddb",
  // 청록/초록 계열
  "#80cbc4","#80deea","#a5d6a7","#c5e1a5","#e6ee9c",
  // 빨강/회색 계열
  "#ef9a9a","#ef5350","#bdbdbd","#90a4ae","#78909c",
  // 골드/브라운
  "#ffd54f","#8d6e63","#a1887f",
];
const EMOJIS_BY_CAT: Record<string, string[]> = {
  "AI·기술": ["🤖","🧠","💡","🔮","⚡","🖥️","📡","🔬","🧬","🔭","⚙️","🛰️"],
  "자연·동물": ["🦁","🐉","🦊","🐺","🦅","🌿","🌊","🔥","🌙","⭐","🌸","🍃"],
  "사람·역할": ["👨‍⚖️","👩‍🔬","👨‍🏫","🕵️","🧙","🦸","🏛️","⚖️","🎓","📚","💼","🏥"],
  "기호·추상": ["🎭","🎯","🧩","🌈","🎪","♟️","🔑","🗝️","🎲","🌐","⬡","✦"],
  "감정·아이디어": ["💥","🎉","🤔","💭","😤","🧐","🤡","👁️","🗣️","💬","🔥","✨"],
};
const EMOJIS = Object.values(EMOJIS_BY_CAT).flat();

function CustomAgentModal({ editAgent, onClose, onSaved, groupMeta, defaultGroup }: {
  editAgent?: Agent; onClose: () => void; onSaved: () => void;
  groupMeta?: { key: string; label: string; emoji: string; color: string }[];
  defaultGroup?: string;
}) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const isClone = !!editAgent && (editAgent.id as number) === -1;
  const isEdit  = !!editAgent && !isClone;
  const initGroup = editAgent?.group || defaultGroup || "council";
  const [draft, setDraft] = useState<CustomAgentDraft>({
    name: editAgent?.name||"", handle: editAgent?.handle||"",
    color: editAgent?.color||COLORS[0], emoji: editAgent?.emoji||"🤖",
    role: editAgent?.role||"", group: initGroup, persona: "",
    sort_order: (editAgent as any)?.sort_order ?? 100,
  });
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [generatingPersona, setGeneratingPersona] = useState(false);
  const [personaCtx, setPersonaCtx] = useState("");
  useEffect(() => {
    if (isEdit && editAgent) {
      fetchAgentPersona(editAgent.id).then(p => {
        setDraft(d => ({...d, persona:p}));
        setLoading(false);
      }).catch(() => setLoading(false));
    }
  }, [editAgent]); // eslint-disable-line
  const set = (k: keyof CustomAgentDraft, v: string) => setDraft(d => ({...d,[k]:v}));
  const doGeneratePersona = async () => {
    if (!draft.name.trim()) { alert("이름을 먼저 입력하세요"); return; }
    setGeneratingPersona(true);
    try {
      const res = await generatePersona({ name: draft.name, role: draft.role, group: draft.group, context: personaCtx });
      set("persona", res.persona);
    } catch(e:any) { alert("페르소나 생성 실패: " + e.message); }
    finally { setGeneratingPersona(false); }
  };
  const save = async () => {
    if (!draft.name.trim()) return; setSaving(true);
    try { if (isEdit && editAgent) await updateCustomAgent(editAgent.id, draft); else await createCustomAgent(draft); onSaved(); onClose(); }
    catch(e:any){ alert(e.message); } finally { setSaving(false); }
  };
  return (
    <div style={{ position:"fixed", inset:0, background:"#000000cc", zIndex:400, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${draft.color}55`, borderRadius:14, width:"min(580px,96vw)", maxHeight:"90vh", overflowY:"auto" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10, position:"sticky", top:0, background:T.card, zIndex:1 }}>
          <div style={{ width:32,height:32,borderRadius:"50%",background:`${draft.color}20`,border:`1.5px solid ${draft.color}55`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16 }}>{draft.emoji}</div>
          <span style={{ fontSize:13, fontWeight:700, color:draft.color, flex:1 }}>
            {isClone ? "⧉ 에이전트 복제" : isEdit ? "✏️ 에이전트 편집" : "★ 새 에이전트 추가"}
          </span>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>
        <div style={{ padding:"16px 20px", display:"flex", flexDirection:"column", gap:12 }}>
          <div style={{ display:"flex", gap:10 }}>
            <div style={{ flex:2 }}><label style={{ fontSize:10, color:T.textFaint, display:"block", marginBottom:4 }}>이름 *</label>
              <input value={draft.name} onChange={e=>set("name",e.target.value)} style={{ width:"100%", background:T.card2, border:`1px solid ${draft.color}44`, borderRadius:6, padding:"7px 10px", color:T.text, fontSize:12, boxSizing:"border-box", fontFamily:"inherit" }} /></div>
            <div style={{ flex:2 }}><label style={{ fontSize:10, color:T.textFaint, display:"block", marginBottom:4 }}>역할</label>
              <input value={draft.role} onChange={e=>set("role",e.target.value)} style={{ width:"100%", background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, padding:"7px 10px", color:T.text, fontSize:12, boxSizing:"border-box", fontFamily:"inherit" }} /></div>
            <div style={{ flex:1 }}>
              <label style={{ fontSize:10, color:T.textFaint, display:"block", marginBottom:4 }}>
                순서 <span style={{ color:T.textGhost, fontSize:9 }}>(낮을수록↑)</span>
              </label>
              <input type="number" min={0} max={999}
                value={draft.sort_order ?? 100}
                onChange={e => setDraft(d => ({...d, sort_order: +e.target.value}))}
                style={{ width:"100%", background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6,
                  padding:"7px 8px", color:T.text, fontSize:12, boxSizing:"border-box",
                  textAlign:"center", fontFamily:"inherit" }} />
            </div>
          </div>
          <div><label style={{ fontSize:10, color:T.textFaint, display:"block", marginBottom:5 }}>이모지</label>
            {(() => {
              const catKeys = Object.keys(EMOJIS_BY_CAT);
              const activeCat: string = (draft as any)._emojiCat ?? catKeys[0];
              const catEmojis = EMOJIS_BY_CAT[activeCat] || [];
              return (
                <>
                  <div style={{ display:"flex", gap:4, flexWrap:"wrap", marginBottom:6 }}>
                    {catKeys.map(cat => (
                      <button key={cat} onClick={() => setDraft(d => ({...d, _emojiCat: cat} as any))}
                        style={{ fontSize:9, padding:"2px 7px",
                          background: activeCat===cat ? `${draft.color}22` : T.card2,
                          border:`1px solid ${activeCat===cat ? draft.color+"55" : T.border2}`,
                          borderRadius:8, color: activeCat===cat ? draft.color : T.textGhost,
                          cursor:"pointer" }}>
                        {cat}
                      </button>
                    ))}
                  </div>
                  <div style={{ display:"flex", flexWrap:"wrap", gap:5, alignItems:"center" }}>
                    {catEmojis.map(em=>(
                      <button key={em} onClick={()=>set("emoji",em)}
                        style={{ width:33,height:33,borderRadius:7,
                          background:draft.emoji===em?`${draft.color}22`:T.card2,
                          border:`1px solid ${draft.emoji===em?draft.color+"66":T.border2}`,
                          fontSize:16,cursor:"pointer" }}>
                        {em}
                      </button>
                    ))}
                    <input value={draft.emoji} onChange={e=>set("emoji",e.target.value)} maxLength={4}
                      placeholder="직접"
                      style={{ width:48,background:T.card2,border:`1px solid ${T.border2}`,
                        borderRadius:7,color:T.text,fontSize:15,textAlign:"center",
                        padding:"0 4px",fontFamily:"inherit" }} />
                  </div>
                </>
              );
            })()}
          </div>
          <div><label style={{ fontSize:10, color:T.textFaint, display:"block", marginBottom:5 }}>색상</label>
            <div style={{ display:"flex", flexWrap:"wrap", gap:4, alignItems:"center", maxWidth:280 }}>
              {COLORS.map(c=>(
                <button key={c} onClick={()=>set("color",c)}
                  style={{ width:20, height:20, borderRadius:"50%", background:c,
                    border:`2px solid ${draft.color===c?"white":"transparent"}`,
                    cursor:"pointer", outline: draft.color===c ? `2px solid ${c}` : "none",
                    outlineOffset:1, flexShrink:0 }}/>
              ))}
              <div style={{ display:"flex", alignItems:"center", gap:4, marginLeft:4 }}>
                <input type="color" value={draft.color} onChange={e=>set("color",e.target.value)}
                  title="커스텀 색상"
                  style={{ width:22, height:22, borderRadius:"50%", border:"none", padding:0,
                    cursor:"pointer", background:"none" }}/>
                <input value={draft.color} onChange={e=>set("color",e.target.value)}
                  placeholder="#hex"
                  style={{ width:62, background:T.card2, border:`1px solid ${T.border2}`,
                    borderRadius:4, padding:"2px 5px", color:T.text, fontSize:10,
                    fontFamily:"monospace" }}/>
              </div>
            </div></div>
          <div><label style={{ fontSize:10, color:T.textFaint, display:"block", marginBottom:5 }}>그룹</label>
            <div style={{ display:"flex", flexWrap:"wrap", gap:5 }}>
              {(groupMeta && groupMeta.length > 0
                ? groupMeta
                : [
                    {key:"council",  label:"Council",      emoji:"⬡",  color:"#5c6bc0"},
                    {key:"secretary",label:"간사단",         emoji:"✦",  color:"#f9a825"},
                    {key:"legal",    label:"법그룹",         emoji:"⚖️", color:"#ef5350"},
                    {key:"records",  label:"기록전문가",      emoji:"📚", color:"#26a69a"},
                    {key:"archives", label:"기록물관리기관",   emoji:"🏛️", color:"#8d6e63"},
                  ]
              ).map((g: { key:string; label:string; emoji:string; color:string }) => (
                <button key={g.key} onClick={() => {
                    set("group", g.key);
                    // 페르소나가 비어있으면 그룹별 힌트 설정
                    if (!draft.persona.trim() && draft.name.trim()) {
                      const hints: Record<string,string> = {
                        legal:    `당신은 ${draft.name}입니다. 법률·제도적 관점에서 분석하고, 관련 법규와 판례를 근거로 주장하세요. 한국어로 응답하세요.`,
                        records:  `당신은 ${draft.name}입니다. 기록관리 이론과 국제 기준(ISO 15489 등)을 바탕으로 분석하세요. 한국어로 응답하세요.`,
                        archives: `당신은 ${draft.name}입니다. 공공기록물관리법과 기록물관리 현장 경험을 바탕으로 발언하세요. 한국어로 응답하세요.`,
                        secretary:`당신은 ${draft.name}입니다. 토론을 정리·진행하며 핵심을 구조화하세요. 한국어로 응답하세요.`,
                      };
                      const hint = hints[g.key];
                      if (hint) setDraft(d => ({...d, group: g.key, persona: hint}));
                    }
                  }}
                  style={{ padding:"5px 10px", background:draft.group===g.key?`${g.color}22`:T.card2,
                    border:`1px solid ${draft.group===g.key?g.color+"66":T.border2}`,
                    borderRadius:6, color:draft.group===g.key?g.color:T.textFaint,
                    fontSize:11, cursor:"pointer", display:"flex", alignItems:"center", gap:4 }}>
                  <span>{g.emoji}</span>{g.label}
                </button>
              ))}
            </div></div>
          <div>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:6 }}>
              <label style={{ fontSize:10, color:T.textFaint }}>페르소나 (시스템 프롬프트)</label>
              <div style={{ display:"flex", gap:5, alignItems:"center" }}>
                <input
                  value={personaCtx}
                  onChange={e => setPersonaCtx(e.target.value)}
                  placeholder="추가 힌트 (선택)"
                  style={{ width:120, background:T.card2, border:`1px solid ${T.border2}`,
                    borderRadius:5, padding:"3px 7px", color:T.text, fontSize:10,
                    fontFamily:"inherit" }}
                />
                <button onClick={doGeneratePersona} disabled={generatingPersona || !draft.name.trim()}
                  title="AI가 페르소나를 자동 작성합니다"
                  style={{ padding:"3px 10px", background:`${draft.color}22`,
                    border:`1px solid ${draft.color}55`, borderRadius:5,
                    color:draft.color, fontSize:10, cursor:"pointer",
                    fontWeight:600, whiteSpace:"nowrap" }}>
                  {generatingPersona ? "⟳ 생성 중..." : "✨ AI 자동생성"}
                </button>
              </div>
            </div>
            {loading ? <div style={{ padding:20, textAlign:"center", color:T.textFaint }}>⟳</div> :
              <textarea value={draft.persona} onChange={e=>set("persona",e.target.value)} rows={7}
                placeholder={`당신은 ${draft.name||"새 에이전트"}입니다. 한국어로 응답하세요.`}
                style={{ width:"100%", background:T.card2, border:`1px solid ${T.border2}`,
                  borderRadius:7, color:T.text, fontSize:12, padding:"10px 12px",
                  resize:"vertical", boxSizing:"border-box", lineHeight:1.7, fontFamily:"inherit" }}/>}
          </div>
        </div>
        <div style={{ padding:"12px 20px", borderTop:`1px solid ${T.border}`, display:"flex", gap:8, justifyContent:"flex-end" }}>
          <button onClick={onClose} style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:6, padding:"7px 16px", color:T.textDim, fontSize:11, cursor:"pointer" }}>취소</button>
          <button onClick={save} disabled={!draft.name.trim()||saving} style={{ background:`${draft.color}22`, border:`1px solid ${draft.color}55`, borderRadius:6, padding:"7px 20px", color:draft.color, fontSize:11, fontWeight:700, cursor:"pointer" }}>
            {saving ? "⟳ 저장..." : isClone ? "⧉ 복제 저장" : isEdit ? "✓ 수정" : "★ 추가"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── TemplatesPanel ───────────────────────────────────────────────────────────

function TemplatesPanel({ templates, onLoad, onSaveCurrent, onDelete, onClose }: {
  templates: DebateTemplate[]; onLoad: (t: DebateTemplate) => void;
  onSaveCurrent: (name: string, desc: string) => void;
  onDelete: (id: string) => void; onClose: () => void;
}) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [name, setName] = useState(""); const [desc, setDesc] = useState(""); const [showSave, setShowSave] = useState(false);
  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:150, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:12, width:"min(600px,95vw)", maxHeight:"80vh", display:"flex", flexDirection:"column" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10 }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>📐 토론 템플릿</span>
          <button onClick={() => setShowSave(p=>!p)} style={{ background:`${T.accent}18`, border:`1px solid ${T.accent}33`, borderRadius:6, padding:"4px 12px", color:T.accentTxt, fontSize:11, cursor:"pointer" }}>+ 현재 설정 저장</button>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        {showSave && (
          <div style={{ padding:"12px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", gap:8 }}>
            <input value={name} onChange={e=>setName(e.target.value)} placeholder="템플릿 이름..." style={{ flex:1, background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, padding:"6px 10px", color:T.text, fontSize:12, fontFamily:"inherit" }} />
            <input value={desc} onChange={e=>setDesc(e.target.value)} placeholder="설명 (선택)..." style={{ flex:1, background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, padding:"6px 10px", color:T.text, fontSize:12, fontFamily:"inherit" }} />
            <button onClick={()=>{ if(!name.trim())return; onSaveCurrent(name,desc); setName(""); setDesc(""); setShowSave(false); }}
              style={{ background:`${T.accent}22`, border:`1px solid ${T.accent}55`, borderRadius:6, padding:"6px 14px", color:T.accentTxt, fontSize:11, cursor:"pointer", fontWeight:700 }}>저장</button>
          </div>
        )}

        <div style={{ overflowY:"auto", flex:1, padding:"10px 20px" }}>
          {templates.length === 0
            ? <div style={{ textAlign:"center", padding:40, color:T.textFaint }}>저장된 템플릿 없음</div>
            : templates.map(t => (
              <div key={t.id} style={{ padding:"11px 14px", marginBottom:7, background:T.card2, borderRadius:8, border:`1px solid ${T.border}` }}>
                <div style={{ display:"flex", alignItems:"center", gap:10 }}>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ color:T.text, fontSize:12, fontWeight:600, marginBottom:2 }}>{t.name}</div>
                    {t.description && <div style={{ color:T.textFaint, fontSize:10, marginBottom:3 }}>{t.description}</div>}
                    <div style={{ color:T.textFaint, fontSize:10, display:"flex", gap:10 }}>
                      <span>⬡ {t.council_ids.length}명</span>
                      <span>✦ {t.secretary_ids.length}간사</span>
                      <span>🔄 {t.rounds}R</span>
                      <span>사용 {t.used_count}회</span>
                    </div>
                  </div>
                  <div style={{ display:"flex", gap:5, flexShrink:0 }}>
                    <button onClick={()=>{ onLoad(t); onClose(); }} style={{ background:`${T.accent}18`, border:`1px solid ${T.accent}33`, borderRadius:5, padding:"3px 10px", color:T.accentTxt, fontSize:10, cursor:"pointer" }}>불러오기</button>
                    <button onClick={()=>onDelete(t.id)} style={{ background:"none", border:`1px solid #ef9a9a33`, borderRadius:5, padding:"3px 8px", color:"#ef9a9a66", fontSize:10, cursor:"pointer" }}>🗑</button>
                  </div>
                </div>
              </div>
            ))
          }
        </div>
      </div>
    </div>
  );
}




// ─── AnalyticsPanel ───────────────────────────────────────────────────────────

function AnalyticsPanel({ onClose }: { onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [data, setData] = useState<any>(null);
  const [topicKws, setTopicKws] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"overview"|"agents"|"topics">("overview");

  useEffect(() => {
    setLoading(true);
    Promise.all([fetchGlobalStats(), fetchTopicKeywords(20)])
      .then(([g, t]) => { setData(g); setTopicKws(t.keywords || []); })
      .finally(() => setLoading(false));
  }, []);

  const tabBtn = (k: "overview"|"agents"|"topics", l: string) => (
    <button onClick={() => setTab(k)} style={{
      padding:"4px 14px", background:tab===k?`${T.accent}22`:"none",
      border:`1px solid ${tab===k?T.accent+"55":T.border2}`,
      borderRadius:5, color:tab===k?T.accentTxt:T.textDim, fontSize:11, cursor:"pointer"
    }}>{l}</button>
  );

  const MAX_BAR = data?.agents?.[0]?.total_tokens || 1;

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:200, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14, width:"min(860px,96vw)", maxHeight:"90vh", display:"flex", flexDirection:"column" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10, position:"sticky", top:0, background:T.card }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>📈 전체 통계 대시보드</span>
          <div style={{ display:"flex", gap:5 }}>
            {tabBtn("overview","개요")}{tabBtn("agents","에이전트")}{tabBtn("topics","주제 키워드")}
          </div>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        {loading ? (
          <div style={{ flex:1, display:"flex", alignItems:"center", justifyContent:"center", color:T.textFaint }}>⟳ 통계 집계 중...</div>
        ) : !data ? (
          <div style={{ flex:1, display:"flex", alignItems:"center", justifyContent:"center", color:T.textFaint }}>데이터 없음</div>
        ) : (
          <div style={{ overflowY:"auto", flex:1 }}>

            {tab === "overview" && (
              <div>
                {/* KPI 카드 */}
                <div style={{ display:"flex", flexWrap:"wrap", borderBottom:`1px solid ${T.border}` }}>
                  {[
                    ["🗂 총 세션", data.overview.total_sessions],
                    ["💬 총 발언", data.overview.total_exchanges.toLocaleString()],
                    ["💰 총 비용", `$${data.overview.total_cost_usd.toFixed(3)}`],
                    ["📥 입력 토큰", (data.overview.total_input_tokens/1000).toFixed(1)+"K"],
                    ["📤 출력 토큰", (data.overview.total_output_tokens/1000).toFixed(1)+"K"],
                  ].map(([l,v]) => (
                    <div key={String(l)} style={{ flex:"1 1 140px", padding:"14px 12px", textAlign:"center", borderRight:`1px solid ${T.border}` }}>
                      <div style={{ fontSize:18, fontWeight:800, color:T.text }}>{v}</div>
                      <div style={{ fontSize:10, color:T.textFaint, marginTop:2 }}>{l}</div>
                    </div>
                  ))}
                </div>

                {/* Council vs Secretary */}
                <div style={{ padding:"16px 20px", display:"flex", gap:14 }}>
                  <div style={{ flex:1, padding:"12px 16px", background:T.card2, borderRadius:10, border:`1px solid ${T.border}` }}>
                    <div style={{ fontSize:10, color:T.textFaint, marginBottom:8 }}>⬡ Council vs 간사단 발언 비율</div>
                    {(() => {
                      const c = data.overview.council_exchanges;
                      const s = data.overview.secretary_exchanges;
                      const total = c + s;
                      const cp = total ? Math.round(c/total*100) : 0;
                      return (
                        <div>
                          <div style={{ display:"flex", height:20, borderRadius:10, overflow:"hidden", marginBottom:8 }}>
                            <div style={{ width:`${cp}%`, background:T.accentTxt }} title={`Council ${cp}%`}/>
                            <div style={{ flex:1, background:T.gold }} title={`간사단 ${100-cp}%`}/>
                          </div>
                          <div style={{ display:"flex", gap:16, fontSize:10 }}>
                            <span style={{ color:T.accentTxt }}>⬡ Council {cp}% ({c})</span>
                            <span style={{ color:T.gold }}>✦ 간사단 {100-cp}% ({s})</span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Queue stats */}
                  <div style={{ flex:1, padding:"12px 16px", background:T.card2, borderRadius:10, border:`1px solid ${T.border}` }}>
                    <div style={{ fontSize:10, color:T.textFaint, marginBottom:8 }}>⚙️ 배치 큐 통계</div>
                    {[
                      ["전체 작업", data.queue_stats.total],
                      ["완료", data.queue_stats.done],
                      ["실패", data.queue_stats.failed],
                      ["실패율", `${data.queue_stats.fail_rate_pct}%`],
                      ["평균 소요", `${data.queue_stats.avg_elapsed_sec}s`],
                    ].map(([l,v]) => (
                      <div key={String(l)} style={{ display:"flex", justifyContent:"space-between", padding:"3px 0", borderBottom:`1px solid ${T.border}`, fontSize:11 }}>
                        <span style={{ color:T.textFaint }}>{l}</span>
                        <span style={{ color:T.text, fontWeight:600 }}>{v}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === "agents" && (
              <div style={{ padding:"12px 20px 20px" }}>
                <div style={{ fontSize:10, color:T.textFaint, marginBottom:10 }}>토큰 사용량 기준 정렬 (상위 15명)</div>
                {data.agents.slice(0,15).map((a: any) => (
                  <div key={a.agent_id} style={{ display:"flex", alignItems:"center", gap:10, padding:"10px 14px", marginBottom:6, background:T.card2, borderRadius:9, border:`1px solid ${T.border}` }}>
                    <span style={{ fontSize:16 }}>{a.emoji}</span>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:12, fontWeight:700, color:a.color, marginBottom:4 }}>{a.name_ko ?? a.name}</div>
                      <div style={{ height:6, background:T.border, borderRadius:3, overflow:"hidden" }}>
                        <div style={{ width:`${(a.total_tokens/MAX_BAR)*100}%`, height:"100%", background:a.color, borderRadius:3 }}/>
                      </div>
                      <div style={{ display:"flex", gap:12, marginTop:4, fontSize:9, color:T.textFaint }}>
                        <span>{a.session_count}세션</span>
                        <span>{a.exchange_count}발언</span>
                        <span>{(a.total_tokens/1000).toFixed(1)}K 토큰</span>
                        {a.avg_score && <span style={{ color:"#ffcc02" }}>⭐ {a.avg_score}</span>}
                        {a.stance_shifts > 0 && <span style={{ color:"#81c784" }}>↔ {a.stance_shifts}번 전환</span>}
                      </div>
                    </div>
                    <span style={{ fontSize:11, color:T.gold, fontWeight:700 }}>${a.total_cost.toFixed(3)}</span>
                  </div>
                ))}
              </div>
            )}

            {tab === "topics" && (
              <div style={{ padding:"16px 20px 24px" }}>
                <div style={{ fontSize:10, color:T.textFaint, marginBottom:14 }}>전체 토론 주제에서 가장 많이 등장한 키워드</div>
                {topicKws.length === 0 ? (
                  <div style={{ textAlign:"center", color:T.textFaint, padding:40 }}>토론 세션이 없습니다</div>
                ) : (
                  <div>
                    {/* 워드 클라우드 스타일 */}
                    <div style={{ display:"flex", flexWrap:"wrap", gap:8, marginBottom:24 }}>
                      {topicKws.map((kw, i) => {
                        const maxCnt = topicKws[0].count;
                        const size = 10 + Math.round((kw.count / maxCnt) * 14);
                        const opacity = 0.5 + (kw.count / maxCnt) * 0.5;
                        return (
                          <span key={kw.keyword} style={{
                            fontSize:size, fontWeight: i < 5 ? 700 : 500,
                            color:T.accentTxt, opacity, padding:"3px 8px",
                            background:`${T.accent}${Math.round(opacity*20).toString(16).padStart(2,"0")}`,
                            borderRadius:8, border:`1px solid ${T.accent}22`
                          }}>
                            {kw.keyword} <span style={{ fontSize:9, opacity:0.6 }}>({kw.count})</span>
                          </span>
                        );
                      })}
                    </div>
                    {/* 바 차트 */}
                    {topicKws.slice(0,10).map((kw, i) => (
                      <div key={kw.keyword} style={{ display:"flex", alignItems:"center", gap:10, marginBottom:5 }}>
                        <span style={{ fontSize:11, color:T.text, minWidth:90, textAlign:"right" }}>{kw.keyword}</span>
                        <div style={{ flex:1, height:16, background:T.border, borderRadius:8, overflow:"hidden" }}>
                          <div style={{ width:`${(kw.count/topicKws[0].count)*100}%`, height:"100%", background:T.accentTxt, borderRadius:8 }}/>
                        </div>
                        <span style={{ fontSize:10, color:T.textFaint, minWidth:24 }}>{kw.count}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── KeywordsPanel ────────────────────────────────────────────────────────────

function KeywordsPanel({ sessionId, topic, onClose }: { sessionId: string; topic: string; onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [data, setData] = useState<any>(null);
  const [netData, setNetData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"keywords"|"network">("keywords");
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([fetchSessionKeywords(sessionId, 25), fetchMentionNetwork(sessionId)])
      .then(([k, n]) => { setData(k); setNetData(n); })
      .finally(() => setLoading(false));
  }, [sessionId]);

  // Canvas 멘션 네트워크 그리기
  useEffect(() => {
    if (tab !== "network" || !netData || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    const nodes: any[] = netData.nodes || [];
    const edges: any[] = netData.edges || [];
    if (nodes.length === 0) return;

    // 원형 배치
    const cx = W / 2, cy = H / 2;
    const r = Math.min(W, H) * 0.35;
    const positions: Record<number, {x: number; y: number}> = {};
    nodes.forEach((n: any, i: number) => {
      const angle = (i / nodes.length) * Math.PI * 2 - Math.PI / 2;
      positions[n.id] = { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
    });

    // 엣지 그리기
    const maxW = Math.max(...edges.map((e: any) => e.weight), 1);
    edges.forEach((e: any) => {
      const from = positions[e.from], to = positions[e.to];
      if (!from || !to) return;
      const lw = 1 + (e.weight / maxW) * 4;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.strokeStyle = dark ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.12)";
      ctx.lineWidth = lw;
      ctx.stroke();
      // 화살표
      const angle = Math.atan2(to.y - from.y, to.x - from.x);
      const ax = to.x - 18 * Math.cos(angle), ay = to.y - 18 * Math.sin(angle);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax - 7 * Math.cos(angle - 0.4), ay - 7 * Math.sin(angle - 0.4));
      ctx.lineTo(ax - 7 * Math.cos(angle + 0.4), ay - 7 * Math.sin(angle + 0.4));
      ctx.closePath();
      ctx.fillStyle = dark ? "rgba(255,255,255,0.3)" : "rgba(0,0,0,0.2)";
      ctx.fill();
      // 가중치 라벨
      if (e.weight >= 2) {
        const mx = (from.x + to.x) / 2, my = (from.y + to.y) / 2;
        ctx.fillStyle = dark ? "#aaa" : "#555";
        ctx.font = "9px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(String(e.weight), mx, my);
      }
    });

    // 노드 그리기
    nodes.forEach((n: any) => {
      const pos = positions[n.id];
      if (!pos) return;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 16, 0, Math.PI * 2);
      ctx.fillStyle = n.color + "cc";
      ctx.fill();
      ctx.strokeStyle = n.color;
      ctx.lineWidth = 2;
      ctx.stroke();
      // 이모지
      ctx.font = "14px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#fff";
      ctx.fillText(n.emoji, pos.x, pos.y - 1);
      // 이름
      ctx.font = "9px sans-serif";
      ctx.fillStyle = dark ? "#ccc" : "#333";
      ctx.textBaseline = "top";
      ctx.fillText((n.name_ko ?? n.name).slice(0, 6), pos.x, pos.y + 18);
    });
  }, [tab, netData, dark]);

  const tabBtn = (k: "keywords"|"network", l: string) => (
    <button onClick={() => setTab(k)} style={{
      padding:"4px 14px", background:tab===k?`${T.accent}22`:"none",
      border:`1px solid ${tab===k?T.accent+"55":T.border2}`,
      borderRadius:5, color:tab===k?T.accentTxt:T.textDim, fontSize:11, cursor:"pointer"
    }}>{l}</button>
  );

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:250, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14, width:"min(800px,96vw)", maxHeight:"88vh", display:"flex", flexDirection:"column" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10, position:"sticky", top:0, background:T.card }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>🔑 키워드 분석 + 멘션 네트워크</span>
          <div style={{ display:"flex", gap:5 }}>{tabBtn("keywords","키워드")}{tabBtn("network","멘션 그래프")}</div>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        {loading ? (
          <div style={{ flex:1, display:"flex", alignItems:"center", justifyContent:"center", color:T.textFaint }}>⟳</div>
        ) : (
          <div style={{ overflowY:"auto", flex:1 }}>

            {tab === "keywords" && data && (
              <div style={{ padding:"14px 20px 24px", display:"flex", flexDirection:"column", gap:16 }}>
                {data.limitation && (
                  <div style={{ padding:"8px 12px", background:`${T.gold}0a`, border:`1px solid ${T.gold}22`, borderRadius:7, fontSize:9, color:T.gold }}>
                    ⚠ {data.limitation}
                  </div>
                )}

                {/* 전체 키워드 */}
                <div>
                  <div style={{ fontSize:10, color:T.textFaint, marginBottom:10, fontWeight:700 }}>
                    TF-IDF 키워드 Top {data.keywords?.length} ({data.exchange_count}개 발언 분석)
                  </div>
                  <div style={{ display:"flex", flexWrap:"wrap", gap:6, marginBottom:16 }}>
                    {(data.keywords || []).map((kw: any, i: number) => {
                      const maxScore = data.keywords[0]?.tfidf || 1;
                      const opacity = 0.45 + (kw.tfidf / maxScore) * 0.55;
                      const size = 10 + Math.round((kw.tfidf / maxScore) * 12);
                      return (
                        <span key={kw.keyword} style={{
                          fontSize:size, color:T.accentTxt, opacity,
                          padding:"3px 10px", borderRadius:20,
                          background:`${T.accent}${Math.round(opacity*18).toString(16).padStart(2,"0")}`,
                          border:`1px solid ${T.accent}22`
                        }} title={`TF-IDF: ${kw.tfidf} | 출현 문서: ${kw.doc_freq_pct}%`}>
                          {kw.keyword}
                        </span>
                      );
                    })}
                  </div>
                </div>

                {/* 공동 출현 */}
                {data.cooccurrence?.length > 0 && (
                  <div>
                    <div style={{ fontSize:10, color:T.textFaint, marginBottom:8, fontWeight:700 }}>🔗 공동 출현 쌍 (같은 발언에 함께 등장)</div>
                    <div style={{ display:"flex", flexWrap:"wrap", gap:6 }}>
                      {data.cooccurrence.slice(0, 12).map((c: any, i: number) => (
                        <div key={i} style={{ padding:"4px 10px", background:T.card2, border:`1px solid ${T.border2}`, borderRadius:16, fontSize:10, color:T.textMid }}>
                          {c.word1} ↔ {c.word2} <span style={{ color:T.accentTxt }}>×{c.count}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 에이전트별 특징 키워드 */}
                {data.by_agent && Object.keys(data.by_agent).length > 0 && (
                  <div>
                    <div style={{ fontSize:10, color:T.textFaint, marginBottom:8, fontWeight:700 }}>🤖 에이전트별 특징 키워드</div>
                    {Object.entries(data.by_agent).map(([agentLabel, kws]: [string, any]) => (
                      <div key={agentLabel} style={{ marginBottom:8, padding:"8px 12px", background:T.card2, borderRadius:8 }}>
                        <div style={{ fontSize:11, fontWeight:700, color:T.text, marginBottom:5 }}>{agentLabel}</div>
                        <div style={{ display:"flex", flexWrap:"wrap", gap:4 }}>
                          {(kws as any[]).slice(0, 6).map((kw: any) => (
                            <span key={kw.keyword} style={{ fontSize:9, padding:"2px 7px", background:`${T.accent}10`, color:T.accentTxt, borderRadius:10 }}>
                              {kw.keyword}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === "network" && (
              <div style={{ padding:"14px 20px 20px", display:"flex", flexDirection:"column", gap:12, alignItems:"center" }}>
                {!netData || netData.nodes?.length === 0 ? (
                  <div style={{ padding:40, color:T.textFaint, fontSize:12 }}>멘션 데이터가 없습니다.</div>
                ) : (
                  <>
                    <div style={{ fontSize:10, color:T.textFaint }}>
                      총 {netData.total_mentions}회 멘션 | 노드 {netData.nodes?.length} | 엣지 {netData.edges?.length}
                    </div>
                    <canvas ref={canvasRef} width={700} height={420}
                      style={{ borderRadius:10, border:`1px solid ${T.border}`, background:T.card2, maxWidth:"100%" }} />
                    <div style={{ fontSize:9, color:T.textGhost }}>
                      ※ 발언 텍스트에서 에이전트 이름 언급 감지 (부분 매칭)
                    </div>
                    {/* 엣지 목록 */}
                    {netData.edges?.slice(0, 10).map((e: any, i: number) => {
                      const fromNode = netData.nodes?.find((n: any) => n.id === e.from);
                      const toNode = netData.nodes?.find((n: any) => n.id === e.to);
                      return (
                        <div key={i} style={{ display:"flex", alignItems:"center", gap:8, padding:"5px 12px", background:T.card2, borderRadius:7, width:"100%", fontSize:11 }}>
                          <span>{fromNode?.emoji} {fromNode?.name}</span>
                          <span style={{ color:T.textFaint }}>→</span>
                          <span>{toNode?.emoji} {toNode?.name}</span>
                          <span style={{ marginLeft:"auto", color:T.accentTxt, fontWeight:700 }}>{e.weight}회</span>
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── ComparePanel ─────────────────────────────────────────────────────────────

function ComparePanel({ allSessions, onClose }: { allSessions: any[]; onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [selected, setSelected] = useState<string[]>([]);
  const [result, setResult] = useState<any>(null);
  const [comparing, setComparing] = useState(false);

  const toggle = (id: string) => {
    setSelected(p => p.includes(id) ? p.filter(x => x !== id) : p.length < 5 ? [...p, id] : p);
  };

  const doCompare = async () => {
    if (selected.length < 2) return;
    setComparing(true);
    try { setResult(await compareSessions(selected)); }
    catch (e: any) { alert(e.message); }
    finally { setComparing(false); }
  };

  const JACCARD_COLOR = (v: number) => {
    if (v >= 0.6) return "#81c784";
    if (v >= 0.3) return "#ffcc02";
    return "#ef9a9a";
  };

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:200, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14, width:"min(900px,96vw)", maxHeight:"90vh", display:"flex", flexDirection:"column" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10, position:"sticky", top:0, background:T.card }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>🔀 세션 비교 분석</span>
          <span style={{ fontSize:10, color:T.textFaint }}>2~5개 선택</span>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        <div style={{ display:"flex", flex:1, overflow:"hidden" }}>
          {/* 세션 선택 */}
          <div style={{ width:260, flexShrink:0, borderRight:`1px solid ${T.border}`, display:"flex", flexDirection:"column" }}>
            <div style={{ padding:"10px 14px", borderBottom:`1px solid ${T.border}`, fontSize:10, color:T.textFaint }}>
              세션 선택 ({selected.length}/5)
            </div>
            <div style={{ overflowY:"auto", flex:1, padding:"8px 10px" }}>
              {allSessions.length === 0 ? (
                <div style={{ padding:20, color:T.textFaint, textAlign:"center", fontSize:11 }}>저장된 세션 없음</div>
              ) : allSessions.map((s: any) => {
                const isSel = selected.includes(s.id);
                return (
                  <div key={s.id} onClick={() => toggle(s.id)}
                    style={{ padding:"7px 10px", marginBottom:4, borderRadius:7, cursor:"pointer",
                      background:isSel?`${T.accent}18`:T.card2,
                      border:`1px solid ${isSel?T.accent+"55":T.border}` }}>
                    <div style={{ fontSize:11, color:isSel?T.accentTxt:T.text, fontWeight:isSel?700:400, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                      {isSel ? "✓ " : ""}{s.topic}
                    </div>
                    <div style={{ display:"flex", gap:6, marginTop:2 }}>
                      <span style={{ fontSize:9, color:T.textFaint }}>{s.created_at?.slice(0,10)}</span>
                      {s._channelLabel && (
                        <span style={{ fontSize:8, background:s._channelColor+"33",
                          color:s._channelColor||T.textGhost, borderRadius:3,
                          padding:"0 4px", border:`1px solid ${s._channelColor||T.border}44` }}>
                          {s._channelLabel}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div style={{ padding:"10px 14px", borderTop:`1px solid ${T.border}` }}>
              <button onClick={doCompare} disabled={selected.length < 2 || comparing}
                style={{ width:"100%", padding:"8px 0", background:`${T.accent}18`, border:`1px solid ${T.accent}44`, borderRadius:7, color:T.accentTxt, fontSize:12, fontWeight:700, cursor:"pointer" }}>
                {comparing ? "⟳ 비교 중..." : `🔀 ${selected.length}개 비교`}
              </button>
            </div>
          </div>

          {/* 결과 */}
          <div style={{ flex:1, overflowY:"auto", padding:"14px 20px" }}>
            {!result ? (
              <div style={{ display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", height:"100%", gap:12, color:T.textFaint }}>
                <div style={{ fontSize:48 }}>🔀</div>
                <div style={{ fontSize:12 }}>왼쪽에서 2~5개 세션을 선택하고 비교 버튼을 누르세요</div>
              </div>
            ) : (
              <div style={{ display:"flex", flexDirection:"column", gap:20 }}>
                {/* 세션 개요 비교 */}
                <div>
                  <div style={{ fontSize:11, fontWeight:700, color:T.textFaint, marginBottom:10 }}>세션 개요 비교</div>
                  <div style={{ overflowX:"auto" }}>
                    <table style={{ width:"100%", borderCollapse:"collapse", fontSize:11 }}>
                      <thead>
                        <tr style={{ borderBottom:`1px solid ${T.border}` }}>
                          <th style={{ textAlign:"left", padding:"6px 8px", color:T.textFaint, fontWeight:600 }}>항목</th>
                          {result.sessions.map((s: any, i: number) => (
                            <th key={i} style={{ textAlign:"center", padding:"6px 8px", color:T.accentTxt, fontWeight:700 }}>
                              {s.topic.slice(0, 15)}...
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {[
                          ["발언 수", (s: any) => s.exchange_count],
                          ["비용", (s: any) => `$${s.total_cost_usd.toFixed(4)}`],
                          ["평균 길이", (s: any) => `${s.avg_exchange_length}자`],
                          ["평균 채점", (s: any) => s.avg_score ? s.avg_score.toFixed(2) : "미채점"],
                        ].map(([label, fn]) => (
                          <tr key={String(label)} style={{ borderBottom:`1px solid ${T.border}` }}>
                            <td style={{ padding:"6px 8px", color:T.textFaint }}>{label as string}</td>
                            {result.sessions.map((s: any, i: number) => (
                              <td key={i} style={{ textAlign:"center", padding:"6px 8px", color:T.text }}>{(fn as Function)(s)}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 키워드 유사도 행렬 */}
                {result.keyword_similarity && (
                  <div>
                    <div style={{ fontSize:11, fontWeight:700, color:T.textFaint, marginBottom:10 }}>
                      키워드 유사도 (Jaccard 계수)
                    </div>
                    <div style={{ fontSize:9, color:T.textGhost, marginBottom:8 }}>0=완전 다름, 1=완전 같음</div>
                    <div style={{ overflowX:"auto" }}>
                      <table style={{ borderCollapse:"collapse", fontSize:10 }}>
                        <tbody>
                          {result.keyword_similarity.jaccard_matrix.map((row: number[], i: number) => (
                            <tr key={i}>
                              {row.map((v: number, j: number) => (
                                <td key={j} style={{ width:52, height:52, textAlign:"center", background: i===j ? T.card2 : `${JACCARD_COLOR(v)}22`,
                                  border:`1px solid ${T.border}`, color: i===j ? T.textFaint : JACCARD_COLOR(v), fontWeight:700 }}>
                                  {i===j ? "—" : v.toFixed(2)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {result.keyword_similarity.common_keywords.length > 0 && (
                      <div style={{ marginTop:8, display:"flex", flexWrap:"wrap", gap:5 }}>
                        <span style={{ fontSize:9, color:T.textFaint }}>공통 키워드:</span>
                        {result.keyword_similarity.common_keywords.map((kw: string) => (
                          <span key={kw} style={{ fontSize:9, padding:"1px 7px", background:`${T.accent}12`, color:T.accentTxt, borderRadius:10 }}>{kw}</span>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* 비용/성과 효율 */}
                {result.efficiency_ranking?.length > 0 && (
                  <div>
                    <div style={{ fontSize:11, fontWeight:700, color:T.textFaint, marginBottom:10 }}>💰 비용/성과 효율 순위</div>
                    {result.efficiency_ranking.map((e: any, i: number) => (
                      <div key={i} style={{ display:"flex", alignItems:"center", gap:10, padding:"7px 12px", marginBottom:5, background:T.card2, borderRadius:7 }}>
                        <span style={{ fontWeight:700, color:i===0?T.gold:T.textFaint, minWidth:20 }}>#{i+1}</span>
                        <span style={{ flex:1, fontSize:11, color:T.text, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{e.topic}</span>
                        <span style={{ fontSize:10, color:T.textFaint }}>발언당 ${e.cost_per_exchange}</span>
                        {e.score_per_dollar > 0 && <span style={{ fontSize:10, color:T.gold }}>{e.score_per_dollar} 점/$</span>}
                      </div>
                    ))}
                  </div>
                )}

                {/* 에이전트 채점 비교 */}
                {result.agent_comparison?.length > 0 && (
                  <div>
                    <div style={{ fontSize:11, fontWeight:700, color:T.textFaint, marginBottom:10 }}>
                      에이전트 채점 세션간 차이 ({result.agent_comparison.length}명)
                    </div>
                    {result.agent_comparison.slice(0, 8).map((a: any) => (
                      <div key={a.agent_id} style={{ display:"flex", alignItems:"center", gap:10, padding:"7px 12px", marginBottom:5, background:T.card2, borderRadius:7 }}>
                        <span style={{ fontSize:11, flex:1 }}>{a.emoji} {a.agent_name}</span>
                        <span style={{ fontSize:10, color:T.gold }}>Δ {a.score_delta}</span>
                        <span style={{ fontSize:9, color:T.textFaint }}>최고: {a.best_session?.slice(-6)}</span>
                      </div>
                    ))}
                  </div>
                )}

                {result.note && (
                  <div style={{ padding:"8px 12px", background:`${T.gold}0a`, border:`1px solid ${T.gold}22`, borderRadius:7, fontSize:9, color:T.gold }}>
                    ℹ {result.note}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── ScoringPanel ─────────────────────────────────────────────────────────────

function ScoringPanel({ sessionId, topic, onClose }: { sessionId: string; topic: string; onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [scores, setScores] = useState<ArgScore[]>([]);
  const [board, setBoard] = useState<ScoreLeaderboard[]>([]);
  const [loading, setLoading] = useState(true);
  const [scoring, setScoring] = useState(false);
  const [tab, setTab] = useState<"board"|"detail">("board");
  const [expandedAgent, setExpandedAgent] = useState<number | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const d = await fetchScores(sessionId);
      setScores(d.scores || []);
      setBoard(d.leaderboard || []);
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const doScore = async () => {
    if (!confirm("발언 전체를 채점합니다. Claude Haiku 호출 비용이 발생합니다. 계속?")) return;
    setScoring(true);
    try { await scoreSession(sessionId); await load(); }
    catch (e: any) { alert(e.message); }
    finally { setScoring(false); }
  };

  const BAR_MAX = 10;
  const bar = (val: number, color: string) => (
    <div style={{ display:"flex", alignItems:"center", gap:6 }}>
      <div style={{ flex:1, height:6, background:T.border, borderRadius:3, overflow:"hidden" }}>
        <div style={{ width:`${(val/BAR_MAX)*100}%`, height:"100%", background:color, borderRadius:3, transition:"width .4s" }}/>
      </div>
      <span style={{ fontSize:10, color:T.text, minWidth:20, textAlign:"right" }}>{val}</span>
    </div>
  );

  const COLORS = { logic:"#64b5f6", evidence:"#81c784", persuasion:"#ffb74d" };
  const tabBtn = (k:"board"|"detail", l:string) => (
    <button onClick={() => setTab(k)} style={{ padding:"4px 14px",
      background:tab===k?`${T.accent}22`:"none",
      border:`1px solid ${tab===k?T.accent+"55":T.border2}`,
      borderRadius:5, color:tab===k?T.accentTxt:T.textDim, fontSize:11, cursor:"pointer" }}>{l}</button>
  );

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:250, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14, width:"min(760px,96vw)", maxHeight:"88vh", display:"flex", flexDirection:"column" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10, position:"sticky", top:0, background:T.card, zIndex:1 }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>🏆 논증 품질 채점</span>
          <div style={{ display:"flex", gap:5 }}>{tabBtn("board","순위")}{tabBtn("detail","발언별")}</div>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        <div style={{ padding:"10px 20px 0", borderBottom:`1px solid ${T.border}`, display:"flex", gap:16, fontSize:10, color:T.textFaint }}>
          <span>🔵 논리성 40%</span><span>🟢 증거력 30%</span><span>🟠 설득력 30%</span>
          <span style={{ marginLeft:"auto", color:T.gold }}>⚠ Claude Haiku 채점 — AI 주관성 존재</span>
        </div>

        {loading ? (
          <div style={{ flex:1, display:"flex", alignItems:"center", justifyContent:"center", color:T.textFaint }}>⟳ 로딩...</div>
        ) : (
          <div style={{ overflowY:"auto", flex:1 }}>
            {board.length === 0 ? (
              <div style={{ padding:40, textAlign:"center", display:"flex", flexDirection:"column", gap:12, alignItems:"center" }}>
                <div style={{ fontSize:36 }}>🏆</div>
                <div style={{ color:T.textFaint, fontSize:12 }}>아직 채점 데이터가 없습니다.</div>
                <button onClick={doScore} disabled={scoring}
                  style={{ padding:"8px 24px", background:`${T.accent}18`, border:`1px solid ${T.accent}44`, borderRadius:8, color:T.accentTxt, fontSize:12, cursor:"pointer" }}>
                  {scoring ? "⟳ 채점 중..." : "📊 자동 채점 시작"}
                </button>
              </div>
            ) : (
              <>
                <div style={{ padding:"10px 20px 0", display:"flex", justifyContent:"flex-end" }}>
                  <button onClick={doScore} disabled={scoring}
                    style={{ padding:"5px 14px", background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, color:T.textDim, fontSize:10, cursor:"pointer" }}>
                    {scoring ? "⟳" : "🔄 재채점"}
                  </button>
                </div>

                {tab === "board" && (
                  <div style={{ padding:"8px 20px 20px" }}>
                    {board.map((a, i) => (
                      <div key={a.agent_id} style={{ padding:"12px 14px", marginBottom:8, background:T.card2, borderRadius:9,
                        border:`1px solid ${i===0?T.gold+"55":T.border}` }}>
                        <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:8 }}>
                          <span style={{ fontSize:16, fontWeight:800, color:i===0?T.gold:i===1?"#e0e0e0":i===2?"#cd7f32":T.textFaint, minWidth:24 }}>
                            {i===0?"🥇":i===1?"🥈":i===2?"🥉":`#${i+1}`}
                          </span>
                          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>{a.agent_name}</span>
                          <span style={{ fontSize:18, fontWeight:800, color:T.accentTxt }}>{a.avg_total.toFixed(1)}</span>
                          <span style={{ fontSize:9, color:T.textFaint }}>{a.rounds_scored}라운드</span>
                        </div>
                        <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
                          {bar(a.avg_logic, COLORS.logic)}
                          {bar(a.avg_evidence, COLORS.evidence)}
                          {bar(a.avg_persuasion, COLORS.persuasion)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {tab === "detail" && (
                  <div style={{ padding:"8px 20px 20px" }}>
                    {board.map(a => {
                      const agentScores = scores.filter(s => s.agent_id === a.agent_id);
                      const isOpen = expandedAgent === a.agent_id;
                      return (
                        <div key={a.agent_id} style={{ marginBottom:6, border:`1px solid ${T.border}`, borderRadius:8, overflow:"hidden" }}>
                          <div onClick={() => setExpandedAgent(isOpen ? null : a.agent_id)}
                            style={{ display:"flex", alignItems:"center", gap:10, padding:"9px 14px", background:T.card2, cursor:"pointer" }}>
                            <span style={{ fontSize:12, fontWeight:700, color:T.text, flex:1 }}>{a.agent_name}</span>
                            <span style={{ fontSize:11, color:T.accentTxt, fontWeight:700 }}>{a.avg_total.toFixed(1)}</span>
                            <span style={{ fontSize:11, color:T.textFaint }}>{isOpen?"▲":"▼"}</span>
                          </div>
                          {isOpen && agentScores.map((s, i) => (
                            <div key={i} style={{ padding:"10px 14px", borderTop:`1px solid ${T.border}`, background:T.card }}>
                              <div style={{ fontSize:10, color:T.textFaint, marginBottom:6 }}>R{s.round_num} · 종합 {s.total.toFixed(1)}</div>
                              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:8 }}>
                                {([["논리성", s.logic, s.logic_reason, COLORS.logic],
                                   ["증거력", s.evidence, s.evidence_reason, COLORS.evidence],
                                   ["설득력", s.persuasion, s.persuasion_reason, COLORS.persuasion]] as [string,number,string,string][]).map(([lbl,val,reason,col]) => (
                                  <div key={lbl} style={{ padding:"8px", background:T.card2, borderRadius:6 }}>
                                    <div style={{ fontSize:9, color:T.textFaint, marginBottom:2 }}>{lbl}</div>
                                    <div style={{ fontSize:16, fontWeight:700, color:col }}>{val}</div>
                                    {reason && <div style={{ fontSize:9, color:T.textFaint, marginTop:3, lineHeight:1.5 }}>{reason.slice(0,60)}...</div>}
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── StancePanel ──────────────────────────────────────────────────────────────

function StancePanel({ sessionId, topic, onClose }: { sessionId: string; topic: string; onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [tracking, setTracking] = useState(false);

  const load = async () => {
    setLoading(true);
    try { setData(await fetchStances(sessionId)); }
    finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const doTrack = async () => {
    if (!confirm("입장 변화를 추적합니다. Claude Haiku 비용 발생. 계속?")) return;
    setTracking(true);
    try { await trackStance(sessionId); await load(); }
    catch (e: any) { alert(e.message); }
    finally { setTracking(false); }
  };

  // 스펙트럼 -5 ~ +5 → 0%~100% 변환
  const toPercent = (score: number) => Math.round(((score + 5) / 10) * 100);

  const STANCE_BG: Record<string, string> = {
    "강한 반대":"#ef9a9a22","반대":"#ffcc0222","약한 반대":"#ffcc0211",
    "중립":"#7d859022","약한 찬성":"#a5d6a711","찬성":"#a5d6a722","강한 찬성":"#81c78422"
  };
  const STANCE_COLOR: Record<string, string> = {
    "강한 반대":"#ef9a9a","반대":"#ff8a65","약한 반대":"#ffcc02",
    "중립":"#7d8590","약한 찬성":"#c5e1a5","찬성":"#a5d6a7","강한 찬성":"#81c784"
  };

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:250, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14, width:"min(780px,96vw)", maxHeight:"88vh", display:"flex", flexDirection:"column" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10, position:"sticky", top:0, background:T.card }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>🧭 입장 변화 추적 (Stance Tracking)</span>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        {/* 스펙트럼 범례 */}
        <div style={{ padding:"8px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:0 }}>
          {["강한 반대","반대","약한 반대","중립","약한 찬성","찬성","강한 찬성"].map((l,i) => (
            <div key={l} style={{ flex:1, padding:"3px 0", textAlign:"center", background:STANCE_BG[l], fontSize:9, color:STANCE_COLOR[l] }}>{l}</div>
          ))}
        </div>

        {loading ? (
          <div style={{ flex:1, display:"flex", alignItems:"center", justifyContent:"center", color:T.textFaint }}>⟳</div>
        ) : (
          <div style={{ overflowY:"auto", flex:1 }}>
            {!data || !data.agents || data.agents.length === 0 ? (
              <div style={{ padding:40, textAlign:"center", display:"flex", flexDirection:"column", gap:12, alignItems:"center" }}>
                <div style={{ fontSize:36 }}>🧭</div>
                <div style={{ color:T.textFaint, fontSize:12 }}>입장 추적 데이터가 없습니다.</div>
                <button onClick={doTrack} disabled={tracking}
                  style={{ padding:"8px 24px", background:`${T.accent}18`, border:`1px solid ${T.accent}44`, borderRadius:8, color:T.accentTxt, fontSize:12, cursor:"pointer" }}>
                  {tracking ? "⟳ 분석 중..." : "🧭 입장 변화 분석 시작"}
                </button>
              </div>
            ) : (
              <div style={{ padding:"12px 20px 20px" }}>
                {/* 전체 요약 */}
                {data.consensus_direction && (
                  <div style={{ padding:"8px 14px", marginBottom:14, background:`${T.accent}0a`, border:`1px solid ${T.accent}22`, borderRadius:8, fontSize:11, color:T.accentTxt }}>
                    📊 {data.consensus_direction}
                  </div>
                )}
                {data.most_shifted && (
                  <div style={{ padding:"8px 14px", marginBottom:14, background:`${T.gold}08`, border:`1px solid ${T.gold}22`, borderRadius:8, fontSize:11, color:T.gold }}>
                    🔄 가장 많이 변한 에이전트: <strong>{data.most_shifted.agent_name}</strong> ({data.most_shifted.shift_direction}, Δ{data.most_shifted.total_shift})
                  </div>
                )}

                {data.agents.map((a: AgentStance) => (
                  <div key={a.agent_id} style={{ marginBottom:10, padding:"12px 14px", background:T.card2, borderRadius:9, border:`1px solid ${T.border}` }}>
                    <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:10 }}>
                      <span style={{ fontSize:12, fontWeight:700, color:T.text, flex:1 }}>{a.agent_name}</span>
                      <span style={{ fontSize:10, padding:"2px 8px", background:STANCE_BG[a.initial_label], color:STANCE_COLOR[a.initial_label]||T.textDim, borderRadius:8 }}>초기 {a.initial_label}</span>
                      <span style={{ fontSize:12, color:T.textFaint }}>→</span>
                      <span style={{ fontSize:10, padding:"2px 8px", background:STANCE_BG[a.final_label], color:STANCE_COLOR[a.final_label]||T.textDim, borderRadius:8 }}>최종 {a.final_label}</span>
                      {a.shifted_count > 0 && <span style={{ fontSize:9, color:T.gold }}>↔ {a.shifted_count}회 변화</span>}
                    </div>

                    {/* 라운드별 스펙트럼 바 */}
                    <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
                      {a.history.map(h => (
                        <div key={h.round_num} style={{ display:"flex", alignItems:"center", gap:8 }}>
                          <span style={{ fontSize:9, color:T.textFaint, minWidth:36 }}>R{h.round_num}</span>
                          <div style={{ flex:1, height:14, background:T.border, borderRadius:7, overflow:"hidden", position:"relative" }}>
                            {/* 중앙선 */}
                            <div style={{ position:"absolute", left:"50%", top:0, width:1, height:"100%", background:T.border2, opacity:0.5 }}/>
                            {/* 점수 마커 */}
                            <div style={{ position:"absolute", top:"50%", left:`${toPercent(h.score)}%`, transform:"translate(-50%,-50%)",
                              width:10, height:10, borderRadius:"50%", background:STANCE_COLOR[h.label]||T.accentTxt, border:`2px solid ${T.card}` }}/>
                          </div>
                          <span style={{ fontSize:9, color:STANCE_COLOR[h.label]||T.textFaint, minWidth:50 }}>{h.label}</span>
                          {h.key_claim && <span style={{ fontSize:8, color:T.textGhost, maxWidth:120, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }} title={h.key_claim}>{h.key_claim}</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}

                <div style={{ marginTop:8, padding:"6px 14px", background:T.card2, borderRadius:7, fontSize:9, color:T.textGhost }}>
                  ⚠ 한계: "설득됨"과 "전략적 양보"는 텍스트만으로 구분 어려움. 스펙트럼 위치만 참고용.
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── SummaryPanel ─────────────────────────────────────────────────────────────

function SummaryPanel({ sessionId, topic, onClose }: { sessionId: string; topic: string; onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [data, setData] = useState<DebateSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);

  const load = async () => {
    setLoading(true);
    try { setData(await fetchSummary(sessionId)); }
    catch { setData(null); }
    finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const doGenerate = async () => {
    setGenerating(true);
    try { setData(await summarizeSession(sessionId)); }
    catch (e: any) { alert(e.message); }
    finally { setGenerating(false); }
  };

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:250, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14, width:"min(720px,96vw)", maxHeight:"88vh", display:"flex", flexDirection:"column" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10, position:"sticky", top:0, background:T.card }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>📋 토론 자동 요약</span>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        <div style={{ overflowY:"auto", flex:1 }}>
          {loading ? (
            <div style={{ padding:60, textAlign:"center", color:T.textFaint }}>⟳ 로딩...</div>
          ) : !data ? (
            <div style={{ padding:40, textAlign:"center", display:"flex", flexDirection:"column", gap:12, alignItems:"center" }}>
              <div style={{ fontSize:36 }}>📋</div>
              <div style={{ color:T.textFaint, fontSize:12 }}>아직 요약이 생성되지 않았습니다.</div>
              <button onClick={doGenerate} disabled={generating}
                style={{ padding:"8px 24px", background:`${T.accent}18`, border:`1px solid ${T.accent}44`, borderRadius:8, color:T.accentTxt, fontSize:12, cursor:"pointer" }}>
                {generating ? "⟳ 생성 중..." : "✨ 자동 요약 생성"}
              </button>
            </div>
          ) : (
            <div style={{ padding:"16px 20px 24px", display:"flex", flexDirection:"column", gap:18 }}>
              {/* One-liner */}
              <div style={{ padding:"14px 16px", background:`${T.accent}0d`, border:`1px solid ${T.accent}33`, borderRadius:10, fontSize:14, fontWeight:600, color:T.text, lineHeight:1.6, fontStyle:"italic" }}>
                "{data.one_liner}"
              </div>

              {/* Overall verdict */}
              {data.overall_verdict && (
                <div>
                  <div style={{ fontSize:11, fontWeight:700, color:T.textFaint, marginBottom:8 }}>🔍 결론</div>
                  <div style={{ fontSize:12, color:T.textMid, lineHeight:1.8, padding:"12px 14px", background:T.card2, borderRadius:8 }}>
                    {data.overall_verdict}
                  </div>
                </div>
              )}

              {/* Consensus */}
              {data.consensus.length > 0 && (
                <div>
                  <div style={{ fontSize:11, fontWeight:700, color:"#81c784", marginBottom:8 }}>✅ 합의점 ({data.consensus.length})</div>
                  {data.consensus.map((c, i) => (
                    <div key={i} style={{ display:"flex", gap:10, padding:"7px 12px", marginBottom:5, background:`#81c78410`, borderRadius:7, border:"1px solid #81c78422" }}>
                      <span style={{ color:"#81c784", fontWeight:700, fontSize:11 }}>✓</span>
                      <span style={{ fontSize:12, color:T.textMid, lineHeight:1.6 }}>{c}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Open issues */}
              {data.open_issues.length > 0 && (
                <div>
                  <div style={{ fontSize:11, fontWeight:700, color:"#ff8a65", marginBottom:8 }}>⚡ 미해결 쟁점 ({data.open_issues.length})</div>
                  {data.open_issues.map((c, i) => (
                    <div key={i} style={{ display:"flex", gap:10, padding:"7px 12px", marginBottom:5, background:`#ff8a6510`, borderRadius:7, border:"1px solid #ff8a6522" }}>
                      <span style={{ color:"#ff8a65", fontWeight:700, fontSize:11 }}>?</span>
                      <span style={{ fontSize:12, color:T.textMid, lineHeight:1.6 }}>{c}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Best arguments */}
              {data.best_arguments.length > 0 && (
                <div>
                  <div style={{ fontSize:11, fontWeight:700, color:T.gold, marginBottom:8 }}>🌟 최고 논거</div>
                  {data.best_arguments.map((b, i) => (
                    <div key={i} style={{ padding:"10px 14px", marginBottom:8, background:`${T.gold}08`, border:`1px solid ${T.gold}22`, borderRadius:9 }}>
                      <div style={{ fontSize:11, fontWeight:700, color:T.gold, marginBottom:4 }}>{b.agent}</div>
                      {b.quote && <div style={{ fontSize:11, color:T.text, fontStyle:"italic", marginBottom:6, padding:"5px 10px", background:T.card, borderRadius:5 }}>"{b.quote}"</div>}
                      <div style={{ fontSize:11, color:T.textMid, lineHeight:1.6 }}>{b.reason}</div>
                    </div>
                  ))}
                </div>
              )}

              {/* Suggested next */}
              {data.suggested_next.length > 0 && (
                <div>
                  <div style={{ fontSize:11, fontWeight:700, color:T.accentTxt, marginBottom:8 }}>🚀 후속 탐구 주제</div>
                  {data.suggested_next.map((s, i) => (
                    <div key={i} style={{ padding:"7px 12px", marginBottom:5, background:`${T.accent}0a`, borderRadius:7, border:`1px solid ${T.accent}22`, fontSize:12, color:T.textMid }}>
                      → {s}
                    </div>
                  ))}
                </div>
              )}

              <button onClick={doGenerate} disabled={generating}
                style={{ alignSelf:"flex-end", padding:"5px 16px", background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, color:T.textDim, fontSize:10, cursor:"pointer" }}>
                {generating ? "⟳" : "🔄 재생성"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── QueuePanel ───────────────────────────────────────────────────────────────

function QueuePanel({ agents, onClose }: { agents: any[]; onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [items, setItems] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [runnerActive, setRunnerActive] = useState(false);
  const [topic, setTopic] = useState("");
  const [rounds, setRounds] = useState(3);
  const [priority, setPriority] = useState(0);
  const [autoScore, setAutoScore] = useState(true);
  const [autoStance, setAutoStance] = useState(false);
  const [autoSummary, setAutoSummary] = useState(true);
  const [enqueueing, setEnqueueing] = useState(false);
  const [selectedCouncil, setSelectedCouncil] = useState<number[]>([]);

  const councilAgents = agents.filter(a => a.group !== "secretary");

  const load = async () => {
    setLoading(true);
    try {
      const d = await fetchQueue();
      setItems(d.items || []);
      setRunnerActive(d.runner_active || false);
    } finally { setLoading(false); }
  };

  useEffect(() => {
    load();
    const iv = setInterval(load, 4000);
    return () => clearInterval(iv);
  }, []);

  const doEnqueue = async () => {
    if (!topic.trim()) return;
    setEnqueueing(true);
    try {
      await enqueueDebate({
        topic, rounds, priority,
        council_ids: selectedCouncil.length ? selectedCouncil : councilAgents.slice(0,4).map(a=>a.id),
        secretary_ids: [],
        auto_score: autoScore, auto_stance: autoStance, auto_summary: autoSummary,
      });
      setTopic("");
      await load();
    } catch (e: any) { alert(e.message); }
    finally { setEnqueueing(false); }
  };

  const doCancel = async (id: string) => {
    try { await cancelQueueItem(id); await load(); }
    catch(e: any){ alert(e.message); }
  };

  const STATUS_COLOR: Record<string, string> = {
    pending:"#7d8590", running:"#64b5f6", done:"#81c784", failed:"#ef9a9a", cancelled:"#555"
  };
  const STATUS_ICON: Record<string, string> = {
    pending:"⏳", running:"⚙️", done:"✅", failed:"❌", cancelled:"🚫"
  };

  const toggle = (check: boolean, set: (b:boolean)=>void, label: string) => (
    <div onClick={() => set(!check)} style={{ display:"flex", alignItems:"center", gap:6, cursor:"pointer" }}>
      <div style={{ width:20, height:11, background:check?T.accentTxt:T.border, borderRadius:6, position:"relative", flexShrink:0 }}>
        <div style={{ position:"absolute", top:1.5, left:check?10:1.5, width:8, height:8, background:"white", borderRadius:"50%", transition:"left .15s" }}/>
      </div>
      <span style={{ fontSize:10, color:check?T.accentTxt:T.textFaint }}>{label}</span>
    </div>
  );

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:200, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14, width:"min(800px,96vw)", maxHeight:"90vh", display:"flex", flexDirection:"column" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10, position:"sticky", top:0, background:T.card }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>⚙️ 배치 토론 큐</span>
          <span style={{ fontSize:10, padding:"2px 8px", background:runnerActive?`#81c78422`:`${T.gold}15`, color:runnerActive?"#81c784":T.gold, borderRadius:8, border:`1px solid ${runnerActive?"#81c78444":T.gold+"33"}` }}>
            워커 {runnerActive?"실행 중":"대기 중"}
          </span>
          <span style={{ fontSize:10, color:T.textFaint }}>매 4초 갱신</span>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        <div style={{ display:"flex", flex:1, overflow:"hidden" }}>
          {/* 왼쪽: 큐 추가 */}
          <div style={{ width:280, flexShrink:0, padding:"14px 16px", borderRight:`1px solid ${T.border}`, overflowY:"auto", display:"flex", flexDirection:"column", gap:10 }}>
            <div style={{ fontSize:11, fontWeight:700, color:T.textFaint }}>새 토론 큐 추가</div>

            <textarea value={topic} onChange={e => setTopic(e.target.value)}
              placeholder="토론 주제..."
              style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, padding:"8px 10px", color:T.text, fontSize:12, resize:"vertical", minHeight:70, fontFamily:"inherit" }} />

            <div style={{ display:"flex", gap:8, alignItems:"center" }}>
              <label style={{ fontSize:10, color:T.textFaint }}>라운드</label>
              <input type="number" min={1} max={8} value={rounds} onChange={e => setRounds(+e.target.value)}
                style={{ width:50, background:T.card2, border:`1px solid ${T.border2}`, borderRadius:5, padding:"4px 7px", color:T.text, fontSize:11, textAlign:"center" }} />
              <label style={{ fontSize:10, color:T.textFaint }}>우선순위</label>
              <input type="number" min={0} max={9} value={priority} onChange={e => setPriority(+e.target.value)}
                style={{ width:40, background:T.card2, border:`1px solid ${T.border2}`, borderRadius:5, padding:"4px 7px", color:T.text, fontSize:11, textAlign:"center" }} />
            </div>

            <div style={{ display:"flex", flexDirection:"column", gap:6, padding:"8px 10px", background:T.card2, borderRadius:8 }}>
              <div style={{ fontSize:10, color:T.textFaint, marginBottom:2 }}>자동 후처리</div>
              {toggle(autoSummary, setAutoSummary, "자동 요약")}
              {toggle(autoScore, setAutoScore, "자동 채점")}
              {toggle(autoStance, setAutoStance, "입장 추적")}
            </div>

            <div>
              <div style={{ fontSize:10, color:T.textFaint, marginBottom:6 }}>참여 에이전트 (미선택 시 기본 4명)</div>
              {(() => {
                const byGroup: Record<string, typeof councilAgents> = {};
                councilAgents.forEach(a => { (byGroup[a.group] = byGroup[a.group]||[]).push(a); });
                const GROUP_INFO: Record<string,{emoji:string;color:string}> = {
                  council:  {emoji:"⬡", color:"#5c6bc0"},
                  legal:    {emoji:"⚖️", color:"#ef5350"},
                  records:  {emoji:"📚", color:"#26a69a"},
                  archives: {emoji:"🏛️", color:"#8d6e63"},
                };
                return Object.entries(byGroup).map(([grp, list]) => {
                  const gi = GROUP_INFO[grp] || {emoji:"★", color:"#7d8590"};
                  return (
                    <div key={grp} style={{ marginBottom:8 }}>
                      <div style={{ fontSize:9, color:gi.color, letterSpacing:".07em", marginBottom:4 }}>
                        {gi.emoji} {grp.toUpperCase()}
                      </div>
                      <div style={{ display:"flex", flexWrap:"wrap", gap:4 }}>
                        {list.map(a => {
                          const sel = selectedCouncil.includes(a.id);
                          return (
                            <button key={a.id}
                              onClick={() => setSelectedCouncil(p => sel ? p.filter(x=>x!==a.id) : [...p,a.id])}
                              style={{ padding:"2px 8px", background:sel?`${a.color}22`:"none",
                                border:`1px solid ${sel?a.color+"55":T.border2}`, borderRadius:12,
                                color:sel?a.color:T.textFaint, fontSize:10, cursor:"pointer" }}>
                              {a.emoji} {a.name_ko ?? a.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                });
              })()}
            </div>

            <button onClick={doEnqueue} disabled={enqueueing || !topic.trim()}
              style={{ padding:"9px 0", background:`${T.accent}18`, border:`1px solid ${T.accent}44`, borderRadius:7, color:T.accentTxt, fontSize:12, fontWeight:700, cursor:"pointer" }}>
              {enqueueing ? "⟳ 추가 중..." : "➕ 큐에 추가"}
            </button>

            <div style={{ padding:"8px 10px", background:`${T.gold}08`, border:`1px solid ${T.gold}22`, borderRadius:7, fontSize:9, color:T.gold, lineHeight:1.7 }}>
              ⚠ 배치는 SQLite 단일 워커 — 동시 실행 불가.<br/>
              우선순위 높을수록 먼저 처리됨 (0=낮음, 9=높음).
            </div>
          </div>

          {/* 오른쪽: 큐 목록 */}
          <div style={{ flex:1, overflowY:"auto", padding:"14px 16px" }}>
            <div style={{ fontSize:11, fontWeight:700, color:T.textFaint, marginBottom:10 }}>큐 현황 ({items.length})</div>
            {loading && items.length === 0 ? (
              <div style={{ textAlign:"center", padding:40, color:T.textFaint }}>⟳</div>
            ) : items.length === 0 ? (
              <div style={{ textAlign:"center", padding:40, color:T.textFaint, fontSize:12 }}>큐가 비어있습니다</div>
            ) : (
              items.map(item => (
                <div key={item.id} style={{ marginBottom:7, padding:"10px 14px", background:T.card2, borderRadius:9,
                  border:`1px solid ${STATUS_COLOR[item.status]+"33"}`, position:"relative" }}>
                  <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:4 }}>
                    <span style={{ fontSize:14 }}>{STATUS_ICON[item.status]}</span>
                    <span style={{ flex:1, fontSize:12, fontWeight:600, color:T.text, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                      {item.label}
                    </span>
                    <span style={{ fontSize:9, padding:"1px 6px", background:`${STATUS_COLOR[item.status]}18`, color:STATUS_COLOR[item.status], borderRadius:8 }}>
                      {item.status}
                    </span>
                    {item.priority > 0 && <span style={{ fontSize:9, color:T.gold }}>P{item.priority}</span>}
                  </div>
                  <div style={{ display:"flex", gap:12, fontSize:9, color:T.textFaint }}>
                    <span>ID: {item.id}</span>
                    {item.elapsed_sec > 0 && <span>⏱ {item.elapsed_sec}s</span>}
                    {item.post_tasks && <span>✓ {item.post_tasks}</span>}
                    {item.session_id && <span style={{ color:T.accentTxt }}>→ 세션 생성됨</span>}
                    {item.error_msg && <span style={{ color:"#ef9a9a" }}>오류: {item.error_msg.slice(0,60)}</span>}
                  </div>
                  {(item.status === "pending" || item.status === "failed") && (
                    <button onClick={() => doCancel(item.id)}
                      style={{ position:"absolute", top:8, right:10, background:"none", border:"1px solid #ef9a9a33", borderRadius:5, padding:"2px 8px", color:"#ef9a9a66", fontSize:9, cursor:"pointer" }}>
                      취소
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── PipelinePanel ────────────────────────────────────────────────────────────

function PipelinePanel({ onClose }: { onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [docs, setDocs] = useState<PipelineDoc[]>([]);
  const [totalChunks, setTotalChunks] = useState(0);
  const [tradeoff, setTradeoff] = useState("");
  const [runs, setRuns] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [searchResults, setSearchResults] = useState<RagChunk[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchInfo, setSearchInfo] = useState("");
  const [ingesting, setIngesting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    setLoading(true);
    try {
      const d = await fetchPipelineDocs();
      setDocs(d.documents || []);
      setTotalChunks(d.total_chunks || 0);
      setTradeoff(d.tradeoff || "");
      setRuns(d.pipeline_runs || []);
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const handleFiles = async (files: FileList | null) => {
    if (!files) return;
    setIngesting(true);
    try {
      for (const f of Array.from(files)) {
        await ingestFile(f);
      }
      await load();
    } catch(e:any){ alert(e.message); } finally { setIngesting(false); }
  };

  const doSearch = async () => {
    if (!searchQ.trim()) return;
    setSearching(true);
    try {
      const res = await searchRAG(searchQ, 5);
      setSearchResults(res.results || []);
      setSearchInfo(res.limitation || "");
    } finally { setSearching(false); }
  };

  const del = async (id: string) => {
    try { await deleteDoc(id); setDocs(p => p.filter(d => d.id !== id)); }
    catch(e:any){ alert(e.message); }
  };

  const RISK_COLOR: Record<string, string> = {
    "낮음": "#81c784", "보통": "#ffcc02", "높음": "#ff8a65"
  };
  const TYPE_ICON: Record<string, string> = { code: "💻", text: "📄", pdf: "📕", empty: "⚠" };

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:200, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14, width:"min(800px,96vw)", maxHeight:"88vh", display:"flex", flexDirection:"column" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10, position:"sticky", top:0, background:T.card, zIndex:1 }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>📦 Data Pipeline — RAG 문서 코퍼스</span>
          <span style={{ fontSize:10, color:T.textFaint, background:`${T.accent}15`, border:`1px solid ${T.accent}28`, padding:"2px 8px", borderRadius:8 }}>BM25 / FTS5</span>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        {/* Tradeoff Banner */}
        {tradeoff && (
          <div style={{ padding:"8px 20px", background:`${T.gold}0d`, borderBottom:`1px solid ${T.gold}22`, fontSize:10, color:T.gold, lineHeight:1.6 }}>
            ⚠ <strong>트레이드오프:</strong> {tradeoff}
          </div>
        )}

        <div style={{ overflowY:"auto", flex:1 }}>
          {/* Stats */}
          <div style={{ display:"flex", borderBottom:`1px solid ${T.border}` }}>
            {[
              ["문서", docs.length],
              ["청크(BM25 인덱스)", totalChunks],
              ["파이프라인 실행", runs.length],
            ].map(([l,v]) => (
              <div key={String(l)} style={{ flex:1, padding:"12px 16px", borderRight:`1px solid ${T.border}`, textAlign:"center" }}>
                <div style={{ fontSize:18, fontWeight:700, color:T.text }}>{v}</div>
                <div style={{ fontSize:9, color:T.textFaint, marginTop:1 }}>{l}</div>
              </div>
            ))}
          </div>

          <div style={{ padding:"14px 20px", display:"flex", flexDirection:"column", gap:14 }}>
            {/* Upload */}
            <div style={{ display:"flex", gap:8 }}>
              <button onClick={() => fileRef.current?.click()} disabled={ingesting}
                style={{ flex:1, padding:"9px 0", background:`${T.accent}18`, border:`1px solid ${T.accent}44`, borderRadius:7, color:T.accentTxt, fontSize:11, fontWeight:700, cursor:"pointer" }}>
                {ingesting ? "⟳ 인덱싱 중..." : "📎 파일 업로드 → 청킹 → BM25 인덱싱"}
              </button>
              <input ref={fileRef} type="file" multiple accept=".txt,.md,.py,.ts,.tsx,.js,.pdf,.json,.csv,.html,.sql" style={{ display:"none" }} onChange={e => handleFiles(e.target.files)} />
            </div>

            {/* BM25 Search Preview */}
            <div>
              <div style={{ fontSize:10, color:T.textFaint, marginBottom:5 }}>🔍 RAG 검색 미리보기 — 토론 시작 전 어떤 청크가 주입될지 확인</div>
              <div style={{ display:"flex", gap:6 }}>
                <input value={searchQ} onChange={e => setSearchQ(e.target.value)} onKeyDown={e => e.key==="Enter" && doSearch()}
                  placeholder="검색 키워드..."
                  style={{ flex:1, background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, padding:"7px 11px", color:T.text, fontSize:12, fontFamily:"inherit" }} />
                <button onClick={doSearch} disabled={searching || !searchQ.trim()}
                  style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, padding:"7px 14px", color:T.textDim, fontSize:11, cursor:"pointer" }}>
                  {searching ? "⟳" : "검색"}
                </button>
              </div>
              {searchInfo && <div style={{ fontSize:9, color:T.gold, marginTop:4 }}>⚠ {searchInfo}</div>}
              {searchResults.length > 0 && (
                <div style={{ marginTop:8, display:"flex", flexDirection:"column", gap:6 }}>
                  {searchResults.map((r,i) => (
                    <div key={i} style={{ padding:"8px 12px", background:T.card2, borderRadius:7, border:`1px solid ${T.border}` }}>
                      <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:4 }}>
                        <span style={{ fontSize:10, fontWeight:700, color:T.accentTxt }}>#{r.rank} {r.filename}</span>
                        <span style={{ fontSize:9, background:`${T.accent}15`, color:T.accentTxt, padding:"1px 6px", borderRadius:8 }}>
                          BM25 {Math.round(r.bm25_score*100)}%
                        </span>
                        <span style={{ fontSize:9, color:T.textFaint }}>{r.chunk_type}</span>
                      </div>
                      <div style={{ fontSize:11, color:T.textMid, lineHeight:1.6, maxHeight:80, overflow:"hidden" }}>
                        {r.text.slice(0, 200)}{r.text.length > 200 ? "..." : ""}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Document list */}
            <div>
              <div style={{ fontSize:10, color:T.textFaint, marginBottom:7 }}>인덱싱된 문서 ({docs.length}개)</div>
              {loading ? <div style={{ textAlign:"center", padding:30, color:T.textFaint }}>⟳</div>
              : docs.length === 0 ? (
                <div style={{ textAlign:"center", padding:20, color:T.textFaint, fontSize:11 }}>
                  문서가 없습니다. 파일을 업로드하면 자동으로 청킹되어 BM25 인덱스에 저장됩니다.
                </div>
              ) : docs.map(doc => (
                <div key={doc.id} style={{ display:"flex", alignItems:"center", gap:10, padding:"8px 12px", marginBottom:5, background:T.card2, borderRadius:7, border:`1px solid ${T.border}` }}>
                  <span style={{ fontSize:14 }}>{TYPE_ICON[doc.source_type] || "📄"}</span>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:11, fontWeight:600, color:T.text, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{doc.filename}</div>
                    <div style={{ fontSize:9, color:T.textFaint }}>{doc.source_type} · {doc.total_chunks}청크 · {doc.ingested_at}</div>
                  </div>
                  <button onClick={() => del(doc.id)} style={{ background:"none", border:"1px solid #ef9a9a33", borderRadius:5, padding:"2px 8px", color:"#ef9a9a66", fontSize:10, cursor:"pointer" }}>🗑</button>
                </div>
              ))}
            </div>

            {/* Pipeline run log */}
            {runs.length > 0 && (
              <div>
                <div style={{ fontSize:10, color:T.textFaint, marginBottom:7 }}>최근 파이프라인 실행</div>
                {runs.slice(0,8).map((r,i) => (
                  <div key={i} style={{ display:"flex", gap:10, padding:"5px 10px", marginBottom:3, background:T.card2, borderRadius:5, fontSize:10 }}>
                    <span style={{ color: r.status==="ok" ? T.green : "#ef9a9a" }}>{r.status==="ok" ? "✓" : "✗"}</span>
                    <span style={{ color:T.textMid, flex:1 }}>{r.filename}</span>
                    <span style={{ color:T.textFaint }}>{r.chunk_count}청크</span>
                    <span style={{ color:T.textFaint }}>{r.duration_ms}ms</span>
                    {r.error_msg && <span style={{ color:T.gold, maxWidth:180, overflow:"hidden", textOverflow:"ellipsis" }}>⚠ {r.error_msg}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── ObservabilityPanel ───────────────────────────────────────────────────────

function ObservabilityPanel({ sessionId, topic, onClose }: { sessionId: string; topic: string; onClose: () => void }) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [summary, setSummary] = useState<ObsSummary | null>(null);
  const [traces, setTraces] = useState<ObsTrace[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"summary"|"traces">("summary");
  const [expandedTrace, setExpandedTrace] = useState<number | null>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([fetchObsSummary(sessionId), fetchObsTraces(sessionId)])
      .then(([s, t]) => { setSummary(s); setTraces(t.traces || []); })
      .finally(() => setLoading(false));
  }, [sessionId]);

  const RISK_COLOR: Record<string, string> = { "낮음": "#81c784", "보통": "#ffcc02", "높음": "#ff8a65" };
  const tabBtn = (k: "summary"|"traces", l: string) => (
    <button onClick={() => setTab(k)} style={{ padding:"4px 12px", background: tab===k ? `${T.accent}22` : "none",
      border:`1px solid ${tab===k ? T.accent+"55" : T.border2}`, borderRadius:5,
      color: tab===k ? T.accentTxt : T.textDim, fontSize:11, cursor:"pointer" }}>{l}</button>
  );

  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:250, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:14, width:"min(860px,96vw)", maxHeight:"88vh", display:"flex", flexDirection:"column" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:10, position:"sticky", top:0, background:T.card, zIndex:1 }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>🔭 Observability — 데이터 흐름 Trace</span>
          <div style={{ display:"flex", gap:5 }}>{tabBtn("summary","요약")}{tabBtn("traces","에이전트 Trace")}</div>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>

        {loading ? (
          <div style={{ flex:1, display:"flex", alignItems:"center", justifyContent:"center", color:T.textFaint }}>⟳ Trace 로딩 중...</div>
        ) : !summary || summary.trace_count === 0 ? (
          <div style={{ flex:1, display:"flex", alignItems:"center", justifyContent:"center", flexDirection:"column", gap:8 }}>
            <div style={{ fontSize:32 }}>🔭</div>
            <div style={{ color:T.textFaint, fontSize:12 }}>이 세션의 Trace 데이터가 없습니다.</div>
            <div style={{ color:T.textGhost, fontSize:10 }}>RAG가 활성화된 토론 세션에서만 수집됩니다.</div>
          </div>
        ) : (
          <div style={{ overflowY:"auto", flex:1 }}>
            {tab === "summary" && summary && (
              <div>
                {/* KPI Bar */}
                <div style={{ display:"flex", borderBottom:`1px solid ${T.border}`, flexWrap:"wrap" }}>
                  {[
                    ["총 발언", summary.trace_count],
                    ["RAG 기여", `${summary.rag_assisted_exchanges}건 (${summary.rag_assist_rate_pct}%)`],
                    ["총 비용", `$${summary.total_cost_usd.toFixed(4)}`],
                    ["RAG 오버헤드", `$${summary.rag_cost_overhead_usd.toFixed(5)}`],
                    ["평균 검색", `${summary.avg_retrieval_ms}ms`],
                  ].map(([l,v]) => (
                    <div key={String(l)} style={{ flex:"1 1 120px", padding:"12px 8px", borderRight:`1px solid ${T.border}`, textAlign:"center" }}>
                      <div style={{ fontSize:15, fontWeight:700, color:T.text }}>{v}</div>
                      <div style={{ fontSize:9, color:T.textFaint, marginTop:1 }}>{l}</div>
                    </div>
                  ))}
                </div>

                <div style={{ padding:"16px 20px", display:"flex", flexDirection:"column", gap:16 }}>
                  {/* Tradeoff note */}
                  <div style={{ padding:"10px 14px", background:`${T.gold}0a`, border:`1px solid ${T.gold}22`, borderRadius:8, fontSize:10, color:T.gold, lineHeight:1.7 }}>
                    ℹ {summary.tradeoff_note}
                  </div>

                  {/* Hallucination risk */}
                  <div>
                    <div style={{ fontSize:10, color:T.textFaint, marginBottom:8, fontWeight:700 }}>환각 위험도 분포</div>
                    <div style={{ display:"flex", gap:8 }}>
                      {Object.entries(summary.hallucination_risk_distribution).map(([risk, cnt]) => (
                        <div key={risk} style={{ flex:1, padding:"10px 8px", background:`${RISK_COLOR[risk] || "#7d8590"}15`, border:`1px solid ${RISK_COLOR[risk] || "#7d8590"}33`, borderRadius:8, textAlign:"center" }}>
                          <div style={{ fontSize:18, fontWeight:700, color:RISK_COLOR[risk] || T.text }}>{cnt}</div>
                          <div style={{ fontSize:9, color:RISK_COLOR[risk] || T.textFaint }}>위험 {risk}</div>
                        </div>
                      ))}
                    </div>
                    <div style={{ fontSize:9, color:T.textGhost, marginTop:6 }}>
                      ※ 환각 위험도는 RAG 청크 검색 성공 여부 기반 휴리스틱. 실제 출력 검증 아님.
                    </div>
                  </div>

                  {/* Top cited docs */}
                  {summary.top_cited_documents.length > 0 && (
                    <div>
                      <div style={{ fontSize:10, color:T.textFaint, marginBottom:8, fontWeight:700 }}>📄 가장 많이 참조된 문서</div>
                      {summary.top_cited_documents.map((doc, i) => (
                        <div key={i} style={{ display:"flex", alignItems:"center", gap:10, padding:"6px 12px", marginBottom:4, background:T.card2, borderRadius:6 }}>
                          <span style={{ color:T.accentTxt, fontWeight:700, fontSize:11 }}>#{i+1}</span>
                          <span style={{ flex:1, fontSize:11, color:T.textMid }}>{doc.filename}</span>
                          <span style={{ fontSize:11, color:T.accentTxt, fontWeight:700 }}>{doc.citations}회 참조</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Per-agent summary */}
                  <div>
                    <div style={{ fontSize:10, color:T.textFaint, marginBottom:8, fontWeight:700 }}>에이전트별 데이터 흐름</div>
                    {summary.agents.map((a: any) => (
                      <div key={a.agent_id} style={{ display:"flex", alignItems:"center", gap:10, padding:"8px 12px", marginBottom:5, background:T.card2, borderRadius:7 }}>
                        <span style={{ fontSize:14 }}>{a.emoji}</span>
                        <div style={{ flex:1, minWidth:0 }}>
                          <div style={{ fontSize:11, fontWeight:600, color:a.color, marginBottom:2 }}>{a.agent_name}</div>
                          <div style={{ fontSize:9, color:T.textFaint, display:"flex", gap:10 }}>
                            <span>RAG {a.rag_hits}/{a.trace_count}회</span>
                            <span>검색 {a.avg_retrieval_ms}ms</span>
                            <span>{a.total_tokens.toLocaleString()} tok</span>
                          </div>
                        </div>
                        {a.high_risk_count > 0 && (
                          <span style={{ fontSize:9, padding:"2px 7px", background:"#ff8a6515", color:"#ff8a65", borderRadius:8, border:"1px solid #ff8a6533" }}>
                            ⚠ 고위험 {a.high_risk_count}
                          </span>
                        )}
                        <span style={{ fontSize:11, color:T.gold, fontWeight:700 }}>${a.total_cost_usd.toFixed(4)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {tab === "traces" && (
              <div style={{ padding:"12px 20px" }}>
                <div style={{ fontSize:10, color:T.textFaint, marginBottom:10 }}>
                  에이전트 발언 1건 = 1 Trace. "왜 이 답을 했는가" 추적.
                </div>
                {traces.map((t, i) => {
                  const isExpanded = expandedTrace === i;
                  return (
                    <div key={i} style={{ marginBottom:5, background:T.card2, borderRadius:7, border:`1px solid ${T.border}`, overflow:"hidden" }}>
                      <div onClick={() => setExpandedTrace(isExpanded ? null : i)}
                        style={{ display:"flex", alignItems:"center", gap:8, padding:"8px 12px", cursor:"pointer" }}>
                        <span style={{ fontSize:10, color:T.textFaint, minWidth:50 }}>R{t.round_num < 0 ? "간사" : t.round_num}</span>
                        <span style={{ fontSize:11, fontWeight:600, color:T.text, flex:1 }}>{t.agent_name}</span>
                        <span style={{ fontSize:9, padding:"1px 6px", background:`${RISK_COLOR[t.hallucination_risk] || "#7d8590"}18`, color:RISK_COLOR[t.hallucination_risk] || T.textFaint, borderRadius:8 }}>
                          위험 {t.hallucination_risk}
                        </span>
                        <span style={{ fontSize:9, color:t.retrieved_count > 0 ? T.green : T.textFaint }}>
                          RAG {t.retrieved_count > 0 ? `✓ ${t.retrieved_count}청크` : "없음"}
                        </span>
                        <span style={{ fontSize:9, color:T.textFaint }}>{t.retrieval_ms}ms</span>
                        <span style={{ fontSize:9, color:T.gold }}>${t.cost_usd.toFixed(5)}</span>
                        <span style={{ fontSize:11, color:T.textFaint }}>{isExpanded ? "▲" : "▼"}</span>
                      </div>

                      {isExpanded && (
                        <div style={{ padding:"0 12px 12px", borderTop:`1px solid ${T.border}` }}>
                          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginTop:10 }}>
                            <div style={{ padding:"8px 10px", background:T.card, borderRadius:6 }}>
                              <div style={{ fontSize:9, color:T.textFaint, marginBottom:4 }}>토큰 사용</div>
                              <div style={{ fontSize:11, color:T.text }}>입력 {t.input_tokens.toLocaleString()}</div>
                              <div style={{ fontSize:11, color:T.text }}>출력 {t.output_tokens.toLocaleString()}</div>
                              <div style={{ fontSize:9, color:T.gold, marginTop:2 }}>RAG 주입 ≈ {t.injected_tokens_est}tok</div>
                            </div>
                            <div style={{ padding:"8px 10px", background:T.card, borderRadius:6 }}>
                              <div style={{ fontSize:9, color:T.textFaint, marginBottom:4 }}>지연시간</div>
                              <div style={{ fontSize:11, color:T.text }}>검색 {t.retrieval_ms}ms</div>
                              <div style={{ fontSize:9, color:T.textFaint, marginTop:4 }}>쿼리: {t.query_text.slice(0,60)}...</div>
                            </div>
                          </div>

                          {t.chunk_summary.length > 0 && (
                            <div style={{ marginTop:8 }}>
                              <div style={{ fontSize:9, color:T.textFaint, marginBottom:5 }}>참조된 청크 ({t.chunk_summary.length}개)</div>
                              {t.chunk_summary.map((c: any, j: number) => (
                                <div key={j} style={{ display:"flex", gap:8, padding:"4px 8px", marginBottom:3, background:`${T.accent}08`, borderRadius:5, fontSize:9 }}>
                                  <span style={{ color:T.accentTxt }}>#{j+1}</span>
                                  <span style={{ color:T.textMid, flex:1 }}>{c.filename}</span>
                                  <span style={{ color:T.accentTxt }}>BM25 {Math.round(c.bm25_score*100)}%</span>
                                  <span style={{ color:T.textFaint }}>{c.chars}자</span>
                                </div>
                              ))}
                            </div>
                          )}

                          {t.rag_warning && (
                            <div style={{ marginTop:6, padding:"6px 10px", background:`${T.gold}0d`, borderRadius:5, fontSize:9, color:T.gold }}>
                              ⚠ {t.rag_warning}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── HistoryPanel ─────────────────────────────────────────────────────────────

function HistoryPanel({ onLoadSession, onLoadToCurrentChannel, activeChannelLabel, canAddChannel, onClose, agentMap, groupMeta }: {
  onLoadSession:(s:DebateSession)=>void;
  onLoadToCurrentChannel?:(s:DebateSession)=>void;
  activeChannelLabel?: string;
  canAddChannel?: boolean;
  onClose:()=>void;
  agentMap?: Record<number,Agent>;
  groupMeta?: AgentGroupMeta[];
}) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [list, setList] = useState<SessionMeta[]>([]);
  const [search, setSearch] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [dateFilter, setDateFilter] = useState<"all"|"today"|"week"|"month">("all");
  const [fullTextSearch, setFullTextSearch] = useState(false);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState("");
  const [allTags, setAllTags] = useState<string[]>([]);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [sessions, tags] = await Promise.all([
        fetchSessionsList(search, tagFilter, fullTextSearch),
        fetchAllTags()
      ]);
      setList(sessions);
      setAllTags(tags);
    } finally { setLoading(false); }
  }, [search, tagFilter, fullTextSearch]);
  useEffect(() => { load(); }, [load]);
  const open = async (id:string, toCurrent=false) => {
    try {
      const full = await fetchSessionFull(id);
      const s: DebateSession = { id:full.id, topic:full.topic, createdAt:full.created_at, rounds:(full.rounds||[]).map((r:any)=>({num:r.num,label:r.label,exchanges:(r.exchanges||[]).map((e:any)=>({agentId:e.agent_id,text:e.text,round:r.num,roundLabel:r.label}))})), secResponses:(full.sec_responses||[]).map((r:any)=>({agentId:r.agent_id,text:r.text})), phase:"done",currentRound:0,councilTotal:12,secTotal:7,thinkingAgentId:null };
      if (toCurrent && onLoadToCurrentChannel) { onLoadToCurrentChannel(s); }
      else { onLoadSession(s); }
      onClose();
    } catch(e:any){ alert(e.message); }
  };
  const doExp = async (id:string,t:"html"|"md"|"json") => { setExporting(`${id}-${t}`); try { if(t==="html") await exportHtml(id); else if(t==="md") await exportMd(id); else await exportJson(id); } catch(e:any){alert(e.message);} finally{setExporting("");} };
  const del = async (id:string) => { if(!confirm("삭제?"))return; try { await deleteSession(id); setList(p=>p.filter(s=>s.id!==id)); } catch(e:any){alert(e.message);} };
  return (
    <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:100, display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:12, width:"min(720px,95vw)", maxHeight:"82vh", display:"flex", flexDirection:"column" }}>
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
          <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>📋 토론 히스토리</span>
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="주제 검색..."
            style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, padding:"5px 10px", color:T.text, fontSize:12, fontFamily:"inherit", width:130 }} />
          <button onClick={() => setFullTextSearch(p => !p)}
            title="발언 내용 전체 검색"
            style={{ padding:"5px 9px", fontSize:10,
              background: fullTextSearch ? `${T.accentTxt}20` : T.card2,
              border:`1px solid ${fullTextSearch ? T.accentTxt+"44" : T.border2}`,
              borderRadius:6, color:fullTextSearch ? T.accentTxt : T.textGhost,
              cursor:"pointer" }}>
            {fullTextSearch ? "🔍전체" : "🔍주제"}
          </button>
          <select value={tagFilter} onChange={e=>setTagFilter(e.target.value)}
            style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, padding:"5px 8px", color:T.text, fontSize:12, fontFamily:"inherit" }}>
            <option value="">전체 태그</option>
            {allTags.map(t=><option key={t} value={t}>#{t}</option>)}
          </select>
          {groupMeta && groupMeta.length > 0 && (
            <select value={groupFilter} onChange={e=>setGroupFilter(e.target.value)}
              style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, padding:"5px 8px", color:T.text, fontSize:12, fontFamily:"inherit" }}>
              <option value="">전체 그룹</option>
              {groupMeta.map(g=><option key={g.key} value={g.key}>{g.emoji} {g.label}</option>)}
            </select>
          )}
          {/* 기간 필터 */}
          <div style={{ display:"flex", gap:3 }}>
            {(["all","today","week","month"] as const).map(d => {
              const labels = { all:"전체", today:"오늘", week:"7일", month:"30일" };
              return (
                <button key={d} onClick={() => setDateFilter(d)}
                  style={{ fontSize:9, padding:"3px 7px",
                    background: dateFilter===d ? `${T.accent}22` : T.card2,
                    border:`1px solid ${dateFilter===d ? T.accent+"55" : T.border2}`,
                    borderRadius:8, color: dateFilter===d ? T.accentTxt : T.textGhost,
                    cursor:"pointer" }}>
                  {labels[d]}
                </button>
              );
            })}
          </div>
          <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
        </div>
        <div style={{ overflowY:"auto", flex:1, padding:"10px 20px" }}>
          {loading ? <div style={{ textAlign:"center", padding:40, color:T.textFaint }}>⟳</div>
          : (() => {
            // 그룹 필터 적용
            const now = Date.now();
            const dateMs: Record<string, number> = {
              today: 24*60*60*1000,
              week:  7*24*60*60*1000,
              month: 30*24*60*60*1000,
            };
            const filtered = list.filter(s => {
              if (groupFilter && agentMap && s.participant_agent_ids) {
                if (!s.participant_agent_ids.some(id => agentMap[id]?.group === groupFilter)) return false;
              }
              if (dateFilter !== "all" && s.created_at) {
                const sessionMs = new Date(s.created_at).getTime();
                if (now - sessionMs > dateMs[dateFilter]) return false;
              }
              return true;
            });
            if (filtered.length === 0)
              return <div style={{ textAlign:"center", padding:40, color:T.textFaint, fontSize:12 }}>결과 없음</div>;
            return filtered.map(s => {
              // 참여 그룹 뱃지 계산
              const participantGroups = s.participant_agent_ids && agentMap
                ? [...new Set(s.participant_agent_ids.map(id => agentMap[id]?.group).filter(Boolean))]
                : [];
              return (
                <div key={s.id} style={{ padding:"11px 14px", marginBottom:6, background:T.card2, borderRadius:8, border:`1px solid ${T.border}` }}>
                  <div style={{ display:"flex", alignItems:"flex-start", gap:10 }}>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ color:T.text, fontSize:12, fontWeight:600, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", marginBottom:3 }}>{s.topic}</div>
                      <div style={{ color:T.textFaint, fontSize:10, display:"flex", gap:10, flexWrap:"wrap", marginBottom:4 }}>
                        <span>📅 {s.created_at}</span><span>⬡ {s.total_exchanges}</span><span>🔄 {s.round_count}R</span><span>✦ {s.sec_count}</span>
                      </div>
                      {/* 참여 그룹 뱃지 */}
                      {participantGroups.length > 0 && groupMeta && (
                        <div style={{ display:"flex", gap:4, flexWrap:"wrap", marginBottom:4 }}>
                          {participantGroups.map(gk => {
                            const gm = groupMeta.find(g => g.key === gk);
                            if (!gm) return null;
                            return (
                              <span key={gk} style={{ fontSize:9, padding:"1px 6px",
                                background:`${gm.color}18`, color:gm.color,
                                borderRadius:8, border:`1px solid ${gm.color}33` }}>
                                {gm.emoji} {gm.label}
                              </span>
                            );
                          })}
                        </div>
                      )}
                      {s.tags?.length > 0 && (
                        <div style={{ display:"flex", gap:4, flexWrap:"wrap" }}>
                          {s.tags.map(t=><span key={t} style={{ fontSize:9, padding:"1px 6px", background:`${T.accent}15`, color:T.accentTxt, borderRadius:8 }}>#{t}</span>)}
                        </div>
                      )}
                    </div>
                    <div style={{ display:"flex", gap:3, flexShrink:0, flexWrap:"wrap", justifyContent:"flex-end" }}>
                      {canAddChannel !== false && (
                        <button onClick={()=>open(s.id)} style={{ background:`${T.accent}18`, border:`1px solid ${T.accent}33`, borderRadius:5, padding:"3px 8px", color:T.accentTxt, fontSize:10, cursor:"pointer" }}>
                          ＋채널
                        </button>
                      )}
                      {onLoadToCurrentChannel && activeChannelLabel && (
                        <button onClick={()=>open(s.id, true)}
                          title={`[${activeChannelLabel}] 채널에 추가`}
                          style={{ background:"transparent", border:`1px solid ${T.border}`, borderRadius:5, padding:"3px 8px", color:T.textDim, fontSize:10, cursor:"pointer" }}>
                          → {activeChannelLabel.slice(0,8)}
                        </button>
                      )}
                      {(["html","md","json"] as const).map(t=><button key={t} onClick={()=>doExp(s.id,t)} disabled={exporting===`${s.id}-${t}`} style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:5, padding:"3px 7px", color:T.textDim, fontSize:10, cursor:"pointer" }}>{exporting===`${s.id}-${t}`?"⟳":t.toUpperCase()}</button>)}
                      <button onClick={()=>del(s.id)} style={{ background:"none", border:"1px solid #ef9a9a33", borderRadius:5, padding:"3px 7px", color:"#ef9a9a66", fontSize:10, cursor:"pointer" }}>🗑</button>
                    </div>
                  </div>
                </div>
              );
            });
          })()}
        </div>
      </div>
    </div>
  );
}

// ─── SessionPost ──────────────────────────────────────────────────────────────

function SessionPost({ session, agentMap, allTags, onDelete, onRetro, onPin, onVerdict, onQuoteTopic, onBookmark, bookmarks, searchQuery }: {
  session: DebateSession; agentMap: Record<number,Agent>;
  allTags: string[]; onDelete?: () => void; onRetro?: () => void;
  onPin?: () => void; onVerdict?: () => void;
  onQuoteTopic?: (text: string) => void;
  onBookmark?: (sessionId:string, agentId:number, roundNum:number, text:string, agentName:string) => void;
  bookmarks?: {sessionId:string;agentId:number;roundNum:number;text:string}[];
  searchQuery?: string;
}) {
  const { dark } = useTheme(); const T = dark ? DARK : LIGHT;
  const [secOpen, setSecOpen] = useState(true); const [exporting, setExporting] = useState("");
  const [speakerFilter, setSpeakerFilter] = useState<number | null>(null);
  const [showStats, setShowStats] = useState(false); const [stats, setStats] = useState<SessionStats|null>(null);
  const [tokenStats, setTokenStats] = useState<TokenStats|null>(null); const [showNote, setShowNote] = useState(false);
  const [showObs, setShowObs] = useState(false);
  const [showScoring, setShowScoring] = useState(false);
  const [showStance, setShowStance] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const [showKeywords, setShowKeywords] = useState(false);
  const [showTags, setShowTags] = useState(false); const [sessionTags, setSessionTags] = useState<string[]>(session.tags||[]);
  const [reactions, setReactions] = useState<Reactions>({});
  const roundColors = ["#4fc3f7","#81c784","#ff8a65","#ce93d8","#80cbc4","#ffcc02"];
  const totalEx = session.rounds.reduce((s,r)=>s+r.exchanges.length,0);
  const totalCost = session.rounds.flatMap(r=>r.exchanges).reduce((s,e)=>s+(e.costUsd||0),0);
  const isDone = session.phase==="done" && !session.id.startsWith("pending");
  const progress = Math.min(100, (totalEx / Math.max(session.councilTotal*(session.currentRound+1),1))*100);

  useEffect(() => {
    if (isDone && !session.id.startsWith("pending")) {
      getSessionTags(session.id).then(setSessionTags).catch(()=>{});
      fetchReactions(session.id).then(setReactions).catch(()=>{});
    }
  }, [session.id, isDone]);

  const openStats = async () => {
    if (!stats && isDone) { try { const [s,t] = await Promise.all([fetchSessionStats(session.id), fetchTokenStats(session.id)]); setStats(s); setTokenStats(t); } catch {} }
    setShowStats(true);
  };
  const doExport = async (type:"html"|"md"|"json") => { setExporting(type); try { if(type==="html") await exportHtml(session.id); else if(type==="md") await exportMd(session.id); else await exportJson(session.id); } catch(e:any){ alert(e.message); } finally { setExporting(""); } };

  return (
    <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:12, padding:"18px 20px", marginBottom:18 }}>
      {/* Header */}
      <div style={{ marginBottom:12 }}>
        <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:8 }}>
          <div style={{ width:32,height:32,borderRadius:"50%",background:`${T.accent}18`,border:`1.5px solid ${T.accent}44`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:14 }}>👤</div>
          <div style={{ flex:1 }}>
            <div style={{ color:T.text, fontWeight:600, fontSize:13 }}>You · {session.createdAt}</div>
            <div style={{ color:T.textFaint, fontSize:10, display:"flex", gap:8 }}>
              <span>{session.id.slice(0,8)}...</span>
              {totalCost > 0 && <span style={{ color:T.accentTxt+"88" }}>≈ {fmtCost(totalCost)}</span>}
            </div>
          </div>
          {isDone && (
            <div style={{ display:"flex", gap:3, flexWrap:"wrap" }}>
              <button onClick={openStats} style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:5, padding:"3px 8px", color:T.textDim, fontSize:10, cursor:"pointer" }}>📊</button>
              <button onClick={()=>setShowNote(true)} style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:5, padding:"3px 8px", color:T.textDim, fontSize:10, cursor:"pointer" }}>📝</button>
              <button onClick={()=>setShowTags(true)} style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:5, padding:"3px 8px", color:T.textDim, fontSize:10, cursor:"pointer" }}>🏷️</button>
              {isDone && (
                <button onClick={onRetro} title="AI 토론 회고 분석"
                  style={{ background:`${T.accent}15`, border:`1px solid ${T.accent}33`,
                    borderRadius:5, padding:"3px 8px", color:T.accentTxt, fontSize:10, cursor:"pointer" }}>
                  🔭
                </button>
              )}
              {isDone && (
                <button onClick={onVerdict} title="AI 최종 판정"
                  style={{ background:"#ffd54f18", border:"1px solid #ffd54f44",
                    borderRadius:5, padding:"3px 8px", color:"#ffd54f", fontSize:10, cursor:"pointer" }}>
                  🏆
                </button>
              )}
              {(["html","md","json"] as const).map(t=>(
                <button key={t} onClick={()=>doExport(t)} disabled={!!exporting} style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:5, padding:"3px 8px", color:T.textDim, fontSize:10, cursor:"pointer" }}>
                  {exporting===t?"⟳":t==="html"?"🌐":t==="md"?"📄":"📦"}
                </button>
              ))}
              {onPin && (
                <button onClick={onPin}
                  title={session.pinned ? "고정 해제" : "상단 고정"}
                  style={{ background: session.pinned ? "#ffcc0218" : "none",
                    border:`1px solid ${session.pinned ? "#ffcc0244" : T.border2}`,
                    borderRadius:5, padding:"3px 8px",
                    color: session.pinned ? "#ffcc02" : T.textGhost,
                    fontSize:10, cursor:"pointer" }}>
                  {session.pinned ? "📌" : "📎"}
                </button>
              )}
              {onDelete && <button onClick={()=>confirm("삭제?")&&onDelete()} style={{ background:"none", border:"1px solid #ef9a9a33", borderRadius:5, padding:"3px 8px", color:"#ef9a9a88", fontSize:10, cursor:"pointer" }}>🗑</button>}
              <button
                title="공유 링크 복사"
                onClick={async () => {
                  const url = `${window.location.origin}${window.location.pathname}?session=${session.id}`;
                  await navigator.clipboard.writeText(url);
                  alert("✓ 공유 링크가 클립보드에 복사되었습니다");
                }}
                style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:5,
                  padding:"3px 8px", color:T.textGhost, fontSize:10, cursor:"pointer" }}>
                🔗
              </button>
            </div>
          )}
        </div>
        <div style={{ color:T.text, fontSize:15, fontWeight:500, lineHeight:1.6, padding:"10px 14px", background:T.card2, borderRadius:8, borderLeft:`3px solid ${T.accent}` }}>
          {session.topic}
        </div>
        {sessionTags.length > 0 && (
          <div style={{ display:"flex", gap:5, flexWrap:"wrap", marginTop:6 }}>
            {sessionTags.map(t=><span key={t} style={{ fontSize:9, padding:"2px 8px", background:`${T.accent}15`, color:T.accentTxt, borderRadius:10, border:`1px solid ${T.accent}25` }}>#{t}</span>)}
          </div>
        )}
      </div>

      {/* Progress bar */}
      {session.phase !== "done" && (
        <div style={{ marginBottom:12 }}>
          <div style={{ padding:"6px 12px", background:T.card2, borderRadius:6, display:"flex", alignItems:"center", gap:8, marginBottom:4 }}>
            <span style={{ animation:"spin 1.2s linear infinite", display:"inline-block", fontSize:11, color:session.phase==="secretary"?T.gold:T.accentTxt }}>
              {session.phase==="secretary"?"✦":"⟳"}
            </span>
            <span style={{ fontSize:11, color:T.textDim, flex:1 }}>
              {session.phase==="initial" && `초기 입장 (${session.rounds[0]?.exchanges.length??0}/${session.councilTotal})`}
              {session.phase==="debate" && `${session.currentRound}라운드 진행 중...`}
              {session.phase==="secretary" && `간사단 처리 중... (${session.secResponses.length}/${session.secTotal})`}
            </span>
            <span style={{ fontSize:10, color:T.textFaint }}>{Math.round(progress)}%</span>
          </div>
          <div style={{ height:3, background:T.border, borderRadius:2, overflow:"hidden",
            display:"flex", gap:1 }}>
            {session.phase === "secretary" ? (
              <div style={{ height:"100%", width:"100%",
                background:`linear-gradient(90deg,${T.gold},${T.gold}88)`,
                animation:"pulse 1.5s ease infinite" }} />
            ) : (() => {
              const totalRounds = Math.max(session.rounds.length, 1);
              return session.rounds.map((r, ri) => {
                const isDone = r.exchanges.length > 0 && !session.rounds[ri]?.exchanges.some((e: any) => e.streaming);
                const isCurrent = session.currentRound === r.num;
                const color = r.label === "최종 평결" ? "#ffd54f" :
                  isCurrent ? T.accentTxt : isDone ? T.accentTxt+"88" : T.border;
                const w = isCurrent && session.councilTotal > 0
                  ? `${Math.min(100, r.exchanges.length / session.councilTotal * 100)}%` : "100%";
                return (
                  <div key={r.num} style={{ height:"100%",
                    flex:1, background:T.border+"33", borderRadius:1, overflow:"hidden" }}>
                    <div style={{ height:"100%", width: isDone ? "100%" : isCurrent ? w : "0%",
                      background:color, transition:"width .3s" }} />
                  </div>
                );
              });
            })()}
          </div>
        </div>
      )}

      {/* Rounds */}
      {/* 발언자 필터 (완료 세션에서만) */}
      {isDone && (() => {
        const allSpeakers = [...new Set(
          session.rounds.flatMap(r => r.exchanges.map(e => e.agentId))
        )].filter(id => agentMap[id] && agentMap[id].group !== "secretary");
        if (allSpeakers.length < 3) return null;
        return (
          <div style={{ display:"flex", gap:4, flexWrap:"wrap", marginBottom:8,
            padding:"6px 8px", background:T.card2, borderRadius:7,
            border:`1px solid ${T.border}` }}>
            <span style={{ fontSize:9, color:T.textGhost, alignSelf:"center" }}>
              👤 발언자:
            </span>
            <button onClick={() => setSpeakerFilter(null)}
              style={{ fontSize:9, padding:"2px 7px",
                background:speakerFilter===null?`${T.accentTxt}20`:T.card,
                border:`1px solid ${speakerFilter===null?T.accentTxt+"44":T.border}`,
                borderRadius:10, color:speakerFilter===null?T.accentTxt:T.textGhost,
                cursor:"pointer" }}>전체</button>
            {allSpeakers.map(id => {
              const a = agentMap[id];
              return (
                <button key={id} onClick={() => setSpeakerFilter(speakerFilter===id?null:id)}
                  style={{ fontSize:9, padding:"2px 7px",
                    background:speakerFilter===id?`${a.color}25`:T.card,
                    border:`1px solid ${speakerFilter===id?a.color+"55":T.border}`,
                    borderRadius:10, color:speakerFilter===id?a.color:T.textGhost,
                    cursor:"pointer", display:"flex", alignItems:"center", gap:3 }}>
                  <span>{a.emoji}</span>
                  <span>{(a as any).name_ko||a.name}</span>
                </button>
              );
            })}
          </div>
        );
      })()}

      {session.rounds.map((r, ri) => {
        const filteredRound = speakerFilter !== null
          ? { ...r, exchanges: r.exchanges.filter(e => e.agentId === speakerFilter) }
          : r;
        return !filteredRound.exchanges.length ? null : (
        <RoundSection key={r.num} round={filteredRound}
          color={r.label === "최종 평결" ? "#ffd54f" : roundColors[ri%roundColors.length]}
          agentMap={agentMap}
          sessionId={session.id} defaultOpen={ri===0||ri===session.rounds.length-1}
          searchQuery={searchQuery} reactions={reactions} onReactionsUpdate={setReactions} isDone={isDone}
          onQuoteTopic={onQuoteTopic}
          agentNames={Object.values(agentMap).map(a => ({
            name: a.name, nameKo: (a as any).name_ko, color: a.color
          }))}
          onBookmark={onBookmark ? (agentId, roundNum, text, agentName) =>
            onBookmark(session.id, agentId, roundNum, text, agentName) : undefined}
          bookmarks={bookmarks?.filter(b => b.sessionId===session.id)} />
        );
      })}

      {/* Secretary */}
      {session.secResponses.length > 0 && (
        <div style={{ borderTop:`1px solid ${T.border}`, paddingTop:10, marginTop:6 }}>
          <button onClick={()=>setSecOpen(!secOpen)} style={{ display:"flex", alignItems:"center", gap:8, width:"100%", background:"none", border:"none", cursor:"pointer", padding:"4px 0", marginBottom:secOpen?8:0 }}>
            <div style={{ width:3, height:14, background:T.gold, borderRadius:2 }} />
            <span style={{ fontSize:10, color:T.gold, fontWeight:700, letterSpacing:".07em" }}>✦ 최종 보고 ({session.secResponses.length})</span>
            <span style={{ marginLeft:"auto", fontSize:11, color:T.textFaint }}>{secOpen?"▲":"▼"}</span>
          </button>
          {secOpen && (
            <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
              {session.secResponses.map((resp, i) => {
                const a = agentMap[resp.agentId];
                return a ? <ExchangeCard key={i} exchange={resp} agent={a} sessionId={session.id} roundNum={-1}
                  searchQuery={searchQuery} reactions={reactions} onReactionsUpdate={setReactions} isDone={isDone} /> : null;
              })}
            </div>
          )}
        </div>
      )}

      {isDone && <div style={{ marginTop:10, paddingTop:8, borderTop:`1px solid ${T.border}`, display:"flex", gap:12, fontSize:10, color:T.textFaint, flexWrap:"wrap" }}>
        <span>⬡ {totalEx}회</span><span>✦ {session.secResponses.length}보고서</span><span>🔄 {session.rounds.length}R</span>
        {totalCost>0&&<span style={{ color:T.accentTxt+"88" }}>💰 {fmtCost(totalCost)}</span>}
        <span style={{ color:T.accentTxt+"66" }}>⎘ 복사 · 💾 MD · 📝 메모 · 🏷️ 태그 · 👍 리액션</span>
      </div>}

      {showStats && stats && <StatsPanel stats={stats} tokenStats={tokenStats} agentMap={agentMap} onClose={()=>setShowStats(false)} />}
      {showNote && <NotePanel sessionId={session.id} onClose={()=>setShowNote(false)} />}
      {showTags && <TagPanel sessionId={session.id} allTags={allTags} onClose={()=>{setShowTags(false);getSessionTags(session.id).then(setSessionTags).catch(()=>{});}} />}
      {showObs && <ObservabilityPanel sessionId={session.id} topic={session.topic} onClose={()=>setShowObs(false)} />}
      {showScoring && <ScoringPanel sessionId={session.id} topic={session.topic} onClose={()=>setShowScoring(false)} />}
      {showStance && <StancePanel sessionId={session.id} topic={session.topic} onClose={()=>setShowStance(false)} />}
      {showSummary && <SummaryPanel sessionId={session.id} topic={session.topic} onClose={()=>setShowSummary(false)} />}
      {showKeywords && <KeywordsPanel sessionId={session.id} topic={session.topic} onClose={()=>setShowKeywords(false)} />}
    </div>
  );
}

// ─── v5 Components ───────────────────────────────────────────────────────────

function SecModeTag({ mode, T }: { mode: string; T: any }) {
  const cfg: Record<string, [string, string]> = {
    frame:     ["🗣", "#7e57c2"],
    synthesize:["💡", "#26c6da"],
    moderate:  ["🤝", "#ef5350"],
    develop:   ["🌿", "#66bb6a"],
    summarize: ["📋", "#ffa726"],
    minutes:   ["📝", "#42a5f5"],
    report:    ["📊", "#ab47bc"],
  };
  const [emoji, color] = cfg[mode] || ["✦", T.accentTxt];
  return (
    <span style={{ fontSize:9, background:color+"22", color, border:`1px solid ${color}44`,
      borderRadius:3, padding:"1px 5px", marginLeft:4, fontWeight:600, letterSpacing:".05em" }}>
      {emoji} {mode}
    </span>
  );
}

function ParticipationEventBadge({ evt, T }: { evt: any; T: any }) {
  const cfg: Record<string, [string, string, string]> = {
    swap_in:  ["⬡↗", "#66bb6a", "투입"],
    swap_out: ["⬡↙", "#ef5350", "교체"],
    opt_in:   ["✦↗", "#26c6da", "초대"],
    opt_out:  ["✦↙", "#ffa726", "제외"],
  };
  const [icon, color, label] = cfg[evt.event_type] || ["●", "#7d8590", "이벤트"];
  return (
    <div style={{ display:"flex", alignItems:"center", gap:6, padding:"4px 10px",
      background:color+"11", borderLeft:`3px solid ${color}`, borderRadius:"0 4px 4px 0",
      margin:"3px 0", fontSize:11, animation:"fadeIn .3s ease" }}>
      <span style={{ color, fontWeight:700 }}>{icon}</span>
      <span style={{ color }}>{evt.agent_emoji} {evt.agent_name}</span>
      <span style={{ color, fontSize:9 }}>{label}</span>
      {evt.reason && <span style={{ color:T.textDim, fontSize:9 }}>{evt.reason}</span>}
    </div>
  );
}

function DigestBadge({ round, data, T }: { round: number; data: any; T: any }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ margin:"4px 0", borderRadius:6, overflow:"hidden",
      border:`1px solid ${T.gold}33`, background:T.gold+"0a" }}>
      <div onClick={() => setOpen(p=>!p)}
        style={{ display:"flex", alignItems:"center", gap:6, padding:"5px 10px",
          cursor:"pointer", fontSize:11, color:T.gold }}>
        <span>📦</span>
        <span style={{ fontWeight:600 }}>{round}라운드 압축</span>
        <span style={{ fontSize:9, color:T.textDim }}>
          {data.chars_saved > 0 ? `${(data.chars_saved/1000).toFixed(1)}K자 절감` : "압축 완료"}
        </span>
        <span style={{ marginLeft:"auto", fontSize:10 }}>{open ? "▲" : "▼"}</span>
      </div>
      {open && (
        <div style={{ padding:"6px 10px 8px", fontSize:11, color:T.textDim,
          whiteSpace:"pre-wrap", borderTop:`1px solid ${T.gold}22` }}>
          {data.digest}
        </div>
      )}
    </div>
  );
}


// ── InterruptedSessionsPanel — 중단 세션 복구 ─────────────────────────────────
function InterruptedSessionsPanel({
  sessions, agentMap, onResume, onDismiss, T, onClose,
}: {
  sessions: any[];
  agentMap: Record<number, any>;
  onResume: (s: any) => void;
  onDismiss: (sid: string) => void;
  T: any;
  onClose: () => void;
}) {
  return (
    <div style={{ position:"fixed", inset:0, background:"#000000bb", zIndex:350,
      display:"flex", alignItems:"center", justifyContent:"center" }}>
      <div style={{ background:T.card, border:`1px solid #ef535044`, borderRadius:14,
        width:"min(540px,95vw)", maxHeight:"80vh", display:"flex", flexDirection:"column",
        animation:"fadeIn .2s ease" }}>
        {/* Header */}
        <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`,
          display:"flex", alignItems:"center", gap:8 }}>
          <span style={{ fontSize:16 }}>↺</span>
          <span style={{ fontWeight:700, fontSize:13, color:"#ef9a9a" }}>
            중단된 토론 복구 ({sessions.length}개)
          </span>
          <span style={{ fontSize:10, color:T.textGhost, marginLeft:4 }}>
            비정상 종료된 세션을 이어서 진행합니다
          </span>
          <button onClick={onClose}
            style={{ marginLeft:"auto", background:"none", border:"none",
              color:T.textGhost, fontSize:14, cursor:"pointer" }}>✕</button>
        </div>

        {/* Sessions list */}
        <div style={{ flex:1, overflowY:"auto", padding:"12px 16px", display:"flex", flexDirection:"column", gap:8 }}>
          {sessions.map(s => {
            const completedRounds: number[] = s.completed_rounds || [];
            const totalRounds = s.config?.rounds || "?";
            const progress = `${completedRounds.length}/${totalRounds}라운드 완료`;
            return (
              <div key={s.session_id} style={{
                background:T.card2, border:`1px solid ${T.border}`,
                borderRadius:10, padding:"12px 14px", display:"flex",
                flexDirection:"column", gap:6, animation:"fadeIn .2s ease",
              }}>
                {/* Topic */}
                <div style={{ fontSize:12, fontWeight:700, color:T.text, lineClamp:2,
                  overflow:"hidden", display:"-webkit-box", WebkitLineClamp:2,
                  WebkitBoxOrient:"vertical" as any }}>
                  {s.topic}
                </div>
                {/* Meta */}
                <div style={{ display:"flex", flexWrap:"wrap", gap:6, alignItems:"center" }}>
                  <span style={{ fontSize:9, color:T.textFaint, background:T.border,
                    borderRadius:3, padding:"1px 6px" }}>{progress}</span>
                  <span style={{ fontSize:9, color:T.textGhost }}>
                    {s.created_at ? new Date(s.created_at).toLocaleString("ko-KR") : ""}
                  </span>
                  <span style={{ fontSize:9, color:"#ffa726", background:"#ffa72611",
                    border:"1px solid #ffa72633", borderRadius:3, padding:"1px 5px" }}>
                    {s.phase || "debate"}
                  </span>
                </div>
                {/* Actions */}
                <div style={{ display:"flex", gap:6, marginTop:2 }}>
                  <button onClick={()=>onResume(s)}
                    style={{ flex:1, background:"#ef535011", border:"1px solid #ef535033",
                      borderRadius:6, padding:"5px 10px", color:"#ef9a9a",
                      fontSize:10, cursor:"pointer", fontWeight:700 }}>
                    ↺ 이어서 진행
                  </button>
                  <button onClick={()=>onDismiss(s.session_id)}
                    style={{ background:T.card, border:`1px solid ${T.border}`,
                      borderRadius:6, padding:"5px 10px", color:T.textGhost,
                      fontSize:10, cursor:"pointer" }}>
                    무시
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div style={{ padding:"10px 16px", borderTop:`1px solid ${T.border}`,
          fontSize:9, color:T.textGhost }}>
          ※ 재개 시 중단 직전 라운드부터 자동으로 이어집니다. 히스토리는 DB에서 복원됩니다.
        </div>
      </div>
    </div>
  );
}

function BenchPanel({ benchIds, activeIds, agentMap, debateEvents, digestMap, T, onClose }:
  { benchIds: number[]; activeIds: number[]; agentMap: Record<number,any>;
    debateEvents: any[]; digestMap: Record<number,any>; T: any; onClose: ()=>void }) {
  return (
    <div style={{ position:"fixed", right:16, top:60, width:280, maxHeight:"80vh",
      background:T.sidebar, border:`1px solid ${T.border}`, borderRadius:10,
      boxShadow:"0 8px 32px #0008", zIndex:1100, display:"flex", flexDirection:"column",
      overflow:"hidden", animation:"fadeIn .2s ease" }}>
      <div style={{ display:"flex", alignItems:"center", padding:"10px 14px",
        borderBottom:`1px solid ${T.border}`, gap:8 }}>
        <span style={{ fontSize:13, fontWeight:700, color:T.text, flex:1 }}>🔄 참여 현황</span>
        <button onClick={onClose} style={{ background:"none", border:"none", color:T.textDim,
          cursor:"pointer", fontSize:14 }}>✕</button>
      </div>

      <div style={{ overflowY:"auto", padding:"8px 10px", flex:1 }}>
        {/* 활성 */}
        <div style={{ fontSize:9, color:T.textGhost, letterSpacing:".1em", marginBottom:5 }}>
          ⬡ 활성 COUNCIL ({activeIds.length})
        </div>
        <div style={{ display:"flex", flexWrap:"wrap", gap:4, marginBottom:10 }}>
          {activeIds.map(id => {
            const ag = agentMap[id];
            if (!ag) return null;
            return (
              <span key={id} style={{ fontSize:10, background:ag.color+"22",
                color:ag.color, border:`1px solid ${ag.color}44`,
                borderRadius:4, padding:"2px 7px" }}>
                {ag.emoji} {ag.name}
              </span>
            );
          })}
          {activeIds.length === 0 && <span style={{ color:T.textDim, fontSize:10 }}>없음</span>}
        </div>

        {/* 대기 */}
        <div style={{ fontSize:9, color:T.textGhost, letterSpacing:".1em", marginBottom:5 }}>
          ⏸ BENCH ({benchIds.length})
        </div>
        <div style={{ display:"flex", flexWrap:"wrap", gap:4, marginBottom:12 }}>
          {benchIds.map(id => {
            const ag = agentMap[id];
            if (!ag) return null;
            return (
              <span key={id} style={{ fontSize:10, background:T.card2,
                color:T.textDim, border:`1px solid ${T.border}`,
                borderRadius:4, padding:"2px 7px" }}>
                {ag.emoji} {ag.name}
              </span>
            );
          })}
          {benchIds.length === 0 && <span style={{ color:T.textDim, fontSize:10 }}>없음</span>}
        </div>

        {/* 참여 이벤트 로그 */}
        {debateEvents.length > 0 && (
          <>
            <div style={{ fontSize:9, color:T.textGhost, letterSpacing:".1em", marginBottom:5 }}>
              📋 참여 이벤트 로그
            </div>
            {debateEvents.slice(-15).reverse().map((evt, i) => (
              <ParticipationEventBadge key={i} evt={evt} T={T} />
            ))}
          </>
        )}

        {/* Digest 목록 */}
        {Object.keys(digestMap).length > 0 && (
          <>
            <div style={{ fontSize:9, color:T.textGhost, letterSpacing:".1em",
              margin:"10px 0 5px" }}>
              📦 라운드 DIGEST
            </div>
            {Object.entries(digestMap).map(([r, d]: [string, any]) => (
              <DigestBadge key={r} round={Number(r)} data={d} T={T} />
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function AdvancedDebateConfig({
  swapEveryN, setSwapEveryN,
  swapCount, setSwapCount,
  enableOpt, setEnableOpt,
  secFrame, setSecFrame,
  secInterject, setSecInterject,
  T, onClose, channelLabel,
}: any) {
  return (
    <div style={{ position:"fixed", left:"50%", top:"50%",
      transform:"translate(-50%,-50%)", width:400,
      background:T.sidebar, border:`1px solid ${T.border}`, borderRadius:12,
      boxShadow:"0 12px 48px #0009", zIndex:1200, padding:20,
      animation:"fadeIn .2s ease" }}>
      <div style={{ display:"flex", alignItems:"center", marginBottom:16 }}>
        <span style={{ flex:1, fontWeight:700, fontSize:13, color:T.text }}>
          ⚙️ 고급 토론 설정{channelLabel ? <span style={{ fontSize:10, color:"#ffa726", marginLeft:6 }}>[{channelLabel}]</span> : " (v9.1)"}
        </span>
        <button onClick={onClose} style={{ background:"none", border:"none",
          color:T.textDim, cursor:"pointer", fontSize:14 }}>✕</button>
      </div>

      <div style={{ display:"flex", flexDirection:"column", gap:12 }}>
        {/* Swap */}
        <div style={{ background:T.card2, borderRadius:8, padding:12,
          border:`1px solid ${T.border}` }}>
          <div style={{ fontSize:11, fontWeight:600, color:"#66bb6a", marginBottom:8 }}>
            🔄 SWAP IN/OUT
          </div>
          <label style={{ fontSize:11, color:T.textDim, display:"flex",
            alignItems:"center", justifyContent:"space-between", marginBottom:6 }}>
            <span>N라운드마다 교체 (0=비활성)</span>
            <input type="number" min={0} max={10} value={swapEveryN}
              onChange={e=>setSwapEveryN(+e.target.value)}
              style={{ width:50, background:T.bg, border:`1px solid ${T.border}`,
                color:T.text, borderRadius:4, padding:"2px 6px", textAlign:"center",
                fontFamily:"inherit" }} />
          </label>
          <label style={{ fontSize:11, color:T.textDim, display:"flex",
            alignItems:"center", justifyContent:"space-between" }}>
            <span>한 번에 교체 인원</span>
            <input type="number" min={1} max={4} value={swapCount}
              onChange={e=>setSwapCount(+e.target.value)}
              style={{ width:50, background:T.bg, border:`1px solid ${T.border}`,
                color:T.text, borderRadius:4, padding:"2px 6px", textAlign:"center",
                fontFamily:"inherit" }} />
          </label>
        </div>

        {/* Opt */}
        <div style={{ background:T.card2, borderRadius:8, padding:12,
          border:`1px solid ${T.border}` }}>
          <div style={{ fontSize:11, fontWeight:600, color:"#26c6da", marginBottom:8 }}>
            ✦ OPT IN/OUT
          </div>
          <label style={{ fontSize:11, color:T.textDim, display:"flex",
            alignItems:"center", justifyContent:"space-between" }}>
            <span>발전자 opt-in 초대 활성</span>
            <input type="checkbox" checked={enableOpt}
              onChange={e=>setEnableOpt(e.target.checked)}
              style={{ width:15, height:15, cursor:"pointer" }} />
          </label>
        </div>

        {/* Secretary */}
        <div style={{ background:T.card2, borderRadius:8, padding:12,
          border:`1px solid ${T.border}` }}>
          <div style={{ fontSize:11, fontWeight:600, color:"#ffa726", marginBottom:8 }}>
            ✦ 간사 동시 개입
          </div>
          <label style={{ fontSize:11, color:T.textDim, display:"flex",
            alignItems:"center", justifyContent:"space-between", marginBottom:6 }}>
            <span>🗣 토론 리더 라운드 프레이밍</span>
            <input type="checkbox" checked={secFrame}
              onChange={e=>setSecFrame(e.target.checked)}
              style={{ width:15, height:15, cursor:"pointer" }} />
          </label>
          <label style={{ fontSize:11, color:T.textDim, display:"flex",
            alignItems:"center", justifyContent:"space-between" }}>
            <span>🤝 중재자·발전자·정리자 개입</span>
            <input type="checkbox" checked={secInterject}
              onChange={e=>setSecInterject(e.target.checked)}
              style={{ width:15, height:15, cursor:"pointer" }} />
          </label>
        </div>

        <div style={{ fontSize:10, color:T.textGhost, padding:"4px 2px" }}>
          💡 간사를 secretary 목록에 추가해야 실제로 개입합니다.<br/>
          📦 컨텍스트 압축: 정리자 활성 시 Haiku로 라운드별 자동 압축
        </div>
      </div>
    </div>
  );
}

// ─── Main App ──────────────────────────────────────────────────────────────────

export default function App() {
  const [dark, setDark] = useState(true);
  // 모바일 사이드바 토글
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const check = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);
      if (mobile) setSidebarOpen(false);
    };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  const T = dark ? DARK : LIGHT;

  const [agents, setAgents] = useState<Agent[]>([]);
  const [customAgents, setCustomAgents] = useState<Agent[]>([]);
  const [agentGroups, setAgentGroups] = useState<AgentGroup[]>([]);
  // sessions → 채널별 ch.sessions 사용 (DebateChannel.sessions)
  const [channels, setChannels] = useState<DebateChannel[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string>("");
  const [interruptedSessions, setInterruptedSessions] = useState<any[]>([]);
  const [showInterrupted, setShowInterrupted] = useState(false);
  const [templates, setTemplates] = useState<DebateTemplate[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [agentsError, setAgentsError] = useState("");
  const [showPipeline, setShowPipeline] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  // [채널별 상태: DebateChannel.debateEvents/digestMap/roundMeta/activeAgentIds/benchAgentIds]
  const [showBench, setShowBench] = useState(false);
  // v5 고급 설정
  const [swapEveryN, setSwapEveryN] = useState(2);
  const [swapCount, setSwapCount] = useState(2);
  const [enableOpt, setEnableOpt] = useState(true);
  const [secFrame, setSecFrame] = useState(true);
  const [secInterject, setSecInterject] = useState(true);
  const [showAdvancedDebate, setShowAdvancedDebate] = useState(false);
  const [showCompare, setShowCompare] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{
    channelId: string; x: number; y: number;
  } | null>(null);
  const [ragEnabled, setRagEnabled] = useState(true);
  const [obsSession, setObsSession] = useState<{id:string;topic:string}|null>(null);

  const [topic, setTopic] = useState("");
  const [recentTopics, setRecentTopics] = useState<string[]>(() => {
    try { return JSON.parse(sessionStorage.getItem("council_recent_topics") || "[]"); }
    catch { return []; }
  });
  const [showRecentTopics, setShowRecentTopics] = useState(false);
  const [debateRounds, setDebateRounds] = useState(3);
  const [selCouncil, setSelCouncil] = useState<Set<number>>(() => {
    try {
      const saved = localStorage.getItem("council_sel_council");
      return saved ? new Set<number>(JSON.parse(saved)) : new Set<number>();
    } catch { return new Set<number>(); }
  });
  const [selSec, setSelSec] = useState<Set<number>>(() => {
    try {
      const saved = localStorage.getItem("council_sel_sec");
      return saved ? new Set<number>(JSON.parse(saved)) : new Set<number>();
    } catch { return new Set<number>(); }
  });

  // 선택 변경 시 localStorage 저장
  useEffect(() => {
    try { localStorage.setItem("council_sel_council", JSON.stringify([...selCouncil])); } catch {}
  }, [selCouncil]);
  useEffect(() => {
    try { localStorage.setItem("council_sel_sec", JSON.stringify([...selSec])); } catch {}
  }, [selSec]);
  const [agentGroupMeta, setAgentGroupMeta] = useState<AgentGroupMeta[]>([]);
  const [sidebarGroupTab, setSidebarGroupTab] = useState<string>("council");
  const [sidebarAgentSearch, setSidebarAgentSearch] = useState("");
  const [agentSortMode, setAgentSortMode] = useState<"default"|"name"|"role"|"fav">("default");
  const [recentAgentSearches, setRecentAgentSearches] = useState<string[]>(() => {
    try { return JSON.parse(sessionStorage.getItem("agent_recent_searches") || "[]"); } catch { return []; }
  });
  const [showSearchHistory, setShowSearchHistory] = useState(false);
  const [customGroups, setCustomGroups] = useState<CustomGroup[]>([]);
  const [showGroupManager, setShowGroupManager] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [linkInput, setLinkInput] = useState("");
  const [linkFetching, setLinkFetching] = useState(false);
  // posting/statusMsg → 채널별 관리 (DebateChannel.posting / .statusMsg)
  const [useStreaming, setUseStreaming] = useState(true);
  const [debateMode, setDebateMode] = useState<"free"|"oxford"|"socratic"|"panel">("free");

  const [presets, setPresets] = useState<PresetTopic[]>([]);
  const [showPresets, setShowPresets] = useState(false);
  const [presetCatFilter, setPresetCatFilter] = useState("");
  const [suggestedTopics, setSuggestedTopics] = useState<{topic:string;category:string;tension:string}[]>([]);
  const [suggestingTopics, setSuggestingTopics] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [autoSummaryOnDone, setAutoSummaryOnDone] = useState(true);
  const [bookmarks, setBookmarks] = useState<{sessionId:string;agentId:number;roundNum:number;text:string;agentName:string;ts:number}[]>(() => {
    try { return JSON.parse(localStorage.getItem("council_bookmarks") || "[]"); } catch { return []; }
  });
  const addBookmark = (sessionId:string, agentId:number, roundNum:number, text:string, agentName:string) => {
    setBookmarks(prev => {
      const exists = prev.some(b => b.sessionId===sessionId && b.agentId===agentId && b.roundNum===roundNum && b.text===text.slice(0,50));
      if (exists) return prev.filter(b => !(b.sessionId===sessionId && b.agentId===agentId && b.roundNum===roundNum && b.text.startsWith(text.slice(0,50))));
      const next = [...prev, { sessionId, agentId, roundNum, text, agentName, ts: Date.now() }].slice(-50);
      try { localStorage.setItem("council_bookmarks", JSON.stringify(next)); } catch {}
      return next;
    });
  };
  const [showBookmarks, setShowBookmarks] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [editingPersona, setEditingPersona] = useState<Agent | null>(null);
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [pendingGroupForNew, setPendingGroupForNew] = useState<string>("council");
  const [agentChatTarget, setAgentChatTarget] = useState<Agent | null>(null);
  const [agentDetailTarget, setAgentDetailTarget] = useState<Agent | null>(null);
  const [showKeyboardGuide, setShowKeyboardGuide] = useState(false);
  const [showGroupStats, setShowGroupStats] = useState(false);
  const [retroSession, setRetroSession] = useState<{id:string;topic:string}|null>(null);
  const [verdictSession, setVerdictSession] = useState<{id:string;topic:string}|null>(null);
  const [showLLMSettings, setShowLLMSettings] = useState(false);
  const [showWebhooks, setShowWebhooks] = useState(false);
  const [personaCompareAgents, setPersonaCompareAgents] = useState<Agent[]>([]);
  const [showCmdPalette, setShowCmdPalette] = useState(false);
  const [chatSessionCount, setChatSessionCount] = useState(0);
  const [favoriteAgentIds, setFavoriteAgentIds] = useState<Set<number>>(() => {
    try {
      const raw = localStorage.getItem("council_fav_agents");
      return new Set(raw ? JSON.parse(raw) : []);
    } catch { return new Set(); }
  });

  const toggleFavorite = (agentId: number) => {
    setFavoriteAgentIds(prev => {
      const n = new Set(prev);
      n.has(agentId) ? n.delete(agentId) : n.add(agentId);
      try { localStorage.setItem("council_fav_agents", JSON.stringify([...n])); } catch {}
      return n;
    });
  };
  const [editingCustom, setEditingCustom] = useState<Agent | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const wsRef = useRef<ReturnType<typeof createDebateWS> | null>(null);
  const wsRefs = useRef<Record<string, ReturnType<typeof createDebateWS>>>({});
  const feedRef = useRef<HTMLDivElement>(null);
  const feedBottomRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const MAX_CHANNELS = 4;
  const CHANNEL_COLORS = ["#5c6bc0","#00897b","#f57c00","#c62828"];
  const activeRealId = useRef("");

  // 빠른 에이전트 조합 프리셋
  const QUICK_COMBOS = [
    { label:"⚡ 3인 날카롭게", emoji:"⚡", ids:[1,2,3] },      // 분석가·낙관론자·비판자
    { label:"⚖️ 법정 토론",    emoji:"⚖️", ids:[20,21,22,23] }, // 판사·변호사·검사·피의자
    { label:"📚 학술 탐구",    emoji:"📚", ids:[32,33,34,35] }, // 기록전문가 그룹
    { label:"🌐 풀 카운슬",    emoji:"🌐", ids:[1,2,3,4,5,6,7,8,9,10,11,12] }, // Council 전원
    { label:"🏛️ 기관 토론",   emoji:"🏛️", ids:[36,37,38,39,40,41] }, // 관리기관 그룹
  ];

  const allAgents = useMemo(() => [...agents, ...customAgents], [agents, customAgents]);
  const councilAgents = allAgents.filter(a => a.group !== "secretary");
  const secAgents = allAgents.filter(a => a.group === "secretary");
  const agentMap = useMemo(() => Object.fromEntries(allAgents.map(a => [a.id, a])), [allAgents]);

  const loadAll = useCallback(async () => {
    try {
      const [base, custom, groups, tpls, tags, groupMeta, cGroups] = await Promise.all([
        fetchAgents(), fetchCustomAgents(), fetchAgentGroups(), fetchTemplates(), fetchAllTags(),
        fetchAgentGroupMeta(), fetchCustomGroups(),
      ]);
      setAgents(base);
      const mapped: Agent[] = custom.map((c:any) => ({ ...c, group: c.group_name||c.group, isCustom: true }));
      setCustomAgents(mapped);
      setAgentGroups(groups);
      setTemplates(tpls);
      setAllTags(tags);
      setCustomGroups(cGroups);
      // 저장된 채팅 세션 수 업데이트
      fetchChatSessions().then(d => setChatSessionCount((d.sessions||[]).length)).catch(()=>{});
      // builtin + custom 그룹 메타 병합
      const customMeta: AgentGroupMeta[] = cGroups.map(g => ({
        key: g.key, label: g.label, emoji: g.emoji,
        color: g.color, description: g.description,
      }));
      setAgentGroupMeta([...groupMeta, ...customMeta]);
      // secretary 제외 전체 기본 선택
      setSelCouncil(new Set([
        ...base.filter((a:Agent) => a.group !== "secretary").map((a:Agent) => a.id),
        ...mapped.filter(c => c.group !== "secretary").map(c => c.id),
      ]));
      setSelSec(new Set(base.filter((a:Agent) => a.group === "secretary").map((a:Agent) => a.id)));
      // 중단된 세션 목록 로드
      try {
        const intr = await fetchInterruptedSessions();
        setInterruptedSessions(intr.sessions || []);
        if ((intr.sessions || []).length > 0) setShowInterrupted(true);
      } catch { /* 선택 기능 */ }
    } catch { setAgentsError("백엔드 서버 연결 실패 — python main.py 실행 필요"); }
  }, []);

  useEffect(() => {
    loadAll();
    fetchPresets().then(setPresets).catch(()=>{});
    Notification.requestPermission?.();
    // URL ?session=ID 파라미터로 특정 세션 자동 로드
    const urlParams = new URLSearchParams(window.location.search);
    const sharedSessionId = urlParams.get("session");
    if (sharedSessionId) {
      fetchSessionFull(sharedSessionId).then(full => {
        const s: DebateSession = {
          id: full.id, topic: full.topic, createdAt: full.created_at,
          rounds: (full.rounds||[]).map((r:any) => ({
            num: r.num, label: r.label,
            exchanges: (r.exchanges||[]).map((e:any) => ({
              agentId: e.agent_id, text: e.text, round: r.num, roundLabel: r.label
            }))
          })),
          secResponses: (full.sec_responses||[]).map((r:any) => ({ agentId: r.agent_id, text: r.text })),
          phase: "done", currentRound: 0, councilTotal: 12, secTotal: 7, thinkingAgentId: null
        };
        const newChId = `ch-shared-${Date.now()}`;
        setChannels(p => [...p, {
          id: newChId, label: `공유: ${full.topic.slice(0,18)}`,
          topic: full.topic, sessions: [s], posting: false, statusMsg: "✓ 공유 세션 로드됨",
          color: "#9c27b0", activeAgentIds: [], benchAgentIds: [],
          debateEvents: [], digestMap: {}, roundMeta: {}, searchQuery: "",
          config: {
            rounds:3, swapEveryN:2, swapCount:1, enableOpt:true,
            secFrame:true, secInterject:true, useStreaming:true, ragEnabled:false, debateRounds:3
          }
        } as DebateChannel]);
        setActiveChannelId(newChId);
        // URL 파라미터 제거
        window.history.replaceState({}, "", window.location.pathname);
      }).catch(() => {});
    }
  }, [loadAll]);

  // 채널 전환 시 topic 입력창 + 에이전트 선택 동기화
  useEffect(() => {
    const ch = channels.find(c => c.id === activeChannelId);
    if (!ch) return;
    // topic 복원 (아직 토론 시작 전 채널만)
    if (ch.topic && ch.sessions.length === 0 && !ch.posting) {
      setTopic(ch.topic);
    }
    // 에이전트 선택 복원 (저장된 선택이 있으면 항상 복원)
    if (ch.config.savedCouncilIds && ch.config.savedCouncilIds.length > 0) {
      setSelCouncil(new Set(ch.config.savedCouncilIds));
    }
    if (ch.config.savedSecIds !== undefined) {
      setSelSec(new Set(ch.config.savedSecIds));
    }
    // 라운드 수 복원
    if (ch.config.rounds && ch.config.rounds !== debateRounds) {
      setDebateRounds(ch.config.rounds);
    }
  }, [activeChannelId]); // eslint-disable-line

  // 에이전트 선택 변경 시 현재 채널에 자동 저장
  useEffect(() => {
    if (!activeChannelId) return;
    updateChannel(activeChannelId, c => ({
      ...c,
      config: {
        ...c.config,
        savedCouncilIds: [...selCouncil],
        savedSecIds: [...selSec],
      }
    }));
  }, [selCouncil, selSec]); // eslint-disable-line

  const applyGroup = (g: AgentGroup) => {
    setSelCouncil(new Set(g.council_ids));
    setSelSec(new Set(g.secretary_ids));
  };

  const handleDeleteAgent = async (agent: Agent) => {
    if (!confirm(`"${agent.name}" 에이전트를 삭제하시겠습니까?`)) return;
    try {
      await deleteCustomAgent(agent.id);
      await loadAll();
      // 선택에서도 제거
      setSelCouncil(p => { const n = new Set(p); n.delete(agent.id); return n; });
      setSelSec(p => { const n = new Set(p); n.delete(agent.id); return n; });
    } catch (e: any) { alert(e.message); }
  };

  const handleCloneAgent = (agent: Agent) => {
    // 복제: 이름에 "(복사)" 붙여서 편집 모달 열기
    const cloned: Agent = {
      ...agent,
      id: -1,  // 새 에이전트 표시
      name: agent.name + " (복사)",
      handle: "",
      isCustom: true,
    };
    setEditingCustom(cloned as Agent & { id: number } as any);
    setPendingGroupForNew(agent.group);
    setShowCustomModal(true);
  };

  const loadTemplate = (t: DebateTemplate) => {
    setSelCouncil(new Set(t.council_ids));
    setSelSec(new Set(t.secretary_ids));
    setDebateRounds(t.rounds);
    setUseStreaming(t.streaming);
  };

  const saveCurrentAsTemplate = async (name: string, desc: string) => {
    try {
      const tpl = await createTemplate({ name, description: desc, council_ids: [...selCouncil], secretary_ids: [...selSec], rounds: debateRounds, streaming: useStreaming, tags: [] });
      setTemplates(p => [tpl, ...p]);
    } catch(e:any){ alert(e.message); }
  };

  const delTemplate = async (id: string) => {
    try { await deleteTemplate(id); setTemplates(p => p.filter(t => t.id !== id)); } catch(e:any){ alert(e.message); }
  };

  const handleFileUpload = async (files: FileList | null) => {
    if (!files) return;
    for (const f of Array.from(files)) {
      try { const att = await uploadFile(f); setAttachments(p => [...p, att]); }
      catch { alert(`업로드 실패: ${f.name}`); }
    }
  };

  const handleAddLink = async () => {
    const url = linkInput.trim(); if (!url) return;
    setLinkFetching(true);
    try { const att = await fetchLink(url); setAttachments(p => [...p, att]); setLinkInput(""); }
    catch(e:any){ alert(e.message); } finally { setLinkFetching(false); }
  };

  // ─── 채널 생성 헬퍼 ────────────────────────────────────────────────────────
  const defaultChannelConfig = (): DebateChannelConfig => ({
    rounds: debateRounds,
    swapEveryN, swapCount, enableOpt, secFrame, secInterject,
    useStreaming, ragEnabled,
    debateRounds,
  });

  const newChannel = (label: string, topic: string, cfg?: Partial<DebateChannelConfig>): DebateChannel => ({
    id: `ch-${Date.now()}-${Math.random().toString(36).slice(2,6)}`,  // nextsast:ignore KR-GOV-KISA-2-09-RAND-001, ULTRA-CRYPTO-006 — 로컬 채팅 채널의 임시 화면 id(보안 토큰 아님)
    label: label.slice(0, 20) || "새 토론",
    topic,
    sessions: [],
    posting: false,
    statusMsg: "",
    activeAgentIds: [],
    benchAgentIds: [],
    debateEvents: [],
    digestMap: {},
    roundMeta: {},
    config: { ...defaultChannelConfig(), ...(cfg || {}) },
    searchQuery: "",
    color: CHANNEL_COLORS[channels.length % CHANNEL_COLORS.length],
  });

  const getActiveChannel = (): DebateChannel | undefined =>
    channels.find(c => c.id === activeChannelId);

  const updateChannel = (channelId: string, updater: (c: DebateChannel) => DebateChannel) => {
    setChannels(prev => prev.map(c => c.id === channelId ? updater(c) : c));
  };

  // ─── 채널 추가 ─────────────────────────────────────────────────────────────
  const addChannel = (topicLabel?: string) => {
    if (channels.length >= MAX_CHANNELS) {
      alert(`최대 ${MAX_CHANNELS}개 채널까지 동시 운영 가능합니다.`);
      return;
    }
    const ch = newChannel(topicLabel || "새 토론", topicLabel || "");
    setChannels(prev => [...prev, ch]);
    setActiveChannelId(ch.id);
  };

  const removeChannel = (channelId: string) => {
    wsRefs.current[channelId]?.close();
    delete wsRefs.current[channelId];
    setChannels(prev => {
      const next = prev.filter(c => c.id !== channelId);
      if (activeChannelId === channelId) {
        setActiveChannelId(next[next.length - 1]?.id || "");
      }
      return next;
    });
  };

  // 키보드 단축키
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      // ? 키 — 단축키 가이드 토글 (입력 중 제외)
      if (e.key === "?" && tag !== "INPUT" && tag !== "TEXTAREA") {
        setShowKeyboardGuide(p => !p);
        return;
      }
      // Escape — 모달 닫기 (순서대로)
      if (e.key === "Escape") {
        if (showKeyboardGuide) { setShowKeyboardGuide(false); return; }
        if (agentDetailTarget) { setAgentDetailTarget(null); return; }
        if (agentChatTarget) { setAgentChatTarget(null); return; }
        if (showGroupManager) { setShowGroupManager(false); return; }
        if (showCustomModal) { setShowCustomModal(false); return; }
      }
      // Ctrl+K — 커맨드 팔레트
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        setShowCmdPalette(p => !p);
        return;
      }
      if (tag === "INPUT" || tag === "TEXTAREA") return; // 입력 중 단축키 무시
      // Ctrl+T — 새 채널 추가
      if ((e.ctrlKey || e.metaKey) && e.key === "t" && !e.shiftKey) {
        e.preventDefault();
        if (channels.length < MAX_CHANNELS) addChannel();
      }
      // Ctrl+W — 현재 채널 닫기
      if ((e.ctrlKey || e.metaKey) && e.key === "w") {
        e.preventDefault();
        if (channels.length > 1 && activeChannelId) removeChannel(activeChannelId);
      }
      // Ctrl+← / Ctrl+→ — 채널 이동
      if ((e.ctrlKey || e.metaKey) && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        const idx = channels.findIndex(c => c.id === activeChannelId);
        if (idx < 0) return;
        const next = e.key === "ArrowRight"
          ? channels[(idx + 1) % channels.length]
          : channels[(idx - 1 + channels.length) % channels.length];
        setActiveChannelId(next.id);
      }
      // Ctrl+1~4 — 채널 번호로 직접 이동
      if ((e.ctrlKey || e.metaKey) && ["1","2","3","4"].includes(e.key)) {
        const n = +e.key - 1;
        if (channels[n]) { e.preventDefault(); setActiveChannelId(channels[n].id); }
      }
      // Ctrl+Enter — 토론 시작 (주제가 있을 때)
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        const ch = channels.find(c => c.id === activeChannelId) || channels[0];
        if (ch && topic.trim() && !ch.posting) {
          broadcastToChannel(ch.id);
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [channels, activeChannelId, topic, showKeyboardGuide, agentDetailTarget, agentChatTarget, showGroupManager, showCustomModal]); // eslint-disable-line

  // ─── 세션 재개 ─────────────────────────────────────────────────────────────
  const resumeSession = async (interrupted: any) => {
    if (channels.length >= MAX_CHANNELS) {
      alert(`최대 ${MAX_CHANNELS}개 채널까지 가능합니다.`);
      return;
    }
    const ch = newChannel(`↺ ${interrupted.topic}`, interrupted.topic);
    ch.interrupted = true;
    ch.resumeSessionId = interrupted.session_id;
    setChannels(prev => [...prev, ch]);
    setActiveChannelId(ch.id);
    setShowInterrupted(false);
    // 재개 즉시 시작
    setTimeout(() => broadcastToChannel(ch.id, interrupted.config || {
      topic: interrupted.topic,
      council_ids: [...selCouncil],
      secretary_ids: [...selSec],
      rounds: 3,
      streaming: true,
    }, true, interrupted.session_id), 100);
  };

  // ─── 채널로 토론 시작 (신규/재개 공통) ────────────────────────────────────
  const broadcastToChannel = async (
    channelId: string,
    overrideConfig?: any,
    isResume: boolean = false,
    resumeSessionId?: string,
  ) => {
    const ch = channels.find(c => c.id === channelId);
    if (!ch) return;
    if (ch.posting) return;

    const topicStr = overrideConfig?.topic || ch.topic || topic.trim();
    if (!topicStr || !allAgents.length) return;

    // 최근 주제 저장 (최대 10개, 중복 제거)
    if (topicStr.length > 3) {
      setRecentTopics(prev => {
        const next = [topicStr, ...prev.filter(t => t !== topicStr)].slice(0, 10);
        try { sessionStorage.setItem("council_recent_topics", JSON.stringify(next)); } catch {}
        return next;
      });
    }

    const tempId = `pending-${Date.now()}`;
    const newSess: DebateSession = {
      id: tempId, topic: topicStr,
      createdAt: new Date().toLocaleString("ko-KR"),
      rounds: [], secResponses: [], phase: "initial",
      currentRound: 0, councilTotal: selCouncil.size, secTotal: selSec.size,
      thinkingAgentId: null,
    };

    updateChannel(channelId, c => ({
      ...c, posting: true, statusMsg: "소집 중...",
      sessions: [newSess, ...c.sessions],
      activeAgentIds: [], benchAgentIds: [], debateEvents: [],
      digestMap: {}, roundMeta: {},
    }));

    // 토론 시작 시 현재 에이전트 선택을 채널 config에 저장 (채널 전환 복원용)
    updateChannel(channelId, c => ({
      ...c,
      config: {
        ...c.config,
        savedCouncilIds: [...selCouncil],
        savedSecIds: [...selSec],
      }
    }));

    // 채널별 설정 우선 적용 (전역 설정 fallback)
    const chCfg = ch.config || {};
    const cfg = overrideConfig || {
      topic: topicStr,
      rounds: chCfg.rounds ?? debateRounds,
      council_ids: [...selCouncil], secretary_ids: [...selSec],
      attachments,
      streaming: chCfg.useStreaming ?? useStreaming,
      rag_enabled: chCfg.ragEnabled ?? ragEnabled,
      council_pool: [...selCouncil],
      max_active: Math.min(6, selCouncil.size),
      swap_every_n: chCfg.swapEveryN ?? swapEveryN,
      swap_count: chCfg.swapCount ?? swapCount,
      enable_opt: chCfg.enableOpt ?? enableOpt,
      sec_frame: chCfg.secFrame ?? secFrame,
      sec_interject: chCfg.secInterject ?? secInterject,
      debate_mode: debateMode,
    };

    if (isResume && resumeSessionId) {
      cfg.resume = true;
      cfg.session_id = resumeSessionId;
    }

    const activeRef = { realId: "" };

    // 토론 시작 시 피드 하단으로 스크롤
    setAutoScroll(true);
    setTimeout(() => feedBottomRef.current?.scrollIntoView({ behavior: "smooth" }), 300);

    wsRefs.current[channelId] = createDebateWS(cfg, {
      onSessionStart: (id, meta) => {
        activeRef.realId = id;
        updateChannel(channelId, c => ({
          ...c, statusMsg: "Council 소집 중...",
          sessions: c.sessions.map(s => s.id === tempId ? { ...s, id } : s),
          activeAgentIds: meta.active_agents?.map((a:any) => a.id) || [],
          benchAgentIds: meta.bench_agents?.map((a:any) => a.id) || [],
          debateEvents: [], digestMap: {}, roundMeta: {},
        }));
      },
      onAgentThinking: (agentId) => {
        updateChannel(channelId, c => ({
          ...c, statusMsg: `${agentMap[agentId]?.name ?? agentId} 응답 중...`,
        }));
      },
      onExchange: (agentId, round, label, text, inp, out) => {
        const ex: Exchange = { agentId, text, round, roundLabel: label,
          inputTokens: inp, outputTokens: out, costUsd: inp*3/1e6+out*15/1e6 };
        updateChannel(channelId, c => ({
          ...c, sessions: c.sessions.map(s => {
            if (s.id !== activeRef.realId && s.id !== tempId) return s;
            const rs = [...s.rounds]; const ri = rs.findIndex(r => r.num === round);
            if (ri >= 0) rs[ri] = { ...rs[ri], exchanges: [...rs[ri].exchanges, ex] };
            else rs.push({ num: round, label, exchanges: [ex] });
            return { ...s, rounds: rs, phase: round===0?"initial":"debate", currentRound: round };
          }),
        }));
      },
      onExchangeStart: (agentId, round, label, isSec, secMode) => {
        const ag = agentMap[agentId];
        const modeLabel = secMode ? ` [${secMode}]` : "";
        updateChannel(channelId, c => ({ ...c, statusMsg: `${ag?.emoji||""} ${ag?.name??agentId}${modeLabel} ● 생성 중...` }));
        const ex: Exchange = { agentId, text: "", round, roundLabel: label, streaming: true, secMode };
        updateChannel(channelId, c => ({
          ...c, sessions: c.sessions.map(s => {
            if (s.id !== activeRef.realId && s.id !== tempId) return s;
            if (isSec) return { ...s, secResponses: [...s.secResponses, { agentId, text: "", streaming: true, secMode }], phase: "secretary" };
            const rs = [...s.rounds]; const ri = rs.findIndex(r => r.num === round);
            if (ri >= 0) rs[ri] = { ...rs[ri], exchanges: [...rs[ri].exchanges, ex] };
            else rs.push({ num: round, label, exchanges: [ex] });
            return { ...s, rounds: rs, phase: round===0?"initial":"debate", currentRound: round };
          }),
        }));
      },
      onExchangeChunk: (agentId, round, text, _secMode) => {
        updateChannel(channelId, c => ({
          ...c, sessions: c.sessions.map(s => {
            if (s.id !== activeRef.realId && s.id !== tempId) return s;
            const si = s.secResponses.findLastIndex(r => r.agentId === agentId && r.streaming);
            if (si >= 0) { const sec = [...s.secResponses]; sec[si] = { ...sec[si], text: sec[si].text + text }; return { ...s, secResponses: sec }; }
            const rs = [...s.rounds]; const ri = rs.findIndex(r => r.num === round); if (ri < 0) return s;
            const exs = [...rs[ri].exchanges]; const ei = exs.findLastIndex(e => e.agentId === agentId && e.streaming); if (ei < 0) return s;
            exs[ei] = { ...exs[ei], text: exs[ei].text + text }; rs[ri] = { ...rs[ri], exchanges: exs }; return { ...s, rounds: rs };
          }),
        }));
        // 자동 스크롤
        if (autoScroll) {
          requestAnimationFrame(() => {
            feedBottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
          });
        }
      },
      onExchangeEnd: (agentId, round, label, fullText, isSec, inp, out, cost, secMode, provider, model, ts) => {
        updateChannel(channelId, c => ({
          ...c, sessions: c.sessions.map(s => {
            if (s.id !== activeRef.realId && s.id !== tempId) return s;
            if (isSec) { const sec = [...s.secResponses]; const i = sec.findLastIndex(r => r.agentId === agentId && r.streaming); if (i >= 0) sec[i] = { agentId, text: fullText, secMode }; return { ...s, secResponses: sec }; }
            const rs = [...s.rounds]; const ri = rs.findIndex(r => r.num === round); if (ri < 0) return s;
            const exs = [...rs[ri].exchanges]; const ei = exs.findLastIndex(e => e.agentId === agentId && e.streaming); if (ei < 0) return s;
            exs[ei] = { agentId, text: fullText, round, roundLabel: label, inputTokens: inp, outputTokens: out, costUsd: cost, secMode, provider, model, ts };
            rs[ri] = { ...rs[ri], exchanges: exs }; return { ...s, rounds: rs };
          }),
        }));
      },
      onSecretary: (agentId, text) => {
        updateChannel(channelId, c => ({
          ...c, sessions: c.sessions.map(s =>
            (s.id !== activeRef.realId && s.id !== tempId) ? s :
            { ...s, secResponses: [...s.secResponses, { agentId, text }], phase: "secretary" }
          ),
        }));
      },
      onDone: (id) => {
        updateChannel(channelId, c => ({
          ...c, posting: false, statusMsg: "✓ 완료",
          sessions: c.sessions.map(s => (s.id===id||s.id===tempId) ? { ...s, id, phase:"done" } : s),
        }));
        activeRef.realId = ""; playDone();
        // 채널 레이블 업데이트
        updateChannel(channelId, c => ({ ...c, label: (c.topic || topicStr).slice(0, 22) }));
        // 중단 목록에서 제거
        setInterruptedSessions(p => p.filter(s => s.session_id !== resumeSessionId));
        // 자동 요약 생성
        const realId = id || tempId;
        if (autoSummaryOnDone && realId) {
          setTimeout(() => {
            summarizeSession(realId).catch(() => {});
          }, 1500);
        }
        // 다음 토론 주제 자동 제안 (상태바에 표시)
        if (topicStr.trim()) {
          suggestTopics({ context: topicStr, count: 3 }).then(res => {
            const suggestions = res?.topics;
            if (suggestions?.length) {
              updateChannel(channelId, c => ({
                ...c, suggestedTopics: suggestions.map((s) => s.topic),
              }));
            }
          }).catch(() => {});
        }
      },
      onError: (msg) => {
        updateChannel(channelId, c => ({ ...c, posting: false, statusMsg: `오류: ${msg}` }));
      },
      onReconnect: (n) => {
        updateChannel(channelId, c => ({ ...c, statusMsg: `재연결 중... (${n}/3)` }));
      },
      onParticipation: (evt) => {
        updateChannel(channelId, c => {
          const debateEvents = [...c.debateEvents, { ...evt, ts: Date.now() }];
          let activeAgentIds = [...c.activeAgentIds];
          let benchAgentIds  = [...c.benchAgentIds];
          if (evt.event_type === "swap_in" || evt.event_type === "opt_in") {
            if (!activeAgentIds.includes(evt.agent_id)) activeAgentIds.push(evt.agent_id);
            benchAgentIds = benchAgentIds.filter(id => id !== evt.agent_id);
          } else {
            if (!benchAgentIds.includes(evt.agent_id)) benchAgentIds.push(evt.agent_id);
            activeAgentIds = activeAgentIds.filter(id => id !== evt.agent_id);
          }
          return { ...c, debateEvents, activeAgentIds, benchAgentIds };
        });
      },
      onDigestUpdate: (round, digest, charsSaved) => {
        updateChannel(channelId, c => ({
          ...c, digestMap: { ...c.digestMap, [round]: { digest, chars_saved: charsSaved } },
        }));
      },
      onThinkingProgress: (evt) => {
        const elapsedSec = ((evt.elapsed_ms || 0) / 1000).toFixed(1);
        const doneN  = evt.done_n  ?? 0;
        const totalN = evt.total_n ?? 0;
        const waiting = (evt.waiting_agents as string[] | undefined)?.join(", ") || "";
        const barFilled = totalN > 0 ? Math.round((doneN / totalN) * 8) : 0;
        const bar = "█".repeat(barFilled) + "░".repeat(8 - barFilled);
        const statusMsg = totalN > 1
          ? `⚡ 병렬 생성 중 [${bar}] ${doneN}/${totalN}  ${elapsedSec}s${waiting ? `  대기: ${waiting}` : ""}`
          : `⏳ 응답 생성 중...  ${elapsedSec}s`;
        updateChannel(channelId, c => ({ ...c, statusMsg }));
      },
      onParallelDone: (evt) => {
        const totalMs = evt.total_ms ?? 0;
        const n = evt.n ?? 0;
        updateChannel(channelId, c => ({
          ...c, statusMsg: `✓ ${n}명 병렬완료  ${(totalMs/1000).toFixed(1)}s`,
        }));
      },
      onRoundEvent: (evt) => {
        updateChannel(channelId, c => {
          const roundMeta = {
            ...c.roundMeta,
            [evt.round]: {
              ...(c.roundMeta[evt.round] || {}),
              label: evt.round_label, phase: evt.event,
              active: evt.active_agents || c.roundMeta[evt.round]?.active || [],
              bench: evt.bench_agents || c.roundMeta[evt.round]?.bench || [],
              exchange_count: evt.exchange_count || 0,
              estimated_tokens: evt.estimated_tokens || 0,
            },
          };
          let activeAgentIds = c.activeAgentIds;
          let benchAgentIds  = c.benchAgentIds;
          if (evt.event === "swap_complete") {
            activeAgentIds = evt.active_agents?.map((a:any) => a.id) || activeAgentIds;
            benchAgentIds  = evt.bench_agents?.map((a:any) => a.id) || benchAgentIds;
          }
          return { ...c, roundMeta, activeAgentIds, benchAgentIds };
        });
      },
    });
  };

  // ─── 기존 broadcast → 현재 채널에 위임 ────────────────────────────────────
  const broadcast = async () => {
    if (!topic.trim() || !allAgents.length) return;
    // 채널이 없으면 자동 생성
    if (channels.length === 0) {
      const ch = newChannel(topic.trim(), topic.trim());
      setChannels([ch]);
      setActiveChannelId(ch.id);
      setTopic(""); setAttachments([]);
      setTimeout(() => broadcastToChannel(ch.id), 50);
      return;
    }
    // 현재 채널이 있으면 현재 채널 topic 업데이트 후 시작
    const chId = activeChannelId || channels[0]?.id;
    if (!chId) return;
    updateChannel(chId, c => ({ ...c, topic: topic.trim(), label: topic.trim().slice(0,20) }));
    setTopic(""); setAttachments([]);
    broadcastToChannel(chId);
  };;

  const totalEst = (debateRounds+1)*selCouncil.size;
  // 전역 프로바이더 설정 기반 예상 비용 (없으면 Claude Sonnet 기본값)
  const [globalLLMSetting, setGlobalLLMSetting] = useState<{provider:string;model:string} | null>(null);
  useEffect(() => {
    resolveLLM().then(d => setGlobalLLMSetting(d)).catch(()=>{});
  }, [showLLMSettings]); // LLM 설정 변경 후 재계산

  const COST_PPM: Record<string, [number,number]> = {
    // [input$/M, output$/M]
    "claude-sonnet-4-20250514": [3.0, 15.0],
    "claude-haiku-4-5-20251001": [0.8, 4.0],
    "claude-opus-4-6": [15.0, 75.0],
    "gpt-4o": [2.5, 10.0],
    "gpt-4o-mini": [0.15, 0.6],
    "gemini-1.5-pro": [3.5, 10.5],
    "gemini-1.5-flash": [0.075, 0.3],
    "gemini-2.0-flash": [0.075, 0.3],
    "solar-pro": [3.0, 12.0],
    "solar-mini": [0.15, 0.6],
    "grok-2": [2.0, 10.0],
  };
  const modelKey = globalLLMSetting?.model || "claude-sonnet-4-20250514";
  const [inPPM, outPPM] = COST_PPM[modelKey] || [3.0, 15.0];
  // 평균 입력 1200토큰(컨텍스트 포함), 출력 300토큰 가정
  const costEstUsd = totalEst * (1200 * inPPM + 300 * outPPM) / 1_000_000;
  const costEstKrw = Math.ceil(costEstUsd * 1380);
  const providerLabel = globalLLMSetting
    ? `${globalLLMSetting.provider}/${modelKey.split('-').slice(0,2).join('-')}`
    : "claude/sonnet";

  return (
    <ThemeCtx.Provider value={{ dark, toggle: () => setDark(p=>!p) }}>
    <GroupMetaCtx.Provider value={agentGroupMeta}>
      <div style={{ minHeight:"100vh", background:T.bg, fontFamily:"'JetBrains Mono','Fira Code',monospace", color:T.text, display:"flex" }}>
        <style>{`
          @keyframes fadeIn{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}
          @keyframes spin{to{transform:rotate(360deg)}}
          @keyframes blink{50%{opacity:0}}
          @keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}
          ::-webkit-scrollbar{width:3px}::-webkit-scrollbar-thumb{background:${T.border};border-radius:2px}
          textarea:focus,input:focus,select:focus{outline:none}
          button{font-family:inherit;transition:opacity .15s}
          button:hover:not(:disabled){opacity:.8}button:disabled{opacity:.4;cursor:not-allowed!important}
        `}</style>

        {/* ── Sidebar ─────────────────────────────────────────────────────── */}
        <div style={{ width: isMobile ? (sidebarOpen ? "100vw" : 0) : 230,
          flexShrink:0, background:T.sidebar, borderRight:`1px solid ${T.border}`,
          padding: sidebarOpen ? "16px 10px" : 0,
          display:"flex", flexDirection:"column", gap:8,
          position: isMobile ? "fixed" : "sticky",
          top:0, left:0, zIndex: isMobile ? 400 : "auto",
          height:"100vh", overflowY:"auto",
          transition:"width .2s, padding .2s",
          overflow: sidebarOpen ? "auto" : "hidden" }}>
          <div style={{ display:"flex", alignItems:"center", gap:6, padding:"0 4px" }}>
            <div style={{ flex:1 }}>
              <div style={{ fontSize:9, color:T.textGhost, letterSpacing:".1em" }}>COUNCIL HUB v9.5</div>
              <div style={{ fontSize:15, fontWeight:700, color:T.text }}>⬡ 오픈크루</div>
            </div>
            <button onClick={() => setDark(p=>!p)} title="테마 전환"
              style={{ background:T.card2, border:`1px solid ${T.border}`, borderRadius:6, padding:"4px 8px", color:T.textDim, fontSize:12, cursor:"pointer" }}>
              {dark ? "☀️" : "🌙"}
            </button>
            <button onClick={() => setShowKeyboardGuide(true)} title="키보드 단축키 (? 키)"
              style={{ background:T.card2, border:`1px solid ${T.border}`, borderRadius:6, padding:"4px 8px", color:T.textGhost, fontSize:11, cursor:"pointer" }}>
              ?
            </button>
          </div>

          {/* 페르소나 비교뷰 뱃지 */}
          {personaCompareAgents.length > 0 && (
            <div style={{ padding:"5px 6px", background:"#4fc3f710",
              borderRadius:7, border:"1px solid #4fc3f730",
              display:"flex", alignItems:"center", gap:5 }}>
              <span style={{ fontSize:9, color:"#4fc3f7", flexShrink:0 }}>🔍 비교:</span>
              {personaCompareAgents.map(a => (
                <span key={a.id} style={{ fontSize:14 }} title={a.name}>{a.emoji}</span>
              ))}
              <button
                onClick={() => setPersonaCompareAgents([])}
                style={{ marginLeft:"auto", fontSize:11, color:"#4fc3f7",
                  background:"#4fc3f715", border:"1px solid #4fc3f733",
                  borderRadius:4, padding:"1px 7px", cursor:"pointer" }}>
                열기
              </button>
            </div>
          )}
          {(selCouncil.size > 0 || selSec.size > 0) && (
            <div style={{ padding:"5px 6px", background:`${T.accent}08`,
              borderRadius:7, border:`1px solid ${T.accent}18`,
              display:"flex", flexWrap:"wrap", alignItems:"center", gap:3 }}>
              <span style={{ fontSize:8, color:T.textGhost, marginRight:2 }}>선택됨:</span>
              {allAgents
                .filter(a => selCouncil.has(a.id) || selSec.has(a.id))
                .slice(0, 12)
                .map(a => (
                  <span key={a.id} style={{ fontSize:13 }} title={`${(a as any).name_ko||a.name} (${a.role})`}>
                    {a.emoji}
                  </span>
                ))}
              {(selCouncil.size + selSec.size) > 12 && (
                <span style={{ fontSize:9, color:T.textGhost }}>
                  +{selCouncil.size + selSec.size - 12}
                </span>
              )}
              <button onClick={() => { setSelCouncil(new Set()); setSelSec(new Set()); }}
                title="모두 해제"
                style={{ marginLeft:"auto", fontSize:9, color:T.textGhost,
                  background:"none", border:"none", cursor:"pointer", padding:"0 2px" }}>✕</button>
            </div>
          )}          <div style={{ display:"flex", gap:4 }}>
            <button onClick={()=>setShowHistory(true)} style={{ flex:1, background:T.card2, border:`1px solid ${T.border}`, borderRadius:6, padding:"5px 0", color:T.textDim, fontSize:10, cursor:"pointer", position:"relative" }}>
              📋 히스토리
            </button>
            <button onClick={()=>setShowTemplates(true)} style={{ flex:1, background:T.card2, border:`1px solid ${T.border}`, borderRadius:6, padding:"5px 0", color:T.textDim, fontSize:10, cursor:"pointer" }}>📐 템플릿</button>
            <button onClick={()=>setShowGroupStats(true)} title="그룹별 에이전트 참여 통계"
              style={{ background:T.card2, border:`1px solid ${T.border}`, borderRadius:6, padding:"5px 8px", color:T.textDim, fontSize:11, cursor:"pointer" }}>📊</button>
            <button onClick={()=>setShowLLMSettings(true)} title="LLM 프로바이더 설정"
              style={{ background:T.card2, border:`1px solid ${T.border}`, borderRadius:6, padding:"5px 8px", color:T.textDim, fontSize:11, cursor:"pointer" }}>🤖</button>
            <button onClick={()=>setShowWebhooks(true)} title="웹훅 알림 설정"
              style={{ background:T.card2, border:`1px solid ${T.border}`, borderRadius:6, padding:"5px 8px", color:T.textDim, fontSize:11, cursor:"pointer" }}>🔔</button>
            <button onClick={()=>setShowBookmarks(true)} title={`북마크 (${bookmarks.length})`}
              style={{ background: bookmarks.length > 0 ? "#ffd54f18" : T.card2,
                border:`1px solid ${bookmarks.length > 0 ? "#ffd54f44" : T.border}`,
                borderRadius:6, padding:"5px 8px",
                color: bookmarks.length > 0 ? "#ffd54f" : T.textDim,
                fontSize:11, cursor:"pointer", position:"relative" }}>
              🔖{bookmarks.length > 0 && <span style={{ fontSize:8, marginLeft:1 }}>{bookmarks.length}</span>}
            </button>
            <button onClick={()=>{setEditingCustom(undefined);setShowCustomModal(true);}} style={{ background:T.card2, border:`1px solid ${T.gold}33`, borderRadius:6, padding:"5px 8px", color:T.gold+"88", fontSize:11, cursor:"pointer" }} title="커스텀 에이전트">★+</button>
          </div>
          <div style={{ display:"flex", gap:4 }}>
            <button onClick={()=>setShowPipeline(true)} style={{ flex:1, background:`${T.accent}0d`, border:`1px solid ${T.accent}33`, borderRadius:6, padding:"5px 0", color:T.accentTxt, fontSize:10, cursor:"pointer" }}>📦 Pipeline</button>
            <button onClick={()=>setShowQueue(true)} style={{ flex:1, background:`${T.gold}0d`, border:`1px solid ${T.gold}33`, borderRadius:6, padding:"5px 0", color:T.gold, fontSize:10, cursor:"pointer" }}>⚙️ 배치큐</button>
          </div>
          <div style={{ display:"flex", gap:4 }}>
            <button onClick={()=>setShowAnalytics(true)} style={{ flex:1, background:`#81c7840d`, border:`1px solid #81c78433`, borderRadius:6, padding:"5px 0", color:"#81c784", fontSize:10, cursor:"pointer" }}>📈 통계</button>
            <button onClick={()=>setShowCompare(true)} style={{ flex:1, background:`#64b5f60d`, border:`1px solid #64b5f633`, borderRadius:6, padding:"5px 0", color:"#64b5f6", fontSize:10, cursor:"pointer" }}>🔀 비교</button>
          </div>
          <div style={{ display:"flex", gap:4 }}>
            <button onClick={()=>setShowBench(p=>!p)}
              style={{ flex:1, background:`#66bb6a0d`, border:`1px solid ${(()=>{const _c=channels.find(c=>c.id===activeChannelId)||channels[0]; return (_c?.activeAgentIds.length||_c?.benchAgentIds.length)?"#66bb6a44":"#66bb6a22";})()}`,
                borderRadius:6, padding:"5px 0", color:"#66bb6a", fontSize:10, cursor:"pointer" }}>
              {(()=>{const _c=channels.find(c=>c.id===activeChannelId)||channels[0]; return _c?.activeAgentIds.length ? `🔄 활성${_c.activeAgentIds.length}/대기${_c.benchAgentIds.length}` : "🔄 참여현황";})()}
            </button>
            <button onClick={()=>setShowAdvancedDebate(p=>!p)}
              style={{ flex:1, background:`#ffa7260d`, border:`1px solid #ffa72633`,
                borderRadius:6, padding:"5px 0", color:"#ffa726", fontSize:10, cursor:"pointer" }}>
              ⚙️ 고급설정
            </button>
          </div>

          <div style={{ height:1, background:T.border }} />

          {/* Agent group presets */}
          <div>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between",
              padding:"0 3px", marginBottom:5 }}>
              <div style={{ fontSize:9, color:T.textGhost, letterSpacing:".08em" }}>⚡ 프리셋</div>
              {selCouncil.size > 0 && (
                <button
                  title="현재 선택을 새 템플릿으로 저장"
                  onClick={async () => {
                    const name = prompt("프리셋 이름:", `조합 ${new Date().toLocaleDateString("ko")}`);
                    if (!name?.trim()) return;
                    try {
                      await createTemplate({
                        name: name.trim(),
                        description: `${selCouncil.size}명 선택`,
                        council_ids: [...selCouncil],
                        secretary_ids: [...selSec],
                        rounds: debateRounds,
                        streaming: true,
                        tags: [],
                      });
                      await loadAll();
                      alert(`✓ "${name}" 템플릿으로 저장됨`);
                    } catch (e: any) { alert(e.message); }
                  }}
                  style={{ fontSize:8, padding:"1px 6px",
                    background:`${T.accent}15`, border:`1px solid ${T.accent}33`,
                    borderRadius:8, color:T.accentTxt, cursor:"pointer" }}>
                  ★ 저장
                </button>
              )}
            </div>
            <div style={{ display:"flex", flexDirection:"column", gap:2 }}>
              {agentGroups.map(g => {
                const total = g.council_ids.length + g.secretary_ids.length;
                // 현재 선택과 일치하는지
                const isActive = g.council_ids.every(id => selCouncil.has(id))
                  && g.secretary_ids.every(id => selSec.has(id))
                  && selCouncil.size === g.council_ids.length
                  && selSec.size === g.secretary_ids.length;
                return (
                  <button key={g.id} onClick={() => applyGroup(g)} title={g.name}
                    style={{ display:"flex", alignItems:"center", gap:5,
                      background: isActive ? `${T.accent}18` : "transparent",
                      border:`1px solid ${isActive ? T.accent+"44" : "transparent"}`,
                      borderRadius:5, padding:"3px 6px", cursor:"pointer",
                      color: isActive ? T.accentTxt : T.textFaint, textAlign:"left" }}>
                    <span style={{ fontSize:11 }}>{g.emoji}</span>
                    <span style={{ fontSize:10, flex:1 }}>{g.name}</span>
                    <span style={{ fontSize:9, color:T.textGhost,
                      background:T.border, borderRadius:8, padding:"0 4px" }}>
                      {total}명
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ height:1, background:T.border }} />

          {/* Round + Streaming */}
          <div style={{ padding:"8px 10px", background:T.card2, borderRadius:8, border:`1px solid ${T.border}` }}>
            <div style={{ fontSize:9, color:T.gold, marginBottom:5, letterSpacing:".06em" }}>⚙ 라운드</div>
            <div style={{ display:"flex", gap:3 }}>
              {[1,2,3,4,5].map(n=><button key={n} onClick={()=>{
                setDebateRounds(n);
                const _ch = channels.find(c=>c.id===activeChannelId);
                if (_ch) updateChannel(_ch.id, c=>({...c, config:{...c.config, rounds:n, debateRounds:n}}));
              }} style={{ flex:1, padding:"3px 0", background:debateRounds===n?`${T.gold}22`:"transparent", border:`1px solid ${debateRounds===n?T.gold+"66":T.border}`, borderRadius:4, color:debateRounds===n?T.gold:T.textFaint, fontSize:11, fontWeight:700, cursor:"pointer" }}>{n}</button>)}
            </div>
            <div style={{ fontSize:9, color:T.textFaint, marginTop:4, textAlign:"center" }}>
              ≈ {totalEst}회 발언
              {costEstKrw > 0 && (
                <span style={{ marginLeft:6, color:T.gold, opacity:.7 }}>
                  ~₩{costEstKrw.toLocaleString()}
                </span>
              )}
              {globalLLMSetting && (
                <div style={{ fontSize:8, color:T.textGhost, marginTop:2 }}>
                  {providerLabel}
                </div>
              )}
            </div>
          </div>

          {/* 토론 모드 선택 */}
          <div style={{ padding:"8px 10px", background:T.card2, borderRadius:8, border:`1px solid ${T.border}` }}>
            <div style={{ fontSize:9, color:T.accentTxt, marginBottom:5, letterSpacing:".06em" }}>🎭 토론 모드</div>
            <div style={{ display:"flex", flexDirection:"column", gap:3 }}>
              {([
                { key:"free",     label:"🗣️ 자유 토론",   desc:"제한 없는 자유 토론", tip:"" },
                { key:"oxford",   label:"⚖️ 옥스포드",    desc:"찬반 입장 고수·짝수 인원 권장", tip:"짝수 에이전트 → 자동 찬반 배정" },
                { key:"socratic", label:"🔍 소크라테스",   desc:"질문만으로 논증·깊이 파고들기", tip:"비판자+분석가 조합 추천" },
                { key:"panel",    label:"🎓 패널 토론",    desc:"전문성 중심·그룹 혼합 권장", tip:"⚖️법+📚기록+🏛️관리기관 혼합" },
              ] as const).map(m => (
                <button key={m.key} onClick={() => setDebateMode(m.key)}
                  style={{ padding:"4px 8px", textAlign:"left",
                    background: debateMode===m.key ? `${T.accent}18` : "transparent",
                    border:`1px solid ${debateMode===m.key ? T.accent+"44" : "transparent"}`,
                    borderRadius:5, cursor:"pointer" }}>
                  <div style={{ fontSize:10, color: debateMode===m.key ? T.accentTxt : T.textFaint,
                    fontWeight: debateMode===m.key ? 700 : 400 }}>
                    {m.label}
                  </div>
                  {debateMode===m.key && (
                    <>
                      <div style={{ fontSize:8, color:T.textGhost, marginTop:1 }}>{m.desc}</div>
                      {m.tip && <div style={{ fontSize:8, color:T.accentTxt, marginTop:2, opacity:.8 }}>💡 {m.tip}</div>}
                    </>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div onClick={()=>setUseStreaming(p=>!p)} style={{ padding:"6px 10px", background:useStreaming?`${T.accentTxt}10`:T.card2, border:`1px solid ${useStreaming?T.accentTxt+"33":T.border}`, borderRadius:6, cursor:"pointer", display:"flex", alignItems:"center", gap:7 }}>
            <div style={{ width:24,height:13,background:useStreaming?T.accentTxt:T.border,borderRadius:7,position:"relative",flexShrink:0 }}>
              <div style={{ position:"absolute",top:1.5,left:useStreaming?12:1.5,width:10,height:10,background:"white",borderRadius:"50%",transition:"left .2s" }}/>
            </div>
            <span style={{ fontSize:10, color:useStreaming?T.accentTxt:T.textFaint }}>스트리밍</span>
          </div>
          <div onClick={()=>setAutoSummaryOnDone(p=>!p)} title="토론 완료 시 자동 요약 생성"
            style={{ padding:"6px 10px", background:autoSummaryOnDone?`${T.gold}10`:T.card2, border:`1px solid ${autoSummaryOnDone?T.gold+"33":T.border}`, borderRadius:6, cursor:"pointer", display:"flex", alignItems:"center", gap:7 }}>
            <div style={{ width:24,height:13,background:autoSummaryOnDone?T.gold:T.border,borderRadius:7,position:"relative",flexShrink:0 }}>
              <div style={{ position:"absolute",top:1.5,left:autoSummaryOnDone?12:1.5,width:10,height:10,background:"white",borderRadius:"50%",transition:"left .2s" }}/>
            </div>
            <span style={{ fontSize:10, color:autoSummaryOnDone?T.gold:T.textFaint }}>자동 요약</span>
          </div>
          <div onClick={()=>setRagEnabled(p=>!p)} style={{ padding:"6px 10px", background:ragEnabled?`${T.gold}10`:T.card2, border:`1px solid ${ragEnabled?T.gold+"33":T.border}`, borderRadius:6, cursor:"pointer", display:"flex", alignItems:"center", gap:7 }} title="RAG: 문서 코퍼스에서 컨텍스트 검색 후 에이전트에 주입">
            <div style={{ width:24,height:13,background:ragEnabled?T.gold:T.border,borderRadius:7,position:"relative",flexShrink:0 }}>
              <div style={{ position:"absolute",top:1.5,left:ragEnabled?12:1.5,width:10,height:10,background:"white",borderRadius:"50%",transition:"left .2s" }}/>
            </div>
            <span style={{ fontSize:10, color:ragEnabled?T.gold:T.textFaint }}>RAG</span>
          </div>

          <div style={{ height:1, background:T.border }} />

          {/* ── 그룹 관리 버튼 + 전체 빠른 선택 ──────────────────── */}
          <div style={{ padding:"5px 6px", display:"flex", flexDirection:"column", gap:4 }}>
            <div style={{ display:"flex", gap:4 }}>
              <button
                onClick={() => {
                  const all = allAgents.filter(a => a.group !== "secretary");
                  setSelCouncil(new Set(all.map(a => a.id)));
                  setSelSec(new Set(allAgents.filter(a => a.group === "secretary").map(a => a.id)));
                }}
                style={{ flex:1, padding:"3px 0", background:T.card2,
                  border:`1px solid ${T.border2}`, borderRadius:5,
                  color:T.textFaint, fontSize:9, cursor:"pointer" }}>
                ☑ 전체 선택
              </button>
              <button
                onClick={() => { setSelCouncil(new Set()); setSelSec(new Set()); }}
                style={{ flex:1, padding:"3px 0", background:T.card2,
                  border:`1px solid ${T.border2}`, borderRadius:5,
                  color:T.textFaint, fontSize:9, cursor:"pointer" }}>
                ☐ 전체 해제
              </button>
            </div>
            <button
              onClick={() => setShowGroupManager(true)}
              style={{ width:"100%", display:"flex", alignItems:"center", gap:5,
                padding:"5px 8px", background:"transparent",
                border:`1px dashed ${T.border2}`, borderRadius:7,
                color:T.textFaint, fontSize:10, cursor:"pointer" }}>
              <span>🗂️</span>
              <span style={{ flex:1, textAlign:"left" }}>그룹 관리</span>
              <span style={{ fontSize:9, color:T.textGhost }}>추가·편집·삭제</span>
            </button>
          </div>

          <div style={{ height:1, background:T.border }} />

          {/* ── 그룹 탭 ─────────────────────────────────────────────── */}
          {(() => {
            // 빌트인 그룹 순서 고정, 커스텀 그룹은 sort_order 기준
            const BUILTIN_ORDER = ["council","legal","records","archives","secretary"];
            const allGroups = [...agentGroupMeta].sort((a, b) => {
              const ai = BUILTIN_ORDER.indexOf(a.key);
              const bi = BUILTIN_ORDER.indexOf(b.key);
              if (ai >= 0 && bi >= 0) return ai - bi;
              if (ai >= 0) return -1;
              if (bi >= 0) return 1;
              return 0;  // 커스텀은 원래 순서 유지
            });
            const nonSecGroups = allGroups.filter(g => g.key !== "secretary");

            // 현재 활성 채널의 토론 상태
            const activeCh = channels.find(c => c.id === activeChannelId) || channels[0];
            const debatingAgentIds = new Set(activeCh?.activeAgentIds || []);
            const isDebating = activeCh?.posting || false;

            // 검색어가 있으면 전체 에이전트 검색, 없으면 현재 탭만
            const sq = sidebarAgentSearch.trim().toLowerCase();

            const tabAgentsAll = (() => {
              if (sq) {
                // 검색 중 → 전체 에이전트에서 검색
                return [...allAgents].sort((a, b) => {
                  const sa = (a as any).sort_order ?? 100;
                  const sb = (b as any).sort_order ?? 100;
                  return sa !== sb ? sa - sb : a.id - b.id;
                });
              }
              return (sidebarGroupTab === "secretary"
                ? allAgents.filter(a => a.group === "secretary")
                : allAgents.filter(a => a.group === sidebarGroupTab)
              ).slice().sort((a, b) => {
                const sa = (a as any).sort_order ?? 100;
                const sb = (b as any).sort_order ?? 100;
                return sa !== sb ? sa - sb : a.id - b.id;
              });
            })();

            // 검색 필터 적용
            const tabAgentsFiltered = sq
              ? tabAgentsAll.filter(a =>
                  a.name.toLowerCase().includes(sq) ||
                  a.role.toLowerCase().includes(sq) ||
                  a.handle.toLowerCase().includes(sq) ||
                  (a.group || "").toLowerCase().includes(sq))
              : tabAgentsAll;

            // 정렬 적용
            const tabAgents = [...tabAgentsFiltered].sort((a, b) => {
              if (agentSortMode === "name") return ((a as any).name_ko||a.name).localeCompare((b as any).name_ko||b.name);
              if (agentSortMode === "role") return a.role.localeCompare(b.role);
              if (agentSortMode === "fav") {
                const fa = favoriteAgentIds.has(a.id) ? 0 : 1;
                const fb = favoriteAgentIds.has(b.id) ? 0 : 1;
                if (fa !== fb) return fa - fb;
              }
              const sa = (a as any).sort_order ?? 100;
              const sb = (b as any).sort_order ?? 100;
              return sa !== sb ? sa - sb : a.id - b.id;
            });

            const tabMeta = allGroups.find(g => g.key === sidebarGroupTab);
            const isSec = sidebarGroupTab === "secretary";

            // 탭 내 선택 수 (필터 무시하고 전체 기준)
            const tabSelected = tabAgentsAll.filter(a =>
              isSec ? selSec.has(a.id) : selCouncil.has(a.id)
            ).length;

            return (
              <div style={{ display:"flex", flexDirection:"column", gap:0 }}>

                {/* 통계 바 */}
                <div style={{ padding:"3px 6px 4px", display:"flex", gap:6, flexWrap:"wrap" }}>
                  {nonSecGroups.map(g => {
                    const cnt = allAgents.filter(a => a.group === g.key && selCouncil.has(a.id)).length;
                    const total = allAgents.filter(a => a.group === g.key).length;
                    if (total === 0) return null;
                    return (
                      <div key={g.key}
                        onClick={() => { setSidebarGroupTab(g.key); setSidebarAgentSearch(""); }}
                        title={`${g.label} 탭으로 이동`}
                        style={{ fontSize:9, color:cnt>0?g.color:T.textGhost,
                          background: cnt>0?g.color+"18":"transparent",
                          border:`1px solid ${cnt>0?g.color+"44":"transparent"}`,
                          borderRadius:3, padding:"1px 4px",
                          cursor:"pointer",
                          outline: sidebarGroupTab===g.key ? `1px solid ${g.color}88` : "none" }}>
                        {g.emoji} {cnt}/{total}
                      </div>
                    );
                  })}
                  <div
                    onClick={() => { setSidebarGroupTab("secretary"); setSidebarAgentSearch(""); }}
                    title="간사단 탭으로 이동"
                    style={{ fontSize:9, color:T.gold, background:T.gold+"18",
                      border:`1px solid ${T.gold}44`, borderRadius:3, padding:"1px 4px",
                      cursor:"pointer",
                      outline: sidebarGroupTab==="secretary" ? `1px solid ${T.gold}88` : "none" }}>
                    ✦ {selSec.size}/{allAgents.filter(a=>a.group==="secretary").length}
                  </div>
                </div>

                {/* 그룹 탭 목록 */}
                <div style={{ display:"flex", flexDirection:"column", gap:1, padding:"0 2px 4px" }}>
                  {allGroups.map(g => {
                    const gAgents = allAgents.filter(a => a.group === g.key);
                    if (gAgents.length === 0) return null;
                    const isCur = sidebarGroupTab === g.key;
                    const isSecGrp = g.key === "secretary";
                    const selCnt = gAgents.filter(a => isSecGrp ? selSec.has(a.id) : selCouncil.has(a.id)).length;
                    const allSel = selCnt === gAgents.length;
                    return (
                      <div key={g.key} style={{ display:"flex", alignItems:"center", gap:2 }}>
                        <button
                          onClick={() => { setSidebarGroupTab(g.key); setSidebarAgentSearch(""); }}
                          style={{ display:"flex", alignItems:"center", gap:5, flex:1,
                            padding:"4px 6px", borderRadius:5, cursor:"pointer",
                            background: isCur ? g.color+"22" : "transparent",
                            border: `1px solid ${isCur ? g.color+"66" : "transparent"}`,
                            color: isCur ? g.color : T.textFaint,
                            textAlign:"left" }}>
                          <span style={{ fontSize:11 }}>{g.emoji}</span>
                          <span style={{ fontSize:10, flex:1, fontWeight: isCur?700:400 }}>{g.label}</span>
                          <div style={{ display:"flex", flexDirection:"column",
                            alignItems:"flex-end", gap:2 }}>
                            <span style={{ fontSize:9, color: selCnt>0?g.color:T.textGhost,
                              background: selCnt>0?g.color+"22":"transparent",
                              border:`1px solid ${selCnt>0?g.color+"44":"transparent"}`,
                              borderRadius:8, padding:"0 5px" }}>
                              {selCnt}/{gAgents.length}
                            </span>
                            {gAgents.length > 0 && (
                              <div style={{ width:28, height:2, background:T.border,
                                borderRadius:1, overflow:"hidden" }}>
                                <div style={{ height:"100%",
                                  width:`${selCnt/gAgents.length*100}%`,
                                  background:g.color, borderRadius:1,
                                  transition:"width .2s" }} />
                              </div>
                            )}
                          </div>
                        </button>
                        {/* 그룹 전체 선택/해제 토글 버튼 */}
                        <button
                          title={allSel ? `${g.label} 전체 해제` : `${g.label} 전체 선택`}
                          onClick={() => {
                            if (isSecGrp) {
                              setSelSec(allSel ? new Set() : new Set(gAgents.map(a => a.id)));
                            } else {
                              setSelCouncil(prev => {
                                const n = new Set(prev);
                                if (allSel) gAgents.forEach(a => n.delete(a.id));
                                else gAgents.forEach(a => n.add(a.id));
                                return n;
                              });
                            }
                          }}
                          style={{ flexShrink:0, width:16, height:16,
                            background: allSel ? `${g.color}33` : "transparent",
                            border:`1px solid ${allSel ? g.color+"66" : T.border2}`,
                            borderRadius:3, cursor:"pointer",
                            fontSize:8, color:allSel ? g.color : T.textGhost,
                            display:"flex", alignItems:"center", justifyContent:"center",
                            padding:0 }}>
                          {allSel ? "☑" : "☐"}
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div style={{ height:1, background:T.border }} />

                {/* 검색창 */}
                <div style={{ padding:"5px 6px 3px" }}>
                  <div style={{ position:"relative" }}>
                    <span style={{ position:"absolute", left:7, top:"50%", transform:"translateY(-50%)",
                      fontSize:10, color:T.textGhost, pointerEvents:"none" }}>🔍</span>
                    <input
                      value={sidebarAgentSearch}
                      onChange={e => setSidebarAgentSearch(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === "Enter" && sidebarAgentSearch.trim()) {
                          const q = sidebarAgentSearch.trim();
                          setRecentAgentSearches(prev => {
                            const next = [q, ...prev.filter(s => s !== q)].slice(0, 5);
                            try { sessionStorage.setItem("agent_recent_searches", JSON.stringify(next)); } catch {}
                            return next;
                          });
                        }
                      }}
                      onFocus={() => setShowSearchHistory(true)}
                      onBlur={() => setTimeout(() => setShowSearchHistory(false), 150)}
                      placeholder="에이전트 검색..."
                      style={{ width:"100%", background:T.card2, border:`1px solid ${T.border2}`,
                        borderRadius:6, padding:"4px 7px 4px 22px", color:T.text, fontSize:10,
                        boxSizing:"border-box", fontFamily:"inherit", outline:"none" }}
                    />
                    {/* 최근 검색어 */}
                    {showSearchHistory && !sidebarAgentSearch && recentAgentSearches.length > 0 && (
                      <div style={{ position:"absolute", top:"100%", left:0, right:0,
                        background:T.card, border:`1px solid ${T.border}`,
                        borderRadius:6, zIndex:50, marginTop:2, overflow:"hidden" }}>
                        {recentAgentSearches.map(q => (
                          <button key={q}
                            onMouseDown={e => { e.preventDefault(); setSidebarAgentSearch(q); setShowSearchHistory(false); }}
                            style={{ display:"block", width:"100%", textAlign:"left",
                              padding:"5px 10px", background:"none", border:"none",
                              color:T.textMid, fontSize:10, cursor:"pointer" }}
                            onMouseEnter={e => (e.currentTarget.style.background = T.card2)}
                            onMouseLeave={e => (e.currentTarget.style.background = "")}>
                            🕐 {q}
                          </button>
                        ))}
                      </div>
                    )}
                    {sidebarAgentSearch && (
                      <button onClick={() => setSidebarAgentSearch("")}
                        style={{ position:"absolute", right:5, top:"50%", transform:"translateY(-50%)",
                          background:"none", border:"none", color:T.textGhost,
                          fontSize:10, cursor:"pointer", padding:0 }}>✕</button>
                    )}
                  </div>
                  {/* 정렬 옵션 */}
                  <div style={{ display:"flex", gap:3, marginTop:4 }}>
                    {([
                      {k:"default", l:"기본"},
                      {k:"name",    l:"이름"},
                      {k:"role",    l:"역할"},
                      {k:"fav",     l:"★먼저"},
                    ] as const).map(({k, l}) => (
                      <button key={k} onClick={() => setAgentSortMode(k)}
                        style={{ flex:1, padding:"2px 0", fontSize:8,
                          background: agentSortMode===k ? `${T.accentTxt}20` : T.card2,
                          border:`1px solid ${agentSortMode===k ? T.accentTxt+"44" : T.border}`,
                          borderRadius:4, color:agentSortMode===k ? T.accentTxt : T.textGhost,
                          cursor:"pointer" }}>{l}</button>
                    ))}
                  </div>
                </div>
                {/* 현재 탭 에이전트 목록 */}
                <div>
                  <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between",
                    padding:"3px 5px 4px", gap:4 }}>
                    <div style={{ fontSize:9, color: tabMeta?.color ?? T.accentTxt,
                      letterSpacing:".08em" }}>
                      {sq
                        ? `🔍 검색 결과 (${tabAgents.length}/${allAgents.length})`
                        : `${tabMeta?.emoji ?? ""} ${tabMeta?.label?.toUpperCase() ?? ""} (${tabSelected}/${tabAgents.length})`}
                    </div>
                    <div style={{ display:"flex", gap:3 }}>
                      {/* 현재 그룹에 에이전트 빠른 추가 */}
                      <button
                        title={`${tabMeta?.label ?? sidebarGroupTab} 그룹에 에이전트 추가`}
                        onClick={() => {
                          // draft group을 현재 탭으로 설정해서 모달 열기
                          setEditingCustom(undefined);
                          // CustomAgentModal에 기본 group을 현재 탭으로 넘기기 위해
                          // pendingGroup 상태를 활용
                          setPendingGroupForNew(sidebarGroupTab);
                          setShowCustomModal(true);
                        }}
                        style={{ fontSize:9, padding:"1px 6px", borderRadius:4, cursor:"pointer",
                          background:(tabMeta?.color??T.accent)+"18",
                          border:`1px solid ${(tabMeta?.color??T.accent)}44`,
                          color: tabMeta?.color ?? T.accentTxt }}>
                        ＋
                      </button>
                      {/* 전체 선택/해제 */}
                      <button onClick={() => {
                        if (isSec) {
                          const all = new Set(tabAgents.map(a=>a.id));
                          setSelSec(tabSelected === tabAgents.length ? new Set() : all);
                        } else {
                          setSelCouncil(prev => {
                            const n = new Set(prev);
                            if (tabSelected === tabAgents.length)
                              tabAgents.forEach(a => n.delete(a.id));
                            else
                              tabAgents.forEach(a => n.add(a.id));
                            return n;
                          });
                        }
                      }} style={{ fontSize:8, padding:"1px 5px", borderRadius:4, cursor:"pointer",
                        background:(tabMeta?.color??T.accent)+"22",
                        border:`1px solid ${(tabMeta?.color??T.accent)}44`,
                        color: tabMeta?.color ?? T.accentTxt }}>
                        {tabSelected === tabAgents.length ? "전체해제" : "전체선택"}
                      </button>
                    </div>
                  </div>
                  {/* ★ 즐겨찾기 섹션 (즐겨찾기가 있고 검색 중이 아닐 때) */}
                  {!sq && favoriteAgentIds.size > 0 && (() => {
                    const favs = allAgents.filter(a => favoriteAgentIds.has(a.id));
                    if (favs.length === 0) return null;
                    return (
                      <div style={{ marginBottom:8 }}>
                        <div style={{ fontSize:8, color:T.gold, letterSpacing:".1em",
                          padding:"2px 2px 4px", marginBottom:2 }}>★ 즐겨찾기</div>
                        {favs.map(a => {
                          const agentIsSec = a.group === "secretary";
                          const selected = agentIsSec ? selSec.has(a.id) : selCouncil.has(a.id);
                          return (
                            <SidebarAgentRow key={`fav-${a.id}`} agent={a} selected={selected}
                              onToggle={() => {
                                if (agentIsSec) setSelSec(p => { const n=new Set(p); n.has(a.id)?n.delete(a.id):n.add(a.id); return n; });
                                else setSelCouncil(p => { const n=new Set(p); n.has(a.id)?n.delete(a.id):n.add(a.id); return n; });
                              }}
                              onInfo={() => setAgentDetailTarget(a)}
                              onChat={() => setAgentChatTarget(a)}
                              isFavorite={true}
                              onFavorite={() => toggleFavorite(a.id)}
                              isActiveInDebate={isDebating && debatingAgentIds.has(a.id)}
                              groupMeta={agentGroupMeta} />
                          );
                        })}
                        <div style={{ height:1, background:T.border+"44", margin:"4px 0 6px" }} />
                      </div>
                    );
                  })()}
                  {tabAgents.map(a => {
                    const agentIsSec = a.group === "secretary";
                    const selected = agentIsSec ? selSec.has(a.id) : selCouncil.has(a.id);
                    return (
                      <SidebarAgentRow key={a.id} agent={a} selected={selected}
                        onToggle={() => {
                          if (agentIsSec) {
                            setSelSec(p => { const n=new Set(p); n.has(a.id)?n.delete(a.id):n.add(a.id); return n; });
                          } else {
                            setSelCouncil(p => {
                              const n = new Set(p);
                              if (n.has(a.id)) { if(n.size>1) n.delete(a.id); }
                              else n.add(a.id);
                              return n;
                            });
                          }
                        }}
                        onEdit={() => a.isCustom ? (() => { setEditingCustom(a); setShowCustomModal(true); })() : setEditingPersona(a)}
                        onInfo={() => setAgentDetailTarget(a)}
                        onDelete={a.isCustom ? () => handleDeleteAgent(a) : undefined}
                        onClone={() => handleCloneAgent(a)}
                        onChat={() => setAgentChatTarget(a)}
                        onMoveUp={a.isCustom && tabAgents.indexOf(a) > 0 ? async () => {
                          const idx = tabAgents.indexOf(a);
                          const prev = tabAgents[idx - 1];
                          const newOrders = tabAgents.map((ag, i) => {
                            let so = i * 10;
                            if (ag.id === a.id)    so = (idx - 1) * 10;
                            if (ag.id === prev.id) so = idx * 10;
                            return { id: ag.id, sort_order: so };
                          });
                          await reorderCustomAgents(newOrders.filter(o => o.id >= 100));
                          await loadAll();
                        } : undefined}
                        onMoveDown={a.isCustom && tabAgents.indexOf(a) < tabAgents.length - 1 ? async () => {
                          const idx = tabAgents.indexOf(a);
                          const next = tabAgents[idx + 1];
                          const newOrders = tabAgents.map((ag, i) => {
                            let so = i * 10;
                            if (ag.id === a.id)    so = (idx + 1) * 10;
                            if (ag.id === next.id) so = idx * 10;
                            return { id: ag.id, sort_order: so };
                          });
                          await reorderCustomAgents(newOrders.filter(o => o.id >= 100));
                          await loadAll();
                        } : undefined}
                        onMoveGroup={a.isCustom ? async (newGroup) => {
                          try {
                            await moveAgentGroup(a.id, newGroup);
                            await loadAll();
                            // 새 그룹 탭으로 이동
                            setSidebarGroupTab(newGroup);
                          } catch (e: any) { alert(e.message); }
                        } : undefined}
                        groupMeta={agentGroupMeta}
                        searchQuery={sidebarAgentSearch}
                        isFavorite={favoriteAgentIds.has(a.id)}
                        onFavorite={() => toggleFavorite(a.id)}
                        isActiveInDebate={isDebating && debatingAgentIds.has(a.id)} />
                    );
                  })}
                  {tabAgents.length === 0 && (
                    sq ? (
                      <div style={{ padding:"12px 8px", textAlign:"center" }}>
                        <div style={{ fontSize:11, color:T.textGhost, marginBottom:6 }}>
                          검색 결과 없음
                        </div>
                        <button onClick={() => setSidebarAgentSearch("")}
                          style={{ fontSize:10, color:T.accentTxt, background:`${T.accent}15`,
                            border:`1px solid ${T.accent}33`, borderRadius:5,
                            padding:"3px 10px", cursor:"pointer" }}>
                          검색 초기화
                        </button>
                      </div>
                    ) : (
                      <div style={{ padding:"12px 8px", textAlign:"center" }}>
                        <div style={{ fontSize:13, marginBottom:4 }}>{tabMeta?.emoji ?? "⬡"}</div>
                        <div style={{ fontSize:10, color:T.textGhost, marginBottom:8, lineHeight:1.6 }}>
                          {tabMeta?.label ?? sidebarGroupTab} 그룹에<br/>에이전트가 없습니다
                        </div>
                        <button
                          onClick={() => { setPendingGroupForNew(sidebarGroupTab); setEditingCustom(undefined); setShowCustomModal(true); }}
                          style={{ fontSize:10, color:tabMeta?.color ?? T.accentTxt,
                            background:`${tabMeta?.color ?? T.accent}18`,
                            border:`1px solid ${tabMeta?.color ?? T.accent}44`,
                            borderRadius:6, padding:"5px 12px", cursor:"pointer" }}>
                          ＋ 에이전트 추가
                        </button>
                      </div>
                    )
                  )}
                </div>
              </div>
            );
          })()}

          <div style={{ height:1, background:T.border }} />
          <div style={{ padding:"5px 6px 6px", fontSize:10, color:T.textGhost }}>
            {/* 토론 참여자 요약 */}
            <div style={{ display:"flex", flexWrap:"wrap", gap:3, marginBottom:5 }}>
              {agentGroupMeta.filter(g => g.key !== "secretary").map(g => {
                const cnt = allAgents.filter(a => a.group === g.key && selCouncil.has(a.id)).length;
                if (cnt === 0) return null;
                return (
                  <div key={g.key} style={{ display:"flex", alignItems:"center", gap:3,
                    padding:"1px 6px", borderRadius:8,
                    background: `${g.color}18`, border:`1px solid ${g.color}33`,
                    fontSize:9, color:g.color }}>
                    {g.emoji} {cnt}
                  </div>
                );
              })}
              {selSec.size > 0 && (
                <div style={{ display:"flex", alignItems:"center", gap:3,
                  padding:"1px 6px", borderRadius:8,
                  background:`${T.gold}18`, border:`1px solid ${T.gold}33`,
                  fontSize:9, color:T.gold }}>
                  ✦ {selSec.size}
                </div>
              )}
            </div>
            <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
              <span>📋 {channels.reduce((t,c)=>t+c.sessions.length,0)} posts</span>
              <span>⬡ {channels.reduce((t,c)=>t+c.sessions.reduce((s,p)=>s+p.rounds.reduce((rs,r)=>rs+r.exchanges.length,0),0),0)} 발언</span>
              {customAgents.length>0 && <span style={{ color:T.gold+"88" }}>★ {customAgents.length}커스텀</span>}
            </div>
          </div>
        </div>

        {/* ── Main ──────────────────────────────────────────────────────── */}
        <div ref={feedRef} onScroll={(e) => {
          const el = e.currentTarget;
          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
          setAutoScroll(atBottom);
        }} style={{ flex:1, maxWidth:800, margin:"0 auto", padding:"24px 18px", overflowY:"auto", height:"100vh" }}>
          <div style={{ marginBottom:18 }}>
            <div style={{ fontSize:9, color:T.textGhost, letterSpacing:".1em", marginBottom:3 }}>MULTI-ROUND DEBATE v5 · Streaming · Custom Agents · Templates · Reactions</div>
            <div style={{ fontSize:20, fontWeight:700, color:T.text, lineHeight:1.3 }}>
              치열하게 토론하고,<br/><span style={{ color:T.gold }}>✦ 간사가 완전하게 정리합니다.</span>
            </div>
          </div>

          {agentsError && <div style={{ background:"#ff8a6518", border:"1px solid #ff8a6540", borderRadius:8, padding:"12px 16px", marginBottom:18, color:"#ff8a65", fontSize:12 }}>⚠ {agentsError}</div>}

          {/* Compose */}
          <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:10, padding:"14px 16px", marginBottom:16 }}>
            <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:7 }}>
              <span style={{ fontSize:11, color:T.textFaint }}>Write to the council</span>
              <div style={{ marginLeft:"auto", display:"flex", gap:5 }}>
                {recentTopics.length > 0 && (
                  <button onClick={() => setShowRecentTopics(p => !p)}
                    style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:5,
                      padding:"2px 9px", color:T.textFaint, fontSize:10, cursor:"pointer" }}>
                    🕐 최근 {recentTopics.length}
                  </button>
                )}
                <button
                  onClick={async () => {
                    setSuggestingTopics(true);
                    setSuggestedTopics([]);
                    try {
                      const groups = [...new Set(allAgents
                        .filter(a => selCouncil.has(a.id))
                        .map(a => a.group)
                      )];
                      const agentNames = allAgents
                        .filter(a => selCouncil.has(a.id))
                        .map(a => a.name);
                      const res = await suggestTopics({ groups, agent_names: agentNames, count: 5 });
                      setSuggestedTopics(res.topics || []);
                    } catch { /* ignore */ }
                    finally { setSuggestingTopics(false); }
                  }}
                  disabled={suggestingTopics}
                  title="현재 선택된 에이전트 그룹에 맞는 토론 주제 AI 추천"
                  style={{ background:suggestingTopics?T.card2:`${T.accent}18`,
                    border:`1px solid ${T.accent}33`, borderRadius:5,
                    padding:"2px 9px", color:suggestingTopics?T.textGhost:T.accentTxt,
                    fontSize:10, cursor:suggestingTopics?"not-allowed":"pointer" }}>
                  {suggestingTopics ? "⟳ 추천 중..." : "✨ 맞춤 추천"}
                </button>
                <button onClick={()=>setShowPresets(p=>!p)}
                  style={{ background:"none", border:`1px solid ${T.border2}`, borderRadius:5,
                    padding:"2px 9px", color:T.textFaint, fontSize:10, cursor:"pointer" }}>
                  ✦ 프리셋
                </button>
              </div>
            </div>

            {showRecentTopics && recentTopics.length > 0 && (
              <div style={{ marginBottom:9 }}>
                <div style={{ fontSize:9, color:T.textGhost, marginBottom:5, letterSpacing:".07em",
                  display:"flex", alignItems:"center", justifyContent:"space-between" }}>
                  <span>🕐 최근 토론 주제</span>
                  <button onClick={() => {
                    setRecentTopics([]);
                    sessionStorage.removeItem("council_recent_topics");
                    setShowRecentTopics(false);
                  }} style={{ fontSize:8, color:T.textGhost, background:"none",
                    border:"none", cursor:"pointer" }}>전체 삭제</button>
                </div>
                <div style={{ display:"flex", flexDirection:"column", gap:3 }}>
                  {recentTopics.map((t, i) => (
                    <button key={i}
                      onClick={() => { setTopic(t); setShowRecentTopics(false); }}
                      style={{ textAlign:"left", background:T.card2,
                        border:`1px solid ${T.border}`, borderRadius:6,
                        padding:"5px 10px", cursor:"pointer",
                        color:T.textMid, fontSize:11,
                        overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {suggestedTopics.length > 0 && (
              <div style={{ marginBottom:9 }}>
                <div style={{ fontSize:9, color:T.accentTxt, marginBottom:5, letterSpacing:".07em" }}>
                  ✨ AI 맞춤 추천 (클릭해서 선택)
                </div>
                <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
                  {suggestedTopics.map((s, i) => (
                    <button key={i}
                      onClick={() => { setTopic(s.topic); setSuggestedTopics([]); }}
                      style={{ textAlign:"left", background:T.card2,
                        border:`1px solid ${T.accent}22`, borderRadius:7,
                        padding:"7px 11px", cursor:"pointer",
                        display:"flex", flexDirection:"column", gap:2 }}>
                      <div style={{ fontSize:11, color:T.text, fontWeight:600 }}>{s.topic}</div>
                      <div style={{ display:"flex", gap:6 }}>
                        <span style={{ fontSize:9, color:T.accentTxt,
                          background:`${T.accent}15`, borderRadius:4, padding:"1px 5px" }}>
                          {s.category}
                        </span>
                        <span style={{ fontSize:9, color:T.textGhost }}>⚡ {s.tension}</span>
                      </div>
                    </button>
                  ))}
                </div>
                <button onClick={()=>setSuggestedTopics([])}
                  style={{ marginTop:5, fontSize:9, color:T.textGhost, background:"none",
                    border:"none", cursor:"pointer" }}>
                  ✕ 닫기
                </button>
              </div>
            )}

            {showPresets && (() => {
              const cats = [...new Set(presets.map(p => p.category))];
              const currentCat = presetCatFilter || cats[0] || "";
              const filtered = presets.filter(p => p.category === currentCat);
              return (
                <div style={{ marginBottom:9 }}>
                  {/* 카테고리 탭 */}
                  <div style={{ display:"flex", gap:4, flexWrap:"wrap", marginBottom:6 }}>
                    {cats.map(c => (
                      <button key={c}
                        onClick={() => setPresetCatFilter(c)}
                        style={{ fontSize:9, padding:"2px 7px",
                          background: currentCat===c ? `${T.gold}22` : T.card2,
                          border: `1px solid ${currentCat===c ? T.gold+"55" : T.border2}`,
                          borderRadius:10, color: currentCat===c ? T.gold : T.textGhost,
                          cursor:"pointer" }}>
                        {c}
                      </button>
                    ))}
                  </div>
                  {/* 주제 목록 */}
                  <div style={{ display:"flex", flexDirection:"column", gap:3 }}>
                    {filtered.map(p => (
                      <button key={p.id}
                        onClick={() => { setTopic(p.topic); setShowPresets(false); }}
                        style={{ textAlign:"left", background:T.card2,
                          border:`1px solid ${T.border2}`, borderRadius:6,
                          padding:"5px 10px", color:T.textMid, fontSize:11,
                          cursor:"pointer", overflow:"hidden",
                          textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                        {p.topic}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}

            <textarea value={topic} onChange={e=>setTopic(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&e.metaKey)broadcast();}}
              placeholder="치열하게 토론할 주제를 입력하세요..." rows={3}
              style={{ width:"100%", background:T.card2, border:`1px solid ${T.border2}`, borderRadius:7, color:T.text, fontSize:13, padding:"10px 12px", resize:"none", boxSizing:"border-box", lineHeight:1.6, fontFamily:"inherit" }} />

            {/* 빠른 에이전트 조합 프리셋 */}
            <div style={{ display:"flex", gap:4, flexWrap:"wrap", marginBottom:6 }}>
              {QUICK_COMBOS.map(combo => (
                <button key={combo.label}
                  onClick={() => {
                    const validIds = combo.ids.filter(id => allAgents.some(a => a.id === id));
                    setSelCouncil(new Set(validIds));
                  }}
                  title={combo.label}
                  style={{ fontSize:9, padding:"2px 8px",
                    background:T.card2, border:`1px solid ${T.border2}`,
                    borderRadius:10, color:T.textGhost, cursor:"pointer" }}>
                  {combo.emoji} {combo.label.split(" ").slice(1).join(" ")}
                </button>
              ))}
            </div>

            {/* 에이전트 구성 요약 */}
            {selCouncil.size > 0 && (() => {
              const selectedAgents = allAgents.filter(a => selCouncil.has(a.id));
              const byGroup = selectedAgents.reduce((acc, a) => {
                (acc[a.group] = acc[a.group] || []).push(a);
                return acc;
              }, {} as Record<string, Agent[]>);
              return (
                <div style={{ marginTop:6, padding:"6px 10px",
                  background:`${T.accent}06`, borderRadius:7,
                  border:`1px solid ${T.accent}18`,
                  display:"flex", flexWrap:"wrap", gap:6, alignItems:"center" }}>
                  <span style={{ fontSize:9, color:T.textGhost, flexShrink:0 }}>구성:</span>
                  {Object.entries(byGroup).map(([grp, agents]) => {
                    const gm = agentGroupMeta.find(g => g.key === grp);
                    return (
                      <div key={grp} style={{ display:"flex", alignItems:"center", gap:3 }}>
                        <span style={{ fontSize:9, color:gm?.color ?? T.textGhost }}>
                          {gm?.emoji ?? "⬡"}
                        </span>
                        <div style={{ display:"flex", gap:2 }}>
                          {agents.slice(0, 5).map(a => (
                            <span key={a.id} style={{ fontSize:13 }} title={a.name_ko ?? a.name}>
                              {a.emoji}
                            </span>
                          ))}
                          {agents.length > 5 && (
                            <span style={{ fontSize:9, color:T.textGhost }}>+{agents.length-5}</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {selSec.size > 0 && (
                    <div style={{ display:"flex", alignItems:"center", gap:3 }}>
                      <span style={{ fontSize:9, color:T.gold }}>✦</span>
                      <div style={{ display:"flex", gap:2 }}>
                        {allAgents.filter(a => selSec.has(a.id)).slice(0,3).map(a => (
                          <span key={a.id} style={{ fontSize:13 }} title={a.name}>{a.emoji}</span>
                        ))}
                        {selSec.size > 3 && <span style={{ fontSize:9, color:T.gold }}>+{selSec.size-3}</span>}
                      </div>
                    </div>
                  )}
                  <span style={{ fontSize:9, color:T.textGhost, marginLeft:"auto" }}>
                    총 {selCouncil.size + selSec.size}명 · {debateRounds}라운드 ≈ {totalEst}발언
                    {costEstKrw > 0 && <span style={{ color:T.gold, marginLeft:4 }}>~₩{costEstKrw.toLocaleString()}</span>}
                  </span>
                </div>
              );
            })()}

            {attachments.length>0 && (
              <div style={{ display:"flex", flexWrap:"wrap", gap:5, marginTop:7 }}>
                {attachments.map(att=>(
                  <span key={att.id} style={{ display:"inline-flex", alignItems:"center", gap:4, padding:"2px 8px", background:T.card2, border:`1px solid ${T.border2}`, borderRadius:14, fontSize:10, color:T.textMid }}>
                    {att.type==="image"?"🖼️":att.type==="link"?"🔗":"📄"}
                    <span style={{ maxWidth:120, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{att.type==="link"?(att.title||att.url):att.filename}</span>
                    <button onClick={()=>setAttachments(p=>p.filter(a=>a.id!==att.id))} style={{ background:"none", border:"none", cursor:"pointer", color:T.textFaint, fontSize:12, padding:0 }}>×</button>
                  </span>
                ))}
              </div>
            )}

            <div style={{ display:"flex", gap:6, marginTop:9, alignItems:"center", flexWrap:"wrap" }}>
              <button onClick={()=>fileInputRef.current?.click()} style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, padding:"5px 10px", color:T.textDim, fontSize:11, cursor:"pointer" }}>📎 파일</button>
              <input ref={fileInputRef} type="file" multiple style={{ display:"none" }} onChange={e=>handleFileUpload(e.target.files)} />
              <div style={{ display:"flex", gap:4, flex:1, minWidth:140 }}>
                <input value={linkInput} onChange={e=>setLinkInput(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")handleAddLink();}} placeholder="🔗 웹링크..."
                  style={{ flex:1, background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, padding:"5px 9px", color:T.text, fontSize:11, fontFamily:"inherit" }} />
                <button onClick={handleAddLink} disabled={!linkInput.trim()||linkFetching} style={{ background:T.card2, border:`1px solid ${T.border2}`, borderRadius:6, padding:"5px 9px", color:T.textDim, fontSize:11, cursor:"pointer" }}>{linkFetching?"⟳":"추가"}</button>
              </div>
              {(()=>{
                const _ch = channels.find(c=>c.id===activeChannelId)||channels[0];
                const _posting = !!_ch?.posting;
                const _color = _ch?.color || CHANNEL_COLORS[0];
                // 선택된 에이전트 요약 칩
                const selSummary = agentGroupMeta
                  .filter(g => g.key !== "secretary")
                  .map(g => ({
                    ...g,
                    cnt: allAgents.filter(a => a.group === g.key && selCouncil.has(a.id)).length,
                  }))
                  .filter(g => g.cnt > 0);
                return (
                  <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
                    {/* 참여자 요약 칩 */}
                    {selSummary.length > 0 && (
                      <div style={{ display:"flex", flexWrap:"wrap", gap:4, alignItems:"center" }}>
                        {selSummary.map(g => (
                          <div key={g.key} style={{ display:"flex", alignItems:"center", gap:3,
                            padding:"2px 7px", borderRadius:9,
                            background:`${g.color}18`, border:`1px solid ${g.color}33`,
                            fontSize:9, color:g.color }}>
                            {g.emoji} {g.label} {g.cnt}
                          </div>
                        ))}
                        {selSec.size > 0 && (
                          <div style={{ display:"flex", alignItems:"center", gap:3,
                            padding:"2px 7px", borderRadius:9,
                            background:`${T.gold}15`, border:`1px solid ${T.gold}33`,
                            fontSize:9, color:T.gold }}>
                            ✦ 간사단 {selSec.size}
                          </div>
                        )}
                        <span style={{ fontSize:9, color:T.textGhost }}>
                          총 {selCouncil.size + selSec.size}명
                        </span>
                      </div>
                    )}
                    {/* 토론 시작 불가 안내 */}
                    {!_posting && selCouncil.size === 0 && (
                      <div style={{ fontSize:9, color:T.textGhost, textAlign:"center" }}>
                        ← 에이전트를 선택하세요
                      </div>
                    )}
                    {!_posting && selCouncil.size > 0 && !topic.trim() && (
                      <div style={{ fontSize:9, color:T.textGhost, textAlign:"center" }}>
                        위에 주제를 입력하세요
                      </div>
                    )}
                    <button onClick={broadcast}
                      disabled={!topic.trim()||_posting||selCouncil.size===0}
                      title={!topic.trim()?"주제를 입력하세요":selCouncil.size===0?"에이전트를 선택하세요":"토론 시작 (Ctrl+Enter)"}
                      style={{ background: (!topic.trim()||selCouncil.size===0) ? T.card2
                          : _posting ? T.card2 : `${_color}dd`,
                        color: (!topic.trim()||selCouncil.size===0||_posting) ? T.textFaint : "#fff",
                        border:`1px solid ${(!topic.trim()||selCouncil.size===0||_posting)?T.border:_color}`,
                        borderRadius:7, padding:"7px 17px",
                        cursor:(!topic.trim()||_posting||selCouncil.size===0)?"not-allowed":"pointer",
                        fontWeight:700, fontSize:12, whiteSpace:"nowrap",
                        opacity: (!topic.trim()||selCouncil.size===0) ? .5 : 1,
                        transition:"all .2s" }}>
                      {_posting ? "⟳ 진행 중..." : (
                        _ch ? `⬡ ${_ch.label.slice(0,10)} 시작` : "⬡ Broadcast"
                      )}
                    </button>
                  </div>
                );
              })()}
            </div>

            {(()=>{
              const ch=channels.find(c=>c.id===activeChannelId)||channels[0];
              return ch?.statusMsg ? (
                <div style={{ marginTop:7, fontSize:11, color:ch.posting?T.accentTxt:"#ef9a9a", display:"flex", alignItems:"center", gap:6 }}>
                  {ch.posting&&<span style={{ animation:"spin 1s linear infinite", display:"inline-block" }}>⟳</span>}
                  {ch.statusMsg}
                </div>
              ) : null;
            })()}
          </div>

          {/* Search */}
          {(channels.find(c=>c.id===activeChannelId)||channels[0])?.sessions.some(s=>s.phase==="done") && (
            <div style={{ marginBottom:12 }}>
              {(()=>{
                const _ch = channels.find(c=>c.id===activeChannelId)||channels[0];
                const _sq = _ch?.searchQuery || "";
                return <input value={_sq}
                  onChange={e=>{ if(_ch) updateChannel(_ch.id, c=>({...c, searchQuery:e.target.value})); }}
                  placeholder="🔍 현재 채널 발언 검색..."
                  style={{ width:"100%", background:T.card, border:`1px solid ${_sq?T.gold+"55":T.border}`, borderRadius:8, padding:"7px 13px", color:T.text, fontSize:12, boxSizing:"border-box", fontFamily:"inherit" }} />;
              })()}
            </div>
          )}

          {/* 모바일: 사이드바 토글 버튼 */}
          {isMobile && (
            <div style={{ display:"flex", alignItems:"center", gap:8,
              marginBottom:6, padding:"4px 0" }}>
              <button onClick={() => setSidebarOpen(p => !p)}
                style={{ background:T.card2, border:`1px solid ${T.border}`,
                  borderRadius:6, padding:"5px 10px", color:T.text,
                  fontSize:14, cursor:"pointer" }}>
                ☰
              </button>
              <span style={{ fontSize:11, fontWeight:700, color:T.accentTxt }}>
                ⬡ Council Hub
              </span>
            </div>
          )}

          {/* ── 채널 탭 바 ─────────────────────────────────────────────── */}
          <div style={{ display:"flex", gap:4, marginBottom:8,
            overflowX:"auto", paddingBottom:2,
            scrollbarWidth:"none", /* Firefox */
          }}
            onWheel={e=>{ e.currentTarget.scrollLeft += e.deltaY * 0.5; }}
          >
            {channels.map(ch => {
              const isActive = ch.id === activeChannelId;
              const totalEx = ch.sessions.reduce((a,s)=>a+s.rounds.reduce((b,r)=>b+r.exchanges.length,0),0);
              const totalCost = ch.sessions.reduce((a,s)=>a+s.rounds.reduce((b,r)=>
                b+r.exchanges.reduce((c,e)=>c+(e.costUsd||0),0),0),0);
              const latestTokens = Object.values(ch.roundMeta).reduce((a:number,m:any)=>
                Math.max(a, m.estimated_tokens||0), 0) as number;
              const hasActivity = ch.posting || totalEx > 0;
              const chColor = ch.color || CHANNEL_COLORS[0];
              return (
                <div key={ch.id} onClick={()=>setActiveChannelId(ch.id)}
                  onContextMenu={e => {
                    e.preventDefault();
                    setCtxMenu({ channelId: ch.id, x: e.clientX, y: e.clientY });
                  }}
                  style={{
                  display:"flex", flexDirection:"column", gap:2,
                  background: isActive ? T.card : T.card2,
                  border:`1px solid ${isActive ? chColor+"99" : T.border}`,
                  borderRadius:8, padding:"5px 9px 5px 11px", cursor:"pointer",
                  minWidth:90, maxWidth:175, transition:"all .15s",
                  boxShadow: isActive ? `0 0 0 1.5px ${chColor}44` : "none",
                  animation:"fadeIn .2s ease", position:"relative", overflow:"hidden",
                }}>
                  {/* 채널 색상 바 (좌측) — 클릭 시 색상 순환 */}
                  <div
                    onClick={e=>{ e.stopPropagation();
                      const ci = CHANNEL_COLORS.indexOf(chColor);
                      const next = CHANNEL_COLORS[(ci+1)%CHANNEL_COLORS.length];
                      updateChannel(ch.id, c=>({...c, color:next}));
                    }}
                    title="클릭으로 채널 색상 변경"
                    style={{ position:"absolute", left:0, top:0, bottom:0, width:5,
                      background: isActive ? chColor : chColor+"66",
                      borderRadius:"8px 0 0 8px", transition:"all .15s", cursor:"pointer",
                      zIndex:1 }} />

                  {/* 탭 제목 */}
                  <div style={{ display:"flex", alignItems:"center", gap:3 }}>
                    {ch.editingLabel ? (
                      <input
                        autoFocus
                        defaultValue={ch.label}
                        onClick={e=>e.stopPropagation()}
                        onBlur={e=>updateChannel(ch.id, c=>({...c, label:e.target.value.slice(0,20)||"새 토론", editingLabel:false}))}
                        onKeyDown={e=>{ if(e.key==="Enter"||e.key==="Escape") (e.target as HTMLInputElement).blur(); }}
                        style={{ flex:1, fontSize:10, background:"transparent",
                          border:`1px solid ${chColor}88`, borderRadius:4,
                          color:T.text, padding:"1px 4px", outline:"none", fontFamily:"inherit" }}
                      />
                    ) : (
                      <span
                        onDoubleClick={e=>{ e.stopPropagation(); updateChannel(ch.id, c=>({...c, editingLabel:true})); }}
                        title={(() => {
                          const lastTopic = ch.sessions.length > 0
                            ? ch.sessions[ch.sessions.length - 1].topic
                            : "";
                          return lastTopic
                            ? `${ch.label || "새 토론"}\n최근: ${lastTopic.slice(0, 60)}`
                            : "더블클릭으로 이름 편집";
                        })()}
                        style={{ fontSize:10, color: isActive ? T.text : T.textDim,
                          fontWeight: isActive ? 700 : 400, flex:1, overflow:"hidden",
                          textOverflow:"ellipsis", whiteSpace:"nowrap", cursor:"text" }}>
                        {ch.posting
                          ? <span style={{ animation:"pulse 1s infinite", color:chColor }}>● </span>
                          : (ch.interrupted ? "↺ " : "⬡ ")}
                        {ch.label || "새 토론"}
                        {ch.posting && ch.activeAgentIds?.length > 0 && (() => {
                          const activeAg = allAgents.find(a => a.id === ch.activeAgentIds[0]);
                          return activeAg ? (
                            <span style={{ marginLeft:3, fontSize:10, opacity:.8 }}
                              title={`${(activeAg as any).name_ko||activeAg.name} 응답 중`}>
                              {activeAg.emoji}
                            </span>
                          ) : null;
                        })()}
                      </span>
                    )}
                    <button onClick={e=>{ e.stopPropagation(); removeChannel(ch.id); }}
                      style={{ background:"none", border:"none", color:T.textGhost,
                        fontSize:9, cursor:"pointer", padding:"0 1px", lineHeight:1, flexShrink:0 }}>✕</button>
                  </div>

                  {/* 탭 메타 */}
                  {hasActivity && (
                    <div style={{ display:"flex", gap:4, flexWrap:"wrap" }}>
                      <span style={{ fontSize:8, color:T.textGhost }}>⬡{totalEx}발언</span>
                      {totalCost > 0 && (
                        <span style={{ fontSize:8, color: totalCost>0.1?"#ef9a9a":"#a5d6a7" }}>
                          ${totalCost.toFixed(4)}
                        </span>
                      )}
                      {latestTokens > 0 && (
                        <span style={{ fontSize:8,
                          color: latestTokens>100000?"#ffa726":latestTokens>50000?"#fff176":T.textGhost }}>
                          ~{(latestTokens/1000).toFixed(0)}K
                        </span>
                      )}
                    </div>
                  )}

                  {/* 진행 중 인디케이터 */}
                  {ch.posting && (
                    <div style={{ position:"absolute", bottom:0, left:0, right:0, height:2,
                      background:`linear-gradient(90deg,${chColor},${chColor}00)`,
                      borderRadius:"0 0 8px 8px", animation:"pulse 1.5s ease infinite" }} />
                  )}
                </div>
              );
            })}
            {channels.length < MAX_CHANNELS && (
              <button onClick={()=>addChannel()}
                title={`채널 추가 (Ctrl+T) · 현재 ${channels.length}/${MAX_CHANNELS}`}
                style={{ background:T.card2, border:`1px dashed ${T.border}`,
                  borderRadius:7, padding:"4px 10px", color:T.textGhost,
                  fontSize:10, cursor:"pointer" }}>
                ＋ 채널 추가
              </button>
            )}
          </div>

          {/* ── 현재 채널 피드 ─────────────────────────────────────────── */}
          {/* 현재 채널 컬러 스트라이프 */}
          {channels.length > 0 && (()=>{
            const _ch = channels.find(c=>c.id===activeChannelId)||channels[0];
            return (
              <div style={{ height:3, borderRadius:2, marginBottom:10,
                background:`linear-gradient(90deg,${_ch.color||CHANNEL_COLORS[0]},${_ch.color||CHANNEL_COLORS[0]}33)`,
                transition:"background .3s ease" }} />
            );
          })()}

          {channels.length === 0 ? (
            <div style={{ textAlign:"center", padding:"60px 20px", color:T.textGhost }}>
              <div style={{ fontSize:36, marginBottom:10 }}>⬡</div>
              <div style={{ fontSize:13, color:T.textFaint }}>토론을 시작하면 채널이 자동 생성됩니다</div>
              <div style={{ fontSize:10, marginTop:4, color:T.textGhost }}>
                또는 위 [＋ 채널 추가]로 먼저 채널을 만들어 주제별로 분리하세요
              </div>
              {interruptedSessions.length > 0 && (
                <button onClick={()=>setShowInterrupted(true)}
                  style={{ marginTop:16, background:"#ef535011", border:"1px solid #ef535033",
                    borderRadius:8, padding:"8px 16px", color:"#ef9a9a", fontSize:11, cursor:"pointer" }}>
                  ↺ {interruptedSessions.length}개 중단된 세션 복구하기
                </button>
              )}
            </div>
          ) : (() => {
            const ch = channels.find(c=>c.id===activeChannelId) || channels[0];
            if (!ch) return null;
            return (
              <div>
                {/* 채널 상태 바 */}
                {(ch.statusMsg || ch.posting) && (
                  <div style={{ marginBottom:8, fontSize:11,
                    color: ch.posting ? T.accentTxt : "#ef9a9a",
                    display:"flex", alignItems:"center", gap:6 }}>
                    {ch.posting && <span style={{ animation:"spin 1s linear infinite", display:"inline-block" }}>⟳</span>}
                    {ch.statusMsg}
                  </div>
                )}
                {/* 다음 주제 제안 */}
                {!ch.posting && ch.suggestedTopics && ch.suggestedTopics.length > 0 && (
                  <div style={{ marginBottom:10, padding:"8px 10px",
                    background:`${T.gold}08`, border:`1px solid ${T.gold}22`,
                    borderRadius:8 }}>
                    <div style={{ fontSize:9, color:T.gold, marginBottom:6, letterSpacing:".07em" }}>
                      💡 다음 토론 주제 제안
                    </div>
                    <div style={{ display:"flex", flexDirection:"column", gap:4 }}>
                      {ch.suggestedTopics.map((t, i) => (
                        <button key={i} onClick={() => {
                          setTopic(t);
                          updateChannel(ch.id, c => ({...c, suggestedTopics: []}));
                        }} style={{ textAlign:"left", background:T.card2,
                          border:`1px solid ${T.border}`, borderRadius:6,
                          padding:"5px 10px", color:T.textMid, fontSize:11,
                          cursor:"pointer" }}>
                          {t}
                        </button>
                      ))}
                    </div>
                    <button onClick={() => updateChannel(ch.id, c => ({...c, suggestedTopics:[]}))}
                      style={{ marginTop:5, fontSize:9, color:T.textGhost,
                        background:"none", border:"none", cursor:"pointer", padding:0 }}>
                      ✕ 닫기
                    </button>
                  </div>
                )}
                {/* 세션 피드 */}
                {ch.sessions.length === 0 ? (
                  <div style={{ textAlign:"center", padding:"40px 20px", color:T.textGhost }}>
                    <div style={{ fontSize:11 }}>주제를 입력하고 토론을 시작하세요</div>
                  </div>
                ) : (
                  [...ch.sessions]
                    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0))
                    .map(s => (
                    <SessionPost key={s.id} session={s} agentMap={agentMap} allTags={allTags}
                      onDelete={()=>{
                        updateChannel(ch.id, c => ({ ...c, sessions: c.sessions.filter(x=>x.id!==s.id) }));
                        deleteSession(s.id).catch(()=>{});
                      }}
                      onPin={() => updateChannel(ch.id, c => ({
                        ...c,
                        sessions: c.sessions.map(x => x.id===s.id ? {...x, pinned: !x.pinned} : x)
                      }))}
                      onRetro={() => setRetroSession({ id: s.id, topic: s.topic })}
                      onVerdict={() => setVerdictSession({ id: s.id, topic: s.topic })}
                      onQuoteTopic={(text) => { setTopic(text); }}
                      onBookmark={addBookmark}
                      bookmarks={bookmarks}
                      searchQuery={ch.searchQuery || ""} />
                  ))
                )}
                {/* 자동 스크롤 앵커 */}
                <div ref={feedBottomRef} style={{ height:1 }} />
              </div>
            );
          })()}
        </div>

        {/* 자동 스크롤 고정 버튼 */}
        {!autoScroll && (
          <button
            onClick={() => {
              setAutoScroll(true);
              feedBottomRef.current?.scrollIntoView({ behavior:"smooth" });
            }}
            style={{ position:"fixed", bottom:24, right:24, zIndex:300,
              background:T.accent, border:"none", borderRadius:24,
              padding:"8px 16px", color:"white", fontSize:11,
              cursor:"pointer", boxShadow:"0 4px 16px #0006",
              display:"flex", alignItems:"center", gap:6 }}>
            ⬇ 최신 발언으로
          </button>
        )}

        {/* Modals */}
        {showPipeline && <PipelinePanel onClose={()=>setShowPipeline(false)} />}
        {showQueue && <QueuePanel agents={agents} onClose={()=>setShowQueue(false)} />}
        {showAnalytics && <AnalyticsPanel onClose={()=>setShowAnalytics(false)} />}
        {showBench && (() => {
          const ch = channels.find(c=>c.id===activeChannelId) || channels[0];
          return ch ? (
            <BenchPanel
              benchIds={ch.benchAgentIds} activeIds={ch.activeAgentIds}
              agentMap={agentMap} debateEvents={ch.debateEvents} digestMap={ch.digestMap}
              T={T} onClose={()=>setShowBench(false)} />
          ) : null;
        })()}
        {showAdvancedDebate && (()=>{
          const _ch = channels.find(c=>c.id===activeChannelId)||channels[0];
          const _cfg = _ch?.config;
          const _upd = (patch: Partial<DebateChannelConfig>) => {
            if (_ch) updateChannel(_ch.id, c=>({...c, config:{...c.config,...patch}}));
            if (patch.swapEveryN  !== undefined) setSwapEveryN(patch.swapEveryN);
            if (patch.swapCount   !== undefined) setSwapCount(patch.swapCount);
            if (patch.enableOpt   !== undefined) setEnableOpt(patch.enableOpt);
            if (patch.secFrame    !== undefined) setSecFrame(patch.secFrame);
            if (patch.secInterject!== undefined) setSecInterject(patch.secInterject);
          };
          return (
            <AdvancedDebateConfig
              swapEveryN={_cfg?.swapEveryN ?? swapEveryN}
              setSwapEveryN={(v: number)=>_upd({swapEveryN:v})}
              swapCount={_cfg?.swapCount ?? swapCount}
              setSwapCount={(v: number)=>_upd({swapCount:v})}
              enableOpt={_cfg?.enableOpt ?? enableOpt}
              setEnableOpt={(v: boolean)=>_upd({enableOpt:v})}
              secFrame={_cfg?.secFrame ?? secFrame}
              setSecFrame={(v: boolean)=>_upd({secFrame:v})}
              secInterject={_cfg?.secInterject ?? secInterject}
              setSecInterject={(v: boolean)=>_upd({secInterject:v})}
              T={T} onClose={()=>setShowAdvancedDebate(false)}
              channelLabel={_ch?.label}
            />
          );
        })()}
        {showCompare && <ComparePanel allSessions={channels.flatMap(c=>c.sessions.map(s=>({...s,_channelLabel:c.label,_channelColor:c.color})))} onClose={()=>setShowCompare(false)} />}
        {showHistory && <HistoryPanel
          onLoadSession={s=>{
            // 히스토리 불러오기 → 새 채널에 표시
            if(channels.length < MAX_CHANNELS){
              const ch = newChannel(s.topic, s.topic);
              setChannels(p=>[...p,{...ch,sessions:[s]}]);
              setActiveChannelId(ch.id);
            } else {
              // 채널 꽉 참 → 현재 채널에 추가
              updateChannel(activeChannelId, c=>({...c, sessions:[...c.sessions, s]}));
            }
          }}
          onLoadToCurrentChannel={s=>{
            // 현재 채널에 직접 로드
            updateChannel(activeChannelId, c=>({...c, sessions:[...c.sessions, s]}));
          }}
          activeChannelLabel={(channels.find(c=>c.id===activeChannelId)||channels[0])?.label}
          canAddChannel={channels.length < MAX_CHANNELS}
          agentMap={agentMap}
          groupMeta={agentGroupMeta}
          onClose={()=>setShowHistory(false)} />}
        {showTemplates && <TemplatesPanel templates={templates} onLoad={loadTemplate} onSaveCurrent={saveCurrentAsTemplate} onDelete={delTemplate} onClose={()=>setShowTemplates(false)} />}
        {editingPersona && <PersonaEditor agent={editingPersona} onClose={()=>setEditingPersona(null)} />}
        {showCustomModal && <CustomAgentModal
          editAgent={editingCustom}
          onClose={() => { setShowCustomModal(false); setEditingCustom(undefined); setPendingGroupForNew("council"); }}
          onSaved={loadAll}
          groupMeta={agentGroupMeta}
          defaultGroup={pendingGroupForNew}
        />}
        {showGroupManager && <GroupManagerModal
          builtinMeta={agentGroupMeta.filter(g => BUILTIN_GROUP_KEYS.has(g.key))}
          customGroups={customGroups}
          onClose={() => setShowGroupManager(false)}
          onSaved={(newList) => {
            setCustomGroups(newList);
            const builtinKeys = BUILTIN_GROUP_KEYS;
            setAgentGroupMeta(prev => {
              const builtin = prev.filter(g => builtinKeys.has(g.key));
              const customMeta: AgentGroupMeta[] = newList.map(g => ({
                key: g.key, label: g.label, emoji: g.emoji,
                color: g.color, description: g.description,
              }));
              return [...builtin, ...customMeta];
            });
            // 새로 추가된 그룹이 있으면 자동 이동
            const prevKeys = new Set(customGroups.map(g => g.key));
            const newGroup = newList.find(g => !prevKeys.has(g.key));
            if (newGroup) {
              setSidebarGroupTab(newGroup.key);
              setShowGroupManager(false);
            }
          }}
        />}
        {agentChatTarget && (
          <AgentChatModal
            agent={agentChatTarget}
            agentMap={agentMap}
            onClose={() => setAgentChatTarget(null)}
            onStartDebate={(t) => {
              setTopic(t);
              setAgentChatTarget(null);
              if (!selCouncil.has(agentChatTarget.id)) {
                setSelCouncil(prev => new Set([...prev, agentChatTarget.id]));
              }
            }}
          />
        )}
        {agentDetailTarget && (
          <AgentDetailModal
            agent={agentDetailTarget}
            onClose={() => setAgentDetailTarget(null)}
            onChat={() => setAgentChatTarget(agentDetailTarget)}
            isSelected={agentDetailTarget.group === "secretary"
              ? selSec.has(agentDetailTarget.id)
              : selCouncil.has(agentDetailTarget.id)}
            onToggleSelect={() => {
              if (agentDetailTarget.group === "secretary") {
                setSelSec(prev => {
                  const n = new Set(prev);
                  n.has(agentDetailTarget.id) ? n.delete(agentDetailTarget.id) : n.add(agentDetailTarget.id);
                  return n;
                });
              } else {
                setSelCouncil(prev => {
                  const n = new Set(prev);
                  n.has(agentDetailTarget.id) ? n.delete(agentDetailTarget.id) : n.add(agentDetailTarget.id);
                  return n;
                });
              }
            }}
            onEdit={agentDetailTarget.isCustom
              ? () => { setEditingCustom(agentDetailTarget); setShowCustomModal(true); }
              : () => setEditingPersona(agentDetailTarget)
            }
            onCompare={() => {
              setPersonaCompareAgents(prev => {
                const exists = prev.some(a => a.id === agentDetailTarget.id);
                if (exists) return prev;
                return [...prev, agentDetailTarget].slice(-4);
              });
            }}
          />
        )}
        {showKeyboardGuide && <KeyboardGuideModal onClose={() => setShowKeyboardGuide(false)} />}
        {personaCompareAgents.length > 0 && (
          <AgentPersonaCompareModal
            agents={personaCompareAgents}
            onClose={() => setPersonaCompareAgents([])}
          />
        )}
        {/* 모바일 사이드바 배경 오버레이 */}
        {isMobile && sidebarOpen && (
          <div onClick={() => setSidebarOpen(false)}
            style={{ position:"fixed", inset:0, background:"#000000aa",
              zIndex:399 }} />
        )}

        {/* 채널 탭 우클릭 컨텍스트 메뉴 */}
        {ctxMenu && (() => {
          const ch = channels.find(c => c.id === ctxMenu.channelId);
          if (!ch) return null;
          return (
            <>
              <div onClick={() => setCtxMenu(null)}
                style={{ position:"fixed", inset:0, zIndex:498 }} />
              <div style={{ position:"fixed", left:ctxMenu.x, top:ctxMenu.y,
                zIndex:499, background:T.card, border:`1px solid ${T.border}`,
                borderRadius:8, boxShadow:"0 4px 24px #0006",
                minWidth:160, overflow:"hidden" }}>
                {/* 색상 팔레트 */}
                <div style={{ padding:"8px 10px", borderBottom:`1px solid ${T.border}` }}>
                  <div style={{ fontSize:9, color:T.textGhost, marginBottom:5 }}>채널 색상</div>
                  <div style={{ display:"flex", flexWrap:"wrap", gap:4 }}>
                    {["#5c6bc0","#00897b","#f57c00","#c62828","#6a1b9a","#1565c0",
                      "#00695c","#e65100","#ad1457","#2e7d32","#4527a0","#0277bd"].map(color => (
                      <button key={color} onClick={() => {
                        updateChannel(ch.id, c => ({...c, color}));
                        setCtxMenu(null);
                      }} style={{ width:16, height:16, borderRadius:"50%",
                        background:color, border:`2px solid ${ch.color===color ? "white" : "transparent"}`,
                        cursor:"pointer" }} />
                    ))}
                  </div>
                </div>
                {[
                  { icon:"📋", label:"채널 복제", action: () => {
                    const newCh = { ...ch, id: `ch-${Date.now()}`,
                      label:`${ch.label} (복사)`, sessions:[], posting:false };
                    // @ts-ignore
                    setChannels(p => [...p, newCh]);
                    setCtxMenu(null);
                  }},
                  { icon:"📥", label:"이 채널 설정 가져오기", action: () => {
                    // 이 채널의 에이전트 설정을 현재 선택에 복사
                    if (ch.config?.council_ids?.length) {
                      setSelCouncil(new Set(ch.config.council_ids));
                    }
                    if (ch.config?.secretary_ids?.length) {
                      setSelSec(new Set(ch.config.secretary_ids));
                    }
                    if (ch.config?.rounds) setDebateRounds(ch.config.rounds);
                    setCtxMenu(null);
                  }},
                  { icon:"🗑", label:"세션 모두 삭제", action: () => {
                    if (!confirm("이 채널의 모든 세션을 삭제할까요?")) return;
                    updateChannel(ch.id, c => ({...c, sessions:[]}));
                    setCtxMenu(null);
                  }},
                  { icon:"✕", label:"채널 닫기", action: () => {
                    removeChannel(ch.id);
                    setCtxMenu(null);
                  }},
                ].map(item => (
                  <button key={item.label} onClick={item.action}
                    style={{ display:"flex", alignItems:"center", gap:8,
                      width:"100%", padding:"7px 12px", background:"none",
                      border:"none", cursor:"pointer", color:T.textMid,
                      fontSize:11, textAlign:"left" }}
                    onMouseEnter={e => (e.currentTarget.style.background = T.card2)}
                    onMouseLeave={e => (e.currentTarget.style.background = "")}>
                    <span>{item.icon}</span>
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </>
          );
        })()}
        {showWebhooks && <WebhookSettingsModal onClose={() => setShowWebhooks(false)} />}

        {/* ── 북마크 패널 ── */}
        {showBookmarks && (
          <div style={{ position:"fixed", inset:0, background:"#000000aa", zIndex:500,
            display:"flex", alignItems:"center", justifyContent:"center" }}
            onClick={() => setShowBookmarks(false)}>
            <div style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:12,
              width:"min(560px,95vw)", maxHeight:"80vh", display:"flex", flexDirection:"column" }}
              onClick={e => e.stopPropagation()}>
              <div style={{ padding:"14px 20px", borderBottom:`1px solid ${T.border}`,
                display:"flex", alignItems:"center", gap:10, flexShrink:0 }}>
                <span style={{ fontSize:20 }}>🔖</span>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:13, fontWeight:700, color:T.text }}>북마크</div>
                  <div style={{ fontSize:9, color:T.textGhost }}>{bookmarks.length}개 저장됨 · localStorage</div>
                </div>
                {bookmarks.length > 0 && (
                  <button onClick={() => {
                    if (confirm("모든 북마크를 삭제할까요?")) {
                      setBookmarks([]);
                      try { localStorage.removeItem("council_bookmarks"); } catch {}
                    }
                  }} style={{ fontSize:10, color:"#ef9a9a66", background:"none", border:"none", cursor:"pointer" }}>전체 삭제</button>
                )}
                <button onClick={() => setShowBookmarks(false)}
                  style={{ background:"none", border:"none", color:T.textDim, fontSize:18, cursor:"pointer" }}>✕</button>
              </div>
              <div style={{ overflowY:"auto", flex:1, padding:"10px 12px" }}>
                {bookmarks.length === 0 ? (
                  <div style={{ textAlign:"center", padding:"40px 0", color:T.textGhost }}>
                    <div style={{ fontSize:32, marginBottom:8 }}>🔖</div>
                    <div style={{ fontSize:12 }}>발언 카드의 📌 버튼으로 북마크를 추가하세요</div>
                  </div>
                ) : [...bookmarks].reverse().map((bm, i) => (
                  <div key={i} style={{ padding:"10px 12px", marginBottom:6,
                    background:T.card2, borderRadius:8, border:`1px solid ${T.border}`,
                    position:"relative" }}>
                    <div style={{ fontSize:10, color:T.accentTxt, marginBottom:4, display:"flex", gap:8 }}>
                      <span>{bm.agentName}</span>
                      <span style={{ color:T.textGhost }}>라운드 {bm.roundNum}</span>
                      <span style={{ color:T.textGhost, marginLeft:"auto" }}>
                        {new Date(bm.ts).toLocaleDateString("ko-KR")}
                      </span>
                    </div>
                    <div style={{ fontSize:12, color:T.textMid, lineHeight:1.7 }}>
                      {bm.text.slice(0, 200)}{bm.text.length > 200 ? "..." : ""}
                    </div>
                    <div style={{ display:"flex", gap:6, marginTop:6 }}>
                      <button onClick={() => {
                        const snippet = bm.text.slice(0, 120).replace(/\n/g, " ").trim();
                        setTopic(`"${snippet}..." 에 대한 토론`);
                        setShowBookmarks(false);
                      }} style={{ fontSize:9, padding:"2px 8px",
                        background:`${T.accent}15`, border:`1px solid ${T.accent}33`,
                        borderRadius:4, color:T.accentTxt, cursor:"pointer" }}>
                        💬→ 토론 주제로
                      </button>
                      <button onClick={() => setBookmarks(p => {
                        const next = p.filter((_, j) => j !== bookmarks.length - 1 - i);
                        try { localStorage.setItem("council_bookmarks", JSON.stringify(next)); } catch {}
                        return next;
                      })} style={{ fontSize:9, padding:"2px 6px",
                        background:"none", border:"none",
                        color:"#ef9a9a66", cursor:"pointer" }}>✕</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ── 커맨드 팔레트 (Ctrl+K) ── */}
        {showCmdPalette && (() => {
          const cmds = [
            { icon:"🌐", label:"LLM 프로바이더 설정",  action: () => { setShowLLMSettings(true); setShowCmdPalette(false); } },
            { icon:"🔔", label:"웹훅 설정",             action: () => { setShowWebhooks(true); setShowCmdPalette(false); } },
            { icon:"📊", label:"그룹 통계 보기",        action: () => { setShowGroupStats(true); setShowCmdPalette(false); } },
            { icon:"📋", label:"토론 히스토리",         action: () => { setShowHistory(true); setShowCmdPalette(false); } },
            { icon:"🔖", label:`북마크 (${bookmarks.length}개)`, action: () => { setShowBookmarks(true); setShowCmdPalette(false); } },
            { icon:"⬡ +", label:"새 채널 추가",        action: () => { if(channels.length < MAX_CHANNELS) addChannel(); setShowCmdPalette(false); } },
            { icon:"🌙", label:`${dark?"라이트":"다크"} 모드 전환`, action: () => { setDark(p=>!p); setShowCmdPalette(false); } },
            { icon:"★+", label:"커스텀 에이전트 추가", action: () => { setEditingCustom(undefined); setShowCustomModal(true); setShowCmdPalette(false); } },
            { icon:"⌨",  label:"키보드 단축키",        action: () => { setShowKeyboardGuide(true); setShowCmdPalette(false); } },
            // 채널 목록
            ...channels.map(ch => ({
              icon: ch.posting ? "●" : "⬡",
              label: `채널 이동: ${ch.label||"새 토론"}`,
              action: () => { setActiveChannelId(ch.id); setShowCmdPalette(false); }
            })),
            // 최근 주제
            ...recentTopics.slice(0, 5).map(t => ({
              icon: "🕐",
              label: `최근 주제: ${t.slice(0, 40)}${t.length>40?"...":""}`,
              action: () => { setTopic(t); setShowCmdPalette(false); }
            })),
            // 빠른 조합 프리셋
            ...QUICK_COMBOS.map(combo => ({
              icon: combo.emoji,
              label: `에이전트: ${combo.label}`,
              action: () => {
                const validIds = combo.ids.filter(id => allAgents.some(a => a.id === id));
                setSelCouncil(new Set(validIds));
                setShowCmdPalette(false);
              }
            })),
          ];
          const [q, setQ] = useState("");
          const filtered = q ? cmds.filter(c => c.label.toLowerCase().includes(q.toLowerCase())) : cmds;
          return (
            <div style={{ position:"fixed", inset:0, background:"#000000cc", zIndex:600,
              display:"flex", alignItems:"flex-start", justifyContent:"center",
              paddingTop:"15vh" }} onClick={() => setShowCmdPalette(false)}>
              <div style={{ background:T.card, border:`1px solid ${T.border}`,
                borderRadius:12, width:"min(520px,92vw)", overflow:"hidden",
                boxShadow:"0 24px 80px #000a" }}
                onClick={e => e.stopPropagation()}>
                <input autoFocus value={q} onChange={e => setQ(e.target.value)}
                  placeholder="명령어 검색... (Ctrl+K로 닫기)"
                  onKeyDown={e => { if(e.key==="Escape") setShowCmdPalette(false); if(e.key==="Enter"&&filtered[0]) filtered[0].action(); }}
                  style={{ width:"100%", padding:"14px 18px", background:"none",
                    border:"none", borderBottom:`1px solid ${T.border}`,
                    color:T.text, fontSize:14, fontFamily:"inherit", outline:"none" }} />
                <div style={{ maxHeight:320, overflowY:"auto" }}>
                  {filtered.map((cmd, i) => (
                    <button key={i} onClick={cmd.action}
                      style={{ display:"flex", alignItems:"center", gap:12,
                        width:"100%", padding:"10px 18px", background:"none",
                        border:"none", borderBottom:`1px solid ${T.border}22`,
                        cursor:"pointer", color:T.textMid, fontSize:13, textAlign:"left" }}
                      onMouseEnter={e => (e.currentTarget.style.background = T.card2)}
                      onMouseLeave={e => (e.currentTarget.style.background = "")}>
                      <span style={{ fontSize:16, minWidth:22 }}>{cmd.icon}</span>
                      <span>{cmd.label}</span>
                    </button>
                  ))}
                  {filtered.length === 0 && (
                    <div style={{ padding:"20px", textAlign:"center", color:T.textGhost, fontSize:12 }}>
                      명령어 없음
                    </div>
                  )}
                </div>
                <div style={{ padding:"6px 18px", fontSize:9, color:T.textGhost, borderTop:`1px solid ${T.border}`, background:T.card2 }}>
                  ↑↓ 이동 &nbsp;·&nbsp; Enter 실행 &nbsp;·&nbsp; Esc 닫기
                </div>
              </div>
            </div>
          );
        })()}
        {showGroupStats && <AgentGroupStatsModal onClose={() => setShowGroupStats(false)} />}
        {showLLMSettings && (
          <LLMSettingsModal
            onClose={() => setShowLLMSettings(false)}
            agentGroups={agentGroupMeta}
            agents={allAgents}
          />
        )}
        {showLLMSettings && (
          <LLMSettingsModal
            onClose={() => setShowLLMSettings(false)}
            agentGroups={agentGroupMeta}
            agents={[...agents, ...customAgents]}
          />
        )}
        {verdictSession && (
          <VerdictModal
            sessionId={verdictSession.id}
            topic={verdictSession.topic}
            onClose={() => setVerdictSession(null)}
            onSetTopic={(t) => {
              setTopic(t);
              setVerdictSession(null);
            }}
          />
        )}
        {retroSession && (
          <RetrospectiveModal
            sessionId={retroSession.id}
            topic={retroSession.topic}
            onClose={() => setRetroSession(null)}
            onSetTopic={(t) => { setTopic(t); setRetroSession(null); }}
            agentMap={agentMap}
          />
        )}
        {showInterrupted && interruptedSessions.length > 0 && (
          <InterruptedSessionsPanel
            sessions={interruptedSessions}
            agentMap={agentMap}
            onResume={resumeSession}
            onDismiss={(sid) => setInterruptedSessions(p=>p.filter(s=>s.session_id!==sid))}
            T={T}
            onClose={()=>setShowInterrupted(false)} />
        )}
      </div>
    </GroupMetaCtx.Provider>
    </ThemeCtx.Provider>
  );
}
