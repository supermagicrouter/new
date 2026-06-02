// GET /api/wallet/transactions?limit=20 — 返回最近 N 条钱包流水
// 鉴权：需要 Authorization: Bearer <JWT>
// 返回流水类型：topup（充值 +）/ usage（消费 -）/ refund（退款 +）/ admin（手动调整）
import { withApi, authUser, getRecentTransactions } from '../_authdb.js';

export default withApi(async (req, res) => {
  if (req.method !== 'GET') { res.status(405).json({ error: 'GET only' }); return; }
  const user = await authUser(req);
  if (!user) { res.status(401).json({ error: '未登录', code: 'NO_AUTH' }); return; }
  const limit = Math.min(parseInt(req.query?.limit || '20', 10) || 20, 100);
  const items = await getRecentTransactions(user.id, limit);
  res.json({
    items,
    total: items.length,
    currency: 'credits',
    note: '1 credit = $0.01 USD',
  });
});
