// POST /api/sub/webhook — Stripe Webhook 回调
// 需要原始请求体做签名校验，所以禁用 bodyParser。
// checkout.session.completed：解析 client_reference_id = `${userId}__${plan}` → 写订阅。
// customer.subscription.deleted：标记取消。
//
// Stripe 后台：Developers → Webhooks → Add endpoint
//   URL: https://你的域名/api/sub/webhook
//   事件: checkout.session.completed, customer.subscription.deleted
//   Signing secret → 环境变量 STRIPE_WEBHOOK_SECRET
import { ensureSchema, setPlan, upsertSubscription, cancelSubscription, PLAN_EXPIRY_MS } from '../_authdb.js';

export const config = { api: { bodyParser: false } };

async function readRawBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body);
  const chunks = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const key = process.env.STRIPE_SECRET_KEY;
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!key || !secret) { res.status(503).json({ error: '未配置 STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET' }); return; }

  let event;
  try {
    const { default: Stripe } = await import('stripe'); // 懒加载，避免无依赖时 import 阶段崩
    const stripe = new Stripe(key);
    const raw = await readRawBody(req);
    const sig = req.headers['stripe-signature'];
    event = stripe.webhooks.constructEvent(raw, sig, secret);
  } catch (e) {
    console.error('[webhook] 验签失败:', e.message);
    res.status(400).json({ error: `Webhook signature error: ${e.message}` });
    return;
  }

  try {
    await ensureSchema();
    if (event.type === 'checkout.session.completed') {
      const s = event.data.object;
      const [userId, plan] = String(s.client_reference_id || '').split('__');
      if (userId && plan && PLAN_EXPIRY_MS[plan]) {
        const expiry = Date.now() + PLAN_EXPIRY_MS[plan];
        await setPlan(userId, plan, expiry);
        await upsertSubscription({ userId, stripeId: String(s.subscription || s.id), plan, expiry });
        console.log(`[webhook] 订阅生效 user=${userId} plan=${plan}`);
      } else {
        console.warn('[webhook] client_reference_id 无法解析:', s.client_reference_id);
      }
    } else if (event.type === 'customer.subscription.deleted') {
      await cancelSubscription(String(event.data.object.id));
      console.log('[webhook] 订阅取消', event.data.object.id);
    }
    res.json({ received: true });
  } catch (e) {
    console.error('[webhook] 处理失败:', e);
    res.status(500).json({ error: e.message });
  }
}
