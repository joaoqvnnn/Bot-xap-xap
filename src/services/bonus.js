// src/services/bonus.js
const db = require('../database');

async function redeem(userId, amount) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const user = rows[0];
    if (!user) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'user_not_found' };
    }

    if (Number(user.bonus_balance) < Number(amount)) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'insufficient', user };
    }

    const { rows: updated } = await client.query(
      `UPDATE users
       SET bonus_balance = bonus_balance - $1,
           balance = balance + $1,
           updated_at = NOW()
       WHERE id = $2 RETURNING *`,
      [amount, userId]
    );

    await client.query('COMMIT');
    return { ok: true, user: updated[0] };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { redeem };
