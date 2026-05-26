// POST /api/poster — OpenAI gpt-image-1 海报生成
// 文档：https://platform.openai.com/docs/api-reference/images/create

import { withCors } from './_lib.js';

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_BASE = process.env.OPENAI_BASE || 'https://api.openai.com';

export const config = { maxDuration: 60 };

export default withCors(async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }

  if (!OPENAI_API_KEY) {
    res.status(500).json({ error: '后端未配置 OPENAI_API_KEY 环境变量' });
    return;
  }

  const {
    prompt,
    model = 'gpt-image-1',
    size = '1024x1024',
    quality = 'high',
    n = 1,
    background = 'auto',
    output_format = 'png',
  } = req.body;

  if (!prompt) {
    res.status(400).json({ error: 'prompt is required' });
    return;
  }

  // dall-e-3 用的 size 格式不同，做下兼容
  const sizeMap = {
    '1024x1024': '1024x1024',
    '1536x1024': '1536x1024', // 横版 3:2
    '1024x1536': '1024x1536', // 竖版 2:3
    '1792x1024': '1792x1024', // dall-e-3 横版
    '1024x1792': '1024x1792', // dall-e-3 竖版
  };

  const body = {
    model,
    prompt,
    n,
    size: sizeMap[size] || size,
  };

  // gpt-image-1 和 dall-e-3 参数差异
  if (model.startsWith('gpt-image')) {
    body.quality = quality; // 'low' | 'medium' | 'high' | 'auto'
    body.background = background; // 'auto' | 'transparent' | 'opaque'
    body.output_format = output_format; // 'png' | 'jpeg' | 'webp'
  } else if (model === 'dall-e-3') {
    body.quality = quality === 'high' ? 'hd' : 'standard';
    body.style = 'vivid';
    body.response_format = 'b64_json';
  }

  console.log(`[poster] model=${model} size=${body.size} prompt(${prompt.length}字)`);

  const r = await fetch(`${OPENAI_BASE}/v1/images/generations`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const data = await r.json();
  console.log(`[poster] HTTP ${r.status}  response: ${JSON.stringify(data).slice(0, 300)}`);

  if (!r.ok) {
    res.status(r.status).json({
      error: data.error?.message || 'OpenAI 调用失败',
      code: data.error?.code,
      type: data.error?.type,
    });
    return;
  }

  // 把 base64 转成 data URI 方便前端直接 <img src>
  const images = (data.data || []).map((d) => {
    if (d.b64_json) {
      return {
        url: `data:image/${output_format};base64,${d.b64_json}`,
        b64: d.b64_json,
      };
    }
    return { url: d.url };
  });

  res.json({
    images,
    revised_prompt: data.data?.[0]?.revised_prompt,
    usage: data.usage,
  });
});
