const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger } = require('../middleware/audit');
const { syncSettlement } = require('../middleware/settlement');
const { validatePagination, validateStatus, VALID_DEPOSIT_STATUSES, validatePositiveNumber } = require('../utils/validator');

router.use(auditLogger('deposits'));

router.post('/', (req, res) => {
  const { bidder_id, auction_id, amount, payment_method, transaction_no, remark } = req.body;
  if (!bidder_id || !auction_id || amount === undefined || amount === null) {
    return res.status(400).json({ error: '竞买人ID、专场ID和保证金金额为必填项' });
  }
  const amountNum = Number(amount);
  if (isNaN(amountNum) || !isFinite(amountNum) || amountNum <= 0) {
    return res.status(400).json({ error: '保证金金额必须是有效的正数' });
  }

  db.get('SELECT * FROM bidders WHERE id = ?', [bidder_id], (err, bidder) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!bidder) return res.status(404).json({ error: '竞买人不存在' });
    if (bidder.status !== 'active') return res.status(400).json({ error: '竞买人状态异常' });

    db.get('SELECT * FROM auctions WHERE id = ?', [auction_id], (err, auction) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!auction) return res.status(404).json({ error: '拍卖专场不存在' });
      if (auction.status === 'ended') return res.status(400).json({ error: '拍卖已结束，无法缴纳保证金' });

      db.run(`INSERT INTO deposits (bidder_id, auction_id, amount, payment_method, transaction_no, remark, status) 
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [bidder_id, auction_id, amountNum, payment_method, transaction_no, remark, 'paid'],
        function(err) {
          if (err) {
            if (err.message.includes('UNIQUE constraint')) {
              return res.status(400).json({ error: '该竞买人已在本场缴纳过保证金' });
            }
            return res.status(500).json({ error: err.message });
          }
          res.status(201).json({ 
            id: this.lastID, bidder_id, auction_id, amount: amountNum, status: 'paid', 
            bidder_name: bidder.name, auction_name: auction.name 
          });
        }
      );
    });
  });
});

router.get('/', (req, res) => {
  const { page = 1, limit = 20, bidder_id, auction_id, status } = req.query;
  
  const pagination = validatePagination(page, limit);
  if (!pagination.valid) {
    return res.status(400).json({ error: pagination.error });
  }
  
  const statusCheck = validateStatus(status, VALID_DEPOSIT_STATUSES, '保证金状态');
  if (!statusCheck.valid) {
    return res.status(400).json({ error: statusCheck.error });
  }

  const offset = (pagination.page - 1) * pagination.limit;
  
  let query = `SELECT d.*, b.name as bidder_name, b.phone, a.name as auction_name, a.session_no 
               FROM deposits d JOIN bidders b ON d.bidder_id = b.id 
               JOIN auctions a ON d.auction_id = a.id`;
  let params = [];
  let conditions = [];
  
  if (bidder_id) {
    const bidderIdNum = Number(bidder_id);
    if (isNaN(bidderIdNum) || bidderIdNum <= 0) {
      return res.status(400).json({ error: 'bidder_id 必须是有效的正整数' });
    }
    conditions.push('d.bidder_id = ?');
    params.push(bidderIdNum);
  }
  if (auction_id) {
    const auctionIdNum = Number(auction_id);
    if (isNaN(auctionIdNum) || auctionIdNum <= 0) {
      return res.status(400).json({ error: 'auction_id 必须是有效的正整数' });
    }
    conditions.push('d.auction_id = ?');
    params.push(auctionIdNum);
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
    
    let countQuery = 'SELECT COUNT(*) as total FROM deposits d';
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
  db.get(`SELECT d.*, b.name as bidder_name, b.phone, a.name as auction_name 
          FROM deposits d JOIN bidders b ON d.bidder_id = b.id 
          JOIN auctions a ON d.auction_id = a.id 
          WHERE d.id = ?`,
    [req.params.id],
    (err, row) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!row) return res.status(404).json({ error: '保证金记录不存在' });
      res.json(row);
    }
  );
});

router.post('/:id/refund', (req, res) => {
  const { refund_time, remark } = req.body;
  const deposit_id = req.params.id;

  db.get('SELECT * FROM deposits WHERE id = ?', [deposit_id], (err, deposit) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!deposit) return res.status(404).json({ error: '保证金记录不存在' });
    if (deposit.status === 'refunded') return res.status(400).json({ error: '该保证金已退还' });
    if (deposit.status === 'deducted') return res.status(400).json({ error: '该保证金已被扣除，无法退还' });

    db.get(`SELECT COUNT(*) as count FROM deals 
            WHERE bidder_id = ? AND auction_id = ? AND is_default = 0 AND payment_status != 'paid'`,
      [deposit.bidder_id, deposit.auction_id],
      (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        if (result.count > 0) {
          return res.status(400).json({ error: '该竞买人在本场存在未付款的成交记录，需先完成付款或标记违约后才能处理保证金' });
        }
        
        db.run(`UPDATE deposits SET status = ?, refund_time = COALESCE(?, CURRENT_TIMESTAMP), 
                remark = COALESCE(?, remark), updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          ['refunded', refund_time, remark, deposit_id],
          function(err) {
            if (err) return res.status(500).json({ error: err.message });
            syncSettlement(deposit.auction_id, (syncErr) => {
              if (syncErr) console.error('Sync settlement error:', syncErr.message);
            });
            res.json({ message: '保证金已退还', id: deposit_id, status: 'refunded' });
          }
        );
      }
    );
  });
});

router.post('/:id/deduct', (req, res) => {
  const { reason, remark } = req.body;
  const deposit_id = req.params.id;

  if (!reason) {
    return res.status(400).json({ error: '扣款原因为必填项' });
  }

  db.get('SELECT * FROM deposits WHERE id = ?', [deposit_id], (err, deposit) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!deposit) return res.status(404).json({ error: '保证金记录不存在' });
    if (deposit.status === 'refunded') return res.status(400).json({ error: '该保证金已退还，无法扣除' });
    if (deposit.status === 'deducted') return res.status(400).json({ error: '该保证金已被扣除' });

    db.serialize(() => {
      db.run('BEGIN TRANSACTION');

      db.run(`UPDATE deposits SET status = ?, remark = COALESCE(?, remark), 
              updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        ['deducted', remark || reason, deposit_id],
        function(err) {
          if (err) {
            db.run('ROLLBACK');
            return res.status(500).json({ error: err.message });
          }

          db.run(`UPDATE deals SET is_default = 1, default_reason = ?, deposit_status = 'deducted'
                  WHERE bidder_id = ? AND auction_id = ?`,
            [reason, deposit.bidder_id, deposit.auction_id],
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
                syncSettlement(deposit.auction_id, (syncErr) => {
                  if (syncErr) console.error('Sync settlement error:', syncErr.message);
                });
                res.json({ message: '保证金已扣除，已标记为违约', id: deposit_id, status: 'deducted' });
              });
            }
          );
        }
      );
    });
  });
});

module.exports = router;
