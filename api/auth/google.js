// POST /api/auth/google — Google 一键登录（Google Identity Services 的 ID Token）
// 入参：{ credential, deviceId } + 可选 Bearer（当前匿名 token）
// 验证：用 Google tokeninfo 校验 credential（避免引第三方库做 JWKS 验签），再核对 aud=GOOGLE_CLIENT_ID
// 行为：按邮箱找/绑/建用户；若当前匿名用户刚买了订阅，则把订阅迁到认领账号（购买后认领）
// 需要环境变量：GOOGLE_CLIENT_ID（与前端 GIS 用的同一个）
import { withApi, authUser, getUserByEmail, getUserById, createUser, setEmailPassword, linkDevice, claimPlanInto, genId, signToken, sanitizeUser, validEmail } from '../_authdb.js';

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';

export default withApi(async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const { credential, deviceId } = req.body || {};
  if (!credential) { res.status(400).json({ error: '缺少 Google 凭证', code: 'NO_CREDENTIAL' }); return; }
  if (!GOOGLE_CLIENT_ID) { res.status(503).json({ error: '后端未配置 GOOGLE_CLIENT_ID', code: 'NO_GOOGLE' }); return; }

  // 用 Google 官方 tokeninfo 端点验证 ID Token
  let info;
  try {
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential));
    info = await r.json();
    if (!r.ok || info.error) throw new Error(info.error_description || info.error || ('HTTP ' + r.status));
  } catch (e) {
    res.status(401).json({ error: 'Google 凭证验证失败：' + e.message, code: 'BAD_GOOGLE_TOKEN' });
    return;
  }
  if (info.aud !== GOOGLE_CLIENT_ID) {
    res.status(401).json({ error: 'Google 凭证 client_id 不匹配', code: 'AUD_MISMATCH' });
    return;
  }
  const email = info.email || '';
  if (!validEmail(email)) { res.status(401).json({ error: 'Google 未返回有效邮箱', code: 'NO_EMAIL' }); return; }
  const dev = deviceId ? String(deviceId).slice(0, 160) : null;

  const current = await authUser(req);          // 当前匿名用户（可能已付订阅）
  const existing = await getUserByEmail(email);
  let user;

  if (existing) {
    // 已有该邮箱账号 → 登录它；当前匿名用户刚买的订阅迁过去
    if (current && !current.email && current.id !== existing.id) {
      await claimPlanInto(existing.id, current.id);
    }
    if (dev) await linkDevice(dev, existing.id);
    user = await getUserById(existing.id);
  } else if (current && !current.email) {
    // 匿名用户首次 Google 登录 → 邮箱绑到当前账号（Google 用户无密码，保留订阅/次数）
    user = await setEmailPassword(current.id, email, null);
    if (dev) await linkDevice(dev, current.id);
  } else {
    // 全新 Google 用户
    user = await createUser({ id: genId('u'), email, password_hash: null, deviceKeys: dev ? [dev] : [] });
  }

  res.json({ token: signToken({ uid: user.id }), user: sanitizeUser(user) });
});
