const API = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/$/, '');
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const inr = (n) => '₹' + Number(n).toLocaleString('en-IN');
const KEY = 'cc.session.v1', MKEY = 'cc.missions.v1';

const S = {
  token: null, me: null, menu: [], cat: 'All', tab: 'menu', cart: {}, board: null, orders: null,
  trace: null, tracedFor: null, xray: true, busy: false,
  missions: JSON.parse(localStorage.getItem(MKEY) || '{}'),
};
try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) { S.token = s.token; S.me = s.me; } } catch {}

const GROUPS = {
  DDL: ['DDL', 'defines the structure', 'Creates or changes tables. You will write it from Module 1.'],
  DML: ['DML', 'changes data', 'Adds, edits or deletes rows. INSERT, UPDATE, DELETE.'],
  DQL: ['DQL', 'reads data', 'Asks questions. SELECT. Nothing changes.'],
  TCL: ['TCL', 'groups steps together', 'BEGIN, COMMIT, ROLLBACK. Module 4.'],
  DCL: ['DCL', 'controls who can do what', 'GRANT, REVOKE. Module 4.'],
};
const MISSIONS = [
  { id: 'order', t: 'Place your first order', d: 'Add a Masala Dosa and a Masala Chai, then tap Place order. Watch what the database does.' },
  { id: 'refresh', t: 'Refresh the page', d: 'Reload the browser tab, then open My orders. Your order is still there. Why?' },
  { id: 'board', t: 'See everyone else', d: 'Open Live board. Orders from other students appear because they share one database.' },
  { id: 'fail', t: 'Break it on purpose', d: 'Order something you cannot afford. See the database refuse and undo everything.' },
];
const done = (id) => !!S.missions[id];
function complete(id) {
  if (done(id)) return;
  S.missions[id] = 1; localStorage.setItem(MKEY, JSON.stringify(S.missions));
  const n = MISSIONS.findIndex((m) => m.id === id);
  toast(`Mission ${n + 1} done ✓`, 'ok');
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
function logout() { localStorage.removeItem(KEY); S.token = S.me = null; S.cart = {}; render(); }

/* ---------- data actions ---------- */
async function loadMenu(trace = false) {
  const r = await api('/api/menu');
  if (!r.ok) return;
  S.menu = r.data.items; S.me = r.data.student; save();
  if (trace) setTrace(r.data.trace, 'You opened the menu', 'GET /api/menu');
}
const save = () => localStorage.setItem(KEY, JSON.stringify({ token: S.token, me: S.me }));

async function join(nick) {
  const r = await api('/api/join', { method: 'POST', body: { nickname: nick } });
  if (!r.ok) { toast(r.data.error || 'Could not join.', 'bad'); return; }
  S.token = r.data.token; S.me = r.data.student; save();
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
function xrayHtml() {
  if (!S.trace) return `<div class="intro"><b>This panel is the database, in slow motion.</b><br>Every tap in the app becomes SQL, and SQL is what Postgres actually understands. Do something on the left and watch it appear here.
    <div class="legend">${Object.entries(GROUPS).map(([k, g]) => `<span class="tag ${k}">${k}</span><span><b>${g[1]}</b><br><small style="color:#94a3b8">${g[2]}</small></span>`).join('')}</div></div>`;
  const t = S.trace, f = S.tracedFor || {};
  const failed = t.some((s) => s.error);
  const writes = t.filter((s) => s.group === 'DML' && !s.error).length;
  const groups = [...new Set(t.map((s) => s.group))];
  const summary = failed
    ? `<div class="sum bad"><b>Refused.</b> Postgres blocked a step, so it undid the rest. Nothing was saved.</div>`
    : `<div class="sum ok"><b>${t.length} SQL ${t.length === 1 ? 'statement' : 'statements'}</b> ran${writes ? `, ${writes} changed data` : ', none changed data'}. ${groups.map((g) => `<span class="tag ${g}">${g}</span>`).join(' ')}</div>`;
  const flow = `<div class="flow"><div><b>1 · You</b>${esc(f.label || '')}</div><div class="ar">→</div><div><b>2 · The app asks</b><code>${esc(f.endpoint || '')}</code></div><div class="ar">→</div><div><b>3 · Postgres runs</b>${t.length} step${t.length === 1 ? '' : 's'} below</div></div>`;
  const steps = t.map((s, i) => {
    const open = s.error || s.group === 'DML' || s.group === 'TCL' && /ROLLBACK|COMMIT/.test(s.sql) ? 'open' : '';
    const g = GROUPS[s.group];
    const rows = s.rows?.length ? `<div class="result"><div class="h">${s.group === 'DML' ? (failed ? 'Row(s) written, then UNDONE by ROLLBACK' : 'Row(s) now in the table') : 'Rows returned'} (${s.count})</div>${table(s.rows, s.group === 'DML')}</div>` : '';
    return `<div class="step ${s.error ? 'err' : ''} ${open} fresh"><button class="step-h" data-toggle><span class="no">${i + 1}</span><span class="tag ${s.group}">${s.group}</span><span class="nt">${esc(s.note)}</span><span class="ms2">${s.ms ?? ''}ms</span><span class="chev">›</span></button>
      <div class="step-b">${s.tables?.length ? `<div class="tchips">${s.tables.map((x) => `<span>${x}</span>`).join('')}</div>` : ''}<pre>${hl(s.sql)}</pre><div class="why"><b>${g[0]}</b> ${g[1]}.</div>${rows}${s.error ? `<div class="errbox">✗ PostgreSQL said: ${esc(s.error)}</div>` : ''}</div></div>`;
  }).join('');
  return `${flow}${summary}${steps}`;
}
function table(rows, highlight) {
  const cols = Object.keys(rows[0]);
  const v = (x) => (x instanceof Object ? JSON.stringify(x) : /^\d{4}-\d\d-\d\dT/.test(String(x)) ? String(x).slice(0, 19).replace('T', ' ') : x);
  return `<table><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr class="${highlight ? 'hl' : ''}">${cols.map((c) => `<td>${esc(v(r[c]))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

/* ---------- Views ---------- */
function joinView() {
  return `<div class="join"><div class="join-card"><h1>Skip the canteen queue 🍛</h1>
  <p>CampusCanteen is a real, shared pre-order app. Pick a nickname, order lunch, and watch the database work behind every tap. It is the kind of app you will learn to build in this course.</p>
  <div class="pills"><span>🗃️ real PostgreSQL</span><span>👥 shared with your batch</span><span>🩻 X-ray mode</span><span>💸 ₹300 play money</span></div>
  <form id="jf"><input id="nick" maxlength="16" placeholder="Your nickname (made-up, not your real name)" autocomplete="off" required><button class="btn pri" style="width:100%;padding:12px">Join and order →</button></form>
  <div class="warn">Please do not use your real name or any personal detail. Everyone in the batch can see nicknames and orders on the Live board.</div></div></div>`;
}
function missionsHtml() {
  const n = MISSIONS.filter((m) => done(m.id)).length;
  const cur = MISSIONS.findIndex((m) => !done(m.id));
  if (n === MISSIONS.length) return `<div class="win"><h3>🎉 All 4 missions done</h3><p>You just used tables, rows, a transaction and a shared database. Every one of them is something you will build in this course. Keep playing, or head back to the lesson.</p></div>`;
  return `<section class="missions"><h2>🎯 Your missions <span style="color:#78716c;font-weight:600;font-size:13px">${n} of ${MISSIONS.length}</span></h2><div class="bar"><i style="width:${(n / MISSIONS.length) * 100}%"></i></div>
  ${MISSIONS.map((m, i) => `<div class="ms ${done(m.id) ? 'done' : i === cur ? 'cur' : ''}"><div class="n">${done(m.id) ? '✓' : i + 1}</div><div><b>${m.t}</b>${i === cur ? `<span>${m.d}</span>${m.id === 'fail' ? '<br><button class="btn sm" data-act="failcart">Fill my cart with 3 Chicken Biryani (₹420)</button>' : ''}${m.id === 'refresh' ? '<br><button class="btn sm" data-act="reload">Reload the page now</button>' : ''}` : ''}</div></div>`).join('')}</section>`;
}
function menuView() {
  const cats = ['All', ...new Set(S.menu.map((m) => m.category))];
  const list = S.menu.filter((m) => S.cat === 'All' || m.category === S.cat);
  const lines = Object.entries(S.cart).map(([id, q]) => ({ ...S.menu.find((m) => m.id == id), q })).filter((x) => x.id);
  const total = lines.reduce((a, l) => a + l.price * l.q, 0);
  return `<div class="cats">${cats.map((c) => `<button class="${c === S.cat ? 'on' : ''}" data-cat="${c}">${c}</button>`).join('')}</div>
  <div class="grid">${list.map((m) => { const q = S.cart[m.id] || 0, out = m.left !== null && m.left <= 0;
    return `<div class="dish ${out ? 'soldout' : ''}"><div class="em">${m.emoji}</div><b>${esc(m.name)}</b><div class="meta"><span class="dot ${m.is_veg ? 'v' : 'n'}"></span>${m.category}${m.left !== null ? ` · <span class="${m.left <= 3 ? 'low' : ''}">${out ? 'sold out' : m.left + ' left today'}</span>` : ''}</div>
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
    <div class="chip" title="Your wallet">👛 ${inr(S.me.wallet)}</div><div class="chip" title="You">${esc(S.me.nickname)}</div>
    <button class="btn sm ${S.xray ? 'dark' : ''}" data-act="xray">🩻 X-ray ${S.xray ? 'on' : 'off'}</button><button class="btn sm" data-act="logout">Leave</button></div></header>
  <div class="shell ${S.xray ? 'x' : ''}"><main>${missionsHtml()}<div style="height:12px"></div>
    <div class="tabs" role="tablist">${[['menu', '🍽️ Menu'], ['orders', '📦 My orders'], ['board', '📡 Live board']].map(([k, l]) => `<button role="tab" class="${S.tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>${body}</main>
    ${S.xray ? `<aside class="xray" aria-label="Database X-ray"><h2>🩻 X-ray</h2><div class="sub">${S.trace ? 'What the database just did for you' : 'See the database behind every tap'}</div>${xrayHtml()}</aside>` : ''}</div>`;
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
  if (d.toggle !== undefined) return el.parentElement.classList.toggle('open');
  if (d.tab) return showTab(d.tab);
  if (d.cat) { S.cat = d.cat; return render(); }
  if (d.inc) { S.cart[d.inc] = Math.min(20, (S.cart[d.inc] || 0) + 1); return render(); }
  if (d.dec) { S.cart[d.dec] = (S.cart[d.dec] || 1) - 1; if (S.cart[d.dec] <= 0) delete S.cart[d.dec]; return render(); }
  switch (d.act) {
    case 'place': return place();
    case 'clear': S.cart = {}; return render();
    case 'xray': S.xray = !S.xray; return render();
    case 'logout': return logout();
    case 'reload': sessionStorage.setItem('cc.reloaded', '1'); return location.reload();
    case 'failcart': { const b = S.menu.find((m) => /Chicken Biryani/.test(m.name)); S.cart = b ? { [b.id]: 3 } : {}; S.tab = 'menu'; render(); return toast('Cart filled. Now tap Place order.'); }
    case 'topup': { const r = await api('/api/me/topup', { method: 'POST' }); S.me = r.data.student; save(); setTrace(r.data.trace, 'You topped up your wallet', 'POST /api/me/topup'); return render(); }
    case 'reset': { const r = await api('/api/me/reset', { method: 'POST' }); S.me = r.data.student; save(); S.orders = []; setTrace(r.data.trace, 'You reset your data', 'POST /api/me/reset'); toast('Your orders are deleted and your wallet is back to ₹300.'); return render(); }
  }
});
document.addEventListener('submit', (e) => { if (e.target.id === 'jf') { e.preventDefault(); join($('#nick').value); } });

window.addEventListener('beforeunload', () => sessionStorage.setItem('cc.reloaded', '1'));
setInterval(async () => { if (S.token && S.tab === 'board' && !document.hidden && !S.busy) { const r = await api('/api/board').catch(() => null); if (r?.ok) { S.board = r.data; render(); } } }, 8000);

(async function start() {
  render();
  if (S.token) { await loadMenu(); S.tab = 'menu'; render(); }
})();
