import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Protocol v1: UTF-8 fields prefixed with unsigned 32-bit big-endian lengths.
// Node-only adapter; never expose the unrevealed secret in a public projection.
export const ALGORITHM = 'ECHO-TIE-HMAC-SHA256-V1';
const DOMAIN = 'dsh-music/playground/tie/v1';
const hex32 = /^[0-9a-f]{64}$/;
const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function requireThat(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { code });
}
function encode(...fields) {
  return Buffer.concat(fields.map(field => {
    const value = Buffer.isBuffer(field) ? field : Buffer.from(field, 'utf8');
    const length = Buffer.alloc(4);
    length.writeUInt32BE(value.length);
    return Buffer.concat([length, value]);
  }));
}
function sha(data) { return createHash('sha256').update(data).digest('hex'); }
function roundId(id) {
  requireThat(typeof id === 'string' && id.length > 0 && id.length <= 256, 'BAD_ROUND');
  return id;
}
function secretBytes(secret) {
  requireThat(typeof secret === 'string' && hex32.test(secret), 'BAD_SECRET');
  return Buffer.from(secret, 'hex');
}
export function commitment(id, secret) {
  return sha(encode(DOMAIN, 'commit', roundId(id), secretBytes(secret)));
}
function snapshot(counts) {
  requireThat(Array.isArray(counts) && counts.length >= 2 && counts.length <= 10, 'BAD_TALLY');
  const normalized = counts.map(row => {
    requireThat(row && typeof row.id === 'string' && row.id.length > 0 && row.id.length <= 256 && Number.isSafeInteger(row.votes) && row.votes >= 0, 'BAD_TALLY_ROW');
    return { id: row.id, votes: row.votes };
  }).sort((a, b) => order(a.id, b.id));
  requireThat(new Set(normalized.map(row => row.id)).size === normalized.length, 'DUPLICATE_CANDIDATE');
  const total = normalized.reduce((n, row) => n + row.votes, 0);
  requireThat(Number.isSafeInteger(total) && total >= 5, 'NO_QUORUM');
  const max = Math.max(...normalized.map(row => row.votes));
  const ids = normalized.filter(row => row.votes === max).map(row => row.id);
  requireThat(ids.length >= 2, 'NOT_A_TIE');
  return { ids, hash: sha(encode(DOMAIN, 'tally', JSON.stringify(normalized))) };
}
export function select(id, secret, tiedIds, counts) {
  roundId(id);
  const key = secretBytes(secret);
  const { ids, hash } = snapshot(counts);
  requireThat(Array.isArray(tiedIds) && tiedIds.length === ids.length && [...tiedIds].sort(order).every((value, i) => value === ids[i]), 'BAD_TIE_LIST');
  const n = ids.length;
  const limit = 256 - (256 % n);
  // Rejection sampling: never map bytes >= limit to a candidate.
  for (let counter = 0; counter < 65536; counter++) {
    const bytes = createHmac('sha256', key).update(encode(DOMAIN, 'draw', id, JSON.stringify(ids), hash, String(counter))).digest();
    for (let offset = 0; offset < bytes.length; offset++) {
      if (bytes[offset] >= limit) continue;
      const index = bytes[offset] % n;
      return { algorithm: ALGORITHM, tallyHash: hash, tiedIds: ids, counter, offset, index, winner: ids[index] };
    }
  }
  throw new Error('TIE_REJECTION_LIMIT');
}
export function verify({ id, commit, reveal, counts, proof, winner }) {
  try {
    if (typeof commit !== 'string' || !hex32.test(commit)) return false;
    const actual = commitment(id, reveal);
    if (!timingSafeEqual(Buffer.from(commit, 'hex'), Buffer.from(actual, 'hex'))) return false;
    const expected = select(id, reveal, proof.tiedIds, counts);
    return expected.winner === winner && Object.keys(expected).length === Object.keys(proof).length && Object.entries(expected).every(([k, v]) => JSON.stringify(v) === JSON.stringify(proof[k]));
  } catch { return false; }
}
export const cryptoTie = Object.freeze({
  commit(id) {
    const secret = randomBytes(32).toString('hex');
    return { secret, commit: commitment(id, secret) };
  },
  select,
});
