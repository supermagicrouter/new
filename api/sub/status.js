// GET /api/sub/status — 查询当前用户订阅 + 用量（前端轮询用）
// 需要 Bearer；返回 { user }（sanitizeUser 已算好当前有效套餐）
import { withApi, authUser, sanitizeUser } from '../_authdb.js';

export default withApi(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'POST') { res.status(405).json({ error: 'GET only' }); return; }
  const user = await authUser(req);
  if (!user) { res.status(401).json({ error: '未登录', code: 'NO_AUTH' }); return; }
  res.json({ user: sanitizeUser(user) });
});
