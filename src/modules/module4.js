// src/modules/module4.js
const db = require('../database');
const messagesService = require('../services/messages');
const usersService = require('../services/users');
const variablesService = require('../services/variables');
const sender = require('../whatsapp/sender');
const router = require('../router');
const whatsapp = require('../whatsapp/connection');
const module1 = require('./module1');
const purchasesService = require('../services/purchases');
const bonusService = require('../services/bonus');
const pdfService = require('../services/pdf');

const bonusSessions = new Map();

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
    console.error(`[module4] message not found: ${key}`);
    return;
  }
  let text = await variablesService.replaceVariables(data.text, ctx);
  text = text
    .split('{VALOR_MINIMO_BONUS}').join(ctx.valorMinimoBonus || '')
    .split('{VALOR_MAXIMO_BONUS}').join(ctx.valorMaximoBonus || '')
    .split('{VALOR_RESGATADO}').join(ctx.valorResgatado || '')
    .split('{NOVO_SALDO}').join(ctx.novoSaldo || ctx.newBalance || ctx.balance || '0,00');
  const buttons = await resolveButtons(data.buttons, ctx);
  await sender.sendMessageWithButtons(sock, jid, text, buttons);
}

function clearBonusSession(userId) {
  const entry = bonusSessions.get(userId);
  if (entry) {
    clearTimeout(entry.timeout);
    bonusSessions.delete(userId);
  }
}

function startBonusSession(user, jid) {
  clearBonusSession(user.id);
  const timeoutSeconds = 80;
  const timeout = setTimeout(async () => {
    bonusSessions.delete(user.id);
    await handleBonusTimeout(user.id, jid);
  }, timeoutSeconds * 1000);
  bonusSessions.set(user.id, { jid, timeout, expiresAt: Date.now() + timeoutSeconds * 1000 });
}

async function handleBonusTimeout(userId, jid) {
  try {
    const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [userId]);
    const user = rows[0];
    if (!user) return;
    if (user.current_state !== 'bonus_waiting_amount') return;

    const sock = whatsapp.getSocket();
    if (!sock || whatsapp.getStatus() !== 'connected') return;

    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'bonus_cancelled', buildContext(user));
  } catch (err) {
    console.error('[module4] bonus timeout error:', err.message);
  }
}

async function showMyAccountMenu(sock, jid, user) {
  await sendMessageKey(sock, jid, 'minha_conta_menu', buildContext(user));
  await usersService.updateUserState(jid, 'main_menu');
}

async function handleMinhasCompras(sock, jid, user) {
  try {
    const [storeName, validityStr, purchases, freshUser] = await Promise.all([
      messagesService.getSetting('store_name'),
      messagesService.getSetting('purchase_validity_days'),
      purchasesService.getAllByUser(user.id),
      usersService.getUserByJid(user.whatsapp_jid)
    ]);

    const validityDays = parseInt(validityStr || '30', 10);

    const buffer = await pdfService.generatePurchasesPDF({
      storeName: storeName || '',
      user: freshUser || user,
      purchases,
      validityDays
    });

    const phone = (user.whatsapp_jid || '').replace(/@.*$/, '').replace(/:\d+$/, '');
    const fileName = `compras_${phone}.pdf`;

    const msgData = await messagesService.getMessage('minhas_compras_text');
    const caption = await variablesService.replaceVariables(
      msgData?.text || '🛍️ *Histórico de Compras*',
      buildContext(freshUser || user)
    );

    await sock.sendMessage(jid, {
      document: buffer,
      fileName,
      mimetype: 'application/pdf',
      caption
    });

    await usersService.updateUserState(jid, 'main_menu');
  } catch (err) {
    console.error('[module4] PDF error:', err.message);
    await sendMessageKey(sock, jid, 'minhas_compras_error', buildContext(user));
    await usersService.updateUserState(jid, 'main_menu');
  }
}

async function handleResgatarBonus(sock, jid, user) {
  clearBonusSession(user.id);

  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0];

  if (Number(freshUser.bonus_balance) <= 0) {
    await sendMessageKey(sock, jid, 'bonus_insufficient', buildContext(freshUser));
    await usersService.updateUserState(jid, 'main_menu');
    return;
  }

  await sendMessageKey(sock, jid, 'bonus_prompt', buildContext(freshUser));
  await usersService.updateUserState(jid, 'bonus_waiting_amount');
  startBonusSession(freshUser, jid);
}

async function handleBonusCancel(sock, jid, user) {
  clearBonusSession(user.id);
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0];

  await usersService.updateUserState(jid, 'main_menu');
  await sendMessageKey(sock, jid, 'bonus_cancelled', buildContext(freshUser));
}

async function handleBonusInput(sock, jid, user, msg) {
  const text = (sender.extractText(msg) || '').trim();
  if (!text) return false;

  if (text.toLowerCase() === '/cancelar') {
    await handleBonusCancel(sock, jid, user);
    return true;
  }

  const minStr = (await messagesService.getSetting('bonus_min')) || '5';
  const maxStr = (await messagesService.getSetting('bonus_max')) || '500';
  const min = parseFloat(minStr);
  const max = parseFloat(maxStr);

  const normalized = text.replace(/[^\d.,]/g, '').replace(',', '.');
  const amount = parseFloat(normalized);

  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0];

  if (!Number.isFinite(amount) || amount < min || amount > max) {
    await sendMessageKey(sock, jid, 'bonus_invalid', buildContext(freshUser, {
      valorMinimoBonus: formatBRL(min),
      valorMaximoBonus: formatBRL(max)
    }));
    return true;
  }

  clearBonusSession(user.id);

  const result = await bonusService.redeem(user.id, amount);
  if (!result.ok) {
    const { rows: after } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
    await sendMessageKey(sock, jid, 'bonus_insufficient', buildContext(after[0]));
    await usersService.updateUserState(jid, 'main_menu');
    return true;
  }

  await usersService.updateUserState(jid, 'main_menu');
  await sendMessageKey(sock, jid, 'bonus_success', buildContext(result.user, {
    valorResgatado: formatBRL(amount),
    novoSaldo: formatBRL(result.user.balance),
    newBalance: formatBRL(result.user.balance)
  }));
  return true;
}

function registerHandlers() {
  router.registerButton('my_account', async (sock, jid, user) => {
    await showMyAccountMenu(sock, jid, user);
  });

  router.registerButton('minhas_compras', async (sock, jid, user) => {
    await handleMinhasCompras(sock, jid, user);
  });

  router.registerButton('resgatar_bonus', async (sock, jid, user) => {
    await handleResgatarBonus(sock, jid, user);
  });

  router.registerButton('bonus_cancel', async (sock, jid, user) => {
    await handleBonusCancel(sock, jid, user);
  });

  router.registerButton('main_menu', async (sock, jid, user) => {
    await usersService.updateUserState(jid, 'main_menu');
    await module1.sendMessageKey(sock, jid, 'welcome', buildContext(user));
  });

  router.registerMessage('bonus_waiting_amount', handleBonusInput);
}

async function init() {
  const fs = require('fs');
  const path = require('path');
  const sql = fs.readFileSync(path.join(__dirname, '../database/migrations/004_bonus_pdf.sql'), 'utf8');
  await db.query(sql);

  const seed = require('../database/seed-module4');
  await seed.run();

  registerHandlers();

  console.log('[module4] inicializado');
}

module.exports = { init, sendMessageKey, buildContext };
