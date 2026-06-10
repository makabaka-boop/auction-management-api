const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger } = require('../middleware/audit');

router.use(auditLogger('audit'));

router.get('/', (req, res) => {
  const { module, action, status, start_date, end_date } = req.query;
  const pageNum = parseInt(req.query.page, 10);
  const limitNum = parseInt(req.query.limit, 10);
  const page = Number.isFinite(pageNum) && pageNum > 0 ? pageNum : 1;
  const limit = Number.isFinite(limitNum) && limitNum > 0 && limitNum <= 200 ? limitNum : 20;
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
  params.push(limit, offset);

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
