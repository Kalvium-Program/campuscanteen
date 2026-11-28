# CampusCanteen

**Live:** https://campuscanteen-delta.vercel.app · API: https://campuscanteen-api.onrender.com

A real, shared pre-order app for a campus canteen, and the **whole-game app** for the Kalvium course *Databases for Product Development* (LU 1.1, Course Orientation).

Learners join with a made-up nickname, order food with ₹300 of play money, and watch the **X-ray panel** show, for every tap, the SQL that ran in PostgreSQL, which rows changed, and what the DBMS refused. Everyone shares one database, so the Live board shows the whole batch ordering.

## Missions (in the app)
1. Place an order (INSERT inside a transaction)
2. Refresh the page, and the order is still there (persistence)
3. Open the Live board (shared data, JOIN, GROUP BY, SUM)
4. Overspend the wallet: the CHECK constraint refuses, ROLLBACK undoes the order (constraints, TCL)

## What each part previews
| In the app | Database idea | Module |
|---|---|---|
| menu, students, orders, order_items | tables, keys, relationships | M1 |
| menu filter, top dishes, totals | SELECT, JOIN, GROUP BY, SUM | M2 |
| Express API + Postgres | app to database | M3 |
| BEGIN / COMMIT / ROLLBACK, wallet CHECK, row lock | transactions, constraints | M4 |
| nicknames only, rate limits | safety | M4 |

## Stack
Node 22 + Express 5 + `pg` (API) · Vite, plain JS (web) · PostgreSQL on Neon · API on Render · web on Vercel (same as CampusBazaar).

## Run locally
```bash
createdb campuscanteen
cd api && cp .env.example .env && npm install && npm run dev     # :4000, creates tables and seeds the menu
cd web && cp .env.example .env.local && npm install && npm run dev  # :5173
```

## Deploy (all free tiers)
1. **Neon:** create a project, copy the **pooled** connection string.
2. **Render:** New > Blueprint from this repo (`render.yaml`). Set `DATABASE_URL` and `WEB_ORIGIN` (the Vercel URL, no trailing slash). Tables and menu are created on first start.
3. **Vercel:** import the repo with root directory `web/`. Set `VITE_API_URL` to the Render URL.
4. In GitHub repo settings, add the variable `API_URL` (Render URL) so the keep-alive workflow can ping `/api/health`.

## Decisions
- Nicknames only, no passwords: it is a classroom sandbox. A signed token (HMAC) identifies the student. Real login is built later in the course.
- The server runs every statement as parameterised SQL and returns a trace to the browser. The X-ray shows the values filled in, for readability only.
- Dishes with a daily limit are checked inside the transaction with `SELECT ... FOR UPDATE`, so two students cannot take the last portion.
- Rate limiting is in memory: fine for one instance.
