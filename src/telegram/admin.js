// src/telegram/admin.js
const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const config = require('../config/env');
const db = require('../database');
const messagesService = require('../services/messages');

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
    console.warn('[telegram] TELEGRAM_ADMIN_CHAT_ID ausente. Envie uma mensagem ao bot no Telegram para descobrir seu chat ID.');
    bot.on('message', async (msg) => {
      console.log(`[telegram] chat_id=${msg.chat.id} from=${msg.from?.username || msg.from?.first_name || 'unknown'}`);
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
      `🤖 *Bot Admin*\n\nStatus WhatsApp: *${whatsapp.getStatus()}*\n\nComandos:\n/connect - Conectar WhatsApp\n/status - Ver status\n/logout - Desconectar WhatsApp\n/settings - Listar configurações\n/set_setting <chave> <valor> - Atualizar configuração\n/messages - Listar mensagens cadastradas\n/edit_message <chave> <texto> - Editar mensagem (use \\n para quebra de linha)`,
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
        await bot.sendMessage(adminId, '✅ Desconectado. Use /connect para reconectar.');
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
    await bot.sendMessage(adminId, `📝 *Mensagens cadastradas*\n\n${text}`, { parse_mode: 'Markdown' });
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

  whatsapp.setQRCallback(async (qrString, qrDataUrl) => {
    try {
      const base64 = qrDataUrl.replace(/^data:image\/png;base64,/, '');
      const buffer = Buffer.from(base64, 'base64');
      await bot.sendPhoto(adminId, buffer, { caption: '📱 Escaneie o QR Code para conectar o WhatsApp.' });
    } catch (err) {
      console.error('[telegram] QR image error:', err.message);
      try {
        await bot.sendMessage(adminId, `📱 QR Code:\n\n${qrString}`);
      } catch (err2) {
        console.error('[telegram] QR text error:', err2.message);
      }
    }
  });

  whatsapp.setConnectionCallback(async ({ status }) => {
    try {
      if (status === 'connected') {
        await bot.sendMessage(adminId, '✅ WhatsApp conectado.');
      } else if (status === 'disconnected') {
        await bot.sendMessage(adminId, '⚠️ WhatsApp desconectado.');
      }
    } catch {}
  });

  console.log('[telegram] painel admin pronto');
}

module.exports = { init };
