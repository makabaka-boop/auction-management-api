const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger, logManual } = require('../middleware/audit');
const { syncSettlement } = require('../middleware/settlement');
const { validatePagination, validateStatus, VALID_DEAL_STATUSES, VALID_PAYMENT_STATUSES } = require('../utils/validator');

router.use(auditLogger('deals'));

router.get('/', (req, res) => {
  const { page = 1, limit = 20, auction_id, bidder_id, is_default, status } = req.query;
  
  const pagination = validatePagination(page, limit);
  if (!pagination.valid) {
    return res.status(400).json({ error: pagination.error });
  }
  
  const statusCheck = validateStatus(status, VALID_DEAL_STATUSES, '成交状态');
  if (!statusCheck.valid) {
    return res.status(400).json({ error: statusCheck.error });
  }

  const offset = (pagination.page - 1) * pagination.limit;
  
  let query = `SELECT d.*, b.name as bidder_name, b.phone, b.id_card,
               i.name as item_name, i.item_no, i.starting_price,
               a.name as auction_name, a.session_no
               FROM deals d JOIN bidders b ON d.bidder_id = b.id
               JOIN items i ON d.item_id = i.id
               JOIN auctions a ON d.auction_id = a.id`;
  let params = [];
  let conditions = [];
  
  if (auction_id) {
    const auctionIdNum = Number(auction_id);
    if (isNaN(auctionIdNum) || auctionIdNum <= 0) {
      return res.status(400).json({ error: 'auction_id 必须是有效的正整数' });
    }
    conditions.push('d.auction_id = ?');
    params.push(auctionIdNum);
  }
  if (bidder_id) {
    const bidderIdNum = Number(bidder_id);
    if (isNaN(bidderIdNum) || bidderIdNum <= 0) {
      return res.status(400).json({ error: 'bidder_id 必须是有效的正整数' });
    }
    conditions.push('d.bidder_id = ?');
    params.push(bidderIdNum);
  }
  if (is_default !== undefined) {
    conditions.push('d.is_default = ?');
    params.push(is_default === 'true' || is_default === '1' ? 1 : 0);
  }
  if (statusCheck.value) {
    conditions.push('d.status = ?');
    params.push(statusCheck.value);
  }
  
  if (conditions.length > 0) {
    query += ' WHERE ' + conditions.join(' AND ');
  }
  query += ' ORDER BY d.created_at DESC LIMIT ? OFFSET ?';
  params.push(pagination.limit, offset);

  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    
    let countQuery = 'SELECT COUNT(*) as total FROM deals d';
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
  db.get(`SELECT d.*, b.name as bidder_name, b.phone, b.id_card,
          i.name as item_name, i.item_no, i.starting_price,
          a.name as auction_name, a.session_no
          FROM deals d JOIN bidders b ON d.bidder_id = b.id
          JOIN items i ON d.item_id = i.id
          JOIN auctions a ON d.auction_id = a.id
          WHERE d.id = ?`,
    [req.params.id],
    (err, row) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!row) return res.status(404).json({ error: '成交记录不存在' });
      res.json(row);
    }
  );
});

router.put('/:id/payment', (req, res) => {
  const { payment_status } = req.body;
  if (!payment_status) {
    return res.status(400).json({ error: '付款状态为必填项' });
  }
  if (!['unpaid', 'paid', 'partial'].includes(payment_status)) {
    return res.status(400).json({ error: '无效的付款状态' });
  }

  db.serialize(() => {
    db.run('BEGIN TRANSACTION');

    db.get('SELECT * FROM deals WHERE id = ?', [req.params.id], (err, deal) => {
      if (err) {
        db.run('ROLLBACK');
        return res.status(500).json({ error: err.message });
      }
      if (!deal) {
        db.run('ROLLBACK');
        return res.status(404).json({ error: '成交记录不存在' });
      }

      db.run(`UPDATE deals SET payment_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [payment_status, req.params.id],
        function(err) {
          if (err) {
            db.run('ROLLBACK');
            return res.status(500).json({ error: err.message });
          }
          
          if (payment_status === 'paid') {
            db.run(`UPDATE deals SET deposit_status = 'released', updated_at = CURRENT_TIMESTAMP WHERE id = ?`, 
              [req.params.id],
              function(err) {
                if (err) {
                  db.run('ROLLBACK');
                  return res.status(500).json({ error: err.message });
                }
                db.run(`UPDATE deposits SET status = 'refunded', refund_time = CURRENT_TIMESTAMP, 
                        updated_at = CURRENT_TIMESTAMP 
                        WHERE bidder_id = ? AND auction_id = ? AND status = 'paid'`,
                  [deal.bidder_id, deal.auction_id],
                  function(err) {
                    if (err) {
                      db.run('ROLLBACK');
                      return res.status(500).json({ error: err.message });
                    }
                    finalizeResponse();
                  }
                );
              }
            );
          } else {
            finalizeResponse();
          }

          function finalizeResponse() {
            db.run('COMMIT', (commitErr) => {
              if (commitErr) {
                db.run('ROLLBACK');
                return res.status(500).json({ error: commitErr.message });
              }
              logManual('update_payment', 'deals', { deal_id: req.params.id, payment_status });
              syncSettlement(deal.auction_id, (syncErr) => {
                if (syncErr) console.error('Sync settlement error:', syncErr.message);
              });
              
              db.get('SELECT * FROM deals WHERE id = ?', [req.params.id], (err, row) => {
                if (err) {
                  return res.status(500).json({ error: err.message });
                }
                res.json(row);
              });
            });
          }
        }
      );
    });
  });
});

router.post('/:id/default', (req, res) => {
  const { reason } = req.body;
  if (!reason) {
    return res.status(400).json({ error: '违约原因为必填项' });
  }

  db.serialize(() => {
    db.run('BEGIN TRANSACTION');

    db.get('SELECT * FROM deals WHERE id = ?', [req.params.id], (err, deal) => {
      if (err) {
        db.run('ROLLBACK');
        return res.status(500).json({ error: err.message });
      }
      if (!deal) {
        db.run('ROLLBACK');
        return res.status(404).json({ error: '成交记录不存在' });
      }
      if (deal.is_default === 1) {
        db.run('ROLLBACK');
        return res.status(400).json({ error: '该成交记录已标记为违约' });
      }

      db.run(`UPDATE deals SET is_default = 1, default_reason = ?, deposit_status = 'deducted',
              updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [reason, req.params.id],
        function(err) {
          if (err) {
            db.run('ROLLBACK');
            return res.status(500).json({ error: err.message });
          }

          db.run(`UPDATE deposits SET status = 'deducted', remark = ?, updated_at = CURRENT_TIMESTAMP
                  WHERE bidder_id = ? AND auction_id = ? AND status = 'paid'`,
            [reason, deal.bidder_id, deal.auction_id],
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
                logManual('mark_default', 'deals', { deal_id: req.params.id, reason });
                syncSettlement(deal.auction_id, (syncErr) => {
                  if (syncErr) console.error('Sync settlement error:', syncErr.message);
                });
                res.json({ message: '已标记为违约，保证金已扣除', id: req.params.id });
              });
            }
          );
        }
      );
    });
  });
});

router.post('/release-deposits/:auction_id', (req, res) => {
  const { auction_id } = req.params;
  const { exclude_winners = true } = req.body;

  db.get('SELECT * FROM auctions WHERE id = ?', [auction_id], (err, auction) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!auction) return res.status(404).json({ error: '拍卖专场不存在' });
    if (auction.status !== 'ended') {
      return res.status(400).json({ error: '拍卖未结束，不能释放保证金' });
    }

    db.serialize(() => {
      db.run('BEGIN TRANSACTION');

      let query = `UPDATE deposits SET status = 'refunded', refund_time = CURRENT_TIMESTAMP,
                   updated_at = CURRENT_TIMESTAMP WHERE auction_id = ? AND status = 'paid'`;
      let params = [auction_id];

      if (exclude_winners) {
        query += ` AND bidder_id NOT IN (SELECT bidder_id FROM deals WHERE auction_id = ? AND is_default = 0)`;
        params.push(auction_id);
      } else {
        query += ` AND bidder_id NOT IN (SELECT bidder_id FROM deals WHERE auction_id = ? AND is_default = 0 AND payment_status != 'paid')`;
        params.push(auction_id);
      }

      db.run(query, params, function(err) {
        if (err) {
          db.run('ROLLBACK');
          return res.status(500).json({ error: err.message });
        }
        const releasedCount = this.changes;
        db.run('COMMIT', (commitErr) => {
          if (commitErr) {
            db.run('ROLLBACK');
            return res.status(500).json({ error: commitErr.message });
          }
          logManual('release_deposits', 'auctions', { auction_id, released_count: releasedCount });
          syncSettlement(auction_id, (syncErr) => {
            if (syncErr) console.error('Sync settlement error:', syncErr.message);
          });
          res.json({ message: '保证金释放完成', released_count: releasedCount });
        });
      });
    });
  });
});


module.exports = router;
