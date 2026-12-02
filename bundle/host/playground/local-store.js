import * as fs from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { dispatch, publicView, verifyState, current, latest, copy } from './domain.js';
import { cryptoTie, commitment, verify } from './tie.js';

// Phase A only: one trusted local simulator, no network/authentication boundary.
// A private directory on a filesystem supporting atomic rename and directory fsync
// is required. A leftover lock after an abnormal exit requires operator recovery.
const FORMAT = 'dsh-music/playground-local/v1';
const MAX_BYTES = 16 * 1024 * 1024;
const MANUAL = new Set(['PUBLISH', 'CANCEL', 'DISQUALIFY', 'RESUME_RATING', 'PLAN_ENDING', 'EPILOGUE', 'SEAL_INCOMPLETE']);
const USER = new Set(['JOIN', 'RATE', 'NOMINATE', 'VOTE']);
const hash = s => createHash('sha256').update(s).digest('hex');
function requireThat(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { code });
}
function validate(record) {
  requireThat(record && record.state?.schemaVersion === 1 && Number.isSafeInteger(record.clock) && Number.isSafeInteger(record.state.lastNow) && record.clock >= record.state.lastNow && Number.isSafeInteger(record.state.revision) && record.state.revision >= 0, 'INVALID_SNAPSHOT');
  verifyState(record.state);
  for (const r of record.state.rounds) {
    requireThat(commitment(r.id, r.tieSecret) === r.tieCommit, 'INVALID_COMMITMENT');
    if (r.tally?.tie) requireThat(verify({ id: r.id, commit: r.tieCommit, reveal: r.tally.reveal, counts: r.tally.counts, proof: r.tally.tie, winner: r.winner }), 'INVALID_TIE_PROOF');
    if (r.tally?.reveal) requireThat(r.tally.reveal === r.tieSecret, 'INVALID_REVEAL');
  }
}
function pack(record) {
  validate(record);
  const payload = JSON.stringify(record);
  const bytes = Buffer.from(JSON.stringify({ format: FORMAT, sha256: hash(payload), payload }) + '\n');
  requireThat(bytes.length <= MAX_BYTES, 'SNAPSHOT_TOO_LARGE');
  return bytes;
}
function read(io, path) {
  const info = io.lstatSync(path);
  requireThat(info.isFile() && !info.isSymbolicLink() && info.size <= MAX_BYTES, 'INVALID_SNAPSHOT_FILE');
  const envelope = JSON.parse(io.readFileSync(path, 'utf8'));
  requireThat(envelope?.format === FORMAT && typeof envelope.payload === 'string' && hash(envelope.payload) === envelope.sha256, 'CORRUPT_SNAPSHOT');
  const record = JSON.parse(envelope.payload);
  validate(record);
  return record;
}
function syncDirectory(io, directory) {
  const fd = io.openSync(directory, 'r');
  try { io.fsyncSync(fd); } finally { io.closeSync(fd); }
}
function write(io, directory, path, record, onUncertain) {
  const bytes = pack(record);
  const tmp = join(directory, '.state-' + randomBytes(12).toString('hex') + '.tmp');
  let fd, renamed = false;
  try {
    fd = io.openSync(tmp, 'wx', 0o600);
    io.writeFileSync(fd, bytes);
    io.fsyncSync(fd);
    io.closeSync(fd); fd = undefined;
    io.renameSync(tmp, path); renamed = true;
    syncDirectory(io, directory);
  } catch (error) {
    if (renamed) {
      onUncertain();
      throw Object.assign(new Error('COMMIT_UNCERTAIN', { cause: error }), { code: 'COMMIT_UNCERTAIN' });
    }
    throw error;
  } finally {
    if (fd !== undefined) try { io.closeSync(fd); } catch {}
    if (!renamed) try { io.unlinkSync(tmp); } catch {}
  }
}
function nextJob(state) {
  if (!['ACTIVE', 'WARNING'].includes(state.story.status)) return null;
  const r = current(state), c = latest(state);
  if (r?.status === 'NOMINATING') return { type: 'CLOSE_NOMINATIONS', at: r.nominationClose, id: r.id };
  if (r?.status === 'VOTING') return { type: 'TALLY', at: r.voteClose, id: r.id };
  if (r?.status === 'WRITING') return { type: 'EXPIRE_WRITING', at: r.writeDeadline, id: r.id };
  if (!c.result && c.ratingClose !== null) return { type: 'CLOSE_RATING', at: c.ratingClose, id: c.no };
  if (state.story.nextOpenAt !== null) return { type: 'OPEN', at: state.story.nextOpenAt, id: c.no };
  return null;
}

export function openLocalStore({ directory, initialState, io = fs }) {
  const dir = resolve(directory), path = join(dir, 'state.json'), lock = join(dir, '.writer.lock');
  io.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { io.mkdirSync(lock, { mode: 0o700 }); } catch (error) {
    if (error.code === 'EEXIST') throw Object.assign(new Error('STORE_LOCKED'), { code: 'STORE_LOCKED' });
    throw error;
  }
  let record, closed = false, uncertain = false;
  const poison = () => { uncertain = true; };
  const guard = () => { requireThat(!closed && !uncertain, closed ? 'STORE_CLOSED' : 'REOPEN_REQUIRED'); };
  const persist = next => { write(io, dir, path, next, poison); record = next; };
  try {
    let exists = true;
    try { io.lstatSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; exists = false; }
    if (exists) record = read(io, path);
    else {
      requireThat(initialState, 'STORE_NOT_INITIALIZED');
      persist({ clock: initialState.lastNow, state: copy(initialState) });
    }
  } catch (error) {
    io.rmdirSync(lock);
    throw error;
  }
  function apply(command) {
    guard();
    const outcome = dispatch(record.state, command, record.clock, cryptoTie);
    if (!outcome.replayed) persist({ clock: record.clock, state: outcome.state });
    return { result: copy(outcome.result), replayed: outcome.replayed, revision: record.state.revision };
  }
  return Object.freeze({
    view(actor) { guard(); return { ...publicView(record.state, actor), simulated: true, clock: record.clock }; },
    send(command) { guard(); requireThat(command && USER.has(command.type) && command.actor !== '@operator', 'USER_COMMAND_REQUIRED'); return apply(command); },
    operator(command) { guard(); requireThat(command && MANUAL.has(command.type), 'MANUAL_COMMAND_REQUIRED'); return apply({ ...command, actor: '@operator' }); },
    // Simulation visits exact deadlines in order; it never pretends a real scheduler
    // was online during downtime, and never invents approved chapters or votes.
    advanceTo(target) {
      guard(); requireThat(Number.isSafeInteger(target) && target >= record.clock, 'CLOCK_REVERSED');
      let state = record.state; const events = [];
      for (;;) {
        const job = nextJob(state);
        if (!job || job.at > target) break;
        requireThat(job.at >= record.clock && events.length < 128, 'ADVANCE_LIMIT_OR_STALE_DEADLINE');
        const key = 'sim:' + hash(JSON.stringify(job));
        const outcome = dispatch(state, { actor: '@operator', key, type: job.type }, job.at, cryptoTie);
        requireThat(!outcome.replayed, 'SCHEDULER_NO_PROGRESS');
        state = outcome.state; events.push({ type: job.type, at: job.at, result: copy(outcome.result) });
      }
      if (target !== record.clock || state !== record.state) persist({ clock: target, state });
      return { events, clock: record.clock, revision: record.state.revision };
    },
    close() { if (!closed) { io.rmdirSync(lock); closed = true; } },
  });
}
