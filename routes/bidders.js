const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger } = require('../middleware/audit');
const { validatePagination, validateStatus, BIDDER_STATUSES } = require('../utils');

router.use(auditLogger('bidders'));

router.post('/', (req, res) => {
  const { name, phone, id_card, address, status } = req.body;
  if (!name || !phone || !id_card) {
    return res.status(400).json({ error: '姓名、手机号和身份证号为必填项' });
  }

  if (status !== undefined) {
    const v = validateStatus(status, BIDDER_STATUSES, '竞买人状态');
    if (!v.valid) return res.status(400).json({ error: v.error });
  }

  db.run(`INSERT INTO bidders (name, phone, id_card, address, status) VALUES (?, ?, ?, ?, ?)`,
    [name, phone, id_card, address, status || 'active'],
    function(err) {
      if (err) {
        if (err.message.includes('UNIQUE constraint')) {
          return res.status(400).json({ error: '手机号或身份证号已存在' });
        }
        return res.status(500).json({ error: err.message });
      }
      res.status(201).json({ id: this.lastID, name, phone, id_card, address, status: status || 'active' });
    }
  );
});

router.get('/', (req, res) => {
  const { page = 1, limit = 20, status } = req.query;
  
  const pagination = validatePagination(page, limit);
  if (!pagination.valid) {
    return res.status(400).json({ error: pagination.error });
  }

  if (status !== undefined) {
    const v = validateStatus(status, BIDDER_STATUSES, '竞买人状态');
    if (!v.valid) return res.status(400).json({ error: v.error });
  }
  
  let query = 'SELECT * FROM bidders';
  let params = [];
  let countParams = [];
  if (status) {
    query += ' WHERE status = ?';
    countParams.push(status);
    params.push(status);
  }
  query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
  params.push(pagination.limit, pagination.offset);

  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    db.get('SELECT COUNT(*) as total FROM bidders' + (status ? ' WHERE status = ?' : ''), 
      countParams, 
      (err, count) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ data: rows, total: count.total, page: pagination.page, limit: pagination.limit });
      }
    );
  });
});

router.get('/:id', (req, res) => {
  db.get('SELECT * FROM bidders WHERE id = ?', [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: '竞买人不存在' });
    res.json(row);
  });
});

router.put('/:id', (req, res) => {
  const { name, phone, id_card, address, status } = req.body;
  
  if (status !== undefined) {
    const v = validateStatus(status, BIDDER_STATUSES, '竞买人状态');
    if (!v.valid) return res.status(400).json({ error: v.error });
  }

  db.run(`UPDATE bidders SET name = COALESCE(?, name), phone = COALESCE(?, phone), 
          id_card = COALESCE(?, id_card), address = COALESCE(?, address), 
          status = COALESCE(?, status), updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [name, phone, id_card, address, status, req.params.id],
    function(err) {
      if (err) {
        if (err.message.includes('UNIQUE constraint')) {
          return res.status(400).json({ error: '手机号或身份证号已存在' });
        }
        return res.status(500).json({ error: err.message });
      }
      if (this.changes === 0) return res.status(404).json({ error: '竞买人不存在' });
      db.get('SELECT * FROM bidders WHERE id = ?', [req.params.id], (err, row) => {
        res.json(row);
      });
    }
  );
});

router.delete('/:id', (req, res) => {
  db.run('UPDATE bidders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', ['inactive', req.params.id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    if (this.changes === 0) return res.status(404).json({ error: '竞买人不存在' });
    res.json({ message: '竞买人已禁用' });
  });
});

router.get('/:id/deposits', (req, res) => {
  db.all(`SELECT d.*, a.name as auction_name, a.session_no 
          FROM deposits d JOIN auctions a ON d.auction_id = a.id 
          WHERE d.bidder_id = ? ORDER BY d.created_at DESC`,
    [req.params.id],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    }
  );
});

router.get('/:id/bids', (req, res) => {
  const { auction_id } = req.query;
  
  if (auction_id !== undefined && isNaN(parseInt(auction_id))) {
    return res.status(400).json({ error: 'auction_id必须是有效数字' });
  }
  
  let query = `SELECT b.*, i.name as item_name, i.item_no, a.name as auction_name 
               FROM bids b JOIN items i ON b.item_id = i.id 
               JOIN auctions a ON b.auction_id = a.id 
               WHERE b.bidder_id = ?`;
  let params = [req.params.id];
  if (auction_id) {
    query += ' AND b.auction_id = ?';
    params.push(parseInt(auction_id));
  }
  query += ' ORDER BY b.bid_time DESC';
  
  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

module.exports = router;
