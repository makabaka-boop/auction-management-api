const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger, logManual } = require('../middleware/audit');
const { syncSettlement } = require('../middleware/settlement');
const { validatePagination, validateStatus, VALID_DEAL_STATUSES, VALID_PAYMENT_STATUSES } = require('../middleware/validator');

router.use(auditLogger('deals'));

router.get('/', validatePagination, (req, res) => {
  const { page, limit, auction_id, bidder_id, is_default, status } = req.query;

  const statusErr = validateStatus(status, VALID_DEAL_STATUSES, 'status');
  if (statusErr) return res.status(400).json({ error: statusErr });

  const offset = (page - 1) * limit;
  
  let query = `SELECT d.*, b.name as bidder_name, b.phone, b.id_card,
               i.name as item_name, i.item_no, i.starting_price,
               a.name as auction_name, a.session_no
               FROM deals d JOIN bidders b ON d.bidder_id = b.id
               JOIN items i ON d.item_id = i.id
               JOIN auctions a ON d.auction_id = a.id`;
  let params = [];
  let conditions = [];
  
  if (auction_id) {
    conditions.push('d.auction_id = ?');
    params.push(auction_id);
  }
  if (bidder_id) {
    conditions.push('d.bidder_id = ?');
    params.push(bidder_id);
  }
  if (is_default !== undefined) {
    conditions.push('d.is_default = ?');
    params.push(is_default === 'true' || is_default === '1' ? 1 : 0);
  }
  if (status) {
    conditions.push('d.status = ?');
    params.push(status);
  }
  
  if (conditions.length > 0) {
    query += ' WHERE ' + conditions.join(' AND ');
  }
  query += ' ORDER BY d.created_at DESC LIMIT ? OFFSET ?';
  params.push(parseInt(limit), offset);

  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    
    let countQuery = 'SELECT COUNT(*) as total FROM deals d';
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

  db.get('SELECT * FROM deals WHERE id = ?', [req.params.id], (err, deal) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!deal) return res.status(404).json({ error: '成交记录不存在' });

    db.serialize(() => {
      db.run('BEGIN TRANSACTION');

      db.run(`UPDATE deals SET payment_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [payment_status, req.params.id],
        function(err) {
          if (err) {
            db.run('ROLLBACK');
            return res.status(500).json({ error: err.message });
          }

          if (payment_status === 'paid') {
            db.run(`UPDATE deals SET deposit_status = 'released', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
              [req.params.id], function(err) {
                if (err) {
                  db.run('ROLLBACK');
                  return res.status(500).json({ error: err.message });
                }

                db.run(`UPDATE deposits SET status = 'released', updated_at = CURRENT_TIMESTAMP
                        WHERE bidder_id = ? AND auction_id = ? AND status = 'paid'`,
                  [deal.bidder_id, deal.auction_id], function(err) {
                    if (err) {
                      db.run('ROLLBACK');
                      return res.status(500).json({ error: err.message });
                    }
                    db.run('COMMIT', (err) => {
                      if (err) {
                        db.run('ROLLBACK');
                        return res.status(500).json({ error: err.message });
                      }
                      logManual('update_payment', 'deals', { deal_id: req.params.id, payment_status });
                      syncSettlement(deal.auction_id, (syncErr) => {
                        if (syncErr) console.error('Sync settlement error:', syncErr.message);
                      });
                      db.get('SELECT * FROM deals WHERE id = ?', [req.params.id], (err, row) => {
                        res.json(row);
                      });
                    });
                  }
                );
              }
            );
          } else {
            db.run('COMMIT', (err) => {
              if (err) {
                db.run('ROLLBACK');
                return res.status(500).json({ error: err.message });
              }
              logManual('update_payment', 'deals', { deal_id: req.params.id, payment_status });
              syncSettlement(deal.auction_id, (syncErr) => {
                if (syncErr) console.error('Sync settlement error:', syncErr.message);
              });
              db.get('SELECT * FROM deals WHERE id = ?', [req.params.id], (err, row) => {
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
          db.run('COMMIT', (err) => {
            if (err) {
              db.run('ROLLBACK');
              return res.status(500).json({ error: err.message });
            }
            logManual('release_deposits', 'auctions', { auction_id, released_count: this.changes });
            syncSettlement(auction_id, (syncErr) => {
              if (syncErr) console.error('Sync settlement error:', syncErr.message);
            });
            res.json({ message: '保证金释放完成', released_count: this.changes });
          });
        });
      });
    });
  });


module.exports = router;
