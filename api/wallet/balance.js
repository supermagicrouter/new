// GET /api/wallet/balance — 返回当前用户钱包余额（credits = cents）
// 鉴权：需要 Authorization: Bearer <JWT>
import { withApi, authUser, getBalance } from '../_authdb.js';

export default withApi(async (req, res) => {
  if (req.method !== 'GET') { res.status(405).json({ error: 'GET only' }); return; }
  const user = await authUser(req);
  if (!user) { res.status(401).json({ error: '未登录', code: 'NO_AUTH' }); return; }
  const balance = await getBalance(user.id);
  res.json({
    creditBalance: balance,                       // 整数 credits（= cents）
    usdEquivalent: (balance / 100).toFixed(2),    // 仅展示用：$x.xx
    currency: 'credits',
    note: '1 credit = $0.01 USD',
  });
});
