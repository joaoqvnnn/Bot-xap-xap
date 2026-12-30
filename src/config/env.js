// src/config/env.js
const path = require('path');
require('dotenv').config();

module.exports = {
  databaseUrl: process.env.DATABASE_URL,
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramAdminChatId: process.env.TELEGRAM_ADMIN_CHAT_ID || '',
  waSessionDir: process.env.WA_SESSION_DIR || path.join(process.cwd(), 'wa_session'),
  pairPhone: (process.env.PAIR_PHONE || '').replace(/[^\d]/g, ''),
  nodeEnv: process.env.NODE_ENV || 'development'
};
