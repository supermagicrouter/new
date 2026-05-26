# MagicRouter Studio — 开发者交接文档

> 一站式 AI 创作平台。聚合阿里通义（Qwen / Wanxiang / Wan / HappyHorse）与 OpenAI 模型，提供对话、文生图、文/图生视频、数字人、海报、ComfyUI 风格工作流编排。
>
> 生产环境：https://supermagicrouter.com
> 文档版本：2026-05-20 · 维护者：superexusa@gmail.com

---

## 1. 一句话架构

纯前端单文件 SPA（`index.html`）+ 一组 Vercel Serverless Functions（`api/*.js`）作为各家 AI API 的代理。无数据库、无后端会话——所有用户态（语言、用量、订阅、工作流草稿）都存在浏览器 `localStorage`。支付走 Stripe Payment Links（纯跳转，前端不碰密钥）。

```
浏览器 (index.html SPA)
   │  fetch /api/*
   ▼
Vercel Serverless (api/*.js)  ──►  DashScope 国际版 (Qwen/Wan/Wanxiang/HappyHorse)
   │                            ──►  OpenAI (gpt-image-1 海报)
   │                            ──►  阿里云 VOD (视频拼接)
   ▼
返回 JSON / 媒体 URL
```

域名解析：Cloudflare DNS（**DNS only 模式**，不要开橙色云朵代理，否则和 Vercel HTTPS 冲突报 `ERR_TOO_MANY_REDIRECTS`）。

---

## 2. 技术栈

| 层 | 选型 | 说明 |
|---|---|---|
| 前端 | 原生 HTML5 / CSS / JS，**单文件** | 无框架、无构建步骤、零依赖。整站就是一个 `index.html`（约 370KB） |
| 后端 | Vercel Serverless Functions (ESM) | `api/*.js`，每个文件一个端点。`"type": "module"` |
| 本地 dev | Express (`server.js`) | 把同样的端点用 Express 跑起来，方便本地调试 |
| 模型 | DashScope 国际版（新加坡）+ OpenAI | 见 §6 API 端点 |
| 视频拼接 | 阿里云 ApsaraVideo VOD | `@alicloud/pop-core` 调 OpenAPI |
| 支付 | Stripe Payment Links | 4 条固定链接，纯跳转 |
| 部署 | Vercel | `vercel --prod` |
| DNS | Cloudflare（DNS only） | |

运行依赖（`package.json`）：`dotenv`、`@alicloud/pop-core`；dev 依赖：`express`、`cors`。Node ≥ 18。

---

## 3. 目录结构

```
outputs/
├── index.html          ★ 整个前端 SPA（视图/工作流引擎/i18n/付费墙/法律文档全在这）
├── server.js           本地 dev server（Express，复刻所有 /api 端点）
├── package.json        依赖 + scripts
├── vercel.json         Vercel 配置（rewrites + api no-store 头）
├── .env                ★ 真实密钥（勿提交，已 gitignore）
├── .env.example        环境变量模板
├── deploy.command      macOS 双击部署脚本（cd + vercel --prod）
├── setup.command       macOS 双击本地启动脚本
├── api/
│   ├── _lib.js         ★ DashScope 共享工具（鉴权/调用/CORS 包装）
│   ├── _vod.js         ★ 阿里云 VOD 共享工具（pop-core 客户端）
│   ├── health.js       GET  健康探针
│   ├── chat.js         POST Qwen 对话（OpenAI 兼容，支持 SSE 流）
│   ├── image.js        POST Wanxiang 2.1 文生图（异步，返回 task_id）
│   ├── image27.js      POST Wan 2.7 文生图（同步，直接返回图）
│   ├── text2video.js   POST 文生视频（异步）
│   ├── image2video.js  POST 图生视频（异步）
│   ├── omni.js         POST Qwen-Omni TTS（消化 SSE → 拼 WAV 返回）
│   ├── poster.js       POST OpenAI gpt-image-1 海报
│   ├── clip.js         POST VOD 视频拼接（上传→时间线→出片）
│   └── task/[id].js    GET  查询异步任务状态（图/视频通用）
├── README.md / DEPLOY.md / VERCEL.md   旧版部署说明（参考）
├── canvas.html         早期独立画布原型（已废弃，可忽略）
└── s.yaml              阿里云函数计算配置（未使用，遗留）
```

`★` = 改动最频繁、最核心的文件。`canvas.html` 和 `s.yaml` 是历史遗留，当前生产不依赖。

---

## 4. 本地运行

```bash
cd outputs
npm install               # 装 dotenv / pop-core / express / cors
npm run local             # 启动 http://localhost:3000
# 或热重载：npm run local:dev
```

`server.js` 会读 `.env`，把所有 `/api/*` 用 Express 跑起来，并静态托管 `index.html`。打开 `http://localhost:3000` 即可。

> 注意：`server.js` 和 `api/*.js` 是两套并行实现（同样的逻辑）。**改了某个端点的逻辑，两边都要改**（clip.js 已经做了：server.js 里用 `await import('./api/_vod.js')` 复用，但其它端点是各写一份）。

---

## 5. 部署

### 5.1 Vercel
```bash
cd outputs
vercel --prod
```
约 30–60 秒。`.vercel/project.json` 已链接到项目（projectName: `supervideo`）。`deploy.command` 是 macOS 双击版（自动加载 PATH + cd + 跑命令）。

### 5.2 环境变量（Vercel 项目 Settings → Environment Variables）

| 变量 | 用途 | 必需 |
|---|---|---|
| `DASHSCOPE_API_KEY` | 阿里百炼 API Key（**新加坡区域的 key**） | ✅ |
| `DASHSCOPE_BASE` | `https://dashscope-intl.aliyuncs.com` | ✅ |
| `OPENAI_API_KEY` | OpenAI（海报模块用） | 海报需要 |
| `OPENAI_BASE` | OpenAI 代理（可选） | ✗ |
| `ALI_AK_ID` | 阿里云 RAM AccessKey ID（VOD 视频拼接） | 拼接需要 |
| `ALI_AK_SECRET` | 阿里云 RAM AccessKey Secret | 拼接需要 |
| `ALI_VOD_REGION` | `ap-southeast-1`（新加坡） | 拼接需要 |
| `PORT` | 本地端口，默认 3000 | ✗ |

> **常见坑**：DashScope 的 key 必须和 `DASHSCOPE_BASE` 区域一致。用国内 key 配国际版 endpoint 会报 `InvalidApiKey`。

### 5.3 DNS（Cloudflare）
A / CNAME 记录指向 Vercel，**代理状态设为 "DNS only"（灰云）**。开橙云会导致 SSL Flexible 模式与 Vercel HTTPS 冲突 → 无限重定向。

---

## 6. API 端点清单

所有端点都过 `withCors()` 包装（`api/_lib.js`）：自动加 CORS 头、处理 OPTIONS、校验 `DASHSCOPE_API_KEY`、统一 try/catch 错误返回 `{ error, code, requestId }`。

### 同步端点（直接返回结果）

| 端点 | 方法 | 入参（body） | 返回 |
|---|---|---|---|
| `/api/health` | GET | — | `{ ok, apiKeyConfigured, openaiConfigured, vodConfigured, models }` |
| `/api/chat` | POST | `{ model='qwen-max', messages, stream=false }` | OpenAI 格式 `choices`；`stream:true` 时返回 SSE |
| `/api/image27` | POST | `{ model='wan2.7-image-pro', prompt, size='2K', n, thinking_mode, images? }` | `{ output: { results:[{url}] }, sync:true }` |
| `/api/omni` | POST | `{ text, voice='Tina' }` | `{ audio: <data URL WAV> }`（SSE→PCM→WAV） |
| `/api/poster` | POST | `{ prompt, model='gpt-image-1', size, quality, n }` | `{ images:[{url}] }` |
| `/api/clip` | POST | `{ videos:[url...], title?, transitions?, bgm? }` | `{ video, duration, mediaId }` |

### 异步端点（返回 task_id，需轮询 `/api/task/:id`）

| 端点 | 方法 | 入参（body） | 模型默认 |
|---|---|---|---|
| `/api/image` | POST | `{ model, prompt, negative_prompt, size='1024*1024', n, style }` | `wanx2.1-t2i-turbo`（Wanxiang 2.1） |
| `/api/text2video` | POST | `{ model, prompt, size='1280*720', duration=5 }` | `happyhorse-1.0-t2v` |
| `/api/image2video` | POST | `{ model, img_url, prompt, resolution='720P', duration=5, audio_url? }` | `wan2.6-i2v-flash` |
| `/api/task/:id` | GET | URL 参数 `id` | 返回 `{ output:{ task_status, results/video_url } }` |

异步流程：POST 拿 `output.task_id` → 轮询 `GET /api/task/:id` 直到 `task_status === 'SUCCEEDED'` → 取 `results[0].url` 或 `video_url`。前端 `pollTask()` 封装了这套轮询。

> **同步 vs 异步关键区别**：Wan 2.7 图像（`image27.js`）走 `multimodal-generation/generation` 端点，**同步直接返回**；Wanxiang 2.1（`image.js`）走 `text2image/image-synthesis`，**异步**需轮询。两者前端在 `wanxiang` 节点里按 model 前缀自动分流。

### `/api/clip`（VOD 视频拼接）内部流程
1. `UploadMediaByURL` 把外部视频 URL 拉进 VOD 媒资库 → 拿 jobIds
2. `GetURLUploadInfos` 轮询 → 拿每个 URL 的 MediaId
3. `ProduceEditingProjectVideo` 提交时间线（VideoTracks/AudioTracks）
4. `GetPlayInfo` 轮询 → 拿最终 mp4 播放地址
（`maxDuration: 300`，需 Vercel Pro 才能跑满；Hobby 上限 10s 跑不动拼接）

---

## 7. 前端架构（index.html）

整个 SPA 是一个 `<style>` + 一段 HTML + 一个大 `<script>`（非 module，全局函数）。

### 7.1 视图系统
`navigate(name)` 切换 `.view` 显隐。视图：`home / chat / video / image / workbench / workflow`。
- `home`：hero + HappyHorse banner + 核心能力卡片网格 + footer
- `chat`：Qwen 对话界面
- `video` / `image`：子分类卡片，点进去打开 `workbench`
- `workbench`：动态创作工作台（由 `openWorkbench(key)` 按 `workbenchConfigs` 渲染）
- `workflow`：ComfyUI 风格画布（见 §8）

### 7.2 创作工作台 `workbenchConfigs`
9 个工作台配置对象：`text2video / img2video / image / chat / digital-human / photo-anim / ecom / ecom-video / poster`。每个含 `title / subtitle / model / apiEndpoint / fields[] / submit`。
- `openWorkbench(key)` 读配置渲染左侧表单 + 右侧预览
- `generate(key)` 收集参数 → `gate()` 检查付费墙 → `runReal()` 调 API → `renderResult()` 渲染
- 字段类型：`preset`（快捷模板）/ `textarea` / `chips`（单选）/ `upload`

### 7.3 付费墙 + 套餐权限
- `PAYWALL_FREE_LIMIT`：免费试用次数（3 次），用 `localStorage.mr_usage` 计数
- `PLAN_ACCESS`：套餐 → 可用功能白名单
  - `weekly: ['chat']`（周套餐仅 Qwen 对话）
  - `monthly: '*'` / `yearly: '*'`（全部）
  - `happyhorse: ['chat','text2video','img2video','photo-anim']`（视频套餐）
- `NODE_FEATURE`：工作流节点 type → 功能 key 映射（用于工作流的套餐校验）
- `gate(featureKey)`：生成前检查；超额或套餐不含 → 弹付费墙
- `getSubscription()` 读 `localStorage.mr_sub`；`subscribe(plan)` 跳转 Stripe
- 4 条 Stripe Payment Links（硬编码在 `PAYMENT_LINKS`）：
  - 周 `5kQ3cv6uk5f44ZygX3cQU00` / 月 `cNifZhf0Q0YOfEc6ipcQU01`
  - 年 `00w28r8CsePEajSbCJcQU02` / HappyHorse `fZu3cvcSI4b03VufSZcQU03`

### 7.4 国际化 i18n
- `I18N = { zh:{...}, en:{...} }`：~280 条 UI 文案，key 形如 `nav.home`
- `WB_I18N`：工作台专用嵌套翻译树（按 workbenchKey）
- 辅助函数：`t(key, vars)` / `wbT(wbKey, path, fallback)` / `nodeLabel(type)` / `portLabel(label)`
- `CURRENT_LANG`：检测优先级 `localStorage.mr_lang` > `navigator.language`（zh* → zh，否则 en）
- `setLang(lang)`：切换 + 重渲染；`applyI18n()`：扫 `[data-i18n]` / `[data-i18n-attr]` 替换文本
- 切换 Tab 在顶栏账号左侧（`中 | EN`）

### 7.5 本地存储 keys（localStorage）

| key | 内容 |
|---|---|
| `mr_lang` | 语言偏好 `zh`/`en` |
| `mr_usage` | 免费用量计数 |
| `mr_sub` | 订阅状态 `{ plan, expiry }` |
| `mr_workflows` | 保存的工作流库（数组，`WF_STORAGE_KEY`） |
| `mr_wf_visit_count` | 进工作流页累计次数（每 3 次弹定制服务弹窗） |

---

## 8. 工作流引擎（ComfyUI 风格）

### 8.1 状态对象 `wf`
```js
const wf = {
  nodes: [],      // [{ id, type, x, y, data, status, output }]
  edges: [],      // [{ from, fromPort, to, toPort }]
  groups: [],     // [{ id, x, y, w, h, title, color, collapsed }]
  selectedId, selection(Set),     // 单选 / 多选
  view: { x, y, scale },          // 画布平移缩放
  dragging, panning, connecting, boxSelecting, groupDragging,  // 交互态
  history: [], historyIdx,        // 撤销/重做栈（快照 JSON）
  nextId,
};
```

### 8.2 节点类型 `WF_NODE_TYPES`
12 种：`text / prompt / qwen / wanxiang / happyhorse / i2v / compliance / variants / poster / omni / clip / output`。每个含 `label / icon / color / inputs[] / outputs[] / model / fields[] / async run(node, inputs)`。
- `run()` 是节点的执行逻辑（调对应 `/api`）
- 颜色类（cyan/purple/pink/orange/green/blue/yellow/red）决定节点视觉的 `--accent`

### 8.3 执行 `wfRun()`
1. 套餐预扫（`PLAN_ACCESS` 检查每个节点的 `NODE_FEATURE`）
2. 拓扑排序（Kahn 算法）；有环则报错
3. 按序执行每个节点的 `run()`
4. **Fan-out**：若上游输出是数组（如 variants 的多版本），自动对数组每项展开执行
5. 支持批量（`wf-batch` 次数，每次换随机种子）
6. `wfRunSingle(id)`：只跑该节点 + 反向 BFS 找到的必要上游（已 done 的复用结果）

### 8.4 画布交互
| 操作 | 实现 |
|---|---|
| 拖节点 / 多选整组拖 | mousedown/move/up，网格 20px 吸附（Shift 关闭） |
| 连线 | 拖 out 端口 → in 端口；兼容口绿色脉冲提示 |
| 平移 / 缩放 | 拖空白 / Cmd+滚轮 / 双指捏合 |
| 适配视图 | `wfFitView()`（F 键 / ⛶ 按钮） |
| 撤销重做 | 60 步快照栈（Cmd+Z / Cmd+Shift+Z） |
| 多选 / 框选 | Shift+点 / Shift+拖空白 / Cmd+A |
| 复制 / 删除 | Cmd+D / Delete（支持多选） |
| 双击空白 | 节点搜索浮层 |
| 右键 / 长按 | 上下文菜单 |
| 分组 | Cmd+G；拖标题整组移动；折叠/重命名/换色 |
| 自动平移 | 拖到画布边缘 auto-pan |

### 8.5 模板 `wfLoadPrefab(name)`
10 个预设：`text2video / text2image2video / digital-human / poster / ad-ab-test / prompt-driven / ad-compliance / cross-platform-ad / ecom-pipeline / short-video-sales`。加载后自动 `wfFitView()`。

### 8.6 持久化
- 保存：`wfSaveCurrent()` → `localStorage.mr_workflows`
- 导出/导入：`wfExportJSON()` / `wfImportJSON()`（含 nodes/edges/groups）
- 工作流库下拉：`wfToggleLibMenu()`

### 8.7 移动端
- FAB ➕ 打开节点库底部抽屉
- 点节点 → 浮动配置卡从底部弹出
- 长按节点/空白 600ms → 右键菜单（带震动反馈）
- 双指缩放、触屏拖拽连线
- 出图/出视频可"📲 保存到相册"（`wfSaveToAlbum()`：Web Share API → blob 下载 → 长按回退）

---

## 9. 维护提示 / 已知坑

1. **改端点逻辑两处同步**：`api/xxx.js`（生产）和 `server.js`（本地）。
2. **DashScope key 区域**必须与 `DASHSCOPE_BASE` 一致（国际版 = 新加坡）。
3. **Cloudflare 必须 DNS only**，否则 SSL 重定向死循环。
4. **VOD 视频拼接需 Vercel Pro**（`maxDuration` 300s，Hobby 10s 跑不动）。
5. **npm 缓存权限坑**：若 `npm install` 报 `EACCES`，跑 `sudo chown -R $(id -u):$(id -g) ~/.npm`。
6. **chips 选项的 data-value 保留中文**：那是 API 参数，i18n 只翻显示文本不动值。
7. **OpenAI 海报需账户有额度**，否则报 `billing_hard_limit_reached`（非代码 bug）。
8. **保存到相册依赖图片 URL 跨域可读**（DashScope OSS 默认允许）；个别被 CORS 拦会回退"新窗口长按保存"。
9. `index.html` 是单文件、无构建——任何改动直接编辑、`vercel --prod` 即生效。改完务必做 JS 语法自检（提取 `<script>` 内容 `new Function()` 试编译）。

---

## 10. 快速排错

| 现象 | 排查 |
|---|---|
| 顶栏一直"检测中…" | `/api/health` 不通 → 看 Vercel logs / 环境变量 |
| 生成报 InvalidApiKey | DashScope key 与 region 不匹配 |
| 站点打不开 / 无限重定向 | Cloudflare 代理没设 DNS only |
| 视频拼接超时 | 需 Vercel Pro；或源视频 URL 不可访问 |
| 海报报 billing | OpenAI 账户充值 |
| 工作流节点跑不通 | 看节点状态色（橙=跑/绿=成/红=败）+ toast 错误信息 |

---

_本文档随源码演进，如有出入以 `index.html` 与 `api/*.js` 实际实现为准。_
