const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger, logManual } = require('../middleware/audit');
const { syncSettlement } = require('../middleware/settlement');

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
  const { item_id, bidder_id, auction_id, is_valid } = req.query;
  const pageNum = parseInt(req.query.page, 10);
  const limitNum = parseInt(req.query.limit, 10);
  const page = Number.isFinite(pageNum) && pageNum > 0 ? pageNum : 1;
  const limit = Number.isFinite(limitNum) && limitNum > 0 && limitNum <= 200 ? limitNum : 20;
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
  params.push(limit, offset);

  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    
    let countQuery = 'SELECT COUNT(*) as total FROM bids b';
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
    return res.status(400).json({ error: '作废原因为必填项' });
  }

  db.get('SELECT * FROM bids WHERE id = ?', [req.params.id], (err, bid) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!bid) return res.status(404).json({ error: '出价记录不存在' });
    if (bid.is_valid === 0) return res.status(400).json({ error: '该出价已作废' });

    db.get('SELECT * FROM items WHERE id = ?', [bid.item_id], (err, item) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!item) return res.status(404).json({ error: '拍品不存在' });

      db.get('SELECT status FROM auctions WHERE id = ?', [bid.auction_id], (err, auction) => {
        if (err) return res.status(500).json({ error: err.message });
        const auctionEnded = auction && auction.status === 'ended';

        db.serialize(() => {
          db.run('BEGIN TRANSACTION');

          let aborted = false;
          const abort = (statusCode, payload) => {
            if (aborted) return;
            aborted = true;
            db.run('ROLLBACK', () => {
              res.status(statusCode).json(payload);
            });
          };

          db.run('UPDATE bids SET is_valid = 0, invalid_reason = ? WHERE id = ?',
            [reason, req.params.id],
            function(err) {
              if (aborted) return;
              if (err) return abort(500, { error: err.message });

              db.get(`SELECT MAX(bid_price) as max_price, 
                      (SELECT bidder_id FROM bids WHERE item_id = ? AND is_valid = 1 ORDER BY bid_price DESC LIMIT 1) as top_bidder_id
                      FROM bids WHERE item_id = ? AND is_valid = 1`,
                [bid.item_id, bid.item_id],
                (err, result) => {
                  if (aborted) return;
                  if (err) return abort(500, { error: err.message });

                  const hasValidBids = result && result.max_price !== null && result.max_price !== undefined;
                  const new_current_price = hasValidBids ? result.max_price : item.starting_price;

                  db.get('SELECT * FROM deals WHERE item_id = ?', [bid.item_id], (err, deal) => {
                    if (aborted) return;
                    if (err) return abort(500, { error: err.message });

                    // Determine final item status. The deal-handling branch may override it.
                    let new_item_status;
                    if (hasValidBids) {
                      new_item_status = auctionEnded ? (item.status === 'sold' ? 'sold' : 'unsold') : 'bidding';
                    } else {
                      new_item_status = auctionEnded
                        ? 'unsold'
                        : (item.status === 'sold' || item.status === 'bidding' ? 'pending' : item.status);
                    }

                    const finalize = (extraPayload) => {
                      db.run('UPDATE items SET current_price = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                        [new_current_price, new_item_status, bid.item_id],
                        (err) => {
                          if (aborted) return;
                          if (err) return abort(500, { error: err.message });
                          db.run('COMMIT', (err) => {
                            if (err) return abort(500, { error: err.message });
                            logManual('invalid_bid', 'bids', {
                              bid_id: req.params.id,
                              item_id: bid.item_id,
                              new_current_price,
                              new_item_status,
                              ...(extraPayload || {})
                            });
                            if (deal) {
                              syncSettlement(bid.auction_id, (syncErr) => {
                                if (syncErr) console.error('Sync settlement error:', syncErr.message);
                              });
                            }
                            res.json({
                              message: '出价已作废',
                              id: req.params.id,
                              new_current_price,
                              item_status: new_item_status,
                              ...(extraPayload || {})
                            });
                          });
                        }
                      );
                    };

                    if (!deal) return finalize();

                    // The invalidated bid was the basis for an existing deal.
                    // Whether it was paid, defaulted, or pending, we must re-evaluate the deal
                    // and roll back / update its payment + deposit side effects accordingly.
                    const originalDealBidderId = deal.bidder_id;
                    const wasPaid = deal.payment_status === 'paid';
                    const wasDefault = deal.is_default === 1;

                    const meetsStartPrice = hasValidBids && new_current_price >= item.starting_price;
                    const reserveOk = item.reserve_price === null || item.reserve_price === undefined
                      ? true
                      : (hasValidBids && new_current_price >= item.reserve_price);

                    // Helper: reset original deal-bidder's deposit back to 'paid' (frozen) if it had been
                    // released (refunded due to paid deal) or deducted (due to default), so the
                    // settlement reflects the rollback.
                    const restoreOriginalDeposit = (cb) => {
                      if (!wasPaid && !wasDefault) return cb();
                      db.run(`UPDATE deposits SET status = 'paid', refund_time = NULL,
                              remark = COALESCE(?, remark), updated_at = CURRENT_TIMESTAMP
                              WHERE bidder_id = ? AND auction_id = ?
                                AND status IN ('refunded', 'deducted')`,
                        ['原最高出价已作废，保证金状态回退', originalDealBidderId, deal.auction_id],
                        (err) => {
                          if (err) return abort(500, { error: '回退原成交人保证金失败: ' + err.message });
                          cb();
                        }
                      );
                    };

                    if (meetsStartPrice && reserveOk) {
                      // Transfer / update deal to the new top bidder. Reset payment & deposit linkage
                      // because the previous payment (if any) corresponds to the now-cancelled bidder.
                      const newWinnerId = result.top_bidder_id;
                      const winnerChanged = newWinnerId !== originalDealBidderId;

                      restoreOriginalDeposit(() => {
                        if (aborted) return;
                        const updates = winnerChanged || wasPaid || wasDefault
                          ? `UPDATE deals SET bidder_id = ?, deal_price = ?, payment_status = 'unpaid',
                             deposit_status = 'frozen', is_default = 0, default_reason = NULL,
                             updated_at = CURRENT_TIMESTAMP WHERE id = ?`
                          : `UPDATE deals SET bidder_id = ?, deal_price = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`;
                        db.run(updates, [newWinnerId, new_current_price, deal.id], (err) => {
                          if (aborted) return;
                          if (err) return abort(500, { error: '同步成交记录失败: ' + err.message });
                          // Item stays sold when auction is ended, otherwise becomes 'bidding'
                          new_item_status = auctionEnded ? 'sold' : 'bidding';
                          finalize({
                            deal_id: deal.id,
                            deal_updated: true,
                            new_winner_id: newWinnerId,
                            previous_winner_id: originalDealBidderId,
                            previous_payment_status: deal.payment_status,
                            previous_is_default: deal.is_default
                          });
                        });
                      });
                    } else {
                      // No remaining valid bid satisfies start/reserve price -> cancel the deal.
                      restoreOriginalDeposit(() => {
                        if (aborted) return;
                        db.run('DELETE FROM deals WHERE id = ?', [deal.id], (err) => {
                          if (aborted) return;
                          if (err) return abort(500, { error: '撤销成交记录失败: ' + err.message });
                          new_item_status = auctionEnded ? 'unsold' : (hasValidBids ? 'bidding' : 'pending');
                          finalize({
                            deal_id: deal.id,
                            deal_cancelled: true,
                            previous_winner_id: originalDealBidderId,
                            previous_payment_status: deal.payment_status,
                            previous_is_default: deal.is_default
                          });
                        });
                      });
                    }
                  });
                }
              );
            }
          );
        });
      });
    });
  });
});

module.exports = router;
