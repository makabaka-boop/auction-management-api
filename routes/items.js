const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger } = require('../middleware/audit');
const { validatePagination, validateStatus, VALID_ITEM_STATUSES, validatePositiveNumber, validateNonNegativeNumber } = require('../utils/validator');

router.use(auditLogger('items'));

router.get('/', (req, res) => {
  const { page = 1, limit = 20, auction_id, status } = req.query;
  
  const pagination = validatePagination(page, limit);
  if (!pagination.valid) {
    return res.status(400).json({ error: pagination.error });
  }
  
  const statusCheck = validateStatus(status, VALID_ITEM_STATUSES, '拍品状态');
  if (!statusCheck.valid) {
    return res.status(400).json({ error: statusCheck.error });
  }

  const offset = (pagination.page - 1) * pagination.limit;
  
  let query = 'SELECT * FROM items';
  let params = [];
  let conditions = [];
  
  if (auction_id) {
    const auctionIdNum = Number(auction_id);
    if (isNaN(auctionIdNum) || auctionIdNum <= 0) {
      return res.status(400).json({ error: 'auction_id 必须是有效的正整数' });
    }
    conditions.push('auction_id = ?');
    params.push(auctionIdNum);
  }
  if (statusCheck.value) {
    conditions.push('status = ?');
    params.push(statusCheck.value);
  }
  
  if (conditions.length > 0) {
    query += ' WHERE ' + conditions.join(' AND ');
  }
  query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
  params.push(pagination.limit, offset);

  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    
    let countQuery = 'SELECT COUNT(*) as total FROM items';
    if (conditions.length > 0) {
      countQuery += ' WHERE ' + conditions.join(' AND ');
    }
    db.get(countQuery, params.slice(0, -2), (err, count) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ data: rows, total: count.total, page: pagination.page, limit: pagination.limit });
    });
  });
});

router.get('/:id', (req, res) => {
  db.get('SELECT * FROM items WHERE id = ?', [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: '拍品不存在' });
    res.json(row);
  });
});

router.put('/:id', (req, res) => {
  const { item_no, name, description, starting_price, reserve_price, bid_increment, status, image_url } = req.body;
  
  if (starting_price !== undefined && starting_price !== null) {
    const priceCheck = validatePositiveNumber(starting_price, '起拍价');
    if (!priceCheck.valid) {
      return res.status(400).json({ error: priceCheck.error });
    }
  }
  
  if (bid_increment !== undefined && bid_increment !== null) {
    const incrementCheck = validatePositiveNumber(bid_increment, '加价阶梯');
    if (!incrementCheck.valid) {
      return res.status(400).json({ error: incrementCheck.error });
    }
  }
  
  if (reserve_price !== undefined && reserve_price !== null && reserve_price !== '') {
    const reserveCheck = validatePositiveNumber(reserve_price, '保留价');
    if (!reserveCheck.valid) {
      return res.status(400).json({ error: reserveCheck.error });
    }
  }
  
  if (status !== undefined) {
    const statusCheck = validateStatus(status, VALID_ITEM_STATUSES, '拍品状态');
    if (!statusCheck.valid) {
      return res.status(400).json({ error: statusCheck.error });
    }
  }
  
  db.run(`UPDATE items SET item_no = COALESCE(?, item_no), name = COALESCE(?, name),
          description = COALESCE(?, description), starting_price = COALESCE(?, starting_price),
          reserve_price = COALESCE(?, reserve_price), bid_increment = COALESCE(?, bid_increment),
          status = COALESCE(?, status), image_url = COALESCE(?, image_url),
          updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [item_no, name, description, starting_price, reserve_price, bid_increment, status, image_url, req.params.id],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      if (this.changes === 0) return res.status(404).json({ error: '拍品不存在' });
      db.get('SELECT * FROM items WHERE id = ?', [req.params.id], (err, row) => {
        res.json(row);
      });
    }
  );
});

router.delete('/:id', (req, res) => {
  db.get('SELECT COUNT(*) as count FROM bids WHERE item_id = ?', [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (row.count > 0) {
      return res.status(400).json({ error: '该拍品已有出价记录，无法删除' });
    }
    db.run('DELETE FROM items WHERE id = ?', [req.params.id], function(err) {
      if (err) return res.status(500).json({ error: err.message });
      if (this.changes === 0) return res.status(404).json({ error: '拍品不存在' });
      res.json({ message: '拍品已删除' });
    });
  });
});

router.get('/:id/bids', (req, res) => {
  db.all(`SELECT b.*, bid.name as bidder_name, bid.phone 
          FROM bids b JOIN bidders bid ON b.bidder_id = bid.id 
          WHERE b.item_id = ? ORDER BY b.bid_time DESC`,
    [req.params.id],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    }
  );
});

router.get('/:id/deal', (req, res) => {
  db.get(`SELECT d.*, b.name as bidder_name, b.phone, b.id_card,
          i.name as item_name, i.item_no, a.name as auction_name
          FROM deals d JOIN bidders b ON d.bidder_id = b.id
          JOIN items i ON d.item_id = i.id
          JOIN auctions a ON d.auction_id = a.id
          WHERE d.item_id = ?`,
    [req.params.id],
    (err, row) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!row) return res.status(404).json({ error: '该拍品暂无成交记录' });
      res.json(row);
    }
  );
});

module.exports = router;
