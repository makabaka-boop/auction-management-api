const db = require('../database');

const SENSITIVE_FIELDS = ['phone', 'id_card', 'password', 'token', 'secret', 'card_no', 'bank_account'];

function maskValue(value) {
  if (typeof value !== 'string' || value.length === 0) return value;
  if (value.length <= 4) return '****';
  return value.substring(0, 2) + '****' + value.substring(value.length - 2);
}

function sanitizeData(data) {
  if (!data) return data;
  let parsed;
  if (typeof data === 'string') {
    try {
      parsed = JSON.parse(data);
    } catch (e) {
      return data;
    }
  } else {
    parsed = data;
  }

  if (typeof parsed !== 'object' || parsed === null) return data;

  const sanitized = Array.isArray(parsed) ? [] : {};
  for (const key of Object.keys(parsed)) {
    if (SENSITIVE_FIELDS.includes(key.toLowerCase())) {
      sanitized[key] = maskValue(String(parsed[key]));
    } else if (typeof parsed[key] === 'object' && parsed[key] !== null) {
      sanitized[key] = sanitizeData(parsed[key]);
    } else {
      sanitized[key] = parsed[key];
    }
  }
  return JSON.stringify(sanitized);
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
        request_data: sanitizeData(req.body),
        response_data: sanitizeData(responseBody),
        status: res.statusCode >= 200 && res.statusCode < 400 ? 'success' : 'failed',
        error_message: res.statusCode >= 400 ? responseBody : null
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
      [action, module, sanitizeData(data), 'success'],
      function(err) {
        if (err) reject(err);
        else resolve(this.lastID);
      }
    );
  });
};

module.exports = { auditLogger, logManual };
