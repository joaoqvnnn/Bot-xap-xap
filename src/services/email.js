// src/services/email.js
const nodemailer = require('nodemailer');
const messagesService = require('./messages');

let transporter = null;
let cachedKey = '';

async function getTransporter() {
  const host = (await messagesService.getSetting('smtp_host')) || '';
  const port = (await messagesService.getSetting('smtp_port')) || '587';
  const user = (await messagesService.getSetting('smtp_user')) || '';
  const pass = (await messagesService.getSetting('smtp_pass')) || '';
  const from = (await messagesService.getSetting('smtp_from')) || user;

  if (!host || !user) {
    throw new Error('SMTP não configurado. Configure smtp_host, smtp_user, smtp_pass.');
  }

  const key = `${host}|${port}|${user}|${pass}|${from}`;
  if (transporter && cachedKey === key) return { transporter, from };

  transporter = nodemailer.createTransport({
    host,
    port: parseInt(port, 10),
    secure: parseInt(port, 10) === 465,
    auth: { user, pass }
  });
  cachedKey = key;
  return { transporter, from };
}

async function send({ to, subject, text, html }) {
  const { transporter: t, from } = await getTransporter();
  return t.sendMail({ from, to, subject, text, html });
}

module.exports = { send };
