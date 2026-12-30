// src/services/paymentPoller.js
const whatsapp = require('../whatsapp/connection');
const paymentsService = require('./payments');
const provider = require('../payments/provider');
const db = require('../database');

let timer = null;
let running = false;
let module2Ref = null;

function setModule2(m) { module2Ref = m; }

function formatBRL(v) {
  return Number(v).toFixed(2).replace('.', ',');
}

async function checkPaymentStatuses() {
  const pending = await paymentsService.getPendingForCheck();
  for (const payment of pending) {
    try {
      const result = await provider.checkStatus(payment.external_id);
      if (result.status === 'paid') {
        await paymentsService.markPaid(payment.id);
        if (payment.purpose === 'balance') {
          const updatedUser = await paymentsService.creditBalance(payment.user_id, payment.amount);
          await notifyPaid(payment, updatedUser);
        }
      }
    } catch (err) {
      console.error(`[poller] check status error (payment ${payment.id}):`, err.message);
    }
  }
}

async function notifyPaid(payment, updatedUser) {
  const sock = whatsapp.getSocket();
  if (!sock || whatsapp.getStatus() !== 'connected') return;
  if (!updatedUser || !updatedUser.whatsapp_jid) return;
  if (!module2Ref) return;
  try {
    await module2Ref.sendMessageKey(sock, updatedUser.whatsapp_jid, 'pix_paid_success', {
      userName: updatedUser.push_name || '',
      phoneNumber: (updatedUser.whatsapp_jid || '').replace(/@.*$/, ''),
      paymentId: payment.id,
      value: formatBRL(payment.amount),
      newBalance: formatBRL(updatedUser.balance)
    });
  } catch (err) {
    console.error('[poller] notify paid error:', err.message);
  }
}

async function sendReminders() {
  const list = await paymentsService.getPendingForReminder();
  for (const payment of list) {
    try {
      const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [payment.user_id]);
      const user = rows[0];
      if (!user) { await paymentsService.markReminderSent(payment.id); continue; }

      const sock = whatsapp.getSocket();
      if (!sock || whatsapp.getStatus() !== 'connected') continue;
      if (!module2Ref) continue;

      await module2Ref.sendMessageKey(sock, user.whatsapp_jid, 'pix_reminder', {
        userName: user.push_name || '',
        phoneNumber: (user.whatsapp_jid || '').replace(/@.*$/, ''),
        paymentId: payment.id,
        value: formatBRL(payment.amount),
        serviceName: 'Recarga de Saldo',
        pixCode: payment.pix_code || ''
      });
      await paymentsService.markReminderSent(payment.id);
    } catch (err) {
      console.error(`[poller] reminder error (payment ${payment.id}):`, err.message);
    }
  }
}

async function expireOverdue() {
  const list = await paymentsService.getPendingExpired();
  for (const payment of list) {
    try {
      await paymentsService.markExpired(payment.id);
    } catch (err) {
      console.error(`[poller] expire error (payment ${payment.id}):`, err.message);
    }
  }
}

async function tick() {
  if (running) return;
  running = true;
  try {
    await checkPaymentStatuses();
    await sendReminders();
    await expireOverdue();
  } catch (err) {
    console.error('[poller] tick error:', err.message);
  } finally {
    running = false;
  }
}

function start() {
  if (timer) return;
  console.log('[poller] iniciado');
  timer = setInterval(tick, 60 * 1000);
  setTimeout(tick, 5000);
}

function stop() {
  if (timer) { clearInterval(timer); timer = null; }
}

module.exports = { start, stop, setModule2 };
