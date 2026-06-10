const db = require('./database');

const SENSITIVE_FIELDS = ['phone', 'id_card', 'password', 'idCard', 'id_number', 'idNumber'];

function maskPhone(phone) {
  if (!phone || typeof phone !== 'string') return phone;
  if (phone.length <= 7) return phone;
  return phone.substring(0, 3) + '****' + phone.substring(phone.length - 4);
}

function maskIdCard(idCard) {
  if (!idCard || typeof idCard !== 'string') return idCard;
  if (idCard.length <= 10) return idCard;
  return idCard.substring(0, 4) + '********' + idCard.substring(idCard.length - 4);
}

function sanitizeData(obj) {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    return obj.map(item => sanitizeData(item));
  }
  const sanitized = {};
  for (const key of Object.keys(obj)) {
    const lowerKey = key.toLowerCase();
    if (lowerKey === 'phone' || lowerKey.includes('phone')) {
      sanitized[key] = maskPhone(String(obj[key]));
    } else if (lowerKey === 'id_card' || lowerKey === 'idcard' || lowerKey.includes('id_card') || lowerKey.includes('idcard')) {
      sanitized[key] = maskIdCard(String(obj[key]));
    } else if (SENSITIVE_FIELDS.some(field => lowerKey.includes(field.toLowerCase()))) {
      sanitized[key] = '***';
    } else if (typeof obj[key] === 'object') {
      sanitized[key] = sanitizeData(obj[key]);
    } else {
      sanitized[key] = obj[key];
    }
  }
  return sanitized;
}

function validatePagination(page, limit) {
  const pageStr = String(page).trim();
  const limitStr = String(limit).trim();
  
  if (!/^\d+$/.test(pageStr)) {
    return { valid: false, error: 'page必须是大于0的正整数' };
  }
  const pageNum = parseInt(pageStr, 10);
  if (pageNum < 1) {
    return { valid: false, error: 'page必须是大于0的正整数' };
  }
  
  if (!/^\d+$/.test(limitStr)) {
    return { valid: false, error: 'limit必须是1-1000之间的正整数' };
  }
  const limitNum = parseInt(limitStr, 10);
  if (limitNum < 1 || limitNum > 1000) {
    return { valid: false, error: 'limit必须是1-1000之间的正整数' };
  }
  return { valid: true, page: pageNum, limit: limitNum, offset: (pageNum - 1) * limitNum };
}

function validatePositiveNumber(value, fieldName) {
  const num = Number(value);
  if (value === undefined || value === null || isNaN(num) || !isFinite(num) || num <= 0) {
    return { valid: false, error: `${fieldName}必须是有效的正数` };
  }
  return { valid: true, value: num };
}

function validateNonNegativeNumber(value, fieldName) {
  if (value === undefined || value === null) return { valid: true, value };
  const num = Number(value);
  if (isNaN(num) || !isFinite(num) || num < 0) {
    return { valid: false, error: `${fieldName}必须是有效的非负数` };
  }
  return { valid: true, value: num };
}

function validateStatus(status, allowedStatuses, fieldName) {
  if (!status) return { valid: true, value: status };
  if (!allowedStatuses.includes(status)) {
    return { valid: false, error: `${fieldName}必须是以下值之一: ${allowedStatuses.join(', ')}` };
  }
  return { valid: true, value: status };
}

function runAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) {
      if (err) reject(err);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function getAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function allAsync(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

function execAsync(sql) {
  return new Promise((resolve, reject) => {
    db.exec(sql, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

const ITEM_STATUSES = ['pending', 'bidding', 'sold', 'unsold'];
const AUCTION_STATUSES = ['pending', 'active', 'ended'];
const BIDDER_STATUSES = ['active', 'inactive'];
const DEAL_STATUSES = ['pending', 'success'];
const PAYMENT_STATUSES = ['unpaid', 'paid', 'partial'];
const DEPOSIT_STATUSES = ['paid', 'refunded', 'deducted'];
const DEPOSIT_STATUSES_IN_DEALS = ['frozen', 'released', 'deducted'];

module.exports = {
  maskPhone,
  maskIdCard,
  sanitizeData,
  validatePagination,
  validatePositiveNumber,
  validateNonNegativeNumber,
  validateStatus,
  runAsync,
  getAsync,
  allAsync,
  execAsync,
  ITEM_STATUSES,
  AUCTION_STATUSES,
  BIDDER_STATUSES,
  DEAL_STATUSES,
  PAYMENT_STATUSES,
  DEPOSIT_STATUSES,
  DEPOSIT_STATUSES_IN_DEALS
};
