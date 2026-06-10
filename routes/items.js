const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger } = require('../middleware/audit');

const VALID_ITEM_STATUS = ['pending', 'bidding', 'sold', 'unsold'];

router.use(auditLogger('items'));

router.get('/', (req, res) => {
  const { auction_id, status } = req.query;
  const pageNum = parseInt(req.query.page, 10);
  const limitNum = parseInt(req.query.limit, 10);
  const page = Number.isFinite(pageNum) && pageNum > 0 ? pageNum : 1;
  const limit = Number.isFinite(limitNum) && limitNum > 0 && limitNum <= 200 ? limitNum : 20;
  const offset = (page - 1) * limit;
  
  if (status && !VALID_ITEM_STATUS.includes(status)) {
    return res.status(400).json({ error: '无效的拍品状态' });
  }
  
  let query = 'SELECT * FROM items';
  let params = [];
  let conditions = [];
  
  if (auction_id) {
    conditions.push('auction_id = ?');
    params.push(auction_id);
  }
  if (status) {
    conditions.push('status = ?');
    params.push(status);
  }
  
  if (conditions.length > 0) {
    query += ' WHERE ' + conditions.join(' AND ');
  }
  query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
  params.push(limit, offset);

  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    
    let countQuery = 'SELECT COUNT(*) as total FROM items';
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
  db.get('SELECT * FROM items WHERE id = ?', [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: '拍品不存在' });
    res.json(row);
  });
});

router.put('/:id', (req, res) => {
  const { item_no, name, description, starting_price, reserve_price, bid_increment, status, image_url } = req.body;

  if (status !== undefined && !VALID_ITEM_STATUS.includes(status)) {
    return res.status(400).json({ error: '无效的拍品状态' });
  }

  let startingPriceNum = null;
  if (starting_price !== undefined && starting_price !== null) {
    startingPriceNum = Number(starting_price);
    if (isNaN(startingPriceNum) || !isFinite(startingPriceNum) || startingPriceNum <= 0) {
      return res.status(400).json({ error: '起拍价必须是有效的正数' });
    }
  }

  let incrementNum = null;
  if (bid_increment !== undefined && bid_increment !== null) {
    incrementNum = Number(bid_increment);
    if (isNaN(incrementNum) || !isFinite(incrementNum) || incrementNum <= 0) {
      return res.status(400).json({ error: '加价阶梯必须是有效的正数' });
    }
  }

  let reservePriceNum = null;
  if (reserve_price !== undefined && reserve_price !== null) {
    reservePriceNum = Number(reserve_price);
    if (isNaN(reservePriceNum) || !isFinite(reservePriceNum) || reservePriceNum <= 0) {
      return res.status(400).json({ error: '保留价必须是有效的正数' });
    }
  }

  // Prevent destructive price/increment changes once bidding has started
  db.get('SELECT * FROM items WHERE id = ?', [req.params.id], (err, item) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!item) return res.status(404).json({ error: '拍品不存在' });
    if ((startingPriceNum !== null || incrementNum !== null) &&
        ['bidding', 'sold', 'unsold'].includes(item.status)) {
      return res.status(400).json({ error: '该拍品已开始拍卖或已结束，不能修改起拍价或加价阶梯' });
    }

    db.run(`UPDATE items SET item_no = COALESCE(?, item_no), name = COALESCE(?, name),
            description = COALESCE(?, description), starting_price = COALESCE(?, starting_price),
            reserve_price = COALESCE(?, reserve_price), bid_increment = COALESCE(?, bid_increment),
            status = COALESCE(?, status), image_url = COALESCE(?, image_url),
            updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [item_no, name, description, startingPriceNum, reservePriceNum, incrementNum, status, image_url, req.params.id],
      function(err) {
        if (err) return res.status(500).json({ error: err.message });
        if (this.changes === 0) return res.status(404).json({ error: '拍品不存在' });
        db.get('SELECT * FROM items WHERE id = ?', [req.params.id], (err, row) => {
          if (err) return res.status(500).json({ error: err.message });
          res.json(row);
        });
      }
    );
  });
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
