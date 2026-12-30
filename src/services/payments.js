// src/services/payments.js
const db = require('../database');

async function getPendingPaymentByUser(userId) {
  const { rows } = await db.query(
    `SELECT * FROM payments
     WHERE user_id = $1 AND status = 'pending' AND expires_at > NOW()
     ORDER BY created_at DESC LIMIT 1`,
    [userId]
  );
  return rows[0] || null;
}

async function createPayment(userId, amount, pixData, purpose = 'balance') {
  const { rows } = await db.query(
    `INSERT INTO payments
      (user_id, external_id, amount, pix_code, qr_code_image, expires_at, purpose)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [userId, pixData.external_id, amount, pixData.pix_code, pixData.qr_code_image, pixData.expires_at, purpose]
  );
  return rows[0];
}

async function getPaymentById(id) {
  const { rows } = await db.query('SELECT * FROM payments WHERE id = $1', [id]);
  return rows[0] || null;
}

async function markPaid(paymentId) {
  const { rows } = await db.query(
    `UPDATE payments SET status = 'paid', paid_at = NOW(), updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [paymentId]
  );
  return rows[0];
}

async function markExpired(paymentId) {
  await db.query(
    `UPDATE payments SET status = 'expired', updated_at = NOW() WHERE id = $1`,
    [paymentId]
  );
}

async function markReminderSent(paymentId) {
  await db.query(
    `UPDATE payments SET reminder_sent = TRUE, updated_at = NOW() WHERE id = $1`,
    [paymentId]
  );
}

async function creditBalance(userId, amount) {
  const { rows } = await db.query(
    `UPDATE users SET balance = balance + $1, updated_at = NOW()
     WHERE id = $2 RETURNING *`,
    [amount, userId]
  );
  return rows[0];
}

async function getPendingForCheck() {
  const { rows } = await db.query(
    `SELECT * FROM payments
     WHERE status = 'pending' AND external_id IS NOT NULL
     ORDER BY created_at ASC LIMIT 100`
  );
  return rows;
}

async function getPendingForReminder() {
  const { rows } = await db.query(
    `SELECT * FROM payments
     WHERE status = 'pending' AND reminder_sent = FALSE
       AND created_at <= NOW() - INTERVAL '10 minutes'
       AND created_at >= NOW() - INTERVAL '20 minutes'
     ORDER BY created_at ASC LIMIT 50`
  );
  return rows;
}

async function getPendingExpired() {
  const { rows } = await db.query(
    `SELECT * FROM payments
     WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at < NOW()
     ORDER BY created_at ASC LIMIT 100`
  );
  return rows;
}

module.exports = {
  getPendingPaymentByUser,
  createPayment,
  getPaymentById,
  markPaid,
  markExpired,
  markReminderSent,
  creditBalance,
  getPendingForCheck,
  getPendingForReminder,
  getPendingExpired
};
