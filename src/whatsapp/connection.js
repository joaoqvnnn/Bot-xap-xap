// src/whatsapp/connection.js
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  Browsers
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const QRCode = require('qrcode');
const fs = require('fs');
const config = require('../config/env');

let sock = null;
let qrCallback = null;
let pairingCallback = null;
let connectionCallback = null;
let messageHandler = null;
let status = 'disconnected';
let starting = false;

let pairingMode = false;
let pairingPhone = null;
let pairingCodeSent = false;
let pairingTimeoutHandle = null;
let suppressReconnect = false;

const PAIRING_WINDOW_MS = 5 * 60 * 1000;

function setQRCallback(cb) { qrCallback = cb; }
function setPairingCallback(cb) { pairingCallback = cb; }
function setConnectionCallback(cb) { connectionCallback = cb; }
function setMessageHandler(handler) { messageHandler = handler; }
function getStatus() { return status; }
function getSocket() { return sock; }

function clearPairingTimers() {
  if (pairingTimeoutHandle) {
    clearTimeout(pairingTimeoutHandle);
    pairingTimeoutHandle = null;
  }
}

function schedulePairingTimeout() {
  clearPairingTimers();
  pairingTimeoutHandle = setTimeout(async () => {
    try {
      if (status === 'connected') return;
      console.log('[wa] pairing timeout (5 min)');
      const phone = pairingPhone;
      suppressReconnect = true;
      try { sock && sock.ev && sock.ev.removeAllListeners && sock.ev.removeAllListeners(); } catch {}
      try { sock && sock.end && sock.end(new Error('pairing timeout')); } catch {}
      try { sock && sock.ws && sock.ws.close && sock.ws.close(); } catch {}
      sock = null;
      pairingMode = false;
      pairingPhone = null;
      pairingCodeSent = false;
      suppressReconnect = false;
      if (pairingCallback) {
        try { await pairingCallback(null, phone, 'timeout'); } catch {}
      }
    } catch (err) {
      console.error('[wa] pairing timeout error:', err.message);
    }
  }, PAIRING_WINDOW_MS);
}

async function start(options = {}) {
  if (starting) return sock;
  if (sock && sock.user) return sock;
  if (options && options.phoneNumber) {
    pairingMode = true;
    pairingPhone = String(options.phoneNumber).replace(/[^\d]/g, '');
  } else if (options && options.resetPairing) {
    pairingMode = false;
    pairingPhone = null;
    pairingCodeSent = false;
  }

  starting = true;
  try {
    if (!fs.existsSync(config.waSessionDir)) {
      fs.mkdirSync(config.waSessionDir, { recursive: true });
    }

    const { state, saveCreds } = await useMultiFileAuthState(config.waSessionDir);
    const registered = !!(state && state.creds && state.creds.registered);

    if (!registered && !pairingPhone && config.pairPhone) {
      pairingMode = true;
      pairingPhone = config.pairPhone;
    }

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
      browser: Browsers.ubuntu('Chrome')
    });

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        if (pairingMode && pairingPhone) {
          if (!pairingCodeSent) {
            pairingCodeSent = true;
            try {
              const code = await sock.requestPairingCode(pairingPhone);
              schedulePairingTimeout();
              if (pairingCallback) {
                try { await pairingCallback(code, pairingPhone, 'code'); } catch {}
              }
            } catch (err) {
              pairingCodeSent = false;
              console.error('[wa] requestPairingCode error:', err.message);
              if (pairingCallback) {
                try { await pairingCallback(null, pairingPhone, 'error', err.message); } catch {}
              }
            }
          }
          return;
        }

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
        const wasPairing = pairingMode && status !== 'connected';
        status = 'disconnected';
        clearPairingTimers();
        if (connectionCallback) connectionCallback({ status, code });

        if (wasPairing) {
          const phone = pairingPhone;
          pairingMode = false;
          pairingPhone = null;
          pairingCodeSent = false;
          sock = null;
          suppressReconnect = false;
          if (pairingCallback) {
            try {
              await pairingCallback(null, phone, 'error', 'Conexão encerrada antes de concluir o pareamento.');
            } catch {}
          }
          return;
        }

        const shouldReconnect = code !== DisconnectReason.loggedOut && !suppressReconnect;

        if (shouldReconnect) {
          sock = null;
          setTimeout(() => start().catch((err) => console.error('[wa] reconnect error:', err.message)), 3000);
        } else {
          sock = null;
          suppressReconnect = false;
          pairingMode = false;
          pairingPhone = null;
          pairingCodeSent = false;
          if (code === DisconnectReason.loggedOut && fs.existsSync(config.waSessionDir)) {
            fs.rmSync(config.waSessionDir, { recursive: true, force: true });
          }
          if (code === DisconnectReason.loggedOut) {
            setTimeout(() => start().catch((err) => console.error('[wa] restart error:', err.message)), 3000);
          }
        }
      } else if (connection === 'open') {
        status = 'connected';
        clearPairingTimers();
        pairingMode = false;
        pairingPhone = null;
        pairingCodeSent = false;
        suppressReconnect = false;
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

async function requestPairing(phoneNumber) {
  const digits = String(phoneNumber || '').replace(/[^\d]/g, '');
  if (!digits) throw new Error('Número inválido');

  suppressReconnect = true;
  if (sock) {
    try { sock.ev && sock.ev.removeAllListeners && sock.ev.removeAllListeners(); } catch {}
    try { sock.end && sock.end(new Error('reset pairing')); } catch {}
    try { sock.ws && sock.ws.close && sock.ws.close(); } catch {}
    sock = null;
  }
  clearPairingTimers();

  pairingMode = true;
  pairingPhone = digits;
  pairingCodeSent = false;
  status = 'disconnected';
  suppressReconnect = false;

  return start({ phoneNumber: digits });
}

module.exports = {
  start,
  requestPairing,
  setQRCallback,
  setPairingCallback,
  setConnectionCallback,
  setMessageHandler,
  getStatus,
  getSocket
};
