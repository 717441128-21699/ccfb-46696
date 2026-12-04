import { useCallback, useEffect, useState } from 'react';
import { api, type MetaResponse } from './api';
import { ChatPanel } from './components/ChatPanel';
import { SchedulePanel } from './components/SchedulePanel';
import { MemoryPanel } from './components/MemoryPanel';

const SESSION_ID = `web-${(() => {
  const key = 'harvest_session_id';
  let id = localStorage.getItem(key);
  if (!id) {
    id = `s-${Date.now()}-${Math.floor(Math.random() * 1e4)}`;
    localStorage.setItem(key, id);
  }
  return id;
})()}`;

export default function App() {
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const bump = useCallback(() => setRefreshKey((k) => k + 1), []);

  useEffect(() => {
    api.meta().then(setMeta).catch((e) => console.error(e));
  }, []);

  async function resetSim() {
    if (!window.confirm('重置全部模拟数据(地块/机器/排班/记忆恢复初始状态)?')) return;
    await api.resetSim();
    await api.resetSession(SESSION_ID);
    bump();
    setMeta(await api.meta());
  }

  async function advanceDay() {
    const r = await api.advanceSim(1);
    setMeta(await api.meta());
    bump();
    window.alert(`模拟日期已推进到 ${r.sim_date}`);
  }

  return (
    <div className="app">
      <header className="topbar">
        <h1>🌾 麦收智能调度助手</h1>
        <div className="meta">
          {meta && (
            <>
              <span>模拟今天 <b>{meta.sim_date}</b></span>
              <span>麦收季 {meta.season_start} ~ {meta.season_end}</span>
              <span>模型 <b>{meta.llm_mode === 'mock' ? '本地模拟应答' : meta.llm_model}</b></span>
              <span>{meta.counts.machines} 台机器 · {meta.counts.plots} 块地 · {meta.counts.memories} 条记忆</span>
            </>
          )}
        </div>
        <div className="spacer" />
        <button onClick={advanceDay} title="把模拟日期往后推一天">推进一天</button>
        <button onClick={resetSim}>重置模拟数据</button>
      </header>

      <main className="columns">
        <section className="panel">
          <div className="panel-header">
            调度对话
            <span className="sub">一句话调度,助手自行串联多个工具</span>
          </div>
          <ChatPanel sessionId={SESSION_ID} onAfterTurn={bump} />
        </section>

        <section className="panel">
          <div className="panel-header">
            排班总览
            <span className="sub">天气 / 排班单 / 机器机手状态</span>
          </div>
          <div className="panel-body">
            <SchedulePanel refreshKey={refreshKey} />
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            助手记忆
            <span className="sub">机手偏好 · 催办 · 通知记录</span>
          </div>
          <div className="panel-body">
            <MemoryPanel refreshKey={refreshKey} />
          </div>
        </section>
      </main>
    </div>
  );
}
