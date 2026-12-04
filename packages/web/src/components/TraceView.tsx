import { useState } from 'react';
import type { TraceEntry } from '../api';

const TOOL_LABELS: Record<string, string> = {
  query_plots: '查地块',
  query_weather: '查天气',
  query_machines: '查机器/机手',
  query_schedule: '查排班',
  update_schedule: '改排班',
  notify_operator: '通知机手',
  write_memory: '写记忆',
};

function CompactJson({ value }: { value: unknown }) {
  let text: string;
  try {
    text = JSON.stringify(value, null, 2);
  } catch {
    text = String(value);
  }
  return <pre>{text}</pre>;
}

/** 单条工具调用:头部折叠,展开后看参数与完整返回 */
function TraceItem({ entry }: { entry: TraceEntry }) {
  const [open, setOpen] = useState(!entry.ok);
  const label = TOOL_LABELS[entry.tool] ?? entry.tool;
  return (
    <div className="trace-item">
      <div className="trace-head" onClick={() => setOpen((v) => !v)}>
        <span className={`badge ${entry.ok ? 'ok' : 'fail'}`}>{entry.ok ? '成功' : '失败'}</span>
        <span className="step">{entry.tool}</span>
        <span>{label}</span>
        <span className="iter">第 {entry.iteration} 轮</span>
        <span className="ms">{entry.elapsedMs}ms {open ? '▾' : '▸'}</span>
      </div>
      {open && (
        <div className="trace-detail">
          <span className="label">入参 args</span>
          <CompactJson value={entry.args} />
          {entry.error && <span className="err-text">失败步骤 {entry.tool}:{entry.error}</span>}
          <span className="label">返回 result</span>
          <CompactJson value={entry.result} />
        </div>
      )}
    </div>
  );
}

/** 一条助手消息下挂的全部工具调用轨迹 */
export function TraceView({ trace }: { trace: TraceEntry[] }) {
  if (!trace.length) return null;
  const failed = trace.filter((t) => !t.ok);
  return (
    <div className="trace-list">
      <div className="section-title">
        工具调用明细({trace.length} 步)
        {failed.length > 0 && <span className="badge fail">{failed.length} 步失败</span>}
      </div>
      {trace.map((t, i) => (
        <TraceItem key={i} entry={t} />
      ))}
    </div>
  );
}
