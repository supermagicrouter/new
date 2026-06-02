/**
 * HappyHorse Studio · DashScope 代理服务
 *
 * 浏览器无法直接调阿里云 DashScope（CORS + 暴露 API Key 风险）
 * 这里用 Node.js Express 做一层代理：
 *   - 前端只调本地 /api/*
 *   - 服务端注入 Authorization 头转发到 DashScope
 *   - 异步任务（图像/视频生成）由前端拿 task_id 后轮询 /api/task/:id
 *
 * 启动：DASHSCOPE_API_KEY=sk-xxx node server.js
 * 或：复制 .env.example 为 .env 后 npm run dev
 */

import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 不管在哪个目录启动，都按 server.js 自身位置去找 .env
const envPath = path.join(__dirname, '.env');
const dotenvResult = dotenv.config({ path: envPath });

console.log('\n========== 启动诊断 ==========');
console.log('server.js 所在目录: ' + __dirname);
console.log('查找 .env 路径:   ' + envPath);
console.log('.env 是否存在:    ' + (fs.existsSync(envPath) ? '✓ 存在' : '✗ 不存在'));
if (dotenvResult.error) {
  console.log('dotenv 加载错误:  ' + dotenvResult.error.message);
}
console.log('当前工作目录:     ' + process.cwd());
console.log('================================\n');

const app = express();
app.use(cors());
app.use('/api/sub/webhook', express.raw({ type: '*/*' })); // Stripe 验签需要原始 body，必须在 json 解析之前
app.use(express.json({ limit: '20mb' }));
app.use(express.static(__dirname)); // 直接托管 index.html

const API_KEY = process.env.DASHSCOPE_API_KEY;
// 阿里云账号区域：
//   - 国际版（ap-southeast-1 新加坡等）→ https://dashscope-intl.aliyuncs.com
//   - 国内版（cn-hangzhou 等）       → https://dashscope.aliyuncs.com
// 通过环境变量切换，默认国际版（用户账号在 ap-southeast-1）
const DS_BASE = process.env.DASHSCOPE_BASE || 'https://dashscope-intl.aliyuncs.com';
console.log('DashScope 端点: ' + DS_BASE);

if (!API_KEY) {
  console.warn('⚠️  未读到 DASHSCOPE_API_KEY');
  console.warn('   请确认 .env 文件存在于 ' + envPath);
  console.warn('   且文件里有：DASHSCOPE_API_KEY=sk-xxx\n');
} else {
  console.log('✓ API Key 已加载（前缀 ' + API_KEY.slice(0, 8) + '... 长度 ' + API_KEY.length + '）\n');
}

const auth = () => ({
  'Authorization': `Bearer ${API_KEY}`,
  'Content-Type': 'application/json',
});

// ===================== 1. 对话（Qwen，同步） =====================
// 走 OpenAI 兼容接口，前端可以直接用 fetch 流式接收
app.post('/api/chat', async (req, res) => {
  if (!API_KEY) return res.status(500).json({ error: 'API Key 未配置' });
  const { model = 'qwen-max', messages, stream = false } = req.body;

  try {
    const r = await fetch(`${DS_BASE}/compatible-mode/v1/chat/completions`, {
      method: 'POST',
      headers: auth(),
      body: JSON.stringify({ model, messages, stream }),
    });

    if (stream) {
      // 流式透传
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(decoder.decode(value, { stream: true }));
      }
      res.end();
    } else {
      const data = await r.json();
      res.json(data);
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 调用 DashScope 的通用辅助：成功返回 data，失败 throw 带详细信息的错误
async function callDashScope(label, url, body, extraHeaders = {}) {
  console.log(`\n[${label}] → ${url}`);
  console.log(`[${label}]   请求 body: ${JSON.stringify(body).slice(0, 300)}`);
  const r = await fetch(url, {
    method: 'POST',
    headers: { ...auth(), ...extraHeaders },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  console.log(`[${label}]   HTTP ${r.status}  返回: ${JSON.stringify(data).slice(0, 500)}`);
  if (!r.ok || data.code) {
    const err = new Error(data.message || data.code || `HTTP ${r.status}`);
    err.code = data.code;
    err.requestId = data.request_id;
    throw err;
  }
  return data;
}

// ===================== 2. 文生图（通义万相，异步） =====================
app.post('/api/image', async (req, res) => {
  if (!API_KEY) return res.status(500).json({ error: 'API Key 未配置' });
  const {
    model = 'wanx2.1-t2i-turbo',
    prompt,
    negative_prompt = '',
    size = '1024*1024',
    n = 1,
    style = '<auto>',
  } = req.body;

  try {
    const data = await callDashScope(
      'image',
      `${DS_BASE}/api/v1/services/aigc/text2image/image-synthesis`,
      { model, input: { prompt, negative_prompt }, parameters: { size, n, style } },
      { 'X-DashScope-Async': 'enable' },
    );
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message, code: e.code, requestId: e.requestId });
  }
});

// ===================== 3. 文生视频（Wan 2.6 文生视频，异步） =====================
// 参数文档：https://www.alibabacloud.com/help/en/model-studio/text-to-video-api-reference
// HappyHorse 用 resolution+ratio，Wan 用 size（宽*高）。两套画幅参数互不通用。
const T2V_RATIO_TO_SIZE = { '16:9': '1920*1080', '9:16': '1080*1920', '1:1': '1440*1440', '4:3': '1632*1248', '3:4': '1248*1632' };
const T2V_SIZE_TO_RATIO = {
  '1920*1080': '16:9', '1080*1920': '9:16', '1440*1440': '1:1', '1632*1248': '4:3', '1248*1632': '3:4',
  '1280*720': '16:9', '720*1280': '9:16', '960*960': '1:1', '1088*832': '4:3', '832*1088': '3:4',
};
app.post('/api/text2video', async (req, res) => {
  if (!API_KEY) return res.status(500).json({ error: 'API Key 未配置' });
  const { model = 'happyhorse-1.0-t2v', prompt, size, ratio, resolution, duration = 5 } = req.body;
  const isHappyHorse = /^happyhorse/i.test(model);
  let parameters;
  if (isHappyHorse) {
    const r = ratio || T2V_SIZE_TO_RATIO[size] || '16:9';
    parameters = { resolution: resolution || '1080P', ratio: r, duration, watermark: false };
  } else {
    const s = size || T2V_RATIO_TO_SIZE[ratio] || '1920*1080';
    parameters = { size: s, duration, prompt_extend: true, watermark: false };
  }

  try {
    const data = await callDashScope(
      'text2video',
      `${DS_BASE}/api/v1/services/aigc/video-generation/video-synthesis`,
      { model, input: { prompt }, parameters },
      { 'X-DashScope-Async': 'enable' },
    );
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message, code: e.code, requestId: e.requestId });
  }
});

// ===================== 4. 图生视频（Wan 2.6 图生视频，异步） =====================
// 参数文档：https://www.alibabacloud.com/help/en/model-studio/image-to-video-api-reference
// 注意：endpoint 与 t2v 相同，但参数用 resolution（"720P"/"1080P"）而不是 size
app.post('/api/image2video', async (req, res) => {
  if (!API_KEY) return res.status(500).json({ error: 'API Key 未配置' });
  const {
    model = 'wan2.7-i2v',
    img_url,
    prompt = '',
    resolution = '1080P',
    duration = 5,
    prompt_extend = true,
    watermark = false,
    audio_url,
    last_frame,
  } = req.body;

  let input;
  if (/^wan2\.7/i.test(model)) {
    const media = [{ type: 'first_frame', url: img_url }];
    if (last_frame) media.push({ type: 'last_frame', url: last_frame });
    if (audio_url) media.push({ type: 'driving_audio', url: audio_url });
    input = { prompt, media };
  } else {
    input = { prompt, img_url };
    if (audio_url) input.audio_url = audio_url;
  }

  try {
    const data = await callDashScope(
      'image2video',
      `${DS_BASE}/api/v1/services/aigc/video-generation/video-synthesis`,
      {
        model,
        input,
        parameters: { resolution, duration, prompt_extend, watermark },
      },
      { 'X-DashScope-Async': 'enable' },
    );
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message, code: e.code, requestId: e.requestId });
  }
});

// ===================== 5. 任务查询（图像/视频通用） =====================
app.get('/api/task/:id', async (req, res) => {
  if (!API_KEY) return res.status(500).json({ error: 'API Key 未配置' });
  try {
    const r = await fetch(`${DS_BASE}/api/v1/tasks/${req.params.id}`, {
      headers: auth(),
    });
    const data = await r.json();
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ===================== 5.4 Wan 2.7 图像生成（同步） =====================
app.post('/api/image27', async (req, res) => {
  if (!API_KEY) return res.status(500).json({ error: 'API Key 未配置' });
  const {
    model = 'wan2.7-image-pro',
    prompt,
    size = '2K',
    n = 1,
    watermark = false,
    thinking_mode = true,
    seed,
    images,
  } = req.body;
  if (!prompt) return res.status(400).json({ error: 'prompt is required' });

  const content = [{ text: prompt }];
  if (Array.isArray(images)) for (const img of images) if (img) content.push({ image: img });

  const body = {
    model,
    input: { messages: [{ role: 'user', content }] },
    parameters: { size, n: parseInt(n) || 1, watermark: !!watermark, thinking_mode: !!thinking_mode },
  };
  if (seed) body.parameters.seed = parseInt(seed);

  try {
    const data = await callDashScope(
      'image27',
      `${DS_BASE}/api/v1/services/aigc/multimodal-generation/generation`,
      body,
    );
    const urls = (data.output?.choices || [])
      .map((c) => c.message?.content?.find((x) => x.image)?.image)
      .filter(Boolean);
    res.json({
      output: { task_id: null, task_status: 'SUCCEEDED', results: urls.map((url) => ({ url })) },
      sync: true, usage: data.usage, request_id: data.request_id,
    });
  } catch (e) {
    res.status(500).json({ error: e.message, code: e.code, requestId: e.requestId });
  }
});

// ===================== 5.5 Qwen3.5-Omni 语音生成（TTS） =====================
// 用于数字人口播：文字 → 音频（WAV）
function pcmToWav(pcm, sampleRate = 24000, channels = 1, bitDepth = 16) {
  const byteRate = (sampleRate * channels * bitDepth) / 8;
  const blockAlign = (channels * bitDepth) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitDepth, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

app.post('/api/omni', async (req, res) => {
  if (!API_KEY) return res.status(500).json({ error: 'API Key 未配置' });
  const { text, voice = 'Tina', model = 'qwen3.5-omni-plus' } = req.body;
  if (!text) return res.status(400).json({ error: 'text is required' });

  console.log(`[omni] model=${model} voice=${voice} text(${text.length}字)`);

  try {
    const r = await fetch(`${DS_BASE}/compatible-mode/v1/chat/completions`, {
      method: 'POST',
      headers: auth(),
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: `请用自然语气朗读以下文案：${text}` }],
        stream: true,
        stream_options: { include_usage: true },
        modalities: ['text', 'audio'],
        audio: { voice, format: 'wav' },
      }),
    });

    if (!r.ok) {
      const errText = await r.text();
      console.error(`[omni] HTTP ${r.status}: ${errText.slice(0, 500)}`);
      return res.status(r.status).json({ error: errText.slice(0, 500) });
    }

    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const audioChunks = [];
    const textChunks = [];
    let usage = null;
    let dsErr = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let lineEnd;
      while ((lineEnd = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, lineEnd).trim();
        buffer = buffer.slice(lineEnd + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]' || !payload) continue;
        try {
          const ev = JSON.parse(payload);
          if (ev.error) { dsErr = ev.error; continue; }
          const delta = ev.choices?.[0]?.delta;
          if (delta?.content) textChunks.push(delta.content);
          if (delta?.audio?.data) audioChunks.push(delta.audio.data);
          if (ev.usage) usage = ev.usage;
        } catch {}
      }
    }

    if (dsErr) return res.status(400).json({ error: dsErr.message || JSON.stringify(dsErr), code: dsErr.code });
    if (audioChunks.length === 0) return res.status(500).json({ error: 'Omni 没返回音频数据', textPreview: textChunks.join('').slice(0, 200) });

    const pcm = Buffer.concat(audioChunks.map((b) => Buffer.from(b, 'base64')));
    const wav = pcmToWav(pcm);
    const b64 = wav.toString('base64');
    console.log(`[omni] 完成: ${(wav.length / 1024).toFixed(0)}KB, 约 ${(pcm.length / 48000).toFixed(1)}秒`);
    res.json({
      audio: `data:audio/wav;base64,${b64}`,
      audio_base64: b64,
      format: 'wav',
      sample_rate: 24000,
      text: textChunks.join(''),
      duration_seconds: pcm.length / 48000,
      usage,
    });
  } catch (e) {
    console.error('[omni] error:', e);
    res.status(500).json({ error: e.message });
  }
});

// ===================== 5.6 OpenAI 海报生成 =====================
const OPENAI_KEY = process.env.OPENAI_API_KEY;
const OPENAI_BASE = process.env.OPENAI_BASE || 'https://api.openai.com';

app.post('/api/poster', async (req, res) => {
  if (!OPENAI_KEY) return res.status(500).json({ error: '后端未配置 OPENAI_API_KEY' });
  const {
    prompt,
    model = 'gpt-image-1',
    size = '1024x1024',
    quality = 'high',
    n = 1,
    background = 'auto',
    output_format = 'png',
  } = req.body;
  if (!prompt) return res.status(400).json({ error: 'prompt is required' });

  const body = { model, prompt, n, size };
  if (model.startsWith('gpt-image')) {
    body.quality = quality;
    body.background = background;
    body.output_format = output_format;
  } else if (model === 'dall-e-3') {
    body.quality = quality === 'high' ? 'hd' : 'standard';
    body.style = 'vivid';
    body.response_format = 'b64_json';
  }

  console.log(`[poster] model=${model} size=${size} prompt(${prompt.length}字)`);

  try {
    const r = await fetch(`${OPENAI_BASE}/v1/images/generations`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENAI_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const data = await r.json();
    console.log(`[poster] HTTP ${r.status}: ${JSON.stringify(data).slice(0, 300)}`);
    if (!r.ok) {
      return res.status(r.status).json({
        error: data.error?.message || 'OpenAI 调用失败',
        code: data.error?.code,
      });
    }
    const images = (data.data || []).map((d) =>
      d.b64_json
        ? { url: `data:image/${output_format};base64,${d.b64_json}`, b64: d.b64_json }
        : { url: d.url }
    );
    res.json({ images, revised_prompt: data.data?.[0]?.revised_prompt, usage: data.usage });
  } catch (e) {
    console.error('[poster] error:', e);
    res.status(500).json({ error: e.message });
  }
});

// ===================== 5.5 视频拼接（阿里云 VOD） =====================
app.post('/api/clip', async (req, res) => {
  try {
    const { uploadMediaByURL, pollUploadJobs, produceEditing, pollPlayInfo } = await import('./api/_vod.js');
    const { videos, title, transitions, bgm, subtitles } = req.body;
    if (!Array.isArray(videos) || videos.length < 1) {
      return res.status(400).json({ error: 'videos 必填，至少 1 个 URL' });
    }
    const uploadJobs = await uploadMediaByURL(videos, { titlePrefix: 'mr-clip' });
    const jobIds = uploadJobs.map(j => j.jobId);
    const mediaIds = await pollUploadJobs(jobIds, 120000);
    const videoTrackClips = mediaIds.map((mediaId, i) => {
      const clip = { MediaId: mediaId };
      if (transitions && i > 0) clip.TransitionConfig = { Type: 'fade', Duration: 0.5 };
      return clip;
    });
    const timeline = { VideoTracks: [{ VideoTrackClips: videoTrackClips }] };
    if (bgm?.mediaId) {
      timeline.AudioTracks = [{ AudioTrackClips: [{ MediaId: bgm.mediaId, Volume: bgm.volume ?? 0.3 }] }];
    }
    const outputMediaId = await produceEditing(timeline, { title });
    const playInfo = await pollPlayInfo(outputMediaId, 180000);
    res.json({
      video: playInfo.url,
      duration: playInfo.duration,
      size: playInfo.size,
      mediaId: outputMediaId,
      inputCount: videos.length,
    });
  } catch (e) {
    console.error('[clip] error:', e);
    res.status(500).json({ error: e.message, code: e.code });
  }
});

// ===================== 5.6 智能剪辑链路（VOD 直传 + Paraformer ASR + 自动合成） =====================
// 直接复用 api/*.js 的默认处理器，保证本地与 Vercel 生产环境行为一致
app.post('/api/vod-upload-auth', async (req, res) => {
  try { await (await import('./api/vod-upload-auth.js')).default(req, res); }
  catch (e) { console.error('[vod-upload-auth] error:', e); res.status(500).json({ error: e.message, code: e.code }); }
});
app.post('/api/asr', async (req, res) => {
  try { await (await import('./api/asr.js')).default(req, res); }
  catch (e) { console.error('[asr] error:', e); res.status(500).json({ error: e.message, code: e.code }); }
});
app.post('/api/autoclip', async (req, res) => {
  try { await (await import('./api/autoclip.js')).default(req, res); }
  catch (e) { console.error('[autoclip] error:', e); res.status(500).json({ error: e.message, code: e.code }); }
});

// ===================== 5.7 认证 / 用户 / 订阅（匿名 + 邮箱绑定，Neon/Postgres） =====================
// 复用 api/*.js 默认处理器，与 Vercel 生产一致
const delegate = (mod) => async (req, res) => {
  try { await (await import(mod)).default(req, res); }
  catch (e) { console.error(`[${mod}] error:`, e); res.status(500).json({ error: e.message, code: e.code }); }
};
app.post('/api/auth/identify', delegate('./api/auth/identify.js'));
app.post('/api/auth/register', delegate('./api/auth/register.js'));
app.post('/api/auth/login',    delegate('./api/auth/login.js'));
app.post('/api/auth/google',   delegate('./api/auth/google.js'));
app.post('/api/user/bind',     delegate('./api/user/bind.js'));
app.post('/api/sub/create',    delegate('./api/sub/create.js'));
app.get('/api/sub/status',     delegate('./api/sub/status.js'));
app.post('/api/sub/webhook',   delegate('./api/sub/webhook.js'));
app.post('/api/plan/validate', delegate('./api/plan/validate.js'));
// 钱包 + 定价（Phase 1 / Phase 2）
app.get('/api/wallet/balance',         delegate('./api/wallet/balance.js'));
app.get('/api/wallet/transactions',    delegate('./api/wallet/transactions.js'));
app.post('/api/wallet/admin-topup',    delegate('./api/wallet/admin-topup.js'));
app.get('/api/pricing',                delegate('./api/pricing.js'));
app.post('/api/pricing',               delegate('./api/pricing.js'));

// ===================== 6. 配置探针 =====================
app.get('/api/health', (req, res) => {
  const hasDb = Object.keys(process.env).some(k => /(DATABASE_URL|POSTGRES_URL)/.test(k) && typeof process.env[k] === 'string' && process.env[k].startsWith('postgres'));
  res.json({
    ok: true,
    apiKeyConfigured: !!API_KEY,
    sandbox: process.env.SANDBOX === '1',
    dbConfigured: hasDb,
    jwtConfigured: !!process.env.JWT_SECRET,
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
    authReady: process.env.SANDBOX === '1' || (hasDb && !!process.env.JWT_SECRET),
    models: {
      chat: ['qwen-max', 'qwen-plus', 'qwen-vl-plus', 'qwen-vl-max'],
      image: ['wanx2.1-t2i-turbo', 'wanx2.1-t2i-plus'],
      text2video: ['wan2.6-t2v', 'wan2.5-t2v-preview', 'wan2.2-t2v-plus', 'wan2.1-t2v-turbo'],
      image2video: ['wan2.6-i2v-flash', 'wan2.6-i2v', 'wan2.5-i2v-preview', 'wan2.2-i2v-plus', 'wan2.1-i2v-turbo'],
    },
  });
});

// FC web 函数要求监听 0.0.0.0 上的指定端口
// 本地开发：默认 3000；FC 生产：默认 9000
const PORT = parseInt(process.env.PORT) || (process.env.FC_RUNTIME_VERSION ? 9000 : 3000);
const HOST = '0.0.0.0';

app.listen(PORT, HOST, () => {
  const env = process.env.FC_RUNTIME_VERSION ? '阿里云函数计算' : '本地';
  console.log(`\n🐎 HappyHorse Studio 已启动（${env}）`);
  console.log(`   监听: ${HOST}:${PORT}`);
  if (!process.env.FC_RUNTIME_VERSION) {
    console.log(`   本地访问: http://localhost:${PORT}`);
    console.log(`   API 状态: http://localhost:${PORT}/api/health`);
  }
  console.log(`   API Key:  ${API_KEY ? '已配置 ✓' : '⚠ 未配置（仅能跑 Demo 模式）'}`);
  const acctMode = process.env.SANDBOX === '1'
    ? '🧪 沙盒（内存存储，订阅模拟激活，不接 Stripe）— 适合本地测试'
    : ((process.env.DATABASE_URL || process.env.POSTGRES_URL) ? '正式（Postgres）' : '⚠ 回退（localStorage，未配 DB；点订阅会直跳 Stripe）');
  console.log(`   账号模式: ${acctMode}\n`);
});

// FC 优雅关闭
process.on('SIGTERM', () => {
  console.log('收到 SIGTERM，准备关闭');
  process.exit(0);
});
