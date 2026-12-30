// src/services/verification.js
function normalize(j) {
  return String(j || '').replace(/@.*$/, '').replace(/:\d+$/, '');
}

function collectTargets(...jids) {
  const set = new Set();
  for (const j of jids) {
    const n = normalize(j);
    if (n) set.add(n);
  }
  return set;
}

async function isUserInGroup(sock, groupJid, userJid, userPhone) {
  try {
    if (!sock || !groupJid) return false;
    const metadata = await sock.groupMetadata(groupJid);
    if (!metadata || !Array.isArray(metadata.participants)) return false;

    const targets = collectTargets(userJid, userPhone);
    if (targets.size === 0) return false;

    return metadata.participants.some((p) => {
      const candidates = [p.id, p.phoneNumber, p.lid, p.jid].filter(Boolean);
      return candidates.some((c) => targets.has(normalize(c)));
    });
  } catch (err) {
    console.error('[verification] group check error:', err.message);
    return false;
  }
}

async function isUserInChannel(sock, channelJid, userJid, userPhone) {
  try {
    if (!sock || !channelJid) return false;

    if (channelJid.endsWith('@g.us')) {
      return await isUserInGroup(sock, channelJid, userJid, userPhone);
    }

    const targets = collectTargets(userJid, userPhone);

    let metadata = null;
    try {
      metadata = await sock.newsletterMetadata('JID', channelJid);
    } catch (e1) {
      try {
        metadata = await sock.newsletterMetadata('invite', channelJid);
      } catch (e2) {
        console.error('[verification] newsletter metadata error:', e2.message);
      }
    }

    if (metadata && Array.isArray(metadata.subscribers)) {
      return metadata.subscribers.some((s) => {
        const candidates = typeof s === 'string'
          ? [s]
          : [s.id, s.jid, s.phoneNumber].filter(Boolean);
        return candidates.some((c) => targets.has(normalize(c)));
      });
    }

    return true;
  } catch (err) {
    console.error('[verification] channel check error:', err.message);
    return false;
  }
}

module.exports = { isUserInGroup, isUserInChannel };
