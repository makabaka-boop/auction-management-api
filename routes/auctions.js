const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger, logManual } = require('../middleware/audit');
const { syncSettlement } = require('../middleware/settlement');
const { validatePagination, validateStatus, VALID_AUCTION_STATUSES } = require('../middleware/validator');

router.use(auditLogger('auctions'));

router.post('/', (req, res) => {
  const { name, session_no, start_time, end_time, location, description } = req.body;
  if (!name || !session_no) {
    return res.status(400).json({ error: '专场名称和专场编号为必填项' });
  }

  db.run(`INSERT INTO auctions (name, session_no, start_time, end_time, location, description) 
          VALUES (?, ?, ?, ?, ?, ?)`,
    [name, session_no, start_time, end_time, location, description],
    function(err) {
      if (err) {
        if (err.message.includes('UNIQUE constraint')) {
          return res.status(400).json({ error: '专场编号已存在' });
        }
        return res.status(500).json({ error: err.message });
      }
      res.status(201).json({ id: this.lastID, name, session_no, status: 'pending' });
    }
  );
});

router.get('/', validatePagination, (req, res) => {
  const { page, limit, status } = req.query;

  const statusErr = validateStatus(status, VALID_AUCTION_STATUSES, 'status');
  if (statusErr) return res.status(400).json({ error: statusErr });

  const offset = (page - 1) * limit;
  
  let query = 'SELECT * FROM auctions';
  let params = [];
  if (status) {
    query += ' WHERE status = ?';
    params.push(status);
  }
  query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
  params.push(parseInt(limit), offset);

  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    db.get('SELECT COUNT(*) as total FROM auctions' + (status ? ' WHERE status = ?' : ''), 
      status ? [status] : [], 
      (err, count) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ data: rows, total: count.total, page, limit });
      }
    );
  });
});

router.get('/:id', (req, res) => {
  db.get('SELECT * FROM auctions WHERE id = ?', [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: '拍卖专场不存在' });
    res.json(row);
  });
});

router.put('/:id', (req, res) => {
  const { name, session_no, start_time, end_time, location, description, status } = req.body;

  const statusErr = validateStatus(status, VALID_AUCTION_STATUSES, 'status');
  if (statusErr) return res.status(400).json({ error: statusErr });

  if (status) {
    db.get('SELECT status FROM auctions WHERE id = ?', [req.params.id], (err, auction) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!auction) return res.status(404).json({ error: '拍卖专场不存在' });
      if (auction.status === 'ended' && status !== 'ended') {
        return res.status(400).json({ error: '已结束的拍卖不能更改状态' });
      }
      doUpdate();
    });
  } else {
    doUpdate();
  }

  function doUpdate() {
    db.run(`UPDATE auctions SET name = COALESCE(?, name), session_no = COALESCE(?, session_no),
            start_time = COALESCE(?, start_time), end_time = COALESCE(?, end_time),
            location = COALESCE(?, location), description = COALESCE(?, description),
            status = COALESCE(?, status), updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [name, session_no, start_time, end_time, location, description, status, req.params.id],
      function(err) {
        if (err) {
          if (err.message.includes('UNIQUE constraint')) {
            return res.status(400).json({ error: '专场编号已存在' });
          }
          return res.status(500).json({ error: err.message });
        }
        if (this.changes === 0) return res.status(404).json({ error: '拍卖专场不存在' });
        db.get('SELECT * FROM auctions WHERE id = ?', [req.params.id], (err, row) => {
          res.json(row);
        });
      }
    );
  }
});

router.delete('/:id', (req, res) => {
  db.get('SELECT COUNT(*) as count FROM items WHERE auction_id = ?', [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (row.count > 0) {
      return res.status(400).json({ error: '该专场下还有拍品，无法删除' });
    }
    db.run('DELETE FROM auctions WHERE id = ?', [req.params.id], function(err) {
      if (err) return res.status(500).json({ error: err.message });
      if (this.changes === 0) return res.status(404).json({ error: '拍卖专场不存在' });
      res.json({ message: '拍卖专场已删除' });
    });
  });
});

router.post('/:id/items', (req, res) => {
  const { item_no, name, description, starting_price, reserve_price, bid_increment, image_url } = req.body;
  const auction_id = req.params.id;

  if (!item_no || !name || starting_price === undefined || starting_price === null || 
      bid_increment === undefined || bid_increment === null) {
    return res.status(400).json({ error: '拍品编号、名称、起拍价和加价阶梯为必填项' });
  }

  const startPriceNum = Number(starting_price);
  const incrementNum = Number(bid_increment);
  if (isNaN(startPriceNum) || !isFinite(startPriceNum) || startPriceNum <= 0) {
    return res.status(400).json({ error: '起拍价必须是有效的正数' });
  }
  if (isNaN(incrementNum) || !isFinite(incrementNum) || incrementNum <= 0) {
    return res.status(400).json({ error: '加价阶梯必须是有效的正数' });
  }
  const reservePriceNum = reserve_price !== undefined && reserve_price !== null ? Number(reserve_price) : null;
  if (reservePriceNum !== null && (isNaN(reservePriceNum) || !isFinite(reservePriceNum) || reservePriceNum <= 0)) {
    return res.status(400).json({ error: '保留价必须是有效的正数' });
  }
  if (reservePriceNum !== null && reservePriceNum < startPriceNum) {
    return res.status(400).json({ error: '保留价不能低于起拍价' });
  }

  db.get('SELECT * FROM auctions WHERE id = ?', [auction_id], (err, auction) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!auction) return res.status(404).json({ error: '拍卖专场不存在' });
    if (auction.status === 'ended') return res.status(400).json({ error: '拍卖已结束，无法添加拍品' });

    db.run(`INSERT INTO items (auction_id, item_no, name, description, starting_price, 
            reserve_price, current_price, bid_increment, image_url) 
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [auction_id, item_no, name, description, startPriceNum, 
       reservePriceNum, startPriceNum, incrementNum, image_url],
      function(err) {
        if (err) return res.status(500).json({ error: err.message });
        res.status(201).json({ 
          id: this.lastID, auction_id, item_no, name, starting_price: startPriceNum, 
          bid_increment: incrementNum, status: 'pending' 
        });
      }
    );
  });
});

router.get('/:id/items', (req, res) => {
  db.all('SELECT * FROM items WHERE auction_id = ? ORDER BY item_no', [req.params.id], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

router.post('/:id/end', (req, res) => {
  const auction_id = req.params.id;

  db.get('SELECT * FROM auctions WHERE id = ?', [auction_id], (err, auction) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!auction) return res.status(404).json({ error: '拍卖专场不存在' });
    if (auction.status === 'ended') return res.status(400).json({ error: '拍卖已结束' });

    db.all(`SELECT i.*,
            (SELECT bidder_id FROM bids WHERE item_id = i.id AND is_valid = 1 ORDER BY bid_price DESC LIMIT 1) as winner_id,
            (SELECT bid_price FROM bids WHERE item_id = i.id AND is_valid = 1 ORDER BY bid_price DESC LIMIT 1) as final_price
            FROM items i WHERE i.auction_id = ?`,
      [auction_id],
      (err, items) => {
        if (err) return res.status(500).json({ error: err.message });

        db.serialize(() => {
          db.run('BEGIN TRANSACTION');

          db.run('UPDATE auctions SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', ['ended', auction_id], function(err) {
            if (err) {
              db.run('ROLLBACK');
              return res.status(500).json({ error: err.message });
            }

            if (items.length === 0) {
              db.run('COMMIT', (err) => {
                if (err) {
                  db.run('ROLLBACK');
                  return res.status(500).json({ error: err.message });
                }
                logManual('end_auction', 'auctions', { auction_id, items_count: 0 });
                return res.json({ message: '拍卖已结束，无成交拍品' });
              });
              return;
            }

            let index = 0;

            function processNext() {
              if (index >= items.length) {
                db.run('COMMIT', (err) => {
                  if (err) {
                    db.run('ROLLBACK');
                    return res.status(500).json({ error: err.message });
                  }
                  logManual('end_auction', 'auctions', { auction_id, items_count: items.length });
                  syncSettlement(auction_id, (syncErr) => {
                    if (syncErr) console.error('Sync settlement error:', syncErr.message);
                  });
                  res.json({ message: '拍卖已结束，成交记录已生成', items_count: items.length });
                });
                return;
              }

              const item = items[index];
              const effectiveReserve = item.reserve_price != null ? item.reserve_price : item.starting_price;

              if (item.winner_id && item.final_price >= effectiveReserve) {
                db.run(`INSERT OR REPLACE INTO deals (item_id, bidder_id, auction_id, deal_price, status)
                        VALUES (?, ?, ?, ?, ?)`,
                  [item.id, item.winner_id, auction_id, item.final_price, 'success'],
                  function(err) {
                    if (err) {
                      db.run('ROLLBACK');
                      return res.status(500).json({ error: '生成成交记录失败: ' + err.message });
                    }

                    db.run('UPDATE items SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                      ['sold', item.id], function(err) {
                        if (err) {
                          db.run('ROLLBACK');
                          return res.status(500).json({ error: '更新拍品状态失败: ' + err.message });
                        }
                        index++;
                        processNext();
                      }
                    );
                  }
                );
              } else {
                db.run('UPDATE items SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                  ['unsold', item.id], function(err) {
                    if (err) {
                      db.run('ROLLBACK');
                      return res.status(500).json({ error: '更新拍品状态失败: ' + err.message });
                    }
                    index++;
                    processNext();
                  }
                );
              }
            }

            processNext();
          });
        });
      }
    );
  });
});

router.get('/:id/deposits', (req, res) => {
  db.all(`SELECT d.*, b.name as bidder_name, b.phone 
          FROM deposits d JOIN bidders b ON d.bidder_id = b.id 
          WHERE d.auction_id = ? ORDER BY d.created_at DESC`,
    [req.params.id],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    }
  );
});

router.get('/:id/bids', (req, res) => {
  db.all(`SELECT b.*, i.name as item_name, i.item_no, bid.name as bidder_name, bid.phone 
          FROM bids b JOIN items i ON b.item_id = i.id 
          JOIN bidders bid ON b.bidder_id = bid.id 
          WHERE b.auction_id = ? ORDER BY b.bid_time DESC`,
    [req.params.id],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    }
  );
});

module.exports = router;
