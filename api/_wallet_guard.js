// api/_wallet_guard.js — 生成端点共用的「按量计费」前置守卫
// =====================================================================
//
// 三段策略：
//   1. 订阅有效（user.plan !== 'free' 且未过期）→ 直接放行，零扣费、零计数
//   2. 未登录（无 user）                       → 401，前端需先 /api/auth/identify
//   3. 否则                                    → estimateCost 计算 credits（向上取整到分）
//                                                → atomic debitUser，失败 → 402
//
// 用法：
//   const charge = await chargeForCall({ user, modelId, usage });
//   if (!charge.ok) { res.status(charge.status).json(charge.payload); return; }
//   try {
//     // ... 调 DashScope / OpenAI ...
//   } catch (e) {
//     await refundCall(user.id, charge.txnId, charge.costCents);
//     throw e;
//   }
//
// 1 credit = 1 cent USD = $0.01；后端用整数 cents 存避免浮点
// =====================================================================

import { debitUser, refundUser } from './_authdb.js';
import { estimateCost, PRICING } from './_pricing.js';

// USD（小数）→ credits（向上取整的整数 cents）
export function usdToCredits(usd) {
  return Math.ceil(Number(usd || 0) * 100);
}

// flatCredits（数字 > 0）：跳过 PRICING 估算，直接按这个 credits 数扣
//   适合复合服务（autoclip 编排费）或测试场景。指定时 modelId 仅用作流水标签，不需要在 PRICING 表里。
export async function chargeForCall({ user, modelId, usage = {}, flatCredits = null, description = null }) {
  // 1. 订阅有效 → 直接放行
  if (user && user.plan && user.plan !== 'free') {
    const expiry = Number(user.plan_expiry || 0);
    if (expiry > Date.now()) {
      return { ok: true, skipped: 'subscription', plan: user.plan };
    }
  }

  // 2. 未登录 → 拒
  if (!user) {
    return { ok: false, status: 401, payload: { error: '未登录，请先 /api/auth/identify 取得 JWT', code: 'NO_AUTH' } };
  }

  // 3. 计算 costCents：flatCredits 优先；否则按 PRICING 估算
  let costCents;
  let estimateUSD = null;
  if (typeof flatCredits === 'number' && flatCredits > 0) {
    costCents = Math.ceil(flatCredits);
  } else {
    if (!modelId || !PRICING[modelId]) {
      return { ok: false, status: 400, payload: { error: '未知模型，无法计价', modelId, code: 'UNKNOWN_MODEL' } };
    }
    const est = estimateCost(modelId, usage);
    if (!est) {
      return { ok: false, status: 400, payload: { error: '估算失败', modelId, code: 'ESTIMATE_FAILED' } };
    }
    estimateUSD = est.retailPriceUSD;
    costCents = usdToCredits(est.retailPriceUSD);
  }
  if (costCents <= 0) {
    // 极小金额（不到 1 cent）→ 免单放行
    return { ok: true, skipped: 'zero_cost', costCents: 0, estimateUSD };
  }

  const r = await debitUser(user.id, costCents, {
    type: 'usage',
    model_id: modelId || (flatCredits ? 'flat' : null),
    est_usage: usage,
    est_usd: estimateUSD,
    flat: flatCredits ? true : undefined,
    description,
  });

  if (!r.ok) {
    return {
      ok: false,
      status: 402,
      payload: {
        error: '钱包余额不足',
        code: 'INSUFFICIENT_BALANCE',
        balance: r.balance,
        needed: r.needed,
        balanceUSD: ((r.balance || 0) / 100).toFixed(2),
        neededUSD: ((r.needed || 0) / 100).toFixed(2),
      },
    };
  }

  return {
    ok: true,
    txnId: r.txn.id,
    costCents,
    balance: r.balance,
    estimateUSD,
  };
}

// 退款（API 调用失败时调用，best-effort）
export async function refundCall(userId, txnId, costCents) {
  if (!userId || !txnId || !costCents || costCents <= 0) return;
  try {
    await refundUser(userId, costCents, txnId);
  } catch (e) {
    console.error('[wallet] refund failed', { userId, txnId, costCents, error: e.message });
  }
}
