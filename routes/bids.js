const express = require('express');
const router = express.Router();
const db = require('../database');
const { auditLogger } = require('../middleware/audit');
const { validatePagination } = require('../middleware/validator');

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

router.get('/', validatePagination, (req, res) => {
  const { page, limit, item_id, bidder_id, auction_id, is_valid } = req.query;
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

          db.get(`SELECT COUNT(*) as valid_count, MAX(bid_price) as max_price FROM bids 
                  WHERE item_id = ? AND is_valid = 1`,
            [bid.item_id],
            (err, result) => {
              if (err) {
                db.run('ROLLBACK');
                return res.status(500).json({ error: err.message });
              }

              const validCount = result.valid_count || 0;
              const newCurrentPrice = result.max_price || 0;

              db.get('SELECT i.*, a.status as auction_status FROM items i JOIN auctions a ON i.auction_id = a.id WHERE i.id = ?', [bid.item_id], (err, item) => {
                if (err) {
                  db.run('ROLLBACK');
                  return res.status(500).json({ error: err.message });
                }

                let newItemStatus;
                let finalCurrentPrice;

                if (validCount === 0) {
                  newItemStatus = item.auction_status === 'ended' ? 'unsold' : 'pending';
                  finalCurrentPrice = item.starting_price;
                } else {
                  newItemStatus = item.status;
                  finalCurrentPrice = newCurrentPrice;
                }

                const updateItemAndDeal = (dealCallback) => {
                  db.run('UPDATE items SET current_price = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                    [finalCurrentPrice, newItemStatus, bid.item_id],
                    function(err) {
                      if (err) {
                        db.run('ROLLBACK');
                        return res.status(500).json({ error: err.message });
                      }
                      dealCallback();
                    }
                  );
                };

                db.get('SELECT * FROM deals WHERE item_id = ?', [bid.item_id], (err, deal) => {
                  if (err) {
                    db.run('ROLLBACK');
                    return res.status(500).json({ error: err.message });
                  }

                  if (deal && validCount === 0) {
                    db.run('DELETE FROM deals WHERE item_id = ?', [bid.item_id], function(err) {
                      if (err) {
                        db.run('ROLLBACK');
                        return res.status(500).json({ error: err.message });
                      }
                      updateItemAndDeal(() => {
                        db.run('COMMIT', (err) => {
                          if (err) {
                            db.run('ROLLBACK');
                            return res.status(500).json({ error: err.message });
                          }
                          res.json({
                            message: '出价已作废，因无有效出价，成交记录已撤销，拍品状态已回退',
                            id: req.params.id,
                            new_current_price: finalCurrentPrice,
                            new_item_status: newItemStatus,
                            deal_removed: true
                          });
                        });
                      });
                    });
                  } else if (deal && deal.bidder_id === bid.bidder_id && deal.deal_price === bid.bid_price) {
                    db.get(`SELECT bidder_id, bid_price FROM bids 
                            WHERE item_id = ? AND is_valid = 1 
                            ORDER BY bid_price DESC LIMIT 1`,
                      [bid.item_id],
                      (err, newWinner) => {
                        if (err) {
                          db.run('ROLLBACK');
                          return res.status(500).json({ error: err.message });
                        }

                        if (newWinner) {
                          const effectiveReserve = item.reserve_price != null ? item.reserve_price : item.starting_price;
                          if (newWinner.bid_price >= effectiveReserve) {
                            db.run(`UPDATE deals SET bidder_id = ?, deal_price = ?, updated_at = CURRENT_TIMESTAMP 
                                    WHERE item_id = ?`,
                              [newWinner.bidder_id, newWinner.bid_price, bid.item_id],
                              function(err) {
                                if (err) {
                                  db.run('ROLLBACK');
                                  return res.status(500).json({ error: err.message });
                                }
                                updateItemAndDeal(() => {
                                  db.run('COMMIT', (err) => {
                                    if (err) {
                                      db.run('ROLLBACK');
                                      return res.status(500).json({ error: err.message });
                                    }
                                    res.json({
                                      message: '出价已作废，成交记录已更新为新的最高有效出价',
                                      id: req.params.id,
                                      new_current_price: finalCurrentPrice,
                                      new_item_status: newItemStatus,
                                      deal_updated: true
                                    });
                                  });
                                });
                              }
                            );
                          } else {
                            db.run('DELETE FROM deals WHERE item_id = ?', [bid.item_id], function(err) {
                              if (err) {
                                db.run('ROLLBACK');
                                return res.status(500).json({ error: err.message });
                              }
                              db.run('UPDATE items SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                                ['unsold', bid.item_id], function(err) {
                                  if (err) {
                                    db.run('ROLLBACK');
                                    return res.status(500).json({ error: err.message });
                                  }
                                  updateItemAndDeal(() => {
                                    db.run('COMMIT', (err) => {
                                      if (err) {
                                        db.run('ROLLBACK');
                                        return res.status(500).json({ error: err.message });
                                      }
                                      res.json({
                                        message: '出价已作废，新最高出价未达保留价，成交记录已撤销',
                                        id: req.params.id,
                                        new_current_price: finalCurrentPrice,
                                        new_item_status: 'unsold',
                                        deal_removed: true
                                      });
                                    });
                                  });
                                }
                              );
                            });
                          }
                        } else {
                          updateItemAndDeal(() => {
                            db.run('COMMIT', (err) => {
                              if (err) {
                                db.run('ROLLBACK');
                                return res.status(500).json({ error: err.message });
                              }
                              res.json({
                                message: '出价已作废',
                                id: req.params.id,
                                new_current_price: finalCurrentPrice,
                                new_item_status: newItemStatus
                              });
                            });
                          });
                        }
                      }
                    );
                  } else {
                    updateItemAndDeal(() => {
                      db.run('COMMIT', (err) => {
                        if (err) {
                          db.run('ROLLBACK');
                          return res.status(500).json({ error: err.message });
                        }
                        res.json({
                          message: '出价已作废',
                          id: req.params.id,
                          new_current_price: finalCurrentPrice,
                          new_item_status: newItemStatus
                        });
                      });
                    });
                  }
                });
              });
            }
          );
        }
      );
    });
  });
});

module.exports = router;
