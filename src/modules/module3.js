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

const PAGE_SIZE = 3;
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

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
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

async function resolveButtons(buttons, ctx, extraData = {}) {
  const resolved = [];
  for (const btn of buttons) {
    const action = { ...(btn.action_data || {}) };

    if (btn.type === 'link' && action.url_setting) {
      action.url = (await messagesService.getSetting(action.url_setting)) || '';
    }

    if (btn.type === 'link' && action.url_from_product && extraData.product) {
      action.url = extraData.product.activation_url || '';
    }

    if (btn.type === 'copy' && action.copy) {
      action.copy = await variablesService.replaceVariables(action.copy, ctx);
    }

    if (btn.type === 'flow' && action.flow_setting) {
      const flowId = await messagesService.getSetting(action.flow_setting);
      if (flowId && flowId.trim()) {
        action.flow_id = flowId.trim();
      } else {
        delete action.flow_id;
      }

      if (extraData.productId && action.callback === 'module3_recovery_view_product') {
        action.flow_action_payload = {
          ...(action.flow_action_payload || {}),
          data: { product_id: String(extraData.productId) }
        };
      }

      if (action.callback === 'module3_view_credentials') {
        action.flow_action_payload = {
          ...(action.flow_action_payload || {}),
          data: {
            registered: extraData.registered ? 'true' : 'false',
            email: ctx.maskedEmail || ''
          }
        };
      }

      if (action.callback === 'module3_validate_code') {
        action.flow_action_payload = {
          ...(action.flow_action_payload || {}),
          data: {
            email: ctx.maskedEmail || ''
          }
        };
      }
    }

    resolved.push({ ...btn, action_data: action });
  }
  return resolved;
}

async function sendMessageKey(sock, jid, key, ctx, extraData = {}) {
  const data = await messagesService.getMessageWithButtons(key);
  if (!data) {
    console.error(`[module3] message not found: ${key}`);
    return;
  }
  const text = await variablesService.replaceVariables(data.text, ctx);
  const buttons = await resolveButtons(data.buttons, ctx, extraData);
  await sender.sendMessageWithButtons(sock, jid, text, buttons);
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
  await usersService.updateUserState(jid, 'main_menu');
}

function buildServicesPage(products, page) {
  const totalPages = Math.max(1, Math.ceil(products.length / PAGE_SIZE));
  const p = Math.max(1, Math.min(page, totalPages));
  const start = (p - 1) * PAGE_SIZE;
  const slice = products.slice(start, start + PAGE_SIZE);

  const productLines = slice.map((prod) => {
    const available = Number(prod.stock) - Number(prod.stock_reserved);
    return `· ${prod.emoji || ''} ${prod.name}\n  💰 R$ ${formatBRL(prod.price)} | 📦 Estoque: ${available}`;
  }).join('\n\n');

  const navLines = [];
  if (p < totalPages) navLines.push('· ➡️ Próxima Página — Ver mais serviços');
  navLines.push('· 🏠 Menu Principal — Voltar ao início');

  const text =
    `📁 Ver Serviços\n\n` +
    `📁 Assinaturas Premium\n\n` +
    `${productLines}\n\n` +
    `🧭 Navegação\n\n` +
    `${navLines.join('\n')}\n\n` +
    `Toque para selecionar um item.`;

  return { slice, page: p, totalPages, text };
}

async function showServicesList(sock, jid, user, page = 1) {
  const products = await productsService.getAllActive();
  if (!products.length) {
    await sendMessageKey(sock, jid, 'module3_no_products', buildContext(user));
    return;
  }

  const { slice, page: currentPage, totalPages, text } = buildServicesPage(products, page);

  const productButtons = slice.map((prod, idx) => {
    const available = Number(prod.stock) - Number(prod.stock_reserved);
    const emoji = prod.emoji || '📦';
    return {
      label: `${emoji} ${prod.name}`.slice(0, 40),
      type: 'reply',
      action_data: { callback: `view_service_${prod.id}` },
      order_index: idx
    };
  });

  await sender.sendMessageWithButtons(sock, jid, text, productButtons);

  const navButtons = [];
  let navIdx = 0;
  if (currentPage < totalPages) {
    navButtons.push({
      label: '➡️ Próxima Página',
      type: 'reply',
      action_data: { callback: `services_page_${currentPage + 1}` },
      order_index: navIdx++
    });
  }
  navButtons.push({
    label: '🏠 Menu Principal',
    type: 'reply',
    action_data: { callback: 'main_menu' },
    order_index: navIdx++
  });

  await sender.sendMessageWithButtons(sock, jid, `🧭 Navegação\n\n📄 Página ${currentPage}/${totalPages}`, navButtons);
}

async function showServiceDetails(sock, jid, user, productId) {
  const product = await productsService.getById(productId);
  if (!product || !product.is_active) {
    await sendMessageKey(sock, jid, 'module3_no_products', buildContext(user));
    return;
  }

  const available = Number(product.stock) - Number(product.stock_reserved);

  await db.query(
    `UPDATE users SET last_viewed_product_id = $1, last_viewed_product_at = NOW(),
       recovery_sent = FALSE, updated_at = NOW() WHERE id = $2`,
    [productId, user.id]
  );

  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0] || user;

  const ctx = buildContext(freshUser, {
    serviceName: product.name,
    value: formatBRL(product.price),
    stock: String(available),
    productEmoji: product.emoji || ''
  });

  const headerMsg = await messagesService.getMessage('module3_service_details_header');
  const headerText = await variablesService.replaceVariables(
    headerMsg?.text || '{NOME_SERVIÇO}\n💰 R$ {VALOR} | 📦 Estoque: {ESTOQUE}',
    ctx
  );
  await sock.sendMessage(jid, { text: headerText });

  await sendMessageKey(sock, jid, 'module3_service_details', ctx);
  await usersService.updateUserState(jid, 'main_menu');
}

async function handleBuyClick(sock, jid, user) {
  const { rows: freshRows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = freshRows[0] || user;

  if (!freshUser.last_viewed_product_id) {
    await showServicesList(sock, jid, freshUser, 1);
    return;
  }

  const product = await productsService.getById(freshUser.last_viewed_product_id);
  if (!product || !product.is_active) {
    await sendMessageKey(sock, jid, 'module3_no_products', buildContext(freshUser));
    return;
  }

  const available = Number(product.stock) - Number(product.stock_reserved);
  if (available <= 0) {
    await sendMessageKey(sock, jid, 'module3_out_of_stock', buildContext(freshUser));
    return;
  }

  await db.query(
    'UPDATE users SET purchase_confirm_product_id = $1, updated_at = NOW() WHERE id = $2',
    [product.id, freshUser.id]
  );

  const ctx = buildContext(freshUser, {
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
  const { rows: freshRows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = freshRows[0] || user;
  const productId = freshUser.purchase_confirm_product_id || freshUser.last_viewed_product_id;

  if (!productId) {
    await sendMessageKey(sock, jid, 'module3_no_products', buildContext(freshUser));
    return;
  }

  const product = await productsService.getById(productId);
  if (!product || !product.is_active) {
    await db.query('UPDATE users SET purchase_confirm_product_id = NULL WHERE id = $1', [freshUser.id]);
    await sendMessageKey(sock, jid, 'module3_no_products', buildContext(freshUser));
    return;
  }

  const available = Number(product.stock) - Number(product.stock_reserved);
  if (available <= 0) {
    await db.query('UPDATE users SET purchase_confirm_product_id = NULL WHERE id = $1', [freshUser.id]);
    await sendMessageKey(sock, jid, 'module3_out_of_stock', buildContext(freshUser));
    return;
  }

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: lockRows } = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [freshUser.id]);
    const lockedUser = lockRows[0];

    if (Number(lockedUser.balance) < Number(product.price)) {
      await client.query('ROLLBACK');
      await db.query('UPDATE users SET purchase_confirm_product_id = NULL WHERE id = $1', [freshUser.id]);
      await sendMessageKey(sock, jid, 'module3_insufficient_balance', buildContext(lockedUser));
      return;
    }

    const { rows: updatedUserRows } = await client.query(
      `UPDATE users SET balance = balance - $1, purchase_confirm_product_id = NULL,
         last_viewed_product_id = NULL, recovery_sent = FALSE, updated_at = NOW()
       WHERE id = $2 RETURNING *`,
      [product.price, freshUser.id]
    );
    const updatedUser = updatedUserRows[0];

    await client.query(
      `UPDATE products SET stock_reserved = stock_reserved + 1, updated_at = NOW() WHERE id = $1`,
      [product.id]
    );

    await client.query(
      `INSERT INTO purchases (user_id, product_id, product_name, amount, status)
       VALUES ($1, $2, $3, $4, 'processing')`,
      [freshUser.id, product.id, product.name, product.price]
    );

    await client.query('COMMIT');

    await usersService.updateUserState(jid, 'main_menu');

    const ctx = buildContext(updatedUser, {
      serviceName: product.name,
      value: formatBRL(product.price),
      newBalance: formatBRL(updatedUser.balance),
      stock: String(available - 1)
    });

    await sendMessageKey(sock, jid, 'module3_purchase_success', ctx, {
      product,
      registered: !!updatedUser.credentials_registered
    });

    const payload = {
      userId: freshUser.id,
      productId: product.id,
      product,
      amount: product.price,
      operationType: 'Compra de Assinatura'
    };
    for (const hook of purchaseCompleteHooks) {
      try { await hook(payload); } catch (err) { console.error('[module3] hook error:', err.message); }
    }
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[module3] purchase error:', err.message);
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

  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0] || user;
  const isRegistered = !!(freshUser.credentials_registered && freshUser.email);

  if (isRegistered) {
    await sendMessageKey(sock, jid, 'module3_creds_screen_registered', buildContext(freshUser, {
      maskedEmail: maskEmail(freshUser.email)
    }), { registered: true });
  } else {
    await sendMessageKey(sock, jid, 'module3_creds_screen_new', buildContext(freshUser), { registered: false });
  }

  await usersService.updateUserState(jid, 'module3_waiting_creds_input');
}

async function processCredentialsSubmission(sock, jid, user, password, repeatPassword, email, isRegistered) {
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0] || user;

  if (!validEmail(email)) {
    await sendMessageKey(sock, jid, 'module3_creds_invalid_format', buildContext(freshUser));
    await usersService.updateUserState(jid, 'module3_waiting_creds_input');
    return;
  }

  if (!password || password.length < 1) {
    await sendMessageKey(sock, jid, 'module3_creds_invalid_format', buildContext(freshUser));
    await usersService.updateUserState(jid, 'module3_waiting_creds_input');
    return;
  }

  if (!isRegistered) {
    if (password !== repeatPassword) {
      await sendMessageKey(sock, jid, 'module3_creds_invalid_format', buildContext(freshUser));
      await usersService.updateUserState(jid, 'module3_waiting_creds_input');
      return;
    }
  }

  await db.query(
    `UPDATE users SET pending_credential_password = $1, pending_credential_email = $2,
       pending_credential_password_repeat = $3, email = $4, updated_at = NOW()
     WHERE id = $5`,
    [password, email, repeatPassword || null, email, freshUser.id]
  );

  await sendMessageKey(sock, jid, 'module3_flow_response_sent', buildContext(freshUser));

  try {
    const codeRow = await emailCodesService.generate(freshUser.id);
    await sendCodeEmail({ ...freshUser, email }, codeRow.code);
  } catch (err) {
    console.error('[module3] send code error:', err.message);
  }

  const { rows: afterRows } = await db.query('SELECT * FROM users WHERE id = $1', [freshUser.id]);
  const afterUser = afterRows[0] || freshUser;

  await sendMessageKey(sock, jid, 'module3_creds_ask_code', buildContext(afterUser, {
    maskedEmail: maskEmail(email)
  }));
  await usersService.updateUserState(jid, 'module3_waiting_code_input');
}

async function handleCredentialsInput(sock, jid, user, msg) {
  const text = (sender.extractText(msg) || '').trim();
  if (!text) return false;

  if (text.toLowerCase() === '/cancelar') {
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_creds_cancelled', buildContext(user));
    return true;
  }

  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0] || user;
  const isRegistered = !!(freshUser.credentials_registered && freshUser.email);

  const parts = text.split('|').map((s) => s.trim());

  if (isRegistered) {
    if (parts.length !== 2) {
      await sendMessageKey(sock, jid, 'module3_creds_invalid_format', buildContext(freshUser));
      return true;
    }
    const [password, email] = parts;
    await processCredentialsSubmission(sock, jid, freshUser, password, null, email, true);
    return true;
  } else {
    if (parts.length !== 3) {
      await sendMessageKey(sock, jid, 'module3_creds_invalid_format', buildContext(freshUser));
      return true;
    }
    const [password, repeatPassword, email] = parts;
    await processCredentialsSubmission(sock, jid, freshUser, password, repeatPassword, email, false);
    return true;
  }
}

async function showCodeScreen(sock, jid, user) {
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0] || user;

  await sendMessageKey(sock, jid, 'module3_code_screen', buildContext(freshUser, {
    maskedEmail: maskEmail(freshUser.pending_credential_email || freshUser.email || '')
  }), {
    registered: !!freshUser.credentials_registered
  });
  await usersService.updateUserState(jid, 'module3_waiting_code_input');
}

async function handleResendCode(sock, jid, user) {
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0] || user;
  const targetEmail = freshUser.pending_credential_email || freshUser.email;

  if (!targetEmail) {
    await handleViewCredentials(sock, jid, freshUser);
    return;
  }

  try {
    const codeRow = await emailCodesService.generate(freshUser.id);
    await sendCodeEmail({ ...freshUser, email: targetEmail }, codeRow.code);
  } catch (err) {
    console.error('[module3] resend code error:', err.message);
  }

  await showCodeScreen(sock, jid, freshUser);
}

async function handleCodeSuccess(sock, jid, user) {
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0] || user;

  const email = freshUser.pending_credential_email || freshUser.email;
  const password = freshUser.pending_credential_password || freshUser.product_password || '';

  await db.query(
    `UPDATE users SET credentials_registered = TRUE, email_verified = TRUE,
       email = $1, product_password = $2, pending_credential_password = NULL,
       pending_credential_email = NULL, pending_credential_password_repeat = NULL,
       updated_at = NOW()
     WHERE id = $3`,
    [email, password, freshUser.id]
  );

  try {
    await sendCredentialsEmail({ ...freshUser, email }, password);
  } catch (err) {
    console.error('[module3] send creds email error:', err.message);
  }

  await usersService.updateUserState(jid, 'main_menu');
  await sendMessageKey(sock, jid, 'module3_code_success', buildContext(freshUser, {
    maskedEmail: maskEmail(email)
  }));
}

async function validateCode(sock, jid, user, code) {
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0] || user;
  const email = freshUser.pending_credential_email || freshUser.email || '';

  await sendMessageKey(sock, jid, 'module3_flow_response_sent', buildContext(freshUser, {
    maskedEmail: maskEmail(email)
  }));

  const codeRow = await emailCodesService.getActive(freshUser.id);
  if (!codeRow) {
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_code_expired', buildContext(freshUser));
    return;
  }

  if (new Date(codeRow.expires_at) < new Date()) {
    await emailCodesService.markUsed(codeRow.id);
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_code_expired', buildContext(freshUser));
    return;
  }

  if (String(code).trim() !== String(codeRow.code).trim()) {
    const updated = await emailCodesService.incrementAttempts(codeRow.id);
    const remaining = updated.max_attempts - updated.attempts;

    if (remaining <= 0) {
      await emailCodesService.markUsed(codeRow.id);
      await usersService.updateUserState(jid, 'main_menu');
      await sendMessageKey(sock, jid, 'module3_code_wrong_0', buildContext(freshUser));
      return;
    }

    if (remaining === 1) {
      await sendMessageKey(sock, jid, 'module3_code_wrong_1', buildContext(freshUser), {
        registered: !!freshUser.credentials_registered
      });
      await usersService.updateUserState(jid, 'module3_waiting_code_input');
    } else {
      await sendMessageKey(sock, jid, 'module3_code_wrong_2', buildContext(freshUser), {
        registered: !!freshUser.credentials_registered
      });
      await usersService.updateUserState(jid, 'module3_waiting_code_input');
    }
    return;
  }

  await emailCodesService.markUsed(codeRow.id);
  await handleCodeSuccess(sock, jid, freshUser);
}

async function handleCodeInput(sock, jid, user, msg) {
  const text = (sender.extractText(msg) || '').trim();
  if (!text) return false;

  if (text.toLowerCase() === '/cancelar') {
    await usersService.updateUserState(jid, 'main_menu');
    await sendMessageKey(sock, jid, 'module3_creds_cancelled', buildContext(user));
    return true;
  }

  await validateCode(sock, jid, user, text);
  return true;
}

async function handleNativeFlowResponse(sock, jid, user, params) {
  if (!params || typeof params !== 'object') return false;

  if (params.action === 'resend') {
    await handleResendCode(sock, jid, user);
    return true;
  }

  if (params.code !== undefined) {
    await validateCode(sock, jid, user, params.code);
    return true;
  }

  if (params.email !== undefined && (params.password !== undefined || params.senha !== undefined)) {
    const password = params.password ?? params.senha ?? '';
    const repeatPassword = params.repeat_password ?? params.repeatPassword ?? params.confirm_password ?? '';
    const email = params.email;
    const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
    const freshUser = rows[0] || user;
    const isRegistered = !!(freshUser.credentials_registered && freshUser.email);
    await processCredentialsSubmission(sock, jid, freshUser, password, isRegistered ? null : repeatPassword, email, isRegistered);
    return true;
  }

  return false;
}

async function handleCancelCredentials(sock, jid, user) {
  await db.query(
    'UPDATE users SET pending_credential_password = NULL, pending_credential_email = NULL, pending_credential_password_repeat = NULL, updated_at = NOW() WHERE id = $1',
    [user.id]
  );
  await usersService.updateUserState(jid, 'main_menu');
  await sendMessageKey(sock, jid, 'module3_creds_cancelled', buildContext(user));
}

async function handleRecoveryViewProduct(sock, jid, user, params) {
  let productId = user.last_viewed_product_id;
  if (params && params.product_id) {
    const parsed = parseInt(params.product_id, 10);
    if (Number.isFinite(parsed)) productId = parsed;
  }
  if (!productId) {
    await showServicesList(sock, jid, user, 1);
    return;
  }
  await showServiceDetails(sock, jid, user, productId);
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

  router.registerButton('module3_validate_code', async (sock, jid, user) => {
    await showCodeScreen(sock, jid, user);
  });

  router.registerButton('module3_resend_code', async (sock, jid, user) => {
    await handleResendCode(sock, jid, user);
  });

  router.registerButton('module3_waiting_creds_input', async (sock, jid, user) => {
    await usersService.updateUserState(jid, 'module3_waiting_creds_input');
  });

  router.registerButton('module3_waiting_code_input', async (sock, jid, user) => {
    await usersService.updateUserState(jid, 'module3_waiting_code_input');
  });

  router.registerButton('module3_cancel_credentials', async (sock, jid, user) => {
    await handleCancelCredentials(sock, jid, user);
  });

  router.registerButton('module3_recovery_view_product', async (sock, jid, user) => {
    await handleRecoveryViewProduct(sock, jid, user, null);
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

  router.registerMessage('module3_waiting_creds_input', handleCredentialsInput);
  router.registerMessage('module3_waiting_code_input', handleCodeInput);

  router.registerPreMessage(async (sock, jid, user, msg) => {
    const params = sender.getNativeFlowParams(msg);
    if (!params) return false;
    const handled = await handleNativeFlowResponse(sock, jid, user, params);
    return handled;
  });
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
