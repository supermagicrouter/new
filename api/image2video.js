// POST /api/image2video — 图生视频（异步）
// 两套协议（按模型分流）：
//   - wan2.7-i2v（新版，推荐）：input.media=[{type:'first_frame',url}]，支持首尾帧/驱动音频
//     文档：https://help.aliyun.com/zh/model-studio/image-to-video-general-api-reference
//   - wan2.6 及更早：input.img_url（+可选 audio_url）
//     文档：https://help.aliyun.com/zh/model-studio/image-to-video-api-reference
import { DS_BASE, callDashScope, withCors } from './_lib.js';

export const config = { maxDuration: 30 };

export default withCors(async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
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

  const isV27 = /^wan2\.7/i.test(model);
  let input;
  if (isV27) {
    // 新版 media 协议：首帧（可选尾帧 / 驱动音频）
    const media = [{ type: 'first_frame', url: img_url }];
    if (last_frame) media.push({ type: 'last_frame', url: last_frame });
    if (audio_url) media.push({ type: 'driving_audio', url: audio_url });
    input = { prompt, media };
  } else {
    input = { prompt, img_url };
    if (audio_url) input.audio_url = audio_url;
  }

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
});
