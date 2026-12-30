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
let pairingCodeRequested = false;
let pairingCodeError = null;
let pairingTimeoutHandle = null;
let reconnectAttempts = 0;
let reconnectTimer = null;
let suppressReconnect = false;

const PAIRING_WINDOW_MS = 5 * 60 * 1000;
const MAX_RECONNECT_ATTEMPTS = 10;
const BASE_RECONNECT_DELAY_MS = 5000;
const RATE_LIMIT_DELAY_MS = 5 * 60 * 1000;

function setQRCallback(cb) { qrCallback = cb; }
function setPairingCallback(cb) { pairingCallback = cb; }
function setConnectionCallback(cb) { connectionCallback = cb; }
function setMessageHandler(handler) { messageHandler = handler; }
function getStatus() { return status; }
function getSocket() { return sock; }

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clearPairingTimer() {
  if (pairingTimeoutHandle) {
    clearTimeout(pairingTimeoutHandle);
    pairingTimeoutHandle = null;
  }
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function schedulePairingTimeout() {
  clearPairingTimer();
  pairingTimeoutHandle = setTimeout(async () => {
    if (status === 'connected') return;
    const phone = pairingPhone;
    suppressReconnect = true;
    clearReconnectTimer();
    cleanupSocket();
    pairingMode = false;
    pairingPhone = null;
    pairingCodeRequested = false;
    pairingCodeError = null;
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

async function sendQRToTelegram(qr) {
  if (!qrCallback || !qr) return;
  try {
    const dataUrl = await QRCode.toDataURL(qr, { width: 400 });
    await qrCallback(qr, dataUrl);
  } catch (err) {
    console.error('[wa] QR generation error:', err.message);
  }
}

async function requestPairingCodeOnce(targetSock, phone) {
  if (pairingCodeRequested) return;
  pairingCodeRequested = true;
  pairingCodeError = null;

  // Aguarda 2 segundos para o socket estabilizar antes de pedir o código
  await sleep(2000);

  try {
    const code = await targetSock.requestPairingCode(phone);
    if (!pairingMode) return;

    schedulePairingTimeout();

    if (pairingCallback) {
      try { await pairingCallback(code, phone, 'code'); } catch {}
    }
  } catch (err) {
    const message = err?.message || String(err);
    console.error('[wa] requestPairingCode error:', message);

    pairingCodeRequested = false;
    pairingCodeError = message;

    // Se for rate-overlimit, agenda reconexão com backoff longo
    if (message.includes('rate-overlimit')) {
      if (pairingCallback) {
        try { await pairingCallback(null, phone, 'rate_limit', message); } catch {}
      }
      // Fecha o socket atual e agenda nova tentativa após 5 minutos
      cleanupSocket();
      pairingMode = false;
      pairingPhone = null;
      clearPairingTimer();
      scheduleReconnect(RATE_LIMIT_DELAY_MS);
      return;
    }

    // Outros erros: informa e encerra o modo de pareamento
    pairingMode = false;
    pairingPhone = null;
    clearPairingTimer();

    if (pairingCallback) {
      try { await pairingCallback(null, phone, 'error', message); } catch {}
    }
  }
}

function scheduleReconnect(delayMs) {
  clearReconnectTimer();
  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    console.error('[wa] max reconnect attempts reached, stopping');
    return;
  }

  reconnectAttempts++;
  const delay = delayMs || Math.min(BASE_RECONNECT_DELAY_MS * reconnectAttempts, 60000);

  console.log(`[wa] scheduling reconnect in ${delay}ms (attempt ${reconnectAttempts})`);

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (status !== 'connected' && !pairingMode) {
      start().catch((err) => console.error('[wa] reconnect error:', err.message));
    }
  }, delay);
}

async function start(options = {}) {
  if (starting) return sock;
  if (sock && sock.user) return sock;

  if (options && options.phoneNumber) {
    pairingMode = true;
    pairingPhone = String(options.phoneNumber).replace(/[^\d]/g, '');
    pairingCodeRequested = false;
    pairingCodeError = null;
    reconnectAttempts = 0;
  } else if (options && options.resetPairing) {
    pairingMode = false;
    pairingPhone = null;
    pairingCodeRequested = false;
    pairingCodeError = null;
  }

  starting = true;

  try {
    if (!fs.existsSync(config.waSessionDir)) {
      fs.mkdirSync(config.waSessionDir, { recursive: true });
    }

    const { state, saveCreds } = await useMultiFileAuthState(config.waSessionDir);
    const registered = !!(state && state.creds && state.creds.registered);

    const { version } = await fetchLatestBaileysVersion();
    const logger = pino({ level: 'warn' });

    sock = makeWASocket({
      version,
      logger,
      printQRInTerminal: false,
      autoConnect: true,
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
          // ✅ Só solicita o código UMA VEZ por socket
          if (!pairingCodeRequested) {
            requestPairingCodeOnce(sock, pairingPhone).catch((err) => {
              console.error('[wa] requestPairingCodeOnce fatal:', err.message);
            });
          }
          return;
        }

        status = 'awaiting_qr';
        await sendQRToTelegram(qr);
      }

      if (connection === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode;
        const reason = lastDisconnect?.error?.message || '';
        const wasPairing = pairingMode;
        status = 'disconnected';
        clearPairingTimer();

        if (connectionCallback) connectionCallback({ status, code });

        if (wasPairing) {
          const phone = pairingPhone;
          pairingMode = false;
          pairingPhone = null;
          pairingCodeRequested = false;
          pairingCodeError = null;
          cleanupSocket();

          if (pairingCallback) {
            try {
              await pairingCallback(null, phone, 'error', `Conexão encerrada (${code || 'sem código'} ${reason}).`);
            } catch {}
          }
          return;
        }

        // Código 515 = restartRequired (normal após pareamento bem-sucedido)
        if (code === 515) {
          cleanupSocket();
          scheduleReconnect(2000);
          return;
        }

        // Logged out
        if (code === DisconnectReason.loggedOut) {
          cleanupSocket();
          safeRemoveSession();
          suppressReconnect = false;
          reconnectAttempts = 0;
          scheduleReconnect(3000);
          return;
        }

        // Erros transitórios (408, 428, 500, 503, 1006)
        if (code === 408 || code === 428 || code === 500 || code === 503 || code === 1006) {
          cleanupSocket();
          scheduleReconnect();
          return;
        }

        cleanupSocket();

        if (!suppressReconnect) {
          scheduleReconnect(10000);
        }
      } else if (connection === 'open') {
        status = 'connected';
        reconnectAttempts = 0;
        clearReconnectTimer();
        clearPairingTimer();
        pairingMode = false;
        pairingPhone = null;
        pairingCodeRequested = false;
        pairingCodeError = null;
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
  clearReconnectTimer();
  clearPairingTimer();
  cleanupSocket();
  safeRemoveSession();

  pairingMode = true;
  pairingPhone = digits;
  pairingCodeRequested = false;
  pairingCodeError = null;
  reconnectAttempts = 0;
  status = 'disconnected';
  suppressReconnect = false;

  await sleep(1000);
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
