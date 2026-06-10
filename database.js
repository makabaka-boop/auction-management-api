const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const dbPath = path.join(__dirname, 'auction.db');
const db = new sqlite3.Database(dbPath);

db.serialize(() => {
  db.run('PRAGMA foreign_keys = ON');

  db.run(`CREATE TABLE IF NOT EXISTS bidders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT UNIQUE NOT NULL,
    id_card TEXT UNIQUE NOT NULL,
    address TEXT,
    status TEXT DEFAULT 'active',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS auctions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    session_no TEXT UNIQUE NOT NULL,
    start_time DATETIME,
    end_time DATETIME,
    status TEXT DEFAULT 'pending',
    location TEXT,
    description TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    auction_id INTEGER NOT NULL,
    item_no TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    starting_price REAL NOT NULL,
    reserve_price REAL,
    current_price REAL DEFAULT 0,
    bid_increment REAL NOT NULL,
    status TEXT DEFAULT 'pending',
    image_url TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (auction_id) REFERENCES auctions(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS deposits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bidder_id INTEGER NOT NULL,
    auction_id INTEGER NOT NULL,
    amount REAL NOT NULL,
    payment_method TEXT,
    transaction_no TEXT,
    status TEXT DEFAULT 'paid',
    refund_time DATETIME,
    remark TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (bidder_id) REFERENCES bidders(id),
    FOREIGN KEY (auction_id) REFERENCES auctions(id),
    UNIQUE(bidder_id, auction_id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS bids (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER NOT NULL,
    bidder_id INTEGER NOT NULL,
    auction_id INTEGER NOT NULL,
    bid_price REAL NOT NULL,
    bid_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    bidder_name TEXT,
    is_valid INTEGER DEFAULT 1,
    invalid_reason TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (item_id) REFERENCES items(id),
    FOREIGN KEY (bidder_id) REFERENCES bidders(id),
    FOREIGN KEY (auction_id) REFERENCES auctions(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS deals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER UNIQUE NOT NULL,
    bidder_id INTEGER NOT NULL,
    auction_id INTEGER NOT NULL,
    deal_price REAL NOT NULL,
    deal_time DATETIME DEFAULT CURRENT_TIMESTAMP,
    status TEXT DEFAULT 'pending',
    payment_status TEXT DEFAULT 'unpaid',
    deposit_status TEXT DEFAULT 'frozen',
    is_default INTEGER DEFAULT 0,
    default_reason TEXT,
    remark TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (item_id) REFERENCES items(id),
    FOREIGN KEY (bidder_id) REFERENCES bidders(id),
    FOREIGN KEY (auction_id) REFERENCES auctions(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    module TEXT NOT NULL,
    operator TEXT DEFAULT 'system',
    ip_address TEXT,
    user_agent TEXT,
    request_data TEXT,
    response_data TEXT,
    status TEXT,
    error_message TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS settlements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    auction_id INTEGER UNIQUE NOT NULL,
    settlement_no TEXT UNIQUE NOT NULL,
    total_deal_amount REAL DEFAULT 0,
    sold_count INTEGER DEFAULT 0,
    unsold_count INTEGER DEFAULT 0,
    deposit_refunded REAL DEFAULT 0,
    deposit_deducted REAL DEFAULT 0,
    payment_status TEXT DEFAULT 'unpaid',
    settlement_status TEXT DEFAULT 'pending',
    details TEXT,
    remark TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (auction_id) REFERENCES auctions(id)
  )`);
});

module.exports = db;
