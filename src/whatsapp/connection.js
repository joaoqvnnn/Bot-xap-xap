// src/whatsapp/connection.js
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const QRCode = require('qrcode');
const fs = require('fs');
const config = require('../config/env');

let sock = null;
let qrCallback = null;
let connectionCallback = null;
let messageHandler = null;
let status = 'disconnected';
let starting = false;

function setQRCallback(cb) { qrCallback = cb; }
function setConnectionCallback(cb) { connectionCallback = cb; }
function setMessageHandler(handler) { messageHandler = handler; }
function getStatus() { return status; }
function getSocket() { return sock; }

async function start() {
  if (starting) return sock;
  if (sock && sock.user) return sock;

  starting = true;
  try {
    if (!fs.existsSync(config.waSessionDir)) {
      fs.mkdirSync(config.waSessionDir, { recursive: true });
    }

    const { state, saveCreds } = await useMultiFileAuthState(config.waSessionDir);
    const { version } = await fetchLatestBaileysVersion();
    const logger = pino({ level: 'warn' });

    sock = makeWASocket({
      version,
      logger,
      printQRInTerminal: false,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger)
      },
      browser: ['Ubuntu', 'Chrome', '20.0.04']
    });

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        status = 'awaiting_qr';
        if (qrCallback) {
          try {
            const dataUrl = await QRCode.toDataURL(qr, { width: 400 });
            await qrCallback(qr, dataUrl);
          } catch (err) {
            console.error('[wa] QR generation error:', err.message);
          }
        }
      }

      if (connection === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode;
        const shouldReconnect = code !== DisconnectReason.loggedOut;
        status = 'disconnected';
        if (connectionCallback) connectionCallback({ status, code });

        if (shouldReconnect) {
          console.log('[wa] reconnecting...');
          sock = null;
          setTimeout(() => start().catch((err) => console.error('[wa] reconnect error:', err.message)), 3000);
        } else {
          console.log('[wa] logged out, clearing session');
          sock = null;
          if (fs.existsSync(config.waSessionDir)) {
            fs.rmSync(config.waSessionDir, { recursive: true, force: true });
          }
          setTimeout(() => start().catch((err) => console.error('[wa] restart error:', err.message)), 3000);
        }
      } else if (connection === 'open') {
        status = 'connected';
        console.log('[wa] connected');
        if (connectionCallback) connectionCallback({ status });
      }
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('messages.upsert', async (m) => {
      if (m.type !== 'notify') return;
      for (const msg of m.messages) {
        if (!msg.message) continue;
        if (msg.key.fromMe) continue;
        if (messageHandler) {
          try {
            await messageHandler(sock, msg);
          } catch (err) {
            console.error('[wa] message handler error:', err.message);
          }
        }
      }
    });

    return sock;
  } finally {
    starting = false;
  }
}

module.exports = { start, setQRCallback, setConnectionCallback, setMessageHandler, getStatus, getSocket };
