/** 写入类工具:改排班 / 通知机手 / 写记忆 */
import { nextId, persist } from '../data/store.js';
import { checkPlot, evaluateCandidateAdapter } from '../scheduler/engine-adapter.js';
import type { Assignment, SimState, ToolResult } from '../types.js';

function ok(data: unknown): ToolResult {
  return { ok: true, data };
}
function fail(step: string, code: string, message: string, extra?: unknown): ToolResult {
  return { ok: false, error: { step, code, message }, ...(extra ? { data: extra } : {}) };
}

/* ---------------- update_schedule ---------------- */
export function updateSchedule(state: SimState, args: Record<string, unknown>): ToolResult {
  const step = 'update_schedule';
  const action = args.action as string;

  if (action === 'cancel') {
    const id = args.assignment_id as string | undefined;
    const target = state.assignments.find((a) => a.id === id);
    if (!target) return fail(step, 'NOT_FOUND', `排班 ${id} 不存在`);
    if (target.status === 'done') return fail(step, 'ALREADY_DONE', `排班 ${id} 已完成,不能取消`);
    target.status = 'cancelled';
    persist();
    return ok({ cancelled: [target.id], reason: (args.reason as string) ?? null });
  }

  if (action === 'reassign') {
    const id = args.assignment_id as string | undefined;
    const newMachineId = args.machine_id as string | undefined;
    const target = state.assignments.find((a) => a.id === id);
    if (!target) return fail(step, 'NOT_FOUND', `排班 ${id} 不存在`);
    const machine = state.machines.find((m) => m.id === newMachineId);
    if (!machine) return fail(step, 'UNKNOWN_MACHINE', `机器 ${newMachineId} 不存在`);
    const plot = state.plots.find((p) => p.id === target.plotId)!;
    const others = state.assignments.filter((a) => a.id !== target.id);
    const check = checkPlot(state, plot, target.date);
    if (!check.eligible) {
      return fail(step, 'RULE_VIOLATION', `改派被硬规则拦截:${check.reasons.join(';')}`);
    }
    const cand = evaluateCandidateAdapter(state, others, plot, target.date, machine);
    if (!cand.feasible) {
      return fail(step, 'RULE_VIOLATION', `改派到${machine.name}不可行:${cand.blockers.join(';')}`);
    }
    const operator = state.operators.find((o) => o.id === machine.operatorId)!;
    target.machineId = machine.id;
    target.operatorId = operator.id;
    persist();
    return ok({ reassigned: target.id, machine_id: machine.id, operator: operator.name, score_notes: cand.notes });
  }

  if (action === 'create') {
    const plan = args.plan as Array<{ plot_id: string; machine_id: string; date: string }> | undefined;
    if (!plan?.length) return fail(step, 'MISSING_PARAM', 'create 需要非空 plan 数组');

    // 原子校验:任一项违反硬规则则整批不落地
    const working: Assignment[] = [...state.assignments];
    const violations: Array<{ plot_id: string; machine_id: string; reasons: string[] }> = [];
    const toCreate: Array<{ plotId: string; machineId: string; date: string }> = [];

    for (const item of plan) {
      const plot = state.plots.find((p) => p.id === item.plot_id);
      const machine = state.machines.find((m) => m.id === item.machine_id);
      if (!plot) {
        violations.push({ plot_id: item.plot_id, machine_id: item.machine_id, reasons: ['地块不存在'] });
        continue;
      }
      if (!machine) {
        violations.push({ plot_id: item.plot_id, machine_id: item.machine_id, reasons: ['机器不存在'] });
        continue;
      }
      const check = checkPlot(state, plot, item.date);
      const cand = evaluateCandidateAdapter(state, working, plot, item.date, machine);
      const reasons = [...check.reasons, ...cand.blockers];
      if (reasons.length) {
        violations.push({ plot_id: item.plot_id, machine_id: item.machine_id, reasons });
        continue;
      }
      const tentative: Assignment = {
        id: nextId('a'),
        plotId: plot.id,
        machineId: machine.id,
        operatorId: machine.operatorId,
        villageId: plot.villageId,
        date: item.date,
        status: 'planned',
        source: 'agent',
        createdAt: new Date().toISOString(),
      };
      working.push(tentative);
      toCreate.push({ plotId: plot.id, machineId: machine.id, date: item.date });
    }

    if (violations.length) {
      return fail(step, 'RULE_VIOLATION', `有 ${violations.length} 项排班违反硬规则,整批未创建`, { violations, passed: toCreate.length });
    }

    const created: Assignment[] = [];
    for (const item of toCreate) {
      const machine = state.machines.find((m) => m.id === item.machineId)!;
      const record: Assignment = {
        id: nextId('a'),
        plotId: item.plotId,
        machineId: item.machineId,
        operatorId: machine.operatorId,
        villageId: state.plots.find((p) => p.id === item.plotId)!.villageId,
        date: item.date,
        status: 'planned',
        source: 'agent',
        createdAt: new Date().toISOString(),
      };
      state.assignments.push(record);
      created.push(record);
    }
    persist();
    return ok({
      created_count: created.length,
      assignments: created.map((a) => ({
        assignment_id: a.id,
        date: a.date,
        plot_id: a.plotId,
        plot_name: state.plots.find((p) => p.id === a.plotId)?.name,
        machine_id: a.machineId,
        machine_name: state.machines.find((m) => m.id === a.machineId)?.name,
        operator: state.operators.find((o) => o.id === a.operatorId)?.name,
      })),
    });
  }

  return fail(step, 'UNKNOWN_ACTION', `不支持的 action:${String(action)}`);
}

/* ---------------- notify_operator ---------------- */
/** 模拟通道:op-09 手机停机,永远发送失败,用于演示失败说明 */
const SIMULATED_DEAD_NUMBERS = new Set(['op-09']);

export function notifyOperator(state: SimState, args: Record<string, unknown>): ToolResult {
  const step = 'notify_operator';
  const operatorIds = new Set<string>((args.operator_ids as string[] | undefined) ?? []);
  const assignmentIds = (args.assignment_ids as string[] | undefined) ?? [];
  const customMessage = args.message as string | undefined;

  for (const aid of assignmentIds) {
    const a = state.assignments.find((x) => x.id === aid);
    if (!a) return fail(step, 'ASSIGNMENT_NOT_FOUND', `排班 ${aid} 不存在,无法通知`);
    operatorIds.add(a.operatorId);
  }
  if (operatorIds.size === 0) {
    return fail(step, 'MISSING_PARAM', 'notify_operator 需要 operator_ids 或 assignment_ids');
  }

  const results: Array<{
    operator_id: string; name: string; phone: string; status: 'sent' | 'failed'; error: string | null;
  }> = [];
  const notifiedAssignmentIds: string[] = [];

  for (const oid of [...operatorIds]) {
    const operator = state.operators.find((o) => o.id === oid);
    if (!operator) {
      results.push({ operator_id: oid, name: oid, phone: '-', status: 'failed', error: '机手不存在' });
      continue;
    }
    const myJobs = state.assignments.filter(
      (a) => a.operatorId === oid && (assignmentIds.includes(a.id) || assignmentIds.length === 0) && a.status !== 'cancelled',
    );
    const content = customMessage ?? buildMessage(state, operator.name, myJobs);
    if (SIMULATED_DEAD_NUMBERS.has(oid)) {
      results.push({ operator_id: oid, name: operator.name, phone: operator.phone, status: 'failed', error: '短信通道返回:手机关机/停机,发送失败' });
      state.notifications.push({
        id: nextId('n'), operatorId: oid, assignmentIds: myJobs.map((j) => j.id),
        content, status: 'failed', error: '手机关机/停机', createdAt: new Date().toISOString(),
      });
      continue;
    }
    myJobs.forEach((j) => notifiedAssignmentIds.push(j.id));
    results.push({ operator_id: oid, name: operator.name, phone: operator.phone, status: 'sent', error: null });
    state.notifications.push({
      id: nextId('n'), operatorId: oid, assignmentIds: myJobs.map((j) => j.id),
      content, status: 'sent', error: null, createdAt: new Date().toISOString(),
    });
  }
  persist();
  const failed = results.filter((r) => r.status === 'failed');
  return ok({
    total: results.length,
    sent: results.length - failed.length,
    failed_count: failed.length,
    results,
    note: failed.length ? `以下机手通知失败,需要人工电话补通知:${failed.map((f) => `${f.name}(${f.operator_id})`).join('、')}` : null,
  });
}

function buildMessage(state: SimState, operatorName: string, jobs: Assignment[]): string {
  const lines = jobs.map((a) => {
    const plot = state.plots.find((p) => p.id === a.plotId);
    return `${a.date} 到 ${plot?.name ?? a.plotId} 作业(${state.machines.find((m) => m.id === a.machineId)?.name ?? a.machineId})`;
  });
  return `【合作社调度】${operatorName}师傅您好,新排班:${lines.join(';')}。请提前检查车况,按时到地。`;
}

/* ---------------- write_memory ---------------- */
export function writeMemory(state: SimState, args: Record<string, unknown>): ToolResult {
  const step = 'write_memory';
  const action = args.action as string;

  if (action === 'deactivate') {
    const id = args.memory_id as string | undefined;
    const mem = state.memories.find((m) => m.id === id);
    if (!mem) return fail(step, 'NOT_FOUND', `记忆 ${id} 不存在`);
    mem.active = false;
    persist();
    return ok({ deactivated: mem.id });
  }

  if (action === 'create') {
    const kind = args.kind as 'preference' | 'urgent' | 'note' | undefined;
    const subjectType = args.subject_type as 'operator' | 'plot' | 'village' | 'other' | undefined;
    const subjectId = (args.subject_id ?? null) as string | null;
    const content = args.content as string | undefined;
    if (!kind || !subjectType || !content) {
      return fail(step, 'MISSING_PARAM', 'create 需要 kind、subject_type、content');
    }
    if (subjectId) {
      const exists =
        (subjectType === 'operator' && state.operators.some((o) => o.id === subjectId)) ||
        (subjectType === 'plot' && state.plots.some((p) => p.id === subjectId)) ||
        (subjectType === 'village' && state.villages.some((v) => v.id === subjectId));
      if (!exists) return fail(step, 'UNKNOWN_SUBJECT', `${subjectType} ${subjectId} 不存在,记忆没有挂接对象`);
    }
    const mem = {
      id: nextId('mem'),
      kind,
      subjectType,
      subjectId,
      content,
      source: (args.source as string) ?? '调度对话',
      createdAt: new Date().toISOString(),
      active: true,
    };
    state.memories.push(mem);
    persist();
    const appliedHint = kind === 'preference'
      ? '该偏好已生效,后续 update_schedule 排产时会自动作为约束/评分项'
      : kind === 'urgent'
        ? '该紧急事项已生效,相关地块排产优先级自动提高'
        : null;
    return ok({ memory: mem, applied_hint: appliedHint });
  }

  return fail(step, 'UNKNOWN_ACTION', `不支持的 action:${String(action)}`);
}
