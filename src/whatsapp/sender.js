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

function buildNativeButtons(buttons) {
  const list = [];
  for (const btn of buttons) {
    const a = btn.action_data || {};
    if (btn.type === 'reply') {
      list.push({
        buttonId: a.callback || btn.label,
        buttonText: { displayText: btn.label },
        type: 1
      });
    } else if (btn.type === 'link' && a.url) {
      list.push({
        buttonId: `url_${a.url}`,
        buttonText: { displayText: btn.label },
        type: 1
      });
    } else if (btn.type === 'copy') {
      list.push({
        buttonId: `copy_${a.copy || ''}`,
        buttonText: { displayText: btn.label },
        type: 1
      });
    } else if (btn.type === 'flow' || btn.type === 'list') {
      list.push({
        buttonId: a.callback || `action_${btn.order_index}`,
        buttonText: { displayText: btn.label },
        type: 1
      });
    }
  }
  return list;
}

function buildInteractiveButtons(buttons) {
  const list = [];
  for (const btn of buttons) {
    const a = btn.action_data || {};
    switch (btn.type) {
      case 'reply':
        list.push({
          name: 'quick_reply',
          buttonParamsJson: JSON.stringify({
            display_text: btn.label,
            id: a.callback || btn.label
          })
        });
        break;
      case 'link':
        if (a.url) {
          list.push({
            name: 'cta_url',
            buttonParamsJson: JSON.stringify({
              display_text: btn.label,
              url: a.url,
              merchant_url: a.url
            })
          });
        }
        break;
      case 'copy':
        list.push({
          name: 'cta_copy',
          buttonParamsJson: JSON.stringify({
            display_text: btn.label,
            copy_code: a.copy || ''
          })
        });
        break;
      case 'flow':
        if (a.flow_id) {
          list.push({
            name: 'flow',
            buttonParamsJson: JSON.stringify({
              flow_message_version: '3',
              flow_token: a.flow_token || 'unused',
              flow_id: a.flow_id,
              flow_cta: btn.label,
              flow_action: a.flow_action || 'navigate',
              flow_action_payload: a.flow_action_payload || {}
            })
          });
        } else {
          list.push({
            name: 'quick_reply',
            buttonParamsJson: JSON.stringify({
              display_text: btn.label,
              id: a.callback || `flow_${btn.order_index}`
            })
          });
        }
        break;
      case 'list':
        if (Array.isArray(a.sections) && a.sections.length) {
          list.push({
            name: 'single_select',
            buttonParamsJson: JSON.stringify({
              title: btn.label,
              sections: a.sections
            })
          });
        }
        break;
    }
  }
  return list;
}

async function sendMessageWithButtons(sock, jid, text, buttons) {
  const list = buttons || [];
  const interactive = buildInteractiveButtons(list);

  if (interactive.length > 0) {
    try {
      return await sock.sendMessage(jid, {
        text,
        footer: 'Selecione uma opção',
        interactiveButtons: interactive
      });
    } catch (err) {
      console.error('[sender] interactive error:', err.message);
    }
  }

  const native = buildNativeButtons(list);
  if (native.length > 0) {
    try {
      return await sock.sendMessage(jid, {
        text,
        footer: 'Selecione uma opção',
        buttons: native,
        headerType: 1,
        viewOnce: true
      });
    } catch (err) {
      console.error('[sender] native buttons error:', err.message);
    }
  }

  return await sock.sendMessage(jid, { text });
}

module.exports = { sendMessageWithButtons, extractText, getSelectedButtonId };
