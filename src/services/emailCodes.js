// src/services/emailCodes.js
const crypto = require('crypto');
const db = require('../database');
const messagesService = require('./messages');

async function generate(userId) {
  await db.query('UPDATE email_codes SET used = TRUE WHERE user_id = $1 AND used = FALSE', [userId]);
  const code = String(crypto.randomInt(100000, 999999));
  const expiryMinutes = parseInt((await messagesService.getSetting('email_code_expiry_minutes')) || '15', 10);
  const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);
  const { rows } = await db.query(
    `INSERT INTO email_codes (user_id, code, expires_at) VALUES ($1, $2, $3) RETURNING *`,
    [userId, code, expiresAt.toISOString()]
  );
  return rows[0];
}

async function getActive(userId) {
  const { rows } = await db.query(
    `SELECT * FROM email_codes WHERE user_id = $1 AND used = FALSE
     ORDER BY created_at DESC LIMIT 1`,
    [userId]
  );
  return rows[0] || null;
}

async function markUsed(id) {
  await db.query('UPDATE email_codes SET used = TRUE WHERE id = $1', [id]);
}

async function incrementAttempts(id) {
  const { rows } = await db.query(
    'UPDATE email_codes SET attempts = attempts + 1 WHERE id = $1 RETURNING *',
    [id]
  );
  return rows[0] || null;
}

module.exports = { generate, getActive, markUsed, incrementAttempts };
