// src/services/productRecovery.js
const whatsapp = require('../whatsapp/connection');
const db = require('../database');
const messagesService = require('./messages');

let timer = null;
let running = false;
let module3Ref = null;

function setModule3(m) { module3Ref = m; }

function formatBRL(v) { return Number(v).toFixed(2).replace('.', ','); }

async function tick() {
  if (running) return;
  running = true;
  try {
    const minMin = parseInt((await messagesService.getSetting('product_recovery_min_minutes')) || '10', 10);
    const maxMin = parseInt((await messagesService.getSetting('product_recovery_max_minutes')) || '25', 10);

    const { rows: users } = await db.query(
      `SELECT * FROM users
       WHERE last_viewed_product_id IS NOT NULL
         AND recovery_sent = FALSE
         AND last_viewed_product_at <= NOW() - ($1 || ' minutes')::interval
         AND last_viewed_product_at >= NOW() - ($2 || ' minutes')::interval
       LIMIT 50`,
      [String(minMin), String(maxMin)]
    );

    for (const user of users) {
      try {
        const { rows: prodRows } = await db.query('SELECT * FROM products WHERE id = $1', [user.last_viewed_product_id]);
        const product = prodRows[0];
        if (!product) {
          await db.query('UPDATE users SET recovery_sent = TRUE WHERE id = $1', [user.id]);
          continue;
        }

        const sock = whatsapp.getSocket();
        if (!sock || whatsapp.getStatus() !== 'connected') continue;
        if (!module3Ref) continue;

        const available = product.stock - product.stock_reserved;
        if (available <= 0) {
          await db.query('UPDATE users SET recovery_sent = TRUE WHERE id = $1', [user.id]);
          continue;
        }

        await module3Ref.sendMessageKey(sock, user.whatsapp_jid, 'module3_recovery', {
          userName: user.push_name || '',
          phoneNumber: (user.whatsapp_jid || '').replace(/@.*$/, ''),
          serviceName: product.name,
          value: formatBRL(product.price),
          stock: String(available),
          productEmoji: product.emoji || ''
        });

        await db.query('UPDATE users SET recovery_sent = TRUE WHERE id = $1', [user.id]);
      } catch (err) {
        console.error(`[recovery] error user ${user.id}:`, err.message);
      }
    }
  } catch (err) {
    console.error('[recovery] tick error:', err.message);
  } finally {
    running = false;
  }
}

function start() {
  if (timer) return;
  console.log('[recovery] iniciado');
  timer = setInterval(tick, 2 * 60 * 1000);
  setTimeout(tick, 30 * 1000);
}

function stop() {
  if (timer) { clearInterval(timer); timer = null; }
}

module.exports = { start, stop, setModule3 };
