// src/index.js
const fs = require('fs');
const http = require('http');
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

function startHttpServer() {
  const PORT = process.env.PORT || 10000;

  const server = http.createServer((req, res) => {
    if (req.url === '/health' || req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        status: 'ok',
        whatsapp: whatsapp.getStatus(),
        uptime: process.uptime(),
        timestamp: new Date().toISOString()
      }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not_found' }));
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[http] servidor escutando na porta ${PORT}`);
  });

  return server;
}

async function main() {
  console.log('[boot] iniciando...');

  // IMPORTANTE: registrar o handler de mensagens ANTES de qualquer start()
  whatsapp.setMessageHandler(async (sock, msg) => {
    try {
      await module1.handleMessage(sock, msg);
    } catch (err) {
      console.error('[boot] module1.handleMessage error:', err);
    }
  });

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

  startHttpServer();

  if (fs.existsSync(config.waSessionDir) && fs.readdirSync(config.waSessionDir).length > 0) {
    console.log('[boot] sessão existente encontrada, conectando...');
    await whatsapp.start();
  } else {
    console.log('[boot] sem sessão. Use /connect no Telegram.');
  }

  console.log('[boot] pronto');
}

process.on('uncaughtException', (err) => {
  console.error('[fatal] uncaughtException:', err);
});

process.on('unhandledRejection', (err) => {
  console.error('[fatal] unhandledRejection:', err);
});

main().catch((err) => {
  console.error('[boot] fatal:', err);
  process.exit(1);
});
