// src/whatsapp/sender.js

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

function buildNativeFlowButtons(buttons) {
  const list = [];
  for (const btn of buttons) {
    const a = btn.action_data || {};
    if (btn.type === 'reply') {
      list.push({
        type: 'quick_reply',
        id: a.callback || btn.label,
        text: btn.label
      });
    } else if (btn.type === 'link' && a.url) {
      list.push({
        type: 'cta_url',
        text: btn.label,
        url: a.url
      });
    } else if (btn.type === 'copy') {
      list.push({
        type: 'cta_copy',
        text: btn.label,
        copy_code: a.copy || ''
      });
    } else if (btn.type === 'flow' || btn.type === 'list') {
      list.push({
        type: 'quick_reply',
        id: a.callback || `action_${btn.order_index}`,
        text: btn.label
      });
    }
  }
  return list;
}

async function sendMessageWithButtons(sock, jid, text, buttons) {
  const nativeButtons = buildNativeFlowButtons(buttons || []);

  if (nativeButtons.length > 0) {
    try {
      return await sock.sendMessage(jid, {
        interactive: {
          body: text,
          footer: 'Selecione uma opção',
          nativeFlow: {
            buttons: nativeButtons
          }
        }
      });
    } catch (err) {
      console.error('[sender] interactive error:', err.message);
    }
  }

  return await sock.sendMessage(jid, { text });
}

module.exports = { sendMessageWithButtons, extractText, getSelectedButtonId };
