// src/modules/module5.js
const db = require('../database');
const messagesService = require('../services/messages');
const usersService = require('../services/users');
const variablesService = require('../services/variables');
const sender = require('../whatsapp/sender');
const router = require('../router');
const whatsapp = require('../whatsapp/connection');
const module1 = require('./module1');
const module3 = require('./module3');

const conversionSessions = new Map();

function formatBRL(v) {
  return Number(v).toFixed(2).replace('.', ',');
}

function getBotPhone(sock) {
  if (!sock || !sock.user || !sock.user.id) return '';
  return sock.user.id.replace(/@.*$/, '').replace(/:\d+$/, '');
}

function buildContext(user, sock, extra = {}) {
  const phone = (user.whatsapp_jid || '').replace(/@.*$/, '').replace(/:\d+$/, '');
  return {
    userName: user.push_name || '',
    phoneNumber: phone,
    botPhone: getBotPhone(sock),
    balance: formatBRL(user.balance || 0),
    bonusBalance: formatBRL(user.commission_balance || 0),
    commissionBalance: formatBRL(user.commission_balance || 0),
    ...extra
  };
}

async function resolveButtons(buttons, ctx) {
  const resolved = [];
  for (const btn of buttons) {
    const action = { ...(btn.action_data || {}) };
    if (btn.type === 'link' && action.url_setting) {
      action.url = (await messagesService.getSetting(action.url_setting)) || '';
    }
    if (btn.type === 'copy' && action.copy) {
      action.copy = await variablesService.replaceVariables(action.copy, ctx);
    }
    resolved.push({ ...btn, action_data: action });
  }
  return resolved;
}

async function sendMessageKey(sock, jid, key, ctx) {
  const data = await messagesService.getMessageWithButtons(key);
  if (!data) {
    console.error(`[module5] message not found: ${key}`);
    return;
  }
  const text = await variablesService.replaceVariables(data.text, ctx);
  const buttons = await resolveButtons(data.buttons, ctx);
  await sender.sendMessageWithButtons(sock, jid, text, buttons);
}

async function showAssociadosMenu(sock, jid, user) {
  const { rows: indicadosRows } = await db.query(
    'SELECT COUNT(*)::int AS count FROM users WHERE referred_by = $1',
    [user.id]
  );
  const percentage = (await messagesService.getSetting('commission_percentage')) || '10';

  const ctx = buildContext(user, sock, {
    totalIndicados: String(indicadosRows[0].count),
    percentualGanho: percentage
  });

  await sendMessageKey(sock, jid, 'associados_menu', ctx);
  await usersService.updateUserState(jid, 'main_menu');
}

async function applyReferral(sock, jid, user, referrer) {
  await db.query(
    'UPDATE users SET referred_by = $1, pending_referral_code = NULL, updated_at = NOW() WHERE id = $2',
    [referrer.id, user.id]
  );

  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0];
  await sendMessageKey(sock, jid, 'referral_applied', buildContext(freshUser, sock, {
    indicadorName: referrer.push_name || ''
  }));
}

async function handleReferralCode(sock, jid, user, msg) {
  const text = (sender.extractText(msg) || '').trim();
  const match = text.match(/^BONUS_COD_(\d+)$/i);
  if (!match) return false;

  const referrerPhone = match[1];
  const referrerJid = `${referrerPhone}@s.whatsapp.net`;
  const referrer = await usersService.getUserByJid(referrerJid);

  if (!referrer || referrer.id === user.id) {
    return true;
  }

  if (user.referred_by) {
    return true;
  }

  if (!user.is_verified) {
    await db.query(
      'UPDATE users SET pending_referral_code = $1, updated_at = NOW() WHERE id = $2',
      [referrerPhone, user.id]
    );
    return false;
  }

  await applyReferral(sock, jid, user, referrer);
  return true;
}

async function handlePostVerify(sock, jid, user) {
  const { rows } = await db.query('SELECT pending_referral_code FROM users WHERE id = $1', [user.id]);
  const pendingCode = rows[0]?.pending_referral_code;
  if (!pendingCode) return;

  const referrerJid = `${pendingCode}@s.whatsapp.net`;
  const referrer = await usersService.getUserByJid(referrerJid);

  if (!referrer || referrer.id === user.id || user.referred_by) {
    await db.query('UPDATE users SET pending_referral_code = NULL WHERE id = $1', [user.id]);
    return;
  }

  await applyReferral(sock, jid, user, referrer);
}

async function awardCommission(indicadoId, operationType, baseAmount) {
  const { rows: indicadoRows } = await db.query('SELECT * FROM users WHERE id = $1', [indicadoId]);
  const indicado = indicadoRows[0];
  if (!indicado || !indicado.referred_by) return;

  const { rows: referrerRows } = await db.query('SELECT * FROM users WHERE id = $1', [indicado.referred_by]);
  const referrer = referrerRows[0];
  if (!referrer) return;

  const percentageStr = (await messagesService.getSetting('commission_percentage')) || '10';
  const percentage = parseFloat(percentageStr);
  const commissionAmount = (Number(baseAmount) * percentage) / 100;

  if (commissionAmount <= 0) return;

  const { rows: updatedRows } = await db.query(
    'UPDATE users SET commission_balance = commission_balance + $1, updated_at = NOW() WHERE id = $2 RETURNING *',
    [commissionAmount, referrer.id]
  );
  const updatedReferrer = updatedRows[0];

  const sock = whatsapp.getSocket();
  if (!sock || whatsapp.getStatus() !== 'connected') return;

  try {
    await sendMessageKey(sock, referrer.whatsapp_jid, 'comissao_recebida', buildContext(updatedReferrer, sock, {
      indicadoName: indicado.push_name || '',
      tipoOperacao: operationType,
      valorComissao: formatBRL(commissionAmount)
    }));
  } catch (err) {
    console.error('[module5] notify commission error:', err.message);
  }
}

function clearConversionSession(userId) {
  const entry = conversionSessions.get(userId);
  if (entry) {
    clearTimeout(entry.timeout);
    conversionSessions.delete(userId);
  }
}

function startConversionSession(user, jid) {
  clearConversionSession(user.id);
  const timeout = setTimeout(async () => {
    conversionSessions.delete(user.id);
    await handleConversionTimeout(user.id, jid);
  }, 80 * 1000);
  conversionSessions.set(user.id, { jid, timeout, expiresAt: Date.now() + 80 * 1000 });
}

async function handleConversionTimeout(userId, jid) {
  try {
    const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [userId]);
    const user = rows[0];
    if (!user) return;
    if (user.current_state !== 'converter_comissao_waiting_amount') return;

    const sock = whatsapp.getSocket();
    if (!sock || whatsapp.getStatus() !== 'connected') return;

    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'converter_comissao_cancelled', buildContext(user, sock));
  } catch (err) {
    console.error('[module5] conversion timeout error:', err.message);
  }
}

async function handleConverterComissao(sock, jid, user) {
  clearConversionSession(user.id);

  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0];

  if (Number(freshUser.commission_balance) <= 0) {
    await sendMessageKey(sock, jid, 'converter_comissao_no_commission', buildContext(freshUser, sock));
    await usersService.updateUserState(jid, 'main_menu');
    return;
  }

  await sendMessageKey(sock, jid, 'converter_comissao_prompt', buildContext(freshUser, sock));
  await usersService.updateUserState(jid, 'converter_comissao_waiting_amount');
  startConversionSession(freshUser, jid);
}

async function handleConversionCancel(sock, jid, user) {
  clearConversionSession(user.id);
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0];

  await usersService.updateUserState(jid, 'main_menu');
  await sendMessageKey(sock, jid, 'converter_comissao_cancelled', buildContext(freshUser, sock));
}

async function handleConversionInput(sock, jid, user, msg) {
  const text = (sender.extractText(msg) || '').trim();
  if (!text) return false;

  if (text.toLowerCase() === '/cancelar') {
    await handleConversionCancel(sock, jid, user);
    return true;
  }

  const minStr = (await messagesService.getSetting('commission_min')) || '5';
  const maxStr = (await messagesService.getSetting('commission_max')) || '500';
  const min = parseFloat(minStr);
  const max = parseFloat(maxStr);

  const normalized = text.replace(/[^\d.,]/g, '').replace(',', '.');
  const amount = parseFloat(normalized);

  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0];

  if (!Number.isFinite(amount) || amount < min || amount > max) {
    await sendMessageKey(sock, jid, 'converter_comissao_invalid', buildContext(freshUser, sock, {
      valorMinimoComissao: formatBRL(min),
      valorMaximoComissao: formatBRL(max)
    }));
    return true;
  }

  clearConversionSession(user.id);

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: lockRows } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const lockedUser = lockRows[0];

    if (Number(lockedUser.commission_balance) < amount) {
      await client.query('ROLLBACK');
      await sendMessageKey(sock, jid, 'converter_comissao_insufficient', buildContext(lockedUser, sock));
      await usersService.updateUserState(jid, 'main_menu');
      return true;
    }

    const { rows: updatedRows } = await client.query(
      `UPDATE users
       SET commission_balance = commission_balance - $1,
           balance = balance + $1,
           updated_at = NOW()
       WHERE id = $2 RETURNING *`,
      [amount, user.id]
    );
    await client.query('COMMIT');

    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'converter_comissao_success', buildContext(updatedRows[0], sock, {
      valorConvertido: formatBRL(amount),
      newBalance: formatBRL(updatedRows[0].balance)
    }));
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[module5] conversion error:', err.message);
    await usersService.updateUserState(jid, 'main_menu');
  } finally {
    client.release();
  }

  return true;
}

function registerHandlers() {
  router.registerButton('affiliates', async (sock, jid, user) => {
    await showAssociadosMenu(sock, jid, user);
  });

  router.registerButton('converter_comissao', async (sock, jid, user) => {
    await handleConverterComissao(sock, jid, user);
  });

  router.registerButton('converter_cancel', async (sock, jid, user) => {
    await handleConversionCancel(sock, jid, user);
  });

  router.registerButton('main_menu', async (sock, jid, user) => {
    await usersService.updateUserState(jid, 'main_menu');
    await module1.sendMessageKey(sock, jid, 'welcome', buildContext(user, sock));
  });

  router.registerMessage('converter_comissao_waiting_amount', handleConversionInput);

  router.registerPreMessage(handleReferralCode);
  router.registerPostVerifyHook(handlePostVerify);
}

async function init() {
  const fs = require('fs');
  const path = require('path');
  const sql = fs.readFileSync(path.join(__dirname, '../database/migrations/005_referral.sql'), 'utf8');
  await db.query(sql);

  const seed = require('../database/seed-module5');
  await seed.run();

  registerHandlers();

  if (module3.addPurchaseCompleteHook) {
    module3.addPurchaseCompleteHook(async (payload) => {
      await awardCommission(payload.userId, payload.operationType, payload.amount);
    });
  }

  console.log('[module5] inicializado');
}

module.exports = { init, sendMessageKey, buildContext };
