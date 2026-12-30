// src/database/seed-module2.js
const { pool } = require('./index');

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      INSERT INTO settings (key, value) VALUES
        ('payment_api_provider', 'pushinpay'),
        ('payment_api_url', ''),
        ('payment_api_token', '')
      ON CONFLICT (key) DO NOTHING
    `);

    const messages = [
      ['pix_menu',
        '💸 *MENU DE OPÇÕES DE PIX* 💸\n\nEscolha um dos valores disponíveis para recarregar sua conta ou selecione "Digite outro valor" para inserir um valor personalizado.'],
      ['pix_generating', '⏳ Gerando pagamento, aguarde...'],
      ['pix_generated', '✅ Pagamento gerado com sucesso!'],
      ['pix_qr_message',
        '💰 *ADICIONAR SALDO COM PIX AUTOMÁTICO* 💠\n\n⚠️ Você está prestes a adicionar saldo ao bot!\n\nEscaneie o QR Code acima ou utilize o código PIX enviado abaixo.\n\nO PIX expira em 2 minutos.\n\nO saldo será creditado automaticamente após a confirmação do pagamento.\n\n⚠️ *ADICIONE APENAS O QUE FOR USAR!*\nNão realizamos reembolsos.\n\n━━━━━━━━━━━━(*)\n━━━━━━━━━━\n\n🆔 *ID da Compra:*\n{ID_DA_COMPRA}\n💰 *Valor:* {VALOR}\n📅 *Vencimento:* {DATA_VENCIMENTO}, às {HORA_VENCIMENTO}\n\n━━━━━━━━━━━━(*)\n━━━━━━━━━━\n\n🔑 *O código PIX foi enviado abaixo para facilitar o pagamento!*'],
      ['pix_code_message',
        '📋 *Seu código de pagamento está pronto.*\n\nClique abaixo para copiar.'],
      ['pix_pending_payment',
        '⚠️ *PAGAMENTO PENDENTE!*\n\nDesculpe, você já possui um pagamento em aberto.\nPague a cobrança anterior ou aguarde o vencimento para gerar um novo pagamento.\n\n🆔 *ID:* {ID_DO_PAGAMENTO}\n💰 *Valor:* {VALOR_DO_PAGAMENTO}'],
      ['pix_amount_input',
        '💰 *ADICIONAR SALDO*\n\nQual valor deseja recarregar?\n\nInforme um valor entre R$ 5,00 e R$ 500,00.\n\nDigite o valor desejado abaixo.\n\n⏳ Aguardando sua resposta...\n{NOME_DA_LOJA}'],
      ['pix_amount_invalid',
        '⚠️ Valor inválido.\n\nDigite um valor entre R$ 5,00 e R$ 500,00 ou envie /cancelar:'],
      ['pix_cancelled',
        '❌ Saldo cancelado com sucesso, o valor não foi creditado.'],
      ['pix_reminder',
        '⚠️ *PAGAMENTO NÃO IDENTIFICADO!*\n\nPercebemos que você não finalizou o pagamento de:\n\n🛍️ *Produto/Recarga:* {NOME_SERVIÇO}\n💰 *Valor:* R$ {VALOR}\n🆔 *ID:* {ID_DO_PAGAMENTO}\n\nDeseja tentar novamente?\n{NOME_DA_LOJA}'],
      ['pix_error_generic',
        '❌ Não foi possível gerar o pagamento. Tente novamente em alguns instantes.'],
      ['pix_paid_success',
        '✅ *PAGAMENTO CONFIRMADO!*\n\n💰 *Valor:* {VALOR}\n🆔 *ID:* {ID_DO_PAGAMENTO}\n\nSeu saldo foi creditado com sucesso!\n\n💰 *NOVO SALDO:* R$ {NOVO_SALDO}']
    ];

    for (const [key, text] of messages) {
      await client.query(
        'INSERT INTO messages (key, text) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
        [key, text]
      );
    }

    const buttonGroups = {
      pix_menu: [
        { label: 'R$ 5,00', type: 'reply', action_data: { callback: 'pix_amount_5' }, order_index: 0 },
        { label: 'R$ 10,00', type: 'reply', action_data: { callback: 'pix_amount_10' }, order_index: 1 },
        { label: 'R$ 8,00', type: 'reply', action_data: { callback: 'pix_amount_8' }, order_index: 2 },
        { label: 'R$ 20,00', type: 'reply', action_data: { callback: 'pix_amount_20' }, order_index: 3 },
        { label: '✏️ Digitar outro valor', type: 'reply', action_data: { callback: 'pix_custom_amount' }, order_index: 4 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 5 }
      ],
      pix_code_message: [
        { label: '📋 Copiar código PIX', type: 'copy', action_data: { copy: '{CODIGO_PIX}' }, order_index: 0 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 1 }
      ],
      pix_pending_payment: [
        { label: '📋 Copiar código PIX', type: 'copy', action_data: { copy: '{CODIGO_PIX}' }, order_index: 0 },
        { label: '💸 Menu PIX', type: 'reply', action_data: { callback: 'open_pix_menu' }, order_index: 1 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 2 }
      ],
      pix_amount_input: [
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'pix_cancel' }, order_index: 0 }
      ],
      pix_amount_invalid: [
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'pix_cancel' }, order_index: 0 }
      ],
      pix_reminder: [
        { label: '🛒 Comprar Novamente', type: 'flow', action_data: { callback: 'add_balance', flow_id: '' }, order_index: 0 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 1 }
      ],
      pix_paid_success: [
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
