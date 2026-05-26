# Google 登录配置清单

代码已写好(前端 Google 按钮 + 后端验证)。这份是你在 Google Cloud 控制台要做的事,约 10 分钟。
**邮箱 Sign in/Sign up 不需要 Google,这步只为开启"用 Google 登录"。**

> 前提:先按 `SETUP_NEON.md` 接好数据库(账号都存在 Neon)。没接的话登录功能不生效。
> 自检:配完访问 `你的域名/api/health`,`googleClientId` 字段有值即生效;弹窗里会自动出现 Google 按钮(没配则自动隐藏)。

---

## 第 1 步:建 OAuth 客户端 ID

1. 打开 [Google Cloud Console](https://console.cloud.google.com/) → 新建一个项目(或选已有)。
2. 左侧 **APIs & Services → OAuth consent screen(OAuth 同意屏幕)**:
   - User Type 选 **External(外部)** → 创建。
   - 填应用名(MagicRouter Studio)、支持邮箱、开发者邮箱。
   - Scopes 加上 `.../auth/userinfo.email` 和 `.../auth/userinfo.profile`(基本就够)。
   - 测试阶段先加几个测试账号;正式对外要点 **Publish app(发布)**。
3. 左侧 **APIs & Services → Credentials(凭据) → Create Credentials → OAuth client ID**:
   - Application type 选 **Web application**。
   - **Authorized JavaScript origins(已授权的 JavaScript 来源)** 加:
     - `https://supermagicrouter.com`
     - `http://localhost:3000`(本地测试用)
   - **Authorized redirect URIs 不用填**(我们用的是 Google Identity Services 的 ID Token 弹窗模式,不走 redirect)。
   - 创建后复制 **Client ID**(形如 `xxxxx.apps.googleusercontent.com`)。

---

## 第 2 步:配环境变量

Vercel → 项目 → Settings → Environment Variables 加:

| 变量 | 值 |
| :--- | :--- |
| `GOOGLE_CLIENT_ID` | 第 1 步的 Client ID(`xxxx.apps.googleusercontent.com`) |

> 同一个 Client ID 前后端都用:前端 GIS 按钮从 `/api/health` 读它,后端验证 Google 令牌时核对 `aud` 是否等于它。
> 本地测试:写进项目根目录 `.env`(`GOOGLE_CLIENT_ID=xxx`)。

配完 **Redeploy**。

---

## 第 3 步:验证

1. `你的域名/api/health` → 看到 `"googleClientId": "xxxx.apps.googleusercontent.com"`。
2. 触发登录弹窗(购买后,或点右上角账号头像),应看到 **"Continue with Google"** 按钮。
3. 点它 → Google 弹窗选账号 → 自动登录/注册,弹窗关闭、头像变成你的邮箱名。

---

## 工作原理(简要)

- 前端用 Google Identity Services(`accounts.google.com/gsi/client`)渲染按钮,拿到 ID Token(credential)。
- 发到 `/api/auth/google`,后端用 Google 官方 `tokeninfo` 端点验证该 Token、核对 `aud=GOOGLE_CLIENT_ID`,取出邮箱。
- 按邮箱**找/绑/建**用户:
  - 新邮箱 + 当前是匿名用户 → 把邮箱绑到当前账号(保留刚买的订阅/免费额度)。
  - 邮箱已存在 → 登录该账号;若当前匿名用户刚买了订阅,自动迁到该账号(购买后认领)。

---

## 排错

| 现象 | 处理 |
| :--- | :--- |
| 弹窗里没有 Google 按钮 | `/api/health` 的 `googleClientId` 为空 → 没配或没重新部署 |
| 点 Google 报 `client_id 不匹配 / AUD_MISMATCH` | 前后端用的不是同一个 Client ID;或域名不在 Authorized origins |
| Google 弹窗报 `origin not allowed` / 403 | 当前域名没加进 **Authorized JavaScript origins**(注意 http vs https、端口) |
| `/api/auth/google` 返回 503 `NO_GOOGLE` | 后端 `GOOGLE_CLIENT_ID` 没配 |
| 登录成功但订阅没跟过来 | 该邮箱已是别的账号且那个账号套餐更新 → 以更优套餐为准(设计如此) |

---

## Apple 登录(暂未做)

本次只做了邮箱 + Google。Apple 登录需 Apple 开发者账号($99/年)+ Services ID + .p8 密钥 + 后端签 client_secret JWT,工程量大,等需要时再加。
