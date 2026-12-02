// Real PostgreSQL tally integration; Node crypto is an independent proof oracle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { commitment, select, verify } from '../../bundle/host/playground/tie.js';
const exec=promisify(execFile);
if(process.env.PLAYGROUND_DB_TEST!=='1'||process.env.PGDATABASE!=='playground_test'||process.env.PGHOST!=='127.0.0.1')throw Error('Disposable loopback test DB only');
const sql=async(q)=>(await exec('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-c',"SET search_path=playground,pg_catalog; SET statement_timeout='20s'; "+q],{timeout:30000,maxBuffer:1024*1024})).stdout.trim();
const lit=s=>"'"+String(s).replaceAll("'","''")+"'";
const uuid=s=>lit(s)+'::uuid';
const j=v=>lit(JSON.stringify(v))+'::jsonb';
const reject=async(q,code)=>assert.rejects(sql(q),e=>e.stderr?.includes('ERROR:  '+code));
const secret='01'.repeat(32);
const balance=u=>sql('SELECT available||\':\'||held FROM wallets WHERE user_id='+uuid(u));
const tally=(f,verdicts=f.verdicts,reveal=secret)=>'SELECT finalize_tally('+uuid(f.round)+",'worker-test',"+j(verdicts)+','+lit(reveal)+')';
const freeze=f=>'SELECT freeze_ballots('+uuid(f.round)+')';
const expire=async f=>sql(`UPDATE rounds SET nomination_open_at=t-interval '150 minutes',nomination_close_at=t-interval '120 minutes',vote_open_at=t-interval '120 minutes',vote_close_at=t FROM (SELECT clock_timestamp()-interval '1 second' t) q WHERE id=${uuid(f.round)}`);
async function fixture(tag,choices,nCandidates=3){
 const prefix='b2b-'+tag+'-';
 const ids=JSON.parse(await sql(`SELECT jsonb_build_object('round',md5(${lit(prefix+'round')})::uuid,'story',md5(${lit(prefix+'story')})::uuid,'users',(SELECT jsonb_agg(md5(${lit(prefix+'u')}||i)::uuid ORDER BY i) FROM generate_series(1,7)i))`));
 const {round,story,users}=ids;
 await sql(`INSERT INTO users(id,auth_provider,auth_subject,public_alias,eligible_at,status) SELECT md5(${lit(prefix+'u')}||i)::uuid,'fixture',${lit(prefix)}||i,'Tally fixture',clock_timestamp()-interval '1 day','ACTIVE' FROM generate_series(1,7)i;
 INSERT INTO songs(id,mb_recording_id,title,artist,verified_at,approved) SELECT md5(${lit(prefix+'s')}||i)::uuid,md5(${lit(prefix+'r')}||i)::uuid,'Tally fixture song','Fixture',clock_timestamp(),true FROM generate_series(1,${nCandidates})i;
 INSERT INTO stories(id,slug,title,status) VALUES(${uuid(story)},${lit(prefix)},'Fixture story','ACTIVE');
 SELECT initialize_wallet(id) FROM users WHERE auth_subject LIKE ${lit(prefix+'%')};
 SELECT join_story(id,${uuid(story)},'join',1) FROM users WHERE auth_subject LIKE ${lit(prefix+'%')};
 INSERT INTO rounds(id,story_id,target_chapter,attempt,status,nomination_open_at,nomination_close_at,vote_open_at,vote_close_at,tie_commit)
 SELECT ${uuid(round)},${uuid(story)},2,1,'NOMINATING',t,t+interval '30 minutes',t+interval '30 minutes',t+interval '150 minutes',${lit(commitment(round,secret))} FROM (SELECT clock_timestamp()-interval '1 minute' t) q;
 ${users.slice(0,nCandidates).map((u,i)=>"SELECT nominate("+uuid(u)+","+uuid(round)+",'nom',md5("+lit(prefix+'s'+(i+1))+")::uuid,'fixture',1);").join('\n')}
 UPDATE rounds SET status='VOTING',nomination_open_at=t-interval '30 minutes',nomination_close_at=t,vote_open_at=t,vote_close_at=t+interval '2 hours' FROM (SELECT clock_timestamp()-interval '1 minute' t) q WHERE id=${uuid(round)};`);
 const candidates=JSON.parse(await sql('SELECT jsonb_agg(id ORDER BY slot_no) FROM candidates WHERE round_id='+uuid(round)));
 const verdicts={};
 for(let i=0;i<choices.length;i++){let u=users[i],candidateId=candidates[choices[i]];await sql('SELECT vote('+uuid(u)+','+uuid(round)+",'vote',"+uuid(candidateId)+')');verdicts[u]={valid:true,revision:'1',candidateId};}
 return {...ids,candidates,verdicts};
}
test('B2b authoritative tally with independent crypto verification',async t=>{
 await t.test('deadline, complete and revision-bound review, commitment, and rollback',async()=>{
  const f=await fixture('guard',[0,0,1,1,2]);
  await reject(freeze(f),'VOTE_NOT_DUE');await reject(tally(f),'VOTE_NOT_DUE');
  await expire(f);assert.equal(JSON.parse(await sql(freeze(f))).status,'TALLYING');
  await reject(tally(f,{}),'INCOMPLETE_VOTE_REVIEW');
  const stale=structuredClone(f.verdicts);stale[f.users[0]].revision='2';await reject(tally(f,stale),'STALE_VOTE_REVIEW');
  await reject(tally(f,f.verdicts,'02'.repeat(32)),'BAD_TIE_COMMIT');
  await sql("CREATE FUNCTION b2b_fail_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.kind='WINNER_LOCKED' THEN RAISE EXCEPTION 'B2B_TEST_FAILURE'; END IF; RETURN NEW; END $$; CREATE TRIGGER b2b_fail_outbox BEFORE INSERT ON outbox FOR EACH ROW EXECUTE FUNCTION b2b_fail_outbox()");
  try{await reject(tally(f),'B2B_TEST_FAILURE')}finally{await sql('DROP TRIGGER b2b_fail_outbox ON outbox; DROP FUNCTION b2b_fail_outbox()')}
  assert.equal(await sql('SELECT status FROM rounds WHERE id='+uuid(f.round)),'TALLYING');
  assert.equal(await sql('SELECT count(*) FROM round_tallies WHERE round_id='+uuid(f.round)),'0');
  assert.equal(await balance(f.users[0]),'8:12');
  const results=(await Promise.all(Array.from({length:8},()=>sql(tally(f))))).map(JSON.parse);
  for(const r of results)assert.deepEqual(r,results[0]);
  const r=results[0];assert.equal(r.validVotes,5);assert.equal(r.status,'WINNER_LOCKED');
  assert.ok(verify({id:f.round,commit:commitment(f.round,secret),reveal:r.reveal,counts:r.counts,proof:r.proof,winner:r.winner}));
  assert.equal(await balance(f.users[0]),'9:12');
  await reject(tally(f,stale),'TALLY_CONFLICT');
  await reject("UPDATE round_tallies SET operator_ref='tamper' WHERE round_id="+uuid(f.round),'APPEND_ONLY');
  assert.equal(await sql("SELECT count(*) FROM outbox WHERE event_key='tally:"+f.round+"'"),'1');
  // Cancellation after locking cannot reclassify ballots in a second reward pass.
  await reject('SELECT cancel_round('+uuid(f.round)+",'worker-test','fixture timeout',"+j(stale)+')','TALLY_REVIEW_CONFLICT');
  const cancelled=JSON.parse(await sql('SELECT cancel_round('+uuid(f.round)+",'worker-test','fixture timeout',"+j(f.verdicts)+')'));
  assert.equal(cancelled.refunded,3);assert.equal(await balance(f.users[0]),'21:0');
 });
 await t.test('three-way tie and invalid ballot never counted or rewarded',async()=>{
  const f=await fixture('triple',[0,0,1,1,2,2,0]);
  f.verdicts[f.users[6]].valid=false;f.verdicts[f.users[6]].reason='fixture rejected';
  await expire(f);const r=JSON.parse(await sql(tally(f)));
  assert.equal(r.validVotes,6);assert.equal(r.invalidVotes,1);assert.equal(r.proof.tiedIds.length,3);
  assert.deepEqual(r.proof,select(f.round,secret,r.proof.tiedIds,r.counts));
  assert.equal(await balance(f.users[6]),'20:0');
 });
 await t.test('unique winner does not use tie draw',async()=>{
  const f=await fixture('unique',[0,0,0,1,2]);await expire(f);const r=JSON.parse(await sql(tally(f)));
  assert.equal(r.winner,f.candidates[0]);assert.equal(r.proof,null);assert.equal(r.validVotes,5);
 });
 await t.test('under quorum cancels, reveals and releases once, without selecting winner',async()=>{
  const f=await fixture('low',[0,0,1,1]);await expire(f);const r=JSON.parse(await sql(tally(f)));
  assert.equal(r.status,'CANCELLED');assert.equal(r.winner,null);assert.equal(r.proof,null);assert.equal(r.validVotes,4);
  assert.equal(r.reveal,secret);assert.equal(await balance(f.users[0]),'21:0');
  assert.deepEqual(JSON.parse(await sql(tally(f))),r);
  assert.equal(await sql("SELECT count(*) FROM wallet_ledger WHERE kind='RELEASE' AND source_id IN (SELECT id FROM candidates WHERE round_id="+uuid(f.round)+")"),'3');
 });
 await t.test('ledger reconciles after all tally scenarios',async()=>{
  assert.equal(await sql('SELECT count(*) FROM wallets w JOIN (SELECT user_id,sum(delta_available) a,sum(delta_held) h FROM wallet_ledger GROUP BY user_id) l USING(user_id) WHERE w.available<>l.a OR w.held<>l.h'),'0');
 });
});
