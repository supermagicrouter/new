// GET /api/health — 健康探针，前端用它判断后端是否就绪
import { API_KEY, DS_BASE, withCors } from './_lib.js';

export default async function handler(req, res) {
  // 不强制 API_KEY 校验，因为这是探针
  res.setHeader('Access-Control-Allow-Origin', '*');
  // 兼容 Vercel 集成自定义前缀（STORAGE_DATABASE_URL 等）
  const hasDb = Object.keys(process.env).some(k => /(DATABASE_URL|POSTGRES_URL)/.test(k) && typeof process.env[k] === 'string' && process.env[k].startsWith('postgres'));
  res.json({
    ok: true,
    apiKeyConfigured: !!API_KEY,
    endpoint: DS_BASE,
    models: {
      chat: ['qwen-max', 'qwen-plus', 'qwen-vl-plus', 'qwen-vl-max'],
      image: ['wan2.7-image-pro', 'wan2.7-image', 'wanx2.1-t2i-plus', 'wanx2.1-t2i-turbo'],
      text2video: ['happyhorse-1.0-t2v', 'wan2.6-t2v', 'wan2.5-t2v-preview', 'wan2.2-t2v-plus'],
      image2video: ['wan2.7-i2v', 'wan2.6-i2v-flash', 'wan2.6-i2v', 'wan2.5-i2v-preview', 'wan2.2-i2v-plus'],
      omni: ['qwen3.5-omni-plus', 'qwen3-omni-flash', 'qwen-omni-turbo'],
      poster: ['gpt-image-1', 'dall-e-3'],
    },
    openaiConfigured: !!process.env.OPENAI_API_KEY,
    vodConfigured: !!(process.env.ALI_AK_ID && process.env.ALI_AK_SECRET),
    vodRegion: process.env.ALI_VOD_REGION || 'ap-southeast-1',
    // 账号体系（匿名 + 邮箱绑定）就绪状态
    sandbox: process.env.SANDBOX === '1',
    dbConfigured: hasDb,
    jwtConfigured: !!process.env.JWT_SECRET,
    stripeWebhookConfigured: !!(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET),
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
    // authReady=true 时前端走服务端权威（免费次数防得住、订阅生效）
    authReady: process.env.SANDBOX === '1' || (hasDb && !!process.env.JWT_SECRET),
  });
}
