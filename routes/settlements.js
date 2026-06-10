const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger, logManual } = require('../middleware/audit');

router.use(auditLogger('settlements'));

function generateSettlementNo() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).substr(2, 6).toUpperCase();
  return `STL-${y}${m}${d}-${rand}`;
}

router.get('/', (req, res) => {
  const { auction_id, payment_status, settlement_status } = req.query;
  const pageNum = parseInt(req.query.page, 10);
  const limitNum = parseInt(req.query.limit, 10);
  const page = Number.isFinite(pageNum) && pageNum > 0 ? pageNum : 1;
  const limit = Number.isFinite(limitNum) && limitNum > 0 && limitNum <= 200 ? limitNum : 20;
  const offset = (page - 1) * limit;

  if (payment_status && !['unpaid', 'paid', 'partial'].includes(payment_status)) {
    return res.status(400).json({ error: '无效的付款状态' });
  }
  if (settlement_status && !['pending', 'processing', 'completed', 'cancelled'].includes(settlement_status)) {
    return res.status(400).json({ error: '无效的结算状态' });
  }

  let query = `SELECT s.*, a.name as auction_name, a.session_no, a.start_time, a.end_time
               FROM settlements s JOIN auctions a ON s.auction_id = a.id`;
  let params = [];
  let conditions = [];

  if (auction_id) {
    conditions.push('s.auction_id = ?');
    params.push(auction_id);
  }
  if (payment_status) {
    conditions.push('s.payment_status = ?');
    params.push(payment_status);
  }
  if (settlement_status) {
    conditions.push('s.settlement_status = ?');
    params.push(settlement_status);
  }

  if (conditions.length > 0) {
    query += ' WHERE ' + conditions.join(' AND ');
  }
  query += ' ORDER BY s.created_at DESC LIMIT ? OFFSET ?';
  params.push(limit, offset);

  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });

    let countQuery = 'SELECT COUNT(*) as total FROM settlements s';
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
  db.get(`SELECT s.*, a.name as auction_name, a.session_no, a.start_time, a.end_time, a.location
          FROM settlements s JOIN auctions a ON s.auction_id = a.id
          WHERE s.id = ?`,
    [req.params.id],
    (err, row) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!row) return res.status(404).json({ error: '结算单不存在' });

      if (row.details) {
        try { row.details = JSON.parse(row.details); } catch (e) {}
      }

      db.all(`SELECT d.*, b.name as bidder_name, b.phone, b.id_card,
              i.name as item_name, i.item_no, i.starting_price
              FROM deals d JOIN bidders b ON d.bidder_id = b.id
              JOIN items i ON d.item_id = i.id
              WHERE d.auction_id = ? ORDER BY d.deal_time DESC`,
        [row.auction_id],
        (err, deals) => {
          if (err) return res.status(500).json({ error: err.message });
          row.deals = deals;
          res.json(row);
        }
      );
    }
  );
});

router.post('/:auction_id/generate', (req, res) => {
  const auction_id = req.params.auction_id;

  db.get('SELECT * FROM auctions WHERE id = ?', [auction_id], (err, auction) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!auction) return res.status(404).json({ error: '拍卖专场不存在' });
    if (auction.status !== 'ended') {
      return res.status(400).json({ error: '拍卖未结束，无法生成结算单' });
    }

    db.get('SELECT * FROM settlements WHERE auction_id = ?', [auction_id], (err, existing) => {
      if (err) return res.status(500).json({ error: err.message });

      db.all(`SELECT d.*, b.name as bidder_name, b.phone, b.id_card,
              i.name as item_name, i.item_no, i.starting_price
              FROM deals d JOIN bidders b ON d.bidder_id = b.id
              JOIN items i ON d.item_id = i.id
              WHERE d.auction_id = ? ORDER BY d.deal_time DESC`,
        [auction_id],
        (err, deals) => {
          if (err) return res.status(500).json({ error: err.message });

          db.get('SELECT COUNT(*) as count FROM items WHERE auction_id = ? AND status = ?',
            [auction_id, 'unsold'],
            (err, unsoldRow) => {
              if (err) return res.status(500).json({ error: err.message });

              db.all(`SELECT d.*, b.name as bidder_name
                      FROM deposits d JOIN bidders b ON d.bidder_id = b.id
                      WHERE d.auction_id = ?`,
                [auction_id],
                (err, deposits) => {
                  if (err) return res.status(500).json({ error: err.message });

                  const totalDealAmount = deals.reduce((sum, d) => sum + d.deal_price, 0);
                  const soldCount = deals.length;
                  const unsoldCount = unsoldRow.count;

                  let depositRefunded = 0;
                  let depositDeducted = 0;
                  deposits.forEach(d => {
                    if (d.status === 'refunded') depositRefunded += d.amount;
                    if (d.status === 'deducted') depositDeducted += d.amount;
                  });

                  const details = {
                    deals: deals.map(d => ({
                      deal_id: d.id,
                      item_id: d.item_id,
                      item_no: d.item_no,
                      item_name: d.item_name,
                      starting_price: d.starting_price,
                      deal_price: d.deal_price,
                      bidder_id: d.bidder_id,
                      bidder_name: d.bidder_name,
                      phone: d.phone,
                      payment_status: d.payment_status,
                      deposit_status: d.deposit_status,
                      is_default: d.is_default,
                      default_reason: d.default_reason
                    })),
                    deposits: deposits.map(d => ({
                      deposit_id: d.id,
                      bidder_id: d.bidder_id,
                      bidder_name: d.bidder_name,
                      amount: d.amount,
                      status: d.status,
                      refund_time: d.refund_time
                    })),
                    summary: {
                      total_items: soldCount + unsoldCount,
                      sold_count: soldCount,
                      unsold_count: unsoldCount,
                      total_deal_amount: totalDealAmount,
                      deposit_refunded: depositRefunded,
                      deposit_deducted: depositDeducted
                    }
                  };

                  const paidCount = deals.filter(d => d.payment_status === 'paid').length;
                  const defaultCount = deals.filter(d => d.is_default === 1).length;
                  let paymentStatus = 'unpaid';
                  if (paidCount === soldCount && soldCount > 0) {
                    paymentStatus = 'paid';
                  } else if (paidCount > 0) {
                    paymentStatus = 'partial';
                  }

                  let settlementStatus = 'pending';
                  if (defaultCount > 0) {
                    settlementStatus = 'processing';
                  }
                  if (paidCount === soldCount && depositRefunded + depositDeducted > 0) {
                    settlementStatus = 'completed';
                  }

                  const settlement_no = generateSettlementNo();
                  const detailsJson = JSON.stringify(details);

                  if (existing) {
                    db.run(`UPDATE settlements SET 
                            total_deal_amount = ?, sold_count = ?, unsold_count = ?,
                            deposit_refunded = ?, deposit_deducted = ?,
                            payment_status = ?, settlement_status = ?,
                            details = ?, updated_at = CURRENT_TIMESTAMP
                            WHERE id = ?`,
                      [totalDealAmount, soldCount, unsoldCount, depositRefunded, depositDeducted,
                       paymentStatus, settlementStatus, detailsJson, existing.id],
                      function(err) {
                        if (err) return res.status(500).json({ error: err.message });
                        logManual('update_settlement', 'settlements', { settlement_id: existing.id, auction_id });
                        db.get('SELECT * FROM settlements WHERE id = ?', [existing.id], (err, row) => {
                          if (row && row.details) {
                            try { row.details = JSON.parse(row.details); } catch (e) {}
                          }
                          res.json({ message: '结算单已更新', data: row });
                        });
                      }
                    );
                  } else {
                    db.run(`INSERT INTO settlements 
                            (auction_id, settlement_no, total_deal_amount, sold_count, unsold_count,
                             deposit_refunded, deposit_deducted, payment_status, settlement_status, details)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                      [auction_id, settlement_no, totalDealAmount, soldCount, unsoldCount,
                       depositRefunded, depositDeducted, paymentStatus, settlementStatus, detailsJson],
                      function(err) {
                        if (err) return res.status(500).json({ error: err.message });
                        logManual('generate_settlement', 'settlements', { settlement_id: this.lastID, auction_id, settlement_no });
                        res.status(201).json({
                          id: this.lastID,
                          settlement_no,
                          auction_id,
                          total_deal_amount: totalDealAmount,
                          sold_count: soldCount,
                          unsold_count: unsoldCount,
                          deposit_refunded: depositRefunded,
                          deposit_deducted: depositDeducted,
                          payment_status: paymentStatus,
                          settlement_status: settlementStatus,
                          message: '结算单已生成'
                        });
                      }
                    );
                  }
                }
              );
            }
          );
        }
      );
    });
  });
});

router.put('/:id/payment', (req, res) => {
  const { payment_status } = req.body;
  if (!payment_status) {
    return res.status(400).json({ error: '付款状态为必填项' });
  }
  if (!['unpaid', 'paid', 'partial'].includes(payment_status)) {
    return res.status(400).json({ error: '无效的付款状态' });
  }

  db.run(`UPDATE settlements SET payment_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [payment_status, req.params.id],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      if (this.changes === 0) return res.status(404).json({ error: '结算单不存在' });

      if (payment_status === 'paid') {
        db.run(`UPDATE settlements SET settlement_status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          [req.params.id]);
      }

      logManual('update_payment_status', 'settlements', { settlement_id: req.params.id, payment_status });
      db.get('SELECT * FROM settlements WHERE id = ?', [req.params.id], (err, row) => {
        if (row && row.details) {
          try { row.details = JSON.parse(row.details); } catch (e) {}
        }
        res.json(row);
      });
    }
  );
});

router.put('/:id/status', (req, res) => {
  const { settlement_status, remark } = req.body;
  if (!settlement_status) {
    return res.status(400).json({ error: '结算状态为必填项' });
  }
  if (!['pending', 'processing', 'completed', 'cancelled'].includes(settlement_status)) {
    return res.status(400).json({ error: '无效的结算状态' });
  }

  db.run(`UPDATE settlements SET settlement_status = ?, remark = COALESCE(?, remark),
          updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [settlement_status, remark, req.params.id],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      if (this.changes === 0) return res.status(404).json({ error: '结算单不存在' });
      logManual('update_settlement_status', 'settlements', { settlement_id: req.params.id, settlement_status, remark });
      db.get('SELECT * FROM settlements WHERE id = ?', [req.params.id], (err, row) => {
        if (row && row.details) {
          try { row.details = JSON.parse(row.details); } catch (e) {}
        }
        res.json(row);
      });
    }
  );
});

module.exports = router;
