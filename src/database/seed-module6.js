// src/database/seed-module6.js
const { pool } = require('./index');

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      INSERT INTO messages (key, text) VALUES ($1, $2)
      ON CONFLICT (key) DO NOTHING
    `, [
      'support_contact',
      '🆘 *CENTRAL DE ATENDIMENTO*\n\nPrecisa de ajuda? Nossa equipe está disponível para atender você.\n\nClique no botão abaixo para falar diretamente com o suporte.\n{NOME_DA_LOJA}'
    ]);

    const buttons = [
      { label: '💬 Falar com Suporte (WhatsApp)', type: 'link', action_data: { url_setting: 'support_url' }, order_index: 0 },
      { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 1 }
    ];

    for (const btn of buttons) {
      await client.query(
        `INSERT INTO buttons (message_key, label, type, action_data, order_index)
         SELECT $1::text, $2::text, $3::text, $4::jsonb, $5::int
         WHERE NOT EXISTS (
           SELECT 1 FROM buttons WHERE message_key = $1::text AND order_index = $5::int
         )`,
        ['support_contact', btn.label, btn.type, JSON.stringify(btn.action_data), btn.order_index]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { run };
