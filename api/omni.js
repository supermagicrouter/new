// POST /api/omni — Qwen3.5-Omni 文字转语音（TTS）
// 模型必须 stream=true，返回 SSE 流。本端点把流消化掉，
// 把 base64 PCM 拼起来加 WAV 头后返回前端可直接 <audio src=...> 播放。

import { DS_BASE, authHeaders, withCors } from './_lib.js';

export const config = { maxDuration: 60 };

// 把 24kHz / 单声道 / 16bit 的裸 PCM 加上 44 字节 WAV 头
function pcmToWav(pcm, sampleRate = 24000, channels = 1, bitDepth = 16) {
  const byteRate = (sampleRate * channels * bitDepth) / 8;
  const blockAlign = (channels * bitDepth) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM 编码
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitDepth, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export default withCors(async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'POST only' });
    return;
  }
  const {
    text,
    voice = 'Tina',
    model = 'qwen3.5-omni-plus',
  } = req.body;

  if (!text) {
    res.status(400).json({ error: 'text is required' });
    return;
  }

  console.log(`[omni] model=${model} voice=${voice} text(${text.length}字)`);

  const r = await fetch(`${DS_BASE}/compatible-mode/v1/chat/completions`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: `请用自然语气朗读以下文案：${text}` }],
      stream: true,
      stream_options: { include_usage: true },
      modalities: ['text', 'audio'],
      audio: { voice, format: 'wav' },
    }),
  });

  if (!r.ok) {
    const errText = await r.text();
    console.error(`[omni] HTTP ${r.status}: ${errText.slice(0, 500)}`);
    res.status(r.status).json({ error: errText.slice(0, 500), httpStatus: r.status });
    return;
  }

  // 解析 SSE 流
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const audioChunks = [];
  const textChunks = [];
  let usage = null;
  let dashscopeError = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let lineEnd;
    while ((lineEnd = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, lineEnd).trim();
      buffer = buffer.slice(lineEnd + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]' || !payload) continue;

      try {
        const ev = JSON.parse(payload);
        if (ev.error) {
          dashscopeError = ev.error;
          continue;
        }
        const delta = ev.choices?.[0]?.delta;
        if (delta?.content) textChunks.push(delta.content);
        if (delta?.audio?.data) audioChunks.push(delta.audio.data);
        if (ev.usage) usage = ev.usage;
      } catch (e) {
        console.warn('[omni] 解析 SSE 失败:', payload.slice(0, 100));
      }
    }
  }

  if (dashscopeError) {
    res.status(400).json({ error: dashscopeError.message || JSON.stringify(dashscopeError), code: dashscopeError.code });
    return;
  }

  if (audioChunks.length === 0) {
    res.status(500).json({ error: 'Omni 没返回任何音频数据', textPreview: textChunks.join('').slice(0, 200) });
    return;
  }

  // 拼接所有 base64 PCM 块 → 解码 → 加 WAV 头
  const pcmBuffer = Buffer.concat(audioChunks.map((b64) => Buffer.from(b64, 'base64')));
  const wavBuffer = pcmToWav(pcmBuffer, 24000, 1, 16);
  const audioBase64 = wavBuffer.toString('base64');
  const dataUri = `data:audio/wav;base64,${audioBase64}`;

  console.log(`[omni] 完成: 音频 ${(wavBuffer.length / 1024).toFixed(0)}KB, 时长约 ${(pcmBuffer.length / (24000 * 2)).toFixed(1)}秒`);

  res.json({
    audio: dataUri,           // 前端可直接 <audio src={dataUri}>
    audio_base64: audioBase64, // 不带 data: 前缀的纯 base64
    format: 'wav',
    sample_rate: 24000,
    text: textChunks.join(''),
    duration_seconds: pcmBuffer.length / (24000 * 2),
    usage,
  });
});
