import {readFileSync} from 'node:fs';
import * as domain from '../../bundle/host/playground/domain.js';
import * as api from '../../bundle/host/playground/controller.js';
const read=path=>readFileSync(new URL('../../'+path,import.meta.url),'utf8');
async function runClientCases(src, domain, api, host, manifest) {
  const assert=(x,m)=>{if(!x)throw Error(m||'assertion failed')};
  const eq=(a,b)=>assert(JSON.stringify(a)===JSON.stringify(b),JSON.stringify({actual:a,expected:b}));
  const passed=[];
  const run=async(name,fn)=>{await fn();passed.push(name)};
  const start=src.indexOf('    function PlaygroundView({'),end=src.indexOf('    function MusicPanel({',start);
  assert(start>=0&&end>start,'component boundaries missing');
  const component=src.slice(start,end);
  const React={Fragment:'Fragment'};
  const h=(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity).filter(x=>x!=null&&x!==false)});
  const all=(tree,predicate)=>{const out=[];function visit(x){if(x&&typeof x==='object'){if(predicate(x))out.push(x);for(const c of x.children||[])visit(c)}}visit(tree);return out};
  const text=tree=>typeof tree==='string'||typeof tree==='number'?String(tree):tree&&typeof tree==='object'?(tree.children||[]).map(text).join(' '):'';
  const btn=(tree,label)=>all(tree,x=>x.type==='button'&&text(x)===label)[0];
  const fixture=api.demoSeed(domain.createState);
  const actor='demo-1', local={id:'0123456789abcdef',title:'Local recording',artist:'Local artist',filePath:'/private/test.flac'};
  const tie={commit:id=>({commit:'mock:'+id,secret:'mock:'+id}),select:(id,secret,ids)=>({winner:ids[0],algorithm:'TEST_ONLY'})};
  let s=fixture,n=0;
  const push=(actor,type,at,fields={})=>{const o=domain.dispatch(s,{actor,type,key:'test-'+(++n),...fields},at,tie);s=o.state;return o.result};
  const pack=(state,extra={})=>({enabled:true,simulated:true,actor,actors:['demo-1','demo-2','demo-3','demo-4','demo-5'],songs:[{id:'fixture-1',title:'Paper Moon',artist:'Fictional artist'}],started:true,view:{...domain.publicView(state,actor),simulated:true,clock:state.lastNow},nextAt:null,...extra});
  const reader=pack(s,{nextAt:s.chapters[0].ratingClose});
  for(let i=1;i<=5;i++){const a='demo-'+i;push(a,'JOIN',s.lastNow);push(a,'RATE',s.lastNow,{chapter:1,score2:16})}
  const due=s.chapters[0].ratingClose;push('@operator','CLOSE_RATING',due);push('@operator','OPEN',due);
  const r=s.rounds.at(-1),localSong={id:'local:'+local.id,title:local.title,artist:local.artist,verified:true,localTrackId:local.id};
  const nom=pack(s,{nextAt:r.nominationClose});
  const candidate=push(actor,'NOMINATE',due,{round:r.id,song:localSong,reason:'local recording'}).candidateId;
  const nominated=pack(s,{nextAt:r.nominationClose});
  push('@operator','CLOSE_NOMINATIONS',r.voteOpen);
  const voting=pack(s,{nextAt:r.voteClose});
  for(let i=1;i<=5;i++)push('demo-'+i,'VOTE',r.voteOpen,{round:r.id,candidateId:candidate});
  push('@operator','TALLY',r.voteClose);const writing=pack(s,{nextAt:s.rounds.at(-1).writeDeadline});
  push('@operator','PUBLISH',r.voteClose,{round:r.id,approved:true,title:'A chapter',body:'<script>text, not HTML</script>'});const published=pack(s,{nextAt:s.chapters.at(-1).ratingClose});
  const base={enabled:true,simulated:true,actor,actors:[actor],songs:[],started:false,view:null,nextAt:null};
  function harness(data,overrides={}){
    const states=[actor,data,false,'',null,16,'','','','','',''];
    Object.assign(states,overrides);
    let si=0,ri=0,effects=[],refs=[],serial=0;
    const calls=[],plays=[],responses=[];
    const useState=initial=>{const i=si++;if(!(i in states))states[i]=initial;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v}]};
    const useRef=initial=>{const i=ri++;return refs[i]||(refs[i]={current:initial})};
    const useEffect=fn=>effects.push(fn);
    const fetch=async(url,opts)=>{calls.push({url,opts});const value=responses.length?responses.shift():data;if(value instanceof Error)throw value;return {ok:true,json:async()=>value}};
    const player={playTracks:(...args)=>plays.push(args)};
    const renderFn=new Function('h','React','useState','useRef','useEffect','resolveUrl','fetch','globalThis',component+';return PlaygroundView;')(h,React,useState,useRef,useEffect,x=>x,fetch,{crypto:{randomUUID:()=> 'uuid-'+(++serial)}});
    const render=()=>{si=0;ri=0;effects=[];return renderFn({t:x=>x,player,useLibrary:select=>select({tracks:[local]})})};
    return {render,calls,plays,responses,states,get effects(){return effects}};
  }
  await run('whole shipped script parses; one existing player, navigation and host route wired',()=>{
    new Function(src);eq((src.match(/const player = createPlayer\(/g)||[]).length,1);
    assert(src.includes("{ id: 'playground', label: 'Playground' }"));
    assert(src.includes('h(PlaygroundView, { t, player, useLibrary })'));
    assert(host.includes('registerPlaygroundLocal(ctx.webServer, { storage, library, config })'));
    assert(JSON.parse(manifest).files.includes('host/**/*.js'));
  });
  await run('disabled mode never presents start or writes; GET is local status',async()=>{
    const f=harness({...base,enabled:false}),tree=f.render();
    assert(text(tree).includes('pgDisabled'));assert(!btn(tree,'pgStart'));eq(f.calls.length,0);
    f.effects[0]();for(let i=0;i<8;i++)await Promise.resolve();
    eq(f.calls[0].url,'/dsh-music/api/playground/local?actor=demo-1');eq(f.calls[0].opts.method,'GET');
  });
  await run('start is explicit and only actor/action are sent',async()=>{
    const f=harness(base);f.responses.push(reader);await btn(f.render(),'pgStart').props.onClick();
    eq(JSON.parse(f.calls[0].opts.body),{actor,action:'START'});eq(f.calls[0].opts.headers['X-Dshm-Playground'],'local-v1');
    assert(text(f.render()).includes('pgAvailable'));
  });
  await run('reader and current chapter rating + joining use narrow commands',async()=>{
    const f=harness(reader,{5:18}),tree=f.render();
    assert(text(tree).includes('pgReading'));assert(text(tree).includes('pgRating'));assert(text(tree).includes('pgFixture'));
    await btn(tree,'pgRate').props.onClick();eq(JSON.parse(f.calls[0].opts.body),{actor,action:'RATE',chapter:1,score2:18,key:'uuid-1'});
    await btn(f.render(),'pgJoin').props.onClick();eq(JSON.parse(f.calls[1].opts.body),{actor,action:'JOIN',key:'uuid-2'});
  });
  await run('nomination projects ten slots, sends ID only, full seats block write',async()=>{
    const f=harness(nom,{6:'local:'+local.id,7:'music reason'}),tree=f.render();
    eq(all(tree,x=>x.type==='i'&&'data-used'in x.props).length,10);
    assert(all(tree,x=>x.type==='option'&&x.props.value==='local:'+local.id).length===1);
    await btn(tree,'pgNominate').props.onClick();
    eq(JSON.parse(f.calls[0].opts.body),{actor,action:'NOMINATE',round:r.id,songId:'local:'+local.id,reason:'music reason',key:'uuid-1'});
    assert(!f.calls[0].opts.body.includes('/private'));
    const full=JSON.parse(JSON.stringify(nom));full.view.round.slotsUsed=10;full.view.nomination={code:'SLOTS_FULL',remaining:0};
    const fullTree=harness(full,{6:'fixture-1',7:'x'}).render();assert(btn(fullTree,'pgNominate').props.disabled);
  });
  await run('nomination eligibility blocks repeated, cooldown, poor wallet and duplicate recordings',()=>{
    const rich=JSON.parse(JSON.stringify(nominated));rich.view.wallet.available=30;
    const a=harness(rich,{6:'fixture-1',7:'again'}).render();
    assert(btn(a,'pgNominate').props.disabled,'second nomination must be disabled even with sufficient balance');
    assert(text(a).includes('pgAlreadyNominated'));
    const copyNom=()=>JSON.parse(JSON.stringify(nom));
    const cool=copyNom();cool.view.nomination={code:'WINNER_COOLDOWN',remaining:2};
    const ct=harness(cool,{6:'fixture-1',7:'x'}).render();assert(btn(ct,'pgNominate').props.disabled);assert(text(ct).includes('pgCooldown'));assert(text(ct).includes('2'));
    const poor=copyNom();poor.view.wallet.available=11;poor.view.nomination={code:'INSUFFICIENT_ECHO',remaining:0};
    const pt=harness(poor,{6:'fixture-1',7:'x'}).render();assert(btn(pt,'pgNominate').props.disabled);assert(text(pt).includes('pgInsufficientEcho'));
    const dup=copyNom();dup.view.playlist.push({chapter:99,song:{id:'fixture-1',title:'Paper Moon',artist:'Fictional artist'}});
    const dt=harness(dup,{6:'fixture-1',7:'x'}).render();assert(btn(dt,'pgNominate').props.disabled);assert(text(dt).includes('pgDuplicateSong'));assert(all(dt,x=>x.type==='option'&&x.props.value==='fixture-1')[0].props.disabled);
  });
  await run('voting hides counts and local recording reuses the injected player',async()=>{
    const f=harness(voting),tree=f.render();
    assert(text(tree).includes('pgVotesHidden'));assert(!text(tree).includes('pgProof'));assert(!text(tree).includes('tieSecret'));
    await btn(tree,'pgVote').props.onClick();eq(JSON.parse(f.calls[0].opts.body),{actor,action:'VOTE',round:r.id,candidateId:candidate,key:'uuid-1'});
    btn(f.render(),'pgPlay').props.onClick();eq(f.plays,[[[local],0]]);eq(f.calls.length,1);
  });
  await run('uncertain network response reuses the exact request key on retry',async()=>{
    const f=harness(voting);f.responses.push(new Error('network down'),voting);
    await btn(f.render(),'pgVote').props.onClick();
    assert(all(f.render(),x=>x.props?.role==='alert').length===1);
    await btn(f.render(),'pgVote').props.onClick();
    eq(f.calls[0].opts.body,f.calls[1].opts.body);
  });
  await run('manual writing is explicitly labeled and publication uses the locked round',async()=>{
    const f=harness(writing,{9:'Chapter title',10:'Chapter body'}),tree=f.render();
    assert(text(tree).includes('pgManual'));assert(text(tree).includes('pgProof'));assert(!btn(tree,'pgVote'));
    await btn(tree,'pgPublish').props.onClick();eq(JSON.parse(f.calls[0].opts.body),{actor,action:'PUBLISH',round:r.id,title:'Chapter title',body:'Chapter body',key:'uuid-1'});
  });
  await run('published chapters are plain text; sealed story has no write controls',()=>{
    const p=harness(published).render();assert(text(p).includes('<script>text, not HTML</script>'));
    assert(!all(p,x=>x.props?.dangerouslySetInnerHTML).length);
    const sealed=JSON.parse(JSON.stringify(published));sealed.view.story.status='SEALED';sealed.nextAt=null;
    const tree=harness(sealed).render();assert(!btn(tree,'pgRate')&&!btn(tree,'pgNominate')&&!btn(tree,'pgVote')&&!btn(tree,'pgPublish'));
  });
  await run('natural ending plan is explicitly approved, public and unavailable during a round',async()=>{
    const f=harness(reader,{11:'Final arc resolved'}),tree=f.render();
    assert(text(tree).includes('pgNaturalHint'));assert(!btn(tree,'pgNaturalApprove').props.disabled);
    await btn(tree,'pgNaturalApprove').props.onClick();
    eq(JSON.parse(f.calls[0].opts.body),{actor,action:'PLAN_ENDING',reason:'Final arc resolved',key:'uuid-1'});
    assert(!btn(harness(nom).render(),'pgNaturalApprove'));
    const planned=JSON.parse(JSON.stringify(reader));planned.view.story.endPlan={reason:'Final arc resolved',chapter:1,approvedAt:planned.view.clock};
    assert(text(harness(planned).render()).includes('Final arc resolved'));assert(!btn(harness(planned).render(),'pgNaturalApprove'));
  });
  await run('writing deadline is displayed and can be advanced explicitly',async()=>{
    const f=harness(writing),tree=f.render();assert(text(tree).includes('pgWritingDeadline'));
    const advance=all(tree,x=>x.type==='button'&&text(x).startsWith('pgNext'))[0];assert(advance&&!advance.props.disabled);
    await advance.props.onClick();eq(JSON.parse(f.calls[0].opts.body),{actor,action:'ADVANCE',target:writing.nextAt,key:'uuid-1'});
  });
  await run('stale actor cannot write; all literal i18n keys exist in zh and en',()=>{
    const tree=harness({...reader,actor:'demo-2'}).render();assert(!btn(tree,'pgRate')&&!btn(tree,'pgJoin'));
    const keys=[...new Set([...component.matchAll(/t\('((?:pg)[A-Za-z]+)'\)/g)].map(m=>m[1]))];
    for(const key of keys)eq((src.match(new RegExp('^\\s*'+key+':','gm'))||[]).length,2);
  });
  return passed;
}
console.log(JSON.stringify({passed:await runClientCases(read('bundle/client/index.js'),domain,api,read('bundle/host/main.js'),read('bundle/package.json'))},null,2));
