// Phase A route, deliberately separate from the existing music APIs.
const PATH = '/dsh-music/api/playground/local';
const MAX_BODY = 32 * 1024;
function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Content-Length':Buffer.byteLength(body),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(body);
}
function error(code, status) { return Object.assign(new Error(code), {code,status}); }
function allowWrite(req) {
  const h = req.headers || {};
  if (h['x-dshm-playground'] !== 'local-v1' || h['sec-fetch-site'] === 'cross-site') return false;
  // Desktop proxy may omit Origin. If present, require a same-host HTTP origin.
  // Do not trust arbitrary custom-scheme origins until the actual shell contract is tested.
  if (h.origin !== undefined) {
    try { const u=new URL(h.origin); if (!['http:','https:'].includes(u.protocol)||u.host!==h.host||u.origin!==h.origin) return false; }
    catch { return false; }
  }
  return true;
}
function readJson(req) {
  return new Promise((resolve,reject)=>{
    let size=0, chunks=[];
    req.on('data', chunk=>{size+=chunk.length;if(size<=MAX_BODY)chunks.push(chunk);else chunks=[];});
    req.on('error',reject);
    req.on('aborted',()=>reject(error('BODY_ABORTED',400)));
    req.on('end',()=>{
      if(size>MAX_BODY)return reject(error('BODY_TOO_LARGE',413));
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(error('BAD_JSON',400)); }
    });
  });
}
const bad=new Set(['BAD_ACTOR','BAD_ACTION','BAD_FIELDS','BAD_KEY','BAD_SCORE','BAD_REASON','BAD_CHAPTER','UNKNOWN_FIXTURE_SONG','SONG_NOT_VERIFIED']);
const conflicts=new Set(['NOT_STARTED','STALE_CHECKPOINT','STALE_ROUND','JOIN_REQUIRED','ALREADY_JOINED','INSUFFICIENT_ECHO','STORY_NOT_ACTIVE','RATING_CLOSED','NOMINATION_CLOSED','SLOTS_FULL','ALREADY_NOMINATED','WINNER_COOLDOWN','DUPLICATE_SONG','VOTE_CLOSED','INVALID_CANDIDATE','IDEMPOTENCY_CONFLICT','NOT_PAUSED','END_PLAN_NOT_ALLOWED','EPILOGUE_NOT_ALLOWED','INCOMPLETE_NOT_ALLOWED','PUBLISH_CLOSED','BAD_CANCEL','ROUND_NOT_ACTIVE']);
export function registerPlaygroundRoute(webServer, controller) {
  return webServer.register({kind:'exact',path:PATH,handler:async(req,res)=>{
    try {
      if(req.method==='GET') {
        const u=new URL(req.url||PATH,'http://dsh-music.local');
        return json(res,200,controller.get(u.searchParams.get('actor')||undefined));
      }
      if(req.method!=='POST')return json(res,405,{error:'METHOD_NOT_ALLOWED'});
      if(!allowWrite(req))return json(res,403,{error:'LOCAL_WRITE_FORBIDDEN'});
      if(String(req.headers?.['content-type']||'').split(';')[0].trim().toLowerCase()!=='application/json')return json(res,415,{error:'JSON_REQUIRED'});
      return json(res,200,controller.execute(await readJson(req)));
    } catch(e) {
      if(e.status&&[400,413].includes(e.status))return json(res,e.status,{error:e.code});
      if(bad.has(e.code))return json(res,400,{error:e.code});
      if(conflicts.has(e.code))return json(res,409,{error:e.code});
      if(e.code==='PLAYGROUND_DISABLED')return json(res,403,{error:e.code});
      if(['STORE_LOCKED','REOPEN_REQUIRED','COMMIT_UNCERTAIN','CORRUPT_SNAPSHOT','INVALID_SNAPSHOT','INVALID_SNAPSHOT_FILE','INVALID_COMMITMENT','INVALID_TIE_PROOF','INVALID_REVEAL'].includes(e.code))return json(res,503,{error:'LOCAL_STORE_UNAVAILABLE'});
      return json(res,503,{error:'PLAYGROUND_UNAVAILABLE'});
    }
  }});
}
