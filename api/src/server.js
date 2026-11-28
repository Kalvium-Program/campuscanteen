import { migrate, pool } from './db.js';
import { makeApp } from './app.js';

if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is required'); process.exit(1); }
if (process.env.NODE_ENV === 'production' && !process.env.TOKEN_SECRET) { console.error('TOKEN_SECRET is required in production'); process.exit(1); }
await migrate();
const port = Number(process.env.PORT) || 4000;
makeApp().listen(port, () => console.log(`CampusCanteen API on :${port}`));
process.on('SIGTERM', async () => { await pool.end(); process.exit(0); });
