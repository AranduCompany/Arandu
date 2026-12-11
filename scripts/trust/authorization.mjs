// Verification only. The private signing key must never be available to agents.
import { createPublicKey, verify } from 'node:crypto';

// Bootstrap is deliberately disabled until an owner-controlled public key is
// reviewed and installed through an independently authorized transition.
export const CRITICAL_AUTHORIZERS = Object.freeze([]);

export function verifyCriticalAuthorization({ repositoryId, pr, headSha, policySha, signatures, authorizers = CRITICAL_AUTHORIZERS }) {
  if (repositoryId !== 1262323860 || !Number.isSafeInteger(pr) || pr < 1 ||
      !/^[a-f0-9]{40}$/.test(headSha || '') || !/^[a-f0-9]{40}$/.test(policySha || '') ||
      !Array.isArray(signatures) || !Array.isArray(authorizers)) return false;
  const message = Buffer.from(`arandu-critical-v1\n${repositoryId}\n${pr}\n${headSha}\n${policySha}\n`, 'utf8');
  return signatures.some(item => {
    if (!item || typeof item.keyId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(item.keyId) ||
        typeof item.signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(item.signature)) return false;
    const key = authorizers.find(entry => entry.keyId === item.keyId && entry.userId === 199529264);
    if (!key || typeof key.publicKey !== 'string') return false;
    try {
      const publicKey = createPublicKey(key.publicKey);
      const signature = Buffer.from(item.signature, 'base64url');
      return publicKey.asymmetricKeyType === 'ed25519' && signature.length === 64 &&
        signature.toString('base64url') === item.signature && verify(null, message, publicKey, signature);
    } catch { return false; }
  });
}
