import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Database } from "./db";

/** Creates the schema and loads the dataset once. Safe to run on every boot. */
export async function migrate(db: Database, root = process.cwd()) {
  const [schema, restaurants, dishes] = await Promise.all(
    ["db/schema.sql", "data/restaurants.json", "data/dishes.json"].map((f) => readFile(path.join(/*turbopackIgnore: true*/ root, f), "utf8")));
  await db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(726354)");
    await tx.query(schema);
    if ((await tx.query("SELECT 1 FROM dishes LIMIT 1")).rowCount) return;
    await tx.query(
      `INSERT INTO restaurants SELECT id,name,city,cuisine,description,lat,lng,rating,open_hours,is_open,price_band
       FROM json_to_recordset($1::json) AS r(id text,name text,city text,cuisine text,description text,lat float8,lng float8,
         rating real,open_hours text,is_open boolean,price_band int) ON CONFLICT DO NOTHING`, [restaurants]);
    await tx.query(
      `INSERT INTO dishes SELECT id,restaurant_id,name,veg_type,jain_friendly,spice_level,
         ARRAY(SELECT json_array_elements_text(allergens)),price,prep_minutes,rating
       FROM json_to_recordset($1::json) AS d(id text,restaurant_id text,name text,veg_type text,jain_friendly boolean,
         spice_level int,allergens json,price int,prep_minutes int,rating real) ON CONFLICT DO NOTHING`, [dishes]);
  });
}
