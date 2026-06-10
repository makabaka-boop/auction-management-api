const db = require('../database');
const { sanitizeData } = require('../utils');

const auditLogger = (moduleName) => {
  return (req, res, next) => {
    const originalSend = res.send;
    let responseBody;

    res.send = function(body) {
      responseBody = body;
      originalSend.call(this, body);
    };

    res.on('finish', () => {
      let parsedResponse = null;
      let errorMessage = null;
      try {
        parsedResponse = responseBody ? JSON.parse(responseBody) : null;
      } catch (e) {
        parsedResponse = responseBody;
      }

      if (res.statusCode >= 400 && parsedResponse) {
        errorMessage = typeof parsedResponse === 'object' ? 
          (parsedResponse.error || parsedResponse.message || JSON.stringify(parsedResponse)) : 
          String(parsedResponse);
      }

      const sanitizedRequest = sanitizeData(req.body);
      const sanitizedResponse = sanitizeData(parsedResponse);

      const log = {
        action: req.method + ' ' + req.path,
        module: moduleName,
        operator: req.headers['x-operator'] || 'system',
        ip_address: req.ip || req.connection.remoteAddress,
        user_agent: req.headers['user-agent'],
        request_data: JSON.stringify(sanitizedRequest),
        response_data: JSON.stringify(sanitizedResponse),
        status: res.statusCode >= 200 && res.statusCode < 400 ? 'success' : 'failed',
        error_message: errorMessage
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
    const sanitizedData = sanitizeData(data);
    db.run(`INSERT INTO audit_logs (action, module, request_data, status) VALUES (?, ?, ?, ?)`,
      [action, module, JSON.stringify(sanitizedData), 'success'],
      function(err) {
        if (err) reject(err);
        else resolve(this.lastID);
      }
    );
  });
};

module.exports = { auditLogger, logManual };
