const db = require('../database');

const SENSITIVE_KEYS = ['phone', 'id_card', 'idCard', 'id_number', 'mobile', 'transaction_no', 'address'];

function maskPhone(value) {
  const str = String(value);
  if (str.length < 7) return '***';
  return str.slice(0, 3) + '****' + str.slice(-4);
}

function maskIdCard(value) {
  const str = String(value);
  if (str.length < 8) return '***';
  return str.slice(0, 4) + '********' + str.slice(-4);
}

function maskGeneric(value) {
  const str = String(value);
  if (str.length <= 2) return '***';
  if (str.length <= 6) return str.slice(0, 1) + '***' + str.slice(-1);
  return str.slice(0, 2) + '****' + str.slice(-2);
}

function redact(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redact);
  if (typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) {
      const v = value[key];
      if (v === null || v === undefined) {
        out[key] = v;
        continue;
      }
      const lower = key.toLowerCase();
      if (lower === 'phone' || lower === 'mobile') {
        out[key] = maskPhone(v);
      } else if (lower === 'id_card' || lower === 'idcard' || lower === 'id_number') {
        out[key] = maskIdCard(v);
      } else if (lower === 'address' || lower === 'transaction_no') {
        out[key] = typeof v === 'string' ? maskGeneric(v) : v;
      } else if (typeof v === 'object') {
        out[key] = redact(v);
      } else {
        out[key] = v;
      }
    }
    return out;
  }
  return value;
}

function safeStringify(data) {
  try {
    if (data === undefined || data === null) return null;
    if (typeof data === 'string') {
      try {
        const parsed = JSON.parse(data);
        return JSON.stringify(redact(parsed));
      } catch (e) {
        return data;
      }
    }
    return JSON.stringify(redact(data));
  } catch (e) {
    return null;
  }
}

const auditLogger = (moduleName) => {
  return (req, res, next) => {
    const originalSend = res.send;
    let responseBody;

    res.send = function(body) {
      responseBody = body;
      originalSend.call(this, body);
    };

    res.on('finish', () => {
      const log = {
        action: req.method + ' ' + req.path,
        module: moduleName,
        operator: req.headers['x-operator'] || 'system',
        ip_address: req.ip || req.connection.remoteAddress,
        user_agent: req.headers['user-agent'],
        request_data: safeStringify(req.body),
        response_data: safeStringify(responseBody),
        status: res.statusCode >= 200 && res.statusCode < 400 ? 'success' : 'failed',
        error_message: res.statusCode >= 400 ? safeStringify(responseBody) : null
      };

      db.run(`INSERT INTO audit_logs 
        (action, module, operator, ip_address, user_agent, request_data, response_data, status, error_message)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [log.action, log.module, log.operator, log.ip_address, log.user_agent, 
         log.request_data, log.response_data, log.status, log.error_message],
        (err) => {
          if (err) console.error('Audit log error:', err.message);
        }
      );
    });

    next();
  };
};

const logManual = (action, module, data = {}) => {
  return new Promise((resolve, reject) => {
    db.run(`INSERT INTO audit_logs (action, module, request_data, status) VALUES (?, ?, ?, ?)`,
      [action, module, safeStringify(data), 'success'],
      function(err) {
        if (err) reject(err);
        else resolve(this.lastID);
      }
    );
  });
};

module.exports = { auditLogger, logManual };
