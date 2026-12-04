import { useEffect, useRef, useState } from 'react';
import { api, type ChatMessageView } from '../api';
import { TraceView } from './TraceView';

const QUICK_TIPS = [
  '把东头那几块地明天安排上',
  '明天东进村下雨吗?查一下天气',
  '查一下带扶禾器的收割机现在都在哪',
  '记住:op-04 马德福不愿意去远地',
  'p-018 地主催得急,记一下优先安排',
  '把明天的排班通知相关机手',
];

let msgSeq = 0;

export function ChatPanel({ sessionId, onAfterTurn }: { sessionId: string; onAfterTurn: () => void }) {
  const [messages, setMessages] = useState<ChatMessageView[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, busy]);

  async function send(text: string) {
    const content = text.trim();
    if (!content || busy) return;
    const userMsg: ChatMessageView = {
      id: `u${++msgSeq}`, role: 'user', text: content, at: new Date().toLocaleTimeString(),
    };
    setMessages((m) => [...m, userMsg]);
    setInput('');
    setBusy(true);
    try {
      const turn = await api.chat(sessionId, content);
      setMessages((m) => [...m, {
        id: `a${++msgSeq}`,
        role: 'assistant',
        text: turn.reply,
        trace: turn.trace,
        at: new Date().toLocaleTimeString(),
      }]);
    } catch (e) {
      setMessages((m) => [...m, {
        id: `a${++msgSeq}`,
        role: 'assistant',
        text: `请求失败:${(e as Error).message}`,
        at: new Date().toLocaleTimeString(),
        error: true,
      }]);
    } finally {
      setBusy(false);
      onAfterTurn();
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
      <div className="chat-scroll" ref={scrollRef}>
        {messages.length === 0 && (
          <div className="empty">
            调度员您好,今天的麦收调度从一句话开始。<br />
            助手会自己查地块、查天气、查机器机手,按四条硬规则给出安排,每一步工具调用都在消息下方可查。
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`msg ${m.role} ${m.error ? 'error' : ''}`}>
            <span className="who">{m.role === 'user' ? `调度员 · ${m.at}` : `调度助手 · ${m.at}`}</span>
            <div className="bubble">{m.text}</div>
            {m.trace && <TraceView trace={m.trace} />}
          </div>
        ))}
        {busy && (
          <div className="msg assistant">
            <span className="who">调度助手</span>
            <div className="bubble loading">正在调用工具查询、计算排班,请稍候…</div>
          </div>
        )}
      </div>
      <div className="chat-input">
        <div className="quick-tips">
          {QUICK_TIPS.map((tip) => (
            <button key={tip} disabled={busy} onClick={() => send(tip)}>{tip}</button>
          ))}
        </div>
        <div className="input-row">
          <textarea
            value={input}
            placeholder="说一句话,例如:把东头那几块地明天安排上,并通知机手"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send(input);
              }
            }}
          />
          <button className="send" disabled={busy || !input.trim()} onClick={() => send(input)}>
            {busy ? '处理中' : '发送'}
          </button>
        </div>
      </div>
    </div>
  );
}
