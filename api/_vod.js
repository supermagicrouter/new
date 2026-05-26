// 阿里云 ApsaraVideo VOD（国际版）共享工具 — 用 @alicloud/pop-core
// 文档：https://www.alibabacloud.com/help/en/vod/developer-reference/server-api-sdk/
// pop-core: https://www.npmjs.com/package/@alicloud/pop-core

import Core from '@alicloud/pop-core';

export const VOD_AK_ID = process.env.ALI_AK_ID;
export const VOD_AK_SECRET = process.env.ALI_AK_SECRET;
export const VOD_REGION = process.env.ALI_VOD_REGION || 'ap-southeast-1';

// 区域 → endpoint 映射（VOD 不同区域 endpoint 不同）
const VOD_ENDPOINTS = {
  'ap-southeast-1': 'https://vod.ap-southeast-1.aliyuncs.com',  // Singapore
  'ap-southeast-5': 'https://vod.ap-southeast-5.aliyuncs.com',  // Jakarta
  'eu-central-1': 'https://vod.eu-central-1.aliyuncs.com',      // Frankfurt
  'us-west-1': 'https://vod.us-west-1.aliyuncs.com',            // Silicon Valley
  'cn-shanghai': 'https://vod.cn-shanghai.aliyuncs.com',        // 国内上海
};

let cachedClient = null;
export function getVodClient() {
  if (cachedClient) return cachedClient;
  if (!VOD_AK_ID || !VOD_AK_SECRET) {
    throw new Error('未配置 ALI_AK_ID / ALI_AK_SECRET（去 Vercel 环境变量加）');
  }
  cachedClient = new Core({
    accessKeyId: VOD_AK_ID,
    accessKeySecret: VOD_AK_SECRET,
    endpoint: VOD_ENDPOINTS[VOD_REGION] || VOD_ENDPOINTS['ap-southeast-1'],
    apiVersion: '2017-03-21',
  });
  return cachedClient;
}

// 通用 RPC 调用包装
async function vodRequest(action, params = {}) {
  const client = getVodClient();
  console.log(`[VOD] → ${action} ${JSON.stringify(params).slice(0, 200)}`);
  const resp = await client.request(action, params, { method: 'POST' });
  console.log(`[VOD] ← ${action} ${JSON.stringify(resp).slice(0, 300)}`);
  return resp;
}

// 把外部 URL 上传到 VOD 媒资库，返回 jobs 数组（含 jobId）
// 之后用 GetURLUploadInfos(JobIds) 轮询直到拿到 MediaId
export async function uploadMediaByURL(urls, opts = {}) {
  if (!Array.isArray(urls) || urls.length < 1) {
    throw new Error('uploadMediaByURL: urls 必须是非空数组');
  }
  // UploadMetadatas 是 JSON 字符串数组（每个对象包含 SourceURL）
  const uploadMetadatas = urls.map((url, i) => ({
    SourceURL: url,
    Title: opts.titlePrefix ? `${opts.titlePrefix}-${i + 1}` : `clip-${Date.now()}-${i + 1}`,
  }));
  const resp = await vodRequest('UploadMediaByURL', {
    UploadURLs: urls.join(','),
    UploadMetadatas: JSON.stringify(uploadMetadatas),
  });
  return resp.UploadJobs || [];
}

// 轮询 URL 上传任务直到全部完成，返回每个 URL 对应的 MediaId
export async function pollUploadJobs(jobIds, timeoutMs = 120000) {
  if (!Array.isArray(jobIds) || jobIds.length < 1) return [];
  const start = Date.now();
  const mediaIds = new Array(jobIds.length).fill(null);
  while (Date.now() - start < timeoutMs) {
    const resp = await vodRequest('GetURLUploadInfos', {
      JobIds: jobIds.join(','),
    });
    const infos = resp.URLUploadInfoList || [];
    let allDone = true;
    for (let i = 0; i < jobIds.length; i++) {
      const info = infos.find(x => x.JobId === jobIds[i]);
      if (!info) { allDone = false; continue; }
      if (info.Status === 'Success' && info.MediaId) {
        mediaIds[i] = info.MediaId;
      } else if (info.Status === 'Fail') {
        throw new Error(`VOD 拉取 URL 失败：${info.ErrorMessage || info.ErrorCode}（${info.SourceURL}）`);
      } else {
        allDone = false;
      }
    }
    if (allDone) return mediaIds;
    await new Promise(r => setTimeout(r, 3000));
  }
  throw new Error('VOD 拉取 URL 超时（>120s），可能源 URL 不可访问');
}

// 用时间线合成视频，提交后返回任务 MediaId
export async function produceEditing(timeline, metadata = {}) {
  const resp = await vodRequest('ProduceEditingProjectVideo', {
    Timeline: JSON.stringify(timeline),
    MediaMetadata: JSON.stringify({
      Title: metadata.title || `合成视频 ${new Date().toISOString().slice(0, 19)}`,
      Description: metadata.description || 'MagicRouter Studio 自动合成',
      Tags: metadata.tags || 'magicrouter,auto-clip',
      ...(metadata.coverURL ? { CoverURL: metadata.coverURL } : {}),
    }),
  });
  return resp.MediaId;
}

// 轮询合成视频的播放地址（合成是异步转码，需要等几秒到几十秒）
export async function pollPlayInfo(mediaId, timeoutMs = 180000) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const resp = await vodRequest('GetPlayInfo', {
        VideoId: mediaId,
        Formats: 'mp4',
        AuthTimeout: 86400,
      });
      const list = resp.PlayInfoList?.PlayInfo || [];
      const mp4 = list.find(p => p.Format === 'mp4');
      if (mp4?.PlayURL) {
        return { url: mp4.PlayURL, duration: mp4.Duration, size: mp4.Size };
      }
    } catch (e) {
      lastErr = e;
      // 视频还在转码时会报 InvalidVideo.NotFound 之类，继续轮询
    }
    await new Promise(r => setTimeout(r, 4000));
  }
  throw new Error(`VOD 合成视频转码超时（>180s）${lastErr ? '：' + lastErr.message : ''}`);
}

// ===== 文件直传：CreateUploadVideo → 返回 OSS 直传凭证 =====
// 前端拿到后用 ali-oss 浏览器 SDK 把视频直接 PUT 到 OSS。
// 上传完成后 VideoId 就是该媒资的 MediaId，可直接用于剪辑时间线。
export async function createUploadVideo(title, fileName, opts = {}) {
  const resp = await vodRequest('CreateUploadVideo', {
    Title: title || `upload-${Date.now()}`,
    FileName: fileName || `clip-${Date.now()}.mp4`,
    ...(opts.fileSize ? { FileSize: opts.fileSize } : {}),
    ...(opts.description ? { Description: opts.description } : {}),
  });
  return {
    videoId: resp.VideoId,
    uploadAuth: resp.UploadAuth,        // base64(JSON)：含 STS AccessKeyId/Secret/SecurityToken
    uploadAddress: resp.UploadAddress,  // base64(JSON)：含 Endpoint/Bucket/FileName
    requestId: resp.RequestId,
  };
}

// 刷新上传凭证（STS 过期或断点续传时用）
export async function refreshUploadVideo(videoId) {
  const resp = await vodRequest('RefreshUploadVideo', { VideoId: videoId });
  return { uploadAuth: resp.UploadAuth, uploadAddress: resp.UploadAddress };
}

// 单次取播放地址（给 ASR 当可公开访问的源 URL），失败返回 null
export async function getPlayUrlOnce(mediaId) {
  try {
    const resp = await vodRequest('GetPlayInfo', {
      VideoId: mediaId, Formats: 'mp4', AuthTimeout: 86400,
    });
    const list = resp.PlayInfoList?.PlayInfo || [];
    const mp4 = list.find(p => p.Format === 'mp4') || list[0];
    return mp4?.PlayURL || null;
  } catch { return null; }
}

// 等待上传/拉取的媒资就绪：GetMezzanineInfo 能返回源文件即视为可编辑
// 返回 { url: 源文件URL|null, duration: 时长(秒)|null }
export async function waitMediaReady(mediaId, timeoutMs = 120000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const resp = await vodRequest('GetMezzanineInfo', { VideoId: mediaId, AuthTimeout: 86400 });
      const mz = resp.Mezzanine;
      if (mz && (mz.FileURL || mz.Status === 'Normal')) {
        return { url: mz.FileURL || null, duration: parseFloat(mz.Duration) || null };
      }
    } catch (e) { /* 还没就绪，继续轮询 */ }
    await new Promise(r => setTimeout(r, 4000));
  }
  return { url: null, duration: null };
}

// CORS 包装（VOD 端点用）
export function withVodCors(handler) {
  return async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(200).end();
      return;
    }
    if (process.env.SANDBOX !== '1' && (!VOD_AK_ID || !VOD_AK_SECRET)) {
      res.status(500).json({
        error: '后端未配置 ALI_AK_ID / ALI_AK_SECRET（去 Vercel 项目环境变量加）',
        hint: '阿里云 RAM 子账号 + AliyunVODFullAccess 权限即可；或本地用 SANDBOX=1 跑模拟出片',
      });
      return;
    }
    try {
      await handler(req, res);
    } catch (e) {
      console.error('[VOD]', e);
      res.status(500).json({ error: e.message, code: e.code, requestId: e.requestId });
    }
  };
}
