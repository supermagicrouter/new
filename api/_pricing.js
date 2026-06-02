// api/_pricing.js — 中心化定价数据 + 折扣 / 估算逻辑（国际站 · USD）
// =====================================================================
//
// 当前策略：所有模型按「阿里 DashScope 国际站 / OpenAI API 原成本价 × 0.8」对外销售
// （亏本引流策略 —— 改 DISCOUNT_RATE 一处即可全局调整）
//
// ⚠️ 下方所有价格为基于 2025-05 知识对国际站 USD 计价的「最佳推测」，
//    请按官方现价核对（注意：DashScope **国际站** 美金价 vs 国内站人民币价
//    并非简单 ÷7.2，Alibaba Intl 通常另行定价）：
//
//      - DashScope Intl（USD）总览  ：https://www.alibabacloud.com/help/en/model-studio/billing-overview
//      - Qwen 系列价格              ：https://www.alibabacloud.com/help/en/model-studio/models#qwen
//      - Wanxiang 文生图 / 视频价格 ：https://www.alibabacloud.com/help/en/model-studio/text-to-image-api-reference
//                                    https://www.alibabacloud.com/help/en/model-studio/image-to-video-general-api-reference
//      - Qwen Omni（语音）          ：https://www.alibabacloud.com/help/en/model-studio/qwen-omni
//      - OpenAI                    ：https://openai.com/api/pricing/
//
// 数据结构：
//   PRICING[modelId] = {
//     module:   'chat' | 'image' | 'text2video' | 'image2video' | 'omni' | 'poster',
//     label:    展示名（用于定价页 / 估算 UI）,
//     unit:     'per_1k_tokens' | 'per_image' | 'per_second' | 'per_1k_chars',
//     cost:     {
//       value:           单一费率（image / video / tts）
//       input, output:   双费率（仅 chat 类按 token 区分进出）
//     },
//     verify:   官方价格页 URL（方便核对）
//   }
//
//   所有价格统一以 USD 计，零售价 = cost × DISCOUNT_RATE。
//
// =====================================================================

export const DISCOUNT_RATE = 0.8;   // 8 折策略
export const CURRENCY = 'USD';

export const PRICING = {
  // ========== 对话 / 多模态理解（按千 token 计费，USD）==========
  'qwen-max': {
    module: 'chat', label: 'Qwen Max（旗舰对话）', unit: 'per_1k_tokens',
    cost: { input: 0.0033, output: 0.0133 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/models#qwen',
  },
  'qwen-plus': {
    module: 'chat', label: 'Qwen Plus（性价比对话）', unit: 'per_1k_tokens',
    cost: { input: 0.0001, output: 0.0003 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/models#qwen',
  },
  'qwen-vl-plus': {
    module: 'chat', label: 'Qwen VL Plus（图文理解）', unit: 'per_1k_tokens',
    cost: { input: 0.0011, output: 0.0011 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/models#qwen-vl',
  },
  'qwen-vl-max': {
    module: 'chat', label: 'Qwen VL Max（旗舰图文理解）', unit: 'per_1k_tokens',
    cost: { input: 0.0028, output: 0.0028 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/models#qwen-vl',
  },

  // ========== 文生图（按张计费）==========
  'wanx2.1-t2i-turbo': {
    module: 'image', label: '万相 2.1 Turbo（极速出图）', unit: 'per_image',
    cost: { value: 0.020 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/text-to-image-api-reference',
  },
  'wanx2.1-t2i-plus': {
    module: 'image', label: '万相 2.1 Plus（高质出图）', unit: 'per_image',
    cost: { value: 0.028 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/text-to-image-api-reference',
  },
  'wan2.7-image': {
    module: 'image', label: '万相 2.7（基础版）', unit: 'per_image',
    cost: { value: 0.028 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/text-to-image-api-reference',
  },
  'wan2.7-image-pro': {
    module: 'image', label: '万相 2.7 Pro（旗舰）', unit: 'per_image',
    cost: { value: 0.042 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/text-to-image-api-reference',
  },

  // ========== 文生视频（按秒计费）==========
  'happyhorse-1.0-t2v': {
    module: 'text2video', label: 'HappyHorse 1.0（剧情视频）', unit: 'per_second',
    cost: { value: 0.14 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/text-to-video-api-reference',
  },
  'wan2.6-t2v': {
    module: 'text2video', label: '万相 2.6（文生视频）', unit: 'per_second',
    cost: { value: 0.11 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/text-to-video-api-reference',
  },
  'wan2.5-t2v-preview': {
    module: 'text2video', label: '万相 2.5 Preview', unit: 'per_second',
    cost: { value: 0.07 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/text-to-video-api-reference',
  },
  'wan2.2-t2v-plus': {
    module: 'text2video', label: '万相 2.2 Plus', unit: 'per_second',
    cost: { value: 0.10 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/text-to-video-api-reference',
  },

  // ========== 图生视频（按秒计费）==========
  'wan2.7-i2v': {
    module: 'image2video', label: '万相 2.7 i2v（最新）', unit: 'per_second',
    cost: { value: 0.11 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/image-to-video-general-api-reference',
  },
  'wan2.6-i2v-flash': {
    module: 'image2video', label: '万相 2.6 Flash（极速）', unit: 'per_second',
    cost: { value: 0.07 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/image-to-video-api-reference',
  },
  'wan2.6-i2v': {
    module: 'image2video', label: '万相 2.6 i2v', unit: 'per_second',
    cost: { value: 0.10 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/image-to-video-api-reference',
  },
  'wan2.5-i2v-preview': {
    module: 'image2video', label: '万相 2.5 Preview i2v', unit: 'per_second',
    cost: { value: 0.07 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/image-to-video-api-reference',
  },
  'wan2.2-i2v-plus': {
    module: 'image2video', label: '万相 2.2 Plus i2v', unit: 'per_second',
    cost: { value: 0.10 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/image-to-video-api-reference',
  },

  // ========== Omni / TTS（按千字符计费）==========
  'qwen3.5-omni-plus': {
    module: 'omni', label: 'Qwen 3.5 Omni Plus（高质语音）', unit: 'per_1k_chars',
    cost: { value: 0.028 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/qwen-omni',
  },
  'qwen3-omni-flash': {
    module: 'omni', label: 'Qwen 3 Omni Flash（极速语音）', unit: 'per_1k_chars',
    cost: { value: 0.014 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/qwen-omni',
  },
  'qwen-omni-turbo': {
    module: 'omni', label: 'Qwen Omni Turbo（基础语音）', unit: 'per_1k_chars',
    cost: { value: 0.007 },
    verify: 'https://www.alibabacloud.com/help/en/model-studio/qwen-omni',
  },

  // ========== ASR（按秒计费）==========
  'paraformer-v2': {
    module: 'asr', label: 'Paraformer V2（录音/视频转写）', unit: 'per_second',
    cost: { value: 0.0001 }, // 估算：约 $0.006 / 分钟（请核对官方价）
    verify: 'https://www.alibabacloud.com/help/en/model-studio/paraformer',
  },

  // ========== 海报（OpenAI，按张计费）==========
  'gpt-image-1': {
    module: 'poster', label: 'GPT-Image-1（OpenAI 海报）', unit: 'per_image',
    cost: { value: 0.040 },
    verify: 'https://openai.com/api/pricing/',
  },
  'dall-e-3': {
    module: 'poster', label: 'DALL·E 3（OpenAI 海报）', unit: 'per_image',
    cost: { value: 0.040 },
    verify: 'https://openai.com/api/pricing/',
  },
};

// =====================================================================
// 价格计算 / 估算（输出统一 USD）
// =====================================================================

// 模型的「成本价」对象：chat 返回 {input, output}，其它返回 {value}
export function getListPrice(modelId) {
  const p = PRICING[modelId];
  if (!p) return null;
  if (p.unit === 'per_1k_tokens') {
    return { input: p.cost.input, output: p.cost.output, currency: CURRENCY, unit: p.unit };
  }
  return { value: p.cost.value, currency: CURRENCY, unit: p.unit };
}

// 零售价 = 成本价 × DISCOUNT_RATE
export function getRetailPrice(modelId) {
  const list = getListPrice(modelId);
  if (!list) return null;
  if (list.input !== undefined) {
    return {
      input: round4(list.input * DISCOUNT_RATE),
      output: round4(list.output * DISCOUNT_RATE),
      currency: CURRENCY,
      unit: list.unit,
    };
  }
  return { value: round4(list.value * DISCOUNT_RATE), currency: CURRENCY, unit: list.unit };
}

// 估算一次调用的成本
// usage 形态（按模型自然单位传入，缺省值为 0）：
//   chat:        { input_tokens, output_tokens }
//   image/poster:{ count }
//   video:       { duration_seconds }
//   omni/tts:    { char_count }
export function estimateCost(modelId, usage = {}) {
  const p = PRICING[modelId];
  if (!p) return null;
  let list = 0;
  switch (p.unit) {
    case 'per_1k_tokens': {
      const inK = (usage.input_tokens || 0) / 1000;
      const outK = (usage.output_tokens || 0) / 1000;
      list = inK * p.cost.input + outK * p.cost.output;
      break;
    }
    case 'per_image':
      list = (usage.count || 1) * p.cost.value;
      break;
    case 'per_second':
      list = (usage.duration_seconds || 0) * p.cost.value;
      break;
    case 'per_1k_chars':
      list = ((usage.char_count || 0) / 1000) * p.cost.value;
      break;
  }
  const retail = list * DISCOUNT_RATE;
  return {
    listPriceUSD: round4(list),
    retailPriceUSD: round4(retail),
    savedUSD: round4(list - retail),
    discountRate: DISCOUNT_RATE,
    currency: CURRENCY,
  };
}

// 按 module 分组列出所有模型 + 价格（前端定价页 / 付费墙按量 Tab 用）
export function getAllPricing() {
  const groups = {};
  for (const [id, p] of Object.entries(PRICING)) {
    if (!groups[p.module]) groups[p.module] = [];
    groups[p.module].push({
      id,
      label: p.label,
      unit: p.unit,
      listPrice: getListPrice(id),
      retailPrice: getRetailPrice(id),
      currency: CURRENCY,
    });
  }
  return groups;
}

function round4(n) {
  return Math.round(n * 10000) / 10000; // 保留 4 位小数（USD 小额场景需要 ¢ 级精度）
}
