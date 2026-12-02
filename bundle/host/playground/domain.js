// Playground Phase A2: pure offline domain model. No host, network, or model calls.
// Operator actions and verified songs are fixture-only; this is not an auth or persistence boundary.
const C=Object.freeze({"version":1,"initialEcho":25,"cap":100,"joinCost":5,"hold":12,"spend":4,"maxCandidates":10,"minVotes":5,"minRatings":5,"cooldown":3,"nominationMs":1800000,"voteMs":7200000,"minRatingMs":64800000,"writeMs":86400000});
const DAY=86400000, OFFSET=28800000;
function fail(code){throw Object.assign(new Error(code),{code})}

function check(ok,code){if(!ok)fail(code)}

function copy(v){return JSON.parse(JSON.stringify(v))}

function own(o,k){return Object.prototype.hasOwnProperty.call(o,k)}

function canonical(v){if(Array.isArray(v))return "["+v.map(canonical).join(",")+"]";if(v&&typeof v==="object")return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}";return JSON.stringify(v)}

function localDay(t){return new Date(t+OFFSET).toISOString().slice(0,10)}

function slotAtOrAfter(t){const x=Math.floor((t+OFFSET)/DAY)*DAY-OFFSET+18*3600000;return t<=x?x:x+DAY}

function ratingDeadline(t){return slotAtOrAfter(t+C.minRatingMs)}

function validSong(s){return s&&typeof s.id==="string"&&/^[a-zA-Z0-9:_-]{1,100}$/.test(s.id)&&typeof s.title==="string"&&s.title.trim()&&s.title.length<=200&&typeof s.artist==="string"&&s.artist.trim()&&s.artist.length<=200&&s.verified===true}

function userOf(s,id){check(own(s.users,id),"UNKNOWN_USER");return s.users[id]}

function entry(s,id,key,kind,da,dh,t,ref){const u=userOf(s,id);check(!s.ledger.some(e=>e.key===key),"DUPLICATE_LEDGER");const a=u.available+da,h=u.held+dh;check(Number.isInteger(a)&&Number.isInteger(h)&&a>=0&&h>=0&&a+h<=C.cap,"BALANCE_LIMIT");u.available=a;u.held=h;s.ledger.push({id:s.ledger.length+1,user:id,key,kind,da,dh,at:t,ref,available:a,held:h})}

function reward(s,id,kind,t,action,settledAt){const key=canonical([id,kind,localDay(t)]),source=canonical([id,kind,action]);if(own(s.rewardActions,source))return;s.rewardActions[source]=true;if(own(s.rewardDays,key))return;s.rewardDays[key]=true;const u=userOf(s,id),amt=Math.min(1,C.cap-u.available-u.held);entry(s,id,"reward:"+key,kind,amt,0,settledAt,action)}

function makeChapter(no,kind,song,contributor,title,body,t){return {no,kind,song:song?copy(song):null,contributor,title,body,publishedAt:t,ratingClose:kind==="EPILOGUE"?null:ratingDeadline(t),extended:false,ratings:{},result:null}}

function createState({storyId="story-001",title="回声尽头",seedSong,seedTitle="第一章",seedBody,users,publishedAt}){
 check(typeof storyId==="string"&&storyId.length>0&&typeof title==="string"&&typeof seedBody==="string"&&seedBody.trim()&&Number.isSafeInteger(publishedAt)&&validSong(seedSong)&&Array.isArray(users)&&users.length>0,"BAD_FIXTURE");
 const s={schemaVersion:1,story:{id:storyId,title,status:"ACTIVE",competitiveCount:0,lowStreak:0,grade:null,recentScore:null,historyScore:null,nextOpenAt:null,pauseFrom:null},users:{},chapters:[makeChapter(1,"SEED",seedSong,null,seedTitle,seedBody,publishedAt)],playlist:[{chapter:1,song:copy(seedSong),contributor:null}],rounds:[],ledger:[],rewardDays:{},rewardActions:{},requests:{},lastNow:publishedAt,revision:0};
 for(const id of users){check(typeof id==="string"&&/^[a-zA-Z0-9_-]{1,64}$/.test(id)&&!["__proto__","constructor","prototype"].includes(id)&&!own(s.users,id),"BAD_USER");s.users[id]={available:0,held:0,joined:false,lastWin:null};entry(s,id,"init:"+id,"INIT",C.initialEcho,0,publishedAt,storyId)}
 verifyState(s);return s
}

function latest(s){return s.chapters[s.chapters.length-1]}

function current(s){return s.rounds[s.rounds.length-1]||null}

function isActiveRound(r){return r&&!["PUBLISHED","CANCELLED"].includes(r.status)}

function assertMember(s,id){const u=userOf(s,id);check(u.joined,"JOIN_REQUIRED");return u}

function chapterScore(ratings){const a=Object.values(ratings);return {n:a.length,sum2:a.reduce((x,r)=>x+r.score2,0)}}

// Reduce each exact rational addition; keep threshold comparisons exact, then
// convert the bounded mean to a rounded display number without Infinity/Infinity.
function meanExact(results){
 if(!results.length)return null;
 const gcd=(a,b)=>{while(b){const r=a%b;a=b;b=r}return a};
 let num=0n,den=1n;
 for(const r of results){
  const d=2n*BigInt(r.n), g=gcd(den,d);
  num=num*(d/g)+BigInt(r.sum2)*(den/g);den=den*(d/g);
  const reduce=gcd(num,den);num/=reduce;den/=reduce;
 }
 den*=BigInt(results.length);
 const grade=num>=9n*den?"S":num>=8n*den?"A":num>=7n*den?"B":num>=6n*den?"C":"D";
 const scale=1000000000000n;
 return {score:Number((num*scale+den/2n)/den)/Number(scale),grade}
}

function closeRating(s,t){const c=latest(s);check(c.kind!=="EPILOGUE"&&!c.result&&c.ratingClose!==null&&t>=c.ratingClose,"RATING_NOT_DUE");check(["ACTIVE","WARNING"].includes(s.story.status),"STORY_NOT_ACTIVE");const v=chapterScore(c.ratings);
 if(v.n<C.minRatings&&!c.extended){c.extended=true;c.ratingClose+=DAY;return {status:"EXTENDED",ratingClose:c.ratingClose}}
 for(const [id,r] of Object.entries(c.ratings))reward(s,id,"RATING_REWARD",r.at,"chapter:"+c.no,t);
 if(v.n<C.minRatings){s.story.pauseFrom=s.story.status;s.story.status="PAUSED";return {status:"PAUSED",reason:"INSUFFICIENT_RATINGS",n:v.n}}
 c.result={...v,score:v.sum2/(2*v.n),finalizedAt:t};const all=s.chapters.filter(ch=>ch.result).map(ch=>ch.result),recent=meanExact(all.slice(-3)),history=meanExact(all);s.story.grade=recent.grade;s.story.recentScore=recent.score;s.story.historyScore=history.score;s.story.lowStreak=recent.grade==="D"?s.story.lowStreak+1:0;s.story.status=(s.story.lowStreak>=2||s.story.endPlan)?"ENDING":recent.grade==="D"?"WARNING":"ACTIVE";if(s.story.status==="ENDING")s.story.endingCause=s.story.lowStreak>=2?"LOW_RATING":"NATURAL";s.story.nextOpenAt=s.story.status==="ENDING"?null:slotAtOrAfter(t);return {status:s.story.status,chapter:c.no,score:c.result.score,grade:recent.grade,recentScore:recent.score,lowStreak:s.story.lowStreak}
}

function settle(s,r,c,t,kind,penalty=0){check(!c.resolved,"ALREADY_RESOLVED");const spend=kind==="SETTLE"?C.spend:kind==="PENALTY"?penalty:0;entry(s,c.user,"resolve:"+c.id,kind,C.hold-spend,-C.hold,t,c.id);c.resolved=kind}

function awardVotes(s,r,t){for(const [id,v] of Object.entries(r.votes)){if(r.candidates.some(c=>c.id===v.candidateId&&c.valid))reward(s,id,"VOTE_REWARD",v.at,"round:"+r.id,t)}}

function cancel(s,r,t,reason){check(isActiveRound(r),"ROUND_NOT_ACTIVE");awardVotes(s,r,t);for(const c of r.candidates)if(!c.resolved)settle(s,r,c,t,"RELEASE");r.status="CANCELLED";r.cancelReason=reason;r.closedAt=t;s.story.nextOpenAt=slotAtOrAfter(Math.max(t+1,r.openAt+DAY));return {status:r.status,reason}}

function dispatch(state,cmd,now,tie){
 check(cmd&&typeof cmd.actor==="string"&&typeof cmd.key==="string"&&cmd.key.length>0&&cmd.key.length<=128&&Number.isSafeInteger(now),"BAD_COMMAND");
 const k=canonical([cmd.actor,cmd.key]),hash=canonical(cmd);
 if(own(state.requests,k)){const old=state.requests[k];check(old.hash===hash,"IDEMPOTENCY_CONFLICT");return {state,result:copy(old.result),replayed:true}}
 check(now>=state.lastNow,"CLOCK_REVERSED");
 const s=copy(state),st=s.story;let r=current(s),c=latest(s),result;
 const admin=()=>check(cmd.actor==="@operator","OPERATOR_REQUIRED");
 const active=()=>check(["ACTIVE","WARNING"].includes(st.status),"STORY_NOT_ACTIVE");
 switch(cmd.type){
 case "JOIN":{
 const u=userOf(s,cmd.actor);active();check(!u.joined,"ALREADY_JOINED");check(u.available>=C.joinCost,"INSUFFICIENT_ECHO");entry(s,cmd.actor,"join:"+st.id+":"+cmd.actor,"JOIN",-C.joinCost,0,now,st.id);u.joined=true;result={joined:true};break}
 case "RATE":{
 userOf(s,cmd.actor);active();check(!c.result&&c.no===cmd.chapter&&c.kind!=="EPILOGUE"&&now>=c.publishedAt&&now<c.ratingClose,"RATING_CLOSED");check(Number.isInteger(cmd.score2)&&cmd.score2>=2&&cmd.score2<=20,"BAD_SCORE");c.ratings[cmd.actor]={score2:cmd.score2,at:now};result={score2:cmd.score2,chapter:c.no};break}
 case "CLOSE_RATING":admin();check(!isActiveRound(r),"ROUND_ACTIVE");result=closeRating(s,now);break;
 case "RESUME_RATING":admin();check(st.status==="PAUSED"&&!c.result,"NOT_PAUSED");st.status=st.pauseFrom;st.pauseFrom=null;c.ratingClose=ratingDeadline(now);result={status:st.status,ratingClose:c.ratingClose};break;
 case "PLAN_ENDING":{
 admin();active();check(!isActiveRound(r)&&!st.endPlan,"END_PLAN_NOT_ALLOWED");check(cmd.approved===true&&typeof cmd.reason==="string"&&cmd.reason.trim()&&Array.from(cmd.reason.trim()).length<=200,"BAD_REASON");st.endPlan={reason:cmd.reason.trim(),chapter:c.no,approvedAt:now};if(c.result){st.status="ENDING";st.endingCause="NATURAL";st.nextOpenAt=null}result={status:st.status,endPlan:copy(st.endPlan)};break}
 case "RESCHEDULE":admin();active();check(c.result&&!isActiveRound(r)&&st.nextOpenAt!==null&&now>st.nextOpenAt,"NOT_RESCHEDULABLE");st.nextOpenAt=slotAtOrAfter(now);result={nextOpenAt:st.nextOpenAt};break;
 case "OPEN":{
 admin();active();check(c.result&&!isActiveRound(r)&&st.nextOpenAt===now,"NOT_SCHEDULED");check(tie&&typeof tie.commit==="function","TIE_ADAPTER_REQUIRED");const attempt=s.rounds.filter(x=>x.chapter===c.no+1).length+1,id=st.id+":"+String(c.no+1)+":"+String(attempt);const proof=tie.commit(id);check(proof&&typeof proof.commit==="string"&&typeof proof.secret==="string","BAD_TIE_COMMIT");r={id,chapter:c.no+1,attempt,status:"NOMINATING",openAt:now,nominationClose:now+C.nominationMs,voteOpen:now+C.nominationMs,voteClose:now+C.nominationMs+C.voteMs,configVersion:C.version,config:copy(C),candidates:[],votes:{},tieCommit:proof.commit,tieSecret:proof.secret,winner:null,tally:null};s.rounds.push(r);st.nextOpenAt=null;result={id,phase:r.status,tieCommit:r.tieCommit};break}
 case "NOMINATE":{
 const u=assertMember(s,cmd.actor);active();check(r&&r.id===cmd.round&&r.status==="NOMINATING"&&now>=r.openAt&&now<r.nominationClose,"NOMINATION_CLOSED");const gate=nominationGate(s,r,u,cmd.actor,now);check(!gate.code||gate.code==="INSUFFICIENT_ECHO",gate.code);check(validSong(cmd.song),"SONG_NOT_VERIFIED");check(typeof cmd.reason==="string"&&Array.from(cmd.reason.trim()).length>=1&&Array.from(cmd.reason.trim()).length<=100,"BAD_REASON");check(!s.playlist.some(x=>x.song.id===cmd.song.id)&&!r.candidates.some(x=>x.song.id===cmd.song.id),"DUPLICATE_SONG");check(gate.code!=="INSUFFICIENT_ECHO","INSUFFICIENT_ECHO");const slot=r.candidates.length+1,id=r.id+":"+slot;entry(s,cmd.actor,"hold:"+id,"HOLD",-C.hold,C.hold,now,id);r.candidates.push({id,slot,user:cmd.actor,song:copy(cmd.song),reason:cmd.reason.trim(),acceptedAt:now,valid:true,resolved:null});result={candidateId:id,slot,available:u.available,held:u.held};break}
 case "CLOSE_NOMINATIONS":admin();active();check(r&&r.status==="NOMINATING"&&now>=r.nominationClose,"NOMINATION_NOT_DUE");if(now!==r.voteOpen||!r.candidates.some(x=>x.valid)){result=cancel(s,r,now,now!==r.voteOpen?"LATE_VOTE_OPEN":"NO_CANDIDATES");break}r.status="VOTING";result={status:r.status,voteClose:r.voteClose};break;
 case "VOTE":assertMember(s,cmd.actor);active();check(r&&r.id===cmd.round&&r.status==="VOTING"&&now>=r.voteOpen&&now<r.voteClose,"VOTE_CLOSED");check(r.candidates.some(x=>x.id===cmd.candidateId&&x.valid),"INVALID_CANDIDATE");r.votes[cmd.actor]={candidateId:cmd.candidateId,at:now};result={candidateId:cmd.candidateId};break;
 case "DISQUALIFY":{
 admin();active();check(r&&["NOMINATING","VOTING"].includes(r.status)&&now<r.voteClose,"MODERATION_CLOSED");const x=r.candidates.find(y=>y.id===cmd.candidateId);check(x&&x.valid&&Number.isInteger(cmd.penalty)&&cmd.penalty>=0&&cmd.penalty<=C.hold&&typeof cmd.reason==="string"&&cmd.reason.trim(),"BAD_MODERATION");x.valid=false;x.moderationReason=cmd.reason;settle(s,r,x,now,"PENALTY",cmd.penalty);result={candidateId:x.id,valid:false};break}
 case "TALLY":{
 admin();active();check(r&&r.status==="VOTING"&&now>=r.voteClose,"VOTE_NOT_DUE");const counts=r.candidates.filter(x=>x.valid).map(x=>({id:x.id,votes:0})).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);for(const v of Object.values(r.votes)){const x=counts.find(y=>y.id===v.candidateId);if(x)x.votes++}const total=counts.reduce((a,b)=>a+b.votes,0);awardVotes(s,r,now);if(total<C.minVotes||counts.length===0){r.tally={counts,total,invalid:Object.keys(r.votes).length-total};result=cancel(s,r,now,"INSUFFICIENT_VOTES");break}const max=Math.max(...counts.map(x=>x.votes)),ids=counts.filter(x=>x.votes===max).map(x=>x.id);let proof=null,winner=ids[0];if(ids.length>1){check(tie&&typeof tie.select==="function","TIE_ADAPTER_REQUIRED");proof=tie.select(r.id,r.tieSecret,ids,counts);check(proof&&ids.includes(proof.winner),"BAD_TIE_PROOF");winner=proof.winner}r.tally={counts,total,invalid:Object.keys(r.votes).length-total,tie:proof,reveal:r.tieSecret};r.winner=winner;r.lockedAt=now;r.writeDeadline=now+C.writeMs;r.status="WRITING";result={status:r.status,winner,tally:copy(r.tally)};break}
 case "PUBLISH":{
 admin();active();check(cmd.round===undefined||r?.id===cmd.round,"STALE_ROUND");check(r&&r.status==="WRITING"&&now>=r.lockedAt&&now<r.writeDeadline&&r.chapter===c.no+1&&c.result,"PUBLISH_CLOSED");check(cmd.approved===true&&typeof cmd.title==="string"&&cmd.title.trim()&&typeof cmd.body==="string"&&cmd.body.trim(),"APPROVAL_REQUIRED");const winner=r.candidates.find(x=>x.id===r.winner&&x.valid);check(winner,"NO_WINNER");for(const x of r.candidates)if(!x.resolved)settle(s,r,x,now,"SETTLE");s.chapters.push(makeChapter(r.chapter,"COMPETITIVE",winner.song,winner.user,cmd.title,cmd.body,now));s.playlist.push({chapter:r.chapter,song:copy(winner.song),contributor:winner.user});st.competitiveCount++;userOf(s,winner.user).lastWin=st.competitiveCount;r.status="PUBLISHED";r.closedAt=now;result={status:r.status,chapter:r.chapter,winner:r.winner};break}
 case "CANCEL":admin();active();check(cmd.round===undefined||r?.id===cmd.round,"STALE_ROUND");check(isActiveRound(r)&&typeof cmd.reason==="string"&&cmd.reason.trim(),"BAD_CANCEL");result=cancel(s,r,now,cmd.reason);break;
 case "EXPIRE_WRITING":admin();check(r&&r.status==="WRITING"&&now>=r.writeDeadline,"WRITING_NOT_DUE");result=cancel(s,r,now,"WRITING_TIMEOUT");break;
 case "EPILOGUE":admin();check(st.status==="ENDING"&&!isActiveRound(r)&&cmd.approved===true&&typeof cmd.title==="string"&&cmd.title.trim()&&typeof cmd.body==="string"&&cmd.body.trim(),"EPILOGUE_NOT_ALLOWED");s.chapters.push(makeChapter(c.no+1,"EPILOGUE",null,null,cmd.title,cmd.body,now));st.status="SEALED";result={status:st.status,chapter:c.no+1};break;
 case "SEAL_INCOMPLETE":admin();check(st.status==="ENDING"&&!isActiveRound(r)&&typeof cmd.reason==="string"&&cmd.reason.trim(),"INCOMPLETE_NOT_ALLOWED");st.status="INCOMPLETE";st.endReason=cmd.reason;result={status:st.status};break;
 default:fail("UNKNOWN_COMMAND");
 }
 s.lastNow=now;s.revision++;s.requests[k]={hash,result:copy(result)};verifyState(s);return {state:s,result,replayed:false}
}

function verifyState(s){const balances={};for(const id of Object.keys(s.users))balances[id]={a:0,h:0};const keys=new Set();for(const e of s.ledger){check(!keys.has(e.key),"INVARIANT_LEDGER_DUP");keys.add(e.key);const b=balances[e.user];check(b,"INVARIANT_LEDGER_USER");b.a+=e.da;b.h+=e.dh;check(b.a===e.available&&b.h===e.held&&b.a>=0&&b.h>=0&&b.a+b.h<=C.cap,"INVARIANT_LEDGER_BALANCE")}
 const unresolved={};for(const r of s.rounds){check(r.candidates.length<=C.maxCandidates&&new Set(r.candidates.map(x=>x.user)).size===r.candidates.length&&new Set(r.candidates.map(x=>x.song.id)).size===r.candidates.length,"INVARIANT_CANDIDATES");check(r.candidates.every((x,i)=>x.slot===i+1),"INVARIANT_SLOT");for(const x of r.candidates){if(!x.resolved)unresolved[x.user]=(unresolved[x.user]||0)+C.hold;check(keys.has("hold:"+x.id)&&Boolean(x.resolved)===keys.has("resolve:"+x.id),"INVARIANT_HOLD")}if(r.status==="PUBLISHED")check(s.chapters.filter(c=>c.kind==="COMPETITIVE"&&c.no===r.chapter).length===1&&r.winner,"INVARIANT_PUBLICATION")}
 for(const [id,u] of Object.entries(s.users))check(u.available===balances[id].a&&u.held===balances[id].h&&u.held===(unresolved[id]||0),"INVARIANT_WALLET");check(s.rounds.filter(isActiveRound).length<=1,"INVARIANT_ACTIVE_ROUND");check(s.chapters.every((c,i)=>c.no===i+1)&&new Set(s.playlist.map(x=>x.song.id)).size===s.playlist.length&&s.playlist.length===s.chapters.filter(x=>x.kind!=="EPILOGUE").length&&s.story.competitiveCount===s.chapters.filter(x=>x.kind==="COMPETITIVE").length,"INVARIANT_STORY");return true}

function stableOrder(text){let h=2166136261;for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619)}return h>>>0}

// Advisory eligibility uses the same authoritative checks as NOMINATE; clients cannot grant eligibility.
function nominationGate(s,r,u,actor,now){
  const remaining=u?.lastWin==null?0:Math.max(0,C.cooldown-(s.story.competitiveCount-u.lastWin));
  let code=null;
  if(!u||!u.joined)code="JOIN_REQUIRED";
  else if(!["ACTIVE","WARNING"].includes(s.story.status))code="STORY_NOT_ACTIVE";
  else if(!r||r.status!=="NOMINATING"||now<r.openAt||now>=r.nominationClose)code="NOMINATION_CLOSED";
  else if(r.candidates.length>=C.maxCandidates)code="SLOTS_FULL";
  else if(r.candidates.some(x=>x.user===actor))code="ALREADY_NOMINATED";
  else if(remaining>0)code="WINNER_COOLDOWN";
  else if(u.available<C.hold)code="INSUFFICIENT_ECHO";
  return {code,remaining};
}

function publicView(s,actor){const r=current(s),u=actor&&own(s.users,actor)?s.users[actor]:null;const chapters=s.chapters.map(c=>({no:c.no,kind:c.kind,title:c.title,body:c.body,song:c.song,contributor:c.contributor,publishedAt:c.publishedAt,ratingClose:c.ratingClose,extended:c.extended,result:c.result,myRating:u?c.ratings[actor]?.score2??null:null}));const round=r?{id:r.id,chapter:r.chapter,status:r.status,nominationClose:r.nominationClose,voteOpen:r.voteOpen,voteClose:r.voteClose,writeDeadline:r.writeDeadline??null,tieCommit:r.tieCommit,candidates:r.candidates.filter(x=>x.valid).map(x=>({id:x.id,slot:x.slot,song:x.song,reason:x.reason})).sort((a,b)=>stableOrder((actor||"guest")+a.id)-stableOrder((actor||"guest")+b.id)),slotsUsed:r.candidates.length,myVote:u?r.votes[actor]?.candidateId??null:null,winner:r.winner,tally:r.tally,cancelReason:r.cancelReason??null}:null;return copy({revision:s.revision,story:s.story,chapters,playlist:s.playlist,round,nomination:u?nominationGate(s,r,u,actor,s.lastNow):null,wallet:u?{available:u.available,held:u.held,joined:u.joined}:null,ledger:u?s.ledger.filter(x=>x.user===actor):[]})}

export { C, DAY, localDay, slotAtOrAfter, ratingDeadline, createState, latest, current, meanExact, dispatch, verifyState, publicView, canonical, copy };
