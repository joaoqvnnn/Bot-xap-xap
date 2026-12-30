// src/modules/module3.js
const db = require('../database');
const messagesService = require('../services/messages');
const usersService = require('../services/users');
const variablesService = require('../services/variables');
const sender = require('../whatsapp/sender');
const router = require('../router');
const module1 = require('./module1');
const productsService = require('../services/products');
const purchasesService = require('../services/purchases');
const emailCodesService = require('../services/emailCodes');
const emailService = require('../services/email');
const recovery = require('../services/productRecovery');

const PAGE_SIZE = 8;
const purchaseCompleteHooks = [];

function addPurchaseCompleteHook(fn) {
  if (typeof fn === 'function' && !purchaseCompleteHooks.includes(fn)) {
    purchaseCompleteHooks.push(fn);
  }
}

function setCommissionHook(fn) {
  purchaseCompleteHooks.length = 0;
  if (typeof fn === 'function') purchaseCompleteHooks.push(fn);
}

function formatBRL(v) {
  return Number(v).toFixed(2).replace('.', ',');
}

function maskEmail(email) {
  if (!email) return '';
  const visible = email.slice(0, 6);
  return visible + '*'.repeat(Math.max(4, email.length - 6));
}

function buildContext(user, extra = {}) {
  const phone = (user.whatsapp_jid || '').replace(/@.*$/, '').replace(/:\d+$/, '');
  return {
    userName: user.push_name || '',
    phoneNumber: phone,
    balance: formatBRL(user.balance || 0),
    bonusBalance: formatBRL(user.bonus_balance || 0),
    ...extra
  };
}

async function resolveButtons(buttons, ctx) {
  const resolved = [];
  for (const btn of buttons) {
    const action = { ...(btn.action_data || {}) };
    if (btn.type === 'link' && action.url_setting) {
      action.url = (await messagesService.getSetting(action.url_setting)) || '';
    }
    if (btn.type === 'copy' && action.copy) {
      action.copy = await variablesService.replaceVariables(action.copy, ctx);
    }
    resolved.push({ ...btn, action_data: action });
  }
  return resolved;
}

async function sendMessageKey(sock, jid, key, ctx) {
  const data = await messagesService.getMessageWithButtons(key);
  if (!data) {
    console.error(`[module3] message not found: ${key}`);
    return;
  }
  const text = await variablesService.replaceVariables(data.text, ctx);
  const buttons = await resolveButtons(data.buttons, ctx);
  await sender.sendMessageWithButtons(sock, jid, text, buttons);
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function sendCodeEmail(user, code) {
  const storeName = (await messagesService.getSetting('store_name')) || '';
  const subject = `[${storeName}] Código de verificação`;
  const text = `Olá${user.push_name ? ' ' + user.push_name : ''},\n\nSeu código de verificação é: ${code}\n\nEste código expira em 15 minutos.\n\nSe você não solicitou, ignore este e-mail.\n\nAtenciosamente,\n${storeName}`;
  await emailService.send({ to: user.email, subject, text });
}

async function sendCredentialsEmail(user, password) {
  const storeName = (await messagesService.getSetting('store_name')) || '';
  const subject = `[${storeName}] Suas credenciais`;
  const text = `Olá${user.push_name ? ' ' + user.push_name : ''},\n\nSuas credenciais foram verificadas com sucesso:\n\n📧 E-mail: ${user.email}\n🔐 Senha: ${password}\n\nGuarde estas informações em segurança.\n\nAtenciosamente,\n${storeName}`;
  await emailService.send({ to: user.email, subject, text });
}

async function showPremiumIntro(sock, jid, user) {
  await sendMessageKey(sock, jid, 'module3_premium_intro', buildContext(user));
}

async function showServicesList(sock, jid, user, page = 1) {
  const products = await productsService.getAllActive();
  if (!products.length) {
    await sendMessageKey(sock, jid, 'module3_no_products', buildContext(user));
    return;
  }

  const totalPages = Math.max(1, Math.ceil(products.length / PAGE_SIZE));
  const p = Math.max(1, Math.min(page, totalPages));
  const start = (p - 1) * PAGE_SIZE;
  const slice = products.slice(start, start + PAGE_SIZE);

  const rows = slice.map((prod) => {
    const available = prod.stock - prod.stock_reserved;
    return {
      title: `${prod.emoji || ''} ${prod.name}`.trim(),
      description: `💰 R$ ${formatBRL(prod.price)} | 📦 Estoque: ${available}`,
      rowId: `view_service_${prod.id}`
    };
  });

  const navRows = [];
  if (p > 1) navRows.push({ title: '⬅️ Página Anterior', rowId: `services_page_${p - 1}` });
  if (p < totalPages) navRows.push({ title: '➡️ Próxima Página', rowId: `services_page_${p + 1}` });
  navRows.push({ title: '🏠 Menu Principal', rowId: 'main_menu' });

  const sections = [
    { title: '📁 Assinaturas Premium', rows }
  ];
  if (navRows.length) sections.push({ title: '🧭 Navegação', rows: navRows });

  const titleMsg = await messagesService.getMessage('module3_services_list');
  const text = await variablesService.replaceVariables(
    titleMsg?.text || '📁 *Assinaturas Premium*\n\nToque em uma opção para ver mais detalhes:',
    buildContext(user)
  );

  try {
    await sock.sendMessage(jid, {
      text,
      footer: `Página ${p}/${totalPages}`,
      title: '📁 Ver Serviços',
      buttonText: 'Ver Serviços',
      sections
    });
  } catch (err) {
    console.error('[module3] list message error, falling back to text:', err.message);
    const lines = slice.map((prod) => {
      const available = prod.stock - prod.stock_reserved;
      return `• ${prod.emoji || ''} *${prod.name}*\n  💰 R$ ${formatBRL(prod.price)} | 📦 Estoque: ${available}\n  Digite: /ver ${prod.id}`;
    });
    const fallbackButtons = [
      ...(p > 1 ? [{ label: '⬅️ Anterior', type: 'reply', action_data: { callback: `services_page_${p - 1}` }, order_index: 0 }] : []),
      ...(p < totalPages ? [{ label: '➡️ Próxima Página', type: 'reply', action_data: { callback: `services_page_${p + 1}` }, order_index: 1 }] : []),
      { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 2 }
    ];
    await sender.sendMessageWithButtons(sock, jid, `${text}\n\n${lines.join('\n\n')}`, fallbackButtons);
  }
}

async function showServiceDetails(sock, jid, user, productId) {
  const product = await productsService.getById(productId);
  if (!product || !product.is_active) {
    await sendMessageKey(sock, jid, 'module3_no_products', buildContext(user));
    return;
  }

  const available = product.stock - product.stock_reserved;

  await db.query(
    `UPDATE users SET last_viewed_product_id = $1, last_viewed_product_at = NOW(),
       recovery_sent = FALSE, updated_at = NOW() WHERE id = $2`,
    [productId, user.id]
  );

  const ctx = buildContext(user, {
    serviceName: product.name,
    value: formatBRL(product.price),
    stock: String(available),
    productEmoji: product.emoji || ''
  });

  const data = await messagesService.getMessageWithButtons('module3_service_details');
  if (!data) return;
  const text = await variablesService.replaceVariables(data.text, ctx);
  const buttons = await resolveButtons(data.buttons, ctx);
  await sender.sendMessageWithButtons(sock, jid, text, buttons);
}

async function handleBuyClick(sock, jid, user) {
  if (!user.last_viewed_product_id) {
    await showServicesList(sock, jid, user, 1);
    return;
  }
  const product = await productsService.getById(user.last_viewed_product_id);
  if (!product || !product.is_active) {
    await sendMessageKey(sock, jid, 'module3_no_products', buildContext(user));
    return;
  }
  const available = product.stock - product.stock_reserved;
  if (available <= 0) {
    await sendMessageKey(sock, jid, 'module3_out_of_stock', buildContext(user));
    return;
  }

  await db.query('UPDATE users SET purchase_confirm_product_id = $1, updated_at = NOW() WHERE id = $2', [product.id, user.id]);
  await usersService.updateUserState(jid, 'module3_confirming_purchase');

  const ctx = buildContext(user, {
    serviceName: product.name,
    value: formatBRL(product.price),
    stock: String(available)
  });
  await sendMessageKey(sock, jid, 'module3_purchase_confirm', ctx);
}

async function handleCancelPurchase(sock, jid, user) {
  await db.query('UPDATE users SET purchase_confirm_product_id = NULL, updated_at = NOW() WHERE id = $1', [user.id]);
  await usersService.updateUserState(jid, 'main_menu');
  await sendMessageKey(sock, jid, 'module3_purchase_cancelled', buildContext(user));
}

async function handleConfirmPurchase(sock, jid, user) {
  const productId = user.purchase_confirm_product_id || user.last_viewed_product_id;
  if (!productId) {
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_no_products', buildContext(user));
    return;
  }

  const product = await productsService.getById(productId);
  if (!product || !product.is_active) {
    await db.query('UPDATE users SET purchase_confirm_product_id = NULL WHERE id = $1', [user.id]);
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_no_products', buildContext(user));
    return;
  }

  const available = product.stock - product.stock_reserved;
  if (available <= 0) {
    await db.query('UPDATE users SET purchase_confirm_product_id = NULL WHERE id = $1', [user.id]);
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_out_of_stock', buildContext(user));
    return;
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: userRows } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const freshUser = userRows[0];
    if (Number(freshUser.balance) < Number(product.price)) {
      await client.query('ROLLBACK');
      await db.query('UPDATE users SET purchase_confirm_product_id = NULL WHERE id = $1', [user.id]);
      await usersService.updateUserState(jid, 'main_menu');
      await sendMessageKey(sock, jid, 'module3_insufficient_balance', buildContext(freshUser));
      return;
    }

    await client.query(
      `UPDATE users SET balance = balance - $1, purchase_confirm_product_id = NULL,
         last_viewed_product_id = NULL, recovery_sent = FALSE, updated_at = NOW()
       WHERE id = $2`,
      [product.price, user.id]
    );

    await client.query(
      `UPDATE products SET stock_reserved = stock_reserved + 1, updated_at = NOW() WHERE id = $1`,
      [product.id]
    );

    await client.query(
      `INSERT INTO purchases (user_id, product_id, product_name, amount, status)
       VALUES ($1, $2, $3, $4, 'processing')`,
      [user.id, product.id, product.name, product.price]
    );

    await client.query('COMMIT');

    const { rows: refreshed } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
    const updated = refreshed[0];

    await usersService.updateUserState(jid, 'main_menu');

    const ctx = buildContext(updated, {
      serviceName: product.name,
      value: formatBRL(product.price),
      newBalance: formatBRL(updated.balance),
      stock: String(available - 1)
    });

    const successData = await messagesService.getMessageWithButtons('module3_purchase_success');
    let buttons = successData ? [...successData.buttons] : [];

    buttons = buttons.map((b) => {
      if (b.type === 'link' && b.action_data?.url_from_product) {
        return { ...b, action_data: { url: product.activation_url || '' } };
      }
      return b;
    });

    const text = await variablesService.replaceVariables(successData?.text || '', ctx);
    const finalButtons = await resolveButtons(buttons, ctx);
    await sender.sendMessageWithButtons(sock, jid, text, finalButtons);

    const payload = {
      userId: user.id,
      productId: product.id,
      product,
      amount: product.price,
      operationType: 'Compra de Assinatura'
    };
    for (const hook of purchaseCompleteHooks) {
      try {
        await hook(payload);
      } catch (err) {
        console.error('[module3] purchase hook error:', err.message);
      }
    }
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[module3] purchase error:', err.message);
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_insufficient_balance', buildContext(user));
  } finally {
    client.release();
  }
}

async function handleViewCredentials(sock, jid, user) {
  const purchaseCount = await purchasesService.countByUser(user.id);
  if (purchaseCount === 0) {
    await sendMessageKey(sock, jid, 'module3_creds_no_purchase', buildContext(user));
    return;
  }

  if (user.credentials_registered && user.email) {
    await usersService.updateUserState(jid, 'module3_credentials_password');
    await sendMessageKey(sock, jid, 'module3_creds_email_prefilled', buildContext(user, {
      maskedEmail: maskEmail(user.email)
    }));
  } else {
    await usersService.updateUserState(jid, 'module3_credentials_email');
    await sendMessageKey(sock, jid, 'module3_creds_prompt_email', buildContext(user));
  }
}

async function handleCredentialsEmail(sock, jid, user, msg) {
  const text = (sender.extractText(msg) || '').trim();
  if (!text) return false;

  if (text.toLowerCase() === '/cancelar') {
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_creds_cancelled', buildContext(user));
    return true;
  }

  if (!validEmail(text)) {
    await sendMessageKey(sock, jid, 'module3_creds_email_invalid', buildContext(user));
    return true;
  }

  await db.query('UPDATE users SET email = $1, updated_at = NOW() WHERE id = $2', [text, user.id]);
  await usersService.updateUserState(jid, 'module3_credentials_password');
  await sendMessageKey(sock, jid, 'module3_creds_prompt_password', buildContext(user));
  return true;
}

async function handleCredentialsPassword(sock, jid, user, msg) {
  const text = (sender.extractText(msg) || '').trim();
  if (!text) return false;

  if (text.toLowerCase() === '/cancelar') {
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_creds_cancelled', buildContext(user));
    return true;
  }

  if (text.length < 4) {
    await sendMessageKey(sock, jid, 'module3_creds_password_short', buildContext(user));
    return true;
  }

  await db.query('UPDATE users SET pending_credential_password = $1, updated_at = NOW() WHERE id = $2', [text, user.id]);

  if (user.credentials_registered && user.email) {
    await triggerCodeFlow(sock, jid, user);
    return true;
  }

  await usersService.updateUserState(jid, 'module3_credentials_password_confirm');
  await sendMessageKey(sock, jid, 'module3_creds_prompt_password_confirm', buildContext(user));
  return true;
}

async function handleCredentialsPasswordConfirm(sock, jid, user, msg) {
  const text = (sender.extractText(msg) || '').trim();
  if (!text) return false;

  if (text.toLowerCase() === '/cancelar') {
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_creds_cancelled', buildContext(user));
    return true;
  }

  const { rows } = await db.query('SELECT pending_credential_password FROM users WHERE id = $1', [user.id]);
  const saved = rows[0]?.pending_credential_password;

  if (text !== saved) {
    await sendMessageKey(sock, jid, 'module3_creds_password_mismatch', buildContext(user));
    return true;
  }

  await triggerCodeFlow(sock, jid, user);
  return true;
}

async function triggerCodeFlow(sock, jid, user) {
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0];
  if (!freshUser.email) {
    await usersService.updateUserState(jid, 'module3_credentials_email');
    await sendMessageKey(sock, jid, 'module3_creds_prompt_email', buildContext(freshUser));
    return;
  }

  try {
    const codeRow = await emailCodesService.generate(user.id);
    await sendCodeEmail(freshUser, codeRow.code);
    await usersService.updateUserState(jid, 'module3_credentials_code');
    await sendMessageKey(sock, jid, 'module3_creds_code_sent', buildContext(freshUser, {
      maskedEmail: maskEmail(freshUser.email)
    }));
  } catch (err) {
    console.error('[module3] code send error:', err.message);
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_creds_email_error', buildContext(freshUser));
  }
}

async function handleCredentialsCode(sock, jid, user, msg) {
  const text = (sender.extractText(msg) || '').trim();
  if (!text) return false;

  if (text.toLowerCase() === '/cancelar') {
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_creds_cancelled', buildContext(user));
    return true;
  }

  const codeRow = await emailCodesService.getActive(user.id);
  if (!codeRow) {
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_creds_code_expired', buildContext(user));
    return true;
  }

  if (new Date(codeRow.expires_at) < new Date()) {
    await emailCodesService.markUsed(codeRow.id);
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_creds_code_expired', buildContext(user));
    return true;
  }

  if (text !== codeRow.code) {
    const updated = await emailCodesService.incrementAttempts(codeRow.id);
    const remaining = updated.max_attempts - updated.attempts;

    if (remaining <= 0) {
      await emailCodesService.markUsed(codeRow.id);
      await usersService.updateUserState(jid, 'main_menu');
      await sendMessageKey(sock, jid, 'module3_creds_code_wrong_0', buildContext(user));
      return true;
    }

    if (remaining === 1) {
      await sendMessageKey(sock, jid, 'module3_creds_code_wrong_1', buildContext(user));
    } else {
      await sendMessageKey(sock, jid, 'module3_creds_code_wrong_2', buildContext(user));
    }
    return true;
  }

  await emailCodesService.markUsed(codeRow.id);
  await handleCodeSuccess(sock, jid, user);
  return true;
}

async function handleCodeSuccess(sock, jid, user) {
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0];
  const password = freshUser.pending_credential_password || '';

  try {
    await sendCredentialsEmail(freshUser, password);
  } catch (err) {
    console.error('[module3] send creds email error:', err.message);
    await sendMessageKey(sock, jid, 'module3_creds_email_error', buildContext(freshUser));
    await usersService.updateUserState(jid, 'main_menu');
    return;
  }

  await db.query(
    `UPDATE users SET credentials_registered = TRUE, email_verified = TRUE,
       product_password = $1, pending_credential_password = NULL, updated_at = NOW()
     WHERE id = $2`,
    [password, user.id]
  );

  await usersService.updateUserState(jid, 'main_menu');
  await sendMessageKey(sock, jid, 'module3_creds_success', buildContext(freshUser, {
    maskedEmail: maskEmail(freshUser.email)
  }));
}

async function handleResendCode(sock, jid, user) {
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0];
  if (!freshUser.email) {
    await usersService.updateUserState(jid, 'module3_credentials_email');
    await sendMessageKey(sock, jid, 'module3_creds_prompt_email', buildContext(freshUser));
    return;
  }

  try {
    const codeRow = await emailCodesService.generate(user.id);
    await sendCodeEmail(freshUser, codeRow.code);
    await usersService.updateUserState(jid, 'module3_credentials_code');
    await sendMessageKey(sock, jid, 'module3_creds_code_resent', buildContext(freshUser, {
      maskedEmail: maskEmail(freshUser.email)
    }));
    await sendMessageKey(sock, jid, 'module3_creds_code_prompt', buildContext(freshUser));
  } catch (err) {
    console.error('[module3] resend error:', err.message);
    await sendMessageKey(sock, jid, 'module3_creds_email_error', buildContext(freshUser));
  }
}

async function handleCancelCredentials(sock, jid, user) {
  await db.query(
    'UPDATE users SET pending_credential_password = NULL, updated_at = NOW() WHERE id = $1',
    [user.id]
  );
  await usersService.updateUserState(jid, 'main_menu');
  await sendMessageKey(sock, jid, 'module3_creds_cancelled', buildContext(user));
}

async function handleRecoveryViewProduct(sock, jid, user) {
  if (!user.last_viewed_product_id) {
    await sendMessageKey(sock, jid, 'module3_no_products', buildContext(user));
    return;
  }
  await showServiceDetails(sock, jid, user, user.last_viewed_product_id);
}

function registerHandlers() {
  router.registerButton('premium_subs', async (sock, jid, user) => {
    await showPremiumIntro(sock, jid, user);
  });

  router.registerButton('module3_view_services', async (sock, jid, user) => {
    await showServicesList(sock, jid, user, 1);
  });

  router.registerButton('module3_buy', async (sock, jid, user) => {
    await handleBuyClick(sock, jid, user);
  });

  router.registerButton('module3_confirm_purchase', async (sock, jid, user) => {
    await handleConfirmPurchase(sock, jid, user);
  });

  router.registerButton('module3_cancel_purchase', async (sock, jid, user) => {
    await handleCancelPurchase(sock, jid, user);
  });

  router.registerButton('module3_view_credentials', async (sock, jid, user) => {
    await handleViewCredentials(sock, jid, user);
  });

  router.registerButton('module3_cancel_credentials', async (sock, jid, user) => {
    await handleCancelCredentials(sock, jid, user);
  });

  router.registerButton('module3_resend_code', async (sock, jid, user) => {
    await handleResendCode(sock, jid, user);
  });

  router.registerButton('module3_resend_prompt_code', async (sock, jid, user) => {
    await usersService.updateUserState(jid, 'module3_credentials_code');
    await sendMessageKey(sock, jid, 'module3_creds_code_prompt', buildContext(user, {
      maskedEmail: maskEmail(user.email || '')
    }));
  });

  router.registerButton('module3_recovery_view_product', async (sock, jid, user) => {
    await handleRecoveryViewProduct(sock, jid, user);
  });

  router.registerButton('main_menu', async (sock, jid, user) => {
    await usersService.updateUserState(jid, 'main_menu');
    await module1.sendMessageKey(sock, jid, 'welcome', buildContext(user));
  });

  router.registerButtonPrefix('view_service_', async (sock, jid, user, buttonId) => {
    const productId = parseInt(buttonId.replace('view_service_', ''), 10);
    if (Number.isFinite(productId)) {
      await showServiceDetails(sock, jid, user, productId);
    }
  });

  router.registerButtonPrefix('services_page_', async (sock, jid, user, buttonId) => {
    const page = parseInt(buttonId.replace('services_page_', ''), 10);
    await showServicesList(sock, jid, user, Number.isFinite(page) ? page : 1);
  });

  router.registerMessage('module3_confirming_purchase', async (sock, jid, user, msg) => {
    return false;
  });

  router.registerMessage('module3_credentials_email', handleCredentialsEmail);
  router.registerMessage('module3_credentials_password', handleCredentialsPassword);
  router.registerMessage('module3_credentials_password_confirm', handleCredentialsPasswordConfirm);
  router.registerMessage('module3_credentials_code', handleCredentialsCode);
}

async function init() {
  const fs = require('fs');
  const path = require('path');
  const sql = fs.readFileSync(path.join(__dirname, '../database/migrations/003_premium.sql'), 'utf8');
  await db.query(sql);

  const seed = require('../database/seed-module3');
  await seed.run();

  registerHandlers();

  recovery.setModule3({ sendMessageKey });
  recovery.start();

  console.log('[module3] inicializado');
}

module.exports = {
  init,
  sendMessageKey,
  buildContext,
  addPurchaseCompleteHook,
  setCommissionHook
};
