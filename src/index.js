// src/index.js
const fs = require('fs');
const db = require('./database');
const config = require('./config/env');
const whatsapp = require('./whatsapp/connection');
const telegram = require('./telegram/admin');
const module1 = require('./modules/module1');
const module2 = require('./modules/module2');
const module3 = require('./modules/module3');
const module4 = require('./modules/module4');
const module5 = require('./modules/module5');
const module6 = require('./modules/module6');
const module7 = require('./modules/module7');
const module8 = require('./modules/module8');

async function main() {
  console.log('[boot] iniciando...');

  await db.init();
  console.log('[boot] banco pronto');

  await module2.init();
  await module3.init();
  await module4.init();
  await module5.init();
  await module6.init();
  await module7.init();
  await module8.init();

  telegram.init(whatsapp);

  whatsapp.setMessageHandler(async (sock, msg) => {
    await module1.handleMessage(sock, msg);
  });

  if (fs.existsSync(config.waSessionDir) && fs.readdirSync(config.waSessionDir).length > 0) {
    console.log('[boot] sessão existente encontrada, conectando...');
    await whatsapp.start();
  } else {
    console.log('[boot] sem sessão. Use /connect no Telegram.');
  }

  console.log('[boot] pronto');
}

main().catch((err) => {
  console.error('[boot] fatal:', err);
  process.exit(1);
});
