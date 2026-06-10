const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger } = require('../middleware/audit');

router.use(auditLogger('bids'));

router.post('/', (req, res) => {
  const { item_id, bidder_id, bid_price } = req.body;
  if (!item_id || !bidder_id || bid_price === undefined || bid_price === null) {
    return res.status(400).json({ error: '拍品ID、竞买人ID和出价金额为必填项' });
  }
  const bidPriceNum = Number(bid_price);
  if (isNaN(bidPriceNum) || !isFinite(bidPriceNum) || bidPriceNum <= 0) {
    return res.status(400).json({ error: '出价金额必须是有效的正数' });
  }

  db.serialize(() => {
    db.run('BEGIN TRANSACTION');

    db.get('SELECT * FROM items WHERE id = ?', [item_id], (err, item) => {
      if (err) {
        db.run('ROLLBACK');
        return res.status(500).json({ error: err.message });
      }
      if (!item) {
        db.run('ROLLBACK');
        return res.status(404).json({ error: '拍品不存在' });
      }
      if (item.status === 'sold' || item.status === 'unsold') {
        db.run('ROLLBACK');
        return res.status(400).json({ error: '该拍品拍卖已结束' });
      }

      db.get('SELECT * FROM auctions WHERE id = ?', [item.auction_id], (err, auction) => {
        if (err) {
          db.run('ROLLBACK');
          return res.status(500).json({ error: err.message });
        }
        if (!auction || auction.status === 'ended') {
          db.run('ROLLBACK');
          return res.status(400).json({ error: '该拍卖专场已结束' });
        }

        db.get('SELECT * FROM deposits WHERE bidder_id = ? AND auction_id = ? AND status = ?',
          [bidder_id, item.auction_id, 'paid'],
          (err, deposit) => {
            if (err) {
              db.run('ROLLBACK');
              return res.status(500).json({ error: err.message });
            }
            if (!deposit) {
              db.run('ROLLBACK');
              return res.status(400).json({ error: '该竞买人未在本场缴纳保证金，不能出价' });
            }

            const current_price = item.current_price || item.starting_price;
            const min_next_price = current_price + item.bid_increment;

            if (bidPriceNum < min_next_price) {
              db.run('ROLLBACK');
              return res.status(400).json({ 
                error: `出价必须满足加价阶梯，最低出价为 ${min_next_price}`,
                current_price,
                bid_increment: item.bid_increment,
                min_next_price
              });
            }

            db.get('SELECT name FROM bidders WHERE id = ?', [bidder_id], (err, bidder) => {
              if (err) {
                db.run('ROLLBACK');
                return res.status(500).json({ error: err.message });
              }
              if (!bidder) {
                db.run('ROLLBACK');
                return res.status(404).json({ error: '竞买人不存在' });
              }

              db.run(`INSERT INTO bids (item_id, bidder_id, auction_id, bid_price, bidder_name, is_valid)
                      VALUES (?, ?, ?, ?, ?, ?)`,
                [item_id, bidder_id, item.auction_id, bidPriceNum, bidder.name, 1],
                function(err) {
                  if (err) {
                    db.run('ROLLBACK');
                    return res.status(500).json({ error: err.message });
                  }

                  db.run('UPDATE items SET current_price = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                    [bidPriceNum, 'bidding', item_id],
                    function(err) {
                      if (err) {
                        db.run('ROLLBACK');
                        return res.status(500).json({ error: err.message });
                      }

                      db.run('COMMIT', (err) => {
                        if (err) {
                          db.run('ROLLBACK');
                          return res.status(500).json({ error: err.message });
                        }
                        res.status(201).json({
                          id: this.lastID,
                          item_id,
                          bidder_id,
                          bidder_name: bidder.name,
                          bid_price: bidPriceNum,
                          current_price: bidPriceNum,
                          message: '出价成功'
                        });
                      });
                    }
                  );
                }
              );
            });
          }
        );
      });
    });
  });
});

router.get('/', (req, res) => {
  const { page = 1, limit = 20, item_id, bidder_id, auction_id, is_valid } = req.query;
  const offset = (page - 1) * limit;
  
  let query = `SELECT b.*, i.name as item_name, i.item_no, 
               bid.name as bidder_name, bid.phone, a.name as auction_name
               FROM bids b JOIN items i ON b.item_id = i.id
               JOIN bidders bid ON b.bidder_id = bid.id
               JOIN auctions a ON b.auction_id = a.id`;
  let params = [];
  let conditions = [];
  
  if (item_id) {
    conditions.push('b.item_id = ?');
    params.push(item_id);
  }
  if (bidder_id) {
    conditions.push('b.bidder_id = ?');
    params.push(bidder_id);
  }
  if (auction_id) {
    conditions.push('b.auction_id = ?');
    params.push(auction_id);
  }
  if (is_valid !== undefined) {
    conditions.push('b.is_valid = ?');
    params.push(is_valid === 'true' || is_valid === '1' ? 1 : 0);
  }
  
  if (conditions.length > 0) {
    query += ' WHERE ' + conditions.join(' AND ');
  }
  query += ' ORDER BY b.bid_time DESC LIMIT ? OFFSET ?';
  params.push(parseInt(limit), offset);

  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    
    let countQuery = 'SELECT COUNT(*) as total FROM bids b';
    if (conditions.length > 0) {
      countQuery += ' WHERE ' + conditions.join(' AND ');
    }
    db.get(countQuery, params.slice(0, -2), (err, count) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ data: rows, total: count.total, page: parseInt(page), limit: parseInt(limit) });
    });
  });
});

router.get('/:id', (req, res) => {
  db.get(`SELECT b.*, i.name as item_name, i.item_no, 
          bid.name as bidder_name, bid.phone, a.name as auction_name
          FROM bids b JOIN items i ON b.item_id = i.id
          JOIN bidders bid ON b.bidder_id = bid.id
          JOIN auctions a ON b.auction_id = a.id
          WHERE b.id = ?`,
    [req.params.id],
    (err, row) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!row) return res.status(404).json({ error: '出价记录不存在' });
      res.json(row);
    }
  );
});

router.put('/:id/invalid', (req, res) => {
  const { reason } = req.body;
  if (!reason) {
    return res.status(400).json({ error: '作废旧因为必填项' });
  }

  db.get('SELECT * FROM bids WHERE id = ?', [req.params.id], (err, bid) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!bid) return res.status(404).json({ error: '出价记录不存在' });
    if (bid.is_valid === 0) return res.status(400).json({ error: '该出价已作废' });

    db.serialize(() => {
      db.run('BEGIN TRANSACTION');

      db.run('UPDATE bids SET is_valid = 0, invalid_reason = ? WHERE id = ?',
        [reason, req.params.id],
        function(err) {
          if (err) {
            db.run('ROLLBACK');
            return res.status(500).json({ error: err.message });
          }

          db.get(`SELECT MAX(bid_price) as max_price FROM bids 
                  WHERE item_id = ? AND is_valid = 1`,
            [bid.item_id],
            (err, result) => {
              if (err) {
                db.run('ROLLBACK');
                return res.status(500).json({ error: err.message });
              }

              const new_current_price = result.max_price || 0;
              db.run('UPDATE items SET current_price = ? WHERE id = ?',
                [new_current_price, bid.item_id],
                function(err) {
                  if (err) {
                    db.run('ROLLBACK');
                    return res.status(500).json({ error: err.message });
                  }
                  db.run('COMMIT', (err) => {
                    if (err) {
                      db.run('ROLLBACK');
                      return res.status(500).json({ error: err.message });
                    }
                    res.json({ 
                      message: '出价已作废', 
                      id: req.params.id, 
                      new_current_price 
                    });
                  });
                }
              );
            }
          );
        }
      );
    });
  });
});

module.exports = router;
