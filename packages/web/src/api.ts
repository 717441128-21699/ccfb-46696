/** 前端 API 类型与客户端,与服务端路由对应 */

const BASE = '/api';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const body = await resp.json();
  if (!resp.ok) throw new Error(body.error ?? `HTTP ${resp.status}`);
  return body as T;
}

export interface TraceEntry {
  iteration: number;
  tool: string;
  args: unknown;
  ok: boolean;
  result: unknown;
  error: string | null;
  startedAt: string;
  elapsedMs: number;
}

export interface ChatTurn {
  reply: string;
  trace: TraceEntry[];
  iterations: number;
}

export interface ChatMessageView {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  trace?: TraceEntry[];
  at: string;
  error?: boolean;
}

export const api = {
  meta: () => request<MetaResponse>('/meta'),
  chat: (sessionId: string, text: string) =>
    request<ChatTurn>('/chat', { method: 'POST', body: JSON.stringify({ session_id: sessionId, text }) }),
  resetSession: (sessionId: string) =>
    request<{ ok: boolean }>('/session/reset', { method: 'POST', body: JSON.stringify({ session_id: sessionId }) }),
  overview: (date?: string) => request<OverviewResponse>(`/overview${date ? `?date=${date}` : ''}`),
  memories: () => request<{ memories: MemoryView[] }>('/memories'),
  createMemory: (payload: Record<string, unknown>) =>
    request<{ ok: boolean }>('/memories', { method: 'POST', body: JSON.stringify(payload) }),
  deactivateMemory: (id: string) =>
    request<{ ok: boolean }>(`/memories/${id}`, { method: 'DELETE' }),
  reference: () => request<ReferenceResponse>('/reference'),
  notifications: () => request<{ notifications: NotificationView[] }>('/notifications'),
  resetSim: () => request<{ ok: boolean }>('/sim/reset', { method: 'POST', body: '{}' }),
  advanceSim: (days: number) =>
    request<{ ok: boolean; sim_date: string }>('/sim/advance', { method: 'POST', body: JSON.stringify({ days }) }),
};

export interface MetaResponse {
  sim_date: string;
  season_start: string;
  season_end: string;
  llm_mode: string;
  llm_model: string;
  rules: Record<string, number>;
  counts: Record<string, number>;
}

export interface OverviewResponse {
  date: string;
  weather: Array<{ village: string; condition: string; precip_mm: number; is_rainy: boolean }>;
  machines: Array<{
    machine_id: string;
    name: string;
    model: string;
    has_reel: boolean;
    status: string;
    current_village: string;
    operator: { name: string; phone: string; consecutive_work_days: number; must_rest: boolean };
    today_jobs: Array<{ assignment_id: string; plot: string; village: string; status: string; source: string }>;
  }>;
  assignments: Array<{
    assignment_id: string;
    plot_id: string;
    plot: string;
    village: string;
    machine: string;
    operator: string;
    status: string;
    source: string;
  }>;
}

export interface MemoryView {
  id: string;
  kind: string;
  subjectType: string;
  subjectId: string | null;
  content: string;
  source: string;
  createdAt: string;
  active: boolean;
  subject_name: string;
}

export interface ReferenceResponse {
  villages: Array<{ id: string; name: string }>;
  machines: Array<{ id: string; name: string; has_reel: boolean }>;
  operators: Array<{ id: string; name: string }>;
  plots: Array<{ id: string; name: string; village: string }>;
  dates: string[];
}

export interface NotificationView {
  id: string;
  operatorId: string;
  operator_name: string;
  assignmentIds: string[];
  content: string;
  status: string;
  error: string | null;
  createdAt: string;
}
