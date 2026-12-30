// src/whatsapp/sender.js
const { sendButtons } = require('gifted-btns');

function extractText(msg) {
  if (!msg || !msg.message) return '';
  const m = msg.message;
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.buttonsResponseMessage?.selectedButtonId ||
    m.listResponseMessage?.singleSelectReply?.selectedRowId ||
    m.templateButtonReplyMessage?.selectedId ||
    ''
  );
}

function getSelectedButtonId(msg) {
  if (!msg || !msg.message) return null;
  const m = msg.message;

  if (m.buttonsResponseMessage?.selectedButtonId) return m.buttonsResponseMessage.selectedButtonId;
  if (m.listResponseMessage?.singleSelectReply?.selectedRowId) return m.listResponseMessage.singleSelectReply.selectedRowId;
  if (m.templateButtonReplyMessage?.selectedId) return m.templateButtonReplyMessage.selectedId;

  if (m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
    try {
      const params = JSON.parse(m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
      return params.id || params.selected_id || params.flow_token || null;
    } catch (e) {
      return null;
    }
  }

  return null;
}

function buildGiftedButtons(buttons) {
  const list = [];
  for (const btn of buttons) {
    const a = btn.action_data || {};
    if (btn.type === 'reply') {
      list.push({
        id: a.callback || btn.label,
        text: btn.label
      });
    } else if (btn.type === 'link') {
      const url = String(a.url || '').trim();
      if (/^https?:\/\//i.test(url)) {
        list.push({
          name: 'cta_url',
          buttonParamsJson: JSON.stringify({
            display_text: btn.label,
            url: url,
            merchant_url: url
          })
        });
      } else {
        list.push({
          id: a.callback || `link_missing_${btn.order_index}`,
          text: btn.label
        });
      }
    } else if (btn.type === 'copy') {
      list.push({
        name: 'cta_copy',
        buttonParamsJson: JSON.stringify({
          display_text: btn.label,
          copy_code: a.copy || ''
        })
      });
    } else if (btn.type === 'flow' || btn.type === 'list') {
      list.push({
        id: a.callback || `action_${btn.order_index}`,
        text: btn.label
      });
    }
  }
  return list;
}

async function sendMessageWithButtons(sock, jid, text, buttons) {
  const list = buttons || [];
  const gifted = buildGiftedButtons(list);

  if (gifted.length > 0) {
    try {
      return await sendButtons(sock, jid, {
        text: text,
        footer: 'Selecione uma opção',
        buttons: gifted
      });
    } catch (err) {
      console.error('[sender] gifted-btns error:', err.message);
    }
  }

  return await sock.sendMessage(jid, { text });
}

module.exports = { sendMessageWithButtons, extractText, getSelectedButtonId };
