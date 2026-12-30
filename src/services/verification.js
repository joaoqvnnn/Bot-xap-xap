// src/services/verification.js
function normalize(j) {
  return (j || '').replace(/@.*$/, '').replace(/:\d+$/, '');
}

async function isUserInGroup(sock, groupJid, userJid) {
  try {
    if (!sock || !groupJid) return false;
    const metadata = await sock.groupMetadata(groupJid);
    if (!metadata || !Array.isArray(metadata.participants)) return false;

    const target = normalize(userJid);
    return metadata.participants.some((p) => {
      const pid = normalize(p.id);
      const pphone = normalize(p.phoneNumber || '');
      return pid === target || (pphone && pphone === target);
    });
  } catch (err) {
    console.error('[verification] group check error:', err.message);
    return false;
  }
}

async function isUserInChannel(sock, channelJid, userJid) {
  try {
    if (!sock || !channelJid) return false;
    const target = normalize(userJid);

    let metadata = null;
    try {
      metadata = await sock.newsletterMetadata(channelJid, 'FULL');
    } catch (e1) {
      try {
        metadata = await sock.newsletterMetadata(channelJid);
      } catch (e2) {
        console.error('[verification] newsletter metadata error:', e2.message);
        return false;
      }
    }

    if (metadata && Array.isArray(metadata.subscribers)) {
      return metadata.subscribers.some((s) => {
        const sid = typeof s === 'string' ? normalize(s) : normalize(s.id || s.jid || '');
        return sid === target;
      });
    }

    return false;
  } catch (err) {
    console.error('[verification] channel check error:', err.message);
    return false;
  }
}

module.exports = { isUserInGroup, isUserInChannel };
