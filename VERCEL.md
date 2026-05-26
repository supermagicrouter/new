# 部署到 Vercel + 接管 supermagicrouter.com

把 localhost 这套方案直接搬到生产域名，前端 + 后端一次性。10 分钟。

## 总览

```
浏览器 (supermagicrouter.com)
    ↓ 同源 fetch /api/*
Vercel Edge (托管 index.html + serverless functions)
    ↓ Authorization: Bearer sk-xxx
DashScope (dashscope-intl.aliyuncs.com)
```

前端、后端、模型代理全部由 Vercel 托管，supermagicrouter.com 通过 DNS 指向 Vercel。

## 一、装 Vercel CLI

```bash
npm install -g vercel
```

## 二、首次部署（在 outputs 目录下）

```bash
cd "/Users/chen/Library/Application Support/Claude/local-agent-mode-sessions/fcd2844a-76b9-4d21-9b28-861d976b50e5/724a8100-b0d4-414f-b38f-da70fd9a34ce/local_43b19cff-bc22-4d3e-b643-4891d96dde77/outputs"

vercel
```

会问你几个问题：
- **Set up and deploy "outputs"?** → `Y`
- **Which scope?** → 选你的账号
- **Link to existing project?** → `N`（首次创建）
- **What's your project's name?** → `happyhorse-studio` 或随便起
- **In which directory is your code located?** → 直接回车（`./`）

部署完成后会给你两个 URL：
- Preview URL：`xxx-xxx.vercel.app`（每次部署都是新的）
- Production URL：`happyhorse-studio.vercel.app`（固定）

## 三、配置环境变量

```bash
# 把 DashScope key 上传
vercel env add DASHSCOPE_API_KEY production
# 粘贴 sk-96173acb47104ff5a9ef45c3822b2f5b 回车

vercel env add DASHSCOPE_BASE production
# 粘贴 https://dashscope-intl.aliyuncs.com 回车
```

或者去 [Vercel Dashboard](https://vercel.com/dashboard) → 你的项目 → Settings → Environment Variables 用 UI 加。

## 四、重新部署生产环境（让 env 生效）

```bash
vercel --prod
```

完成后访问 production URL，状态灯应该立刻绿色「已接入 DashScope」。

## 五、绑定 supermagicrouter.com

### 如果 supermagicrouter.com 现在已经在 Vercel 上

那直接：

```bash
vercel domains add supermagicrouter.com
```

Vercel 会指引你做 DNS 验证（如果之前已绑过会跳过这一步）。

### 如果 supermagicrouter.com 在别的地方

你需要去**域名注册商**（namesilo / godaddy / 阿里云万网 / Cloudflare 等）改 DNS：

| 类型 | 主机记录 | 记录值 |
|------|----------|--------|
| A    | @        | `76.76.21.21`（Vercel 的 anycast IP） |
| CNAME | www      | `cname.vercel-dns.com` |

DNS 生效需要几分钟到几小时。在 Vercel 项目 Settings → Domains 里能看到状态从「Invalid Configuration」变成绿色 ✓。

绑定后 supermagicrouter.com 就是这个项目的入口了，跟 localhost 一模一样能用。

## 六、之后的更新流程

改了代码后：

```bash
vercel --prod
```

30 秒部署完。Vercel 会保留旧版本，万一新版有 bug 可以在 Dashboard 一键回滚。

## 看日志 / 调试

```bash
vercel logs --follow
```

或者去 Dashboard → 项目 → Logs，能看到每次 API 调用的请求和响应。

## 几个注意点

**1. 视频生成超时**
Vercel Hobby 计划 serverless function 最长跑 10 秒，Pro 是 60 秒。我们代码里每个端点设了 `maxDuration: 30`，对**提交任务**够用（提交是同步秒回的 task_id）。**轮询任务**也是单次秒回，由前端在循环里查，所以视频生成不会被 30 秒卡住。

**2. 图生视频的图片上传**
当前前端把图片用 base64 dataURL 直传给 DashScope，对小图（<5MB）OK。生产环境建议加一个 `/api/upload` 端点把图传到 Vercel Blob 或阿里云 OSS，DashScope 拿公网 URL。需要的话告诉我加上。

**3. 成本**
Vercel Hobby 计划：每月 100GB 带宽 + 100GB-小时函数执行 = 个人玩免费。如果用户量大或视频请求多，升 Pro（每月 $20）。
DashScope 部分按调用付费，跟域名无关。

**4. 国内访问**
Vercel 的 Edge 在新加坡/东京有节点，国内访问普遍 OK 但可能不稳定。如果主要服务国内用户，长期可以再考虑迁到阿里云函数计算（s.yaml 已经准备好了）。

## 删除项目

```bash
vercel remove happyhorse-studio
```
