import pg from 'pg';
import { readFileSync } from 'node:fs';
import { MENU } from './seed.js';

const url = process.env.DATABASE_URL;
export const pool = new pg.Pool({
  connectionString: url,
  max: 8,
  ssl: url && /neon\.tech|sslmode=require/.test(url) ? { rejectUnauthorized: false } : undefined,
});

export function group(sql) {
  const w = sql.trim().split(/\s+/)[0].toUpperCase();
  if (['CREATE', 'ALTER', 'DROP', 'TRUNCATE'].includes(w)) return 'DDL';
  if (['INSERT', 'UPDATE', 'DELETE'].includes(w)) return 'DML';
  if (['BEGIN', 'COMMIT', 'ROLLBACK', 'SAVEPOINT'].includes(w)) return 'TCL';
  if (['GRANT', 'REVOKE'].includes(w)) return 'DCL';
  return 'DQL';
}
const lit = (v) => (v === null ? 'NULL' : typeof v === 'string' ? `'${v.replace(/'/g, "''")}'` : Array.isArray(v) ? `ARRAY[${v.map(lit).join(', ')}]` : String(v));
const showSql = (sql, params) =>
  sql.replace(/\$(\d+)/g, (_, n) => lit(params[Number(n) - 1])).replace(/^[ \t]+/gm, (m) => m).trim();

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function outcome(g, sql, n) {
  const w = sql.trim().split(/\s+/)[0].toUpperCase();
  if (w === 'BEGIN') return 'Transaction opened. Nothing is permanent yet.';
  if (w === 'COMMIT') return 'Saved for good. Every other student can see it now.';
  if (w === 'ROLLBACK') return 'Undone. It is as if this order never happened.';
  if (w === 'INSERT') return `Added ${plural(n, 'row')}.`;
  if (w === 'UPDATE') return `Changed ${plural(n, 'row')}.`;
  if (w === 'DELETE') return `Deleted ${plural(n, 'row')}.`;
  return `Found ${plural(n, 'row')}. Nothing was changed.`;
}

// A Tracer wraps one client (or the pool) and records every statement for the X-ray.
export function tracer(client = pool) {
  const trace = [];
  const run = async (note, sql, params = [], tables = [], say) => {
    const t0 = performance.now();
    const step = { group: group(sql), note, sql: showSql(sql, params), tables };
    try {
      const res = await client.query(sql, params);
      step.ms = Math.round(performance.now() - t0);
      step.count = res.rowCount;
      step.outcome = say ? say(res) : outcome(step.group, sql, res.rowCount);
      if (res.rows?.length && ['DML', 'DQL'].includes(step.group)) step.rows = res.rows.slice(0, 6);
      trace.push(step);
      return res;
    } catch (e) {
      step.ms = Math.round(performance.now() - t0);
      step.error = e.message;
      step.code = e.code; step.constraint = e.constraint; step.detail = e.detail;
      trace.push(step);
      e.trace = trace;
      throw e;
    }
  };
  return { run, trace };
}

export async function migrate() {
  await pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM menu_items');
  if (rows[0].c === 0)
    for (const m of MENU)
      await pool.query('INSERT INTO menu_items (name, category, emoji, price, is_veg, daily_limit) VALUES ($1,$2,$3,$4,$5,$6)', m);
}
