// GET /api/pricing — 按模块分组返回所有模型的「原价 + 8 折零售价」
// 同时支持 POST 估算一次调用的价格：{ modelId, usage }
// 数据来源：api/_pricing.js
import { DISCOUNT_RATE, PRICING, getAllPricing, estimateCost } from './_pricing.js';
import { withCors } from './_lib.js';

export default withCors(async function handler(req, res) {
  // POST：估算一次调用
  if (req.method === 'POST') {
    const { modelId, usage = {} } = req.body || {};
    if (!modelId || !PRICING[modelId]) {
      res.status(400).json({ error: 'unknown modelId', knownIds: Object.keys(PRICING) });
      return;
    }
    res.json({ modelId, ...estimateCost(modelId, usage) });
    return;
  }

  // GET：返回完整定价表（国际站 USD）
  res.json({
    discountRate: DISCOUNT_RATE,
    strategy: 'DashScope Intl / OpenAI 成本价 × 0.8（亏本引流）',
    currency: 'USD',
    note: '价格基于 2025-05 知识对国际站 USD 计价的推测，请定期对照各模型官方价目页核对',
    groups: getAllPricing(),
  });
});
