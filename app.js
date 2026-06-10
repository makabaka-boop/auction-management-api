const express = require('express');
const bodyParser = require('body-parser');
const db = require('./database');

const biddersRouter = require('./routes/bidders');
const auctionsRouter = require('./routes/auctions');
const itemsRouter = require('./routes/items');
const depositsRouter = require('./routes/deposits');
const bidsRouter = require('./routes/bids');
const dealsRouter = require('./routes/deals');
const auditRouter = require('./routes/audit');
const settlementsRouter = require('./routes/settlements');

const app = express();
const PORT = 8039;

app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

app.use((req, res, next) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  next();
});

app.get('/', (req, res) => {
  res.json({
    name: '拍卖管理系统 API',
    version: '1.0.0',
    description: '小型线下拍卖的保证金与出价流水管理服务',
    endpoints: {
      bidders: '/api/bidders',
      auctions: '/api/auctions',
      items: '/api/items',
      deposits: '/api/deposits',
      bids: '/api/bids',
      deals: '/api/deals',
      audit: '/api/audit',
      settlements: '/api/settlements'
    }
  });
});

app.use('/api/bidders', biddersRouter);
app.use('/api/auctions', auctionsRouter);
app.use('/api/items', itemsRouter);
app.use('/api/deposits', depositsRouter);
app.use('/api/bids', bidsRouter);
app.use('/api/deals', dealsRouter);
app.use('/api/audit', auditRouter);
app.use('/api/settlements', settlementsRouter);

app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: '服务器内部错误', message: err.message });
});

app.use((req, res) => {
  res.status(404).json({ error: '接口不存在' });
});

app.listen(PORT, () => {
  console.log(`拍卖管理系统 API 服务已启动，运行在 http://localhost:${PORT}`);
  console.log(`数据库文件: ${__dirname}/auction.db`);
});

module.exports = app;
