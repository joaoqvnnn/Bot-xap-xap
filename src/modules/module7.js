// src/modules/module7.js
const fs = require('fs');
const path = require('path');
const db = require('../database');
const messagesService = require('../services/messages');
const usersService = require('../services/users');
const variablesService = require('../services/variables');
const sender = require('../whatsapp/sender');
const router = require('../router');
const whatsapp = require('../whatsapp/connection');
const module1 = require('./module1');
const productsService = require('../services/products');

function formatBRL(v) {
  return Number(v).toFixed(2).replace('.', ',');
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
    console.error(`[module7] message not found: ${key}`);
    return;
  }
  const text = await variablesService.replaceVariables(data.text, ctx);
  const buttons = await resolveButtons(data.buttons, ctx);
  await sender.sendMessageWithButtons(sock, jid, text, buttons);
}

async function getMarkedProductIds(userId) {
  const { rows } = await db.query(
    'SELECT product_id FROM stock_alert_marks WHERE user_id = $1 AND marked = TRUE',
    [userId]
  );
  return rows.map((r) => r.product_id);
}

async function getActiveAlertProducts(userId) {
  const { rows } = await db.query(
    `SELECT p.id, p.name, p.emoji
     FROM stock_alerts sa
     JOIN products p ON p.id = sa.product_id
     WHERE sa.user_id = $1 AND sa.is_active = TRUE
     ORDER BY p.name ASC`,
    [userId]
  );
  return rows;
}

async function toggleMark(userId, productId) {
  const { rows } = await db.query(
    'SELECT * FROM stock_alert_marks WHERE user_id = $1 AND product_id = $2',
    [userId, productId]
  );
  if (rows.length) {
    await db.query(
      'UPDATE stock_alert_marks SET marked = NOT marked WHERE user_id = $1 AND product_id = $2',
      [userId, productId]
    );
  } else {
    await db.query(
      'INSERT INTO stock_alert_marks (user_id, product_id, marked) VALUES ($1, $2, TRUE)',
      [userId, productId]
    );
  }
}

async function markAll(userId, mark) {
  await db.query('DELETE FROM stock_alert_marks WHERE user_id = $1', [userId]);
  if (!mark) return;
  const products = await productsService.getAllActive();
  for (const p of products) {
    await db.query(
      'INSERT INTO stock_alert_marks (user_id, product_id, marked) VALUES ($1, $2, TRUE)',
      [userId, p.id]
    );
  }
}

async function saveMarks(userId, active) {
  const markedIds = await getMarkedProductIds(userId);
  if (!markedIds.length) return { count: 0 };

  for (const pid of markedIds) {
    await db.query(
      `INSERT INTO stock_alerts (user_id, product_id, is_active)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, product_id)
       DO UPDATE SET is_active = EXCLUDED.is_active, updated_at = NOW()`,
      [userId, pid, active]
    );
  }

  await db.query('DELETE FROM stock_alert_marks WHERE user_id = $1', [userId]);
  return { count: markedIds.length };
}

async function showAlertCentral(sock, jid, user) {
  const products = await productsService.getAllActive();
  if (!products.length) {
    await sendMessageKey(sock, jid, 'module7_no_products', buildContext(user));
    await usersService.updateUserState(jid, 'main_menu');
    return;
  }

  const markedIds = await getMarkedProductIds(user.id);
  const markedSet = new Set(markedIds);
  const activeProducts = await getActiveAlertProducts(user.id);
  const activeSet = new Set(activeProducts.map((p) => p.id));

  const productRows = products.slice(0, 7).map((p) => {
    const isMarked = markedSet.has(p.id);
    const isActive = activeSet.has(p.id);
    const checkbox = isMarked ? '☑️' : '⬜';
    const status = isActive ? '🔔 Ativo' : '🔕 Inativo';
    const available = p.stock - p.stock_reserved;
    return {
      title: `${checkbox} ${p.emoji || ''} ${p.name}`.trim(),
      description: `${status} • 📦 Estoque: ${available}`,
      rowId: `toggle_alert_${p.id}`
    };
  });

  const actionRows = [
    { title: '🔔 Quero receber avisos (Ativar)', description: 'Ativar notificações dos produtos marcados acima', rowId: 'alert_activate' },
    { title: '🔕 Não quero receber (Desativar)', description: 'Desativar notificações dos produtos marcados acima', rowId: 'alert_deactivate' },
    { title: '✅ Marcar Todos', description: 'Marcar todos os produtos', rowId: 'alert_mark_all' },
    { title: '⬜ Desmarcar Todos', description: 'Limpar seleção', rowId: 'alert_unmark_all' },
    { title: '🏠 Menu Principal', description: 'Voltar ao início', rowId: 'main_menu' }
  ];

  const sections = [];
  if (productRows.length) sections.push({ title: '1️⃣ Marque os produtos', rows: productRows });
  sections.push({ title: '2️⃣ O que deseja com os marcados?', rows: actionRows.slice(0, 2) });
  sections.push({ title: '3️⃣ Extras', rows: actionRows.slice(2) });

  const storeName = (await messagesService.getSetting('store_name')) || '';
  const text = `📦 *CENTRAL DE AVISOS*\n\nSelecione os produtos na lista e depois escolha abaixo se deseja receber ou não receber avisos.\n\nMarcados agora: ${markedSet.size}\nAtivos salvos: ${activeSet.size}\n${storeName}`;

  try {
    await sock.sendMessage(jid, {
      text,
      footer: 'Toque para selecionar um item.',
      title: '🔔 Abrir Central de Avisos',
      buttonText: 'Abrir Central',
      sections
    });
  } catch (err) {
    console.error('[module7] list message error, using fallback:', err.message);
    const lines = products.slice(0, 10).map((p) => {
      const isMarked = markedSet.has(p.id);
      const isActive = activeSet.has(p.id);
      const checkbox = isMarked ? '☑️' : '⬜';
      const status = isActive ? '🔔 Ativo' : '🔕 Inativo';
      const available = p.stock - p.stock_reserved;
      return `${checkbox} ${p.emoji || ''} *${p.name}* — ${status}\n   📦 Estoque: ${available} • Toque para marcar: /toggle ${p.id}`;
    });
    const fallbackText = `${text}\n\n${lines.join('\n\n')}`;
    const fallbackButtons = [
      { label: '🔔 Ativar', type: 'reply', action_data: { callback: 'alert_activate' }, order_index: 0 },
      { label: '🔕 Desativar', type: 'reply', action_data: { callback: 'alert_deactivate' }, order_index: 1 },
      { label: '✅ Marcar Todos', type: 'reply', action_data: { callback: 'alert_mark_all' }, order_index: 2 },
      { label: '⬜ Desmarcar Todos', type: 'reply', action_data: { callback: 'alert_unmark_all' }, order_index: 3 },
      { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 4 }
    ];
    await sender.sendMessageWithButtons(sock, jid, fallbackText, fallbackButtons);
  }

  await usersService.updateUserState(jid, 'main_menu');
}

async function handleActivate(sock, jid, user) {
  const marked = await getMarkedProductIds(user.id);
  if (!marked.length) {
    await sendMessageKey(sock, jid, 'module7_no_marks', buildContext(user));
    return;
  }

  await saveMarks(user.id, true);

  const activeProducts = await getActiveAlertProducts(user.id);
  const productList = activeProducts.length
    ? activeProducts.map((p) => `📦 ${p.emoji || ''} ${p.name}`.trim()).join('\n')
    : '(nenhum)';

  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0];

  await sendMessageKey(sock, jid, 'module7_activation_success', buildContext(freshUser, {
    productList
  }));
  await usersService.updateUserState(jid, 'main_menu');
}

async function handleDeactivate(sock, jid, user) {
  const marked = await getMarkedProductIds(user.id);
  if (!marked.length) {
    await sendMessageKey(sock, jid, 'module7_no_marks', buildContext(user));
    return;
  }

  await saveMarks(user.id, false);

  const activeProducts = await getActiveAlertProducts(user.id);
  const productList = activeProducts.length
    ? activeProducts.map((p) => `📦 ${p.emoji || ''} ${p.name}`.trim()).join('\n')
    : '(nenhum)';

  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [user.id]);
  const freshUser = rows[0];

  await sendMessageKey(sock, jid, 'module7_deactivation_success', buildContext(freshUser, {
    productList
  }));
  await usersService.updateUserState(jid, 'main_menu');
}

async function notifyStockReplenished(productId) {
  try {
    const product = await productsService.getById(productId);
    if (!product || !product.is_active) return;

    const available = Number(product.stock) - Number(product.stock_reserved);
    if (available <= 0) return;

    const { rows: subscribers } = await db.query(
      `SELECT u.* FROM users u
       JOIN stock_alerts sa ON sa.user_id = u.id
       WHERE sa.product_id = $1 AND sa.is_active = TRUE`,
      [productId]
    );

    if (!subscribers.length) return;

    const sock = whatsapp.getSocket();
    if (!sock || whatsapp.getStatus() !== 'connected') return;

    const notifData = await messagesService.getMessage('module7_stock_notification');
    if (!notifData) return;

    for (const u of subscribers) {
      try {
        const ctx = buildContext(u, {
          productName: product.name,
          productEmoji: product.emoji || '',
          serviceName: product.name,
          stock: String(available),
          value: formatBRL(product.price)
        });
        const text = await variablesService.replaceVariables(notifData.text, ctx);
        const buttons = [
          { label: '🛒 Comprar Agora', type: 'reply', action_data: { callback: `view_service_${productId}` }, order_index: 0 },
          { label: '🏠 Menu Principal', type: 'reply', action_data: { callback: 'main_menu' }, order_index: 1 }
        ];
        await sender.sendMessageWithButtons(sock, u.whatsapp_jid, text, buttons);
      } catch (err) {
        console.error(`[module7] notify user ${u.id} error:`, err.message);
      }
    }
  } catch (err) {
    console.error('[module7] notifyStockReplenished error:', err.message);
  }
}

function registerHandlers() {
  router.registerButton('stock_alert', async (sock, jid, user) => {
    await showAlertCentral(sock, jid, user);
  });

  router.registerButton('module7_open_central', async (sock, jid, user) => {
    await showAlertCentral(sock, jid, user);
  });

  router.registerButton('alert_activate', async (sock, jid, user) => {
    await handleActivate(sock, jid, user);
  });

  router.registerButton('alert_deactivate', async (sock, jid, user) => {
    await handleDeactivate(sock, jid, user);
  });

  router.registerButton('alert_mark_all', async (sock, jid, user) => {
    await markAll(user.id, true);
    await showAlertCentral(sock, jid, user);
  });

  router.registerButton('alert_unmark_all', async (sock, jid, user) => {
    await markAll(user.id, false);
    await showAlertCentral(sock, jid, user);
  });

  router.registerButton('main_menu', async (sock, jid, user) => {
    await usersService.updateUserState(jid, 'main_menu');
    await module1.sendMessageKey(sock, jid, 'welcome', buildContext(user));
  });

  router.registerButtonPrefix('toggle_alert_', async (sock, jid, user, buttonId) => {
    const productId = parseInt(buttonId.replace('toggle_alert_', ''), 10);
    if (!Number.isFinite(productId)) return;
    await toggleMark(user.id, productId);
    await showAlertCentral(sock, jid, user);
  });

  router.registerPreMessage(async (sock, jid, user, msg) => {
    const text = (sender.extractText(msg) || '').trim();
    const match = text.match(/^\/toggle\s+(\d+)$/i);
    if (!match) return false;
    const productId = parseInt(match[1], 10);
    if (!Number.isFinite(productId)) return false;
    await toggleMark(user.id, productId);
    await showAlertCentral(sock, jid, user);
    return true;
  });
}

async function init() {
  const sql = fs.readFileSync(path.join(__dirname, '../database/migrations/007_stock_alerts.sql'), 'utf8');
  await db.query(sql);

  const seed = require('../database/seed-module7');
  await seed.run();

  registerHandlers();

  productsService.setStockReplenishHook(async (productId) => {
    await notifyStockReplenished(productId);
  });

  console.log('[module7] inicializado');
}

module.exports = { init, sendMessageKey, buildContext, notifyStockReplenished };
