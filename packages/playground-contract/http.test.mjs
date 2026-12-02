import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { registerPlaygroundRoute } from '../../bundle/host/playground/http.js';
let handler, calls=0;
const ctl={get:actor=>({actor:actor||'demo-1',simulated:true}),execute:input=>{calls++;if(input.action==='BAD')throw Object.assign(Error('private path /home/foo'),{code:'BAD_ACTION'});if(input.action==='FAIL')throw Error('/home/private');if(input.action==='LOCK')throw Object.assign(Error('private'),{code:'STORE_LOCKED'});return {ok:true}}};
const remove=registerPlaygroundRoute({register:r=>{assert.equal(r.path,'/dsh-music/api/playground/local');assert.equal(r.kind,'exact');handler=r.handler;return ()=>{handler=null}}},ctl);
const server=createServer((req,res)=>handler(req,res));
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
const root='http://127.0.0.1:'+server.address().port;
const url=root+'/dsh-music/api/playground/local';
const post=(body,headers={})=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-Dshm-Playground':'local-v1',...headers},body});
async function check(response,status,code){assert.equal(response.status,status);assert.equal(response.headers.get('cache-control'),'no-store');const value=await response.json();if(code)assert.equal(value.error,code);return value}
test('GET projection and headers',async()=>{assert.deepEqual(await check(await fetch(url+'?actor=demo-2'),200),{actor:'demo-2',simulated:true})});
test('write requires custom header and no cross-site origin',async()=>{let n=calls;await check(await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}),403,'LOCAL_WRITE_FORBIDDEN');await check(await post('{}',{Origin:'https://evil.example'}),403,'LOCAL_WRITE_FORBIDDEN');await check(await post('{}',{'Sec-Fetch-Site':'cross-site'}),403,'LOCAL_WRITE_FORBIDDEN');assert.equal(calls,n)});
test('method, type, JSON and body limit',async()=>{let n=calls;await check(await fetch(url,{method:'OPTIONS'}),405,'METHOD_NOT_ALLOWED');await check(await post('{}',{'Content-Type':'text/plain'}),415,'JSON_REQUIRED');await check(await post('{'),400,'BAD_JSON');await check(await post(JSON.stringify({s:'x'.repeat(33000)})),413,'BODY_TOO_LARGE');assert.equal(calls,n)});
test('same-origin write and error sanitization',async()=>{assert.deepEqual(await check(await post('{"action":"START"}',{Origin:root}),200),{ok:true});await check(await post('{"action":"BAD"}'),400,'BAD_ACTION');const a=await check(await post('{"action":"FAIL"}'),503,'PLAYGROUND_UNAVAILABLE');assert.ok(!JSON.stringify(a).includes('/home'));await check(await post('{"action":"LOCK"}'),503,'LOCAL_STORE_UNAVAILABLE')});
test.after(async()=>{await new Promise(resolve=>server.close(resolve));remove();assert.equal(handler,null)});
