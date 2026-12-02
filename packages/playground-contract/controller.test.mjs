import * as domain from '../../bundle/host/playground/domain.js';
import * as api from '../../bundle/host/playground/controller.js';
function runControllerCases(domain,api){
 const assert=(x,m)=>{if(!x)throw Error(m||'assertion failed')};
 const eq=(a,b)=>assert(JSON.stringify(a)===JSON.stringify(b),JSON.stringify({actual:a,expected:b}));
 const err=(f,c)=>{let x;try{f()}catch(e){x=e.code}eq(x,c)};
 const tie={commit:id=>({commit:'mock:'+id,secret:'mock:'+id}),select:(id,secret,ids)=>({winner:ids[0],algorithm:'TEST_ONLY'})};
 function fixture(enabled=true){
   let s=null,n=0,opens=0;
   const apply=(cmd,at)=>{const x=domain.dispatch(s,cmd,at,tie);s=x.state;return x};
   const store={view:actor=>({...domain.publicView(s,actor),clock:s.lastNow,simulated:true}),
     send:c=>apply(c,s.lastNow),operator:c=>apply({...c,actor:'@operator'},s.lastNow),
     advanceTo:at=>{
       const r=s.rounds.at(-1),c=s.chapters.at(-1);
       const cmd=r?.status==='NOMINATING'?'CLOSE_NOMINATIONS':r?.status==='VOTING'?'TALLY':!c.result?'CLOSE_RATING':'OPEN';
       apply({type:cmd,actor:'@operator',key:'clock:'+n++},at);
       if(s.story.nextOpenAt===at&&['ACTIVE','WARNING'].includes(s.story.status))apply({type:'OPEN',actor:'@operator',key:'clock:'+n++},at);
       return {};
     }};
   const ctl=api.createPlaygroundController({enabled,resolveLocal:id=>id==='0123456789abcdef'?{title:'Local recording',artist:'Local artist',filePath:'/private/music.flac'}:null,getStore:start=>{if(start&&!s){s=api.demoSeed(domain.createState);opens++}return s?store:null}});
   const send=(actor,action,rest={},key='k'+n++)=>ctl.execute({actor,action,...(action==='START'?{}:{key}),...rest});
   return {ctl,send,get opens(){return opens},get state(){return s}};
 }
 const passed=[];const run=(name,fn)=>{fn();passed.push(name)};
 run('disabled rejects mutation and never creates store',()=>{const f=fixture(false);eq(f.ctl.get().enabled,false);err(()=>f.send('demo-1','START'),'PLAYGROUND_DISABLED');eq(f.opens,0)});
 run('read is lazy and start is explicit and idempotent',()=>{const f=fixture();eq(f.ctl.get().started,false);eq(f.opens,0);err(()=>f.send('demo-1','JOIN'),'NOT_STARTED');f.send('demo-1','START');f.send('demo-1','START');eq(f.opens,1);eq(f.ctl.get().view.wallet.available,25)});
 run('actor and payload allowlist blocks forged operator and extra fields',()=>{const f=fixture();err(()=>f.send('@operator','START'),'BAD_ACTOR');f.send('demo-1','START');err(()=>f.send('demo-1','OPEN'),'BAD_ACTION');err(()=>f.send('demo-1','JOIN',{approved:true}),'BAD_FIELDS');eq(f.ctl.get().view.wallet.available,25)});
 function ready(){const f=fixture();f.send('demo-1','START');for(let i=1;i<=5;i++){const a='demo-'+i;f.send(a,'JOIN');f.send(a,'RATE',{chapter:1,score2:16})}const due=f.ctl.get().nextAt;f.send('demo-1','ADVANCE',{target:due});return f}
 run('stale checkpoint does not advance twice',()=>{const f=ready();const v=f.ctl.get();eq(v.view.round.status,'NOMINATING');err(()=>f.send('demo-1','ADVANCE',{target:v.view.clock}),'STALE_CHECKPOINT');eq(f.ctl.get().view.round.status,'NOMINATING')});
 run('nomination accepts only server fixture identities; no forged metadata',()=>{const f=ready(),v=f.ctl.get(),round=v.view.round.id;err(()=>f.send('demo-1','NOMINATE',{round,songId:'fake',reason:'x'}),'UNKNOWN_FIXTURE_SONG');err(()=>f.send('demo-1','NOMINATE',{round,songId:'fixture-1',reason:'x',song:{verified:true}}),'BAD_FIELDS');const x=f.send('demo-1','NOMINATE',{round,songId:'fixture-1',reason:'x'},'same');eq(x.view.wallet.held,12);eq(f.send('demo-1','NOMINATE',{round,songId:'fixture-1',reason:'x'},'same').replayed,true);eq(f.ctl.get().view.wallet.held,12)});
 run('real domain through local UI commands, private counts and manual publication',()=>{const f=ready();let v=f.ctl.get(),round=v.view.round.id;f.send('demo-1','NOMINATE',{round,songId:'fixture-1',reason:'x'});v=f.ctl.get();const cid=v.view.round.candidates[0].id;assert(!('tieSecret' in v.view.round));f.send('demo-1','ADVANCE',{target:v.nextAt});for(let i=1;i<=5;i++)f.send('demo-'+i,'VOTE',{round,candidateId:cid});v=f.ctl.get();eq(v.view.round.tally,null);f.send('demo-1','ADVANCE',{target:v.nextAt});v=f.ctl.get();eq(v.view.round.status,'WRITING');eq(v.nextAt,v.view.round.writeDeadline);err(()=>f.send('demo-1','PUBLISH',{round:'wrong',title:'t',body:'b'}),'STALE_ROUND');err(()=>f.send('demo-1','PUBLISH',{round,title:'t',body:''}),'BAD_CHAPTER');const cmd={round,title:'t',body:'b'};f.send('demo-1','PUBLISH',cmd,'publish-key');eq(f.send('demo-1','PUBLISH',cmd,'publish-key').replayed,true);v=f.ctl.get();eq(v.view.chapters.length,2);eq(v.view.playlist.length,2);eq(v.view.wallet.held,0);eq(v.view.ledger.filter(e=>e.kind==='SETTLE').length,1);assert(!JSON.stringify(v).includes('filePath'))});
 run('cancellation releases hold and does not append chapter',()=>{const f=ready(),round=f.ctl.get().view.round.id;f.send('demo-1','NOMINATE',{round,songId:'fixture-1',reason:'x'});const cmd={round,reason:'manual test'};f.send('demo-1','CANCEL',cmd,'cancel-key');eq(f.send('demo-1','CANCEL',cmd,'cancel-key').replayed,true);const v=f.ctl.get();eq(v.view.round.status,'CANCELLED');eq(v.view.wallet.held,0);eq(v.view.chapters.length,1)});
 run('explicit local-track selection projects only metadata and identity',()=>{const f=ready(),round=f.ctl.get().view.round.id,id='0123456789abcdef';const v=f.send('demo-1','NOMINATE',{round,songId:'local:'+id,reason:'local selection'});const song=v.view.round.candidates[0].song;eq(song,{id:'local:'+id,title:'Local recording',artist:'Local artist',verified:true,localTrackId:id});assert(!JSON.stringify(v).includes('/private'));err(()=>f.send('demo-2','NOMINATE',{round,songId:'local:ffffffffffffffff',reason:'missing'}),'UNKNOWN_FIXTURE_SONG')});
 run('eligibility projection matches domain, is actor-specific and exposes no private nomination owners',()=>{const f=ready(),a=f.ctl.get('demo-1'),round=a.view.round.id;eq(a.view.nomination,{code:null,remaining:0});eq(f.ctl.get('demo-6').view.nomination.code,'JOIN_REQUIRED');f.send('demo-1','NOMINATE',{round,songId:'fixture-1',reason:'x'});eq(f.ctl.get('demo-1').view.nomination.code,'ALREADY_NOMINATED');eq(f.ctl.get('demo-2').view.nomination.code,null);err(()=>f.send('demo-1','NOMINATE',{round,songId:'fixture-2',reason:'x'}),'ALREADY_NOMINATED');assert(!('user' in f.ctl.get('demo-2').view.round.candidates[0]));});
 return passed;
}
console.log(JSON.stringify({passed:runControllerCases(domain,api)},null,2));
