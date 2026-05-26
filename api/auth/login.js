// POST /api/auth/login — 邮箱密码登录
// 入参：{ email, password, deviceId? }
// 成功后把当前设备挂到该账号（多设备登录），返回 { token, user }
import { withApi, authUser, getUserByEmail, getUserById, linkDevice, claimPlanInto, verifyPassword, signToken, sanitizeUser } from '../_authdb.js';

export default withApi(async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const { email, password, deviceId } = req.body || {};
  let user = await getUserByEmail(email);
  if (!user || !user.password_hash || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: '邮箱或密码错误', code: 'BAD_CREDENTIALS' }); return;
  }
  // 购买后认领：当前匿名用户刚买了订阅 → 登录已有账号时把订阅迁过去
  const current = await authUser(req);
  if (current && !current.email && current.id !== user.id) {
    await claimPlanInto(user.id, current.id);
    user = await getUserById(user.id);
  }
  if (deviceId) await linkDevice(String(deviceId).slice(0, 160), user.id);
  res.json({ token: signToken({ uid: user.id }), user: sanitizeUser(user) });
});
