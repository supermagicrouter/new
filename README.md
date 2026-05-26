# HappyHorse Studio

一站式 AI 创作平台，接入阿里云百炼（DashScope）的全系模型：Qwen 对话、通义万相图像 / 视频。

## 三步上手

### 1. 拿 API Key

到 [阿里云百炼控制台](https://bailian.console.aliyun.com/?apiKey=1) 创建 API Key，复制以 `sk-` 开头的字符串。

### 2. 安装并配置

```bash
cd /Users/chen/Library/Application\ Support/Claude/local-agent-mode-sessions/fcd2844a-76b9-4d21-9b28-861d976b50e5/724a8100-b0d4-414f-b38f-da70fd9a34ce/local_43b19cff-bc22-4d3e-b643-4891d96dde77/outputs

npm install

cp .env.example .env
# 编辑 .env 把 sk-xxx 换成你的真实 key
```

### 3. 启动

```bash
npm start
```

打开 http://localhost:3000 即可使用。

## 架构

```
浏览器 (index.html)
    ↓ fetch /api/*
Node.js 代理 (server.js)
    ↓ Authorization: Bearer sk-xxx
DashScope API (dashscope.aliyuncs.com)
```

为什么需要代理：
- **CORS**：浏览器直接调阿里 API 会被拦截
- **安全**：API Key 不能暴露在前端代码里
- **异步轮询**：图像 / 视频是异步任务，统一在后端管理

## 接入的模型

| 能力 | 阿里模型 ID | 调用类型 | 前端入口 |
|------|------------|---------|---------|
| 多轮对话 | `qwen-max` | 同步 / 流式 | 对话页 |
| 图像理解 | `qwen-vl-plus` | 同步 | 对话页（上传图片） |
| 文生图 | `wanx2.1-t2i-turbo` | 异步 | AI 图像创作、电商素材 |
| 文生视频 | `wanx2.1-t2v-turbo` | 异步 | 文字生视频 |
| 图生视频 | `wanx2.1-i2v-turbo` | 异步 | 图片生视频、照片活化 |

数字人口播由于阿里目前没有完全开放的官方端点，前端保留了入口但默认走 Demo 模式。可以替换为腾讯云 / 火山引擎的数字人 API，或换成 CosyVoice 做 TTS。

## API 端点

服务端（`server.js`）暴露的本地接口：

```
POST /api/chat              对话（Qwen）
POST /api/image             文生图（Wanxiang）
POST /api/text2video        文生视频
POST /api/image2video       图生视频（需先上传图片到 OSS / 公网 URL）
GET  /api/task/:id          查询异步任务状态
GET  /api/health            健康检查 + 模型清单
```

## 异步任务流程

文生图 / 文生视频是异步的，前端的处理流程：

```js
// 1. 提交任务
const { output } = await fetch('/api/image', { ... }).then(r => r.json());
const taskId = output.task_id;

// 2. 轮询直到完成
while (true) {
  await sleep(2000);
  const { output: status } = await fetch(`/api/task/${taskId}`).then(r => r.json());
  if (status.task_status === 'SUCCEEDED') {
    return status.results; // [{ url: '...' }, ...]
  }
  if (status.task_status === 'FAILED') throw new Error(status.message);
}
```

这套逻辑已经写在 `index.html` 的 `pollTask()` 函数里。

## 常见问题

**Q: 提示 "API Key 未配置"**
检查 `.env` 是否在 outputs 目录下，里面 `DASHSCOPE_API_KEY` 没有被注释。

**Q: 图生视频报"img_url 不是公网可访问的 URL"**
DashScope 视频接口要求图片是公网 URL。本地图片需要先传到 OSS / 七牛 / 任何能拿公开链接的存储。你可以在 `server.js` 里加一个 `/api/upload` 端点把图片传到 OSS，前端拿到 URL 后再调 `/api/image2video`。

**Q: 想换成流式对话**
前端调 `/api/chat` 时传 `stream: true`，按 SSE 协议解析返回流即可。

## 下一步

- [ ] OSS 上传端点（让图生视频跑通）
- [ ] Qwen-VL 的图片上传 + 多模态对话
- [ ] 作品库（用 SQLite 存历史生成记录）
- [ ] 计费 / 配额（如果给用户用）
- [ ] 部署到云上（Vercel / 阿里云函数计算）
