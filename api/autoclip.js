// POST /api/autoclip — 智能剪辑编排（阿里大模型 + 阿里云 VOD）
// 把多段视频自动剪成一条成片：智能裁剪 + 拼接转场 + 自动字幕 + BGM
// 加按量计费：flatCredits = 50（≈ $0.50 编排服务费 / 一次）。下层的 ASR/VOD 实际成本未单独计，
//   Phase 2.5 可以细化为「按成片秒数 + ASR 秒数」分别计价。
//
// 输入：
// {
//   clips: [ { url?: string, mediaId?: string } ],   // 有序，url 与 mediaId 二选一
//   options: {
//     smartTrim: bool,            // 智能裁剪（去首尾静音 / 按目标时长压缩）
//     targetDuration: number|null,// 成片目标总时长（秒）
//     transition: 'none'|'fade'|'wipe_right'|'circle', // 段间转场
//     subtitles: bool,            // 自动字幕（ASR）
//     subtitleLang: string[],     // 字幕语言提示，如 ['zh'] / ['en']
//     bgm: { mediaId?, url?, volume? } | null,
//     ratio: '16:9'|'9:16'|'1:1',
//     title: string,
//   }
// }
// 输出：{ video, duration, size, mediaId, segments, hasSubtitles, trimmed }
//
// 这条链路最久（拉流上传 + ASR + 合成转码），maxDuration 设 300（需 Vercel Pro）。

import {
  uploadMediaByURL, pollUploadJobs, produceEditing, pollPlayInfo,
  waitMediaReady, withVodCors,
} from './_vod.js';
import { transcribe } from './asr.js';
import { authUser } from './_authdb.js';
import { chargeForCall, refundCall } from './_wallet_guard.js';

export const config = { maxDuration: 300 };

const PAD = 0.3;  // 智能裁剪首尾各保留的缓冲（秒）
const AUTOCLIP_FLAT_CREDITS = 50; // 一次性编排服务费

export default withVodCors(async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  const { clips, options = {} } = req.body || {};
  if (!Array.isArray(clips) || clips.length < 1) {
    res.status(400).json({ error: 'clips 必填，至少 1 段（url 或 mediaId）' });
    return;
  }
  console.log(`[autoclip] ${clips.length} 段，options=${JSON.stringify(options)}`);

  // 鉴权 + 计费守卫（拍平 50 credits / 次）
  const user = await authUser(req);
  const charge = await chargeForCall({
    user,
    modelId: 'autoclip',
    flatCredits: AUTOCLIP_FLAT_CREDITS,
    description: `autoclip × ${clips.length} 段`,
  });
  if (!charge.ok) { res.status(charge.status).json(charge.payload); return; }
  const refundOnError = () => refundCall(user && user.id, charge.txnId, charge.costCents);

  try {
    // 沙盒模式：不接 VOD，模拟合成后返回示例视频，仅用于本地测 UI 流程
    if (process.env.SANDBOX === '1') {
      await new Promise(r => setTimeout(r, 2500));
      res.json({
        video: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
        duration: 60,
        segments: clips.length,
        hasSubtitles: !!options.subtitles,
        trimmed: !!options.smartTrim,
        sandbox: true,
        charge: charge.costCents ? { credits: charge.costCents, txnId: charge.txnId } : null,
      });
      return;
    }

    // ===== Step 1: URL 段先拉到 VOD 拿 mediaId =====
    const urlClips = clips.filter(c => c.url && !c.mediaId);
    if (urlClips.length) {
      const jobs = await uploadMediaByURL(urlClips.map(c => c.url), { titlePrefix: 'mr-auto' });
      const mids = await pollUploadJobs(jobs.map(j => j.jobId), 120000);
      urlClips.forEach((c, i) => { c._mediaId = mids[i]; });
    }

    // ===== Step 2: 归一化 → 每段拿 mediaId + 可公开访问 url + 时长 =====
    const norm = [];
    for (const c of clips) {
      const mediaId = c.mediaId || c._mediaId;
      if (!mediaId) throw new Error('某段视频未取得 mediaId（url 拉取失败？）');
      const ready = await waitMediaReady(mediaId, 120000);
      norm.push({
        mediaId,
        asrUrl: c.url || ready.url || null,   // ASR 源：优先用户原始 URL
        duration: ready.duration || null,     // 秒，可能为 null
      });
    }

    // ===== Step 3: 需要字幕或智能裁剪 → 跑 ASR（失败则优雅降级）=====
    let asrByUrl = {};
    if ((options.subtitles || options.smartTrim)) {
      const urls = norm.map(n => n.asrUrl).filter(Boolean);
      if (urls.length === norm.length) {
        try {
          const results = await transcribe(urls, { languageHints: options.subtitleLang });
          for (const r of results) asrByUrl[r.url] = r.sentences || [];
          console.log(`[autoclip] ASR 完成，识别到句数：${results.map(r => (r.sentences || []).length).join(',')}`);
        } catch (e) {
          console.warn('[autoclip] ASR 失败，跳过字幕/智能裁剪：', e.message);
        }
      } else {
        console.warn('[autoclip] 有段拿不到可公开 URL，跳过 ASR');
      }
    }

    // ===== Step 4: 计算每段 [in, out]（智能裁剪）=====
    // pass A：去首尾静音（基于 ASR 句子边界）
    const segs = norm.map(n => {
      const sentences = (n.asrUrl && asrByUrl[n.asrUrl]) || [];
      let inSec = 0;
      let outSec = n.duration;  // 可能 null（未知时长）
      if (options.smartTrim && sentences.length) {
        inSec = Math.max(0, (sentences[0].begin / 1000) - PAD);
        let end = (sentences[sentences.length - 1].end / 1000) + PAD;
        if (n.duration) end = Math.min(end, n.duration);
        outSec = end;
      }
      return { ...n, sentences, inSec, outSec };
    });

    // pass B：若设了目标总时长且超了 → 按比例从尾部压缩每段
    if (options.smartTrim && options.targetDuration > 0) {
      const known = segs.every(s => s.outSec != null);
      if (known) {
        const total = segs.reduce((a, s) => a + Math.max(0, s.outSec - s.inSec), 0);
        if (total > options.targetDuration) {
          const factor = options.targetDuration / total;
          segs.forEach(s => {
            const dur = Math.max(0.5, (s.outSec - s.inSec) * factor);
            s.outSec = s.inSec + dur;
          });
          console.log(`[autoclip] 目标时长 ${options.targetDuration}s，原 ${total.toFixed(1)}s，压缩系数 ${factor.toFixed(2)}`);
        }
      }
    }

    // ===== Step 5: 构建时间线（视频轨 + 字幕轨）=====
    const videoTrackClips = [];
    const subtitleClips = [];
    let cursor = 0;  // 成片时间线游标（秒）
    let trimmedAny = false;

    segs.forEach((s, i) => {
      const vc = { MediaId: s.mediaId };
      const trimmed = s.outSec != null && (s.inSec > 0.05 || (s.duration && s.outSec < s.duration - 0.05));
      if (options.smartTrim && trimmed) {
        vc.In = +s.inSec.toFixed(2);
        vc.Out = +s.outSec.toFixed(2);
        trimmedAny = true;
      }
      if (options.transition && options.transition !== 'none' && i > 0) {
        vc.TransitionConfig = { Type: options.transition, Duration: 0.5 };
      }
      videoTrackClips.push(vc);

      // 这段在成片里占的时长
      const clipDur = (s.outSec != null ? s.outSec : (s.duration || 0)) - s.inSec;

      // 字幕：把句子映射到成片时间线
      if (options.subtitles && s.sentences.length && clipDur > 0) {
        const lo = s.inSec;
        const hi = s.outSec != null ? s.outSec : Infinity;
        for (const sen of s.sentences) {
          const sb = sen.begin / 1000, se = sen.end / 1000;
          if (se <= lo || sb >= hi) continue;  // 落在裁剪区外
          const tIn = cursor + Math.max(0, sb - lo);
          const tOut = cursor + Math.min(clipDur, se - lo);
          if (tOut > tIn && sen.text) {
            subtitleClips.push({
              Type: 'Text',
              Content: sen.text,
              TimelineIn: +tIn.toFixed(2),
              TimelineOut: +tOut.toFixed(2),
              X: 0.5, Y: 0.86,
              AdaptMode: 'AutoWidth',
              Alignment: 'BottomCenter',
              Font: 'AlibabaPuHuiTi 2.0 75 SemiBold',
              FontSize: 36,
              FontColor: '#FFFFFF',
              OutlineColour: '#000000',
              Outline: 1,
            });
          }
        }
      }
      cursor += clipDur > 0 ? clipDur : 0;
    });

    const timeline = { VideoTracks: [{ VideoTrackClips: videoTrackClips }] };
    if (subtitleClips.length) {
      timeline.SubtitleTracks = [{ SubtitleTrackClips: subtitleClips }];
    }

    // ===== Step 6: BGM（独立音轨，循环铺底，压低音量不盖原声）=====
    if (options.bgm && (options.bgm.mediaId || options.bgm.url)) {
      let bgmMediaId = options.bgm.mediaId;
      if (!bgmMediaId && options.bgm.url) {
        const jobs = await uploadMediaByURL([options.bgm.url], { titlePrefix: 'mr-bgm' });
        const mids = await pollUploadJobs(jobs.map(j => j.jobId), 120000);
        bgmMediaId = mids[0];
      }
      if (bgmMediaId) {
        timeline.AudioTracks = [{
          AudioTrackClips: [{
            MediaId: bgmMediaId,
            Volume: options.bgm.volume ?? 0.25,
            TimelineIn: 0,
          }],
        }];
      }
    }

    // ===== Step 7: 提交合成 + 轮询出片 =====
    console.log(`[autoclip] 提交时间线：${videoTrackClips.length} 段, 字幕 ${subtitleClips.length} 条, 游标 ${cursor.toFixed(1)}s`);
    const outputMediaId = await produceEditing(timeline, {
      title: options.title || `智能剪辑 ${new Date().toISOString().slice(11, 19)}`,
      description: `MagicRouter 智能剪辑 · ${clips.length} 段 · ${options.ratio || '16:9'}`,
    });
    const playInfo = await pollPlayInfo(outputMediaId, 240000);
    console.log(`[autoclip] 完成 → ${playInfo.url}`);

    res.json({
      video: playInfo.url,
      duration: playInfo.duration,
      size: playInfo.size,
      mediaId: outputMediaId,
      segments: clips.length,
      hasSubtitles: subtitleClips.length > 0,
      trimmed: trimmedAny,
      charge: charge.costCents ? { credits: charge.costCents, txnId: charge.txnId } : null,
    });
  } catch (e) {
    await refundOnError();
    console.error('[autoclip] failed:', e.message);
    res.status(500).json({ error: e.message, code: e.code });
  }
});
