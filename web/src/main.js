const API = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/$/, '');
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const inr = (n) => '₹' + Number(n).toLocaleString('en-IN');
const KEY = 'cc.session.v2';
const mkey = () => 'cc.missions.v2.' + (S.nonce || 'none');

const S = {
  token: null, me: null, menu: [], cat: 'All', tab: 'menu', cart: {}, board: null, orders: null,
  trace: null, tracedFor: null, xray: true, busy: false,
  missions: {}, nonce: null,
};
try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) { S.token = s.token; S.me = s.me; S.nonce = s.nonce; S.missions = JSON.parse(localStorage.getItem(mkey()) || '{}'); } } catch {}

const GROUPS = {
  DDL: ['DDL', 'defines the structure', 'Creates or changes tables. You will write it from Module 1.'],
  DML: ['DML', 'changes data', 'Adds, edits or deletes rows. INSERT, UPDATE, DELETE.'],
  DQL: ['DQL', 'reads data', 'Asks questions. SELECT. Nothing changes.'],
  TCL: ['TCL', 'groups steps together', 'BEGIN, COMMIT, ROLLBACK. Module 4.'],
  DCL: ['DCL', 'controls who can do what', 'GRANT, REVOKE. Module 4.'],
};
const MISSIONS = [
  { id: 'order', icon: '🛒', t: 'Place your first order', d: 'Add a Masala Dosa and a Masala Chai to your cart, then tap Place order. Then read the X-ray on the right, step by step.',
    learn: 'One tap became many SQL steps inside a single transaction. The order, its lines and the wallet charge are saved together, or not at all.' },
  { id: 'refresh', icon: '🔄', t: 'Refresh the page', d: 'Reload this browser tab, then open My orders. Your order should still be there.',
    learn: 'The page forgot everything, but the database did not. Stored data survives refreshes, closed tabs and server restarts.' },
  { id: 'board', icon: '📡', t: 'See the whole batch', d: 'Open the Live board. You will see orders from other students too.',
    learn: 'Other students\' orders appear because everyone reads the same tables. That is why a spreadsheet on one laptop cannot run a product.' },
  { id: 'fail', icon: '💥', t: 'Break it on purpose', d: 'Order something you cannot afford. Watch the database refuse, and undo everything.',
    learn: 'Postgres refused to let your wallet go below ₹0 (a CHECK rule), then ROLLBACK undid the order. The rule lives in the database, so no buggy app can break it.' },
];
const done = (id) => !!S.missions[id];
function complete(id) {
  if (done(id)) return;
  S.missions[id] = 1; localStorage.setItem(mkey(), JSON.stringify(S.missions));
  S.learn = MISSIONS.find((m) => m.id === id);
  toast(`Mission ${MISSIONS.findIndex((m) => m.id === id) + 1} done ✓`, 'ok');
}

/* ---------- API ---------- */
let wakeTimer;
async function api(path, opts = {}) {
  const wake = setTimeout(() => showWake(true), 2500);
  try {
    const res = await fetch(API + path, {
      method: opts.method || 'GET',
      headers: { 'content-type': 'application/json', ...(S.token ? { authorization: `Bearer ${S.token}` } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && S.token && path !== '/api/join') { logout(); throw Object.assign(new Error('Please join again.'), { handled: true }); }
    return { status: res.status, ok: res.ok, data };
  } finally { clearTimeout(wake); showWake(false); }
}
function showWake(on) {
  let w = $('.wake');
  if (on && !w) { document.body.insertAdjacentHTML('beforeend', `<div class="wake"><div><div class="spin"></div><b>Waking up the server…</b><p style="color:#78716c">The free server sleeps when nobody is using it. This takes up to a minute the first time.</p></div></div>`); }
  if (!on && w) w.remove();
}
function toast(msg, kind = '') {
  let t = $('.toast'); if (!t) { document.body.insertAdjacentHTML('beforeend', '<div class="toast"></div>'); t = $('.toast'); }
  t.textContent = msg; t.className = 'toast show ' + kind; clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = 'toast'), 3800);
}
function setTrace(trace, label, endpoint) { S.trace = trace || null; S.tracedFor = { label, endpoint }; }
function logout() { localStorage.removeItem(KEY); localStorage.removeItem(mkey()); S.token = S.me = S.nonce = null; S.missions = {}; S.learn = null; S.trace = null; S.cart = {}; S.orders = S.board = null; render(); }

/* ---------- data actions ---------- */
async function loadMenu(trace = false) {
  const r = await api('/api/menu');
  if (!r.ok) return;
  S.menu = r.data.items; S.me = r.data.student; save();
  if (trace) setTrace(r.data.trace, 'You opened the menu', 'GET /api/menu');
}
const save = () => localStorage.setItem(KEY, JSON.stringify({ token: S.token, me: S.me, nonce: S.nonce }));

async function join(nick) {
  const r = await api('/api/join', { method: 'POST', body: { nickname: nick } });
  if (!r.ok) { toast(r.data.error || 'Could not join.', 'bad'); return; }
  S.token = r.data.token; S.me = r.data.student; S.nonce = Math.random().toString(36).slice(2); S.missions = {}; S.learn = null; save();
  await loadMenu(); setTrace(r.data.trace, 'You joined CampusCanteen', 'POST /api/join');
  render();
}

async function place() {
  const items = Object.entries(S.cart).map(([id, qty]) => ({ id: Number(id), qty }));
  if (!items.length || S.busy) return;
  S.busy = true; render();
  try {
    const r = await api('/api/orders', { method: 'POST', body: { items } });
    setTrace(r.data.trace, r.ok ? `You placed order #${r.data.orderId}` : 'Your order was refused', 'POST /api/orders');
    S.lastResult = r.ok ? { ok: true, msg: `Order #${r.data.orderId} saved. ${inr(r.data.total)} charged.` } : { ok: false, msg: r.data.error };
    if (r.ok) { S.cart = {}; complete('order'); toast(`Order #${r.data.orderId} placed`, 'ok'); S.orders = null; }
    else { toast(r.data.error || 'Order failed', 'bad'); if (r.status === 409 && r.data.rolledBack && /wallet/i.test(r.data.error)) complete('fail'); }
    await loadMenu();
  } catch (e) { if (!e.handled) toast('Network problem. Try again.', 'bad'); }
  S.busy = false; render();
}

async function showTab(tab) {
  S.tab = tab; render();
  if (tab === 'orders') {
    const r = await api('/api/me/orders'); S.orders = r.data.orders || [];
    setTrace(r.data.trace, 'You opened My orders', 'GET /api/me/orders');
    if (done('order') && sessionStorage.getItem('cc.reloaded') && S.orders.length) complete('refresh');
  }
  if (tab === 'board') {
    const r = await api('/api/board'); S.board = r.data;
    setTrace(r.data.trace, 'You opened the Live board', 'GET /api/board'); complete('board');
  }
  if (tab === 'menu') { await loadMenu(true); }
  render();
}

/* ---------- X-ray ---------- */
function hl(sql) {
  let h = esc(sql);
  h = h.replace(/('(?:[^']|'')*')/g, '<span class="str">$1</span>');
  h = h.replace(/\b(SELECT|FROM|WHERE|JOIN|LEFT|ON|GROUP BY|ORDER BY|LIMIT|INSERT INTO|VALUES|UPDATE|SET|DELETE|RETURNING|BEGIN|COMMIT|ROLLBACK|AND|AS|FOR UPDATE|CASE|WHEN|THEN|ELSE|END|FILTER|ANY|DESC|COUNT|SUM|COALESCE|STRING_AGG|DISTINCT|LEAST|NOW|INTERVAL|CURRENT_DATE|NULL|IS)\b/g, '<span class="kw">$1</span>');
  return h;
}
const RULES = {
  students_wallet_check: 'Rule broken: a wallet can never go below ₹0.',
  students_nickname_key: 'Rule broken: every nickname must be unique.',
  menu_items_price_check: 'Rule broken: a price must be above ₹0.',
  order_items_qty_check: 'Rule broken: quantity must be at least 1.',
};
function xrayHtml() {
  if (!S.trace) return `<div class="intro"><div class="big">🩻</div><b>This is the database, in slow motion.</b>
    <p>Every tap in the app turns into SQL, the language Postgres understands. Do something on the left and each step appears here, with what it did.</p>
    <div class="legend">${Object.entries(GROUPS).map(([k, g]) => `<span class="tag ${k}">${k}</span><span><b>${g[1]}</b><small>${g[2]}</small></span>`).join('')}</div></div>`;
  const t = S.trace, f = S.tracedFor || {};
  const errAt = t.findIndex((s) => s.error);
  const failed = errAt >= 0;
  const added = t.filter((s) => s.group === 'DML' && !s.error).length;
  const head = failed
    ? `<div class="verdict bad"><div class="vi">🛑</div><div><b>Refused at step ${errAt + 1}</b><span>${esc(RULES[t[errAt].constraint] || t[errAt].error)} Postgres undid every earlier step, so nothing was saved.</span></div></div>`
    : `<div class="verdict ok"><div class="vi">✅</div><div><b>Done in ${t.length} step${t.length === 1 ? '' : 's'}</b><span>${added ? `${added} write${added === 1 ? '' : 's'} saved to the database.` : 'Only reads. Nothing was changed.'}</span></div></div>`;
  const flow = `<div class="flow"><div><b>You</b>${esc(f.label || '')}</div><i>→</i><div><b>App asks</b><code>${esc(f.endpoint || '')}</code></div><i>→</i><div><b>Postgres</b>${t.length} step${t.length === 1 ? '' : 's'}</div></div>`;
  const steps = t.map((s, i) => {
    const undone = failed && !s.error && s.group === 'DML';
    const open = s.error || (s.group === 'DML' && !failed) ? 'open' : '';
    const g = GROUPS[s.group];
    const rows = s.rows?.length ? `<div class="result"><div class="h">${s.group === 'DML' ? (undone ? 'Written, then undone by ROLLBACK' : 'The row as it is now') : 'First rows returned'}</div>${table(s.rows, s.group === 'DML')}</div>` : '';
    const out = s.error
      ? `<div class="out bad"><b>Refused.</b> ${esc(RULES[s.constraint] || 'Postgres could not do this step.')}</div>`
      : `<div class="out ${undone ? 'undo' : 'ok'}">${undone ? '↩ <b>Later undone.</b> ' : ''}${esc(s.outcome || '')}</div>`;
    return `<div class="step ${s.group} ${s.error ? 'err' : ''} ${undone ? 'undone' : ''} ${open}">
      <div class="rail"><span class="no">${i + 1}</span></div>
      <div class="body"><div class="top"><span class="tag ${s.group}">${s.group}</span><span class="ms2">${s.ms ?? ''}ms</span></div>
      <div class="nt">${esc(s.note)}</div>${out}
      <button class="showsql" data-toggle>${open ? 'Hide' : 'Show'} the SQL</button>
      <div class="sqlbox">${s.tables?.length ? `<div class="tchips">Touches ${s.tables.map((x) => `<span>${x}</span>`).join('')}</div>` : ''}<pre>${hl(s.sql)}</pre><div class="why"><b>${g[0]}</b> ${g[1]}.</div>${rows}${s.error ? `<div class="errbox">Postgres said: ${esc(s.error)}</div>` : ''}</div></div></div>`;
  }).join('');
  return `${flow}${head}<div class="timeline">${steps}</div>`;
}
function table(rows, highlight) {
  const cols = Object.keys(rows[0]);
  const v = (x) => (x instanceof Object ? JSON.stringify(x) : /^\d{4}-\d\d-\d\dT/.test(String(x)) ? String(x).slice(0, 19).replace('T', ' ') : x);
  return `<table><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr class="${highlight ? 'hl' : ''}">${cols.map((c) => `<td>${esc(v(r[c]))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

/* ---------- Views ---------- */
function joinView() {
  return `<div class="join"><div class="join-card"><div class="join-hero">🍛</div><h1>Skip the canteen queue</h1>
  <p>A real pre-order app, shared with your whole batch. Order lunch with ₹300 of play money, and watch the database work behind every tap.</p>
  <div class="join-steps"><div><i>🛒</i><span>Order food from the canteen menu</span></div><div><i>🩻</i><span>Open the X-ray to see the SQL behind each tap</span></div><div><i>👥</i><span>Watch other students' orders arrive live</span></div></div>
  <form id="jf"><input id="nick" maxlength="16" placeholder="Your nickname (made-up, not your real name)" autocomplete="off" required><button class="btn pri" style="width:100%;padding:12px">Join and order →</button></form>
  <div class="warn">Please do not use your real name or any personal detail. Everyone in the batch can see nicknames and orders on the Live board.</div></div></div>`;
}
function missionsHtml() {
  const n = MISSIONS.filter((m) => done(m.id)).length;
  const cur = MISSIONS.findIndex((m) => !done(m.id));
  const learn = S.learn ? `<div class="learn"><div><b>${S.learn.icon} What you just saw</b><p>${S.learn.learn}</p></div><button class="x" data-act="dismiss" aria-label="Dismiss">×</button></div>` : '';
  if (n === MISSIONS.length) return `${learn}<div class="win"><div class="trophy">🏆</div><div><h3>All 4 missions done</h3><p>You just used tables, rows, a transaction, a shared database and a rule that said no. Keep playing, or head back to the lesson.</p></div></div>`;
  const m = MISSIONS[cur];
  return `${learn}<section class="missions"><div class="mhead"><b>Your missions</b><span>${n} of ${MISSIONS.length} done</span></div>
  <div class="mstrip">${MISSIONS.map((x, i) => `<div class="mp ${done(x.id) ? 'done' : i === cur ? 'cur' : ''}"><i>${done(x.id) ? '✓' : x.icon}</i><span>${x.t}</span></div>`).join('')}</div>
  <div class="mcard"><div class="mnum">Mission ${cur + 1}</div><h3>${m.t}</h3><p>${m.d}</p>
  ${m.id === 'fail' ? '<button class="btn pri sm" data-act="failcart">Fill my cart with 3 Chicken Biryani (₹420)</button>' : ''}${m.id === 'refresh' ? '<button class="btn pri sm" data-act="reload">Reload the page now</button>' : ''}${m.id === 'board' ? '<button class="btn pri sm" data-tab="board">Open the Live board</button>' : ''}</div></section>`;
}
function menuView() {
  const cats = ['All', ...new Set(S.menu.map((m) => m.category))];
  const list = S.menu.filter((m) => S.cat === 'All' || m.category === S.cat);
  const lines = Object.entries(S.cart).map(([id, q]) => ({ ...S.menu.find((m) => m.id == id), q })).filter((x) => x.id);
  const total = lines.reduce((a, l) => a + l.price * l.q, 0);
  return `<div class="cats">${cats.map((c) => `<button class="${c === S.cat ? 'on' : ''}" data-cat="${c}">${c}</button>`).join('')}</div>
  <div class="grid">${list.map((m) => { const q = S.cart[m.id] || 0, out = m.left !== null && m.left <= 0;
    return `<div class="dish c-${m.category} ${out ? 'soldout' : ''}"><div class="em">${m.emoji}</div><b>${esc(m.name)}</b><div class="meta"><span class="dot ${m.is_veg ? 'v' : 'n'}"></span>${m.category}${m.left !== null ? ` · <span class="${m.left <= 3 ? 'low' : ''}">${out ? 'sold out' : m.left + ' left today'}</span>` : ''}</div>
    <div class="foot"><span class="price">${inr(m.price)}</span>${out ? '' : q ? `<div class="stepper"><button data-dec="${m.id}" aria-label="Remove one">−</button><b>${q}</b><button data-inc="${m.id}" aria-label="Add one">+</button></div>` : `<button class="btn sm pri" data-inc="${m.id}">Add</button>`}</div></div>`; }).join('')}</div>
  ${lines.length ? `<div class="cart"><div class="lines">${lines.map((l) => `${l.q} × ${esc(l.name)}`).join(' · ')}</div><div class="row"><b style="font-size:17px">${inr(total)}</b>${total > S.me.wallet ? `<span class="need">Wallet has only ${inr(S.me.wallet)}</span>` : ''}<span><button class="btn sm" data-act="clear">Clear</button> <button class="btn pri" data-act="place" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Placing…' : 'Place order'}</button></span></div></div>` : ''}`;
}
function ordersView() {
  if (!S.orders) return `<div class="empty">Loading…</div>`;
  if (!S.orders.length) return `<div class="empty">No orders yet. Add a dish from the menu and place one.</div>`;
  return `<ul class="feed card">${S.orders.map(orderRow).join('')}</ul><button class="btn sm" data-act="reset">Reset my data</button> <button class="btn sm" data-act="topup">Add ₹100 to wallet</button>`;
}
const stage = { placed: 1, preparing: 2, ready: 3 };
function orderRow(o, who) {
  return `<li><div style="flex:1;min-width:0"><span class="who">${who ? esc(o.nickname) + ' · ' : ''}#${o.id}</span> ${inr(o.total)}<small>${esc(o.items)}</small><div class="track">${[1, 2, 3].map((i) => `<i class="${i <= stage[o.status] ? 'on' : ''}"></i>`).join('')}</div></div><span class="st ${o.status}">${o.status}</span></li>`;
}
function boardView() {
  const b = S.board; if (!b) return `<div class="empty">Loading…</div>`;
  const max = Math.max(1, ...b.top.map((t) => t.sold));
  return `<div class="stats"><div class="stat"><b>${b.stats.orders}</b><span>orders today</span></div><div class="stat"><b>${b.stats.students}</b><span>students ordering</span></div><div class="stat"><b>${inr(b.stats.revenue)}</b><span>total sales</span></div></div>
  <div class="card"><h3>🔥 Most ordered today</h3>${b.top.length ? b.top.map((t) => `<div class="rank"><span style="width:150px">${t.emoji} ${esc(t.name)}</span><div class="bar"><i style="width:${(t.sold / max) * 100}%"></i></div><b>${t.sold}</b></div>`).join('') : '<div class="empty">No orders yet today. Be the first.</div>'}</div>
  <div class="card"><h3>📡 Live orders from the whole batch</h3><ul class="feed">${b.live.map((o) => orderRow(o, true)).join('') || '<div class="empty">Nothing yet.</div>'}</ul></div>`;
}
function appView() {
  const body = { menu: menuView, orders: ordersView, board: boardView }[S.tab]();
  return `<header class="hdr"><div class="hdr-in"><div class="logo"><i>🍛</i>CampusCanteen</div><div class="sp"></div>
    <div class="chip wal" title="Your wallet">👛 ${inr(S.me.wallet)}</div><div class="chip" title="You">${esc(S.me.nickname)}</div>
    <button class="btn sm ${S.xray ? 'dark' : ''}" data-act="xray">🩻 X-ray ${S.xray ? 'on' : 'off'}</button><button class="btn sm" data-act="logout">Leave</button></div></header>
  <div class="shell ${S.xray ? 'x' : ''}"><main>${missionsHtml()}
    <div class="tabs" role="tablist">${[['menu', '🍽️ Menu'], ['orders', '📦 My orders'], ['board', '📡 Live board']].map(([k, l]) => `<button role="tab" class="${S.tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>${body}</main>
    ${S.xray ? `<aside class="xray" aria-label="Database X-ray"><h2>🩻 X-ray</h2><div class="sub">${S.trace ? 'What the database just did for you, step by step' : 'See the database behind every tap'}</div>${xrayHtml()}</aside>` : ''}</div>`;
}

/* ---------- render + events ---------- */
function render() {
  const y = window.scrollY, xr = $('.xray')?.scrollTop || 0;
  $('#app').innerHTML = S.token && S.me ? appView() : joinView();
  window.scrollTo(0, y); if ($('.xray')) $('.xray').scrollTop = xr;
}
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-tab],[data-cat],[data-inc],[data-dec],[data-act],[data-toggle]'); if (!el) return;
  const d = el.dataset;
  if (d.toggle !== undefined) { const st = el.closest('.step'); st.classList.toggle('open'); el.textContent = (st.classList.contains('open') ? 'Hide' : 'Show') + ' the SQL'; return; }
  if (d.tab) return showTab(d.tab);
  if (d.cat) { S.cat = d.cat; return render(); }
  if (d.inc) { S.cart[d.inc] = Math.min(20, (S.cart[d.inc] || 0) + 1); return render(); }
  if (d.dec) { S.cart[d.dec] = (S.cart[d.dec] || 1) - 1; if (S.cart[d.dec] <= 0) delete S.cart[d.dec]; return render(); }
  switch (d.act) {
    case 'place': return place();
    case 'clear': S.cart = {}; return render();
    case 'xray': S.xray = !S.xray; return render();
    case 'logout': return logout();
    case 'dismiss': S.learn = null; return render();
    case 'reload': sessionStorage.setItem('cc.reloaded', '1'); return location.reload();
    case 'failcart': { const b = S.menu.find((m) => /Chicken Biryani/.test(m.name)); S.cart = b ? { [b.id]: 3 } : {}; S.tab = 'menu'; render(); return toast('Cart filled. Now tap Place order.'); }
    case 'topup': { const r = await api('/api/me/topup', { method: 'POST' }); S.me = r.data.student; save(); setTrace(r.data.trace, 'You topped up your wallet', 'POST /api/me/topup'); return render(); }
    case 'reset': { const r = await api('/api/me/reset', { method: 'POST' }); S.me = r.data.student; save(); S.orders = []; setTrace(r.data.trace, 'You reset your data', 'POST /api/me/reset'); toast('Your orders are deleted and your wallet is back to ₹300.'); return render(); }
  }
});
document.addEventListener('submit', (e) => { if (e.target.id === 'jf') { e.preventDefault(); join($('#nick').value); } });

if (performance.getEntriesByType('navigation')[0]?.type === 'reload') sessionStorage.setItem('cc.reloaded', '1');
setInterval(async () => { if (S.token && S.tab === 'board' && !document.hidden && !S.busy) { const r = await api('/api/board').catch(() => null); if (r?.ok) { S.board = r.data; render(); } } }, 8000);

(async function start() {
  render();
  if (S.token) { await loadMenu(); S.tab = 'menu'; render(); }
})();
