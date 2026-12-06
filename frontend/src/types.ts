export interface Agent {
  id: number;
  name: string;
  name_ko?: string;
  handle: string;
  color: string;
  emoji: string;
  role: string;
  group: string;
  persona?: string;
  isCustom?: boolean;
}

export type DebatePhase = "idle" | "initial" | "debate" | "secretary" | "done";

export interface Exchange {
  agentId: number;
  text: string;
  round: number;
  roundLabel: string;
  streaming?: boolean;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  secMode?: string;   // v5: frame|synthesize|moderate|develop|summarize|minutes|report
  provider?: string;  // llm provider (anthropic|openai|gemini|grok|upstage|custom)
  model?: string;     // specific model id
  ts?: number;          // Unix timestamp ms
}

export interface Round {
  num: number;
  label: string;
  exchanges: Exchange[];
}

export interface SecretaryResponse {
  agentId: number;
  text: string;
  streaming?: boolean;
  secMode?: string;
}

export interface DebateSession {
  id: string;
  topic: string;
  createdAt: string;
  rounds: Round[];
  secResponses: SecretaryResponse[];
  phase: DebatePhase;
  currentRound: number;
  councilTotal: number;
  secTotal: number;
  thinkingAgentId: number | null;
  tags?: string[];
  pinned?: boolean;
}

export type AttachmentType = "image" | "file" | "link";

export interface Attachment {
  id: string;
  type: AttachmentType;
  filename?: string;
  path?: string;
  size?: number;
  preview?: string;
  url?: string;
  title?: string;
  content?: string;
}

export interface WSMessage {
  type: string;
  session_id?: string;
  agent_id?: number;
  round?: number;
  round_label?: string;
  is_secretary?: boolean;
  text?: string;
  full_text?: string;
  message?: string;
  input_tokens?: number;
  output_tokens?: number;
  cost_usd?: number;
}

export interface DebateConfig {
  topic: string;
  rounds: number;
  council_ids: number[];
  secretary_ids: number[];
  attachments: Attachment[];
  streaming: boolean;
  template_id?: string;
}

export interface PresetTopic {
  id: string;
  category: string;
  topic: string;
}

export interface AgentGroup {
  id: string;
  name: string;
  emoji: string;
  council_ids: number[];
  secretary_ids: number[];
}

export interface AgentGroupMeta {
  key: string;
  label: string;
  emoji: string;
  color: string;
  description: string;
}

export interface CustomGroup {
  key: string;
  label: string;
  emoji: string;
  color: string;
  description: string;
  sort_order: number;
  created_at?: string;
  isBuiltin?: boolean;   // 프론트에서 표시 전용
}

export interface DebateTemplate {
  id: string;
  name: string;
  description: string;
  council_ids: number[];
  secretary_ids: number[];
  rounds: number;
  streaming: boolean;
  tags: string[];
  created_at: string;
  used_count: number;
}

export interface AgentStat {
  agent_id: number;
  name: string;
  emoji: string;
  color: string;
  role: string;
  group: string;
  total_exchanges: number;
  total_words: number;
  total_chars: number;
  word_pct: number;
  rounds_participated: number[];
  mentions_made: Record<number, number>;
  mentions_received: Record<number, number>;
}

export interface SessionStats {
  session_id: string;
  topic: string;
  total_rounds: number;
  total_exchanges: number;
  total_sec_responses: number;
  total_words: number;
  agents: AgentStat[];
}

export interface TokenStats {
  session_id: string;
  total_input: number;
  total_output: number;
  total_cost_usd: number;
  per_agent: { agent_id:number; name:string; emoji:string; color:string; input_tokens:number; output_tokens:number; cost_usd:number }[];
}

export interface SessionMeta {
  id: string;
  topic: string;
  created_at: string;
  phase: string;
  total_exchanges: number;
  sec_count: number;
  round_count: number;
  tags: string[];
  participant_agent_ids?: number[];
}

export interface CustomAgentDraft {
  name: string;
  handle: string;
  color: string;
  emoji: string;
  role: string;
  group: string;
  persona: string;
  sort_order?: number;
}

// Reactions: key is "agentId:roundNum", value is { "👍": count }
export type Reactions = Record<string, Record<string, number>>;

// ─── Pipeline ─────────────────────────────────────────────────────────────────
export interface PipelineDoc {
  id: string;
  filename: string;
  source_type: string;
  total_chunks: number;
  ingested_at: string;
}

export interface RagChunk {
  chunk_id: number;
  doc_id: string;
  filename: string;
  text: string;
  chunk_type: string;
  bm25_score: number;
  rank: number;
}

// ─── Observability ────────────────────────────────────────────────────────────
export interface ObsTrace {
  id: number;
  session_id: string;
  agent_id: number;
  agent_name: string;
  round_num: number;
  query_text: string;
  rag_enabled: number;
  retrieved_count: number;
  chunk_summary: { chunk_id: number; filename: string; bm25_score: number; chars: number }[];
  injected_chars: number;
  injected_tokens_est: number;
  retrieval_ms: number;
  generation_ms: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  rag_warning: string;
  hallucination_risk: string;
  created_at: string;
}

export interface ObsSummary {
  session_id: string;
  trace_count: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_cost_usd: number;
  rag_assisted_exchanges: number;
  rag_assist_rate_pct: number;
  hallucination_risk_distribution: Record<string, number>;
  top_cited_documents: { filename: string; citations: number }[];
  avg_retrieval_ms: number;
  avg_generation_ms: number;
  total_injected_tokens_est: number;
  rag_cost_overhead_usd: number;
  tradeoff_note: string;
  agents: any[];
}

// ─── Scoring ─────────────────────────────────────────────────────────────────
export interface ArgScore {
  id: number;
  session_id: string;
  agent_id: number;
  agent_name: string;
  round_num: number;
  logic: number;
  evidence: number;
  persuasion: number;
  total: number;
  logic_reason: string;
  evidence_reason: string;
  persuasion_reason: string;
}

export interface ScoreLeaderboard {
  agent_id: number;
  agent_name: string;
  rounds_scored: number;
  avg_logic: number;
  avg_evidence: number;
  avg_persuasion: number;
  avg_total: number;
}

// ─── Stance ──────────────────────────────────────────────────────────────────
export interface StanceRecord {
  round_num: number;
  score: number;
  label: string;
  key_claim: string;
  shifted: boolean;
}

export interface AgentStance {
  agent_id: number;
  agent_name: string;
  initial_score: number;
  initial_label: string;
  final_score: number;
  final_label: string;
  total_shift: number;
  shift_direction: string;
  shifted_count: number;
  history: StanceRecord[];
}

// ─── Summary ─────────────────────────────────────────────────────────────────
export interface DebateSummary {
  session_id: string;
  one_liner: string;
  consensus: string[];
  open_issues: string[];
  best_arguments: { agent: string; quote: string; reason: string }[];
  suggested_next: string[];
  overall_verdict: string;
}

// ─── Queue ───────────────────────────────────────────────────────────────────
export interface QueueItem {
  id: string;
  label: string;
  status: "pending" | "running" | "done" | "failed" | "cancelled";
  priority: number;
  session_id: string;
  error_msg: string;
  post_tasks: string;
  elapsed_sec: number;
  created_at: string;
  started_at: string;
  finished_at: string;
  config?: any;
}

// ─── Multi-Channel (v9.1) ─────────────────────────────────────────────────────
export interface DebateChannelConfig {
  rounds: number;
  swapEveryN: number;
  swapCount: number;
  enableOpt: boolean;
  secFrame: boolean;
  secInterject: boolean;
  useStreaming: boolean;
  ragEnabled: boolean;
  debateRounds: number;
  council_ids?: number[];
  secretary_ids?: number[];
  savedCouncilIds?: number[];
  savedSecIds?: number[];
}

export interface DebateChannel {
  id: string;               // 채널 고유 ID (uuid)
  label: string;            // 탭 표시 이름 (주제 앞 20자)
  topic: string;
  sessions: DebateSession[];
  posting: boolean;
  statusMsg: string;
  // v5 상태
  activeAgentIds: number[];
  benchAgentIds: number[];
  debateEvents: any[];
  digestMap: Record<number, any>;
  roundMeta: Record<number, any>;
  // 채널별 설정
  config: DebateChannelConfig;
  searchQuery: string;
  // 채널 UI
  color: string;            // 탭 식별 컬러
  editingLabel?: boolean;   // 이름 편집 모드
  // 재개 관련
  interrupted?: boolean;
  resumeSessionId?: string;
  // 다음 주제 제안
  suggestedTopics?: string[];
}
