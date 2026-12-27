import pg from "pg";

export type Tx = pg.PoolClient;
const RETRYABLE = new Set(["40P01", "40001", "57P01", "57P02", "57P03", "08000", "08003", "08006", "08001"]);
const isConnectionLoss = (e: any) =>
  /ECONNRESET|ECONNREFUSED|EPIPE|Connection terminated|connection error/i.test(`${e?.code ?? ""} ${e?.message ?? ""}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Database {
  readonly pool: pg.Pool;
  constructor(url: string) {
    this.pool = new pg.Pool({
      connectionString: url, max: Number(process.env.DB_POOL_SIZE ?? 10),
      connectionTimeoutMillis: 8_000, idleTimeoutMillis: 30_000, keepAlive: true,
    });
    this.pool.on("error", (e) => console.error(JSON.stringify({ level: "error", at: "db.idle", message: e.message })));
  }

  async query<T extends pg.QueryResultRow = any>(sql: string, args: unknown[] = []): Promise<T[]> {
    return (await this.pool.query<T>(sql, args)).rows;
  }

  /**
   * Unit of Work. Commits everything or nothing, and re-runs the whole function after a deadlock or lost connection.
   * The connection can drop during COMMIT, when nobody knows if it was saved, so `fn` must notice its own earlier success.
   */
  async transaction<T>(fn: (tx: Tx) => Promise<T>, attempts = 3): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      let client: Tx | undefined, broken = false;
      try {
        client = await this.pool.connect();
        await client.query("BEGIN");
        await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='10s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
        const out = await fn(client);
        await client.query("COMMIT");
        return out;
      } catch (e: any) {
        broken = isConnectionLoss(e);
        if (client && !broken) await client.query("ROLLBACK").catch(() => { broken = true; });
        if (attempt >= attempts || !(RETRYABLE.has(e?.code) || broken)) throw e;
      } finally {
        client?.release(broken);
      }
      await sleep(50 * 2 ** attempt + Math.random() * 50);
    }
  }
}
