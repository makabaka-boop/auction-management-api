const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger, logManual } = require('../middleware/audit');
const { syncSettlement } = require('../middleware/settlement');
const { 
  validatePagination, 
  validateStatus, 
  DEAL_STATUSES,
  PAYMENT_STATUSES,
  DEPOSIT_STATUSES_IN_DEALS,
  runAsync,
  getAsync,
  allAsync
} = require('../utils');

router.use(auditLogger('deals'));

router.get('/', (req, res) => {
  const { page = 1, limit = 20, auction_id, bidder_id, is_default, payment_status, status } = req.query;
  
  const pagination = validatePagination(page, limit);
  if (!pagination.valid) {
    return res.status(400).json({ error: pagination.error });
  }

  if (auction_id !== undefined && isNaN(parseInt(auction_id))) {
    return res.status(400).json({ error: 'auction_id必须是有效数字' });
  }
  if (bidder_id !== undefined && isNaN(parseInt(bidder_id))) {
    return res.status(400).json({ error: 'bidder_id必须是有效数字' });
  }
  if (payment_status !== undefined) {
    const v = validateStatus(payment_status, PAYMENT_STATUSES, '付款状态');
    if (!v.valid) return res.status(400).json({ error: v.error });
  }
  if (status !== undefined) {
    const v = validateStatus(status, DEAL_STATUSES, '成交状态');
    if (!v.valid) return res.status(400).json({ error: v.error });
  }
  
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
    params.push(parseInt(auction_id));
  }
  if (bidder_id) {
    conditions.push('d.bidder_id = ?');
    params.push(parseInt(bidder_id));
  }
  if (is_default !== undefined) {
    conditions.push('d.is_default = ?');
    params.push(is_default === 'true' || is_default === '1' ? 1 : 0);
  }
  if (payment_status) {
    conditions.push('d.payment_status = ?');
    params.push(payment_status);
  }
  if (status) {
    conditions.push('d.status = ?');
    params.push(status);
  }
  
  if (conditions.length > 0) {
    query += ' WHERE ' + conditions.join(' AND ');
  }
  query += ' ORDER BY d.created_at DESC LIMIT ? OFFSET ?';
  params.push(pagination.limit, pagination.offset);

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

router.put('/:id/payment', async (req, res) => {
  const { payment_status } = req.body;
  if (!payment_status) {
    return res.status(400).json({ error: '付款状态为必填项' });
  }
  const v = validateStatus(payment_status, PAYMENT_STATUSES, '付款状态');
  if (!v.valid) {
    return res.status(400).json({ error: v.error });
  }

  try {
    const deal = await getAsync('SELECT * FROM deals WHERE id = ?', [req.params.id]);
    if (!deal) {
      return res.status(404).json({ error: '成交记录不存在' });
    }
    if (deal.is_default === 1) {
      return res.status(400).json({ error: '该成交记录已标记违约，无法更新付款状态' });
    }

    await runAsync('BEGIN TRANSACTION');

    await runAsync(`UPDATE deals SET payment_status = ?, deposit_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [payment_status, payment_status === 'paid' ? 'released' : 'frozen', req.params.id]
    );

    if (payment_status === 'paid') {
      await runAsync(`UPDATE deposits SET status = 'released', updated_at = CURRENT_TIMESTAMP
              WHERE bidder_id = ? AND auction_id = ? AND status IN ('paid', 'frozen')`,
        [deal.bidder_id, deal.auction_id]
      );
    } else {
      await runAsync(`UPDATE deposits SET status = 'paid', updated_at = CURRENT_TIMESTAMP
              WHERE bidder_id = ? AND auction_id = ? AND status = 'released'`,
        [deal.bidder_id, deal.auction_id]
      );
    }

    await runAsync('COMMIT');

    await logManual('update_payment', 'deals', { deal_id: parseInt(req.params.id), payment_status });
    syncSettlement(deal.auction_id, (syncErr) => {
      if (syncErr) console.error('Sync settlement error:', syncErr.message);
    });
    
    const updatedDeal = await getAsync('SELECT * FROM deals WHERE id = ?', [req.params.id]);
    res.json(updatedDeal);
  } catch (err) {
    try {
      await runAsync('ROLLBACK');
    } catch (rollbackErr) {
      console.error('Rollback error:', rollbackErr.message);
    }
    return res.status(500).json({ error: err.message });
  }
});

router.post('/:id/default', async (req, res) => {
  const { reason } = req.body;
  if (!reason) {
    return res.status(400).json({ error: '违约原因为必填项' });
  }

  try {
    await runAsync('BEGIN TRANSACTION');

    const deal = await getAsync('SELECT * FROM deals WHERE id = ?', [req.params.id]);
    if (!deal) {
      await runAsync('ROLLBACK');
      return res.status(404).json({ error: '成交记录不存在' });
    }
    if (deal.is_default === 1) {
      await runAsync('ROLLBACK');
      return res.status(400).json({ error: '该成交记录已标记为违约' });
    }
    if (deal.payment_status === 'paid') {
      await runAsync('ROLLBACK');
      return res.status(400).json({ error: '该成交记录已完成付款，无法标记违约' });
    }

    await runAsync(`UPDATE deals SET is_default = 1, default_reason = ?, deposit_status = 'deducted',
            updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [reason, req.params.id]
    );

    await runAsync(`UPDATE deposits SET status = 'deducted', remark = ?, updated_at = CURRENT_TIMESTAMP
            WHERE bidder_id = ? AND auction_id = ? AND status IN ('paid', 'frozen', 'released')`,
      [reason, deal.bidder_id, deal.auction_id]
    );

    await runAsync('COMMIT');

    await logManual('mark_default', 'deals', { deal_id: parseInt(req.params.id), reason });
    syncSettlement(deal.auction_id, (syncErr) => {
      if (syncErr) console.error('Sync settlement error:', syncErr.message);
    });
    res.json({ message: '已标记为违约，保证金已扣除', id: parseInt(req.params.id) });
  } catch (err) {
    try {
      await runAsync('ROLLBACK');
    } catch (rollbackErr) {
      console.error('Rollback error:', rollbackErr.message);
    }
    return res.status(500).json({ error: err.message });
  }
});

router.post('/release-deposits/:auction_id', async (req, res) => {
  const { auction_id } = req.params;
  const { exclude_winners = true } = req.body;

  try {
    const auction = await getAsync('SELECT * FROM auctions WHERE id = ?', [auction_id]);
    if (!auction) {
      return res.status(404).json({ error: '拍卖专场不存在' });
    }
    if (auction.status !== 'ended') {
      return res.status(400).json({ error: '拍卖未结束，不能释放保证金' });
    }

    await runAsync('BEGIN TRANSACTION');

    let query;
    let params;

    if (exclude_winners) {
      query = `UPDATE deposits SET status = 'refunded', refund_time = CURRENT_TIMESTAMP,
                 updated_at = CURRENT_TIMESTAMP 
                 WHERE auction_id = ? AND status = 'paid'
                 AND bidder_id NOT IN (
                   SELECT bidder_id FROM deals 
                   WHERE auction_id = ? AND is_default = 0 AND payment_status != 'paid'
                 )`;
      params = [auction_id, auction_id];
    } else {
      query = `UPDATE deposits SET status = 'refunded', refund_time = CURRENT_TIMESTAMP,
                 updated_at = CURRENT_TIMESTAMP 
                 WHERE auction_id = ? AND status IN ('paid', 'released')
                 AND bidder_id NOT IN (
                   SELECT bidder_id FROM deals 
                   WHERE auction_id = ? AND is_default = 0 AND payment_status != 'paid'
                 )`;
      params = [auction_id, auction_id];
    }

    const result = await runAsync(query, params);

    await runAsync('COMMIT');

    await logManual('release_deposits', 'auctions', { auction_id: parseInt(auction_id), released_count: result.changes });
    syncSettlement(auction_id, (syncErr) => {
      if (syncErr) console.error('Sync settlement error:', syncErr.message);
    });
    res.json({ message: '保证金释放完成', released_count: result.changes });
  } catch (err) {
    try {
      await runAsync('ROLLBACK');
    } catch (rollbackErr) {
      console.error('Rollback error:', rollbackErr.message);
    }
    return res.status(500).json({ error: err.message });
  }
});


module.exports = router;
