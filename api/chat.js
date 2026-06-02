// POST /api/chat — Qwen 对话（OpenAI 兼容接口，同步 / 流式）
// 加按量计费：订阅放行 / 未登录 401 / 否则按估算 token 扣 credits
import { DS_BASE, authHeaders, withCors } from './_lib.js';
import { authUser } from './_authdb.js';
import { chargeForCall, refundCall } from './_wallet_guard.js';

export const config = {
  maxDuration: 60, // 对话最长 60 秒
};

export default withCors(async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  const { model = 'qwen-max', messages, stream = false } = req.body;
  if (!Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({ error: 'messages 必须是非空数组' }); return;
  }

  // 估算 token 用量（粗略：中文 1 字 ≈ 0.5 token，统一按 2 字符/token 兜底；
  // output 默认估 500 tokens）。Math.ceil 保证至少扣 1 credit。
  const promptChars = messages.reduce((sum, m) => {
    const c = m && m.content;
    return sum + (typeof c === 'string' ? c.length : 0);
  }, 0);
  const estUsage = {
    input_tokens: Math.max(Math.ceil(promptChars / 2), 50),
    output_tokens: 500,
  };

  // 鉴权 + 计费守卫
  const user = await authUser(req);
  const charge = await chargeForCall({ user, modelId: model, usage: estUsage });
  if (!charge.ok) {
    res.status(charge.status).json(charge.payload);
    return;
  }

  // 调 DashScope
  let r;
  try {
    r = await fetch(`${DS_BASE}/compatible-mode/v1/chat/completions`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ model, messages, stream }),
    });
  } catch (e) {
    await refundCall(user && user.id, charge.txnId, charge.costCents);
    res.status(502).json({ error: 'upstream fetch failed: ' + e.message });
    return;
  }

  if (!r.ok) {
    const errText = await r.text();
    await refundCall(user && user.id, charge.txnId, charge.costCents);
    res.status(r.status).json({ error: errText.slice(0, 500), httpStatus: r.status });
    return;
  }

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
