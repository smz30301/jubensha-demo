class PgTransaction {
  constructor(client) {
    this.client = client;
  }
  query(text, params = []) {
    return this.client.query(text, params);
  }
  exec(text) {
    return this.client.query(text);
  }
}

class PgDatabase {
  constructor(pool) {
    this.pool = pool;
  }
  query(text, params) {
    return this.pool.query(text, params);
  }
  exec(text) {
    return this.pool.query(text);
  }
  async transaction(fn) {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      const result = await fn(new PgTransaction(client));
      await client.query('commit');
      return result;
    } catch (error) {
      try {
        await client.query('rollback');
      } catch {
        // The original error is the one worth reporting.
      }
      throw error;
    } finally {
      client.release();
    }
  }
  async withUser(userId, fn) {
    return this.transaction(async (tx) => {
      if (userId) await tx.query("select set_config('app.user_id',$1,true)", [userId]);
      return fn(tx);
    });
  }
  close() {
    return this.pool.end();
  }
}

class PgliteTransaction {
  constructor(db) {
    this.db = db;
  }
  query(text, params = []) {
    return this.db.query(text, params);
  }
  exec(text) {
    return this.db.exec(text);
  }
}

class PgliteDatabase {
  #queue = Promise.resolve();

  constructor(db) {
    this.db = db;
  }
  query(text, params) {
    return this.db.query(text, params);
  }
  exec(text) {
    return this.db.exec(text);
  }
  transaction(fn) {
    const run = this.#queue.then(async () => {
      await this.db.exec('begin');
      try {
        const result = await fn(new PgliteTransaction(this.db));
        await this.db.exec('commit');
        return result;
      } catch (error) {
        try {
          await this.db.exec('rollback');
        } catch {
          // The original error is the one worth reporting.
        }
        throw error;
      }
    });
    this.#queue = run.catch(() => {});
    return run;
  }
  async withUser(userId, fn) {
    return this.transaction(async (tx) => {
      if (userId) await tx.query("select set_config('app.user_id',$1,true)", [userId]);
      return fn(tx);
    });
  }
  async close() {
    await this.db.close();
  }
}

export async function openDatabase(config, { inMemory = false } = {}) {
  if (config.databaseUrl) {
    const { Pool } = await import('pg');
    const pool = new Pool({
      connectionString: config.databaseUrl,
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
    });
    await pool.query('select 1');
    return new PgDatabase(pool);
  }
  if (config.production) throw new Error('生产环境必须设置 DATABASE_URL，不能回退到本机 PGlite 文件库');
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite(inMemory || !config.pgliteDir ? undefined : config.pgliteDir);
  return new PgliteDatabase(db);
}
