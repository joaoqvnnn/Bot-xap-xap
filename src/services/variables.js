// src/services/variables.js
const messagesService = require('./messages');

async function replaceVariables(text, context) {
  if (!text) return text;

  const storeName = context.storeName || (await messagesService.getSetting('store_name')) || '';

  const replacements = {
    '{NOME_DA_LOJA}': storeName,
    '{nome_do_zap}': context.userName || '',
    '{numero_do_usuario}': context.phoneNumber || '',
    '{NUMERO_BOT}': context.botPhone || '',
    '{SALDO_ATUAL}': context.balance || '0,00',
    '{SALDO_BONUS}': context.bonusBalance || '0,00',
    '{NOVO_SALDO}': context.newBalance || '0,00',
    '{SALDO_RESTANTE}': context.newBalance || context.saldoRestante || '0,00',
    '{NOVO_BONUS}': context.newBonus || '0,00',
    '{SALDO_COMISSAO}': context.commissionBalance || '0,00',
    '{ID_DA_COMPRA}': context.purchaseId || '',
    '{ID_DO_PAGAMENTO}': context.paymentId || '',
    '{VALOR_DO_PAGAMENTO}': context.paymentValue || '',
    '{CODIGO_PIX}': context.pixCode || '',
    '{EMAIL_DO_USUARIO}': context.maskedEmail || '',
    '{NOME_SERVIÇO}': context.serviceName || '',
    '{NOME_PRODUTO}': context.productName || context.serviceName || '',
    '{VALOR}': context.value || '0,00',
    '{ESTOQUE}': context.stock || '0',
    '{EMOJI_PRODUTO}': context.productEmoji || '',
    '{DATA_ABASTECIMENTO}': context.restockDate || '',
    '{DATA_VALIDADE}': context.validityDate || '',
    '{DATA_VENCIMENTO}': context.validityDate || '',
    '{HORA_VENCIMENTO}': context.validityTime || '',
    '{DATA_COMPRA}': context.purchaseDate || '',
    '{TOTAL_INDICADOS}': context.totalIndicados || '0',
    '{PERCENTUAL_GANHO}': context.percentualGanho || '0',
    '{VALOR_MINIMO_COMISSAO}': context.valorMinimoComissao || '',
    '{VALOR_MAXIMO_COMISSAO}': context.valorMaximoComissao || '',
    '{VALOR_CONVERTIDO}': context.valorConvertido || '',
    '{nome_do_indicador}': context.indicadorName || '',
    '{nome_do_indicado}': context.indicadoName || '',
    '{TIPO_OPERACAO}': context.tipoOperacao || '',
    '{VALOR_COMISSAO}': context.valorComissao || '',
    '{QTD_MARCADOS}': String(context.qtdMarcados || 0),
    '{QTD_ATIVOS}': String(context.qtdAtivos || 0),
    '{PRODUCT_LIST}': context.productList || '(nenhum)',
    '{VALOR_MINIMO_BONUS}': context.valorMinimoBonus || '',
    '{VALOR_MAXIMO_BONUS}': context.valorMaximoBonus || '',
    '{VALOR_RESGATADO}': context.valorResgatado || ''
  };

  let result = text;
  for (const [key, value] of Object.entries(replacements)) {
    result = result.split(key).join(value);
  }
  return result;
}

module.exports = { replaceVariables };
