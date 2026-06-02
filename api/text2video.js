// POST /api/text2video — 文生视频（异步，只返回 task_id）
// 按 duration 秒数估算 credits
// 关键：不同模型画幅参数不同！
//   - HappyHorse 系列：用 resolution(720P/1080P) + ratio(16:9/9:16/1:1/4:3/3:4)，不认 size
//   - 万相 Wan 系列：用 size（宽*高，如 1080*1920）
// 文档：HappyHorse https://help.aliyun.com/zh/model-studio/happyhorse-reference-to-video-api-reference
//       Wan        https://help.aliyun.com/zh/model-studio/text-to-video-api-reference
import { DS_BASE, callDashScope, withCors } from './_lib.js';
import { authUser } from './_authdb.js';
import { chargeForCall, refundCall } from './_wallet_guard.js';

export const config = { maxDuration: 30 };

// 1080P 档位的 size ↔ ratio 互查
const RATIO_TO_SIZE = { '16:9': '1920*1080', '9:16': '1080*1920', '1:1': '1440*1440', '4:3': '1632*1248', '3:4': '1248*1632' };
const SIZE_TO_RATIO = {
  '1920*1080': '16:9', '1080*1920': '9:16', '1440*1440': '1:1', '1632*1248': '4:3', '1248*1632': '3:4',
  '1280*720': '16:9', '720*1280': '9:16', '960*960': '1:1', '1088*832': '4:3', '832*1088': '3:4',
};

export default withCors(async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  const { model = 'happyhorse-1.0-t2v', prompt, size, ratio, resolution, duration = 5 } = req.body;

  // 鉴权 + 计费守卫
  const user = await authUser(req);
  const charge = await chargeForCall({ user, modelId: model, usage: { duration_seconds: Number(duration) || 5 } });
  if (!charge.ok) { res.status(charge.status).json(charge.payload); return; }

  const isHappyHorse = /^happyhorse/i.test(model);

  let parameters;
  if (isHappyHorse) {
    // HappyHorse：resolution + ratio（watermark 默认 true，需显式关掉避免水印）
    const r = ratio || SIZE_TO_RATIO[size] || '16:9';
    parameters = { resolution: resolution || '1080P', ratio: r, duration, watermark: false };
  } else {
    // Wan 系列：size = 宽*高
    const s = size || RATIO_TO_SIZE[ratio] || '1920*1080';
    parameters = { size: s, duration, prompt_extend: true, watermark: false };
  }

  try {
    const data = await callDashScope(
      'text2video',
      `${DS_BASE}/api/v1/services/aigc/video-generation/video-synthesis`,
      { model, input: { prompt }, parameters },
      { 'X-DashScope-Async': 'enable' },
    );
    res.json({ ...data, charge: charge.costCents ? { credits: charge.costCents, txnId: charge.txnId } : null });
  } catch (e) {
    await refundCall(user && user.id, charge.txnId, charge.costCents);
    res.status(502).json({ error: e.message, code: e.code });
  }
});
