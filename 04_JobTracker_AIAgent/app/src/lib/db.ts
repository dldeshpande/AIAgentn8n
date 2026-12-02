import pg from "pg";

/**
 * The app connects as `pathwise_app`, which does not own the tables, so Postgres Row-Level
 * Security applies to every query. All user data access goes through `withUser`, which opens a
 * transaction and sets `app.user_id` for that transaction only. A handler that forgets a
 * `WHERE user_id = …` still cannot read or write another user's rows.
 */

export type Db = Pick<pg.PoolClient, "query">;

const globalForPool = globalThis as unknown as { __pathwisePool?: pg.Pool };

export function pool(): pg.Pool {
  if (!globalForPool.__pathwisePool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not set");
    globalForPool.__pathwisePool = new pg.Pool({ connectionString, max: 10 });
  }
  return globalForPool.__pathwisePool;
}

/** Run `fn` in a transaction scoped to one user (RLS context set). */
export async function withUser<T>(userId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Queries on identity tables (users, sessions, login tokens) that are not user-scoped. */
export async function systemQuery<R extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<pg.QueryResult<R>> {
  return pool().query<R>(text, params);
}

/** Thrown for expected, user-facing failures; mapped to HTTP status codes by the API layer. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}
