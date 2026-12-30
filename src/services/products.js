// src/services/products.js
const db = require('../database');

const stockReplenishHooks = [];

function addStockReplenishHook(fn) {
  if (typeof fn === 'function' && !stockReplenishHooks.includes(fn)) {
    stockReplenishHooks.push(fn);
  }
}

function setStockReplenishHook(fn) {
  stockReplenishHooks.length = 0;
  if (typeof fn === 'function') stockReplenishHooks.push(fn);
}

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
  const product = rows[0] || null;

  if (product && Number(product.stock) > 0 && stockReplenishHooks.length) {
    for (const hook of stockReplenishHooks) {
      try {
        await hook(product.id);
      } catch (err) {
        console.error('[products] create hook error:', err.message);
      }
    }
  }

  return product;
}

async function update(id, fields) {
  const before = await getById(id);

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
  const after = rows[0] || null;

  if (after && before && fields.stock !== undefined && stockReplenishHooks.length) {
    const availableBefore = Number(before.stock) - Number(before.stock_reserved);
    const availableAfter = Number(after.stock) - Number(after.stock_reserved);
    if (availableBefore <= 0 && availableAfter > 0) {
      for (const hook of stockReplenishHooks) {
        try {
          await hook(id);
        } catch (err) {
          console.error('[products] replenish hook error:', err.message);
        }
      }
    }
  }

  return after;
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

module.exports = {
  getAllActive,
  getById,
  create,
  update,
  remove,
  reserveStock,
  releaseStock,
  confirmStock,
  addStockReplenishHook,
  setStockReplenishHook
};
