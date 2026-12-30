// src/modules/module8.js
const fs = require('fs');
const path = require('path');
const db = require('../database');
const messagesService = require('../services/messages');
const variablesService = require('../services/variables');
const sender = require('../whatsapp/sender');
const whatsapp = require('../whatsapp/connection');
const productsService = require('../services/products');
const module3 = require('./module3');

function formatBRL(v) {
  return Number(v).toFixed(2).replace('.', ',');
}

function maskClientName(name) {
  if (!name) return '***';
  const visible = Math.ceil(name.length / 2);
  return name.slice(0, visible) + '*'.repeat(name.length - visible);
}

function formatDateBR(date) {
  try {
    return new Date(date).toLocaleDateString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  } catch {
    return String(date);
  }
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

function extractFirstLinkUrl(buttons) {
  for (const btn of buttons) {
    if (btn.type === 'link' && btn.action_data?.url) return btn.action_data.url;
  }
  return null;
}

async function sendToChannel(messageKey, ctx) {
  const sock = whatsapp.getSocket();
  if (!sock || whatsapp.getStatus() !== 'connected') return;

  const channelJid = await messagesService.getSetting('channel_jid');
  if (!channelJid) {
    console.error('[module8] channel_jid not configured');
    return;
  }

  const data = await messagesService.getMessageWithButtons(messageKey);
  if (!data) {
    console.error(`[module8] message not found: ${messageKey}`);
    return;
  }

  const text = await variablesService.replaceVariables(data.text, ctx);
  const buttons = await resolveButtons(data.buttons, ctx);

  try {
    await sender.sendMessageWithButtons(sock, channelJid, text, buttons);
  } catch (err) {
    console.error(`[module8] channel send error (${messageKey}):`, err.message);
    const url = extractFirstLinkUrl(buttons);
    const fallbackText = url ? `${text}\n\n🔗 ${url}` : text;
    try {
      await sock.sendMessage(channelJid, { text: fallbackText });
    } catch (err2) {
      console.error('[module8] channel fallback error:', err2.message);
    }
  }
}

async function notifyChannelStockReplenish(productId) {
  try {
    const product = await productsService.getById(productId);
    if (!product || !product.is_active) return;

    const available = Number(product.stock) - Number(product.stock_reserved);
    if (available <= 0) return;

    const validityDays = parseInt((await messagesService.getSetting('stock_validity_days')) || '30', 10);
    const now = new Date();
    const validity = new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000);

    await sendToChannel('module8_stock_notification', {
      serviceName: product.name,
      value: formatBRL(product.price),
      stock: String(available),
      restockDate: formatDateBR(now),
      validityDate: formatDateBR(validity),
      productEmoji: product.emoji || ''
    });
  } catch (err) {
    console.error('[module8] notifyChannelStockReplenish error:', err.message);
  }
}

async function notifyChannelPurchase(userId, productId, amount) {
  try {
    const { rows: userRows } = await db.query('SELECT * FROM users WHERE id = $1', [userId]);
    const user = userRows[0];
    if (!user) return;

    const product = await productsService.getById(productId);
    if (!product) return;

    const maskedName = maskClientName(user.push_name || '');

    await sendToChannel('module8_purchase_notification', {
      userName: maskedName,
      serviceName: product.name,
      value: formatBRL(amount),
      purchaseDate: formatDateBR(new Date()),
      productEmoji: product.emoji || ''
    });
  } catch (err) {
    console.error('[module8] notifyChannelPurchase error:', err.message);
  }
}

async function init() {
  const sql = fs.readFileSync(path.join(__dirname, '../database/migrations/008_channel.sql'), 'utf8');
  await db.query(sql);

  const seed = require('../database/seed-module8');
  await seed.run();

  productsService.addStockReplenishHook(async (productId) => {
    await notifyChannelStockReplenish(productId);
  });

  if (module3.addPurchaseCompleteHook) {
    module3.addPurchaseCompleteHook(async (payload) => {
      await notifyChannelPurchase(payload.userId, payload.productId, payload.amount);
    });
  }

  console.log('[module8] inicializado');
}

module.exports = {
  init,
  sendToChannel,
  notifyChannelStockReplenish,
  notifyChannelPurchase
};
