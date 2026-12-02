// Phase A local simulation only. This is not a multiplayer identity boundary.
const ACTORS=Object.freeze(Array.from({length:12},(_,i)=>'demo-'+(i+1)));
const SONGS=Object.freeze(Array.from({length:24},(_,i)=>Object.freeze({
  id:'fixture-'+(i+1),title:['Low Tide','Paper Moon','Glass Station','After the Rain','Night Crossing','A Quiet Signal','Cold Harbor','The Last Ferry','Blue Hour','Open Window','No Address','Slow Orbit'][i%12]+(i>=12?' II':''),artist:'Fictional Artist '+(i+1),verified:true
})));
const SEED=Object.freeze({id:'fixture-seed',title:'The Unsent Signal',artist:'Fictional Artist',verified:true});
const START=Date.parse('2026-12-01T13:00:00Z');
const BODY='凌晨，末班渡轮已经离港。许舟在值班室的废弃收音机里听见了自己的名字。发信人说，明天不要去码头。\n\n他关掉电源。声音却没有停止。';
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
function requireThat(ok,code){if(!ok)throw Object.assign(new Error(code),{code});}
function textOK(v,n){return typeof v==='string'&&v.trim().length>0&&Array.from(v).length<=n;}
function nextAt(v){
  if(!v||!['ACTIVE','WARNING'].includes(v.story.status))return null;
  const r=v.round,c=v.chapters.at(-1);
  if(r?.status==='NOMINATING')return r.nominationClose;
  if(r?.status==='VOTING')return r.voteClose;
  if(r?.status==='WRITING')return r.writeDeadline; // explicit simulator deadline; no automatic chapter generation
  if(!c.result&&c.ratingClose!==null)return c.ratingClose;
  return v.story.nextOpenAt;
}
export function demoSeed(createState){
  return createState({storyId:'local-demo-001',title:'最后一封电报',seedTitle:'第一章 · 没有寄出的声音',seedBody:BODY,seedSong:SEED,users:[...ACTORS],publishedAt:START});
}
export function createPlaygroundController({enabled,getStore,resolveLocal=()=>null}){
  function get(actor=ACTORS[0]){
    requireThat(ACTORS.includes(actor),'BAD_ACTOR');
    const base={enabled:!!enabled,simulated:true,actor,actors:[],songs:[],started:false,view:null,nextAt:null};
    if(!enabled)return base;
    const s=getStore(false);
    if(!s)return {...base,actors:[...ACTORS]};
    const v=s.view(actor);
    return {...base,actors:[...ACTORS],songs:SONGS.map(({id,title,artist})=>({id,title,artist})),started:true,view:v,nextAt:nextAt(v)};
  }
  function execute(input){
    requireThat(enabled,'PLAYGROUND_DISABLED');
    requireThat(input&&typeof input==='object'&&!Array.isArray(input)&&ACTORS.includes(input.actor),'BAD_ACTOR');
    requireThat(typeof input.action==='string','BAD_ACTION');
    const actor=input.actor,action=input.action;
    if(action==='START'){
      requireThat(Object.keys(input).every(k=>['actor','action'].includes(k)),'BAD_FIELDS');
      getStore(true);return get(actor);
    }
    const keys={JOIN:[],RATE:['chapter','score2'],NOMINATE:['round','songId','reason'],VOTE:['round','candidateId'],ADVANCE:['target'],PUBLISH:['round','title','body'],CANCEL:['round','reason'],RESUME_RATING:[],PLAN_ENDING:['reason'],EPILOGUE:['title','body'],SEAL_INCOMPLETE:['reason']};
    requireThat(own(keys,action),'BAD_ACTION');
    requireThat(Object.keys(input).every(k=>['actor','action','key',...keys[action]].includes(k)),'BAD_FIELDS');
    requireThat(typeof input.key==='string'&&/^[A-Za-z0-9:_-]{1,128}$/.test(input.key),'BAD_KEY');
    const s=getStore(false);requireThat(s,'NOT_STARTED');
    const v=s.view(actor),key=input.key;
    let result;
    switch(action){
      case 'JOIN':result=s.send({actor,type:'JOIN',key});break;
      case 'RATE':result=s.send({actor,type:'RATE',key,chapter:input.chapter,score2:input.score2});break;
      case 'NOMINATE':{
        let song=SONGS.find(x=>x.id===input.songId);
        // An explicit local selection is a demo identity, not a verified MB recording.
        // Reconstruct allowed fields; never retain paths or arbitrary client metadata.
        if(!song&&typeof input.songId==='string'&&/^local:[a-f0-9]{16}$/.test(input.songId)){
          const id=input.songId.slice(6),meta=resolveLocal(id);
          if(meta&&textOK(meta.title,200)&&textOK(meta.artist,200)&&meta.title.length<=200&&meta.artist.length<=200){
            song={id:input.songId,title:meta.title,artist:meta.artist,verified:true,localTrackId:id};
          }
        }
        requireThat(song,'UNKNOWN_FIXTURE_SONG');
        result=s.send({actor,type:'NOMINATE',key,round:input.round,song,reason:input.reason});break;
      }
      case 'VOTE':result=s.send({actor,type:'VOTE',key,round:input.round,candidateId:input.candidateId});break;
      case 'ADVANCE':
        requireThat(Number.isSafeInteger(input.target)&&input.target===nextAt(v)&&input.target>=v.clock,'STALE_CHECKPOINT');
        result=s.advanceTo(input.target);break;
      case 'PUBLISH':
        requireThat(typeof input.round==='string'&&input.round.length<=256,'BAD_FIELDS');
        requireThat(textOK(input.title,200)&&textOK(input.body,4000),'BAD_CHAPTER');
        result=s.operator({type:'PUBLISH',key:'manual:'+key,round:input.round,approved:true,title:input.title.trim(),body:input.body.trim()});break;
      case 'CANCEL':
        requireThat(typeof input.round==='string'&&input.round.length<=256,'BAD_FIELDS');
        requireThat(textOK(input.reason,200),'BAD_REASON');
        result=s.operator({type:'CANCEL',key:'manual:'+key,round:input.round,reason:input.reason.trim()});break;
      case 'RESUME_RATING':result=s.operator({type:'RESUME_RATING',key:'manual:'+key});break;
      case 'PLAN_ENDING':
        requireThat(textOK(input.reason,200),'BAD_REASON');
        result=s.operator({type:'PLAN_ENDING',key:'manual:'+key,approved:true,reason:input.reason.trim()});break;
      case 'EPILOGUE':
        requireThat(textOK(input.title,200)&&textOK(input.body,4000),'BAD_CHAPTER');
        result=s.operator({type:'EPILOGUE',key:'manual:'+key,approved:true,title:input.title.trim(),body:input.body.trim()});break;
      case 'SEAL_INCOMPLETE':
        requireThat(textOK(input.reason,200),'BAD_REASON');
        result=s.operator({type:'SEAL_INCOMPLETE',key:'manual:'+key,reason:input.reason.trim()});break;
    }
    // Do not expose raw operator results (e.g. unpublished tie secrets).
    return {...get(actor),replayed:result?.replayed===true};
  }
  return Object.freeze({get,execute});
}
