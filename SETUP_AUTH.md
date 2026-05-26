# 匿名使用 + 订阅强制绑定邮箱 — 配置清单

代码已全部写好。这份清单是你需要在 **控制台** 手动做的事（开数据库、配环境变量、配 Stripe Webhook）。
做完之前，站点会自动运行在"本地回退模式"（localStorage），功能照常，只是没有服务端账号体系。
配好环境变量并重新部署后，匿名认证 + 邮箱绑定会自动启用。

---

## 〇、沙盒模式（本地零配置测试，推荐先跑）

不想先开数据库 / 接 Stripe？用沙盒模式在本机把整条链路点通：

```bash
npm install            # 一次即可（装 express 等）
npm run local:sandbox  # = SANDBOX=1 node server.js
# 打开 http://localhost:3000
```

沙盒模式下：
- 用**内存 store**，不连任何数据库（重启即清空，仅本地单进程有效）。
- `JWT_SECRET` 用内置 dev 值，**无需任何环境变量**。
- 订阅**不接 Stripe**：点订阅 → 绑定邮箱 → 直接激活套餐（模拟付款成功回跳），可完整体验"匿名→绑定→订阅→服务端权威用量"。
- **AI自动剪辑也走模拟**：不接阿里云 VOD，文件上传跳过 OSS，生成直接返回一段示例视频（结果会标注"🧪 沙盒示例"）。真实出片需配 `ALI_AK_ID` / `ALI_AK_SECRET`（阿里云 RAM + AliyunVODFullAccess）+ Vercel Pro。

> 沙盒只用于本地测试。**线上 Vercel 不要开 SANDBOX**（serverless 多实例不共享内存，数据会丢）。线上按下面正式步骤接 Postgres。

自动化回归（已验证 10/10 通过）：`SANDBOX=1 node server.js` 起服务后，对 8 个端点跑匿名认证、额度消耗、绑定、订阅激活、登录找回等用例。

---

## 一、设计回顾

- 匿名用户进站即可用（服务端按 设备UUID + 软指纹 发一个匿名账号，免费 3 次）。
- 清缓存换了 UUID，靠软指纹仍能找回同一账号 → 抬高刷免费次数的门槛。
- 点订阅时：未绑定邮箱 → 弹"绑定邮箱+设置密码"窗 → 绑定后才跳 Stripe。
- 付款 → Stripe Webhook 回调 → 服务端写订阅 → 前端轮询 `sub/status` 自动激活。
- 免费次数、订阅状态全部由服务端（Postgres）管理，localStorage 只缓存登录态 token。

---

## 二、第 1 步：开数据库（Neon / Vercel Postgres）

任选其一，拿到一条 Postgres 连接串：

- **Vercel 控制台** → 项目 → Storage → Create → 选 **Postgres（Neon）** → 连接到项目。
  Vercel 会自动注入 `POSTGRES_URL` / `DATABASE_URL` 环境变量，**无需手填**。
- 或自己在 [neon.tech](https://neon.tech) 建库，复制连接串，手动填到下面的 `DATABASE_URL`。

> 建表是**自动**的：第一次有人访问 API 时会跑 `CREATE TABLE IF NOT EXISTS`（users / devices / subscriptions），不用你手动迁移。

---

## 三、第 2 步：配环境变量（Vercel → Settings → Environment Variables）

| 变量 | 必填 | 说明 |
| :--- | :--: | :--- |
| `DATABASE_URL` | ✅ | Postgres 连接串（用 Vercel Postgres 的话它叫 `POSTGRES_URL`，代码两个都认） |
| `JWT_SECRET` | ✅ | 登录态签名密钥，填一串够长的随机字符串（如 `openssl rand -hex 32` 生成） |
| `STRIPE_SECRET_KEY` | ✅ | Stripe 私钥 `sk_live_...`（Webhook 验签 + SDK 用） |
| `STRIPE_WEBHOOK_SECRET` | ✅ | Stripe Webhook 的 Signing secret `whsec_...`（见第 3 步） |
| `FREE_LIMIT` | 可选 | 匿名免费次数，默认 `3` |
| `STRIPE_LINK_WEEKLY/MONTHLY/YEARLY/HAPPYHORSE` | 可选 | 覆盖默认 Payment Link（默认用代码里现有的 4 条） |

配完记得 **Redeploy** 让变量生效。

---

## 四、第 3 步：配 Stripe Webhook

Stripe 后台 → Developers → Webhooks → **Add endpoint**：

- **Endpoint URL**：`https://supermagicrouter.com/api/sub/webhook`
- **监听事件**：`checkout.session.completed`、`customer.subscription.deleted`
- 创建后点进去复制 **Signing secret（whsec_...）** → 填到环境变量 `STRIPE_WEBHOOK_SECRET`。

### Payment Link 的回跳页
每条 Payment Link（4 个套餐）在 Stripe 后台 → 该 Link → "After payment / 付款后" → 设为跳回：

```
https://supermagicrouter.com/?stripe=success&plan=<套餐>
```

`<套餐>` 分别填 `weekly` / `monthly` / `yearly` / `happyhorse`。
前端看到 `?stripe=success` 就会轮询 `sub/status` 等 Webhook 把套餐写进库后自动激活。

> 把付款人对回用户靠的是 `client_reference_id`，由 `/api/sub/create` 自动拼成 `userId__plan` 透传给 Stripe，Webhook 解析它写订阅。**Payment Link 本身不用做任何额外配置**。

---

## 五、API 一览

| 端点 | 方法 | 作用 |
| :--- | :--- | :--- |
| `/api/auth/identify` | POST | 设备指纹认证，发匿名账号 + token |
| `/api/auth/register` | POST | 邮箱密码注册（带匿名 token 则升级原账号，保留次数） |
| `/api/auth/login` | POST | 邮箱密码登录，并把当前设备挂到该账号 |
| `/api/user/bind` | POST | 把邮箱+密码绑定到当前匿名设备账号（订阅前触发） |
| `/api/sub/create` | POST | 返回带 `client_reference_id` 的 Stripe 跳转地址；未绑定返回 `NEED_BIND` |
| `/api/sub/status` | GET | 查订阅 + 用量（前端轮询） |
| `/api/sub/webhook` | POST | Stripe 回调，写订阅（禁用 bodyParser 做 raw 验签） |
| `/api/plan/validate` | POST | 校验功能/模型权限，可选 `consume:true` 原子消耗一次免费额度 |

数据表：`users`（id/email/password_hash/usage/max_usage/plan/plan_expiry…）、`devices`（device_id→user_id）、`subscriptions`（stripe_id/plan/status/expiry…）。

---

## 六、注意事项 / 排错

- **没配数据库时**：API 返回 `503 NO_DB`，前端自动回退 localStorage 模式，站点照常。所以可以先部署、后配库。
- **密码安全**：用 Node 内置 `crypto.scrypt` 加盐哈希，不存明文；登录态是 HMAC-SHA256 签名的 JWT。
- **Webhook 验签失败**：本项目已对 `/api/sub/webhook` 设 `export const config = { api:{ bodyParser:false } }` 并自行读 raw body。若仍报签名错误，确认 Vercel 没有别的中间件在解析这个路由的 body，且 `STRIPE_WEBHOOK_SECRET` 与该 endpoint 完全对应。
- **指纹防刷**：软指纹（UA/屏幕/时区/canvas 哈希）只能抬高门槛，无法 100% 防（用户换浏览器/隐身/设备仍是新账号）。要更强需上专业风控，按需再加。
- **新依赖**：`@neondatabase/serverless`、`stripe` 已加进 `package.json`，Vercel 部署时自动 `npm install`。

---

## 七、上线步骤小结

1. 开 Neon/Vercel Postgres → 拿到 `DATABASE_URL`
2. Vercel 配 4 个必填环境变量 → Redeploy
3. Stripe 加 Webhook（`/api/sub/webhook`）→ 复制 `whsec_` 填环境变量
4. 4 条 Payment Link 的回跳页设成 `…/?stripe=success&plan=<套餐>`
5. 重新部署 `vercel --prod`，进站测试：匿名用 → 订阅弹绑定窗 → 付款 → 自动激活
