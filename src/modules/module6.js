// src/modules/module6.js
const fs = require('fs');
const path = require('path');
const db = require('../database');
const messagesService = require('../services/messages');
const usersService = require('../services/users');
const variablesService = require('../services/variables');
const sender = require('../whatsapp/sender');
const router = require('../router');
const module1 = require('./module1');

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
    console.error(`[module6] message not found: ${key}`);
    return;
  }
  const text = await variablesService.replaceVariables(data.text, ctx);
  const buttons = await resolveButtons(data.buttons, ctx);
  await sender.sendMessageWithButtons(sock, jid, text, buttons);
}

async function showSupportContact(sock, jid, user) {
  await sendMessageKey(sock, jid, 'support_contact', buildContext(user));
  await usersService.updateUserState(jid, 'main_menu');
}

function registerHandlers() {
  router.registerButton('support', async (sock, jid, user) => {
    await showSupportContact(sock, jid, user);
  });

  router.registerButton('main_menu', async (sock, jid, user) => {
    await usersService.updateUserState(jid, 'main_menu');
    await module1.sendMessageKey(sock, jid, 'welcome', buildContext(user));
  });
}

async function init() {
  const sql = fs.readFileSync(path.join(__dirname, '../database/migrations/006_support.sql'), 'utf8');
  await db.query(sql);

  const seed = require('../database/seed-module6');
  await seed.run();

  registerHandlers();

  console.log('[module6] inicializado');
}

module.exports = { init, sendMessageKey, buildContext };
