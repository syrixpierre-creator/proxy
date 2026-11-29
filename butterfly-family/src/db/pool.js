'use strict';
const { Pool, types } = require('pg');
const config = require('../config');

// BIGINT (int8) -> Number. Les montants restent largement sous 2^53.
types.setTypeParser(20, (v) => (v === null ? null : Number(v)));

const pool = new Pool({ connectionString: config.databaseUrl, max: 10 });

pool.on('error', (err) => console.error('[db] erreur inattendue du pool :', err.message));

async function query(text, params) {
  return pool.query(text, params);
}

/**
 * Exécute fn(client) dans une transaction SERIALIZABLE-safe (READ COMMITTED + verrous explicites).
 * Rejoue automatiquement en cas d'interblocage ou d'échec de sérialisation.
 */
async function withTx(fn, { retries = 3 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if ((err.code === '40P01' || err.code === '40001') && attempt < retries) continue;
      throw err;
    } finally {
      client.release();
    }
  }
}

module.exports = { pool, query, withTx };
