// src/database/seed.js
const { pool } = require('./index');

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      INSERT INTO settings (key, value) VALUES
        ('store_name', 'NOME_DA_LOJA'),
        ('channel_url', 'COLOQUE_AQUI_O_LINK_DO_CANAL'),
        ('group_url', 'COLOQUE_AQUI_O_LINK_DO_GRUPO'),
        ('channel_jid', '000000000000000000@newsletter'),
        ('group_jid', '000000000000000000@g.us')
      ON CONFLICT (key) DO NOTHING
    `);

    await client.query(`
      INSERT INTO messages (key, text) VALUES
        ('access_restricted', $1),
        ('verify_case_a', $2),
        ('verify_case_b', $3),
        ('verify_case_c', $4),
        ('welcome', $5)
      ON CONFLICT (key) DO NOTHING
    `, [
      '🔒 *ACESSO RESTRITO*\n\nPara utilizar nosso serviço é obrigatório se inscrever no nosso *Canal* e no nosso *Grupo*.\n\n1️⃣ Entre no Canal\n2️⃣ Entre no Grupo\n\n⚡ A liberação é automática assim que você entrar nos dois!',
      '⚠️ *Verificação pendente*\n\n❌ Você ainda não entrou no *Grupo*.\n\nEntre nos locais indicados acima e toque em *Verificar Participação* novamente.',
      '⚠️ *Verificação pendente*\n\n❌ Você ainda não entrou no *canal*.\n\nEntre nos locais indicados acima e toque em *Verificar Participação* novamente.',
      '⚠️ *Verificação pendente*\n\n❌ Você ainda não entrou no *Grupo*.\n❌ Você ainda não entrou no *Canal*.\n\nEntre nos locais indicados acima e toque em *Verificar Participação* novamente.',
      '🎉 *BEM-VINDO(A) À {NOME_DA_LOJA}!*\n🙆 Usuário: {nome_do_zap}\n👤 *NÚMERO:* {numero_do_usuario}\n💰 *SALDO:* R$ 0,00\n━━━━━━━━━━━━━━━━━━━━\n\n🚀 *STREAMINGS COM PREÇO DE REVENDA!*\n\nTenha acesso a contas de diversos serviços com preços especiais para uso próprio ou revenda. 💰\n\n⚠️ Reembolso somente em saldo no bot.'
    ]);

    const restrictedButtons = [
      { label: '📢 Entrar no Canal', type: 'link', action_data: { url_setting: 'channel_url' }, order_index: 0 },
      { label: '👥 Entrar no Grupo', type: 'link', action_data: { url_setting: 'group_url' }, order_index: 1 },
      { label: '✅ Verificar Participação', type: 'reply', action_data: { callback: 'verify_participation' }, order_index: 2 }
    ];

    for (const msgKey of ['access_restricted', 'verify_case_a', 'verify_case_b', 'verify_case_c']) {
      for (const btn of restrictedButtons) {
        await client.query(
          `INSERT INTO buttons (message_key, label, type, action_data, order_index)
           SELECT $1::text, $2::text, $3::text, $4::jsonb, $5::int
           WHERE NOT EXISTS (SELECT 1 FROM buttons WHERE message_key = $1::text AND label = $2::text)`,
          [msgKey, btn.label, btn.type, JSON.stringify(btn.action_data), btn.order_index]
        );
      }
    }

    const welcomeButtons = [
      { label: '💸 Adicionar Saldo', type: 'reply', action_data: { callback: 'add_balance' }, order_index: 0 },
      { label: '📁 Assinaturas Premium', type: 'reply', action_data: { callback: 'premium_subs' }, order_index: 1 },
      { label: '📋 Minha Conta', type: 'reply', action_data: { callback: 'my_account' }, order_index: 2 },
      { label: '🤝 Área de Associados', type: 'reply', action_data: { callback: 'affiliates' }, order_index: 3 },
      { label: '🆘 Contato de Suporte', type: 'reply', action_data: { callback: 'support' }, order_index: 4 },
      { label: '📦 Aviso de Estoque', type: 'flow', action_data: { callback: 'stock_alert', flow_id: '' }, order_index: 5 }
    ];

    for (const btn of welcomeButtons) {
      await client.query(
        `INSERT INTO buttons (message_key, label, type, action_data, order_index)
         SELECT $1::text, $2::text, $3::text, $4::jsonb, $5::int
         WHERE NOT EXISTS (SELECT 1 FROM buttons WHERE message_key = $1::text AND label = $2::text)`,
        ['welcome', btn.label, btn.type, JSON.stringify(btn.action_data), btn.order_index]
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
