// src/database/seed-module5.js
const { pool } = require('./index');

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const messages = [
      ['associados_menu',
        '💼 *ÁREA DO ASSOCIADO* 💼\n\n━━━━━━━❰✭❱━━━━━━━\n\n🔗 *SEU LINK DE INDICAÇÃO:*  \nhttps://api.whatsapp.com/send?phone={NUMERO_BOT}&text=BONUS_COD_{numero_do_usuario}  \n_(Clique e abra uma conversa já com seu código de indicação pronto!)_\n\n》═══════~ OU ~═══════《\n\n🆔 *CÓDIGO DE INDICAÇÃO:*  \nBONUS_COD_{numero_do_usuario}  \n_(Envie este código no bot para ser indicado automaticamente.)_\n\n━━━━━━━❰✭❱━━━━━━━\n\n┏━━━━━━━━━━━━━━━┓  \n📊 *ESTATÍSTICAS DO ASSOCIADO*  \n┗━━━━━━━━━━━━━━━┛\n\n💰 *Bônus/Saldo Atual:* R$ {SALDO_BONUS}  \n👥 *Total de Indicados:* {TOTAL_INDICADOS}  \n📈 *Percentual de Ganho Sobre Vendas:* {PERCENTUAL_GANHO}%\n{NOME_DA_LOJA}'],
      ['referral_applied',
        '✅ *Código de indicação aplicado com sucesso!*\n\nVocê foi indicado por: {nome_do_indicador}'],
      ['comissao_recebida',
        '💸 *NOVA COMISSÃO RECEBIDA!*\n\n👤 Indicado: {nome_do_indicado}\n🛒 Ação: {TIPO_OPERACAO}\n💰 Valor da comissão: R$ {VALOR_COMISSAO}\n💼 Bônus acumulado: R$ {SALDO_BONUS}\n{NOME_DA_LOJA}'],
      ['converter_comissao_no_commission',
        '💵 *Você não possui comissões disponíveis para conversão.*\n{NOME_DA_LOJA}'],
      ['converter_comissao_prompt',
        '💵 *CONVERTER COMISSÃO*\n\n⏳ Você possui R$ {SALDO_COMISSAO} em comissões.\n\nInforme a quantidade que deseja converter em saldo.\n\nVocê tem 80 segundos para responder.'],
      ['converter_comissao_cancelled',
        '❌ *CONVERSÃO CANCELADA*\n\nSuas comissões continuam disponíveis: R$ {SALDO_COMISSAO}'],
      ['converter_comissao_invalid',
        '⚠️ Valor inválido.\n\nDigite um valor entre R$ {VALOR_MINIMO_COMISSAO} e R$ {VALOR_MAXIMO_COMISSAO} ou envie /cancelar:'],
      ['converter_comissao_success',
        '🎉 *COMISSÃO CONVERTIDA COM SUCESSO!*\n\n💵 Comissão convertida: R$ {VALOR_CONVERTIDO}\n💰 Novo saldo: R$ {NOVO_SALDO}'],
      ['converter_comissao_insufficient',
        '⚠️ *Saldo de comissão insuficiente!*\n\nSuas comissões atuais: R$ {SALDO_COMISSAO}']
    ];

    for (const [key, text] of messages) {
      await client.query(
        'INSERT INTO messages (key, text) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING',
        [key, text]
      );
    }

    const buttonGroups = {
      associados_menu: [
        { label: '📋 Copiar Link de Indicação', type: 'copy', action_data: { copy: 'https://api.whatsapp.com/send?phone={NUMERO_BOT}&text=BONUS_COD_{numero_do_usuario}' }, order_index: 0 },
        { label: '💵 Converter Comissão', type: 'reply', action_data: { callback: 'converter_comissao' }, order_index: 1 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 2 }
      ],
      comissao_recebida: [
        { label: '💼 Área de Associados', type: 'reply', action_data: { callback: 'affiliates' }, order_index: 0 },
        { label: '💵 Converter Comissão', type: 'reply', action_data: { callback: 'converter_comissao' }, order_index: 1 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 2 }
      ],
      converter_comissao_no_commission: [
        { label: '📋 Minha Conta', type: 'reply', action_data: { callback: 'my_account' }, order_index: 0 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 1 }
      ],
      converter_comissao_prompt: [
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'converter_cancel' }, order_index: 0 }
      ],
      converter_comissao_invalid: [
        { label: '❌ Cancelar', type: 'reply', action_data: { callback: 'converter_cancel' }, order_index: 0 }
      ],
      converter_comissao_success: [
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 0 }
      ],
      converter_comissao_insufficient: [
        { label: '💵 Converter Comissão', type: 'reply', action_data: { callback: 'converter_comissao' }, order_index: 0 },
        { label: '📋 Minha Conta', type: 'reply', action_data: { callback: 'my_account' }, order_index: 1 },
        { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 2 }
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
