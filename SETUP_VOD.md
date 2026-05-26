# VOD 配置清单（让 AI自动剪辑 真能上传 + 合成）

AI自动剪辑的"上传文件 / 拉链接 / 合成出片"全部跑在**阿里云 ApsaraVideo VOD** 上。
代码已写好，这份只教你在控制台把凭证配上。约 15 分钟。

> 自检标准：配完访问 `https://你的域名/api/health`，看到 **`"vodConfigured": true`** 就成了。

---

## 前提：区域要对齐

代码默认 VOD 区域是 **`ap-southeast-1`（新加坡）**，和你 DashScope 国际版同区。
下面所有操作都在阿里云**国际站**、**新加坡**区域做。若你想用别的区域，记得在第 3 步把 `ALI_VOD_REGION` 一起改（可选值见 `api/_vod.js`：`ap-southeast-1` / `ap-southeast-5` / `eu-central-1` / `us-west-1` / `cn-shanghai`）。

---

## 第 1 步：开通 ApsaraVideo VOD 服务

1. 登录阿里云国际站控制台 → 搜索 **ApsaraVideo VOD**（视频点播）。
2. 进去后按提示**开通服务**（首次会让你确认开通，按量付费）。
3. 确认区域切到 **Singapore (ap-southeast-1)**（控制台右上角区域选择器）。

---

## 第 2 步：建 RAM 子账号 + AccessKey

不要用主账号 AccessKey。建一个专用子账号：

1. 控制台搜 **RAM**（访问控制）→ 用户 → **创建用户**。
2. 勾选 **OpenAPI 调用访问**（生成 AccessKey），创建。
3. **立刻复制保存** AccessKey ID 和 AccessKey Secret（Secret 只显示一次）。
4. 给这个用户授权：在用户详情 → 添加权限 → 搜 **`AliyunVODFullAccess`** → 授权。

> 安全说明：这对 AccessKey 只放在服务端（Vercel 环境变量），浏览器永远看不到。文件直传时，后端用它换一份**临时 STS 凭证**给浏览器，长期密钥不出后端。

---

## 第 3 步：Vercel 配环境变量

Vercel → 项目 supervideo → Settings → Environment Variables，新增：

| 变量 | 值 |
| :--- | :--- |
| `ALI_AK_ID` | 第 2 步的 AccessKey ID |
| `ALI_AK_SECRET` | 第 2 步的 AccessKey Secret |
| `ALI_VOD_REGION` | 可选，默认 `ap-southeast-1`；用别的区域才填 |

环境选 Production（顺手勾 Preview）。Save。

> 字幕（Paraformer 语音识别）用的是你已配好的 `DASHSCOPE_API_KEY`，不用额外配。

---

## 第 4 步：配 OSS 跨域（只影响"上传本地文件"，"粘贴直链"不需要）

浏览器直传文件到 OSS 会触发跨域校验，必须给 VOD 用的那个 OSS bucket 加 CORS 规则：

1. 控制台搜 **OSS** → 找到 VOD 自动创建的存储空间（bucket，名字通常含 `vod` 或在 VOD 控制台「配置管理 → 存储管理」里能看到对应 bucket）。
2. 进该 bucket → **权限管理 → 跨域设置（CORS）→ 创建规则**：
   - **来源 Sources**：`https://supermagicrouter.com`（要测多个域名就一行一个，或临时用 `*`）
   - **允许 Methods**：勾 `GET`、`POST`、`PUT`、`HEAD`
   - **允许 Headers**：`*`
   - **暴露 Headers**：`ETag`、`x-oss-request-id`（可选）
   - **缓存时间**：`0`
3. 保存。

> 嫌麻烦可以先跳过第 4 步：用 AI剪辑里的**"粘贴视频直链"**(直接的 `.mp4` URL)就能跑通上传+合成，不碰 OSS 跨域。文件直传再回头配。

---

## 第 5 步：Vercel 升级到 Pro（合成耗时需要）

合成 + 转码通常 60s~几分钟。Vercel Hobby 函数上限只有 10–60s 会被掐断。
项目 → Settings → 升级到 **Pro**（`api/autoclip.js` 已设 `maxDuration: 300`）。

---

## 第 6 步：重新部署

```
cd "/Users/chen/Library/Application Support/Claude/local-agent-mode-sessions/fcd2844a-76b9-4d21-9b28-861d976b50e5/724a8100-b0d4-414f-b38f-da70fd9a34ce/local_43b19cff-bc22-4d3e-b643-4891d96dde77/outputs" && vercel --prod
```

---

## 第 7 步：自检 + 测试

1. 打开 `https://你的域名/api/health` → 看到 **`"vodConfigured": true`**、`"vodRegion": "ap-southeast-1"` 即配置生效。
2. 进 AI自动剪辑：
   - **先用直链测**：在"粘贴视频直链"里贴 1–2 条**可直接播放的 `.mp4` URL**(不是 YouTube 页面链接！)→ 显示 Ready → 点生成。
   - 再测文件上传：选本地 mp4 → 进度条跑完显示 Ready（这步依赖第 4 步 OSS CORS）。
3. 生成会跑 1–4 分钟（拉流 → 转字幕 → 合成转码），出片后可播放 / 保存。

---

## 排错速查

| 现象 | 原因 / 处理 |
| :--- | :--- |
| `vodConfigured: false` | `ALI_AK_ID`/`ALI_AK_SECRET` 没配或没重新部署 |
| 上传/生成报 `后端未配置 ALI_AK_ID` | 同上 |
| 文件上传到一半失败、控制台报 CORS | 第 4 步 OSS 跨域没配好（来源/Methods） |
| 报区域 / endpoint 不对、`InvalidRegion` | VOD 没在该区域开通，或 `ALI_VOD_REGION` 与开通区域不一致 |
| 拉链接失败 `VOD 拉取 URL 失败` | 那条 URL 不是可公开访问的直链视频（YouTube/需登录的链接不行） |
| 生成 60s 后 504 超时 | Vercel 还是 Hobby，需升 Pro |
| 出片没字幕，但拼接成功 | Paraformer 识别失败/该区域不可用 → 已优雅降级（仍出片），字幕字段可后续调 |
| `AccessDenied` / 权限不足 | RAM 用户没挂 `AliyunVODFullAccess` |

---

## 最省事的验证顺序

1. 配 `ALI_AK_ID`/`ALI_AK_SECRET` + 重新部署 → `/api/health` 看 `vodConfigured: true`
2. 用**直链 mp4** 跑一次生成（不碰 OSS CORS、不依赖文件上传）→ 验证合成链路通
3. 再配 OSS CORS → 测文件上传
4. 升 Vercel Pro → 跑真实较长素材
