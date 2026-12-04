/** REST 路由:对话、数据总览、记忆、排班、模拟控制 */
import { Router } from 'express';
import { resetState, getState, persist } from '../data/store.js';
import { runAgentTurn, resetSession } from '../agent/agent.js';
import { RULES, config } from '../config.js';
import { consecutiveWorkDays, villageName } from '../scheduler/engine.js';
import type { Memory } from '../types.js';

export const apiRouter = Router();

apiRouter.get('/meta', (_req, res) => {
  const s = getState();
  res.json({
    sim_date: s.meta.simDate,
    season_start: s.meta.seasonStart,
    season_end: s.meta.seasonEnd,
    llm_mode: config.llmMode,
    llm_model: config.llmMode === 'mock' ? 'local-mock-dispatcher' : config.llmModel,
    rules: RULES,
    counts: {
      villages: s.villages.length,
      plots: s.plots.length,
      machines: s.machines.length,
      operators: s.operators.length,
      assignments: s.assignments.length,
      memories: s.memories.filter((m) => m.active).length,
    },
  });
});

/* ---------------- 对话 ---------------- */
apiRouter.post('/chat', async (req, res) => {
  const { session_id: sessionId, text } = req.body ?? {};
  if (!sessionId || typeof text !== 'string' || !text.trim()) {
    res.status(400).json({ error: '需要 session_id 和 text' });
    return;
  }
  try {
    const result = await runAgentTurn(String(sessionId), text.trim());
    res.json(result);
  } catch (e) {
    res.status(500).json({
      error: `智能体运行失败:${(e as Error).message}`,
      failed_step: 'agent_loop',
    });
  }
});

apiRouter.post('/session/reset', (req, res) => {
  const { session_id: sessionId } = req.body ?? {};
  if (sessionId) resetSession(String(sessionId));
  res.json({ ok: true });
});

/* ---------------- 排班总览 ---------------- */
apiRouter.get('/overview', (req, res) => {
  const s = getState();
  const date = (req.query.date as string) || s.meta.simDate;

  const machines = s.machines.map((m) => {
    const operator = s.operators.find((o) => o.id === m.operatorId)!;
    const dayJobs = s.assignments.filter((a) => a.machineId === m.id && a.date === date && a.status !== 'cancelled');
    return {
      machine_id: m.id,
      name: m.name,
      model: m.model,
      has_reel: m.hasReel,
      status: m.status,
      current_village: villageName(s, m.currentVillageId),
      operator: {
        name: operator.name,
        phone: operator.phone,
        consecutive_work_days: consecutiveWorkDays(s, operator.id, date),
        must_rest: consecutiveWorkDays(s, operator.id, date) >= RULES.MAX_CONSECUTIVE_DAYS,
      },
      today_jobs: dayJobs.map((a) => ({
        assignment_id: a.id,
        plot: s.plots.find((p) => p.id === a.plotId)?.name ?? a.plotId,
        village: villageName(s, a.villageId),
        status: a.status,
        source: a.source,
      })),
    };
  });

  const assignments = s.assignments
    .filter((a) => a.date === date)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((a) => ({
      assignment_id: a.id,
      plot_id: a.plotId,
      plot: s.plots.find((p) => p.id === a.plotId)?.name ?? a.plotId,
      village: villageName(s, a.villageId),
      machine: s.machines.find((m) => m.id === a.machineId)?.name ?? a.machineId,
      operator: s.operators.find((o) => o.id === a.operatorId)?.name ?? a.operatorId,
      status: a.status,
      source: a.source,
    }));

  const weather = s.weather.find((w) => w.date === date)?.villages.map((v) => ({
    village: villageName(s, v.villageId),
    condition: v.condition,
    precip_mm: v.precipMm,
    is_rainy: v.precipMm >= RULES.RAIN_MM,
  })) ?? [];

  res.json({ date, weather, machines, assignments });
});

apiRouter.get('/schedule', (req, res) => {
  const s = getState();
  let rows = [...s.assignments];
  const q = req.query as Record<string, string>;
  for (const [param, key] of [
    ['date', 'date'], ['village_id', 'villageId'], ['machine_id', 'machineId'],
    ['operator_id', 'operatorId'], ['plot_id', 'plotId'],
  ] as const) {
    if (q[param]) rows = rows.filter((a) => (a as unknown as Record<string, string>)[key] === q[param]);
  }
  res.json({
    assignments: rows.map((a) => ({
      assignment_id: a.id,
      date: a.date,
      plot: s.plots.find((p) => p.id === a.plotId)?.name ?? a.plotId,
      village: villageName(s, a.villageId),
      machine: s.machines.find((m) => m.id === a.machineId)?.name ?? a.machineId,
      operator: s.operators.find((o) => o.id === a.operatorId)?.name ?? a.operatorId,
      status: a.status,
      source: a.source,
    })),
  });
});

/* ---------------- 记忆 ---------------- */
apiRouter.get('/memories', (_req, res) => {
  const s = getState();
  res.json({
    memories: s.memories
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((m) => ({
        ...m,
        subject_name: resolveSubjectName(s, m),
      })),
  });
});

apiRouter.post('/memories', (req, res) => {
  const s = getState();
  const { kind, subject_type: subjectType, subject_id: subjectId, content, source } = req.body ?? {};
  if (!kind || !subjectType || !content) {
    res.status(400).json({ error: '需要 kind、subject_type、content' });
    return;
  }
  const mem: Memory = {
    id: `mem-web-${Date.now()}`,
    kind,
    subjectType,
    subjectId: subjectId ?? null,
    content,
    source: source ?? '页面手工录入',
    createdAt: new Date().toISOString(),
    active: true,
  };
  s.memories.push(mem);
  persist();
  res.json({ ok: true, memory: { ...mem, subject_name: resolveSubjectName(s, mem) } });
});

apiRouter.delete('/memories/:id', (req, res) => {
  const s = getState();
  const mem = s.memories.find((m) => m.id === req.params.id);
  if (!mem) {
    res.status(404).json({ error: '记忆不存在' });
    return;
  }
  mem.active = false;
  persist();
  res.json({ ok: true });
});

/* ---------------- 基础数据(页面下拉用) ---------------- */
apiRouter.get('/reference', (_req, res) => {
  const s = getState();
  res.json({
    villages: s.villages.map((v) => ({ id: v.id, name: v.name })),
    machines: s.machines.map((m) => ({ id: m.id, name: m.name, has_reel: m.hasReel })),
    operators: s.operators.map((o) => ({ id: o.id, name: o.name })),
    plots: s.plots.map((p) => ({ id: p.id, name: p.name, village: villageName(s, p.villageId) })),
    dates: s.weather.map((w) => w.date),
  });
});

apiRouter.get('/notifications', (_req, res) => {
  const s = getState();
  res.json({
    notifications: s.notifications.slice().reverse().map((n) => ({
      ...n,
      operator_name: s.operators.find((o) => o.id === n.operatorId)?.name ?? n.operatorId,
    })),
  });
});

/* ---------------- 模拟控制 ---------------- */
apiRouter.post('/sim/reset', (_req, res) => {
  const state = resetState();
  res.json({ ok: true, regenerated: { plots: state.plots.length, machines: state.machines.length } });
});

apiRouter.post('/sim/advance', (req, res) => {
  const s = getState();
  const days = Number(req.body?.days ?? 1);
  const [y, m, d] = s.meta.simDate.split('-').map(Number);
  const nd = new Date(y, m - 1, d + days);
  s.meta.simDate = `${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, '0')}-${String(nd.getDate()).padStart(2, '0')}`;
  persist();
  res.json({ ok: true, sim_date: s.meta.simDate });
});

function resolveSubjectName(s: ReturnType<typeof getState>, m: Memory): string {
  if (m.subjectType === 'operator') return s.operators.find((o) => o.id === m.subjectId)?.name ?? m.subjectId ?? '-';
  if (m.subjectType === 'plot') return s.plots.find((p) => p.id === m.subjectId)?.name ?? m.subjectId ?? '-';
  if (m.subjectType === 'village') return villageName(s, m.subjectId ?? '');
  return '通用';
}
