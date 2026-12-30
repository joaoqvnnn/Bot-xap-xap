// src/database/index.js
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const config = require('../config/env');

if (!config.databaseUrl) {
  throw new Error('DATABASE_URL não configurado no .env');
}

const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: config.nodeEnv === 'production' ? { rejectUnauthorized: false } : false
});

async function query(text, params) {
  return pool.query(text, params);
}

async function runMigrations() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  await pool.query(sql);
}

async function seedIfEmpty() {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM messages');
  if (rows[0].count === 0) {
    const seed = require('./seed');
    await seed.run();
  }
}

async function init() {
  await runMigrations();
  await seedIfEmpty();
}

module.exports = { query, init, pool };
