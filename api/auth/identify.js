// POST /api/auth/identify — 匿名设备认证
// 入参：{ deviceId, fingerprint }；按任一 key 命中则复用，否则建匿名用户。返回 { token, user }
import { withApi, getUserByDevice, createUser, linkDevice, genId, signToken, sanitizeUser } from '../_authdb.js';

export default withApi(async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const { deviceId, fingerprint } = req.body || {};
  const keys = [deviceId, fingerprint].filter(Boolean).map(s => String(s).slice(0, 160));
  if (!keys.length) { res.status(400).json({ error: 'deviceId / fingerprint 至少一个' }); return; }

  // 设备指纹只用于"匿名用户"防刷：仅复用未绑定邮箱的账号。
  // 若指纹指向的是已绑定账号 → 不自动登录它（否则退出登录会被指纹拽回），而是开新匿名身份。
  let user = null;
  for (const k of keys) {
    const u = await getUserByDevice(k);
    if (u && !u.email) { user = u; break; }
  }
  if (!user) {
    user = await createUser({ id: genId('u'), deviceKeys: keys });
  } else {
    for (const k of keys) await linkDevice(k, user.id);
  }
  res.json({ token: signToken({ uid: user.id }), user: sanitizeUser(user) });
});
