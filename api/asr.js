// POST /api/asr — Paraformer 录音/视频文件语音识别（自动字幕 + 智能裁剪用）
// 加按量计费：按 paraformer-v2 模型估算，duration_seconds = urls.length × 60（无法预知真实时长，按 60s/URL 兜底）
// 说明：DashScope Paraformer 录音文件识别是异步接口
//   1) 提交任务（X-DashScope-Async: enable）→ 拿 task_id
//   2) 轮询 GET /api/v1/tasks/{task_id} 直到 SUCCEEDED
//   3) 每个文件的 transcription_url 是一份 JSON，含句级时间戳
// file_urls 必须是可公开访问的 URL（视频也行，会自动抽音轨）。
//
// 输入：{ urls: string[], language?: string[] }
// 输出：{ results: [{ url, sentences: [{ begin, end, text }] }] }  // begin/end 单位毫秒

import { DS_BASE, authHeaders, withCors } from './_lib.js';
import { authUser } from './_authdb.js';
import { chargeForCall, refundCall } from './_wallet_guard.js';

export const config = { maxDuration: 300 };

const ASR_MODEL = 'paraformer-v2';

// 提交异步转写任务，返回 task_id
export async function submitTranscription(urls, opts = {}) {
  const url = `${DS_BASE}/api/v1/services/audio/asr/transcription`;
  const body = {
    model: opts.model || ASR_MODEL,
    input: { file_urls: urls },
    parameters: {
      language_hints: (Array.isArray(opts.languageHints) && opts.languageHints.length)
        ? opts.languageHints : ['zh', 'en'],
    },
  };
  console.log(`[asr] → submit ${urls.length} 个文件`);
  const r = await fetch(url, {
    method: 'POST',
    headers: authHeaders({ 'X-DashScope-Async': 'enable' }),
    body: JSON.stringify(body),
  });
  const data = await r.json();
  console.log(`[asr]   HTTP ${r.status} ${JSON.stringify(data).slice(0, 300)}`);
  if (!r.ok || data.code) {
    const e = new Error(data.message || data.code || `HTTP ${r.status}`);
    e.code = data.code;
    throw e;
  }
  const taskId = data.output?.task_id;
  if (!taskId) throw new Error('ASR 未返回 task_id');
  return taskId;
}

// 轮询任务并下载每个文件的 transcription JSON，归一化为 sentences
export async function pollTranscription(taskId, timeoutMs = 240000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const r = await fetch(`${DS_BASE}/api/v1/tasks/${taskId}`, { headers: authHeaders() });
    const data = await r.json();
    const st = data.output?.task_status;
    if (st === 'SUCCEEDED') {
      const results = data.output?.results || [];
      const out = [];
      for (const item of results) {
        const fileUrl = item.file_url;
        if (item.subtask_status && item.subtask_status !== 'SUCCEEDED') {
          out.push({ url: fileUrl, sentences: [] });
          continue;
        }
        let sentences = [];
        if (item.transcription_url) {
          try {
            const tr = await fetch(item.transcription_url);
            const tj = await tr.json();
            // 结构：{ transcripts: [{ sentences: [{ begin_time, end_time, text }], text }] }
            for (const t of (tj.transcripts || [])) {
              for (const s of (t.sentences || [])) {
                const text = (s.text || '').trim();
                if (text) sentences.push({ begin: s.begin_time, end: s.end_time, text });
              }
            }
          } catch (e) {
            console.warn('[asr] 解析 transcription_url 失败：', e.message);
          }
        }
        out.push({ url: fileUrl, sentences });
      }
      return out;
    }
    if (st === 'FAILED' || st === 'UNKNOWN') {
      throw new Error(data.output?.message || data.message || 'ASR 任务失败');
    }
    await new Promise(r => setTimeout(r, 3000));
  }
  throw new Error('ASR 转写超时（>240s）');
}

// 一步到位：提交 + 轮询
export async function transcribe(urls, opts = {}) {
  const taskId = await submitTranscription(urls, opts);
  return pollTranscription(taskId, opts.timeoutMs || 240000);
}

export default withCors(async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  const { urls, language } = req.body || {};
  if (!Array.isArray(urls) || urls.length < 1) {
    res.status(400).json({ error: 'urls 必填，至少 1 个可公开访问的 URL' });
    return;
  }

  // 鉴权 + 计费守卫（按 URL 数 × 60 秒兜底估算）
  const user = await authUser(req);
  const charge = await chargeForCall({
    user,
    modelId: ASR_MODEL,
    usage: { duration_seconds: urls.length * 60 },
  });
  if (!charge.ok) { res.status(charge.status).json(charge.payload); return; }

  try {
    const results = await transcribe(urls, { languageHints: language });
    res.json({ results, charge: charge.costCents ? { credits: charge.costCents, txnId: charge.txnId } : null });
  } catch (e) {
    await refundCall(user && user.id, charge.txnId, charge.costCents);
    res.status(500).json({ error: e.message, code: e.code });
  }
});
