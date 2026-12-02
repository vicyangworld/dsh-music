import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerPlaygroundLocal } from '../../bundle/host/playground/index.js';
import { verify } from '../../bundle/host/playground/tie.js';

const route='/dsh-music/api/playground/local';
const actors=Array.from({length:12},(_,i)=>'demo-'+(i+1));
const id='0123456789abcdef';
async function env(t,enabled=true){
  const directory=mkdtempSync(join(tmpdir(),'playground-relay-'));
  let server, remove, root, handler, n=0;
  async function stop(){
    if(server){await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));server=null;}
    if(remove){remove();remove=null;}
  }
  async function start(){
    remove=registerPlaygroundLocal({register(r){assert.equal(r.path,route);handler=r.handler;return ()=>{handler=null;}}},{
      storage:{dataDir:directory},config:{playground:enabled},
      library:{getRecord(key){return key===id?{meta:{title:'Local test track',artist:'Local test artist',path:'/private/test.flac'}}:null}}
    });
    server=createServer((req,res)=>handler(req,res));
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
    root='http://127.0.0.1:'+server.address().port;
  }
  t.after(async()=>{try{await stop()}finally{rmSync(directory,{recursive:true,force:true})}});
  await start();
  async function get(actor=actors[0]){
    const r=await fetch(root+route+'?actor='+actor);assert.equal(r.status,200);return r.json();
  }
  async function post(payload,status=200){
    const r=await fetch(root+route,{method:'POST',headers:{'Content-Type':'application/json','X-Dshm-Playground':'local-v1',Origin:root},body:JSON.stringify(payload)});
    const body=await r.json();assert.equal(r.status,status,JSON.stringify(body));return body;
  }
  const go=(action,fields={},actor=actors[0],key='k'+(++n),status=200)=>post({actor,action,...(action==='START'?{}:{key}),...fields},status);
  async function advance(){const {nextAt}=await get();assert.ok(Number.isSafeInteger(nextAt));return go('ADVANCE',{target:nextAt})}
  async function rate(chapter=1,score2=16){for(const actor of actors.slice(0,5))await go('RATE',{chapter,score2},actor)}
  async function ready(){await go('START');for(const actor of actors)await go('JOIN',{},actor);await rate();return advance()}
  return {get,go,advance,rate,ready,post,directory,async restart(){await stop();await start()}};
}

test('real route + controller + disk store + crypto: complete relay, restart, replay and natural ending',async t=>{
 const e=await env(t);assert.equal((await e.get()).started,false);
 assert.equal(existsSync(join(e.directory,'playground-local','state.json')),false);
 let v=await e.ready();const round=v.view.round.id;
 const ids=[];
 for(let i=0;i<3;i++){
   v=await e.go('NOMINATE',{round,songId:i===0?'local:'+id:'fixture-'+i,reason:'Local simulation'},actors[i]);
   ids.push(v.view.round.candidates.find(c=>c.song.id===(i===0?'local:'+id:'fixture-'+i)).id);
 }
 const initial=await e.get(),commit=initial.view.round.tieCommit;
 assert.equal(initial.view.wallet.held,12);assert.equal(initial.view.round.tally,null);
 assert.ok(!JSON.stringify(initial).includes('tieSecret'));assert.ok(!JSON.stringify(initial).includes('/private/'));
 await e.restart();assert.equal((await e.get()).view.round.tieCommit,commit);
 await e.advance();
 for(let i=0;i<5;i++)await e.go('VOTE',{round,candidateId:[ids[0],ids[0],ids[1],ids[1],ids[2]][i]},actors[i]);
 assert.equal((await e.get()).view.round.tally,null);
 await e.restart();v=await e.advance();const r=v.view.round;
 assert.ok(ids.slice(0,2).includes(r.winner));
 assert.ok(verify({id:round,commit,reveal:r.tally.reveal,counts:r.tally.counts,proof:r.tally.tie,winner:r.winner}));
 const pub={actor:actors[0],action:'PUBLISH',key:'publish-once',round,title:'Chapter two',body:'Manually approved simulation text.'};
 await e.post(pub);await e.restart();assert.equal((await e.post(pub)).replayed,true);
 v=await e.get();assert.equal(v.view.chapters.length,2);assert.equal(v.view.playlist.length,2);
 assert.equal(v.view.wallet.held,0);assert.equal(v.view.ledger.filter(x=>x.kind==='SETTLE').length,1);
 await e.rate(2);await e.go('PLAN_ENDING',{reason:'Main arc concluded.'});await e.restart();
 v=await e.advance();assert.equal(v.view.story.status,'ENDING');assert.equal(v.view.story.endingCause,'NATURAL');assert.equal(v.view.story.grade,'A');
 await e.go('EPILOGUE',{title:'Epilogue',body:'A manually approved conclusion.'});await e.restart();
 v=await e.get();assert.equal(v.view.story.status,'SEALED');assert.equal(v.view.playlist.length,2);assert.equal(v.view.chapters.length,3);
});

test('11 simultaneous local HTTP nominations admit 10, rejected actor pays nothing',async t=>{
 const e=await env(t);const v=await e.ready(),round=v.view.round.id;
 // These requests share one Node process and one local store. Not a distributed DB test.
 const settled=await Promise.all(actors.slice(0,11).map(async(actor,i)=>{
   const cmd={actor,action:'NOMINATE',key:'nom-'+i,round,songId:'fixture-'+(i+1),reason:'Fixture'};
   try{await e.post(cmd);return {actor,accepted:true}}catch(err){
     // Reject only the documented slot conflict. The readback below proves it.
     assert.equal(err.actual,409);assert.equal(err.expected,200);
     const r=await e.post(cmd,409);assert.equal(r.error,'SLOTS_FULL');return {actor,accepted:false};
   }
 }));
 assert.equal(settled.filter(x=>x.accepted).length,10);
 for(const x of settled){const u=(await e.get(x.actor)).view.wallet;assert.equal(u.held,x.accepted?12:0);assert.equal(u.available,20+(actors.slice(0,5).includes(x.actor)?1:0)-(x.accepted?12:0));}
 assert.equal((await e.get()).view.round.slotsUsed,10);
 await e.restart();assert.equal((await e.get()).view.round.slotsUsed,10);
});

test('writing timeout via checkpoint refunds all holds and leaves no extra chapter',async t=>{
 const e=await env(t);let v=await e.ready(),round=v.view.round.id;
 v=await e.go('NOMINATE',{round,songId:'fixture-1',reason:'Fixture'});
 const candidateId=v.view.round.candidates[0].id;await e.advance();
 for(const actor of actors.slice(0,5))await e.go('VOTE',{round,candidateId},actor);
 v=await e.advance();assert.equal(v.view.round.status,'WRITING');assert.equal(v.nextAt,v.view.round.writeDeadline);
 await e.restart();v=await e.advance();assert.equal(v.view.round.status,'CANCELLED');assert.equal(v.view.round.cancelReason,'WRITING_TIMEOUT');
 assert.equal(v.view.wallet.held,0);assert.equal(v.view.chapters.length,1);assert.equal(v.view.playlist.length,1);
 assert.equal(v.view.ledger.filter(x=>x.kind==='RELEASE').length,1);
});

test('disabled route does not initialize a private snapshot',async t=>{
 const e=await env(t,false);assert.equal((await e.get()).enabled,false);
 const r=await e.go('START',{},actors[0],'ignored',403);assert.equal(r.error,'PLAYGROUND_DISABLED');
 assert.equal(existsSync(join(e.directory,'playground-local')),false);
});
