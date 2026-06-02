// 认证 / 用户 / 订阅 共享层
// 存储：两种实现二选一
//   - SANDBOX=1            → 内存 store（零依赖、零配置，本地 node server.js 测试用；serverless 多实例不共享，仅限本地）
//   - 否则用 DATABASE_URL  → Vercel Postgres / Neon（@neondatabase/serverless，懒加载）
// 密码：Node 内置 crypto.scrypt 加盐哈希；登录态：HMAC-SHA256 签名 JWT。
//
// 环境变量：
//   SANDBOX=1                         ← 开沙盒模式（本地测试，不需要 DB / Stripe）
//   DATABASE_URL（或 POSTGRES_URL）    ← 生产：Neon / Vercel Postgres 连接串
//   JWT_SECRET                        ← 登录态签名密钥（沙盒下有 dev 默认值）
//   STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET ← 生产 webhook 用

import crypto from 'crypto';

export const SANDBOX = process.env.SANDBOX === '1';
// 自动探测 Postgres 连接串：先标准名，再兼容 Vercel 集成自定义前缀（如 STORAGE_DATABASE_URL）
function detectDbUrl() {
  const env = process.env;
  if (env.DATABASE_URL) return env.DATABASE_URL;
  if (env.POSTGRES_URL) return env.POSTGRES_URL;
  if (env.POSTGRES_PRISMA_URL) return env.POSTGRES_PRISMA_URL;
  const isPg = (v) => typeof v === 'string' && v.startsWith('postgres');
  // 优先 pooled（结尾正好是 DATABASE_URL / POSTGRES_URL），避开 _UNPOOLED / _NON_POOLING / PRISMA
  const pooled = Object.keys(env).find(k => /(^|_)(DATABASE_URL|POSTGRES_URL)$/.test(k) && isPg(env[k]));
  if (pooled) return env[pooled];
  const any = Object.keys(env).find(k => /(DATABASE_URL|POSTGRES_URL)/.test(k) && isPg(env[k]));
  return any ? env[any] : '';
}
export const DB_URL = detectDbUrl();
export const JWT_SECRET = process.env.JWT_SECRET || (SANDBOX ? 'sandbox-dev-secret-not-for-prod' : '');
export const FREE_LIMIT = parseInt(process.env.FREE_LIMIT || '3', 10);

export const PLAN_ACCESS = {
  weekly: ['chat', 'autoclip'],
  monthly: '*',
  yearly: '*',
  happyhorse: ['chat', 'text2video', 'img2video', 'photo-anim', 'autoclip'],
};
export const PLAN_EXPIRY_MS = {
  weekly: 7 * 24 * 3600 * 1000,
  monthly: 30 * 24 * 3600 * 1000,
  yearly: 365 * 24 * 3600 * 1000,
  happyhorse: 30 * 24 * 3600 * 1000,
};

// ===================================================================
//   Store 抽象：内存版 / Postgres 版
// ===================================================================
function makeMemoryStore() {
  const users = new Map();      // id -> user row
  const emailIdx = new Map();   // email -> id
  const deviceIdx = new Map();  // deviceKey -> id
  const subs = new Map();       // stripe_id -> sub row
  const walletTxns = new Map(); // txn_id -> { id, user_id, type, delta_cents, model_id, meta, created_at }
  const clone = u => (u ? { ...u, device_ids: [...(u.device_ids || [])] } : null);
  return {
    kind: 'memory',
    async ensureSchema() {},
    async getUserById(id) { return clone(users.get(id)); },
    async getUserByEmail(email) { const id = emailIdx.get(email); return id ? clone(users.get(id)) : null; },
    async getUserByDevice(key) { const id = deviceIdx.get(key); return id ? clone(users.get(id)) : null; },
    async createUser({ id, email = null, password_hash = null, deviceKeys = [], maxUsage = FREE_LIMIT }) {
      const now = Date.now();
      const u = { id, email, password_hash, device_ids: [...deviceKeys], usage: 0, max_usage: maxUsage, plan: 'free', plan_expiry: 0, credit_balance: 0, created_at: now, updated_at: now };
      users.set(id, u);
      if (email) emailIdx.set(email, id);
      for (const k of deviceKeys) deviceIdx.set(k, id);
      return clone(u);
    },
    async linkDevice(key, userId) {
      deviceIdx.set(key, userId);
      const u = users.get(userId);
      if (u && !u.device_ids.includes(key)) u.device_ids.push(key);
    },
    async setEmailPassword(id, email, passwordHash) {
      const u = users.get(id); if (!u) return null;
      if (u.email) emailIdx.delete(u.email);
      u.email = email; u.password_hash = passwordHash; u.updated_at = Date.now();
      emailIdx.set(email, id);
      return clone(u);
    },
    async incUsageIfUnder(id) {
      const u = users.get(id); if (!u) return { ok: false, user: null };
      if ((u.usage || 0) < (u.max_usage || FREE_LIMIT)) { u.usage = (u.usage || 0) + 1; u.updated_at = Date.now(); return { ok: true, user: clone(u) }; }
      return { ok: false, user: clone(u) };
    },
    async setPlan(id, plan, expiry) {
      const u = users.get(id); if (!u) return null;
      u.plan = plan; u.plan_expiry = expiry; u.updated_at = Date.now(); return clone(u);
    },
    async upsertSubscription({ userId, stripeId, plan, expiry }) {
      subs.set(stripeId, { id: 'sub_' + stripeId, user_id: userId, stripe_id: stripeId, plan, status: 'active', expiry, created_at: Date.now() });
    },
    async cancelSubscription(stripeId) { const s = subs.get(stripeId); if (s) s.status = 'canceled'; },
    // 把 fromId（匿名、已付）名下更优的有效套餐迁到 targetId（认领账号）
    async claimPlanInto(targetId, fromId) {
      const t = users.get(targetId), f = users.get(fromId);
      if (!t || !f || targetId === fromId) return t ? clone(t) : null;
      const now = Date.now();
      const fActive = f.plan && f.plan !== 'free' && f.plan_expiry > now;
      const tActive = t.plan && t.plan !== 'free' && t.plan_expiry > now;
      if (fActive && (!tActive || f.plan_expiry > t.plan_expiry)) {
        t.plan = f.plan; t.plan_expiry = f.plan_expiry; t.updated_at = now;
        for (const s of subs.values()) if (s.user_id === fromId) s.user_id = targetId;
        f.plan = 'free'; f.plan_expiry = 0;
      }
      return clone(t);
    },
    // ===== 钱包（按量计费，1 credit = $0.01；后端用整数 cents 存）=====
    async getBalance(userId) {
      const u = users.get(userId);
      return u ? Number(u.credit_balance || 0) : 0;
    },
    async creditUser(userId, deltaCents, meta = {}) {
      const u = users.get(userId);
      if (!u) return { ok: false, error: 'user not found' };
      u.credit_balance = Number(u.credit_balance || 0) + Number(deltaCents);
      u.updated_at = Date.now();
      const txn = { id: 'tx_' + crypto.randomBytes(8).toString('hex'), user_id: userId, type: meta.type || 'topup', delta_cents: Number(deltaCents), model_id: meta.model_id || null, meta, created_at: Date.now() };
      walletTxns.set(txn.id, txn);
      return { ok: true, balance: u.credit_balance, txn };
    },
    async debitUser(userId, costCents, meta = {}) {
      const u = users.get(userId);
      if (!u) return { ok: false, error: 'user not found' };
      const cur = Number(u.credit_balance || 0);
      const cost = Number(costCents);
      if (cur < cost) return { ok: false, balance: cur, needed: cost, code: 'INSUFFICIENT_BALANCE' };
      u.credit_balance = cur - cost;
      u.updated_at = Date.now();
      const txn = { id: 'tx_' + crypto.randomBytes(8).toString('hex'), user_id: userId, type: meta.type || 'usage', delta_cents: -cost, model_id: meta.model_id || null, meta, created_at: Date.now() };
      walletTxns.set(txn.id, txn);
      return { ok: true, balance: u.credit_balance, txn };
    },
    async refundUser(userId, refundCents, originalTxnId = null) {
      const u = users.get(userId);
      if (!u) return { ok: false };
      u.credit_balance = Number(u.credit_balance || 0) + Number(refundCents);
      u.updated_at = Date.now();
      const txn = { id: 'tx_' + crypto.randomBytes(8).toString('hex'), user_id: userId, type: 'refund', delta_cents: Number(refundCents), model_id: null, meta: { refund_for: originalTxnId }, created_at: Date.now() };
      walletTxns.set(txn.id, txn);
      return { ok: true, balance: u.credit_balance, txn };
    },
    async getRecentTransactions(userId, limit = 20) {
      const rows = [];
      for (const t of walletTxns.values()) if (t.user_id === userId) rows.push(t);
      rows.sort((a, b) => b.created_at - a.created_at);
      return rows.slice(0, limit);
    },
  };
}

function makePgStore() {
  let _sql = null;
  async function sqlc() {
    if (!_sql) {
      const { neon } = await import('@neondatabase/serverless');
      _sql = neon(DB_URL);
    }
    return _sql;
  }
  let _schema = null;
  return {
    kind: 'postgres',
    async ensureSchema() {
      if (_schema) return _schema;
      _schema = (async () => {
        const sql = await sqlc();
        await sql`CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY, email TEXT UNIQUE, password_hash TEXT,
          device_ids JSONB DEFAULT '[]'::jsonb, usage INTEGER DEFAULT 0, max_usage INTEGER DEFAULT 3,
          plan TEXT DEFAULT 'free', plan_expiry BIGINT DEFAULT 0,
          created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)`;
        await sql`CREATE TABLE IF NOT EXISTS devices (
          device_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at BIGINT NOT NULL)`;
        await sql`CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_id)`;
        await sql`CREATE TABLE IF NOT EXISTS subscriptions (
          id TEXT PRIMARY KEY, user_id TEXT NOT NULL, stripe_id TEXT UNIQUE,
          plan TEXT NOT NULL, status TEXT NOT NULL, expiry BIGINT NOT NULL, created_at BIGINT NOT NULL)`;
        // 钱包：余额 + 流水（按量计费）
        await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS credit_balance INTEGER DEFAULT 0`;
        await sql`CREATE TABLE IF NOT EXISTS wallet_transactions (
          id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
          type TEXT NOT NULL, delta_cents INTEGER NOT NULL,
          model_id TEXT, meta JSONB DEFAULT '{}'::jsonb,
          created_at BIGINT NOT NULL)`;
        await sql`CREATE INDEX IF NOT EXISTS idx_wallet_txn_user ON wallet_transactions(user_id, created_at DESC)`;
      })().catch(e => { _schema = null; throw e; });
      return _schema;
    },
    async getUserById(id) { const sql = await sqlc(); const r = await sql`SELECT * FROM users WHERE id=${id}`; return r[0] || null; },
    async getUserByEmail(email) { const sql = await sqlc(); const r = await sql`SELECT * FROM users WHERE email=${email}`; return r[0] || null; },
    async getUserByDevice(key) { const sql = await sqlc(); const r = await sql`SELECT u.* FROM users u JOIN devices d ON d.user_id=u.id WHERE d.device_id=${key} LIMIT 1`; return r[0] || null; },
    async createUser({ id, email = null, password_hash = null, deviceKeys = [], maxUsage = FREE_LIMIT }) {
      const sql = await sqlc(); const now = Date.now();
      await sql`INSERT INTO users (id,email,password_hash,device_ids,usage,max_usage,plan,plan_expiry,created_at,updated_at)
        VALUES (${id},${email},${password_hash},${JSON.stringify(deviceKeys)}::jsonb,0,${maxUsage},'free',0,${now},${now})`;
      for (const k of deviceKeys) await this.linkDevice(k, id);
      return this.getUserById(id);
    },
    async linkDevice(key, userId) {
      const sql = await sqlc();
      await sql`INSERT INTO devices (device_id,user_id,created_at) VALUES (${key},${userId},${Date.now()})
        ON CONFLICT (device_id) DO UPDATE SET user_id=EXCLUDED.user_id`;
    },
    async setEmailPassword(id, email, passwordHash) {
      const sql = await sqlc();
      await sql`UPDATE users SET email=${email}, password_hash=${passwordHash}, updated_at=${Date.now()} WHERE id=${id}`;
      return this.getUserById(id);
    },
    async incUsageIfUnder(id) {
      const sql = await sqlc();
      const r = await sql`UPDATE users SET usage=usage+1, updated_at=${Date.now()} WHERE id=${id} AND usage<max_usage RETURNING *`;
      if (r[0]) return { ok: true, user: r[0] };
      return { ok: false, user: await this.getUserById(id) };
    },
    async setPlan(id, plan, expiry) {
      const sql = await sqlc();
      await sql`UPDATE users SET plan=${plan}, plan_expiry=${expiry}, updated_at=${Date.now()} WHERE id=${id}`;
      return this.getUserById(id);
    },
    async upsertSubscription({ userId, stripeId, plan, expiry }) {
      const sql = await sqlc(); const now = Date.now();
      await sql`INSERT INTO subscriptions (id,user_id,stripe_id,plan,status,expiry,created_at)
        VALUES (${genId('sub')},${userId},${stripeId},${plan},'active',${expiry},${now})
        ON CONFLICT (stripe_id) DO UPDATE SET status='active', plan=${plan}, expiry=${expiry}`;
    },
    async cancelSubscription(stripeId) {
      const sql = await sqlc();
      await sql`UPDATE subscriptions SET status='canceled' WHERE stripe_id=${stripeId}`;
    },
    async claimPlanInto(targetId, fromId) {
      if (targetId === fromId) return this.getUserById(targetId);
      const sql = await sqlc();
      const fr = (await sql`SELECT * FROM users WHERE id=${fromId}`)[0];
      const t = (await sql`SELECT * FROM users WHERE id=${targetId}`)[0];
      if (!fr || !t) return t || null;
      const now = Date.now();
      const fActive = fr.plan !== 'free' && Number(fr.plan_expiry) > now;
      const tActive = t.plan !== 'free' && Number(t.plan_expiry) > now;
      if (fActive && (!tActive || Number(fr.plan_expiry) > Number(t.plan_expiry))) {
        await sql`UPDATE users SET plan=${fr.plan}, plan_expiry=${fr.plan_expiry}, updated_at=${now} WHERE id=${targetId}`;
        await sql`UPDATE subscriptions SET user_id=${targetId} WHERE user_id=${fromId}`;
        await sql`UPDATE users SET plan='free', plan_expiry=0, updated_at=${now} WHERE id=${fromId}`;
      }
      return (await sql`SELECT * FROM users WHERE id=${targetId}`)[0];
    },
    // ===== 钱包（按量计费，原子扣减用 UPDATE...WHERE credit_balance>=cost）=====
    async getBalance(userId) {
      const sql = await sqlc();
      const r = await sql`SELECT credit_balance FROM users WHERE id=${userId}`;
      return r[0] ? Number(r[0].credit_balance || 0) : 0;
    },
    async creditUser(userId, deltaCents, meta = {}) {
      const sql = await sqlc(); const now = Date.now();
      const r = await sql`UPDATE users SET credit_balance = credit_balance + ${deltaCents}, updated_at=${now} WHERE id=${userId} RETURNING credit_balance`;
      if (!r[0]) return { ok: false, error: 'user not found' };
      const txnId = 'tx_' + crypto.randomBytes(8).toString('hex');
      await sql`INSERT INTO wallet_transactions (id,user_id,type,delta_cents,model_id,meta,created_at)
        VALUES (${txnId},${userId},${meta.type || 'topup'},${deltaCents},${meta.model_id || null},${JSON.stringify(meta)}::jsonb,${now})`;
      return { ok: true, balance: Number(r[0].credit_balance), txn: { id: txnId, type: meta.type || 'topup', delta_cents: Number(deltaCents) } };
    },
    async debitUser(userId, costCents, meta = {}) {
      const sql = await sqlc(); const now = Date.now();
      const r = await sql`UPDATE users SET credit_balance = credit_balance - ${costCents}, updated_at=${now}
        WHERE id=${userId} AND credit_balance >= ${costCents} RETURNING credit_balance`;
      if (!r[0]) {
        const bal = await this.getBalance(userId);
        return { ok: false, balance: bal, needed: Number(costCents), code: 'INSUFFICIENT_BALANCE' };
      }
      const txnId = 'tx_' + crypto.randomBytes(8).toString('hex');
      await sql`INSERT INTO wallet_transactions (id,user_id,type,delta_cents,model_id,meta,created_at)
        VALUES (${txnId},${userId},${meta.type || 'usage'},${-costCents},${meta.model_id || null},${JSON.stringify(meta)}::jsonb,${now})`;
      return { ok: true, balance: Number(r[0].credit_balance), txn: { id: txnId, type: meta.type || 'usage', delta_cents: -Number(costCents) } };
    },
    async refundUser(userId, refundCents, originalTxnId = null) {
      const sql = await sqlc(); const now = Date.now();
      const r = await sql`UPDATE users SET credit_balance = credit_balance + ${refundCents}, updated_at=${now} WHERE id=${userId} RETURNING credit_balance`;
      if (!r[0]) return { ok: false };
      const txnId = 'tx_' + crypto.randomBytes(8).toString('hex');
      await sql`INSERT INTO wallet_transactions (id,user_id,type,delta_cents,model_id,meta,created_at)
        VALUES (${txnId},${userId},'refund',${refundCents},NULL,${JSON.stringify({ refund_for: originalTxnId })}::jsonb,${now})`;
      return { ok: true, balance: Number(r[0].credit_balance), txn: { id: txnId, type: 'refund', delta_cents: Number(refundCents) } };
    },
    async getRecentTransactions(userId, limit = 20) {
      const sql = await sqlc();
      const r = await sql`SELECT * FROM wallet_transactions WHERE user_id=${userId} ORDER BY created_at DESC LIMIT ${limit}`;
      return r;
    },
  };
}

let _store = null;
export function store() {
  if (!_store) _store = SANDBOX ? makeMemoryStore() : makePgStore();
  return _store;
}
export function ensureSchema() { return store().ensureSchema(); }

// 直通到 store 的助手（端点只调这些，不碰具体存储）
export const getUserById = (id) => store().getUserById(id);
export const getUserByEmail = (email) => store().getUserByEmail(email);
export const getUserByDevice = (key) => store().getUserByDevice(key);
export const createUser = (opts) => store().createUser(opts);
export const linkDevice = (key, uid) => store().linkDevice(key, uid);
export const setEmailPassword = (id, email, ph) => store().setEmailPassword(id, email, ph);
export const incUsageIfUnder = (id) => store().incUsageIfUnder(id);
export const setPlan = (id, plan, exp) => store().setPlan(id, plan, exp);
export const upsertSubscription = (s) => store().upsertSubscription(s);
export const cancelSubscription = (sid) => store().cancelSubscription(sid);
export const claimPlanInto = (targetId, fromId) => store().claimPlanInto(targetId, fromId);
// 钱包（按量计费）：1 credit = 1 cent USD
export const getBalance = (uid) => store().getBalance(uid);
export const creditUser = (uid, deltaCents, meta) => store().creditUser(uid, deltaCents, meta);
export const debitUser = (uid, costCents, meta) => store().debitUser(uid, costCents, meta);
export const refundUser = (uid, refundCents, originalTxnId) => store().refundUser(uid, refundCents, originalTxnId);
export const getRecentTransactions = (uid, limit) => store().getRecentTransactions(uid, limit);

// ===== 密码哈希（scrypt）=====
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pw), salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
export function verifyPassword(pw, stored) {
  try {
    const [scheme, saltB64, hashB64] = String(stored || '').split('$');
    if (scheme !== 'scrypt') return false;
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(hashB64, 'base64');
    const actual = crypto.scryptSync(String(pw), salt, expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch { return false; }
}

// ===== JWT（HMAC-SHA256）=====
function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function signToken(payload, expSec = 60 * 60 * 24 * 30) {
  if (!JWT_SECRET) throw new Error('未配置 JWT_SECRET');
  const header = { alg: 'HS256', typ: 'JWT' };
  const nowSec = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: nowSec, exp: nowSec + expSec };
  const data = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(body))}`;
  const sig = b64url(crypto.createHmac('sha256', JWT_SECRET).update(data).digest());
  return `${data}.${sig}`;
}
export function verifyToken(token) {
  try {
    if (!JWT_SECRET || !token) return null;
    const [h, p, s] = String(token).split('.');
    if (!h || !p || !s) return null;
    const expect = b64url(crypto.createHmac('sha256', JWT_SECRET).update(`${h}.${p}`).digest());
    const a = Buffer.from(s), b = Buffer.from(expect);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const body = JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
    if (body.exp && body.exp < Math.floor(Date.now() / 1000)) return null;
    return body;
  } catch { return null; }
}

// ===== 工具 =====
export function genId(prefix = 'u') { return `${prefix}_${crypto.randomBytes(12).toString('hex')}`; }
export function validEmail(e) { return typeof e === 'string' && e.length <= 200 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e); }
export function getBearer(req) {
  const h = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  return h.startsWith('Bearer ') ? h.slice(7) : '';
}
export function sanitizeUser(u) {
  if (!u) return null;
  const now = Date.now();
  const active = u.plan && u.plan !== 'free' && Number(u.plan_expiry) > now;
  return {
    id: u.id, email: u.email || null, bound: !!u.email,
    plan: active ? u.plan : 'free', planExpiry: Number(u.plan_expiry) || 0,
    usage: u.usage || 0, maxUsage: u.max_usage || FREE_LIMIT, active: !!active,
    creditBalance: Number(u.credit_balance || 0), // 钱包余额（cents）
  };
}
export async function authUser(req) {
  const claims = verifyToken(getBearer(req));
  if (!claims || !claims.uid) return null;
  return getUserById(claims.uid);
}

// CORS + 配置检查 + 错误包装（webhook 除外）
export function withApi(handler) {
  return async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') { res.status(200).end(); return; }
    try {
      if (!SANDBOX) {
        if (!DB_URL) { res.status(503).json({ error: '后端数据库未配置（DATABASE_URL）', code: 'NO_DB' }); return; }
        if (!JWT_SECRET) { res.status(503).json({ error: '后端未配置 JWT_SECRET', code: 'NO_JWT' }); return; }
      }
      await ensureSchema();
      await handler(req, res);
    } catch (e) {
      console.error('[authdb]', e);
      res.status(500).json({ error: e.message, code: e.code });
    }
  };
}
