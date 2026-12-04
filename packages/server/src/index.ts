import cors from 'cors';
import express from 'express';
import { config } from './config.js';
import { apiRouter } from './routes/api.js';
import { getState } from './data/store.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

app.use('/api', apiRouter);

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'harvest-dispatch-server' });
});

// 初始化模拟数据(首次启动生成 data/state.json)
getState();

app.listen(config.port, () => {
  console.log(`[harvest-dispatch] 服务已启动: http://localhost:${config.port}`);
  console.log(`[harvest-dispatch] LLM 模式: ${config.llmMode}${config.llmMode === 'mock' ? '(本地模拟应答程序)' : `(${config.llmBaseUrl}, model=${config.llmModel})`}`);
  console.log(`[harvest-dispatch] 模拟今天: ${config.simDate}`);
});
