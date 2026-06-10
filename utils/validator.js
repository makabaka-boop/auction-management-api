const VALID_ITEM_STATUSES = ['pending', 'bidding', 'sold', 'unsold'];
const VALID_AUCTION_STATUSES = ['pending', 'ongoing', 'ended'];
const VALID_BIDDER_STATUSES = ['active', 'inactive'];
const VALID_DEAL_STATUSES = ['pending', 'success', 'cancelled'];
const VALID_PAYMENT_STATUSES = ['unpaid', 'paid', 'partial'];
const VALID_DEPOSIT_STATUSES = ['paid', 'refunded', 'deducted'];

function validatePositiveNumber(value, fieldName) {
  const num = Number(value);
  if (value === undefined || value === null || value === '') {
    return { valid: false, error: `${fieldName}为必填项` };
  }
  if (isNaN(num) || !isFinite(num)) {
    return { valid: false, error: `${fieldName}必须是有效的数字` };
  }
  if (num <= 0) {
    return { valid: false, error: `${fieldName}必须是正数` };
  }
  return { valid: true, value: num };
}

function validateNonNegativeNumber(value, fieldName) {
  if (value === undefined || value === null || value === '') {
    return { valid: true, value: null };
  }
  const num = Number(value);
  if (isNaN(num) || !isFinite(num)) {
    return { valid: false, error: `${fieldName}必须是有效的数字` };
  }
  if (num < 0) {
    return { valid: false, error: `${fieldName}不能为负数` };
  }
  return { valid: true, value: num };
}

function validatePagination(page, limit) {
  const pageStr = String(page);
  const limitStr = String(limit);
  
  if (!/^\d+$/.test(pageStr)) {
    return { valid: false, error: 'page 必须是正整数' };
  }
  if (!/^\d+$/.test(limitStr)) {
    return { valid: false, error: 'limit 必须是正整数' };
  }
  
  const pageNum = parseInt(pageStr, 10);
  const limitNum = parseInt(limitStr, 10);
  
  if (pageNum < 1) {
    return { valid: false, error: 'page 必须大于等于1' };
  }
  if (limitNum < 1) {
    return { valid: false, error: 'limit 必须大于等于1' };
  }
  if (limitNum > 1000) {
    return { valid: false, error: 'limit 不能超过1000' };
  }
  
  return { valid: true, page: pageNum, limit: limitNum };
}

function validatePositiveInt(value, fieldName) {
  if (value === undefined || value === null || value === '') {
    return { valid: false, error: `${fieldName}为必填项` };
  }
  const str = String(value);
  if (!/^\d+$/.test(str)) {
    return { valid: false, error: `${fieldName}必须是正整数` };
  }
  const num = parseInt(str, 10);
  if (num < 1) {
    return { valid: false, error: `${fieldName}必须大于等于1` };
  }
  return { valid: true, value: num };
}

function validateStatus(value, validStatuses, fieldName = '状态') {
  if (!value) return { valid: true, value: null };
  if (!validStatuses.includes(value)) {
    return { valid: false, error: `无效的${fieldName}，有效值为：${validStatuses.join('、')}` };
  }
  return { valid: true, value };
}

function maskPhone(phone) {
  if (!phone || typeof phone !== 'string') return phone;
  if (phone.length < 7) return phone;
  return phone.substring(0, 3) + '****' + phone.substring(phone.length - 4);
}

function maskIdCard(idCard) {
  if (!idCard || typeof idCard !== 'string') return idCard;
  if (idCard.length < 10) return idCard;
  return idCard.substring(0, 6) + '********' + idCard.substring(idCard.length - 4);
}

function maskSensitiveData(data) {
  if (data === null || data === undefined) return data;
  
  if (typeof data === 'string') {
    try {
      const parsed = JSON.parse(data);
      return JSON.stringify(maskSensitiveData(parsed));
    } catch (e) {
      return data;
    }
  }
  
  if (Array.isArray(data)) {
    return data.map(item => maskSensitiveData(item));
  }
  
  if (typeof data === 'object') {
    const masked = {};
    for (const key in data) {
      if (data.hasOwnProperty(key)) {
        const lowerKey = key.toLowerCase();
        if (lowerKey.includes('phone') || lowerKey.includes('mobile') || lowerKey.includes('tel')) {
          masked[key] = maskPhone(data[key]);
        } else if (lowerKey.includes('id_card') || lowerKey.includes('idcard') || lowerKey.includes('id_no')) {
          masked[key] = maskIdCard(data[key]);
        } else if (lowerKey.includes('password') || lowerKey.includes('secret') || lowerKey.includes('token')) {
          masked[key] = '***';
        } else {
          masked[key] = maskSensitiveData(data[key]);
        }
      }
    }
    return masked;
  }
  
  return data;
}

module.exports = {
  VALID_ITEM_STATUSES,
  VALID_AUCTION_STATUSES,
  VALID_BIDDER_STATUSES,
  VALID_DEAL_STATUSES,
  VALID_PAYMENT_STATUSES,
  VALID_DEPOSIT_STATUSES,
  validatePositiveNumber,
  validateNonNegativeNumber,
  validatePositiveInt,
  validatePagination,
  validateStatus,
  maskPhone,
  maskIdCard,
  maskSensitiveData
};
