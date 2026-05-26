// POST /api/plan/validate — 校验功能/模型权限（服务端权威），可选消耗一次免费额度
// 需要 Bearer。入参：{ feature, consume? }；返回 { allowed, reason:'ok'|'quota'|'upgrade', user }
import { withApi, authUser, sanitizeUser, incUsageIfUnder, PLAN_ACCESS } from '../_authdb.js';

export default withApi(async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const { feature, consume } = req.body || {};
  let user = await authUser(req);
  if (!user) { res.status(401).json({ error: '未登录', code: 'NO_AUTH' }); return; }

  const now = Date.now();
  const active = user.plan && user.plan !== 'free' && Number(user.plan_expiry) > now;

  let allowed, reason;
  if (active) {
    const access = PLAN_ACCESS[user.plan];
    allowed = access === '*' || !feature || (Array.isArray(access) && access.includes(feature));
    reason = allowed ? 'ok' : 'upgrade';
  } else {
    allowed = (user.usage || 0) < (user.max_usage || 3);
    reason = allowed ? 'ok' : 'quota';
    if (allowed && consume) {
      const r = await incUsageIfUnder(user.id); // 原子 +1，越界返回 ok:false
      if (r.ok) user = r.user;
      else { allowed = false; reason = 'quota'; user = r.user || user; }
    }
  }
  res.json({ allowed, reason, user: sanitizeUser(user) });
});
