// Vercel Serverless 共享工具：DashScope 调用、鉴权、错误处理
// 部署到 Vercel 时，需要在项目环境变量里配置 DASHSCOPE_API_KEY 和 DASHSCOPE_BASE

export const API_KEY = process.env.DASHSCOPE_API_KEY;
export const DS_BASE = process.env.DASHSCOPE_BASE || 'https://dashscope-intl.aliyuncs.com';

export function authHeaders(extra = {}) {
  return {
    'Authorization': `Bearer ${API_KEY}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

// 调用 DashScope，自动抛错带详细信息
export async function callDashScope(label, url, body, extraHeaders = {}) {
  console.log(`[${label}] → ${url}`);
  console.log(`[${label}]   request: ${JSON.stringify(body).slice(0, 300)}`);
  const r = await fetch(url, {
    method: 'POST',
    headers: authHeaders(extraHeaders),
    body: JSON.stringify(body),
  });
  const data = await r.json();
  console.log(`[${label}]   HTTP ${r.status}  response: ${JSON.stringify(data).slice(0, 500)}`);
  if (!r.ok || data.code) {
    const err = new Error(data.message || data.code || `HTTP ${r.status}`);
    err.code = data.code;
    err.requestId = data.request_id;
    throw err;
  }
  return data;
}

// 兼容 Vercel 的 CORS 包装（同源就不会用到，跨域时方便联调）
export function withCors(handler) {
  return async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.status(200).end();
      return;
    }
    if (!API_KEY) {
      res.status(500).json({ error: '后端未配置 DASHSCOPE_API_KEY 环境变量' });
      return;
    }
    try {
      await handler(req, res);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: e.message, code: e.code, requestId: e.requestId });
    }
  };
}
