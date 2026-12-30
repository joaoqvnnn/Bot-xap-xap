// src/database/seed-module3.js
const { pool } = require('./index');

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      INSERT INTO settings (key, value) VALUES
        ('smtp_host', ''),
        ('smtp_port', '587'),
        ('smtp_user', ''),
        ('smtp_pass', ''),
        ('smtp_from', ''),
        ('email_code_expiry_minutes', '15'),
        ('product_recovery_min_minutes', '10'),
        ('product_recovery_max_minutes', '25'),
        ('flow_services_id', ''),
        ('flow_recovery_id', ''),
        ('flow_credentials_id', ''),
        ('flow_code_id', '')
      ON CONFLICT (key) DO NOTHING
    `);

    const messages = [
      ['module3_premium_intro',
        '📁 *Ver Serviços*\n\n👇 *Clique em Ver Serviços e confira nossas assinaturas premium!* 📺 🎧\n\n💎 Qualidade, variedade e preços especiais em um só lugar!\n{NOME_DA_LOJA}'],
      ['module3_services_list',
        '📁 Ver Serviços\n\n📁 Assinaturas Premium'],
      ['module3_service_details_header',
        '{NOME_SERVIÇO}\n💰 R$ {VALOR} | 📦 Estoque: {ESTOQUE}'],
      ['module3_service_details',
        '🛍️ *SERVIÇO: {NOME_SERVIÇO}* 🛍️\n\n┨ 💸 ┨ *VALOR:* R$ {VALOR}\n┨ 💰 ┨ *SEU SALDO:* R$ {SALDO_ATUAL}\n┨ 📦 ┨ *ESTOQUE:* {ESTOQUE}'],
      ['module3_recovery',
        '👀 *Você estava olhando este produto!*\n\n🛍️ *Produto:* {NOME_SERVIÇO}\n💰 *Valor:* R$ {VALOR}\n📦 *Estoque:* {ESTOQUE}\n\nAinda deseja adquirir?\n{NOME_DA_LOJA}'],
      ['module3_purchase_confirm',
        '🛍️ *CONFIRMAÇÃO DO PEDIDO*\n\n📦 Produto: {NOME_SERVIÇO}\n💰 Valor: R$ {VALOR}\n👛 Seu saldo: R$ {SALDO_ATUAL}\n━━━━━━━━━━━━━━━━━━\n━━━━━━\n\nDeseja confirmar a compra?\n\nAo confirmar, o valor será descontado automaticamente da sua carteira.'],
      ['module3_purchase_cancelled',
        '❌ Compra cancelada com sucesso.\n\nNenhuma compra foi creditada e o saldo não foi descontado.'],
      ['module3_insufficient_balance',
        '⚠️ *Saldo insuficiente!*\n\nVocê não tem saldo suficiente para realizar esta compra.\nAdicione saldo e tente novamente.'],
      ['module3_purchase_success',
        '🎉 *COMPRA REALIZADA COM SUCESSO!*\n\n📦 Produto: {NOME_SERVIÇO}\n💰 Valor pago: R$ {VALOR}\n👛 Saldo restante: R$ {SALDO_RESTANTE}\n━━━━━━━━━━━━━━━━━━\n━━━━━━\n\n✅ Seu produto está sendo processado para entrega.\n\nObrigado por comprar na {NOME_DA_LOJA}! 🐶'],
      ['module3_flow_response_sent',
        'Resposta enviada.\nMostrar resposta'],
      ['module3_creds_ask_code',
        '🔐 Digite o código que enviei por e-mail para confirmar sua identidade.'],
      ['module3_code_screen',
        'Informe o código de 6 dígitos\n\nDigite abaixo o código recebido'],
      ['module3_code_wrong_2',
        '❌ Código incorreto. Você ainda tem 2 tentativas.\nToque abaixo e digite o novo código.'],
      ['module3_code_wrong_1',
        '❌ Código incorreto. Você ainda tem 1 tentativa.\nToque abaixo e digite o novo código.'],
      ['module3_code_wrong_0',
        '❌ Código incorreto. Tente novamente.'],
      ['module3_code_expired',
        '❌ Código expirado. Vamos recomeçar quando quiser. 🔁'],
      ['module3_code_success',
        '✅ *Código validado com sucesso!*\n\n📧 Suas credenciais foram enviadas para o e-mail:\n*{EMAIL_DO_USUARIO}*\n\n📬 Caso não encontre a mensagem, verifique a caixa de *Spam* ou *Lixo Eletrônico*.'],
      ['module3_creds_screen_new',
        '🔑 *Ver Credenciais*\n\nSenha (oculta em bolinhas)\nRepetir Senha (oculta em bolinhas)\nE-mail\n\nEnvie no formato:\n<senha> | <repetir senha> | <e-mail>'],
      ['module3_creds_screen_registered',
        '🔑 *Ver Credenciais*\n\nSenha (oculta em bolinhas)\nE-mail\n\nEnvie no formato:\n<senha> | <e-mail>'],
      ['module3_creds_invalid_format',
        '⚠️ Dados inválidos. Envie exatamente no formato solicitado ou digite /cancelar.'],
      ['module3_creds_cancelled',
        '❌ Operação cancelada.'],
      ['module3_out_of_stock',
        '⚠️ *Produto sem estoque.*\n\nEste serviço está temporariamente indisponível. Tente novamente mais tarde.'],
      ['module3_no_products',
        '❌ *Nenhum serviço disponível no momento.*\n\nVolte em instantes.'],
      ['module3_creds_no_purchase',
        '❌ *Você ainda não realizou nenhuma compra.*\n\nCompre uma assinatura para acessar suas credenciais.']
    ];

    for (const [key, text] of messages) {
      await client.query(
        `INSERT INTO messages (key, text) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET text = EXCLUDED.text, updated_at = NOW()`,
        [key, text]
      );
    }

    await client.query(`DELETE FROM buttons WHERE message_key LIKE 'module3_%'`);

    const buttonGroups = {
      module3_premium_intro: [
        { label: '📁 Ver Serviços', type: 'flow', action_data: { callback: 'module3_view_services', flow_setting: 'flow_services_id', flow_action: 'navigate', flow_action_payload: { screen: 'SERVICES' } }, order_index: 0 }
      ],
      module3_service_details: [
        { label: '🛒 Comprar', type: 'reply', action_data: { callback: 'module3_buy' }, order_index: 0 },
        { label: '💸 Adicionar Saldo', type: 'reply', action_data: { callback: 'add_balance' }, order_index: 1 },
        { label: '🏠 Menu Inicial', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 2 }
      ],
      module3_recovery: [
        { label: '🛒 Ver Produto / Comprar', type: 'flow', action_data: { callback: 'module3_recovery_view_product', flow_setting: 'flow_recovery_id', flow_action: 'navigate', flow_action_payload: { screen: 'PRODUCT' } }, order_index: 0 }
      ],
      module3_purchase_confirm: [
        { label: '✅ Confirmar Compra', type: 'reply', action_data: { callback: 'module3_confirm_purchase' }, order_index: 0 },
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'module3_cancel_purchase' }, order_index: 1 }
      ],
      module3_insufficient_balance: [
        { label: '💸 Adicionar Saldo', type: 'reply', action_data: { callback: 'add_balance' }, order_index: 0 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 1 }
      ],
      module3_purchase_success: [
        { label: '🔗 Ativar Produto', type: 'link', action_data: { url_from_product: true }, order_index: 0 },
        { label: '🔑 Ver Credenciais', type: 'flow', action_data: { callback: 'module3_view_credentials', flow_setting: 'flow_credentials_id', flow_action: 'navigate', flow_action_payload: { screen: 'CREDENTIALS' } }, order_index: 1 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 2 }
      ],
      module3_creds_ask_code: [
        { label: 'Validar Código', type: 'flow', action_data: { callback: 'module3_validate_code', flow_setting: 'flow_code_id', flow_action: 'navigate', flow_action_payload: { screen: 'CODE' } }, order_index: 0 }
      ],
      module3_code_screen: [
        { label: 'Reenviar código', type: 'reply', action_data: { callback: 'module3_resend_code' }, order_index: 0 },
        { label: 'Validar código', type: 'reply', action_data: { callback: 'module3_waiting_code_input' }, order_index: 1 }
      ],
      module3_code_wrong_2: [
        { label: 'Validar Código', type: 'flow', action_data: { callback: 'module3_validate_code', flow_setting: 'flow_code_id', flow_action: 'navigate', flow_action_payload: { screen: 'CODE' } }, order_index: 0 }
      ],
      module3_code_wrong_1: [
        { label: 'Validar Código', type: 'flow', action_data: { callback: 'module3_validate_code', flow_setting: 'flow_code_id', flow_action: 'navigate', flow_action_payload: { screen: 'CODE' } }, order_index: 0 }
      ],
      module3_code_success: [
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 0 }
      ],
      module3_creds_screen_new: [
        { label: 'Enviar', type: 'reply', action_data: { callback: 'module3_waiting_creds_input' }, order_index: 0 },
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'module3_cancel_credentials' }, order_index: 1 }
      ],
      module3_creds_screen_registered: [
        { label: 'Enviar', type: 'reply', action_data: { callback: 'module3_waiting_creds_input' }, order_index: 0 },
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'module3_cancel_credentials' }, order_index: 1 }
      ],
      module3_creds_no_purchase: [
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 0 }
      ]
    };

    for (const [messageKey, buttons] of Object.entries(buttonGroups)) {
      for (const btn of buttons) {
        await client.query(
          `INSERT INTO buttons (message_key, label, type, action_data, order_index)
           VALUES ($1::text, $2::text, $3::text, $4::jsonb, $5::int)`,
          [messageKey, btn.label, btn.type, JSON.stringify(btn.action_data), btn.order_index]
        );
      }
    }

    const { rows } = await client.query('SELECT COUNT(*)::int AS count FROM products');
    if (rows[0].count === 0) {
      const products = [
        { name: 'Netflix Premium', emoji: '🎬', price: 15.00, stock: 10, description: 'Conta Netflix Premium 4K', activation_url: 'https://www.netflix.com/br/', category: 'Streaming' },
        { name: 'Spotify Premium', emoji: '🎵', price: 12.00, stock: 5, description: 'Spotify Premium Individual', activation_url: 'https://www.spotify.com/br/', category: 'Música' },
        { name: 'Disney+ Premium', emoji: '🏰', price: 18.00, stock: 8, description: 'Disney+ Premium 4K', activation_url: 'https://www.disneyplus.com/pt-br', category: 'Streaming' }
      ];
      for (const p of products) {
        await client.query(
          `INSERT INTO products (name, emoji, price, stock, description, activation_url, category)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [p.name, p.emoji, p.price, p.stock, p.description, p.activation_url, p.category]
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
