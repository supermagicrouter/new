// POST /api/vod-upload-auth — 文件直传第一步：拿 OSS 直传凭证
// 前端流程：
//   1) 调本接口拿 { videoId, uploadAuth, uploadAddress }（都是 base64(JSON)）
//   2) base64 解码 → uploadAuth 含 STS 凭证，uploadAddress 含 Endpoint/Bucket/FileName
//   3) 用 ali-oss 浏览器 SDK（STS 模式）把文件 PUT 到 OSS
//   4) 上传完成后 videoId 即该媒资 MediaId，可直接用于 /api/autoclip
// 续传/凭证过期：带 { videoId } 调本接口 → RefreshUploadVideo

import { createUploadVideo, refreshUploadVideo, withVodCors } from './_vod.js';

export default withVodCors(async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  const { title, fileName, fileSize, videoId } = req.body || {};

  // 刷新已有任务的凭证
  if (videoId) {
    const r = await refreshUploadVideo(videoId);
    res.json({ videoId, ...r });
    return;
  }

  if (!fileName) {
    res.status(400).json({ error: 'fileName 必填' });
    return;
  }
  const r = await createUploadVideo(title || fileName, fileName, { fileSize });
  res.json(r);
});
