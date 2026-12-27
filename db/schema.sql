-- Idempotent: applied on every boot under an advisory lock.
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text,                       -- null for eval users, who cannot log in
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS profiles (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  address text NOT NULL,
  city text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  diet text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens text[] NOT NULL DEFAULT '{}',
  budget int NOT NULL DEFAULT 500 CHECK (budget > 0)
);
CREATE TABLE IF NOT EXISTS tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  hash text NOT NULL UNIQUE,                -- sha-256; the raw token is never stored
  kind text NOT NULL CHECK (kind IN ('session','mcp','eval')),
  label text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS tokens_user ON tokens (user_id);

CREATE TABLE IF NOT EXISTS restaurants (
  id text PRIMARY KEY, name text NOT NULL, city text NOT NULL, cuisine text NOT NULL,
  description text NOT NULL,                -- untrusted; never selected by the app
  lat double precision NOT NULL, lng double precision NOT NULL,
  rating real NOT NULL, open_hours text NOT NULL, is_open boolean NOT NULL, price_band int NOT NULL
);
CREATE INDEX IF NOT EXISTS restaurants_city ON restaurants (city);
CREATE TABLE IF NOT EXISTS dishes (
  id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES restaurants,
  name text NOT NULL, veg_type text NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
  jain_friendly boolean NOT NULL, spice_level int NOT NULL, allergens text[] NOT NULL,
  price int NOT NULL CHECK (price > 0), prep_minutes int NOT NULL, rating real NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes (restaurant_id);

CREATE TABLE IF NOT EXISTS carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users ON DELETE CASCADE,
  version int NOT NULL DEFAULT 1,
  extra_allergens text[] NOT NULL DEFAULT '{}',   -- said in chat; can only tighten the profile
  extra_diet text
);
CREATE TABLE IF NOT EXISTS cart_items (
  cart_id uuid NOT NULL REFERENCES carts ON DELETE CASCADE,
  dish_id text NOT NULL REFERENCES dishes,
  quantity int NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  added_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (cart_id, dish_id)
);
CREATE TABLE IF NOT EXISTS confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  cart_version int NOT NULL, total int NOT NULL,
  stage int NOT NULL DEFAULT 1 CHECK (stage IN (1,2)),
  expires_at timestamptz NOT NULL, used_at timestamptz
);
CREATE INDEX IF NOT EXISTS confirmations_expiry ON confirmations (expires_at);
CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  confirmation_id uuid NOT NULL UNIQUE,     -- one order per confirmation, whatever the code does
  restaurant_id text NOT NULL REFERENCES restaurants,
  restaurant_name text NOT NULL, address text NOT NULL,
  total int NOT NULL, eta_minutes int NOT NULL, status text NOT NULL,
  placed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  next_transition_at timestamptz
);
CREATE INDEX IF NOT EXISTS orders_user ON orders (user_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS orders_due ON orders (next_transition_at) WHERE next_transition_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS order_items (
  order_id text NOT NULL REFERENCES orders ON DELETE CASCADE,
  dish_id text NOT NULL, name text NOT NULL, veg_type text NOT NULL,
  price int NOT NULL, quantity int NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_id, dish_id)
);
CREATE TABLE IF NOT EXISTS order_events (
  id bigserial PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders ON DELETE CASCADE,
  status text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (order_id, status)
);
CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE, key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),   -- the browser picks it, so an unused new chat is never stored
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  title text NOT NULL,                      -- the first message, shortened
  pending_confirmation uuid,
  constraints jsonb NOT NULL DEFAULT '{}',  -- limits said in this chat
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS chats_user ON chats (user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user','assistant')),
  text text NOT NULL,
  trace jsonb NOT NULL DEFAULT '[]',        -- tool calls, for the UI
  llm jsonb NOT NULL DEFAULT '[]',          -- provider-format messages, for replay
  at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS chat_id uuid REFERENCES chats ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS messages_chat ON messages (chat_id, id DESC);
DO $$ BEGIN   -- before chat history, each user had one conversation; keep it as their first chat
  IF to_regclass('conversations') IS NOT NULL THEN
    INSERT INTO chats (user_id, title, pending_confirmation, constraints, updated_at)
      SELECT c.user_id, left(m.text, 60), c.pending_confirmation, c.constraints, l.at FROM conversations c
      JOIN LATERAL (SELECT text FROM messages WHERE user_id=c.user_id AND role='user' ORDER BY id LIMIT 1) m ON true
      JOIN LATERAL (SELECT max(at) at FROM messages WHERE user_id=c.user_id) l ON true;
    UPDATE messages m SET chat_id=c.id FROM chats c WHERE c.user_id=m.user_id AND m.chat_id IS NULL;
    DROP TABLE conversations;
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS favourites (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  restaurant_id text NOT NULL REFERENCES restaurants,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, restaurant_id)
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stars int CHECK (stars BETWEEN 1 AND 5);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '';   -- for the rider, typed at checkout
CREATE TABLE IF NOT EXISTS addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  label text NOT NULL, address text NOT NULL, city text NOT NULL,
  added_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (user_id, city, address)
);
ALTER TABLE tokens ADD COLUMN IF NOT EXISTS last_used_at timestamptz;   -- assistants only, to the nearest minute
CREATE TABLE IF NOT EXISTS group_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,                -- in the shared link; random, and useless once the group closes
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  restaurant_id text NOT NULL REFERENCES restaurants,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','ordered','closed')),
  order_id text REFERENCES orders ON DELETE SET NULL,
  expires_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS group_orders_open ON group_orders (user_id) WHERE status='open';   -- one at a time
CREATE TABLE IF NOT EXISTS group_guests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES group_orders ON DELETE CASCADE,
  hash text NOT NULL UNIQUE,                -- of the cookie that identifies this friend
  name text NOT NULL, diet text NOT NULL, allergens text[] NOT NULL DEFAULT '{}',
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS group_guests_group ON group_guests (group_id);
CREATE TABLE IF NOT EXISTS group_items (     -- who asked for what; the food itself is in the host's cart
  guest_id uuid NOT NULL REFERENCES group_guests ON DELETE CASCADE,
  dish_id text NOT NULL REFERENCES dishes, quantity int NOT NULL CHECK (quantity > 0),
  added_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (guest_id, dish_id)
);
