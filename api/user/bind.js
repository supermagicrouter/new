// POST /api/user/bind — 把邮箱+密码绑定到当前匿名设备账号（订阅前触发）
// 需要 Bearer（匿名 token）。保留已用次数。入参：{ email, password }
import { withApi, authUser, getUserByEmail, setEmailPassword, hashPassword, signToken, sanitizeUser, validEmail } from '../_authdb.js';

export default withApi(async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const { email, password } = req.body || {};
  if (!validEmail(email)) { res.status(400).json({ error: '邮箱格式不正确', code: 'BAD_EMAIL' }); return; }
  if (!password || String(password).length < 6) { res.status(400).json({ error: '密码至少 6 位', code: 'WEAK_PASSWORD' }); return; }

  const current = await authUser(req);
  if (!current) { res.status(401).json({ error: '未识别到当前设备账号，请刷新重试', code: 'NO_AUTH' }); return; }
  if (current.email) { res.status(400).json({ error: '当前账号已绑定邮箱', code: 'ALREADY_BOUND' }); return; }

  const existing = await getUserByEmail(email);
  if (existing && existing.id !== current.id) {
    res.status(409).json({ error: '该邮箱已注册，请改用登录', code: 'EMAIL_TAKEN' }); return;
  }

  const user = await setEmailPassword(current.id, email, hashPassword(password));
  res.json({ token: signToken({ uid: user.id }), user: sanitizeUser(user) });
});
