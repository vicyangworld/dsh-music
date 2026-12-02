// B2 acceptance tests: real PostgreSQL, no mocked locking.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec=promisify(execFile);
if(process.env.PLAYGROUND_DB_TEST!=='1'||process.env.PGDATABASE!=='playground_test'||process.env.PGHOST!=='127.0.0.1')throw Error('Disposable loopback test DB only');
const sql=async(q)=>(await exec('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-c',"SET search_path=playground,pg_catalog; SET statement_timeout='20s'; "+q],{timeout:30000,maxBuffer:1024*1024})).stdout.trim();
const id=(s)=>"md5('b2-"+s+"')::uuid";
const u=i=>id('u'+i), song=i=>id('song'+i), story=id('story'), round=id('round');
const reject=async(q,code)=>assert.rejects(sql(q),e=>e.stderr?.includes('ERROR:  '+code));
const balance=i=>sql("SELECT available||':'||held FROM wallets WHERE user_id="+u(i));
const grant=(i,kind,source,at)=>"SELECT grant_daily_echo("+u(i)+",'"+kind+"',"+id(source)+",'"+at+"'::timestamptz)";
const j=v=>"'"+JSON.stringify(v).replaceAll("'","''")+"'::jsonb";
test('B2 rewards and cancellation on native PostgreSQL',async(t)=>{
 await t.test('fixture: independent identities and nominations',async()=>{
  await sql(`INSERT INTO users(id,auth_provider,auth_subject,public_alias,eligible_at,status)
    SELECT md5('b2-u'||i)::uuid,'fixture','b2-subject-'||i,'B2 User '||i,clock_timestamp()-interval '100 days','ACTIVE' FROM generate_series(1,5) i;
    INSERT INTO songs(id,mb_recording_id,title,artist,verified_at,approved)
    SELECT md5('b2-song'||i)::uuid,md5('b2-recording'||i)::uuid,'B2 Song '||i,'Fixture artist',clock_timestamp(),true FROM generate_series(1,2) i;
    INSERT INTO stories(id,slug,title,status) VALUES(${story},'b2-test','B2 story','ACTIVE');
    SELECT initialize_wallet(id) FROM users WHERE auth_subject LIKE 'b2-subject-%';
    SELECT join_story(id,${story},'join',1) FROM users WHERE auth_subject IN ('b2-subject-1','b2-subject-2','b2-subject-3','b2-subject-4');
    INSERT INTO rounds(id,story_id,target_chapter,attempt,status,nomination_open_at,nomination_close_at,vote_open_at,vote_close_at,tie_commit)
    SELECT ${round},${story},2,1,'NOMINATING',t,t+interval '30 minutes',t+interval '30 minutes',t+interval '150 minutes',repeat('c',64)
    FROM (SELECT clock_timestamp()-interval '1 minute' AS t) q;
    SELECT nominate(${u(1)},${round},'nom1',${song(1)},'first',1);
    SELECT nominate(${u(2)},${round},'nom2',${song(2)},'second',1);`);
  assert.equal(await balance(1),'8:12');
  assert.equal(await balance(2),'8:12');
 });
 await t.test('reward day is Asia/Shanghai; concurrent claims and action replay are bounded',async()=>{
  const before='2026-01-01T15:59:59Z',after='2026-01-01T16:00:00Z';
  const claims=await Promise.all(Array.from({length:12},(_,i)=>sql(grant(5,'VOTE_REWARD','vote-'+i,before))));
  assert.equal(claims.filter(x=>JSON.parse(x).amount===1).length,1);
  assert.equal(await balance(5),'26:0');
  assert.equal(JSON.parse(await sql(grant(5,'VOTE_REWARD','next-day',after))).amount,1);
  assert.equal(JSON.parse(await sql(grant(5,'RATING_REWARD','rating1',after))).amount,1);
  await reject(grant(5,'VOTE_REWARD','vote-0',after),'REWARD_ACTION_CONFLICT');
  assert.equal(await balance(5),'28:0');
  assert.equal(await sql("SELECT count(*) FROM wallet_ledger WHERE user_id="+u(5)+" AND kind IN ('VOTE_REWARD','RATING_REWARD')"),'3');
 });
 await t.test('cap consumes the claim, no later back-pay after spending',async()=>{
  await sql(`SELECT grant_daily_echo(${u(5)},'RATING_REWARD',md5('b2-cap-'||i)::uuid,'2026-01-03T00:00:00Z'::timestamptz+i*interval '1 day') FROM generate_series(1,72)i;`);
  assert.equal(await balance(5),'100:0');
  const at='2026-04-01T00:00:00Z';
  assert.equal(JSON.parse(await sql(grant(5,'VOTE_REWARD','at-cap',at))).amount,0);
  await sql("SELECT join_story("+u(5)+","+story+",'late-join',1)");
  assert.equal(await balance(5),'95:0');
  assert.equal(JSON.parse(await sql(grant(5,'VOTE_REWARD','cap-other-action',at))).amount,0);
  assert.equal(await balance(5),'95:0');
 });
 let verdicts, candidate;
 await t.test('prepare real ballots; incomplete review and invalid candidate rejected',async()=>{
  candidate=await sql("SELECT id FROM candidates WHERE round_id="+round+" AND slot_no=1");
  await sql(`UPDATE rounds SET status='VOTING',nomination_open_at=t-interval '30 minutes',nomination_close_at=t,vote_open_at=t,vote_close_at=t+interval '2 hours' FROM (SELECT clock_timestamp()-interval '1 minute' AS t) q WHERE id=${round};
    SELECT vote(${u(3)},${round},'v1','${candidate}'::uuid);
    SELECT vote(${u(4)},${round},'v2','${candidate}'::uuid);`);
  const a=await sql("SELECT "+u(3)), b=await sql("SELECT "+u(4));
  verdicts={[a]:{valid:true,revision:'1',candidateId:candidate},[b]:{valid:false,revision:'1',candidateId:candidate,reason:'fixture review rejected'}};
  await reject("SELECT cancel_round("+round+",'operator-test','low participation',"+j({})+")",'INCOMPLETE_VOTE_REVIEW');
  const stale=structuredClone(verdicts);stale[a].revision='2';
  await reject("SELECT cancel_round("+round+",'operator-test','low participation',"+j(stale)+")",'STALE_VOTE_REVIEW');
  await sql("UPDATE candidates SET status='DISQUALIFIED' WHERE id='"+candidate+"'::uuid");
  try{await reject("SELECT cancel_round("+round+",'operator-test','low participation',"+j(verdicts)+")",'INVALID_REWARD_CANDIDATE')}
  finally{await sql("UPDATE candidates SET status='VALID' WHERE id='"+candidate+"'::uuid")}
  assert.equal(await balance(1),'8:12');
 });
 const cancel=()=> "SELECT cancel_round("+round+",'operator-test','low participation',"+j(verdicts)+")";
 await t.test('injected outbox failure rolls back refunds, rewards and review snapshot',async()=>{
  await sql("CREATE FUNCTION b2_fail_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.kind='ROUND_CANCELLED' THEN RAISE EXCEPTION 'B2_TEST_FAILURE'; END IF; RETURN NEW; END $$; CREATE TRIGGER b2_fail_outbox BEFORE INSERT ON outbox FOR EACH ROW EXECUTE FUNCTION b2_fail_outbox()");
  try { await reject(cancel(),'B2_TEST_FAILURE'); }
  finally {await sql("DROP TRIGGER b2_fail_outbox ON outbox; DROP FUNCTION b2_fail_outbox()")}
  assert.equal(await balance(1),'8:12');assert.equal(await balance(2),'8:12');assert.equal(await balance(3),'20:0');
  assert.equal(await sql("SELECT count(*) FROM round_cancellations WHERE round_id="+round),'0');
  assert.equal(await sql("SELECT status FROM rounds WHERE id="+round),'VOTING');
 });
 await t.test('concurrent cancellation is exactly-once; approved ballot rewarded, invalid not',async()=>{
  const responses=(await Promise.all(Array.from({length:8},()=>sql(cancel())))).map(JSON.parse);
  for(const r of responses)assert.deepEqual(r,responses[0]);
  assert.equal(responses[0].refunded,2);assert.equal(responses[0].validVotes,1);
  assert.equal(await balance(1),'20:0');assert.equal(await balance(2),'20:0');
  assert.equal(await balance(3),'21:0');assert.equal(await balance(4),'20:0');
  assert.equal(await sql("SELECT count(*) FROM wallet_ledger WHERE kind='RELEASE' AND source_id IN (SELECT id FROM candidates WHERE round_id="+round+")"),'2');
  assert.equal(await sql("SELECT count(*) FROM outbox WHERE kind='ROUND_CANCELLED' AND payload->>'roundId'=("+round+")::text"),'1');
  await reject("SELECT cancel_round("+round+",'operator-test','different reason',"+j(verdicts)+")",'CANCELLATION_CONFLICT');
  await reject("UPDATE round_cancellations SET reason='tamper' WHERE round_id="+round,'APPEND_ONLY');
  assert.equal(await sql("SELECT count(*) FROM wallets w JOIN (SELECT user_id,sum(delta_available) a,sum(delta_held) h FROM wallet_ledger GROUP BY user_id) l USING(user_id) WHERE w.available<>l.a OR w.held<>l.h"),'0');
 });
});
