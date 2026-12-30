// src/database/seed-module4.js
const { pool } = require('./index');

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const messages = [
      ['minha_conta_menu',
        '📋 *MINHA CONTA*\n\nEscolha uma opção abaixo:'],
      ['minhas_compras_text',
        '🛍️ *Histórico de Compras*\n\nSegue em anexo o PDF com todas as suas compras e credenciais.'],
      ['bonus_prompt',
        '💎 *RESGATAR BÔNUS*\n\n⏳ Você possui R$ {SALDO_BONUS} em bônus.\n\nInforme a quantidade que deseja converter em saldo.\n\nVocê tem 80 segundos para responder.'],
      ['bonus_cancelled',
        '❌ *RESGATE CANCELADO*\n\nSeus bônus continuam disponíveis: R$ {SALDO_BONUS}'],
      ['bonus_invalid',
        '⚠️ Valor inválido.\n\nDigite um valor entre R$ {VALOR_MINIMO_BONUS} e R$ {VALOR_MAXIMO_BONUS} ou envie /cancelar:'],
      ['bonus_success',
        '🎉 *BÔNUS RESGATADO COM SUCESSO!*\n\n💎 Bônus resgatado: R$ {VALOR_RESGATADO}\n💰 Novo saldo: R$ {NOVO_SALDO}'],
      ['bonus_insufficient',
        '⚠️ *Saldo insuficiente!*\n\nVocê não tem bônus suficiente para resgatar esse valor.\n\n💎 Seu bônus atual: R$ {SALDO_BONUS}'],
      ['minhas_compras_error',
        '❌ Não foi possível gerar o PDF. Tente novamente em instantes.']
    ];

    for (const [key, text] of messages) {
      await client.query(
        'INSERT INTO messages (key, text) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
        [key, text]
      );
    }

    const buttonGroups = {
      minha_conta_menu: [
        { label: '🛍️ Minhas Compras', type: 'reply', action_data: { callback: 'minhas_compras' }, order_index: 0 },
        { label: '💎 Resgatar Bônus', type: 'reply', action_data: { callback: 'resgatar_bonus' }, order_index: 1 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 2 }
      ],
      bonus_prompt: [
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'bonus_cancel' }, order_index: 0 }
      ],
      bonus_invalid: [
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'bonus_cancel' }, order_index: 0 }
      ],
      bonus_success: [
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 0 }
      ],
      bonus_insufficient: [
        { label: '💎 Resgatar Bônus', type: 'reply', action_data: { callback: 'resgatar_bonus' }, order_index: 0 },
        { label: '📋 Minha Conta', type: 'reply', action_data: { callback: 'my_account' }, order_index: 1 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 2 }
      ],
      minhas_compras_error: [
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 0 }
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
