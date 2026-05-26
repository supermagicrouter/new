// POST /api/image — 文生图（通义万相，异步）
import { DS_BASE, callDashScope, withCors } from './_lib.js';

export const config = { maxDuration: 30 };

export default withCors(async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  const {
    model = 'wanx2.1-t2i-turbo',
    prompt,
    negative_prompt = '',
    size = '1024*1024',
    n = 1,
    style = '<auto>',
  } = req.body;

  const data = await callDashScope(
    'image',
    `${DS_BASE}/api/v1/services/aigc/text2image/image-synthesis`,
    { model, input: { prompt, negative_prompt }, parameters: { size, n, style } },
    { 'X-DashScope-Async': 'enable' },
  );
  res.json(data);
});
