// src/whatsapp/connection.js
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  Browsers,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter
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
let pairingCodeRequested = false; // Flag para evitar múltiplas solicitações
let pairingTimeoutHandle = null;
let suppressReconnect = false;

const PAIRING_WINDOW_MS = 5 * 60 * 1000;

function setQRCallback(cb) { qrCallback = cb; }
function setPairingCallback(cb) { pairingCallback = cb; }
function setConnectionCallback(cb) { connectionCallback = cb; }
function setMessageHandler(handler) { messageHandler = handler; }
function getStatus() { return status; }
function getSocket() { return sock; }

function clearPairingTimer() {
  if (pairingTimeoutHandle) {
    clearTimeout(pairingTimeoutHandle);
    pairingTimeoutHandle = null;
  }
}

function schedulePairingTimeout() {
  clearPairingTimer();
  pairingTimeoutHandle = setTimeout(async () => {
    if (status === 'connected') return;
    const phone = pairingPhone;
    console.log('[wa] pairing timeout (5 min)');
    suppressReconnect = true;
    try { sock?.ev?.removeAllListeners?.(); } catch {}
    try { sock?.end?.(new Error('pairing timeout')); } catch {}
    try { sock?.ws?.close?.(); } catch {}
    sock = null;
    pairingMode = false;
    pairingPhone = null;
    pairingCodeRequested = false;
    suppressReconnect = false;
    if (pairingCallback) {
      try { await pairingCallback(null, phone, 'timeout'); } catch {}
    }
  }, PAIRING_WINDOW_MS);
}

function safeRemoveSession() {
  try {
    if (fs.existsSync(config.waSessionDir)) {
      fs.rmSync(config.waSessionDir, { recursive: true, force: true });
    }
  } catch (err) {
    console.error('[wa] remove session error:', err.message);
  }
}

function cleanupSocket() {
  if (!sock) return;
  try { sock.ev?.removeAllListeners?.(); } catch {}
  try { sock.end?.(new Error('cleanup')); } catch {}
  try { sock.ws?.close?.(); } catch {}
  sock = null;
}

function getMessageText(msg) {
  const m = msg.message || {};
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.buttonsResponseMessage?.selectedButtonId ||
    m.listResponseMessage?.singleSelectReply?.selectedRowId ||
    m.templateButtonReplyMessage?.selectedId ||
    m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson ||
    ''
  );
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
    pairingCodeRequested = false;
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
      browser: Browsers.ubuntu('Chrome'),
      syncFullHistory: false,
      markOnlineOnConnect: true
    });

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        if (pairingMode && pairingPhone) {
          // ✅ CORREÇÃO: Só solicita o código UMA VEZ por socket
          if (!pairingCodeRequested) {
            pairingCodeRequested = true;
            try {
              const code = await sock.requestPairingCode(pairingPhone);
              schedulePairingTimeout();
              if (pairingCallback) {
                try { await pairingCallback(code, pairingPhone, 'code'); } catch {}
              }
            } catch (err) {
              pairingCodeRequested = false;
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
        const reason = lastDisconnect?.error?.message || '';
        const wasPairing = pairingMode && status !== 'connected';
        const prevStatus = status;
        status = 'disconnected';
        clearPairingTimer();

        if (connectionCallback) connectionCallback({ status, code });

        if (wasPairing && !pairingCodeRequested) {
          const phone = pairingPhone;
          pairingMode = false;
          pairingPhone = null;
          pairingCodeRequested = false;
          suppressReconnect = false;
          cleanupSocket();
          if (pairingCallback) {
            try {
              await pairingCallback(null, phone, 'error', `Conexão fechada antes de gerar o código (${code || 'sem código'} ${reason}).`);
            } catch {}
          }
          return;
        }

        const shouldReconnect = code !== DisconnectReason.loggedOut && !suppressReconnect;

        if (shouldReconnect && prevStatus !== 'awaiting_qr') {
          cleanupSocket();
          setTimeout(() => start().catch((err) => console.error('[wa] reconnect error:', err.message)), 3000);
        } else if (code === DisconnectReason.loggedOut) {
          cleanupSocket();
          safeRemoveSession();
          pairingMode = false;
          pairingPhone = null;
          pairingCodeRequested = false;
          suppressReconnect = false;
          setTimeout(() => start().catch((err) => console.error('[wa] restart error:', err.message)), 3000);
        } else if (!wasPairing) {
          cleanupSocket();
          if (!suppressReconnect) {
            setTimeout(() => start().catch((err) => console.error('[wa] reconnect error:', err.message)), 3000);
          }
        }
      } else if (connection === 'open') {
        status = 'connected';
        clearPairingTimer();
        pairingMode = false;
        pairingPhone = null;
        pairingCodeRequested = false;
        suppressReconnect = false;
        console.log('[wa] connected');
        if (connectionCallback) connectionCallback({ status });
      }
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('messages.upsert', async (m) => {
      console.log(`[wa] messages.upsert type=${m.type} count=${m.messages?.length || 0}`);
      if (m.type !== 'notify') return;
      for (const msg of m.messages) {
        if (!msg.message) continue;
        if (msg.key.fromMe) continue;

        const jid = msg.key.remoteJid;
        if (!jid) continue;
        if (isJidBroadcast(jid)) continue;
        if (isJidGroup(jid)) continue;
        if (isJidNewsletter(jid)) continue;

        const preview = getMessageText(msg);
        console.log(`[wa] message from=${jid} text=${JSON.stringify(preview.slice(0, 80))}`);

        if (messageHandler) {
          try {
            await messageHandler(sock, msg);
          } catch (err) {
            console.error('[wa] message handler error:', err.message);
          }
        } else {
          console.warn('[wa] messageHandler not set yet — message dropped');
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
  if (!digits || digits.length < 10) {
    throw new Error('Número inválido. Use formato internacional só com dígitos. Ex.: 5544999564227');
  }

  suppressReconnect = true;
  clearPairingTimer();
  cleanupSocket();

  if (fs.existsSync(config.waSessionDir)) {
    const entries = fs.readdirSync(config.waSessionDir);
    if (entries.length > 0) {
      safeRemoveSession();
    }
  }

  pairingMode = true;
  pairingPhone = digits;
  pairingCodeRequested = false;
  status = 'disconnected';
  suppressReconnect = false;

  await new Promise((resolve) => setTimeout(resolve, 1000));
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
