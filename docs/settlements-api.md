# 拍卖结算单管理 API 接口说明

## 概述

结算单管理模块用于按拍卖专场生成结算单，汇总成交金额、成交/流拍拍品数、保证金退还/扣除情况、付款状态，并展示成交明细。结算状态会在拍卖结束、付款更新、违约标记、保证金释放时自动同步更新。

## 数据模型

### settlements 表

| 字段 | 类型 | 说明 |
|------|------|------|
| id | INTEGER | 主键，自增 |
| auction_id | INTEGER | 关联拍卖专场ID（唯一） |
| settlement_no | TEXT | 结算单编号（唯一），格式：STL-YYYYMMDD-XXXXXX |
| total_deal_amount | REAL | 成交金额总计 |
| sold_count | INTEGER | 成交拍品数 |
| unsold_count | INTEGER | 流拍拍品数 |
| deposit_refunded | REAL | 保证金退还总额 |
| deposit_deducted | REAL | 保证金扣除总额 |
| payment_status | TEXT | 付款状态：unpaid/partial/paid |
| settlement_status | TEXT | 结算状态：pending/processing/completed/cancelled |
| details | TEXT | 成交明细（JSON格式存储） |
| remark | TEXT | 备注 |
| created_at | DATETIME | 创建时间 |
| updated_at | DATETIME | 更新时间 |

### details JSON 结构

```json
{
  "deals": [
    {
      "deal_id": 1,
      "item_id": 1,
      "item_no": "LOT001",
      "item_name": "拍品名称",
      "starting_price": 1000,
      "deal_price": 5000,
      "bidder_id": 1,
      "bidder_name": "张三",
      "phone": "13800138000",
      "payment_status": "paid",
      "deposit_status": "released",
      "is_default": 0,
      "default_reason": null
    }
  ],
  "deposits": [
    {
      "deposit_id": 1,
      "bidder_id": 1,
      "bidder_name": "张三",
      "amount": 10000,
      "status": "refunded",
      "refund_time": "2026-05-21T10:00:00.000Z"
    }
  ],
  "summary": {
    "total_items": 10,
    "sold_count": 8,
    "unsold_count": 2,
    "total_deal_amount": 50000,
    "deposit_refunded": 30000,
    "deposit_deducted": 10000
  }
}
```

## 接口列表

### 1. 查询结算单列表

**GET** `/api/settlements`

查询参数：

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| page | INTEGER | 否 | 页码，默认1 |
| limit | INTEGER | 否 | 每页数量，默认20 |
| auction_id | INTEGER | 否 | 按拍卖专场ID筛选 |
| payment_status | TEXT | 否 | 按付款状态筛选：unpaid/partial/paid |
| settlement_status | TEXT | 否 | 按结算状态筛选：pending/processing/completed/cancelled |

响应示例：

```json
{
  "data": [
    {
      "id": 1,
      "auction_id": 1,
      "settlement_no": "STL-20260521-A1B2C3",
      "total_deal_amount": 50000,
      "sold_count": 8,
      "unsold_count": 2,
      "deposit_refunded": 30000,
      "deposit_deducted": 10000,
      "payment_status": "partial",
      "settlement_status": "processing",
      "details": "{...}",
      "remark": null,
      "created_at": "2026-05-21T10:00:00.000Z",
      "updated_at": "2026-05-21T10:00:00.000Z",
      "auction_name": "春季艺术品拍卖会",
      "session_no": "AUCTION-2026-001",
      "start_time": "2026-05-20T09:00:00.000Z",
      "end_time": "2026-05-20T18:00:00.000Z"
    }
  ],
  "total": 1,
  "page": 1,
  "limit": 20
}
```

### 2. 获取结算单详情

**GET** `/api/settlements/:id`

路径参数：

| 参数 | 类型 | 说明 |
|------|------|------|
| id | INTEGER | 结算单ID |

响应示例：

```json
{
  "id": 1,
  "auction_id": 1,
  "settlement_no": "STL-20260521-A1B2C3",
  "total_deal_amount": 50000,
  "sold_count": 8,
  "unsold_count": 2,
  "deposit_refunded": 30000,
  "deposit_deducted": 10000,
  "payment_status": "partial",
  "settlement_status": "processing",
  "details": {
    "deals": [...],
    "deposits": [...],
    "summary": {...}
  },
  "remark": null,
  "created_at": "2026-05-21T10:00:00.000Z",
  "updated_at": "2026-05-21T10:00:00.000Z",
  "auction_name": "春季艺术品拍卖会",
  "session_no": "AUCTION-2026-001",
  "start_time": "2026-05-20T09:00:00.000Z",
  "end_time": "2026-05-20T18:00:00.000Z",
  "location": "上海展览中心",
  "deals": [
    {
      "id": 1,
      "item_id": 1,
      "bidder_id": 1,
      "auction_id": 1,
      "deal_price": 5000,
      "deal_time": "2026-05-20T15:30:00.000Z",
      "status": "success",
      "payment_status": "paid",
      "deposit_status": "released",
      "is_default": 0,
      "default_reason": null,
      "bidder_name": "张三",
      "phone": "13800138000",
      "item_name": "青花瓷瓶",
      "item_no": "LOT001",
      "starting_price": 1000
    }
  ]
}
```

### 3. 生成/更新结算单

**POST** `/api/settlements/:auction_id/generate`

为指定拍卖专场生成结算单。如果结算单已存在，则更新数据。

路径参数：

| 参数 | 类型 | 说明 |
|------|------|------|
| auction_id | INTEGER | 拍卖专场ID |

请求体：无

前置条件：
- 拍卖专场必须已结束（status = 'ended'）

响应示例（新建）：

```json
{
  "id": 1,
  "settlement_no": "STL-20260521-A1B2C3",
  "auction_id": 1,
  "total_deal_amount": 50000,
  "sold_count": 8,
  "unsold_count": 2,
  "deposit_refunded": 30000,
  "deposit_deducted": 10000,
  "payment_status": "partial",
  "settlement_status": "processing",
  "message": "结算单已生成"
}
```

响应示例（更新）：

```json
{
  "message": "结算单已更新",
  "data": {
    "id": 1,
    "settlement_no": "STL-20260521-A1B2C3",
    ...
  }
}
```

错误响应：

```json
{
  "error": "拍卖未结束，无法生成结算单"
}
```

### 4. 更新付款状态

**PUT** `/api/settlements/:id/payment`

手动更新结算单的付款状态。

路径参数：

| 参数 | 类型 | 说明 |
|------|------|------|
| id | INTEGER | 结算单ID |

请求体：

```json
{
  "payment_status": "paid"
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| payment_status | TEXT | 是 | 付款状态：unpaid/partial/paid |

业务规则：
- 当 payment_status 设为 'paid' 时，自动将 settlement_status 设为 'completed'

响应示例：

```json
{
  "id": 1,
  "auction_id": 1,
  "settlement_no": "STL-20260521-A1B2C3",
  "total_deal_amount": 50000,
  "sold_count": 8,
  "unsold_count": 2,
  "deposit_refunded": 30000,
  "deposit_deducted": 10000,
  "payment_status": "paid",
  "settlement_status": "completed",
  ...
}
```

### 5. 更新结算状态

**PUT** `/api/settlements/:id/status`

手动更新结算单的结算状态和备注。

路径参数：

| 参数 | 类型 | 说明 |
|------|------|------|
| id | INTEGER | 结算单ID |

请求体：

```json
{
  "settlement_status": "completed",
  "remark": "所有款项已结清"
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| settlement_status | TEXT | 是 | 结算状态：pending/processing/completed/cancelled |
| remark | TEXT | 否 | 备注信息 |

响应示例：

```json
{
  "id": 1,
  "auction_id": 1,
  "settlement_no": "STL-20260521-A1B2C3",
  "total_deal_amount": 50000,
  "sold_count": 8,
  "unsold_count": 2,
  "deposit_refunded": 30000,
  "deposit_deducted": 10000,
  "payment_status": "paid",
  "settlement_status": "completed",
  "remark": "所有款项已结清",
  ...
}
```

## 自动同步机制

结算单数据会在以下场景自动同步更新：

### 1. 拍卖结束

- **触发点**：`POST /api/auctions/:id/end`
- **行为**：拍卖结束后自动生成结算单，汇总成交和流拍数据

### 2. 付款更新

- **触发点**：`PUT /api/deals/:id/payment`
- **行为**：更新成交记录付款状态后，同步刷新结算单的付款状态

### 3. 违约标记

- **触发点**：`POST /api/deals/:id/default`
- **行为**：标记违约后，同步更新结算单状态为 processing，更新保证金扣除数据

### 4. 保证金释放

- **触发点**：`POST /api/deals/release-deposits/:auction_id`
- **行为**：释放保证金后，同步更新结算单的保证金退还数据

### 5. 保证金退还

- **触发点**：`POST /api/deposits/:id/refund`
- **行为**：退还保证金后，同步更新结算单的保证金退还数据

### 6. 保证金扣除

- **触发点**：`POST /api/deposits/:id/deduct`
- **行为**：扣除保证金后，同步更新结算单的保证金扣除和违约数据

## 状态枚举值

### 付款状态 (payment_status)

| 值 | 说明 |
|----|------|
| unpaid | 未付款 |
| partial | 部分付款 |
| paid | 已付清 |

### 结算状态 (settlement_status)

| 值 | 说明 |
|----|------|
| pending | 待结算 |
| processing | 结算中（存在违约记录） |
| completed | 已完成（所有款项已结清，保证金已处理） |
| cancelled | 已取消 |

## 审计日志

结算单模块的所有操作均会记录审计日志，包括：

| action | module | 说明 |
|--------|--------|------|
| auto_create_settlement | settlements | 自动创建结算单 |
| generate_settlement | settlements | 手动生成结算单 |
| update_settlement | settlements | 更新已有结算单 |
| sync_settlement | settlements | 同步更新结算单数据 |
| update_payment_status | settlements | 更新付款状态 |
| update_settlement_status | settlements | 更新结算状态 |
