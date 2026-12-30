// src/database/seed-module7.js
const { pool } = require('./index');

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const messages = [
      ['module7_central_summary',
        '📦 *CENTRAL DE AVISOS*\n\nSelecione os produtos na lista e depois escolha abaixo se deseja receber ou não receber avisos.\n\nMarcados agora: {QTD_MARCADOS}\nAtivos salvos: {QTD_ATIVOS}\n{NOME_DA_LOJA}'],
      ['module7_central_flow',
        '🔔 *Abrir Central de Avisos*\n\n1️⃣ Marque os produtos\n2️⃣ O que deseja com os marcados?\n3️⃣ Extras'],
      ['module7_activation_success',
        '✅ *Preferências salvas!*\n\nAção: *Quero receber avisos (Ativado)*\n\nProdutos com aviso ativo:\n{PRODUCT_LIST}\n{NOME_DA_LOJA}'],
      ['module7_deactivation_success',
        '✅ *Preferências salvas!*\n\nAção: *Não quero receber avisos (Desativado)*\n\nProdutos com aviso ativo:\n{PRODUCT_LIST}\n{NOME_DA_LOJA}'],
      ['module7_stock_notification',
        '🔔 *AVISO DE ESTOQUE!*\n\n📦 O produto *{NOME_PRODUTO}* voltou ao estoque!\n\n📦 *Estoque disponível:* {ESTOQUE}\n💰 *Valor:* R$ {VALOR}\n{NOME_DA_LOJA}'],
      ['module7_no_products',
        '❌ *Nenhum produto disponível no momento.*\n\nVolte em instantes para configurar seus avisos.'],
      ['module7_no_marks',
        '⚠️ *Nenhum produto marcado.*\n\nMarque pelo menos um produto antes de ativar ou desativar avisos.']
    ];

    for (const [key, text] of messages) {
      await client.query(
        'INSERT INTO messages (key, text) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
        [key, text]
      );
    }

    const buttonGroups = {
      module7_central_summary: [
        { label: '🔔 Abrir Central de Avisos', type: 'flow', action_data: { callback: 'module7_open_central', flow_id: '' }, order_index: 0 }
      ],
      module7_central_flow: [
        { label: '🔔 Quero receber avisos', type: 'reply', action_data: { callback: 'alert_activate' }, order_index: 0 },
        { label: '🔕 Não quero receber', type: 'reply', action_data: { callback: 'alert_deactivate' }, order_index: 1 },
        { label: '✅ Marcar Todos', type: 'reply', action_data: { callback: 'alert_mark_all' }, order_index: 2 },
        { label: '⬜ Desmarcar Todos', type: 'reply', action_data: { callback: 'alert_unmark_all' }, order_index: 3 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 4 }
      ],
      module7_activation_success: [
        { label: '📦 Editar Avisos', type: 'flow', action_data: { callback: 'module7_open_central', flow_id: '' }, order_index: 0 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 1 }
      ],
      module7_deactivation_success: [
        { label: '📦 Editar Avisos', type: 'flow', action_data: { callback: 'module7_open_central', flow_id: '' }, order_index: 0 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 1 }
      ],
      module7_stock_notification: [
        { label: '🛒 Comprar Agora', type: 'reply', action_data: { callback: 'module7_buy_now', product_id: 0 }, order_index: 0 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 1 }
      ],
      module7_no_products: [
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 0 }
      ],
      module7_no_marks: [
        { label: '🔔 Abrir Central de Avisos', type: 'flow', action_data: { callback: 'module7_open_central', flow_id: '' }, order_index: 0 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 1 }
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
