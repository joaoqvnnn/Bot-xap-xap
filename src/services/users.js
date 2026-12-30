// src/services/users.js
const db = require('../database');

async function getUserByJid(jid) {
  const { rows } = await db.query('SELECT * FROM users WHERE whatsapp_jid = $1', [jid]);
  return rows[0] || null;
}

async function createUser(jid, pushName, phoneNumber) {
  const { rows } = await db.query(
    `INSERT INTO users (whatsapp_jid, push_name, phone_number)
     VALUES ($1, $2, $3)
     ON CONFLICT (whatsapp_jid) DO UPDATE SET
       push_name = COALESCE(EXCLUDED.push_name, users.push_name),
       phone_number = COALESCE(EXCLUDED.phone_number, users.phone_number),
       updated_at = NOW()
     RETURNING *`,
    [jid, pushName || null, phoneNumber || null]
  );
  return rows[0];
}

async function updateUserState(jid, state) {
  await db.query(
    'UPDATE users SET current_state = $1, updated_at = NOW() WHERE whatsapp_jid = $2',
    [state, jid]
  );
}

async function markVerified(jid) {
  const { rows } = await db.query(
    `UPDATE users
     SET is_verified = TRUE, verified_at = NOW(), current_state = 'main_menu', updated_at = NOW()
     WHERE whatsapp_jid = $1 RETURNING *`,
    [jid]
  );
  return rows[0];
}

module.exports = { getUserByJid, createUser, updateUserState, markVerified };
