import express from 'express';
import cors from 'cors';
import { createHmac, timingSafeEqual, randomInt } from 'node:crypto';
import { pool, tracer } from './db.js';

const SECRET = process.env.TOKEN_SECRET || 'dev-only-secret-change-me-please-0123456789';
const sign = (id) => `${id}.${createHmac('sha256', SECRET).update(String(id)).digest('hex').slice(0, 32)}`;
function verify(tok) {
  const [id, mac] = String(tok || '').split('.');
  if (!id || !mac || !/^\d+$/.test(id)) return null;
  const want = sign(id).split('.')[1];
  return mac.length === want.length && timingSafeEqual(Buffer.from(mac), Buffer.from(want)) ? Number(id) : null;
}

// Tiny in-memory rate limiter. Keyed per STUDENT when a valid token is present, else per IP.
// (A whole class shares one campus Wi-Fi IP, so per-IP limits would lock students out.)
const hits = new Map();
const who = (req) => { const id = verify((req.headers.authorization || '').replace('Bearer ', '')); return id ? 's' + id : 'ip' + req.ip; };
function limit(max, windowMs, scope = 'who') {
  return (req, res, next) => {
    const k = (scope === 'ip' ? 'ip' + req.ip : who(req)) + req.method + req.path, now = Date.now();
    const arr = (hits.get(k) || []).filter((t) => now - t < windowMs);
    arr.push(now); hits.set(k, arr);
    if (arr.length > max) return res.status(429).json({ error: 'Slow down a little and try again.' });
    next();
  };
}
setInterval(() => hits.clear(), 10 * 60 * 1000).unref();

const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => {
    console.error(e.message);
    res.status(500).json({ error: 'Something went wrong on the server.', trace: e.trace || [] });
  });

async function auth(req, res, next) {
  const id = verify((req.headers.authorization || '').replace('Bearer ', ''));
  if (!id) return res.status(401).json({ error: 'Please join first.' });
  req.sid = id; next();
}

const STATUS = `CASE WHEN NOW() - o.created_at < INTERVAL '40 seconds' THEN 'placed'
       WHEN NOW() - o.created_at < INTERVAL '2 minutes' THEN 'preparing'
       ELSE 'ready' END`;

export function makeApp() {
  const app = express();
  app.set('trust proxy', 1);
  const origins = (process.env.WEB_ORIGIN || '*').split(',').map((s) => s.trim());
  app.use(cors({ origin: origins.includes('*') ? true : origins }));
  app.use(express.json({ limit: '10kb' }));
  app.use(limit(300, 60_000));

  app.get('/api/health', wrap(async (_q, res) => { await pool.query('SELECT 1'); res.json({ ok: true }); }));

  app.post('/api/join', limit(400, 60_000, 'ip'), wrap(async (req, res) => {
    const base = String(req.body?.nickname || '').replace(/[^a-zA-Z0-9 _-]/g, '').trim().slice(0, 16);
    if (base.length < 2) return res.status(400).json({ error: 'Pick a nickname of 2 to 16 letters or numbers. Use a made-up name, not your real one.' });
    const { run, trace } = tracer();
    let nick = base, row;
    for (let i = 0; i < 5 && !row; i++) {
      try {
        row = (await run('Create your student row. The wallet starts at ₹300.',
          `INSERT INTO students (nickname) VALUES ($1) RETURNING id, nickname, wallet`, [nick], ['students'])).rows[0];
      } catch (e) {
        if (e.code !== '23505') throw e;
        nick = `${base}#${randomInt(100, 999)}`;
        trace.at(-1).note = 'That nickname is taken (UNIQUE rule). Postgres refused, so we try another.';
      }
    }
    res.json({ token: sign(row.id), student: row, trace });
  }));

  app.get('/api/menu', auth, wrap(async (req, res) => {
    const { run, trace } = tracer();
    const r = await run('Read the menu, and count how many of each dish were sold today.',
      `SELECT m.id, m.name, m.category, m.emoji, m.price, m.is_veg, m.daily_limit,
       CASE WHEN m.daily_limit IS NULL THEN NULL
            ELSE m.daily_limit - COALESCE(SUM(oi.qty) FILTER (WHERE o.created_at::date = CURRENT_DATE), 0) END AS left
FROM menu_items m
LEFT JOIN order_items oi ON oi.item_id = m.id
LEFT JOIN orders o ON o.id = oi.order_id
GROUP BY m.id
ORDER BY m.id`, [], ['menu_items', 'order_items', 'orders'],
      (r) => `Found ${r.rowCount} dishes. For limited ones, "left" is the daily limit minus what was sold today.`);
    const me = await run('Read your wallet.', `SELECT id, nickname, wallet FROM students WHERE id = $1`, [req.sid], ['students'],
      (r) => r.rows[0] ? `Your wallet holds ₹${r.rows[0].wallet}.` : 'No such student.');
    if (!me.rows[0]) return res.status(401).json({ error: 'Please join again.' });
    res.json({ items: r.rows.map((x) => ({ ...x, left: x.left === null ? null : Number(x.left) })), student: me.rows[0], trace });
  }));

  app.post('/api/orders', limit(30, 60_000), auth, wrap(async (req, res) => {
    const lines = Array.isArray(req.body?.items) ? req.body.items : [];
    const clean = lines.map((l) => ({ id: Number(l.id), qty: Number(l.qty) }))
      .filter((l) => Number.isInteger(l.id) && Number.isInteger(l.qty) && l.qty > 0 && l.qty <= 20);
    if (!clean.length || clean.length > 10) return res.status(400).json({ error: 'Your cart is empty or too big.' });
    const client = await pool.connect();
    const { run, trace } = tracer(client);
    try {
      const today = await run('Rule: at most 15 orders per student per day.',
        `SELECT COUNT(*)::int AS n FROM orders WHERE student_id = $1 AND created_at::date = CURRENT_DATE`, [req.sid], ['orders'],
        (r) => `You have placed ${r.rows[0].n} of 15 orders today, so this one is allowed.`);
      if (today.rows[0].n >= 15) return res.status(429).json({ error: 'That is 15 orders today. Come back tomorrow, or use Reset my data.', trace });
      await run('Start a transaction. Everything below succeeds together, or none of it happens.', 'BEGIN');
      const ids = clean.map((l) => l.id);
      const items = await run('Lock the dishes you ordered, so nobody else can grab the last portion at the same moment.',
        `SELECT id, name, price, daily_limit FROM menu_items WHERE id = ANY($1) ORDER BY id FOR UPDATE`, [ids], ['menu_items'],
        (r) => `Locked ${r.rowCount} dish${r.rowCount === 1 ? '' : 'es'}: ${r.rows.map((x) => x.name).join(', ')}. Others wait until COMMIT.`);
      if (items.rows.length !== new Set(ids).size) throw Object.assign(new Error('Unknown dish.'), { user: 'One of those dishes does not exist.' });
      const sold = await run('Count how many of the limited dishes are already sold today.',
        `SELECT oi.item_id, SUM(oi.qty)::int AS sold
FROM order_items oi JOIN orders o ON o.id = oi.order_id
WHERE oi.item_id = ANY($1) AND o.created_at::date = CURRENT_DATE
GROUP BY oi.item_id`, [ids], ['order_items', 'orders'],
        (r) => r.rowCount ? `Already sold today: ${r.rows.map((x) => `${x.sold} of dish #${x.item_id}`).join(', ')}.` : 'None of these dishes have been sold today yet.');
      const soldMap = Object.fromEntries(sold.rows.map((r) => [r.item_id, r.sold]));
      let total = 0;
      for (const it of items.rows) {
        const qty = clean.filter((l) => l.id === it.id).reduce((a, l) => a + l.qty, 0);
        total += it.price * qty;
        if (it.daily_limit !== null && (soldMap[it.id] || 0) + qty > it.daily_limit)
          throw Object.assign(new Error('sold out'), { user: `Sold out: only ${Math.max(0, it.daily_limit - (soldMap[it.id] || 0))} ${it.name} left today.` });
      }
      const order = await run('Save the order.', `INSERT INTO orders (student_id, total) VALUES ($1, $2) RETURNING id, student_id, total, created_at`, [req.sid, total], ['orders'],
        (r) => `Added order #${r.rows[0].id} for ${'₹' + total}. The database gave it the next free id.`);
      for (const l of clean) {
        const it = items.rows.find((x) => x.id === l.id);
        await run(`Save one line of the order: ${l.qty} × ${it.name}.`,
          `INSERT INTO order_items (order_id, item_id, qty, unit_price) VALUES ($1, $2, $3, $4) RETURNING *`,
          [order.rows[0].id, l.id, l.qty, it.price], ['order_items'],
          () => `Added 1 row linking order #${order.rows[0].id} to ${it.name}. The price is copied, so a later price change will not rewrite history.`);
      }
      await run('Charge your wallet. If the balance would go below 0, the CHECK rule refuses.',
        `UPDATE students SET wallet = wallet - $1 WHERE id = $2 RETURNING id, nickname, wallet`, [total, req.sid], ['students'],
        (r) => `Wallet went from ₹${r.rows[0].wallet + total} to ₹${r.rows[0].wallet}.`);
      await run('All steps worked. Make them permanent.', 'COMMIT');
      res.json({ ok: true, orderId: order.rows[0].id, total, trace });
    } catch (e) {
      let rolled = true;
      try { await run('Something failed, so undo everything since BEGIN. No order, no charge.', 'ROLLBACK'); } catch { rolled = false; }
      const msg = e.user || (e.code === '23514' ? 'Not enough money in your wallet. The database refused the charge, so the whole order was undone.' : null);
      if (!msg) { console.error(e.message); return res.status(500).json({ error: 'Something went wrong on the server.', trace }); }
      res.status(409).json({ ok: false, error: msg, rolledBack: rolled, trace });
    } finally { client.release(); }
  }));

  app.get('/api/me/orders', auth, wrap(async (req, res) => {
    const { run, trace } = tracer();
    const r = await run('Read your orders, newest first, with every dish in each.',
      `SELECT o.id, o.total, o.created_at, ${STATUS} AS status,
       STRING_AGG(oi.qty || ' × ' || m.name, ', ' ORDER BY m.name) AS items
FROM orders o
JOIN order_items oi ON oi.order_id = o.id
JOIN menu_items m ON m.id = oi.item_id
WHERE o.student_id = $1
GROUP BY o.id
ORDER BY o.created_at DESC
LIMIT 10`, [req.sid], ['orders', 'order_items', 'menu_items'],
      (r) => r.rowCount ? `Found ${r.rowCount} of your orders. JOIN stitched three tables into one readable line each.` : 'You have no orders yet.');
    res.json({ orders: r.rows, trace });
  }));

  app.get('/api/board', auth, wrap(async (_req, res) => {
    const { run, trace } = tracer();
    const top = await run('Which dishes did the whole cohort order most today? (GROUP BY + SUM)',
      `SELECT m.emoji, m.name, SUM(oi.qty)::int AS sold
FROM order_items oi
JOIN orders o ON o.id = oi.order_id
JOIN menu_items m ON m.id = oi.item_id
WHERE o.created_at::date = CURRENT_DATE
GROUP BY m.id
ORDER BY sold DESC, m.name
LIMIT 5`, [], ['order_items', 'orders', 'menu_items'],
      (r) => r.rowCount ? `Counted every student's orders into ${r.rowCount} buckets, one per dish, biggest first.` : 'Nobody has ordered today yet.');
    const live = await run('Latest orders from every student, live.',
      `SELECT o.id, s.nickname, o.total, ${STATUS} AS status, o.created_at,
       STRING_AGG(oi.qty || ' × ' || m.name, ', ' ORDER BY m.name) AS items
FROM orders o
JOIN students s ON s.id = o.student_id
JOIN order_items oi ON oi.order_id = o.id
JOIN menu_items m ON m.id = oi.item_id
GROUP BY o.id, s.nickname
ORDER BY o.created_at DESC
LIMIT 8`, [], ['orders', 'students', 'order_items', 'menu_items'],
      (r) => `Found the latest ${r.rowCount} orders from the whole batch, including other students.`);
    const stats = await run('Totals for the day.',
      `SELECT COUNT(*)::int AS orders, COUNT(DISTINCT student_id)::int AS students, COALESCE(SUM(total), 0)::int AS revenue
FROM orders WHERE created_at::date = CURRENT_DATE`, [], ['orders'],
      (r) => `Today: ${r.rows[0].orders} orders from ${r.rows[0].students} students, ₹${r.rows[0].revenue} in total.`);
    res.json({ top: top.rows, live: live.rows, stats: stats.rows[0], trace });
  }));

  app.post('/api/me/topup', limit(20, 60_000), auth, wrap(async (req, res) => {
    const { run, trace } = tracer();
    const r = await run('Add ₹100 to your wallet (capped at ₹1000).',
      `UPDATE students SET wallet = LEAST(wallet + 100, 1000) WHERE id = $1 RETURNING id, nickname, wallet`, [req.sid], ['students'],
      (r) => `Wallet is now ₹${r.rows[0].wallet}.`);
    res.json({ student: r.rows[0], trace });
  }));

  app.post('/api/me/reset', limit(10, 60_000), auth, wrap(async (req, res) => {
    const { run, trace } = tracer();
    const d = await run('Delete all your orders. ON DELETE CASCADE also removes their order lines.',
      `DELETE FROM orders WHERE student_id = $1 RETURNING id`, [req.sid], ['orders', 'order_items'],
      (r) => `Deleted ${r.rowCount} order${r.rowCount === 1 ? '' : 's'}, and their order lines went with them automatically.`);
    const u = await run('Put your wallet back to ₹300.', `UPDATE students SET wallet = 300 WHERE id = $1 RETURNING id, nickname, wallet`, [req.sid], ['students'],
      () => 'Wallet is back to ₹300.');
    res.json({ student: u.rows[0], deleted: d.rowCount, trace });
  }));

  app.use('/api', (_q, res) => res.status(404).json({ error: 'Not found.' }));
  return app;
}
