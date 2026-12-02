import test from 'node:test';
import assert from 'node:assert/strict';
import { ALGORITHM, commitment, cryptoTie, select, verify } from './tie.mjs';

const id = 'story-001:2:1';
const reveal = '00'.repeat(32);
const counts = [{id:'a',votes:3},{id:'b',votes:3},{id:'c',votes:1}];
const commit = commitment(id, reveal);
const proof = select(id, reveal, ['b','a'], counts);
const packet = {id, commit, reveal, counts, proof, winner:proof.winner};

test('known vector and independent verification', () => {
  assert.equal(commit, 'cf33a2e57f6109e0f0bf092024ef8da476d8169d2e20250875c38e98505eaf97');
  assert.equal(proof.tallyHash, '500a84a276b6343ddfe318b1828b1c7a7b419bfd5a1392e66774123a7ca81e75');
  assert.deepEqual([proof.counter,proof.offset,proof.index,proof.winner], [0,0,1,'b']);
  assert.equal(proof.algorithm, ALGORITHM);
  assert.ok(verify(packet));
});
test('input order cannot change the result', () => {
  assert.deepEqual(select(id,reveal,['a','b'],[...counts].reverse()),proof);
});
test('altering commitment, reveal, round, tally, proof or winner invalidates proof', () => {
  for (const patch of [
    {commit:'11'.repeat(32)}, {reveal:'22'.repeat(32)}, {id:'another-round'},
    {counts:[{id:'a',votes:4},{id:'b',votes:3},{id:'c',votes:1}]},
    {counts:[{id:'a',votes:3},{id:'b',votes:3},{id:'c',votes:2}]},
    {proof:{...proof,index:1-proof.index}}, {proof:{...proof,tiedIds:['a','c']}},
    {proof:{...proof,algorithm:'other'}}, {winner:proof.winner==='a'?'b':'a'},
  ]) assert.equal(verify({...packet,...patch}),false);
});
test('invalid tally and non-top candidate lists are rejected', () => {
  assert.throws(()=>select(id,reveal,['a','c'],counts),{code:'BAD_TIE_LIST'});
  assert.throws(()=>select(id,reveal,['a','a'],counts),{code:'BAD_TIE_LIST'});
  assert.throws(()=>select(id,reveal,['a','b'],[{id:'a',votes:1},{id:'b',votes:1}]),{code:'NO_QUORUM'});
  assert.throws(()=>select(id,reveal,['a','b'],[{id:'a',votes:3},{id:'b',votes:2}]),{code:'NOT_A_TIE'});
  assert.throws(()=>select(id,reveal,['a','a'],[{id:'a',votes:3},{id:'a',votes:3}]),{code:'DUPLICATE_CANDIDATE'});
  assert.throws(()=>select(id,'x',['a','b'],counts),{code:'BAD_SECRET'});
});
test('CSPRNG commitments have 32-byte secrets and verify', () => {
  const a=cryptoTie.commit(id), b=cryptoTie.commit(id);
  assert.match(a.secret,/^[0-9a-f]{64}$/);
  assert.notEqual(a.secret,b.secret);
  assert.equal(a.commit,commitment(id,a.secret));
  const draw=cryptoTie.select(id,a.secret,['a','b'],counts);
  assert.ok(verify({id,commit:a.commit,reveal:a.secret,counts,proof:draw,winner:draw.winner}));
});
test('rejection sampling skips out-of-range bytes for 3-way ties', () => {
  const tally=[{id:'a',votes:2},{id:'b',votes:2},{id:'c',votes:2}];
  const seed='000000000000000000000000000000000000000000000000000000000000016e';
  const draw=select(id,seed,['a','b','c'],tally);
  assert.ok(draw.offset>0 || draw.counter>0);
  assert.ok(verify({id,commit:commitment(id,seed),reveal:seed,counts:tally,proof:draw,winner:draw.winner}));
});
