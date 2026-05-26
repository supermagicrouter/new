// POST /api/chat — Qwen 对话（OpenAI 兼容接口，同步）
import { DS_BASE, authHeaders, withCors } from './_lib.js';

export const config = {
  maxDuration: 60, // 对话最长 60 秒
};

export default withCors(async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  const { model = 'qwen-max', messages, stream = false } = req.body;

  const r = await fetch(`${DS_BASE}/compatible-mode/v1/chat/completions`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ model, messages, stream }),
  });

  if (stream) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(decoder.decode(value, { stream: true }));
    }
    res.end();
  } else {
    const data = await r.json();
    res.status(r.status).json(data);
  }
});
