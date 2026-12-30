// src/services/products.js
const db = require('../database');

async function getAllActive() {
  const { rows } = await db.query('SELECT * FROM products WHERE is_active = TRUE ORDER BY id ASC');
  return rows;
}

async function getById(id) {
  const { rows } = await db.query('SELECT * FROM products WHERE id = $1', [id]);
  return rows[0] || null;
}

async function create({ name, emoji, price, stock, description, activation_url, category }) {
  const { rows } = await db.query(
    `INSERT INTO products (name, emoji, price, stock, description, activation_url, category)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [name, emoji, price, stock, description, activation_url, category]
  );
  return rows[0];
}

async function update(id, fields) {
  const sets = [];
  const values = [];
  let i = 1;
  for (const [k, v] of Object.entries(fields)) {
    sets.push(`${k} = $${i++}`);
    values.push(v);
  }
  values.push(id);
  const { rows } = await db.query(
    `UPDATE products SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${i} RETURNING *`,
    values
  );
  return rows[0] || null;
}

async function remove(id) {
  await db.query('UPDATE products SET is_active = FALSE, updated_at = NOW() WHERE id = $1', [id]);
}

async function reserveStock(id) {
  const { rows } = await db.query(
    `UPDATE products SET stock_reserved = stock_reserved + 1, updated_at = NOW()
     WHERE id = $1 AND (stock - stock_reserved) > 0
     RETURNING *`,
    [id]
  );
  return rows[0] || null;
}

async function releaseStock(id) {
  await db.query(
    `UPDATE products SET stock_reserved = GREATEST(0, stock_reserved - 1), updated_at = NOW()
     WHERE id = $1`,
    [id]
  );
}

async function confirmStock(id) {
  await db.query(
    `UPDATE products SET stock = GREATEST(0, stock - 1),
       stock_reserved = GREATEST(0, stock_reserved - 1), updated_at = NOW()
     WHERE id = $1`,
    [id]
  );
}

module.exports = { getAllActive, getById, create, update, remove, reserveStock, releaseStock, confirmStock };
