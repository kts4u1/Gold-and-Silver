import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { markFrozen, updateHistory } from './shared/history.js';
import { createCollector } from './src/collect.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const FORCE_REFRESH_MIN_INTERVAL_MS = 15 * 1000;

const collect = createCollector();
let lastForcedAt = 0;

// 매장 시세 기록: 내 컴퓨터에서 실행할 때는 .cache/history.json에 쌓아 두어 다시 켜도 이어집니다
const HISTORY_FILE = path.join(root, '.cache', 'history.json');
let history = await fs
  .readFile(HISTORY_FILE, 'utf8')
  .then(JSON.parse)
  .catch(() => null);
async function recordHistory(data) {
  history = updateHistory(history, data);
  await fs.mkdir(path.dirname(HISTORY_FILE), { recursive: true }).catch(() => {});
  await fs.writeFile(HISTORY_FILE, JSON.stringify(history)).catch(() => {});
}

const app = express();
app.disable('x-powered-by');

app.get('/api/prices', async (req, res) => {
  // ?refresh=1 은 캐시를 무시하고 다시 가져오되, 출처 사이트에 부담을 주지 않도록 15초에 한 번만 허용
  let force = false;
  if (req.query.refresh === '1' && Date.now() - lastForcedAt > FORCE_REFRESH_MIN_INTERVAL_MS) {
    force = true;
    lastForcedAt = Date.now();
  }
  try {
    const data = await collect({ force });
    await recordHistory(data);
    res.set('cache-control', 'no-store').json(markFrozen(data, history));
  } catch (err) {
    res.status(500).json({ error: err?.message ?? String(err) });
  }
});

app.get('/api/history', (req, res) => {
  res.set('cache-control', 'no-store').json(history ?? { version: 1, days: {} });
});

app.use('/shared', express.static(path.join(root, 'shared')));
app.use(express.static(path.join(root, 'public')));

app.listen(PORT, () => {
  console.log(`금·은 실물 최저가 비교: http://localhost:${PORT}`);
});
