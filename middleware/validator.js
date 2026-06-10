function validatePagination(req, res, next) {
  let { page = 1, limit = 20 } = req.query;

  page = parseInt(page, 10);
  limit = parseInt(limit, 10);

  if (isNaN(page) || page < 1) {
    return res.status(400).json({ error: 'page 必须是大于等于1的整数' });
  }
  if (isNaN(limit) || limit < 1 || limit > 200) {
    return res.status(400).json({ error: 'limit 必须是1到200之间的整数' });
  }

  req.query.page = page;
  req.query.limit = limit;
  next();
}

function validatePositiveNumber(value, fieldName) {
  if (value === undefined || value === null) return null;
  const num = Number(value);
  if (isNaN(num) || !isFinite(num) || num <= 0) {
    return `${fieldName}必须是有效的正数`;
  }
  return null;
}

function validateNonNegativeNumber(value, fieldName) {
  if (value === undefined || value === null) return null;
  const num = Number(value);
  if (isNaN(num) || !isFinite(num) || num < 0) {
    return `${fieldName}必须是非负数`;
  }
  return null;
}

const VALID_AUCTION_STATUSES = ['pending', 'live', 'ended'];
const VALID_ITEM_STATUSES = ['pending', 'bidding', 'sold', 'unsold'];
const VALID_BIDDER_STATUSES = ['active', 'inactive'];
const VALID_DEPOSIT_STATUSES = ['paid', 'refunded', 'deducted', 'released'];
const VALID_DEAL_STATUSES = ['pending', 'success', 'cancelled'];
const VALID_PAYMENT_STATUSES = ['unpaid', 'paid', 'partial'];
const VALID_DEPOSIT_DEAL_STATUSES = ['frozen', 'released', 'deducted'];
const VALID_SETTLEMENT_STATUSES = ['pending', 'processing', 'completed', 'cancelled'];

function validateStatus(value, allowedValues, fieldName) {
  if (!value) return null;
  if (!allowedValues.includes(value)) {
    return `${fieldName}的值无效，允许值: ${allowedValues.join(', ')}`;
  }
  return null;
}

module.exports = {
  validatePagination,
  validatePositiveNumber,
  validateNonNegativeNumber,
  VALID_AUCTION_STATUSES,
  VALID_ITEM_STATUSES,
  VALID_BIDDER_STATUSES,
  VALID_DEPOSIT_STATUSES,
  VALID_DEAL_STATUSES,
  VALID_PAYMENT_STATUSES,
  VALID_DEPOSIT_DEAL_STATUSES,
  VALID_SETTLEMENT_STATUSES,
  validateStatus
};
