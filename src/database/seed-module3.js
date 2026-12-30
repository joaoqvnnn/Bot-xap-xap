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
        ('product_recovery_max_minutes', '25')
      ON CONFLICT (key) DO NOTHING
    `);

    const messages = [
      ['module3_premium_intro',
        '📁 *Ver Serviços*\n\n👇 *Clique em Ver Serviços e confira nossas assinaturas premium!* 📺 🎧\n\n💎 Qualidade, variedade e preços especiais em um só lugar!\n{NOME_DA_LOJA}'],
      ['module3_services_list',
        '📁 *Assinaturas Premium*\n\nToque em uma opção para ver mais detalhes:'],
      ['module3_no_products',
        '❌ *Nenhum serviço disponível no momento.*\n\nVolte em instantes.'],
      ['module3_service_details',
        '🛍️ *SERVIÇO: {NOME_SERVIÇO}* 🛍️\n\n┨ 💸 ┨ *VALOR:* R$ {VALOR}\n┨ 💰 ┨ *SEU SALDO:* R$ {SALDO_ATUAL}\n┨ 📦 ┨ *ESTOQUE:* {ESTOQUE}'],
      ['module3_purchase_confirm',
        '🛍️ *CONFIRMAÇÃO DO PEDIDO*\n\n📦 Produto: {NOME_SERVIÇO}\n💰 Valor: R$ {VALOR}\n👛 Seu saldo: R$ {SALDO_ATUAL}\n━━━━━━━━━━━━━━━━━━\n━━━━━━\n\nDeseja confirmar a compra?\n\nAo confirmar, o valor será descontado automaticamente da sua carteira.'],
      ['module3_purchase_cancelled',
        '❌ Compra cancelada com sucesso.\n\nNenhuma compra foi creditada e o saldo não foi descontado.'],
      ['module3_insufficient_balance',
        '⚠️ *Saldo insuficiente!*\n\nVocê não tem saldo suficiente para realizar esta compra.\nAdicione saldo e tente novamente.'],
      ['module3_purchase_success',
        '🎉 *COMPRA REALIZADA COM SUCESSO!*\n\n📦 Produto: {NOME_SERVIÇO}\n💰 Valor pago: R$ {VALOR}\n👛 Saldo restante: R$ {SALDO_RESTANTE}\n━━━━━━━━━━━━━━━━━━\n━━━━━━\n\n✅ Seu produto está sendo processado para entrega.\n\nObrigado por comprar na {NOME_DA_LOJA}! 🐶'],
      ['module3_out_of_stock',
        '⚠️ *Produto sem estoque.*\n\nEste serviço está temporariamente indisponível. Tente novamente mais tarde.'],
      ['module3_recovery',
        '👀 *Você estava olhando este produto!*\n\n🛍️ *Produto:* {NOME_SERVIÇO}\n💰 *Valor:* R$ {VALOR}\n📦 *Estoque:* {ESTOQUE}\n\nAinda deseja adquirir?\n{NOME_DA_LOJA}'],
      ['module3_creds_no_purchase',
        '❌ *Você ainda não realizou nenhuma compra.*\n\nCompre uma assinatura para acessar suas credenciais.'],
      ['module3_creds_prompt_email',
        '🔐 *Ver Credenciais*\n\nDigite seu *e-mail* abaixo:'],
      ['module3_creds_prompt_password',
        '🔐 *Ver Credenciais*\n\nDigite sua *senha* abaixo:'],
      ['module3_creds_prompt_password_confirm',
        '🔐 *Ver Credenciais*\n\nRepita sua *senha*:'],
      ['module3_creds_email_invalid',
        '⚠️ E-mail inválido.\n\nDigite um e-mail válido ou envie /cancelar.'],
      ['module3_creds_password_mismatch',
        '⚠️ As senhas não coincidem.\n\nDigite a senha novamente:'],
      ['module3_creds_password_short',
        '⚠️ Senha muito curta.\n\nDigite uma senha com pelo menos 4 caracteres:'],
      ['module3_creds_code_sent',
        '📧 Código de verificação enviado para:\n*{EMAIL_DO_USUARIO}*\n\n🔐 Digite o código que enviei por e-mail para confirmar sua identidade.'],
      ['module3_creds_code_prompt',
        '🔐 Digite o código de 6 dígitos que enviei por e-mail:'],
      ['module3_creds_code_wrong_2',
        '❌ Código incorreto. Você ainda tem *2 tentativas*.\nToque abaixo e digite o novo código.'],
      ['module3_creds_code_wrong_1',
        '❌ Código incorreto. Você ainda tem *1 tentativa*.\nToque abaixo e digite o novo código.'],
      ['module3_creds_code_wrong_0',
        '❌ Código incorreto. Tente novamente.'],
      ['module3_creds_code_expired',
        '❌ Código expirado. Vamos recomeçar quando quiser. 🔁'],
      ['module3_creds_code_resent',
        '📧 Novo código enviado para:\n*{EMAIL_DO_USUARIO}*'],
      ['module3_creds_success',
        '✅ *Código validado com sucesso!*\n\n📧 Suas credenciais foram enviadas para o e-mail:\n*{EMAIL_DO_USUARIO}*\n\n📬 Caso não encontre a mensagem, verifique a caixa de *Spam* ou *Lixo Eletrônico*.'],
      ['module3_creds_email_error',
        '❌ Não foi possível enviar o e-mail. Tente novamente em instantes.'],
      ['module3_creds_cancelled',
        '❌ Operação cancelada.'],
      ['module3_creds_email_prefilled',
        '🔐 *Ver Credenciais*\n\nE-mail cadastrado: *{EMAIL_DO_USUARIO}*\n\nDigite sua *senha* abaixo:']
    ];

    for (const [key, text] of messages) {
      await client.query(
        'INSERT INTO messages (key, text) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
        [key, text]
      );
    }

    const buttonGroups = {
      module3_premium_intro: [
        { label: '📁 Ver Serviços', type: 'flow', action_data: { callback: 'module3_view_services', flow_id: '' }, order_index: 0 }
      ],
      module3_service_details: [
        { label: '🛒 Comprar', type: 'reply', action_data: { callback: 'module3_buy' }, order_index: 0 },
        { label: '💸 Adicionar Saldo', type: 'reply', action_data: { callback: 'add_balance' }, order_index: 1 },
        { label: '🏠 Menu Inicial', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 2 }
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
        { label: '🔑 Ver Credenciais', type: 'flow', action_data: { callback: 'module3_view_credentials', flow_id: '' }, order_index: 1 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 2 }
      ],
      module3_recovery: [
        { label: '🛒 Ver Produto / Comprar', type: 'flow', action_data: { callback: 'module3_recovery_view_product', flow_id: '' }, order_index: 0 }
      ],
      module3_creds_no_purchase: [
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 0 }
      ],
      module3_creds_prompt_email: [
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'module3_cancel_credentials' }, order_index: 0 }
      ],
      module3_creds_prompt_password: [
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'module3_cancel_credentials' }, order_index: 0 }
      ],
      module3_creds_prompt_password_confirm: [
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'module3_cancel_credentials' }, order_index: 0 }
      ],
      module3_creds_email_invalid: [
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'module3_cancel_credentials' }, order_index: 0 }
      ],
      module3_creds_password_mismatch: [
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'module3_cancel_credentials' }, order_index: 0 }
      ],
      module3_creds_code_sent: [
        { label: '🔐 Validar Código', type: 'flow', action_data: { callback: 'module3_resend_prompt_code', flow_id: '' }, order_index: 0 },
        { label: '🔁 Reenviar Código', type: 'reply', action_data: { callback: 'module3_resend_code' }, order_index: 1 },
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'module3_cancel_credentials' }, order_index: 2 }
      ],
      module3_creds_code_prompt: [
        { label: '🔁 Reenviar Código', type: 'reply', action_data: { callback: 'module3_resend_code' }, order_index: 0 },
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'module3_cancel_credentials' }, order_index: 1 }
      ],
      module3_creds_code_wrong_2: [
        { label: '🔐 Validar Código', type: 'flow', action_data: { callback: 'module3_resend_prompt_code', flow_id: '' }, order_index: 0 },
        { label: '🔁 Reenviar Código', type: 'reply', action_data: { callback: 'module3_resend_code' }, order_index: 1 }
      ],
      module3_creds_code_wrong_1: [
        { label: '🔐 Validar Código', type: 'flow', action_data: { callback: 'module3_resend_prompt_code', flow_id: '' }, order_index: 0 },
        { label: '🔁 Reenviar Código', type: 'reply', action_data: { callback: 'module3_resend_code' }, order_index: 1 }
      ],
      module3_creds_success: [
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 0 }
      ],
      module3_creds_email_prefilled: [
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'module3_cancel_credentials' }, order_index: 0 }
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
