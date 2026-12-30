// src/telegram/admin.js
const TelegramBot = require('node-telegram-bot-api');
const config = require('../config/env');
const db = require('../database');
const messagesService = require('../services/messages');
const productsService = require('../services/products');

let bot = null;
let whatsapp = null;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatPairingCode(code) {
  const raw = String(code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (raw.length === 8) return `${raw.slice(0, 4)}-${raw.slice(4)}`;
  return raw;
}

function init(whatsappModule) {
  whatsapp = whatsappModule;

  if (!config.telegramBotToken) {
    console.warn('[telegram] TELEGRAM_BOT_TOKEN ausente, painel admin desativado.');
    return;
  }

  bot = new TelegramBot(config.telegramBotToken, { polling: true });
  const adminId = config.telegramAdminChatId;

  if (!adminId) {
    console.warn('[telegram] TELEGRAM_ADMIN_CHAT_ID ausente.');
    bot.on('message', async (msg) => {
      console.log(`[telegram] chat_id=${msg.chat.id}`);
      try {
        await bot.sendMessage(
          msg.chat.id,
          `Seu chat ID é: ${msg.chat.id}\n\nAdicione no .env: TELEGRAM_ADMIN_CHAT_ID=${msg.chat.id}`
        );
      } catch {}
    });
    return;
  }

  const isAdmin = (msg) => String(msg.chat.id) === String(adminId);

  bot.onText(/\/start/, async (msg) => {
    if (!isAdmin(msg)) return;
    const status = escapeHtml(whatsapp.getStatus());
    await bot.sendMessage(
      adminId,
      `🤖 <b>Bot Admin</b>\n\nStatus WhatsApp: <b>${status}</b>\n\nComandos:\n` +
        `<code>/connect</code> - Conectar WhatsApp (usa PAIR_PHONE)\n` +
        `<code>/connect &lt;numero&gt;</code> - Parear com número específico\n` +
        `<code>/pair &lt;numero&gt;</code> - Gerar código de pareamento\n` +
        `<code>/status</code> - Ver status\n` +
        `<code>/logout</code> - Desconectar WhatsApp\n` +
        `<code>/setgrupo &lt;link ou JID&gt;</code> - Configurar grupo\n` +
        `<code>/setcanal &lt;link ou JID&gt;</code> - Configurar canal\n` +
        `<code>/setflow &lt;services|recovery|credentials|code&gt; &lt;flow_id&gt;</code> - Configurar Flow ID\n` +
        `<code>/settings</code> - Listar configurações\n` +
        `<code>/set_setting &lt;chave&gt; &lt;valor&gt;</code> - Atualizar configuração\n` +
        `<code>/messages</code> - Listar mensagens cadastradas\n` +
        `<code>/edit_message &lt;chave&gt; &lt;texto&gt;</code> - Editar mensagem (use \\n para quebra de linha)\n` +
        `<code>/products</code> - Listar produtos\n` +
        `<code>/add_product nome|preco|estoque|emoji|url|categoria</code>\n` +
        `<code>/edit_product id|campo|valor</code>\n` +
        `<code>/delete_product id</code>`,
      { parse_mode: 'HTML' }
    );
  });

  bot.onText(/\/status/, async (msg) => {
    if (!isAdmin(msg)) return;
    await bot.sendMessage(
      adminId,
      `Status WhatsApp: <b>${escapeHtml(whatsapp.getStatus())}</b>`,
      { parse_mode: 'HTML' }
    );
  });

  async function startPairing(numberArg) {
    const digits = String(numberArg || config.pairPhone || '').replace(/[^\d]/g, '');
    if (!digits || digits.length < 10) {
      await bot.sendMessage(
        adminId,
        '❌ Informe o número no formato internacional (só dígitos).\nExemplo:\n<code>/connect 5544999564227</code>',
        { parse_mode: 'HTML' }
      );
      return;
    }

    if (whatsapp.getStatus() === 'connected') {
      await bot.sendMessage(
        adminId,
        '✅ WhatsApp já está conectado. Use <code>/logout</code> antes de parear novamente.',
        { parse_mode: 'HTML' }
      );
      return;
    }

    await bot.sendMessage(
      adminId,
      `🔄 Iniciando pareamento para <b>${escapeHtml(digits)}</b>...\n⏳ Aguarde o código...`,
      { parse_mode: 'HTML' }
    );

    try {
      await whatsapp.requestPairing(digits);
    } catch (err) {
      await bot.sendMessage(
        adminId,
        `❌ Erro: <code>${escapeHtml(err.message)}</code>`,
        { parse_mode: 'HTML' }
      );
    }
  }

  bot.onText(/^\/connect(?:\s+([\d+\s-]+))?$/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    await startPairing(match && match[1]);
  });

  bot.onText(/^\/pair(?:\s+([\d+\s-]+))?$/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    await startPairing(match && match[1]);
  });

  bot.onText(/^\/(logout|desconectar)$/, async (msg) => {
    if (!isAdmin(msg)) return;
    const sock = whatsapp.getSocket();
    if (sock) {
      try {
        await sock.logout();
        await bot.sendMessage(adminId, '✅ Desconectado. Use /connect para parear novamente.');
      } catch (err) {
        await bot.sendMessage(adminId, `❌ Erro: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
      }
    } else {
      await bot.sendMessage(adminId, '⚠️ Não conectado.');
    }
  });

  bot.onText(/^\/setgrupo(?:\s+(.+))?$/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    const arg = (match && match[1] ? match[1] : '').trim();
    if (!arg) {
      await bot.sendMessage(adminId, 'Uso: <code>/setgrupo &lt;link do grupo ou JID&gt;</code>', { parse_mode: 'HTML' });
      return;
    }
    const sock = whatsapp.getSocket();
    if (!sock || whatsapp.getStatus() !== 'connected') {
      await bot.sendMessage(adminId, '❌ WhatsApp não está conectado.');
      return;
    }
    try {
      let jid = arg;
      let savedUrl = null;
      const linkMatch = arg.match(/(https?:\/\/)?chat\.whatsapp\.com\/([A-Za-z0-9]+)/);
      if (linkMatch) {
        const code = linkMatch[2];
        const info = await sock.groupGetInviteInfo(code);
        if (!info || !info.id) throw new Error('Não foi possível resolver o link do grupo.');
        jid = info.id;
        savedUrl = arg.startsWith('http') ? arg : `https://chat.whatsapp.com/${code}`;
      }
      if (!jid.endsWith('@g.us')) throw new Error('JID inválido. Precisa terminar com @g.us');
      await messagesService.setSetting('group_jid', jid);
      if (savedUrl) {
        await messagesService.setSetting('group_url', savedUrl);
      }
      await bot.sendMessage(
        adminId,
        `✅ Grupo configurado!\n<code>${escapeHtml(jid)}</code>` +
          (savedUrl ? `\n🔗 <code>${escapeHtml(savedUrl)}</code>` : ''),
        { parse_mode: 'HTML' }
      );
    } catch (err) {
      await bot.sendMessage(
        adminId,
        `❌ Erro: <code>${escapeHtml(err.message)}</code>`,
        { parse_mode: 'HTML' }
      );
    }
  });

  bot.onText(/^\/setcanal(?:\s+(.+))?$/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    const arg = (match && match[1] ? match[1] : '').trim();
    if (!arg) {
      await bot.sendMessage(adminId, 'Uso: <code>/setcanal &lt;link do canal ou JID&gt;</code>', { parse_mode: 'HTML' });
      return;
    }
    const sock = whatsapp.getSocket();
    if (!sock || whatsapp.getStatus() !== 'connected') {
      await bot.sendMessage(adminId, '❌ WhatsApp não está conectado.');
      return;
    }
    try {
      let jid = arg;
      let savedUrl = null;
      const linkMatch = arg.match(/(https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9]+)/);
      if (linkMatch) {
        const code = linkMatch[2];
        const meta = await sock.newsletterMetadata('invite', code);
        if (!meta || !meta.id) throw new Error('Não foi possível resolver o link do canal.');
        jid = meta.id;
        savedUrl = arg.startsWith('http') ? arg : `https://whatsapp.com/channel/${code}`;
      }
      if (!jid.endsWith('@newsletter')) throw new Error('JID inválido. Precisa terminar com @newsletter');
      await messagesService.setSetting('channel_jid', jid);
      if (savedUrl) {
        await messagesService.setSetting('channel_url', savedUrl);
      }
      await bot.sendMessage(
        adminId,
        `✅ Canal configurado!\n<code>${escapeHtml(jid)}</code>` +
          (savedUrl ? `\n🔗 <code>${escapeHtml(savedUrl)}</code>` : ''),
        { parse_mode: 'HTML' }
      );
    } catch (err) {
      await bot.sendMessage(
        adminId,
        `❌ Erro: <code>${escapeHtml(err.message)}</code>`,
        { parse_mode: 'HTML' }
      );
    }
  });

  bot.onText(/^\/setflow\s+(\S+)\s+(\S+)$/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    const type = match[1].toLowerCase();
    const flowId = match[2].trim();
    const map = {
      services: 'flow_services_id',
      recovery: 'flow_recovery_id',
      credentials: 'flow_credentials_id',
      code: 'flow_code_id'
    };
    const key = map[type];
    if (!key) {
      await bot.sendMessage(adminId, '❌ Tipo inválido. Use: services, recovery, credentials ou code.');
      return;
    }
    await messagesService.setSetting(key, flowId);
    await bot.sendMessage(
      adminId,
      `✅ <code>${escapeHtml(key)}</code> = <code>${escapeHtml(flowId)}</code>`,
      { parse_mode: 'HTML' }
    );
  });

  bot.onText(/\/settings/, async (msg) => {
    if (!isAdmin(msg)) return;
    const { rows } = await db.query('SELECT key, value FROM settings ORDER BY key ASC');
    const text = rows.length
      ? rows.map((r) => `• <code>${escapeHtml(r.key)}</code> = ${escapeHtml(r.value)}`).join('\n')
      : '(vazio)';
    await bot.sendMessage(adminId, `⚙️ <b>Configurações</b>\n\n${text}`, { parse_mode: 'HTML' });
  });

  bot.onText(/\/set_setting (\S+) ([\s\S]+)/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    const key = match[1];
    const value = match[2].trim();
    await messagesService.setSetting(key, value);
    await bot.sendMessage(
      adminId,
      `✅ setting <code>${escapeHtml(key)}</code> atualizado.`,
      { parse_mode: 'HTML' }
    );
  });

  bot.onText(/\/messages/, async (msg) => {
    if (!isAdmin(msg)) return;
    const { rows } = await db.query('SELECT key FROM messages ORDER BY key ASC');
    const text = rows.length
      ? rows.map((r) => `• <code>${escapeHtml(r.key)}</code>`).join('\n')
      : '(vazio)';
    await bot.sendMessage(adminId, `📝 <b>Mensagens</b>\n\n${text}`, { parse_mode: 'HTML' });
  });

  bot.onText(/\/edit_message (\S+) ([\s\S]+)/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    const key = match[1];
    const text = match[2].replace(/\\n/g, '\n');
    const { rowCount } = await db.query(
      'UPDATE messages SET text = $1, updated_at = NOW() WHERE key = $2',
      [text, key]
    );
    if (rowCount === 0) {
      await bot.sendMessage(adminId, `⚠️ Mensagem '${escapeHtml(key)}' não encontrada.`, { parse_mode: 'HTML' });
    } else {
      await bot.sendMessage(adminId, `✅ Mensagem '${escapeHtml(key)}' atualizada.`, { parse_mode: 'HTML' });
    }
  });

  bot.onText(/\/products/, async (msg) => {
    if (!isAdmin(msg)) return;
    const products = await productsService.getAllActive();
    if (!products.length) {
      await bot.sendMessage(adminId, 'Nenhum produto cadastrado.');
      return;
    }
    const lines = products.map((p) => {
      const available = Number(p.stock) - Number(p.stock_reserved);
      const price = Number(p.price).toFixed(2).replace('.', ',');
      return (
        `#${p.id} • ${escapeHtml(p.emoji || '')} <b>${escapeHtml(p.name)}</b>\n` +
        `  R$ ${price} | Estoque: ${available}\n` +
        `  ${escapeHtml(p.activation_url || '-')}`
      );
    });
    await bot.sendMessage(adminId, `📦 <b>Produtos</b>\n\n${lines.join('\n\n')}`, { parse_mode: 'HTML' });
  });

  bot.onText(/\/add_product (.+)/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    const parts = match[1].split('|').map((s) => s.trim());
    if (parts.length < 3) {
      await bot.sendMessage(adminId, '❌ Formato: /add_product nome|preco|estoque|emoji|url|categoria');
      return;
    }
    const [name, priceStr, stockStr, emoji, url, category] = parts;
    const price = parseFloat(priceStr.replace(',', '.'));
    const stock = parseInt(stockStr, 10);
    if (!Number.isFinite(price) || !Number.isFinite(stock)) {
      await bot.sendMessage(adminId, '❌ Preço ou estoque inválido.');
      return;
    }
    try {
      const prod = await productsService.create({
        name,
        emoji: emoji || null,
        price,
        stock,
        description: null,
        activation_url: url || null,
        category: category || null
      });
      await bot.sendMessage(
        adminId,
        `✅ Produto #${prod.id} <b>${escapeHtml(prod.name)}</b> criado.`,
        { parse_mode: 'HTML' }
      );
    } catch (err) {
      await bot.sendMessage(adminId, `❌ Erro: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
    }
  });

  bot.onText(/\/edit_product (\d+)\|([^|]+)\|(.+)/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    const id = parseInt(match[1], 10);
    const field = match[2].trim();
    const value = match[3].trim();
    const allowed = ['name', 'emoji', 'price', 'stock', 'description', 'activation_url', 'category', 'is_active'];
    if (!allowed.includes(field)) {
      await bot.sendMessage(adminId, `❌ Campo inválido. Permitidos: ${allowed.join(', ')}`);
      return;
    }
    let parsed = value;
    if (field === 'price') parsed = parseFloat(value.replace(',', '.'));
    if (field === 'stock') parsed = parseInt(value, 10);
    if (field === 'is_active') parsed = value.toLowerCase() === 'true' || value === '1';
    try {
      const prod = await productsService.update(id, { [field]: parsed });
      if (!prod) {
        await bot.sendMessage(adminId, `⚠️ Produto #${id} não encontrado.`);
      } else {
        await bot.sendMessage(adminId, `✅ Produto #${id} atualizado (${escapeHtml(field)}).`, { parse_mode: 'HTML' });
      }
    } catch (err) {
      await bot.sendMessage(adminId, `❌ Erro: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
    }
  });

  bot.onText(/\/delete_product (\d+)/, async (msg, match) => {
    if (!isAdmin(msg)) return;
    const id = parseInt(match[1], 10);
    try {
      await productsService.remove(id);
      await bot.sendMessage(adminId, `✅ Produto #${id} desativado.`);
    } catch (err) {
      await bot.sendMessage(adminId, `❌ Erro: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
    }
  });

  whatsapp.setQRCallback(async (qrString, qrDataUrl) => {
    try {
      const base64 = qrDataUrl.replace(/^data:image\/png;base64,/, '');
      const buffer = Buffer.from(base64, 'base64');
      await bot.sendPhoto(adminId, buffer, {
        caption: '📱 Escaneie o QR Code para conectar o WhatsApp.'
      });
    } catch (err) {
      console.error('[telegram] QR image error:', err.message);
      try { await bot.sendMessage(adminId, `📱 QR Code:\n\n${qrString}`); } catch {}
    }
  });

  whatsapp.setPairingCallback(async (code, phone, event, errorMsg) => {
    try {
      if (event === 'code' && code) {
        const formatted = formatPairingCode(code);
        await bot.sendMessage(
          adminId,
          `🔑 <b>Código de pareamento:</b> <code>${escapeHtml(formatted)}</code>\n\n` +
            `📱 Abra o <b>WhatsApp</b> → <b>Dispositivos Conectados</b> → <b>Conectar com número de telefone</b>.\n` +
            `Digite o código acima no seu celular.\n\n` +
            `📞 Número: <b>${escapeHtml(phone)}</b>\n` +
            `⏳ Você tem <b>5 minutos</b> para concluir a conexão.`,
          { parse_mode: 'HTML' }
        );
      } else if (event === 'timeout') {
        await bot.sendMessage(
          adminId,
          `⌛ <b>Tempo esgotado (5 min).</b>\n\nO pareamento foi encerrado.\nUse <code>/connect ${escapeHtml(phone || '<numero>')}</code> para gerar um novo código.`,
          { parse_mode: 'HTML' }
        );
      } else if (event === 'error') {
        await bot.sendMessage(
          adminId,
          `❌ <b>Falha no pareamento:</b>\n<code>${escapeHtml(errorMsg || 'erro desconhecido')}</code>\n\nUse <code>/connect ${escapeHtml(phone || '<numero>')}</code> para tentar novamente.`,
          { parse_mode: 'HTML' }
        );
      }
    } catch (err) {
      console.error('[telegram] pairing callback error:', err.message);
    }
  });

  whatsapp.setConnectionCallback(async ({ status }) => {
    try {
      if (status === 'connected') await bot.sendMessage(adminId, '✅ WhatsApp conectado!');
      else if (status === 'disconnected') await bot.sendMessage(adminId, '⚠️ WhatsApp desconectado.');
    } catch {}
  });

  console.log('[telegram] painel admin pronto');
}

module.exports = { init };
