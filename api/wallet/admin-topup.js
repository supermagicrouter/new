// POST /api/wallet/admin-topup — 手动充值（沙盒态自由 / 生产需 ADMIN_TOKEN）
// 入参：{ credits, source?, targetUserId? }
//   - 沙盒模式 (SANDBOX=1)：targetUserId 可选，缺省给自己充
//   - 生产模式：必须带 header  x-admin-token: <ADMIN_TOKEN>，targetUserId 必填
// 用途：Stripe 接入前的内部测试 / 客服补偿
import { withApi, authUser, creditUser, getUserById, SANDBOX } from '../_authdb.js';

const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';

export default withApi(async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }

  const { credits, source = 'admin', targetUserId } = req.body || {};
  const c = Math.floor(Number(credits || 0));
  if (!Number.isFinite(c) || c <= 0) {
    res.status(400).json({ error: 'credits 必须是 > 0 的整数', code: 'BAD_AMOUNT' }); return;
  }
  if (c > 1_000_000) {
    res.status(400).json({ error: 'credits 单次不能超过 1,000,000（防爆炸保护）', code: 'AMOUNT_TOO_LARGE' }); return;
  }

  let userId = null;
  if (targetUserId) {
    // 给别人充：必须沙盒态 或 ADMIN_TOKEN 匹配
    const headerToken = req.headers['x-admin-token'] || req.headers['X-Admin-Token'];
    const allowed = SANDBOX || (ADMIN_TOKEN && headerToken === ADMIN_TOKEN);
    if (!allowed) {
      res.status(403).json({ error: '需要 ADMIN_TOKEN', code: 'FORBIDDEN' }); return;
    }
    const u = await getUserById(targetUserId);
    if (!u) { res.status(404).json({ error: '目标用户不存在', code: 'USER_NOT_FOUND' }); return; }
    userId = u.id;
  } else {
    // 给自己充：仅沙盒态允许（生产环境不能自助充值）
    if (!SANDBOX) {
      res.status(403).json({ error: '生产环境禁止自助充值；请走 Stripe 流程', code: 'SELF_TOPUP_DISABLED' }); return;
    }
    const me = await authUser(req);
    if (!me) { res.status(401).json({ error: '未登录', code: 'NO_AUTH' }); return; }
    userId = me.id;
  }

  const r = await creditUser(userId, c, { type: 'topup', source, admin: true });
  if (!r.ok) {
    res.status(500).json({ error: r.error || '充值失败', code: 'TOPUP_FAILED' }); return;
  }

  res.json({
    ok: true,
    userId,
    addedCredits: c,
    newBalance: r.balance,
    newBalanceUSD: (r.balance / 100).toFixed(2),
    txnId: r.txn.id,
    sandbox: SANDBOX,
  });
});
