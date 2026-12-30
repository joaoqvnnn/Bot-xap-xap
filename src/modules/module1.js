// src/modules/module1.js
const messagesService = require('../services/messages');
const usersService = require('../services/users');
const variablesService = require('../services/variables');
const verificationService = require('../services/verification');
const sender = require('../whatsapp/sender');
const router = require('../router');

const verifyLocks = new Set();

async function resolveButtons(buttons) {
  const resolved = [];
  for (const btn of buttons) {
    const action = { ...(btn.action_data || {}) };
    if (btn.type === 'link' && action.url_setting) {
      const url = await messagesService.getSetting(action.url_setting);
      if (url && /^https?:\/\//i.test(url.trim())) {
        action.url = url.trim();
      } else {
        action.url = '';
      }
    }
    resolved.push({ ...btn, action_data: action });
  }
  return resolved;
}

async function sendMessageKey(sock, jid, messageKey, context) {
  const data = await messagesService.getMessageWithButtons(messageKey);
  if (!data) {
    console.error(`[module1] message not found in DB: ${messageKey}`);
    return;
  }
  const text = await variablesService.replaceVariables(data.text, context);
  const buttons = await resolveButtons(data.buttons);
  await sender.sendMessageWithButtons(sock, jid, text, buttons);
}

function buildContext(user, extra = {}) {
  const phone = (user.whatsapp_jid || '').replace(/@.*$/, '').replace(/:\d+$/, '');
  return {
    userName: user.push_name || '',
    phoneNumber: phone,
    balance: '0,00',
    bonusBalance: '0,00',
    ...extra
  };
}

async function handleVerifyClick(sock, jid, user) {
  if (verifyLocks.has(jid)) return;
  verifyLocks.add(jid);
  try {
    const groupJid = await messagesService.getSetting('group_jid');
    const channelJid = await messagesService.getSetting('channel_jid');

    const inGroup = await verificationService.isUserInGroup(sock, groupJid, jid, user.phone_number);
    const inChannel = await verificationService.isUserInChannel(sock, channelJid, jid, user.phone_number);

    const ctx = buildContext(user);

    if (inGroup && inChannel) {
      await usersService.markVerified(jid);
      const updated = await usersService.getUserByJid(jid);
      await sendMessageKey(sock, jid, 'welcome', buildContext(updated));
      await router.runPostVerifyHooks(sock, jid, updated);
      return;
    }

    if (inChannel && !inGroup) {
      await sendMessageKey(sock, jid, 'verify_case_a', ctx);
      await usersService.updateUserState(jid, 'access_restricted');
      return;
    }

    if (inGroup && !inChannel) {
      await sendMessageKey(sock, jid, 'verify_case_b', ctx);
      await usersService.updateUserState(jid, 'access_restricted');
      return;
    }

    await sendMessageKey(sock, jid, 'verify_case_c', ctx);
    await usersService.updateUserState(jid, 'access_restricted');
  } finally {
    verifyLocks.delete(jid);
  }
}

async function handleVerifiedButton(sock, jid, user, buttonId) {
  const handled = await router.routeButton(sock, jid, user, buttonId);
  if (!handled) {
    console.log(`[module1] botão não roteado: ${buttonId}`);
    await sendMessageKey(sock, jid, 'welcome', buildContext(user));
  }
}

async function handleMessage(sock, msg) {
  const jid = msg.key.remoteJid;
  if (!jid) return;
  if (jid === 'status@broadcast') return;
  if (jid.endsWith('@g.us')) return;
  if (jid.endsWith('@newsletter')) return;

  console.log(`[module1] handleMessage jid=${jid}`);

  const pushName = msg.pushName || '';
  const altJid = msg.key?.senderPn || msg.key?.remoteJidAlt || '';
  const phoneNumber = altJid
    ? altJid.replace(/@.*$/, '').replace(/:\d+$/, '')
    : jid.replace(/@.*$/, '').replace(/:\d+$/, '');

  let user = await usersService.getUserByJid(jid);
  if (!user) {
    user = await usersService.createUser(jid, pushName, phoneNumber);
    console.log(`[module1] novo usuário criado: ${jid}`);
  } else if (
    (pushName && user.push_name !== pushName) ||
    (phoneNumber && !phoneNumber.includes('@lid') && user.phone_number !== phoneNumber)
  ) {
    user = await usersService.createUser(jid, pushName, phoneNumber);
  }

  const buttonId = sender.getSelectedButtonId(msg);

  const preHandled = await router.runPreMessageHandlers(sock, jid, user, msg);
  if (preHandled) {
    console.log(`[module1] pre-handled para ${jid}`);
    return;
  }

  if (!user.is_verified) {
    console.log(`[module1] usuário ${jid} não verificado (state=${user.current_state})`);
    if (buttonId === 'verify_participation') {
      await handleVerifyClick(sock, jid, user);
      return;
    }
    await sendMessageKey(sock, jid, 'access_restricted', buildContext(user));
    await usersService.updateUserState(jid, 'access_restricted');
    return;
  }

  if (buttonId) {
    console.log(`[module1] botão ${buttonId} para ${jid}`);
    await handleVerifiedButton(sock, jid, user, buttonId);
    return;
  }

  const handled = await router.routeMessage(sock, jid, user, msg);
  if (handled) return;

  await sendMessageKey(sock, jid, 'welcome', buildContext(user));
  await usersService.updateUserState(jid, 'main_menu');
}

module.exports = { handleMessage, sendMessageKey, buildContext };
