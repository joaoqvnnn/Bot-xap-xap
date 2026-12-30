// src/database/seed-module8.js
const { pool } = require('./index');

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const messages = [
      ['module8_stock_notification',
        '📦 *PRODUTO DISPONÍVEL / ESTOQUE ABASTECIDO!*\n\n🛍️ *Produto:* {NOME_SERVIÇO}\n💰 *Valor:* R$ {VALOR}\n📦 *Estoque:* {ESTOQUE}\n📅 *Data:* {DATA_ABASTECIMENTO}\n⏳ *Validade:* {DATA_VALIDADE}\n\n━━━━━━━━━━━━━━━━━━\n{NOME_DA_LOJA}'],
      ['module8_purchase_notification',
        '🎉 *NOVA COMPRA REALIZADA!*\n\n👤 *Cliente:* {nome_do_zap}\n🛍️ *Produto:* {NOME_SERVIÇO}\n💰 *Valor:* R$ {VALOR}\n📅 *Data:* {DATA_COMPRA}\n\n━━━━━━━━━━━━━━━━━━\n{NOME_DA_LOJA}']
    ];

    for (const [key, text] of messages) {
      await client.query(
        'INSERT INTO messages (key, text) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
        [key, text]
      );
    }

    const buttonGroups = {
      module8_stock_notification: [
        { label: '🛒 Comprar Agora', type: 'link', action_data: { url_setting: 'channel_purchase_url' }, order_index: 0 }
      ],
      module8_purchase_notification: [
        { label: '🔗 Comprar Também / Abrir Loja', type: 'link', action_data: { url_setting: 'channel_purchase_url' }, order_index: 0 }
      ]
    };

    for (const [messageKey, buttons] of Object.entries(buttonGroups)) {
      for (const btn of buttons) {
        await client.query(
          `INSERT INTO buttons (message_key, label, type, action_data, order_index)
           SELECT $1::text, $2::text, $3::text, $4::jsonb, $5::int
           WHERE NOT EXISTS (
             SELECT 1 FROM buttons WHERE message_key = $1::text AND order_index = $5::int
           )`,
          [messageKey, btn.label, btn.type, JSON.stringify(btn.action_data), btn.order_index]
        );
      }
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
