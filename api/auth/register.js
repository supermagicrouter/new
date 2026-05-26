// POST /api/auth/register — 注册 / 把匿名设备升级为已绑定账号
// 入参：{ email, password, deviceId? } + 可选 Bearer（匿名 token）
import { withApi, authUser, getUserByEmail, createUser, setEmailPassword, linkDevice, genId, hashPassword, signToken, sanitizeUser, validEmail } from '../_authdb.js';

export default withApi(async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const { email, password, deviceId } = req.body || {};
  if (!validEmail(email)) { res.status(400).json({ error: '邮箱格式不正确', code: 'BAD_EMAIL' }); return; }
  if (!password || String(password).length < 6) { res.status(400).json({ error: '密码至少 6 位', code: 'WEAK_PASSWORD' }); return; }

  const current = await authUser(req);
  const existing = await getUserByEmail(email);
  if (existing && (!current || existing.id !== current.id)) {
    res.status(409).json({ error: '该邮箱已注册，请直接登录', code: 'EMAIL_TAKEN' }); return;
  }

  let user;
  if (current && !current.email) {
    user = await setEmailPassword(current.id, email, hashPassword(password));
  } else if (current && current.email) {
    res.status(400).json({ error: '当前账号已绑定邮箱', code: 'ALREADY_BOUND' }); return;
  } else {
    const keys = deviceId ? [String(deviceId).slice(0, 160)] : [];
    user = await createUser({ id: genId('u'), email, password_hash: hashPassword(password), deviceKeys: keys });
  }
  res.json({ token: signToken({ uid: user.id }), user: sanitizeUser(user) });
});
