const db = require('../database');
const { logManual } = require('./audit');

function syncSettlement(auction_id, callback) {
  const proceedWithUpdate = (settlement) => {
    db.all(`SELECT d.*, b.name as bidder_name, b.phone, b.id_card,
            i.name as item_name, i.item_no, i.starting_price
            FROM deals d JOIN bidders b ON d.bidder_id = b.id
            JOIN items i ON d.item_id = i.id
            WHERE d.auction_id = ? ORDER BY d.deal_time DESC`,
      [auction_id],
      (err, deals) => {
        if (err) {
          if (callback) return callback(err);
          return;
        }

        const validDeals = deals.filter(d => d.is_default === 0);

        db.get('SELECT COUNT(*) as count FROM items WHERE auction_id = ? AND status = ?',
          [auction_id, 'unsold'],
          (err, unsoldRow) => {
            if (err) {
              if (callback) return callback(err);
              return;
            }

            db.get('SELECT COUNT(*) as count FROM items WHERE auction_id = ? AND status IN (?, ?)',
              [auction_id, 'pending', 'bidding'],
              (err, pendingRow) => {
                if (err) {
                  if (callback) return callback(err);
                  return;
                }

                db.all(`SELECT d.*, b.name as bidder_name
                        FROM deposits d JOIN bidders b ON d.bidder_id = b.id
                        WHERE d.auction_id = ?`,
                  [auction_id],
                  (err, deposits) => {
                    if (err) {
                      if (callback) return callback(err);
                      return;
                    }

                    const totalDealAmount = validDeals.reduce((sum, d) => sum + d.deal_price, 0);
                    const soldCount = validDeals.length;
                    const unsoldCount = unsoldRow.count;
                    const defaultCount = deals.filter(d => d.is_default === 1).length;

                    let depositRefunded = 0;
                    let depositDeducted = 0;
                    deposits.forEach(d => {
                      if (d.status === 'refunded') depositRefunded += d.amount;
                      if (d.status === 'deducted') depositDeducted += d.amount;
                    });

                    const paidCount = validDeals.filter(d => d.payment_status === 'paid').length;
                    let paymentStatus = 'unpaid';
                    if (soldCount > 0 && paidCount === soldCount) {
                      paymentStatus = 'paid';
                    } else if (paidCount > 0) {
                      paymentStatus = 'partial';
                    }

                    let settlementStatus = 'pending';
                    if (defaultCount > 0) {
                      settlementStatus = 'processing';
                    }
                    if (soldCount > 0 && paidCount === soldCount && 
                        pendingRow.count === 0 &&
                        (depositRefunded + depositDeducted) >= deposits.filter(d => d.status !== 'paid' && d.status !== 'frozen').reduce((s, d) => s + d.amount, 0)) {
                      const allDealsClosed = validDeals.every(d => d.payment_status === 'paid');
                      const allDepositsHandled = deposits.every(d => d.status !== 'paid' || validDeals.some(vd => vd.bidder_id === d.bidder_id && vd.payment_status === 'paid'));
                      if (allDealsClosed && allDepositsHandled) {
                        settlementStatus = 'completed';
                      }
                    }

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
                        total_items: soldCount + unsoldCount + pendingRow.count,
                        sold_count: soldCount,
                        unsold_count: unsoldCount,
                        default_count: defaultCount,
                        pending_count: pendingRow.count,
                        total_deal_amount: totalDealAmount,
                        deposit_refunded: depositRefunded,
                        deposit_deducted: depositDeducted
                      }
                    };

                    db.run(`UPDATE settlements SET 
                            total_deal_amount = ?, sold_count = ?, unsold_count = ?,
                            deposit_refunded = ?, deposit_deducted = ?,
                            payment_status = ?, settlement_status = ?,
                            details = ?, updated_at = CURRENT_TIMESTAMP
                            WHERE id = ?`,
                      [totalDealAmount, soldCount, unsoldCount, depositRefunded, depositDeducted,
                       paymentStatus, settlementStatus, JSON.stringify(details), settlement.id],
                      function(err) {
                        if (err) {
                          if (callback) return callback(err);
                          return;
                        }
                        logManual('sync_settlement', 'settlements', { settlement_id: settlement.id, auction_id });
                        if (callback) callback(null, { id: settlement.id, auction_id, payment_status: paymentStatus, settlement_status: settlementStatus });
                      }
                    );
                  }
                );
              }
            );
          }
        );
      }
    );
  };

  db.get('SELECT * FROM settlements WHERE auction_id = ?', [auction_id], (err, settlement) => {
    if (err) {
      if (callback) return callback(err);
      return;
    }
    if (!settlement) {
      const settlement_no = 'STL-' + Date.now().toString(36).toUpperCase();
      db.run(`INSERT INTO settlements (auction_id, settlement_no, total_deal_amount, sold_count, unsold_count,
              deposit_refunded, deposit_deducted, payment_status, settlement_status, details)
              VALUES (?, ?, 0, 0, 0, 0, 0, 'unpaid', 'pending', '{}')`,
        [auction_id, settlement_no],
        function(err) {
          if (err) {
            if (callback) return callback(err);
            return;
          }
          logManual('auto_create_settlement', 'settlements', { settlement_id: this.lastID, auction_id, settlement_no });
          proceedWithUpdate({ id: this.lastID });
        }
      );
      return;
    }

    proceedWithUpdate(settlement);
  });
}

module.exports = { syncSettlement };
