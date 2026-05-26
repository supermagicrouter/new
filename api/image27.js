// POST /api/image27 — Wan 2.7 图像生成（同步调用，不需要轮询）
// 文档：https://www.alibabacloud.com/help/en/model-studio/wan-image-generation-and-editing-api-reference
// 与 Wanxiang 2.1 的区别：
//   - 端点：/api/v1/services/aigc/multimodal-generation/generation（不是 text2image/image-synthesis）
//   - 入参：messages 格式（聊天式），content 是 [{text:...}, {image:...}]
//   - 同步返回，不需要 task_id 轮询
//   - 响应在 output.choices[0].message.content[0].image

import { DS_BASE, callDashScope, withCors } from './_lib.js';

export const config = { maxDuration: 60 };

export default withCors(async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  const {
    model = 'wan2.7-image-pro',
    prompt,
    size = '2K',
    n = 1,
    watermark = false,
    thinking_mode = true,
    seed,
    images, // 可选：图生图 / 编辑用的参考图数组（URL 或 base64 data URI）
  } = req.body;

  if (!prompt) {
    res.status(400).json({ error: 'prompt is required' });
    return;
  }

  // 构造消息 content，包含文本 + 可选参考图
  const content = [{ text: prompt }];
  if (Array.isArray(images)) {
    for (const img of images) {
      if (img) content.push({ image: img });
    }
  }

  const body = {
    model,
    input: {
      messages: [{ role: 'user', content }],
    },
    parameters: {
      size,
      n: parseInt(n) || 1,
      watermark: !!watermark,
      thinking_mode: !!thinking_mode,
    },
  };
  if (seed) body.parameters.seed = parseInt(seed);

  const data = await callDashScope(
    'image27',
    `${DS_BASE}/api/v1/services/aigc/multimodal-generation/generation`,
    body,
  );

  // 提取图片 URL 列表（兼容前端期望的 results 数组）
  const urls = (data.output?.choices || [])
    .map((c) => c.message?.content?.find((x) => x.image)?.image)
    .filter(Boolean);

  res.json({
    // 让前端用统一的形状（results[].url）—— 跟 Wanxiang 2.1 异步任务的最终结果一致
    output: {
      task_id: null,
      task_status: 'SUCCEEDED',
      results: urls.map((url) => ({ url })),
    },
    sync: true,
    usage: data.usage,
    request_id: data.request_id,
  });
});
