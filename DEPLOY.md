# 部署到阿里云函数计算 FC

把 HappyHorse Studio 部署到阿里云函数计算 3.0，对国内用户访问 DashScope 延迟最低（同地域 50-100ms）。

## 总览

```
浏览器
  ↓ HTTPS
FC 自定义域名 (你的域名 / FC 默认 *.fcapp.run)
  ↓
FC Web 函数 (跑 server.js，监听 9000)
  ↓ 同 region 调用
DashScope API (dashscope.aliyuncs.com)
```

## 一次性准备（约 30 分钟）

### 1. 创建阿里云 RAM 子账号 + AK/SK

为安全起见，**不要用主账号 AK**。

去 [RAM 控制台](https://ram.console.aliyun.com/users) → 创建用户「fc-deploy」→ 勾选「OpenAPI 调用访问」→ 创建 → 记下 AccessKey ID 和 Secret。

权限授权：给这个子账号加这两个策略
- `AliyunFCFullAccess` —— 函数计算
- `AliyunRAMFullAccess` —— 让 FC 创建服务角色（首次部署需要）

### 2. 装 Serverless Devs CLI

```bash
npm install -g @serverless-devs/s
s --version  # 验证 v3.x
```

### 3. 配置 AK

```bash
s config add
# 选 alibaba（阿里云）
# 别名：default
# AccessKeyID / Secret：粘上一步拿到的
# 全部回车跳过
```

### 4. 让 .env 里的 KEY 透传给 FC

部署时 s.yaml 用 `${env(DASHSCOPE_API_KEY)}` 读环境变量。所以部署前先：

```bash
cd "/Users/chen/Library/Application Support/Claude/local-agent-mode-sessions/fcd2844a-76b9-4d21-9b28-861d976b50e5/724a8100-b0d4-414f-b38f-da70fd9a34ce/local_43b19cff-bc22-4d3e-b643-4891d96dde77/outputs"

# 让本地 shell 也能读到 .env
export $(grep -v '^#' .env | xargs)
```

## 部署（每次都跑这条）

```bash
npm run deploy
```

第一次部署会问你确认创建服务、绑定角色，全部回车 yes。完成后输出：

```
intranetUrl: http://xxx.cn-hangzhou.fc.aliyuncs.com
internetUrl: https://xxx.cn-hangzhou.fcapp.run
```

打开 `internetUrl`（带 https）就是你的网站。

## 看日志 / 调试

```bash
npm run deploy:logs   # 实时尾随日志
s logs --type failed  # 只看失败的请求
```

## 绑自己的域名

FC 默认域名 `*.fcapp.run` 可以直接用，但要绑自己的 `studio.example.com`：

### 海外域名（不用备案）

1. 域名商（Namecheap / GoDaddy / Cloudflare）解析 CNAME → `xxx.cn-hangzhou.fcapp.run`
2. FC 控制台 → 域名管理 → 添加自定义域名
3. 上传 SSL 证书（[阿里云 SSL](https://www.aliyun.com/product/cas) 有免费 DV 证书）
4. 路由 `/* → happyhorse-studio` 函数

### 国内域名（必须 ICP 备案）

如果用 `.cn` 或者域名要解析到国内服务器，需要 ICP 备案：
- 个人备案：7-15 天，免费
- 流程：[阿里云备案中心](https://beian.aliyun.com/)
- 备案完成后再绑域名

## 升级 / 重新部署

改完代码直接：

```bash
npm run deploy
```

只会上传变化的部分，30 秒内完成。

## 看部署了什么

```bash
npm run deploy:info
```

## 删除所有云上资源

```bash
npm run deploy:remove
```

会删除函数 + 域名绑定（不删 OSS、不删账号）。

## 成本估算

按调用付费：
- 函数调用：前 100 万次免费，之后 ¥0.013 / 万次
- 计算资源：vCPU * GB * 秒，约 ¥0.000017 / GB*s
- 流量：FC 出流量 ¥0.5/GB（DashScope 同地域内网调用免费）

**估算个人 demo：每月 1 万次调用、平均执行 10s → 约 ¥3-5/月**。

视频任务（30-60s）会算到执行时长里，所以视频用得多月成本可能 ¥20-50。

## 常见坑

**Q: `s deploy` 报 NoPermission**
RAM 子账号没加 FC 全权限。回 RAM 控制台补 `AliyunFCFullAccess`。

**Q: 部署成功但访问 502**
服务没起来。`npm run deploy:logs` 看看 server.js 启动报错——多半是端口没监听 9000，或者依赖没装。

**Q: 函数冷启动慢**
首次调用要 2-3 秒。FC 控制台 → 实例并发度 → 设个最小 1 个预留实例，可以消除冷启动（每月加约 ¥30）。

**Q: 想本地一键开发 + 部署预览环境**

```bash
s deploy --use-local   # 本地构建产物部署
s local start          # 本地容器模拟 FC 跑
```

## 下一步建议

1. 加 OSS 上传端点：让图生视频接受用户本地图片（现在前端用 dataUrl 直传，量大会慢）
2. 加访问统计：FC 控制台自带，或接 SLS 日志服务
3. 加配额：每个 IP 每天能调多少次，防止被滥用
4. 加用户系统：用阿里云 IDaaS / Auth0
