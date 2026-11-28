CREATE TABLE IF NOT EXISTS students (
  id          SERIAL PRIMARY KEY,
  nickname    TEXT NOT NULL UNIQUE,
  wallet      INT  NOT NULL DEFAULT 300 CHECK (wallet >= 0),
  created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS menu_items (
  id           SERIAL PRIMARY KEY,
  name         TEXT NOT NULL,
  category     TEXT NOT NULL,
  emoji        TEXT NOT NULL,
  price        INT  NOT NULL CHECK (price > 0),
  is_veg       BOOLEAN NOT NULL,
  daily_limit  INT CHECK (daily_limit > 0)
);
CREATE TABLE IF NOT EXISTS orders (
  id          SERIAL PRIMARY KEY,
  student_id  INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  total       INT NOT NULL CHECK (total > 0),
  created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS order_items (
  order_id    INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id     INT NOT NULL REFERENCES menu_items(id),
  qty         INT NOT NULL CHECK (qty > 0),
  unit_price  INT NOT NULL,
  PRIMARY KEY (order_id, item_id)
);
CREATE INDEX IF NOT EXISTS orders_created_idx ON orders (created_at DESC);
