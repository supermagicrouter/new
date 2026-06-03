# Credit / Pay-as-you-go 计费系统 · Java 适配交接文档

> **来源**：本文档由 Cowork 会话基于 Node.js 版本（`supermagicrouter/new` 仓库 commit `550d856`）整理而成，供 Java 端 (`supermagicrouter/magicrouter`) 适配落地参考。
>
> **目标**：把"按量计费 + Credits 钱包 + 付费墙 PAYG Tab"这套功能在 Spring Boot + PostgreSQL 后端 + 现有前端上完整实现。
>
> **不需要参考 Node 源码**——所有设计决策、数据模型、API 契约、UI 规格都在本文档中。

---

## 0. 一句话定位

- **业务目标**：让没买套餐的用户也能用平台——按调用按量扣 credits，余额不足拦截并引导充值。
- **计价单位**：`1 credit = $0.01 USD`（整数 cents 存数据库，零浮点）。
- **折扣策略**：所有模型按 **DashScope 国际版 / OpenAI 原成本价 × 0.8** 销售（亏本引流策略，可改）。
- **与订阅关系**：**完全独立**。订阅用户跳过 credits 扣费，无限调用；非订阅用户走 credits。

---

## 1. 关键设计决策（一次确认，全栈生效）

| 决策项 | 选择 | 不变量 |
|---|---|---|
| 计费单位 | Credits 抽象，1 credit = 1 cent USD | 数据库用 INTEGER 存 cents，前端展示时除 100 |
| 8 折基准 | 阿里 / OpenAI **成本价 × 0.8** | 改 `DISCOUNT_RATE` 一处即可全局调整 |
| 订阅与 PAYG 关系 | 完全独立。有效订阅 → 跳过扣费 | 不混算余额 |
| 充值档位 | $10 / $25 / $50 / $100 + 自定义 | 对应 1000/2500/5000/10000 credits |
| 估算精度 | `Math.ceil` 向上取整到整数 credits | 永远不少扣，宁可微多收 |
| 失败退款 | API 调用失败 → 自动 refund 原扣费 | 防止用户扣了钱没拿到结果 |
| 余额过期 | 永不过期 | 简化模型 |

---

## 2. 数据模型（Postgres DDL）

### 2.1 `users` 表增量

现有 `users` 表加一列：

```sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS credit_balance INTEGER DEFAULT 0 NOT NULL;
COMMENT ON COLUMN users.credit_balance IS '钱包余额，单位 cents（1 credit = 1 cent USD）';
```

### 2.2 新表 `wallet_transactions`（账本）

```sql
CREATE TABLE IF NOT EXISTS wallet_transactions (
    id           VARCHAR(64) PRIMARY KEY,
    user_id      VARCHAR(64) NOT NULL,
    type         VARCHAR(16) NOT NULL,    -- topup / usage / refund / admin
    delta_cents  INTEGER     NOT NULL,    -- 正数=入账，负数=出账
    model_id     VARCHAR(64),             -- 哪个模型扣的（topup/refund 为 NULL）
    meta         JSONB DEFAULT '{}'::jsonb, -- 任意元数据（stripe_session_id / est_usage / refund_for 等）
    created_at   BIGINT      NOT NULL     -- epoch millis
);
CREATE INDEX IF NOT EXISTS idx_wallet_txn_user ON wallet_transactions(user_id, created_at DESC);
COMMENT ON TABLE wallet_transactions IS '钱包流水（充值/消费/退款）';
```

### 2.3 JPA Entity 建议

```java
@Entity
@Table(name = "wallet_transactions")
public class WalletTransaction {
    @Id @Column(length = 64)
    private String id;                  // "tx_" + 16 hex

    @Column(name = "user_id", length = 64, nullable = false)
    private String userId;

    @Column(length = 16, nullable = false)
    private String type;                // 用 enum 限制：TOPUP/USAGE/REFUND/ADMIN

    @Column(name = "delta_cents", nullable = false)
    private Integer deltaCents;

    @Column(name = "model_id", length = 64)
    private String modelId;

    @Type(JsonType.class)               // hibernate-types-jakarta
    @Column(columnDefinition = "jsonb")
    private Map<String, Object> meta;

    @Column(name = "created_at", nullable = false)
    private Long createdAt;
}
```

`User` 实体加字段：
```java
@Column(name = "credit_balance", nullable = false)
private Integer creditBalance = 0;
```

---

## 3. 定价表（22 模型 × 6 模块，USD 国际版）

> **重要**：以下价格基于 2025-05 知识对 DashScope 国际站推测，**请用前对照阿里 / OpenAI 官方价格页核对**。改一个常量 `DISCOUNT_RATE = 0.8` 全栈生效。

| 模块 | Model ID | Unit | Cost (USD) | Verify URL |
|---|---|---|---|---|
| **chat** | `qwen-max` | per_1k_tokens | input: 0.0033 / output: 0.0133 | https://www.alibabacloud.com/help/en/model-studio/models#qwen |
| chat | `qwen-plus` | per_1k_tokens | input: 0.0001 / output: 0.0003 | 同上 |
| chat | `qwen-vl-plus` | per_1k_tokens | input: 0.0011 / output: 0.0011 | 同上 |
| chat | `qwen-vl-max` | per_1k_tokens | input: 0.0028 / output: 0.0028 | 同上 |
| **image** | `wanx2.1-t2i-turbo` | per_image | 0.020 | https://www.alibabacloud.com/help/en/model-studio/text-to-image-api-reference |
| image | `wanx2.1-t2i-plus` | per_image | 0.028 | 同上 |
| image | `wan2.7-image` | per_image | 0.028 | 同上 |
| image | `wan2.7-image-pro` | per_image | 0.042 | 同上 |
| **text2video** | `happyhorse-1.0-t2v` | per_second | 0.14 | https://www.alibabacloud.com/help/en/model-studio/text-to-video-api-reference |
| text2video | `wan2.6-t2v` | per_second | 0.11 | 同上 |
| text2video | `wan2.5-t2v-preview` | per_second | 0.07 | 同上 |
| text2video | `wan2.2-t2v-plus` | per_second | 0.10 | 同上 |
| **image2video** | `wan2.7-i2v` | per_second | 0.11 | https://www.alibabacloud.com/help/en/model-studio/image-to-video-general-api-reference |
| image2video | `wan2.6-i2v-flash` | per_second | 0.07 | 同上 |
| image2video | `wan2.6-i2v` | per_second | 0.10 | 同上 |
| image2video | `wan2.5-i2v-preview` | per_second | 0.07 | 同上 |
| image2video | `wan2.2-i2v-plus` | per_second | 0.10 | 同上 |
| **omni** | `qwen3.5-omni-plus` | per_1k_chars | 0.028 | https://www.alibabacloud.com/help/en/model-studio/qwen-omni |
| omni | `qwen3-omni-flash` | per_1k_chars | 0.014 | 同上 |
| omni | `qwen-omni-turbo` | per_1k_chars | 0.007 | 同上 |
| **asr** | `paraformer-v2` | per_second | 0.0001 | https://www.alibabacloud.com/help/en/model-studio/paraformer |
| **poster** | `gpt-image-1` | per_image | 0.040 | https://openai.com/api/pricing/ |
| poster | `dall-e-3` | per_image | 0.040 | 同上 |

**Java 端建议**：放进 `application.yml` 或建一张 `model_pricing` 表（推荐表，运营可改）：

```sql
CREATE TABLE model_pricing (
    model_id      VARCHAR(64) PRIMARY KEY,
    module        VARCHAR(16) NOT NULL,    -- chat/image/text2video/image2video/omni/asr/poster
    label         VARCHAR(128),
    unit          VARCHAR(16) NOT NULL,    -- per_1k_tokens / per_image / per_second / per_1k_chars
    cost_input    NUMERIC(10,6),           -- 仅 chat 类
    cost_output   NUMERIC(10,6),           -- 仅 chat 类
    cost_value    NUMERIC(10,6),           -- 其它类
    enabled       BOOLEAN DEFAULT TRUE,
    updated_at    TIMESTAMP DEFAULT NOW()
);
```

---

## 4. 支出守卫逻辑（核心算法）

**伪代码**：

```
function chargeForCall(user, modelId, usage):
    # 路径 1：订阅有效 → 直接放行，不扣
    if user.plan != 'free' and user.planExpiry > now:
        return { ok: true, skipped: 'subscription' }

    # 路径 2：未登录 → 401
    if user is null:
        return { ok: false, status: 401, code: 'NO_AUTH' }

    # 路径 3：估算 → 原子扣减
    pricing = PRICING[modelId]
    if pricing is null: return { ok: false, status: 400, code: 'UNKNOWN_MODEL' }

    estimateUSD = computeEstimate(pricing, usage)   # 见下方公式
    costCents = ceil(estimateUSD * 100)              # 永远向上取整

    if costCents <= 0:
        return { ok: true, skipped: 'zero_cost' }    # 不到 1 cent 免单

    # 关键：原子 SQL，避免并发超扣
    result = SQL: UPDATE users
                  SET credit_balance = credit_balance - :cost
                  WHERE id = :uid AND credit_balance >= :cost
                  RETURNING credit_balance

    if result is empty:
        return { ok: false, status: 402,
                 code: 'INSUFFICIENT_BALANCE',
                 balance: getBalance(user), needed: costCents }

    txn = insert into wallet_transactions (type='usage', model_id, delta=-costCents, meta=usage)
    return { ok: true, txnId: txn.id, costCents }
```

**估算公式**：
- `per_1k_tokens` → `(usage.input_tokens / 1000) * cost.input + (usage.output_tokens / 1000) * cost.output`
- `per_image` → `usage.count * cost.value`
- `per_second` → `usage.duration_seconds * cost.value`
- `per_1k_chars` → `(usage.char_count / 1000) * cost.value`

**退款**：
```
function refundCall(userId, txnId, costCents):
    UPDATE users SET credit_balance = credit_balance + :cost WHERE id = :uid
    INSERT INTO wallet_transactions (type='refund', delta=+costCents, meta={refund_for: txnId})
```

**Java/Spring 实现建议**：
- 用 `@Service WalletGuardService` 暴露 `charge(user, modelId, usage)` 和 `refund(userId, txnId, costCents)`
- 用 `@Transactional(isolation = Isolation.REPEATABLE_READ)` 包裹 charge
- 原子扣减用原生 JPQL：`UPDATE User u SET u.creditBalance = u.creditBalance - :cost WHERE u.id = :uid AND u.creditBalance >= :cost`，判断返回行数 == 1
- 也可用 `@Lock(LockModeType.PESSIMISTIC_WRITE)` + 读后判 + 写，但慢且并发差

---

## 5. API 端点契约（10 个端点）

> 所有需鉴权的端点都用 `Authorization: Bearer <JWT>`。响应用你现有的全局包装（含 code/message/success/md5/alg），下面只列**业务字段**。

### 5.1 钱包端点（4 个新增）

#### `GET /api/wallet/balance` （需鉴权）
```json
// 响应
{
  "creditBalance": 1234,
  "usdEquivalent": "12.34",
  "currency": "credits",
  "note": "1 credit = $0.01 USD"
}
```

#### `GET /api/wallet/transactions?limit=20` （需鉴权）
```json
{
  "items": [
    {
      "id": "tx_abc123...",
      "type": "usage",
      "deltaCents": -88,
      "modelId": "wan2.7-i2v",
      "meta": { "duration_seconds": 5 },
      "createdAt": 1733180000000
    },
    {
      "id": "tx_def456...",
      "type": "topup",
      "deltaCents": 1000,
      "modelId": null,
      "meta": { "source": "stripe", "session_id": "cs_..." },
      "createdAt": 1733179000000
    }
  ],
  "total": 2,
  "currency": "credits"
}
```

#### `POST /api/wallet/topup-checkout`（需鉴权 · 真实充值入口）
```json
// 请求
{ "credits": 1000 }   // 1000/2500/5000/10000 或自定义

// 响应：返回 Stripe Checkout Session URL（具体看你怎么集 Stripe）
{ "checkoutUrl": "https://checkout.stripe.com/...", "sessionId": "cs_..." }
```

#### `POST /api/wallet/stripe-webhook`（无鉴权 · Stripe 回调）
- 验签：`Stripe-Signature` header + `STRIPE_WEBHOOK_SECRET`
- 处理事件：`checkout.session.completed` 且 `metadata.purpose=wallet_topup` → 给余额加钱、写入 topup 流水
- 防重：检查 stripe session_id 是否已经写过 transaction

#### （可选）`POST /api/wallet/admin-topup`（管理员/沙盒手动充值）
- 仅 dev/staging 开启，或要求 `ADMIN_TOKEN` header
- 用途：还没接 Stripe 前的内部测试

### 5.2 定价查询端点（1 个）

#### `GET /api/pricing` （无鉴权 · 公开）
```json
{
  "discountRate": 0.8,
  "currency": "USD",
  "groups": {
    "chat": [
      { "id": "qwen-max", "label": "Qwen Max", "unit": "per_1k_tokens",
        "listPrice": { "input": 0.0033, "output": 0.0133, "currency": "USD" },
        "retailPrice": { "input": 0.00264, "output": 0.01064, "currency": "USD" } }
    ],
    "image": [...], "image2video": [...], ...
  }
}
```

### 5.3 生成端点扣费埋点（5 类，共 8 个端点）

每个生成端点在执行业务调用前调 `WalletGuardService.charge()`，业务调用失败时调 `refund()`。下面列每个端点的 usage 估算逻辑：

| 端点 | 模型来源 | usage 估算 |
|---|---|---|
| `POST /api/chat` | `body.model` | `input_tokens = max(50, ceil(messages_total_chars / 2))`, `output_tokens = 500`（默认估） |
| `POST /api/omni` | `body.model` | `char_count = body.text.length` |
| `POST /api/image` | `body.model` | `count = body.n` |
| `POST /api/poster` | `body.model` | `count = body.n` |
| `POST /api/image2video` | `body.model` | `duration_seconds = body.duration`（默认 5） |
| `POST /api/text2video` | `body.model` | `duration_seconds = body.duration`（默认 5） |
| `POST /api/asr` | `paraformer-v2` 固定 | `duration_seconds = urls.length * 60`（无法预知真实时长，按 60s/URL 兜底） |
| `POST /api/autoclip` | `'autoclip'`（非 PRICING 模型） | **拍平 50 credits / 次**（用 `flatCredits` 参数走 chargeForCall） |

**Spring 端的最佳实践**：用 AOP 切面 + 自定义注解 `@ChargeForCall`：

```java
@Aspect @Component
public class ChargeForCallAspect {
    @Around("@annotation(charge)")
    public Object around(ProceedingJoinPoint pjp, ChargeForCall charge) throws Throwable {
        User user = AuthContext.currentUser();
        String modelId = extractModelId(pjp, charge);
        Map<String, Object> usage = extractUsage(pjp, charge);
        WalletGuardResult r = guardService.charge(user, modelId, usage);
        if (!r.ok()) throw new HttpStatusException(r.status(), r.payload());
        try {
            return pjp.proceed();
        } catch (Exception e) {
            guardService.refund(user.getId(), r.txnId(), r.costCents());
            throw e;
        }
    }
}

// 用法：
@PostMapping("/api/chat")
@ChargeForCall(modelField = "model", usageExtractor = ChatUsageExtractor.class)
public ChatResponse chat(@RequestBody ChatRequest req) { ... }
```

---

## 6. 前端 UI 规格（4 个改动点）

### 6.1 顶部 credit 徽章
- 位置：账号 pill 左边
- 三态：
  - **未登录 / 余额未加载**：`— credits`（灰色，hover 提示"点击充值"）
  - **订阅有效**：`∞ 套餐`（青绿色背景，hover 提示"订阅有效，无限调用"）
  - **有余额**：`1,234 credits`（hover tooltip 显示 `$12.34`）
  - **余额 < 50 credits**：红字警告
- 点击行为：打开付费墙，**默认切到 PAYG Tab**
- 触发刷新时机：登录态变化 + 每次 callApi 成功后（异步刷新）

### 6.2 付费墙加 Tab
现有付费墙 modal 顶部加 Tab 切换：
- Tab A：**订阅套餐**（保留现有 3 套餐 UI 不变）
- Tab B：**按量计费 · Credits**

PAYG Tab 内容：
1. 当前余额大字展示（`1,234 credits` / `$12.34`）
2. 4 张充值预设包卡：
   - 1,000 credits / $10
   - **2,500 credits / $25**（标"最划算"，featured 边框）
   - 5,000 credits / $50
   - 10,000 credits / $100
3. 自定义金额输入（100-100000）+ 充值按钮
4. 查看流水链接（点击展开最近 20 条）
5. 底部说明："按模型实际成本计费 · 余额永不过期"

### 6.3 callApi 全局接 402 拦截
在前端的统一 HTTP 客户端（fetch wrapper / axios interceptor）里：

```js
if (response.status === 402 && response.body.code === 'INSUFFICIENT_BALANCE') {
  showPaywall('payg', { balance: response.body.balance, needed: response.body.needed });
  // PAYG Tab 顶部显示一行黄底提示：
  // "本次调用需要 88 credits ($0.88)，当前余额 0 credits ($0.00)。请充值后重试。"
}
```

### 6.4 callApi 必须带 Bearer JWT
所有调用生成端点的请求都要带 `Authorization: Bearer <JWT>`，否则后端守卫直接 401。

---

## 7. 测试用例（建议 Java 端跑这些）

```
Case 1 · 订阅用户跳过扣费
  Given: user.plan = 'monthly', planExpiry = future
  When:  POST /api/chat
  Then:  HTTP 200, balance 不变，无新 wallet_transaction

Case 2 · 未登录 → 401
  Given: 无 Authorization header
  When:  POST /api/chat
  Then:  HTTP 401, code='NO_AUTH'

Case 3 · 余额够 → 扣费成功
  Given: user.balance = 1000
  When:  POST /api/image2video, body { model: 'wan2.7-i2v', duration: 5 }
  Then:  HTTP 200
         user.balance = 1000 - 88 = 912
         新增 1 条 wallet_transaction (type=usage, delta=-88, model_id=wan2.7-i2v)

Case 4 · 余额不够 → 402
  Given: user.balance = 50
  When:  POST /api/text2video, body { model: 'happyhorse-1.0-t2v', duration: 30 }
  Then:  HTTP 402, code='INSUFFICIENT_BALANCE', balance=50, needed=336
         user.balance 不变，无新 wallet_transaction

Case 5 · 上游失败 → 自动退款
  Given: user.balance = 1000, DashScope 返回 500
  When:  POST /api/image
  Then:  HTTP 502
         user.balance 回到 1000（refund 已发生）
         wallet_transaction 共 2 条：先 usage -4，再 refund +4

Case 6 · 并发原子性
  Given: user.balance = 100，并发发起 5 个 cost=30 的请求
  Then:  恰好 3 个成功（余额变 10），2 个返回 402
         没有任何情况下余额变为负数

Case 7 · 充值流程
  Given: user 触发 Stripe Checkout，金额 $10
  When:  Stripe webhook 推 checkout.session.completed
  Then:  user.balance += 1000
         wallet_transaction (type=topup, delta=+1000, meta.session_id 已记录)
         重复推同一 session_id → 幂等，不重复加
```

---

## 8. Stripe 接入提示

不在本次 Node 实现范围内，但已规划：

- **环境变量**：`STRIPE_SECRET_KEY`、`STRIPE_WEBHOOK_SECRET`
- **金额单位**：Stripe 也用 cents，跟我们 credits 1:1 对应（无汇率换算）
- **关键字段**：在 Checkout Session 的 `metadata` 里塞 `userId` + `purpose: "wallet_topup"` + `credits`，webhook 收到后直接拿来用
- **幂等**：Stripe 同一 session 可能推多次 webhook，必须用 session_id 做幂等

```java
// Spring Stripe SDK 示例
Session session = Session.create(SessionCreateParams.builder()
    .setMode(SessionCreateParams.Mode.PAYMENT)
    .setSuccessUrl(frontendUrl + "/wallet/topup-success?session_id={CHECKOUT_SESSION_ID}")
    .setCancelUrl(frontendUrl + "/wallet/topup-cancel")
    .addLineItem(SessionCreateParams.LineItem.builder()
        .setQuantity(1L)
        .setPriceData(PriceData.builder()
            .setCurrency("usd")
            .setUnitAmount((long) (credits))  // 1 credit = 1 cent
            .setProductData(ProductData.builder()
                .setName(credits + " MagicRouter Credits")
                .build())
            .build())
        .build())
    .putMetadata("userId", user.getId())
    .putMetadata("purpose", "wallet_topup")
    .putMetadata("credits", String.valueOf(credits))
    .build());
return session.getUrl();
```

---

## 9. 实施顺序建议（拆分成 4 个 PR）

1. **PR #1 · Schema + Wallet 基础**：建表、Entity、WalletService（getBalance / credit / debit / refund / list）+ 单测
2. **PR #2 · Pricing + Guard**：PRICING 表 + `WalletGuardService.charge()` + `@ChargeForCall` AOP
3. **PR #3 · 8 个生成端点接入**：每个 Controller 加 `@ChargeForCall` 注解 + UsageExtractor 实现
4. **PR #4 · 前端 UI**：credit-pill + 付费墙 PAYG Tab + 402 拦截 + admin-topup 沙盒按钮
5. **PR #5 · Stripe**（独立）：topup-checkout 端点 + webhook + 幂等处理

每个 PR 都加对应的集成测试（用 Testcontainers + Postgres）。

---

## 10. 不变量 · 上线前必须验证

- ✅ 任何情况下 `users.credit_balance >= 0`（DB CHECK 约束 + 应用层校验）
- ✅ 任何 `wallet_transactions` 行都对应一次实际余额变更（不能写流水却没改余额）
- ✅ Stripe webhook 幂等（同一 session_id 重推不会重复加钱）
- ✅ 上游 API 失败 → 余额必须回到调用前状态（refund 写入）
- ✅ 订阅用户调任何生成端点 → 无 wallet_transaction 写入
- ✅ 前端在 401 / 402 时 UI 反馈友好（不是"莫名错误"）

---

## 附录 A · 模型 ID 与现有 Java 项目的对应

如果 Java 项目里已经有 model registry 表 / 枚举，请确认这些 ID 都存在：
- chat: `qwen-max`、`qwen-plus`、`qwen-vl-plus`、`qwen-vl-max`
- image: `wanx2.1-t2i-turbo`、`wanx2.1-t2i-plus`、`wan2.7-image`、`wan2.7-image-pro`
- text2video: `happyhorse-1.0-t2v`、`wan2.6-t2v`、`wan2.5-t2v-preview`、`wan2.2-t2v-plus`
- image2video: `wan2.7-i2v`、`wan2.6-i2v-flash`、`wan2.6-i2v`、`wan2.5-i2v-preview`、`wan2.2-i2v-plus`
- omni: `qwen3.5-omni-plus`、`qwen3-omni-flash`、`qwen-omni-turbo`
- asr: `paraformer-v2`
- poster: `gpt-image-1`、`dall-e-3`

如有差异，以 Java 项目实际枚举为准，同步更新 pricing 表。

---

## 附录 B · 与现有 `docs/ai-platform-billing-system-design.md` 对照（待补充）

> Java 项目里已有的 `docs/ai-platform-billing-system-design.md` 是 Java 团队自己的设计稿。本文档基于 Node 端已实现的版本整理而成，可能与 Java 设计稿有出入。
>
> **建议 Claude Code 桌面端打开后做的第一件事**：把这份文档（CREDIT_SYSTEM_HANDOFF.md）和 Java 项目里的 `docs/ai-platform-billing-system-design.md` 同时打开，做一个**对照表**，找出：
> - 哪些设计完全一致（直接用 Java 设计稿）
> - 哪些有冲突（Node 这边的决策需要让位还是反过来）
> - 哪些 Node 已实现但 Java 没规划（增量项）
> - 哪些 Java 规划但 Node 没做（待补的功能）
>
> 把这个对照表作为 PR 拆分的输入。

---

**文档版本**：v1 · 2026-06-02
**整理人**：Cowork 会话基于 Node.js 实现 commit `550d856`
**配套 Node 仓库**：https://github.com/supermagicrouter/new
