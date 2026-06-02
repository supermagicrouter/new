// POST /api/image — 文生图（通义万相，异步）
// 加按量计费：按 n（张数）从 PRICING 估算 credits
import { DS_BASE, callDashScope, withCors } from './_lib.js';
import { authUser } from './_authdb.js';
import { chargeForCall, refundCall } from './_wallet_guard.js';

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

  if (!prompt) { res.status(400).json({ error: 'prompt is required' }); return; }

  // 鉴权 + 计费守卫（按 n 张估算）
  const user = await authUser(req);
  const charge = await chargeForCall({ user, modelId: model, usage: { count: Number(n) || 1 } });
  if (!charge.ok) { res.status(charge.status).json(charge.payload); return; }

  try {
    const data = await callDashScope(
      'image',
      `${DS_BASE}/api/v1/services/aigc/text2image/image-synthesis`,
      { model, input: { prompt, negative_prompt }, parameters: { size, n, style } },
      { 'X-DashScope-Async': 'enable' },
    );
    res.json({ ...data, charge: charge.costCents ? { credits: charge.costCents, txnId: charge.txnId } : null });
  } catch (e) {
    await refundCall(user && user.id, charge.txnId, charge.costCents);
    res.status(502).json({ error: e.message, code: e.code });
  }
});
