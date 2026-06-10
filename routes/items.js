const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger } = require('../middleware/audit');
const { 
  validatePagination, 
  validatePositiveNumber, 
  validateNonNegativeNumber,
  validateStatus, 
  ITEM_STATUSES
} = require('../utils');

router.use(auditLogger('items'));

router.get('/', (req, res) => {
  const { page = 1, limit = 20, auction_id, status } = req.query;
  
  const pagination = validatePagination(page, limit);
  if (!pagination.valid) {
    return res.status(400).json({ error: pagination.error });
  }

  if (auction_id !== undefined && isNaN(parseInt(auction_id))) {
    return res.status(400).json({ error: 'auction_id必须是有效数字' });
  }
  if (status !== undefined) {
    const v = validateStatus(status, ITEM_STATUSES, '拍品状态');
    if (!v.valid) return res.status(400).json({ error: v.error });
  }
  
  let query = 'SELECT * FROM items';
  let params = [];
  let conditions = [];
  
  if (auction_id) {
    conditions.push('auction_id = ?');
    params.push(parseInt(auction_id));
  }
  if (status) {
    conditions.push('status = ?');
    params.push(status);
  }
  
  if (conditions.length > 0) {
    query += ' WHERE ' + conditions.join(' AND ');
  }
  query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
  params.push(pagination.limit, pagination.offset);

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

router.put('/:id', async (req, res) => {
  const { item_no, name, description, starting_price, reserve_price, bid_increment, status, image_url, auction_id } = req.body;

  if (status !== undefined) {
    const v = validateStatus(status, ITEM_STATUSES, '拍品状态');
    if (!v.valid) return res.status(400).json({ error: v.error });
  }

  let validatedStartingPrice, validatedReservePrice, validatedBidIncrement, validatedAuctionId;

  if (starting_price !== undefined) {
    const v = validatePositiveNumber(starting_price, '起拍价');
    if (!v.valid) return res.status(400).json({ error: v.error });
    validatedStartingPrice = v.value;
  }

  if (bid_increment !== undefined) {
    const v = validatePositiveNumber(bid_increment, '加价阶梯');
    if (!v.valid) return res.status(400).json({ error: v.error });
    validatedBidIncrement = v.value;
  }

  if (reserve_price !== undefined && reserve_price !== null) {
    const v = validatePositiveNumber(reserve_price, '保留价');
    if (!v.valid) return res.status(400).json({ error: v.error });
    validatedReservePrice = v.value;
  } else if (reserve_price === null) {
    validatedReservePrice = null;
  }

  if (auction_id !== undefined) {
    if (isNaN(parseInt(auction_id))) {
      return res.status(400).json({ error: 'auction_id必须是有效数字' });
    }
    validatedAuctionId = parseInt(auction_id);
    
    const auction = await new Promise((resolve, reject) => {
      db.get('SELECT * FROM auctions WHERE id = ?', [validatedAuctionId], (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    });
    if (!auction) {
      return res.status(400).json({ error: '指定的拍卖专场不存在' });
    }
  }

  db.run(`UPDATE items SET item_no = COALESCE(?, item_no), name = COALESCE(?, name),
          description = COALESCE(?, description), 
          starting_price = COALESCE(?, starting_price),
          reserve_price = COALESCE(?, reserve_price), 
          bid_increment = COALESCE(?, bid_increment),
          status = COALESCE(?, status), 
          image_url = COALESCE(?, image_url),
          auction_id = COALESCE(?, auction_id),
          updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [item_no, name, description, validatedStartingPrice, validatedReservePrice, 
     validatedBidIncrement, status, image_url, validatedAuctionId, req.params.id],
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
