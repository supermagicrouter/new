# Neon 接入清单（让免费次数防得住 + 账号/订阅真生效）

目标：把数据库接上，让站点从"回退模式（localStorage，可被清缓存绕过）"切换到"服务端权威模式"。
全程约 10 分钟，不用写 SQL（表会自动建）。

> 判断标准：接好后访问 `https://你的域名/api/health`，看到 **`"authReady": true`** 就成了。

---

## 第 1 步：建 Neon 数据库（推荐用 Vercel 一键接）

1. 打开 Vercel 控制台 → 进你的项目 **supervideo** → 顶部 **Storage** 标签。
2. **Create Database** → 选 **Neon (Serverless Postgres)** → Region 随便选近的（如 Singapore）→ Create。
3. 创建后点 **Connect Project**，把它连到 **supervideo**（Production + Preview 都勾上）。
4. 连上后，Vercel 会**自动把连接串注入项目环境变量**（名字通常是 `DATABASE_URL` 或 `POSTGRES_URL`）——你**不用手动复制**。代码两个名字都认。

> 不想用 Vercel 集成？也可以去 [neon.tech](https://neon.tech) 自己建项目，复制 connection string，到第 2 步手动加 `DATABASE_URL`。

---

## 第 2 步：加 JWT_SECRET（登录态签名）

Vercel → 项目 → **Settings → Environment Variables**，新增：

| 变量 | 值 |
| :--- | :--- |
| `JWT_SECRET` | 一串够长的随机字符串。生成：终端跑 `openssl rand -hex 32`，把输出粘进来 |

（如果第 1 步没自动注入连接串，这里再手动加一条 `DATABASE_URL` = Neon 的连接串。）

环境选 **Production**（顺手也勾 Preview / Development）。Save。

---

## 第 3 步：重新部署

环境变量改了必须重新部署才生效：

```
cd "/Users/chen/Library/Application Support/Claude/local-agent-mode-sessions/fcd2844a-76b9-4d21-9b28-861d976b50e5/724a8100-b0d4-414f-b38f-da70fd9a34ce/local_43b19cff-bc22-4d3e-b643-4891d96dde77/outputs" && vercel --prod
```

> 表（users / devices / subscriptions）会在第一次有人访问 API 时**自动创建**（`CREATE TABLE IF NOT EXISTS`），不用手动迁移。

---

## 第 4 步：验证（30 秒）

浏览器打开（或 curl）：

```
https://你的域名/api/health
```

看这几个字段：

- `"dbConfigured": true` —— 数据库连接串已注入
- `"jwtConfigured": true` —— JWT_SECRET 已配
- **`"authReady": true`** —— ✅ 服务端权威模式已开启

只要 `authReady` 是 `true`，前端 `/api/auth/identify` 就会返回 200、`serverOk=true`，账号体系正式接管。

---

## 第 5 步：验证免费次数真的防住了

1. 进站（匿名），用满 3 次免费额度 → 弹付费墙。
2. 打开 DevTools → Application → Local Storage → **删掉 `mr_usage`**（甚至清掉整个 localStorage）。
3. 刷新页面再生成 —— **依然被拦**。
   - 原因：次数现在存在 Postgres，按 `设备UUID + 软指纹` 绑定；清 localStorage 后新 UUID 会被软指纹认回同一用户。

> 天花板提醒：换浏览器 / 无痕窗口 / 换设备 / VPN 仍会被当成新用户、重新给 3 次。这是"允许匿名免费"的固有代价，软指纹只能抬高门槛、堵不死。要彻底堵死需"用前必须注册"。

---

## 第 6 步（可选）：让订阅也真生效

免费次数防护只需第 1-3 步。要让**付款后自动激活套餐**，还要接 Stripe Webhook（详见 `SETUP_AUTH.md` 第三、四节）：

1. Vercel 加环境变量 `STRIPE_SECRET_KEY`、`STRIPE_WEBHOOK_SECRET`。
2. Stripe 后台加 Webhook 指向 `https://你的域名/api/sub/webhook`，事件选 `checkout.session.completed`、`customer.subscription.deleted`。
3. 4 条 Payment Link 的"付款后回跳页"设成 `https://你的域名/?stripe=success&plan=<weekly|monthly|yearly|happyhorse>`。

验证：`/api/health` 里 `"stripeWebhookConfigured": true`。

---

## 本地也想用真数据库测？

在项目根目录建 `.env`（与 server.js 同级），写：

```
DATABASE_URL=（Neon 连接串）
JWT_SECRET=（随便一串长随机字符串）
```

然后 `npm run local`（注意：**不要用** `local:sandbox`，否则会走内存沙盒而不是 Neon）。
终端横幅会显示 `账号模式: 正式（Postgres）`。

---

## 排错速查

| 现象 | 原因 / 处理 |
| :--- | :--- |
| `/api/health` 里 `authReady: false` | `DATABASE_URL` 或 `JWT_SECRET` 没配 / 没重新部署 |
| `/api/auth/identify` 返回 503 `NO_DB` | 连接串没注入；检查 Vercel 环境变量 + 重新部署 |
| 清了 `mr_usage` 还能继续用 | 说明仍是回退模式（`authReady=false`）→ 回到第 1-3 步 |
| 报 `Cannot find package '@neondatabase/serverless'` | 极少见；Vercel 会自动 `npm install`，本地则先 `npm install` |
| 控制台出现 `[auth] 服务端未就绪，回退本地模式` | 同上，`authReady` 没到 `true` |
