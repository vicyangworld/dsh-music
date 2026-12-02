// Native PostgreSQL integration tests. No mock locks or paid service.
// Requires a disposable database migrated with 001_core.sql.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec=promisify(execFile);
if(process.env.PLAYGROUND_DB_TEST!=='1'||process.env.PGDATABASE!=='playground_test'||process.env.PGHOST!=='127.0.0.1')throw Error('Disposable loopback test DB only');
const sql=async(q)=>{
 const {stdout}=await exec('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-c',"SET search_path=playground,pg_catalog; SET statement_timeout='20s'; "+q],{timeout:30000,maxBuffer:1024*1024});
 return stdout.trim();
};
const U=i=>"md5('user-"+i+"')::uuid", S=i=>"md5('song-"+i+"')::uuid";
const STORY="md5('story')::uuid", ROUND="md5('round')::uuid";
const reject=async(q,code)=>assert.rejects(sql(q),e=>e.stderr?.includes('ERROR:  '+code));
const nominee=(i,k='nom-'+i,s=i,reason='inspiration')=>"SELECT nominate("+U(i)+","+ROUND+",'"+k+"',"+S(s)+",'"+reason+"',1)";
test('real PostgreSQL join, nomination and vote transactions',async(t)=>{
 await t.test('initialize 100 independent eligible accounts, canonical songs and memberships',async()=>{
  await sql(`
   INSERT INTO users(id,auth_provider,auth_subject,public_alias,eligible_at,status)
   SELECT md5('user-'||i)::uuid,'fixture','subject-'||i,'User '||i,clock_timestamp()-interval '1 day','ACTIVE' FROM generate_series(1,100) i;
   INSERT INTO songs(id,mb_recording_id,title,artist,verified_at,approved)
   SELECT md5('song-'||i)::uuid,md5('recording-'||i)::uuid,'Song '||i,'Test artist',clock_timestamp(),true FROM generate_series(1,100) i;
   INSERT INTO stories(id,slug,title,status) VALUES(${STORY},'test','Test story','ACTIVE');
   SELECT initialize_wallet(id) FROM users;
   SELECT initialize_wallet(id) FROM users;
   SELECT join_story(id,${STORY},'join-1',1) FROM users;
   INSERT INTO rounds(id,story_id,target_chapter,attempt,status,nomination_open_at,nomination_close_at,vote_open_at,vote_close_at,tie_commit)
   SELECT ${ROUND},${STORY},2,1,'NOMINATING',t,t+interval '30 minutes',t+interval '30 minutes',t+interval '150 minutes',repeat('a',64)
   FROM (SELECT clock_timestamp()-interval '1 minute' AS t) q;
  `);
  assert.equal(await sql("SELECT count(*) FROM wallets WHERE available=20 AND held=0"),'100');
  assert.equal(await sql("SELECT count(*) FROM wallet_ledger WHERE kind='INIT'"),'100');
  assert.equal(await sql("SELECT count(*) FROM wallet_ledger WHERE kind='JOIN'"),'100');
  const a=await sql("SELECT join_story("+U(1)+","+STORY+",'join-1',1)");
  assert.equal(JSON.parse(a).wallet.available,20);
  await reject("SELECT join_story("+U(1)+","+STORY+",'join-1',2)",'IDEMPOTENCY_CONFLICT');
 });
 let winners=[];
 await t.test('100 independent SQL requests, at most 24 concurrent connections, exactly 10 accepted',async()=>{
  let next=1;const failures=[];
  await Promise.all(Array.from({length:24},async()=>{while(next<=100){const i=next++;try{
   const result=JSON.parse(await sql(nominee(i)));winners.push({i,result});
  }catch(e){failures.push(e.stderr||String(e));}}}));
  assert.equal(winners.length,10);assert.equal(failures.length,90);
  assert.ok(failures.every(e=>e.includes('ERROR:  ROUND_FULL')),failures.slice(0,3).join('\n'));
  assert.equal(await sql("SELECT count(*) FROM candidates"),'10');
  assert.equal(await sql("SELECT slots_used FROM rounds"),'10');
  assert.equal(await sql("SELECT count(*) FROM wallet_ledger WHERE kind='HOLD'"),'10');
  assert.equal(await sql("SELECT count(*) FROM wallets WHERE available=8 AND held=12"),'10');
  assert.equal(await sql("SELECT count(*) FROM wallets WHERE available=20 AND held=0"),'90');
  assert.equal(await sql("SELECT count(*) FROM outbox"),'10');
  assert.deepEqual(winners.map(x=>x.result.slotNo).sort((a,b)=>a-b),Array.from({length:10},(_,i)=>i+1));
 });
 await t.test('same key replay after full; changed payload rejected; immutable ledger; ledger replay',async()=>{
  const {i,result}=winners[0];
  assert.deepEqual(JSON.parse(await sql(nominee(i))),result);
  await reject(nominee(i,'nom-'+i,i,'different'),'IDEMPOTENCY_CONFLICT');
  await reject("UPDATE wallet_ledger SET delta_available=0 WHERE kind='HOLD'",'APPEND_ONLY');
  assert.equal(await sql(`SELECT count(*) FROM wallets w JOIN
   (SELECT user_id,sum(delta_available) a,sum(delta_held) h FROM wallet_ledger GROUP BY user_id) l USING(user_id)
   WHERE w.available<>l.a OR w.held<>l.h`),'0');
 });
 await t.test('one ballot per identity; revision and audit; no live aggregate; replay after deadline',async()=>{
  await sql(`UPDATE rounds SET status='VOTING',nomination_open_at=t-interval '30 minutes',nomination_close_at=t,vote_open_at=t,vote_close_at=t+interval '2 hours' FROM (SELECT clock_timestamp()-interval '1 minute' AS t) q WHERE id=${ROUND}`);
  const a=winners[0].result.candidateId,b=winners[1].result.candidateId;
  const cmd=(k,c)=>"SELECT vote("+U(1)+","+ROUND+",'"+k+"','"+c+"'::uuid)";
  const r1=JSON.parse(await sql(cmd('v1',a)));assert.deepEqual(r1,{candidateId:a,revision:1});
  const r2=JSON.parse(await sql(cmd('v2',b)));assert.deepEqual(r2,{candidateId:b,revision:2});
  assert.equal(await sql('SELECT count(*) FROM votes'),'1');
  assert.equal(await sql('SELECT count(*) FROM vote_audit'),'2');
  await reject(cmd('v2',a),'IDEMPOTENCY_CONFLICT');
  await sql("UPDATE rounds SET status='TALLYING' WHERE id="+ROUND);
  assert.deepEqual(JSON.parse(await sql(cmd('v2',b))),r2);
  await reject(cmd('v3',a),'WINDOW_CLOSED');
 });
 await t.test('expired DB clock, eligibility, cross-round ballot and rollback on outbox failure',async()=>{
  const i=Array.from({length:100},(_,j)=>j+1).find(j=>!winners.some(w=>w.i===j));
  const story2="md5('story-2')::uuid",round2="md5('round-2')::uuid";
  const nominate2="SELECT nominate("+U(i)+","+round2+",'nom-2',"+S(i)+",'inspiration',1)";
  await sql(`
   INSERT INTO stories(id,slug,title,status) VALUES(${story2},'test-2','Second test story','ACTIVE');
   SELECT join_story(${U(i)},${story2},'join-2',1);
   INSERT INTO rounds(id,story_id,target_chapter,attempt,status,nomination_open_at,nomination_close_at,vote_open_at,vote_close_at,tie_commit)
   SELECT ${round2},${story2},2,1,'NOMINATING',t,t+interval '30 minutes',t+interval '30 minutes',t+interval '150 minutes',repeat('b',64)
   FROM (SELECT clock_timestamp()-interval '31 minutes' AS t) q;
  `);
  await reject(nominate2,'WINDOW_CLOSED');
  await sql(`UPDATE rounds SET nomination_open_at=t,nomination_close_at=t+interval '30 minutes',vote_open_at=t+interval '30 minutes',vote_close_at=t+interval '150 minutes' FROM (SELECT clock_timestamp()-interval '1 minute' AS t) q WHERE id=${round2}`);
  await sql("UPDATE users SET status='SUSPENDED' WHERE id="+U(i));
  await reject(nominate2,'NOT_ELIGIBLE');
  await sql("UPDATE users SET status='ACTIVE' WHERE id="+U(i));
  await sql(`CREATE FUNCTION fail_outbox_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'TEST_OUTBOX_FAILURE'; END $$;
   CREATE TRIGGER fail_outbox_fixture BEFORE INSERT ON outbox FOR EACH ROW EXECUTE FUNCTION fail_outbox_fixture();`);
  try { await reject(nominate2,'TEST_OUTBOX_FAILURE'); }
  finally { await sql("DROP TRIGGER fail_outbox_fixture ON outbox; DROP FUNCTION fail_outbox_fixture()"); }
  assert.equal(await sql("SELECT count(*) FROM candidates WHERE round_id="+round2),'0');
  assert.equal(await sql("SELECT slots_used FROM rounds WHERE id="+round2),'0');
  assert.equal(await sql("SELECT available||':'||held FROM wallets WHERE user_id="+U(i)),'15:0');
  const a=JSON.parse(await sql(nominate2));assert.equal(a.slotNo,1);assert.equal(a.wallet.held,12);
  await sql(`UPDATE rounds SET status='VOTING',nomination_open_at=t-interval '30 minutes',nomination_close_at=t,vote_open_at=t,vote_close_at=t+interval '2 hours' FROM (SELECT clock_timestamp()-interval '1 minute' AS t) q WHERE id=${round2}`);
  await reject("SELECT vote("+U(i)+","+round2+",'cross-round','"+winners[0].result.candidateId+"'::uuid)",'INVALID_CANDIDATE');
  assert.equal(await sql("SELECT count(*) FROM votes WHERE round_id="+round2),'0');
 });

});
