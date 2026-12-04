import { useEffect, useState } from 'react';
import {
  api, type MemoryView, type NotificationView, type ReferenceResponse,
} from '../api';

const KIND_LABEL: Record<string, string> = { preference: '机手偏好', urgent: '紧急催办', note: '一般备注' };
const SUBJECT_LABEL: Record<string, string> = { operator: '机手', plot: '地块', village: '村', other: '通用' };

type Tab = 'memories' | 'notifications';

export function MemoryPanel({ refreshKey }: { refreshKey: number }) {
  const [memories, setMemories] = useState<MemoryView[]>([]);
  const [notifications, setNotifications] = useState<NotificationView[]>([]);
  const [reference, setReference] = useState<ReferenceResponse | null>(null);
  const [tab, setTab] = useState<Tab>('memories');

  const [kind, setKind] = useState('preference');
  const [subjectType, setSubjectType] = useState('operator');
  const [subjectId, setSubjectId] = useState('');
  const [content, setContent] = useState('');
  const [source, setSource] = useState('');

  async function load() {
    const [mem, notif, ref] = await Promise.all([
      api.memories(),
      api.notifications(),
      reference ? Promise.resolve({} as ReferenceResponse) : api.reference(),
    ]);
    setMemories(mem.memories);
    setNotifications(notif.notifications);
    if (ref.villages) setReference(ref);
  }

  useEffect(() => {
    load().catch((e) => console.error(e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  async function submitMemory() {
    if (!content.trim()) return;
    await api.createMemory({
      kind,
      subject_type: subjectType,
      subject_id: subjectType === 'other' ? null : subjectId || null,
      content: content.trim(),
      source: source.trim() || '页面手工录入',
    });
    setContent('');
    setSource('');
    await load();
  }

  async function deactivate(id: string) {
    await api.deactivateMemory(id);
    await load();
  }

  const subjectOptions = () => {
    if (!reference) return [];
    if (subjectType === 'operator') return reference.operators;
    if (subjectType === 'plot') return reference.plots;
    if (subjectType === 'village') return reference.villages;
    return [];
  };

  return (
    <>
      <div className="toolbar">
        <button className={`badge ${tab === 'memories' ? 'ok' : 'gray'}`} onClick={() => setTab('memories')}>
          助手记忆({memories.filter((m) => m.active).length})
        </button>
        <button className={`badge ${tab === 'notifications' ? 'ok' : 'gray'}`} onClick={() => setTab('notifications')}>
          通知记录({notifications.length})
        </button>
      </div>

      {tab === 'memories' && (
        <>
          <div className="rule-list">
            <b>排产硬规则(每次排产自动执行)</b>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              <li>R1 下雨(降水≥1mm)的地块不派机器</li>
              <li>R2 含水率&gt;20% 的地块往后排</li>
              <li>R3 倒伏≥4 级只派带扶禾器的收割机</li>
              <li>R4 同一台收割机一天跨村转场≤1 次;机手连干 6 天必须歇</li>
            </ul>
            <div style={{ marginTop: 6 }}>机手偏好与紧急记忆会在排产评分/拦截中自动生效。</div>
          </div>

          <div className="memory-form">
            <div style={{ display: 'flex', gap: 8 }}>
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="preference">机手偏好</option>
                <option value="urgent">紧急催办</option>
                <option value="note">一般备注</option>
              </select>
              <select value={subjectType} onChange={(e) => { setSubjectType(e.target.value); setSubjectId(''); }}>
                <option value="operator">挂接机手</option>
                <option value="plot">挂接地块</option>
                <option value="village">挂接村</option>
                <option value="other">通用</option>
              </select>
              {subjectType !== 'other' && (
                <select style={{ flex: 1 }} value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
                  <option value="">(不指定对象)</option>
                  {subjectOptions().map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              )}
            </div>
            <textarea
              placeholder="记忆内容,例如:不愿意去 10 公里以外的远地"
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
            <input placeholder="来源(可选),如:调度员口述、地主来电" value={source} onChange={(e) => setSource(e.target.value)} />
            <button onClick={submitMemory}>写入记忆,后续排产自动使用</button>
          </div>

          {memories.length === 0 && <div className="empty">还没有记忆</div>}
          {memories.map((m) => (
            <div key={m.id} className={`memory-card ${m.active ? '' : 'inactive'}`}>
              <div className="top">
                <span className={`badge ${m.kind === 'urgent' ? 'warn' : m.kind === 'preference' ? 'info' : 'gray'}`}>
                  {KIND_LABEL[m.kind] ?? m.kind}
                </span>
                <span className="subject">{SUBJECT_LABEL[m.subjectType]} · {m.subject_name}</span>
                {!m.active && <span className="badge gray">已停用</span>}
              </div>
              <div className="content">{m.content}</div>
              <div className="foot">
                <span>{m.source} · {m.createdAt.slice(0, 16).replace('T', ' ')}</span>
                {m.active && <button className="link-btn" onClick={() => deactivate(m.id)}>停用</button>}
              </div>
            </div>
          ))}
        </>
      )}

      {tab === 'notifications' && (
        <>
          {notifications.length === 0 && <div className="empty">还没有发送过通知。在对话里说"通知机手"即可触发模拟短信通道。</div>}
          {notifications.map((n) => (
            <div key={n.id} className={`notif-item ${n.status}`}>
              <div className="n-top">
                <span>{n.operator_name}({n.operatorId})</span>
                <span className={`badge ${n.status === 'sent' ? 'ok' : 'fail'}`}>
                  {n.status === 'sent' ? '已发送' : '发送失败'}
                </span>
              </div>
              <div className="n-body">{n.content}</div>
              <div className="n-body" style={{ fontSize: 11 }}>
                {n.createdAt.slice(0, 19).replace('T', ' ')}
                {n.error && <span style={{ color: 'var(--danger)' }}> · 原因:{n.error}</span>}
              </div>
            </div>
          ))}
        </>
      )}
    </>
  );
}
