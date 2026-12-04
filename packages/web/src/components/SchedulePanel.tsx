import { useEffect, useState } from 'react';
import { api, type OverviewResponse, type ReferenceResponse } from '../api';

const STATUS_LABEL: Record<string, string> = {
  idle: '空闲', working: '作业中', maintenance: '维修中',
  planned: '已计划', done: '已完成', cancelled: '已取消',
};

export function SchedulePanel({ refreshKey }: { refreshKey: number }) {
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [reference, setReference] = useState<ReferenceResponse | null>(null);
  const [date, setDate] = useState<string>('');
  const [showIdleOnly, setShowIdleOnly] = useState(false);

  async function load() {
    const [ov, ref] = await Promise.all([
      api.overview(date || undefined),
      reference ? Promise.resolve(reference) : api.reference(),
    ]);
    setOverview(ov);
    setReference(ref);
    if (!date) setDate(ov.date);
  }

  useEffect(() => {
    load().catch((e) => console.error(e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, refreshKey]);

  if (!overview || !reference) return <div className="loading">加载排班数据…</div>;

  const machines = showIdleOnly
    ? overview.machines.filter((m) => m.status === 'idle' && m.today_jobs.length === 0)
    : overview.machines;

  return (
    <>
      <div className="toolbar">
        <label>日期</label>
        <select value={date} onChange={(e) => setDate(e.target.value)}>
          {reference.dates.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12.5 }}>
          <input type="checkbox" checked={showIdleOnly} onChange={(e) => setShowIdleOnly(e.target.checked)} />
          只看空闲可派机器
        </label>
        <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--ink-2)' }}>
          当天排班 {overview.assignments.length} 项
        </span>
      </div>

      <div className="section-title">当日逐村天气(降水≥1mm 停派)</div>
      <div className="weather-strip">
        {overview.weather.map((w) => (
          <div key={w.village} className={`weather-card ${w.is_rainy ? 'rainy' : ''}`}>
            <div className="v">{w.village}</div>
            <div className="c">{w.condition}</div>
            <div className="p">
              降水 {w.precip_mm}mm
              {w.is_rainy && <span className="badge info" style={{ marginLeft: 4 }}>停派</span>}
            </div>
          </div>
        ))}
      </div>

      <div className="section-title">当天排班单</div>
      {overview.assignments.length === 0 ? (
        <div className="empty">当天还没有排班,可以在对话里让助手安排</div>
      ) : (
        <table className="grid">
          <thead>
            <tr><th>地块</th><th>村</th><th>收割机</th><th>机手</th><th>状态</th><th>来源</th></tr>
          </thead>
          <tbody>
            {overview.assignments.map((a) => (
              <tr key={a.assignment_id}>
                <td>{a.plot}</td>
                <td>{a.village}</td>
                <td>{a.machine}</td>
                <td>{a.operator}</td>
                <td>
                  <span className="status-dot">
                    <span className={`dot ${a.status}`} />
                    {STATUS_LABEL[a.status] ?? a.status}
                  </span>
                </td>
                <td>{a.source === 'agent' ? '助手排产' : '人工'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="section-title">
        机器与机手({machines.length}/{overview.machines.length} 台)
      </div>
      <table className="grid">
        <thead>
          <tr><th>收割机</th><th>位置</th><th>状态</th><th>机手/连续作业</th><th>扶禾器</th><th>当天任务</th></tr>
        </thead>
        <tbody>
          {machines.map((m) => (
            <tr key={m.machine_id}>
              <td>
                <div style={{ fontWeight: 600 }}>{m.name}</div>
                <div style={{ fontSize: 11, color: 'var(--ink-2)' }}>{m.model}</div>
              </td>
              <td>{m.current_village}</td>
              <td>
                <span className="status-dot">
                  <span className={`dot ${m.status}`} />
                  {STATUS_LABEL[m.status] ?? m.status}
                </span>
              </td>
              <td>
                <div>{m.operator.name}</div>
                <div style={{ fontSize: 11, color: m.operator.must_rest ? 'var(--danger)' : 'var(--ink-2)' }}>
                  连干 {m.operator.consecutive_work_days} 天
                  {m.operator.must_rest && <span className="badge fail" style={{ marginLeft: 4 }}>该歇了</span>}
                </div>
              </td>
              <td>{m.has_reel ? <span className="badge ok">有</span> : <span className="badge gray">无</span>}</td>
              <td>
                {m.today_jobs.length === 0
                  ? <span style={{ color: 'var(--ink-2)' }}>—</span>
                  : m.today_jobs.map((j) => (
                    <div key={j.assignment_id}>
                      {j.plot}
                      <span className={`badge gray`} style={{ marginLeft: 4 }}>{j.village}</span>
                    </div>
                  ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
