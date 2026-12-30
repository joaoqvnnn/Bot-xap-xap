// src/router.js
const messageHandlers = [];
const buttonHandlers = [];
const buttonPrefixHandlers = [];
const preMessageHandlers = [];
const postVerifyHooks = [];

function registerMessage(state, handler) {
  messageHandlers.push({ state, handler });
}

function registerButton(buttonId, handler) {
  buttonHandlers.push({ buttonId, handler });
}

function registerButtonPrefix(prefix, handler) {
  buttonPrefixHandlers.push({ prefix, handler });
}

function registerPreMessage(handler) {
  preMessageHandlers.push(handler);
}

function registerPostVerifyHook(handler) {
  postVerifyHooks.push(handler);
}

async function runPreMessageHandlers(sock, jid, user, msg) {
  for (const h of preMessageHandlers) {
    try {
      const handled = await h(sock, jid, user, msg);
      if (handled) return true;
    } catch (err) {
      console.error('[router] preMessage handler error:', err.message);
    }
  }
  return false;
}

async function runPostVerifyHooks(sock, jid, user) {
  for (const h of postVerifyHooks) {
    try {
      await h(sock, jid, user);
    } catch (err) {
      console.error('[router] postVerify hook error:', err.message);
    }
  }
}

async function routeMessage(sock, jid, user, msg) {
  for (const h of messageHandlers) {
    if (user.current_state === h.state) {
      try {
        const handled = await h.handler(sock, jid, user, msg);
        if (handled) return true;
      } catch (err) {
        console.error(`[router] message handler error (state=${h.state}):`, err.message);
      }
    }
  }
  return false;
}

async function routeButton(sock, jid, user, buttonId) {
  for (const h of buttonHandlers) {
    if (h.buttonId === buttonId) {
      try {
        await h.handler(sock, jid, user, buttonId);
        return true;
      } catch (err) {
        console.error(`[router] button handler error (id=${h.buttonId}):`, err.message);
      }
    }
  }
  for (const h of buttonPrefixHandlers) {
    if (buttonId && buttonId.startsWith(h.prefix)) {
      try {
        await h.handler(sock, jid, user, buttonId);
        return true;
      } catch (err) {
        console.error(`[router] prefix button handler error (prefix=${h.prefix}):`, err.message);
      }
    }
  }
  return false;
}

module.exports = {
  registerMessage,
  registerButton,
  registerButtonPrefix,
  registerPreMessage,
  registerPostVerifyHook,
  routeMessage,
  routeButton,
  runPreMessageHandlers,
  runPostVerifyHooks
};
