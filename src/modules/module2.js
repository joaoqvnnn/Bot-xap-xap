// src/modules/module2.js
const fs = require('fs');
const path = require('path');
const db = require('../database');
const messagesService = require('../services/messages');
const usersService = require('../services/users');
const variablesService = require('../services/variables');
const paymentsService = require('../services/payments');
const provider = require('../payments/provider');
const sender = require('../whatsapp/sender');
const router = require('../router');
const module1 = require('./module1');
const poller = require('../services/paymentPoller');

const FIXED_VALUES = {
  pix_amount_5: 5,
  pix_amount_10: 10,
  pix_amount_8: 8,
  pix_amount_20: 20
};

function formatBRL(v) {
  return Number(v).toFixed(2).replace('.', ',');
}

function buildContext(user, extra = {}) {
  const phone = (user.whatsapp_jid || '').replace(/@.*$/, '').replace(/:\d+$/, '');
  return {
    userName: user.push_name || '',
    phoneNumber: phone,
    balance: formatBRL(user.balance || 0),
    bonusBalance: formatBRL(user.bonus_balance || 0),
    ...extra
  };
}

async function resolveButtons(buttons, context) {
  const resolved = [];
  for (const btn of buttons) {
    const action = { ...(btn.action_data || {}) };
    if (btn.type === 'link' && action.url_setting) {
      action.url = (await messagesService.getSetting(action.url_setting)) || '';
    }
    if (btn.type === 'copy' && action.copy) {
      action.copy = await variablesService.replaceVariables(action.copy, context);
    }
    resolved.push({ ...btn, action_data: action });
  }
  return resolved;
}

async function sendMessageKey(sock, jid, messageKey, context) {
  const data = await messagesService.getMessageWithButtons(messageKey);
  if (!data) {
    console.error(`[module2] message not found in DB: ${messageKey}`);
    return;
  }
  const text = await variablesService.replaceVariables(data.text, context);
  const buttons = await resolveButtons(data.buttons, context);
  await sender.sendMessageWithButtons(sock, jid, text, buttons);
}

async function sendQrAndCode(sock, jid, payment, user) {
  const expires = payment.expires_at ? new Date(payment.expires_at) : new Date(Date.now() + 15 * 60 * 1000);
  const validityDate = expires.toLocaleDateString('pt-BR');
  const validityTime = expires.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  const ctx = buildContext(user, {
    purchaseId: payment.id,
    paymentId: payment.id,
    value: formatBRL(payment.amount),
    pixCode: payment.pix_code || '',
    validityDate,
    validityTime
  });

  const qrData = await messagesService.getMessageWithButtons('pix_qr_message');
  const qrText = await variablesService.replaceVariables(qrData.text, ctx);

  if (payment.qr_code_image && payment.qr_code_image.startsWith('data:image')) {
    const base64 = payment.qr_code_image.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64, 'base64');
    try {
      await sock.sendMessage(jid, { image: buffer, caption: qrText });
    } catch (err) {
      console.error('[module2] send QR image error:', err.message);
      await sock.sendMessage(jid, { text: qrText });
    }
  } else {
    await sock.sendMessage(jid, { text: qrText });
  }

  await sendMessageKey(sock, jid, 'pix_code_message', ctx);
}

async function generatePayment(sock, jid, user, amount) {
  try {
    const pending = await paymentsService.getPendingPaymentByUser(user.id);
    if (pending) {
      const ctx = buildContext(user, {
        paymentId: pending.id,
        paymentValue: formatBRL(pending.amount),
        pixCode: pending.pix_code || ''
      });
      await sendMessageKey(sock, jid, 'pix_pending_payment', ctx);
      await usersService.updateUserState(jid, 'main_menu');
      return;
    }

    const genMsg = await messagesService.getMessage('pix_generating');
    const genText = await variablesService.replaceVariables(genMsg?.text || '⏳ Gerando pagamento, aguarde...', buildContext(user));
    const sent = await sock.sendMessage(jid, { text: genText });

    let pixData;
    try {
      pixData = await provider.createPix(amount, `Recarga R$ ${formatBRL(amount)}`);
    } catch (err) {
      console.error('[module2] provider error:', err.message);
      try {
        await sock.sendMessage(jid, { text: '❌ Erro ao gerar pagamento.', edit: sent.key });
      } catch (_) {}
      await sendMessageKey(sock, jid, 'pix_error_generic', buildContext(user));
      await usersService.updateUserState(jid, 'main_menu');
      return;
    }

    const payment = await paymentsService.createPayment(user.id, amount, pixData, 'balance');

    const doneMsg = await messagesService.getMessage('pix_generated');
    const doneText = await variablesService.replaceVariables(doneMsg?.text || '✅ Pagamento gerado com sucesso!', buildContext(user));
    try {
      await sock.sendMessage(jid, { text: doneText, edit: sent.key });
    } catch (err) {
      console.error('[module2] edit error:', err.message);
    }

    await sendQrAndCode(sock, jid, payment, user);
    await usersService.updateUserState(jid, 'main_menu');
  } catch (err) {
    console.error('[module2] generatePayment fatal error:', err.message);
    try {
      await sendMessageKey(sock, jid, 'pix_error_generic', buildContext(user));
    } catch (_) {}
    await usersService.updateUserState(jid, 'main_menu');
  }
}

async function openPixMenu(sock, jid, user) {
  const pending = await paymentsService.getPendingPaymentByUser(user.id);
  if (pending) {
    const ctx = buildContext(user, {
      paymentId: pending.id,
      paymentValue: formatBRL(pending.amount),
      pixCode: pending.pix_code || ''
    });
    await sendMessageKey(sock, jid, 'pix_pending_payment', ctx);
    return;
  }
  await sendMessageKey(sock, jid, 'pix_menu', buildContext(user));
  await usersService.updateUserState(jid, 'main_menu');
}

function registerHandlers() {
  router.registerButton('add_balance', async (sock, jid, user) => {
    await openPixMenu(sock, jid, user);
  });

  router.registerButton('open_pix_menu', async (sock, jid, user) => {
    await openPixMenu(sock, jid, user);
  });

  for (const [buttonId, value] of Object.entries(FIXED_VALUES)) {
    router.registerButton(buttonId, async (sock, jid, user) => {
      await generatePayment(sock, jid, user, value);
    });
  }

  router.registerButton('pix_custom_amount', async (sock, jid, user) => {
    await sendMessageKey(sock, jid, 'pix_amount_input', buildContext(user));
    await usersService.updateUserState(jid, 'pix_waiting_amount');
  });

  router.registerButton('pix_cancel', async (sock, jid, user) => {
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'pix_cancelled', buildContext(user));
  });

  router.registerButton('main_menu', async (sock, jid, user) => {
    await usersService.updateUserState(jid, 'main_menu');
    await module1.sendMessageKey(sock, jid, 'welcome', buildContext(user));
  });

  router.registerMessage('pix_waiting_amount', async (sock, jid, user, msg) => {
    const text = (sender.extractText(msg) || '').trim();
    if (!text) return false;

    if (text.toLowerCase() === '/cancelar') {
      await usersService.updateUserState(jid, 'main_menu');
      await sendMessageKey(sock, jid, 'pix_cancelled', buildContext(user));
      return true;
    }

    const normalized = text.replace(/[^\d.,]/g, '').replace(',', '.');
    const amount = parseFloat(normalized);

    if (!Number.isFinite(amount) || amount < 5 || amount > 500) {
      await sendMessageKey(sock, jid, 'pix_amount_invalid', buildContext(user));
      return true;
    }

    await generatePayment(sock, jid, user, amount);
    return true;
  });
}

async function init() {
  const sql = fs.readFileSync(path.join(__dirname, '../database/migrations/002_pix.sql'), 'utf8');
  await db.query(sql);

  const seed = require('../database/seed-module2');
  await seed.run();

  registerHandlers();

  poller.setModule2({ sendMessageKey });
  poller.start();

  console.log('[module2] inicializado');
}

module.exports = { init, sendMessageKey, buildContext };
