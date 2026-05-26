// POST /api/clip — 视频拼接（基于阿里云 VOD ProduceEditingProjectVideo）
// 输入：videos: string[] — 多个视频 URL（DashScope 输出 或 用户上传的可公网访问 URL）
// 输出：{ video: string, duration: number, mediaId: string }
//
// 流程：
//   1) UploadMediaByURL → 把外部 URL 拉到 VOD 媒资库（拿 jobIds）
//   2) GetURLUploadInfos 轮询 → 拿到每个 URL 的 MediaId
//   3) ProduceEditingProjectVideo 提交时间线（多个 VideoTrackClips）
//   4) GetPlayInfo 轮询 → 拿到最终 mp4 播放 URL
//
// 这个函数可能跑较久（90-180s），所以 maxDuration 设为 300。
// Vercel Hobby 上限 10s 跑不动，需要 Pro 才能用这个功能。

import { uploadMediaByURL, pollUploadJobs, produceEditing, pollPlayInfo, withVodCors } from './_vod.js';

export const config = { maxDuration: 300 };

export default withVodCors(async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  const { videos, title, transitions, bgm, subtitles } = req.body;

  if (!Array.isArray(videos) || videos.length < 1) {
    res.status(400).json({ error: 'videos 必填，至少 1 个 URL' });
    return;
  }

  // ===== Step 1: 把 URL 都注册到 VOD =====
  console.log(`[clip] 接收 ${videos.length} 个视频 URL，开始注册到 VOD...`);
  const uploadJobs = await uploadMediaByURL(videos, { titlePrefix: 'mr-clip' });
  if (uploadJobs.length !== videos.length) {
    throw new Error(`VOD UploadMediaByURL 返回任务数(${uploadJobs.length}) ≠ URL 数(${videos.length})`);
  }
  const jobIds = uploadJobs.map(j => j.jobId);
  console.log(`[clip] VOD 任务已提交：${jobIds.join(',')}`);

  // ===== Step 2: 轮询直到拿到 MediaId =====
  const mediaIds = await pollUploadJobs(jobIds, 120000);
  console.log(`[clip] 拿到 mediaIds：${mediaIds.join(',')}`);

  // ===== Step 3: 构建时间线，提交合成 =====
  // 时间线格式参考：https://www.alibabacloud.com/help/en/vod/user-guide/editing-online/
  const videoTrackClips = mediaIds.map((mediaId, i) => {
    const clip = { MediaId: mediaId };
    // 可选：在每段之间加 transition（淡入淡出）
    if (transitions && i > 0) {
      clip.TransitionConfig = { Type: 'fade', Duration: 0.5 };
    }
    return clip;
  });

  const timeline = {
    VideoTracks: [{ VideoTrackClips: videoTrackClips }],
  };

  // 可选：BGM 音轨（一个独立 AudioTrack）
  if (bgm) {
    timeline.AudioTracks = [{
      AudioTrackClips: [{
        MediaId: bgm.mediaId,
        Volume: bgm.volume ?? 0.3,  // 默认 0.3 不盖过原声
      }],
    }];
  }

  // 可选：字幕轨
  if (Array.isArray(subtitles) && subtitles.length > 0) {
    timeline.SubtitleTracks = [{
      SubtitleTrackClips: subtitles.map(s => ({
        Text: s.text,
        TimelineIn: s.timeIn,
        TimelineOut: s.timeOut,
        X: s.x ?? '50%',
        Y: s.y ?? '85%',
        FontSize: s.fontSize ?? 36,
        FontColor: s.color ?? '#FFFFFF',
      })),
    }];
  }

  console.log('[clip] 提交时间线...');
  const outputMediaId = await produceEditing(timeline, {
    title: title || `MagicRouter 合成 ${new Date().toISOString().slice(11, 19)}`,
  });
  console.log(`[clip] 合成任务 outputMediaId=${outputMediaId}`);

  // ===== Step 4: 轮询拿播放地址 =====
  const playInfo = await pollPlayInfo(outputMediaId, 180000);
  console.log(`[clip] 合成完成 → ${playInfo.url}`);

  res.json({
    video: playInfo.url,
    duration: playInfo.duration,
    size: playInfo.size,
    mediaId: outputMediaId,
    inputCount: videos.length,
  });
});
