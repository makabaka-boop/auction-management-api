const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger } = require('../middleware/audit');
const { validatePagination } = require('../middleware/validator');

router.use(auditLogger('audit'));

router.get('/', validatePagination, (req, res) => {
  const { page, limit, module, action, status, start_date, end_date } = req.query;
  const offset = (page - 1) * limit;
  
  let query = 'SELECT * FROM audit_logs';
  let params = [];
  let conditions = [];
  
  if (module) {
    conditions.push('module = ?');
    params.push(module);
  }
  if (action) {
    conditions.push('action LIKE ?');
    params.push('%' + action + '%');
  }
  if (status) {
    conditions.push('status = ?');
    params.push(status);
  }
  if (start_date) {
    conditions.push('created_at >= ?');
    params.push(start_date);
  }
  if (end_date) {
    conditions.push('created_at <= ?');
    params.push(end_date);
  }
  
  if (conditions.length > 0) {
    query += ' WHERE ' + conditions.join(' AND ');
  }
  query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
  params.push(parseInt(limit), offset);

  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    
    let countQuery = 'SELECT COUNT(*) as total FROM audit_logs';
    if (conditions.length > 0) {
      countQuery += ' WHERE ' + conditions.join(' AND ');
    }
    db.get(countQuery, params.slice(0, -2), (err, count) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ data: rows, total: count.total, page, limit });
    });
  });
});

router.get('/:id', (req, res) => {
  db.get('SELECT * FROM audit_logs WHERE id = ?', [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: '审计日志不存在' });
    res.json(row);
  });
});

module.exports = router;
