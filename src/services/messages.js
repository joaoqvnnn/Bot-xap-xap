// src/services/messages.js
const db = require('../database');

async function getMessage(key) {
  const { rows } = await db.query('SELECT * FROM messages WHERE key = $1', [key]);
  return rows[0] || null;
}

async function getButtons(messageKey) {
  const { rows } = await db.query(
    'SELECT * FROM buttons WHERE message_key = $1 AND is_active = TRUE ORDER BY order_index ASC',
    [messageKey]
  );
  return rows;
}

async function getSetting(key) {
  const { rows } = await db.query('SELECT value FROM settings WHERE key = $1', [key]);
  return rows.length ? rows[0].value : null;
}

async function setSetting(key, value) {
  await db.query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, value]
  );
}

async function getMessageWithButtons(key) {
  const message = await getMessage(key);
  if (!message) return null;
  const buttons = await getButtons(key);
  return { ...message, buttons };
}

module.exports = { getMessage, getButtons, getSetting, setSetting, getMessageWithButtons };
