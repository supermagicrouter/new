// POST /api/sub/create — 创建订阅
// 需要 Bearer；未绑定邮箱 → NEED_BIND。入参：{ plan }
// - 生产：返回带 client_reference_id=`${userId}__${plan}` 的 Stripe 跳转地址
// - 沙盒(SANDBOX=1)：不接 Stripe，直接激活套餐并回跳 /?stripe=success&plan=xxx 走前端轮询
import { withApi, authUser, SANDBOX, setPlan, upsertSubscription, PLAN_EXPIRY_MS, genId } from '../_authdb.js';

const PLAN_LINKS = {
  weekly: process.env.STRIPE_LINK_WEEKLY || 'https://buy.stripe.com/5kQ3cv6uk5f44ZygX3cQU00',
  monthly: process.env.STRIPE_LINK_MONTHLY || 'https://buy.stripe.com/cNifZhf0Q0YOfEc6ipcQU01',
  yearly: process.env.STRIPE_LINK_YEARLY || 'https://buy.stripe.com/00w28r8CsePEajSbCJcQU02',
  happyhorse: process.env.STRIPE_LINK_HAPPYHORSE || 'https://buy.stripe.com/fZu3cvcSI4b03VufSZcQU03',
};

export default withApi(async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const { plan } = req.body || {};
  if (!PLAN_EXPIRY_MS[plan]) { res.status(400).json({ error: '未知套餐', code: 'BAD_PLAN' }); return; }

  const user = await authUser(req);
  if (!user) { res.status(401).json({ error: '未登录', code: 'NO_AUTH' }); return; }
  // 允许匿名购买：client_reference_id 用当前用户ID（匿名也可），付完回跳后再弹"注册/登录认领订阅"

  // 沙盒：直接激活，不走真实支付
  if (SANDBOX) {
    const expiry = Date.now() + PLAN_EXPIRY_MS[plan];
    await setPlan(user.id, plan, expiry);
    await upsertSubscription({ userId: user.id, stripeId: 'sandbox_' + genId('s'), plan, expiry });
    res.json({ checkoutUrl: `/?stripe=success&plan=${plan}`, sandbox: true });
    return;
  }

  const url = new URL(PLAN_LINKS[plan]);
  url.searchParams.set('client_reference_id', `${user.id}__${plan}`);
  if (user.email) url.searchParams.set('prefilled_email', user.email);
  res.json({ checkoutUrl: url.toString() });
});
