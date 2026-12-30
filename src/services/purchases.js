// src/services/purchases.js
const db = require('../database');

async function create({ userId, productId, productName, amount }) {
  const { rows } = await db.query(
    `INSERT INTO purchases (user_id, product_id, product_name, amount, status)
     VALUES ($1, $2, $3, $4, 'processing') RETURNING *`,
    [userId, productId, productName, amount]
  );
  return rows[0];
}

async function getLastByUser(userId) {
  const { rows } = await db.query(
    'SELECT * FROM purchases WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
    [userId]
  );
  return rows[0] || null;
}

async function getAllByUser(userId) {
  const { rows } = await db.query(
    'SELECT * FROM purchases WHERE user_id = $1 ORDER BY created_at DESC',
    [userId]
  );
  return rows;
}

async function countByUser(userId) {
  const { rows } = await db.query(
    'SELECT COUNT(*)::int AS count FROM purchases WHERE user_id = $1',
    [userId]
  );
  return rows[0].count;
}

async function markCompleted(id) {
  const { rows } = await db.query(
    `UPDATE purchases SET status = 'completed', completed_at = NOW() WHERE id = $1 RETURNING *`,
    [id]
  );
  return rows[0] || null;
}

module.exports = { create, getLastByUser, getAllByUser, countByUser, markCompleted };
