// src/telegram/admin.js
const TelegramBot = require('node-telegram-bot-api');
const config = require('../config/env');
const db = require('../database');
const messagesService = require('../services/messages');
const productsService = require('../services/products');

let bot = null;
let whatsapp = null;

function init(whatsappModule) {
  whatsapp = whatsappModule;

  if (!config.telegramBotToken) {
    console.warn('[telegram] TELEGRAM_BOT_TOKEN ausente, painel admin desativado.');
    return;
  }

  bot = new TelegramBot(config.telegramBotToken, { polling: true });
  const adminId = config.telegramAdminChatId;

  if (!adminId) {
    console.warn('[telegram] TELEGRAM_ADMIN_CHAT_ID ausente.');
    bot.on('message', async (msg) => {
      console.log(`[telegram] chat_id=${msg.chat.id}`);
      try {
        await bot.sendMessage(msg.chat.id, `Seu chat ID é: ${msg.chat.id}\n\nAdicione no .env: TELEGRAM_ADMIN_CHAT_ID=${msg.chat.id}`);
      } catch {}
    });
    return;
  }

  const isAdmin = (msg) => String(msg.chat.id) === String(adminId);

  bot.onText(/\/start/, async (msg) => {
    if (!isAdmin(msg)) return;
    await bot.sendMessage(adminId,
      `🤖 *Bot Admin*\n\nStatus WhatsApp: *${whatsapp.getStatus()}*\n\nComandos:\n/connect - Conectar WhatsApp\n/status - Ver status\n/logout - Desconectar WhatsApp\n/settings - Listar configurações\n/set_setting <chave> <valor> - Atualizar configuração\n/messages - Listar mensagens cadastradas\n/edit_message <chave> <texto> - Editar mensagem (use \\n para quebra de linha)\n/products - Listar produtos\n/add_product nome|preco|estoque|emoji|url|categoria\n/edit_product id|campo|valor\n/delete_product id`,
      { parse_mode: 'Markdown' }
    );
  });

  bot.onText(/\/status/, async (msg) => {
    if (!isAdmin(msg)) return;
    await bot.sendMessage(adminId, `Status WhatsApp: *${whatsapp.getStatus()}*`, { parse_mode: 'Markdown' });
  });

  bot.onText(/\/connect/, async (msg) => {
    if (!isAdmin(msg)) return;
    await bot.sendMessage(adminId, '🔄 Iniciando conexão WhatsApp...');
    try {
      await whatsapp.start();
    } catch (err) {
      await bot.sendMessage(adminId, `❌ Erro: ${err.message}`);
    }
  });

  bot.onText(/\/logout/, async (msg) => {
    if (!isAdmin(msg)) return;
    const sock = whatsapp.getSocket();
    if (sock) {
      try {
        await sock.logout();
        await bot.sendMessage(adminId, '✅ Desconectado.');
      } catch (err) {
        await bot.sendMessage(adminId, `❌ Erro: ${err.message}`);
      }
    } else {
      await bot.sendMessage(adminId, '⚠️ Não conectado.');
    }
  });

  bot.onText(/\/settings/, async (msg) => {
    if (!isAdmin(msg)) return;
    const { rows } = await db.query('SELECT key, value FROM settings ORDER BY key ASC');
    const text = rows.map((r) => `• *${r.key}* = ${r.value}`).join('\n') || '(vazio)';
    await bot.sendMessage(adminId, `⚙️ *Configurações*\n\n${text}`, { parse_mode: 'Markdown' });
  });

  bot.onText(/\/set_setting (\S+) ([\s\S]+)/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    const key = match[1];
    const value = match[2].trim();
    await messagesService.setSetting(key, value);
    await bot.sendMessage(adminId, `✅ setting *${key}* atualizado.`, { parse_mode: 'Markdown' });
  });

  bot.onText(/\/messages/, async (msg) => {
    if (!isAdmin(msg)) return;
    const { rows } = await db.query('SELECT key FROM messages ORDER BY key ASC');
    const text = rows.map((r) => `• ${r.key}`).join('\n') || '(vazio)';
    await bot.sendMessage(adminId, `📝 *Mensagens*\n\n${text}`, { parse_mode: 'Markdown' });
  });

  bot.onText(/\/edit_message (\S+) ([\s\S]+)/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    const key = match[1];
    const text = match[2].replace(/\\n/g, '\n');
    const { rowCount } = await db.query('UPDATE messages SET text = $1, updated_at = NOW() WHERE key = $2', [text, key]);
    if (rowCount === 0) {
      await bot.sendMessage(adminId, `⚠️ Mensagem '${key}' não encontrada.`);
    } else {
      await bot.sendMessage(adminId, `✅ Mensagem '${key}' atualizada.`);
    }
  });

  bot.onText(/\/products/, async (msg) => {
    if (!isAdmin(msg)) return;
    const products = await productsService.getAllActive();
    if (!products.length) {
      await bot.sendMessage(adminId, 'Nenhum produto cadastrado.');
      return;
    }
    const lines = products.map((p) => `#${p.id} • ${p.emoji || ''} *${p.name}*\n  R$ ${Number(p.price).toFixed(2).replace('.', ',')} | Estoque: ${p.stock - p.stock_reserved}\n  ${p.activation_url || '-'}`);
    await bot.sendMessage(adminId, `📦 *Produtos*\n\n${lines.join('\n\n')}`, { parse_mode: 'Markdown' });
  });

  bot.onText(/\/add_product (.+)/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    const parts = match[1].split('|').map((s) => s.trim());
    if (parts.length < 3) {
      await bot.sendMessage(adminId, '❌ Formato: /add_product nome|preco|estoque|emoji|url|categoria');
      return;
    }
    const [name, priceStr, stockStr, emoji, url, category] = parts;
    const price = parseFloat(priceStr.replace(',', '.'));
    const stock = parseInt(stockStr, 10);
    if (!Number.isFinite(price) || !Number.isFinite(stock)) {
      await bot.sendMessage(adminId, '❌ Preço ou estoque inválido.');
      return;
    }
    try {
      const prod = await productsService.create({
        name, emoji: emoji || null, price, stock,
        description: null, activation_url: url || null, category: category || null
      });
      await bot.sendMessage(adminId, `✅ Produto #${prod.id} *${prod.name}* criado.`, { parse_mode: 'Markdown' });
    } catch (err) {
      await bot.sendMessage(adminId, `❌ Erro: ${err.message}`);
    }
  });

  bot.onText(/\/edit_product (\d+)\|([^|]+)\|(.+)/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    const id = parseInt(match[1], 10);
    const field = match[2].trim();
    const value = match[3].trim();
    const allowed = ['name', 'emoji', 'price', 'stock', 'description', 'activation_url', 'category', 'is_active'];
    if (!allowed.includes(field)) {
      await bot.sendMessage(adminId, `❌ Campo inválido. Permitidos: ${allowed.join(', ')}`);
      return;
    }
    let parsed = value;
    if (field === 'price') parsed = parseFloat(value.replace(',', '.'));
    if (field === 'stock') parsed = parseInt(value, 10);
    if (field === 'is_active') parsed = value.toLowerCase() === 'true' || value === '1';
    try {
      const prod = await productsService.update(id, { [field]: parsed });
      if (!prod) {
        await bot.sendMessage(adminId, `⚠️ Produto #${id} não encontrado.`);
      } else {
        await bot.sendMessage(adminId, `✅ Produto #${id} atualizado (${field}).`);
      }
    } catch (err) {
      await bot.sendMessage(adminId, `❌ Erro: ${err.message}`);
    }
  });

  bot.onText(/\/delete_product (\d+)/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    const id = parseInt(match[1], 10);
    try {
      await productsService.remove(id);
      await bot.sendMessage(adminId, `✅ Produto #${id} desativado.`);
    } catch (err) {
      await bot.sendMessage(adminId, `❌ Erro: ${err.message}`);
    }
  });

  whatsapp.setQRCallback(async (qrString, qrDataUrl) => {
    try {
      const base64 = qrDataUrl.replace(/^data:image\/png;base64,/, '');
      const buffer = Buffer.from(base64, 'base64');
      await bot.sendPhoto(adminId, buffer, { caption: '📱 Escaneie o QR Code para conectar o WhatsApp.' });
    } catch (err) {
      console.error('[telegram] QR image error:', err.message);
      try { await bot.sendMessage(adminId, `📱 QR Code:\n\n${qrString}`); } catch {}
    }
  });

  whatsapp.setConnectionCallback(async ({ status }) => {
    try {
      if (status === 'connected') await bot.sendMessage(adminId, '✅ WhatsApp conectado.');
      else if (status === 'disconnected') await bot.sendMessage(adminId, '⚠️ WhatsApp desconectado.');
    } catch {}
  });

  console.log('[telegram] painel admin pronto');
}

module.exports = { init };
