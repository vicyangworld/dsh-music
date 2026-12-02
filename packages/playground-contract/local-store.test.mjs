import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createState, C } from './domain.mjs';
import { commitment, verify } from './tie.mjs';
import { openLocalStore } from './local-store.mjs';

const start = Date.parse('2026-12-01T13:00:00Z');
const open = start + 21 * 3600000;
const users = Array.from({length: 12}, (_, i) => 'u'+i);
const song = i => ({id:'fixture-'+i,title:'Fixture '+i,artist:'Simulation',verified:true});
const fixture = () => createState({seedSong:song(0),seedBody:'Fixture only.',users,publishedAt:start});
function environment(t) {
  const directory = fs.mkdtempSync(join(tmpdir(), 'playground-local-'));
  let store;
  t.after(() => { try { store?.close(); } finally { fs.rmSync(directory,{recursive:true,force:true}); } });
  return {directory, get store(){return store;}, open(options={}){store=openLocalStore({directory,...options});return store;}, close(){store.close();}};
}
function prepare(store) {
  for (const actor of users) store.send({actor,key:'join',type:'JOIN'});
  for (const actor of users.slice(0,5)) store.send({actor,key:'rating',type:'RATE',chapter:1,score2:16});
  const a=store.advanceTo(open);
  assert.deepEqual(a.events.map(e=>e.type),['CLOSE_RATING','OPEN']);
  return store.view('u0').round;
}
function nominate(store, round, i) {
  return store.send({actor:users[i],key:'nominate',type:'NOMINATE',round:round.id,song:song(i+1),reason:'Fixture'}).result.candidateId;
}

test('real domain + crypto: restart in nomination, voting and writing; publish once', t => {
  const e=environment(t); let s=e.open({initialState:fixture()});
  const r=prepare(s), a=nominate(s,r,0), b=nominate(s,r,1), c=nominate(s,r,2);
  const commit=s.view('u0').round.tieCommit;
  assert.equal(s.view('u0').round.tally,null); assert.equal(s.view('u0').wallet.held,12);
  assert.equal('tieSecret' in s.view('u0').round,false);
  e.close(); s=e.open(); assert.equal(s.view('u0').round.tieCommit,commit);
  const repeat={actor:'u0',key:'nominate',type:'NOMINATE',round:r.id,song:song(1),reason:'Fixture'};
  assert.equal(s.send(repeat).replayed,true); assert.equal(s.view('u0').wallet.held,12);
  s.advanceTo(r.voteOpen);
  for(let i=0;i<5;i++) s.send({actor:users[i],key:'vote',type:'VOTE',round:r.id,candidateId:[a,a,b,b,c][i]});
  assert.equal(s.view('u0').round.tally,null); e.close(); s=e.open();
  s.advanceTo(r.voteClose); const settled=s.view('u0').round;
  assert.ok([a,b].includes(settled.winner)); assert.ok(verify({id:r.id,commit,reveal:settled.tally.reveal,counts:settled.tally.counts,proof:settled.tally.tie,winner:settled.winner}));
  e.close(); s=e.open(); assert.deepEqual(s.view('u0').round,settled);
  const publish={type:'PUBLISH',key:'publish',approved:true,title:'Chapter 2',body:'Manually approved fixture.'};
  s.operator(publish); e.close(); s=e.open();
  assert.equal(s.operator(publish).replayed,true);
  const v=s.view('u0'); assert.equal(v.chapters.length,2); assert.equal(v.playlist.length,2); assert.equal(v.wallet.held,0);
  assert.equal(v.ledger.filter(x=>x.kind==='SETTLE').length,1);
});

test('snapshot corruption refuses initialization rather than resetting Echo', t=>{
  const e=environment(t), s=e.open({initialState:fixture()}); s.send({actor:'u0',key:'join',type:'JOIN'}); e.close();
  const p=join(e.directory,'state.json'), envelope=JSON.parse(fs.readFileSync(p,'utf8')); envelope.payload=envelope.payload.replace('Fixture only.','Changed.');fs.writeFileSync(p,JSON.stringify(envelope));
  assert.throws(()=>e.open({initialState:fixture()}),{code:'CORRUPT_SNAPSHOT'});
  assert.equal(fs.existsSync(join(e.directory,'.writer.lock')),false);
});

test('single writer, missing state and command separation', t=>{
  const e=environment(t);assert.throws(()=>e.open(),{code:'STORE_NOT_INITIALIZED'});
  const s=e.open({initialState:fixture()});
  assert.throws(()=>openLocalStore({directory:e.directory}),{code:'STORE_LOCKED'});
  assert.throws(()=>s.send({actor:'@operator',key:'x',type:'JOIN'}),{code:'USER_COMMAND_REQUIRED'});
  assert.throws(()=>s.operator({key:'x',type:'OPEN'}),{code:'MANUAL_COMMAND_REQUIRED'});
  assert.throws(()=>s.advanceTo(start-1),{code:'CLOCK_REVERSED'});
  e.close(); assert.throws(()=>s.view('u0'),{code:'STORE_CLOSED'});
});

test('failure before rename leaves state unchanged; retry settles once', t=>{
  const e=environment(t); let fail=false; const io={...fs,renameSync(...args){if(fail)throw new Error('fixture rename failure');return fs.renameSync(...args);}};
  let s=e.open({initialState:fixture(),io});const cmd={actor:'u0',key:'join',type:'JOIN'};
  fail=true;assert.throws(()=>s.send(cmd),/fixture rename failure/);assert.equal(s.view('u0').wallet.available,25);
  assert.equal(fs.readdirSync(e.directory).filter(x=>x.endsWith('.tmp')).length,0);
  e.close();s=e.open();assert.equal(s.view('u0').wallet.available,25);assert.equal(s.send(cmd).replayed,false);assert.equal(s.view('u0').wallet.available,20);
});

test('failure after rename is uncertain; fail closed, reopen and replay', t=>{
  const e=environment(t);let fail=false;const io={...fs,fsyncSync(fd){if(fail && fs.fstatSync(fd).isDirectory())throw new Error('fixture fsync failure');return fs.fsyncSync(fd);}};
  let s=e.open({initialState:fixture(),io});const cmd={actor:'u0',key:'join',type:'JOIN'};
  fail=true;assert.throws(()=>s.send(cmd),{code:'COMMIT_UNCERTAIN'});assert.throws(()=>s.view('u0'),{code:'REOPEN_REQUIRED'});
  e.close();s=e.open();assert.equal(s.view('u0').wallet.available,20);assert.equal(s.send(cmd).replayed,true);assert.equal(s.view('u0').ledger.filter(x=>x.kind==='JOIN').length,1);
});

test('simulated clock persists independently; low sample extends then pauses', t=>{
  const e=environment(t);let s=e.open({initialState:fixture()});
  s.advanceTo(start+123);e.close();s=e.open();assert.equal(s.view('u0').clock,start+123);
  const result=s.advanceTo(open+86400000);assert.deepEqual(result.events.map(x=>x.result.status),['EXTENDED','PAUSED']);
  assert.equal(s.view('u0').story.status,'PAUSED');assert.equal(s.view('u0').story.grade,null);
});

test('no automatic novel generation; writing deadline releases all holds',t=>{
  const e=environment(t),s=e.open({initialState:fixture()});const r=prepare(s),a=nominate(s,r,0);
  s.advanceTo(r.voteOpen);for(const actor of users.slice(0,5))s.send({actor,key:'vote',type:'VOTE',round:r.id,candidateId:a});
  s.advanceTo(r.voteClose);assert.equal(s.view('u0').round.status,'WRITING');
  s.advanceTo(r.voteClose+C.writeMs);const v=s.view('u0');assert.equal(v.round.status,'CANCELLED');assert.equal(v.wallet.held,0);assert.equal(v.chapters.length,1);
});
