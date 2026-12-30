// src/payments/provider.js
const https = require('https');
const http = require('http');
const messagesService = require('../services/messages');

function httpRequest(url, method, headers, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const data = body ? JSON.stringify(body) : null;

    const req = lib.request({
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method,
      headers: {
        ...headers,
        ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {})
      }
    }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        let parsed;
        try { parsed = JSON.parse(raw); } catch { parsed = { raw }; }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(parsed);
        } else {
          reject(new Error(`HTTP ${res.statusCode}: ${raw.slice(0, 300)}`));
        }
      });
    });

    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function getConfig() {
  const baseUrl = await messagesService.getSetting('payment_api_url');
  const token = await messagesService.getSetting('payment_api_token');
  const provider = (await messagesService.getSetting('payment_api_provider')) || 'pushinpay';
  return { baseUrl: (baseUrl || '').trim(), token: (token || '').trim(), provider: provider.trim() };
}

async function createPix(amount, description) {
  const { baseUrl, token, provider } = await getConfig();
  if (!baseUrl || !token) {
    throw new Error('Payment API não configurada. Use /set_setting payment_api_url <url> e /set_setting payment_api_token <token>');
  }
  if (provider === 'pushinpay') return createPushinPay(baseUrl, token, amount, description);
  if (provider === 'misticpay') return createMisticPay(baseUrl, token, amount, description);
  throw new Error(`Provider não suportado: ${provider}`);
}

async function createPushinPay(baseUrl, token, amount) {
  const cents = Math.round(Number(amount) * 100);
  const data = await httpRequest(
    `${baseUrl.replace(/\/$/, '')}/api/pix/cashIn`,
    'POST',
    { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    { value: cents }
  );
  return {
    external_id: data.id || data.transaction_id || null,
    pix_code: data.qr_code || data.copy_paste || data.pix_code || '',
    qr_code_image: data.qr_code_base64 ? `data:image/png;base64,${data.qr_code_base64}` : null,
    expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString()
  };
}

async function createMisticPay(baseUrl, token, amount, description) {
  const cents = Math.round(Number(amount) * 100);
  const data = await httpRequest(
    `${baseUrl.replace(/\/$/, '')}/api/transactions/create`,
    'POST',
    { 'ci': token, 'cs': token, 'Content-Type': 'application/json' },
    { value: cents, payerName: 'Cliente', transactionDescription: description || 'Recarga' }
  );
  const d = data.data || data;
  return {
    external_id: d.transactionId || d.id || null,
    pix_code: d.copyPaste || d.qrCode || '',
    qr_code_image: d.qrCodeBase64 ? `data:image/png;base64,${d.qrCodeBase64}` : null,
    expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString()
  };
}

async function checkStatus(externalId) {
  const { baseUrl, token, provider } = await getConfig();
  if (!baseUrl || !token) throw new Error('Payment API não configurada');

  if (provider === 'pushinpay') {
    const data = await httpRequest(
      `${baseUrl.replace(/\/$/, '')}/api/pix/cashIn/${externalId}`,
      'GET',
      { 'Authorization': `Bearer ${token}` }
    );
    const status = (data.status || '').toLowerCase();
    return { status: status === 'paid' ? 'paid' : 'pending' };
  }

  if (provider === 'misticpay') {
    const data = await httpRequest(
      `${baseUrl.replace(/\/$/, '')}/api/transactions/check/${externalId}`,
      'GET',
      { 'ci': token, 'cs': token }
    );
    const d = data.data || data;
    const state = (d.transactionState || d.status || '').toLowerCase();
    return { status: (state === 'paid' || state === 'completed') ? 'paid' : 'pending' };
  }

  throw new Error(`Provider não suportado: ${provider}`);
}

module.exports = { createPix, checkStatus, getConfig };
