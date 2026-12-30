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

function getNativeFlowParams(msg) {
  if (!msg || !msg.message) return null;
  const m = msg.message;
  const paramsJson = m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson;
  if (!paramsJson) return null;
  try {
    return JSON.parse(paramsJson);
  } catch (e) {
    return null;
  }
}

function getSelectedButtonId(msg) {
  if (!msg || !msg.message) return null;
  const m = msg.message;

  if (m.buttonsResponseMessage?.selectedButtonId) return m.buttonsResponseMessage.selectedButtonId;
  if (m.listResponseMessage?.singleSelectReply?.selectedRowId) return m.listResponseMessage.singleSelectReply.selectedRowId;
  if (m.templateButtonReplyMessage?.selectedId) return m.templateButtonReplyMessage.selectedId;

  const params = getNativeFlowParams(msg);
  if (params) {
    return params.id || params.selected_id || params.flow_token || params.action || null;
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
    } else if (btn.type === 'flow') {
      if (a.flow_id) {
        list.push({
          name: 'flow',
          buttonParamsJson: JSON.stringify({
            flow_message_version: '3',
            flow_token: a.flow_token || `flow_${btn.order_index}_${Date.now()}`,
            flow_id: a.flow_id,
            flow_cta: btn.label,
            flow_action: a.flow_action || 'navigate',
            flow_action_payload: a.flow_action_payload || {}
          })
        });
      } else if (a.callback) {
        list.push({
          id: a.callback,
          text: btn.label
        });
      }
    } else if (btn.type === 'list') {
      if (Array.isArray(a.sections) && a.sections.length) {
        list.push({
          name: 'single_select',
          buttonParamsJson: JSON.stringify({
            title: a.title || btn.label,
            sections: a.sections
          })
        });
      } else if (a.callback) {
        list.push({
          id: a.callback,
          text: btn.label
        });
      }
    }
  }
  return list;
}

async function sendMessageWithButtons(sock, jid, text, buttons) {
  const list = buttons || [];
  const gifted = buildGiftedButtons(list);

  if (gifted.length > 0) {
    const chunks = [];
    for (let i = 0; i < gifted.length; i += 3) {
      chunks.push(gifted.slice(i, i + 3));
    }

    if (chunks.length === 1) {
      try {
        return await sendButtons(sock, jid, {
          text: text,
          footer: 'Selecione uma opção',
          buttons: chunks[0]
        });
      } catch (err) {
        console.error('[sender] gifted-btns error:', err.message);
      }
    } else {
      try {
        await sendButtons(sock, jid, {
          text: text,
          footer: 'Selecione uma opção',
          buttons: chunks[0]
        });
        for (let c = 1; c < chunks.length; c++) {
          await sendButtons(sock, jid, {
            text: 'Mais opções:',
            footer: 'Selecione uma opção',
            buttons: chunks[c]
          });
        }
        return;
      } catch (err) {
        console.error('[sender] gifted-btns multi error:', err.message);
      }
    }
  }

  return await sock.sendMessage(jid, { text });
}

module.exports = {
  sendMessageWithButtons,
  extractText,
  getSelectedButtonId,
  getNativeFlowParams
};
