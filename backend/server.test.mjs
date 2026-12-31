import {test} from 'node:test';
import assert from 'node:assert/strict';
import {server,meetingToken} from './server.mjs';
import {request} from 'node:http';
const env={ZOOM_CLIENT_ID:'example',ZOOM_CLIENT_SECRET:'dummy'};
test('native Zoom token is short-lived and does not expose the secret',()=>{
 const token=meetingToken(env,'123456789',500);
 const body=JSON.parse(Buffer.from(token.split('.')[1],'base64url'));
 assert.equal(body.iat,470);
 assert.equal(body.exp-500,3600);
 assert.ok(body.exp-(500+60)>=1800);
 assert.equal(body.appKey,'example');
 assert.equal(body.tokenExp,body.exp);
 assert.equal(JSON.stringify(body).includes('dummy'),false);
});
async function post(t,config,path,data,upstream,extra={}){
 const service=server(config,upstream);
 await new Promise(resolve=>service.listen(0,'127.0.0.1',resolve));
 t.after(()=>service.close());
 return new Promise((resolve,reject)=>{
 const req=request({host:'127.0.0.1',port:service.address().port,path,method:'POST',
 headers:{host:'127.0.0.1:8787','x-signit':'mobile',...extra}},res=>{
 let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve([res.statusCode,JSON.parse(body)]));
 });req.on('error',reject);req.end(data);
 });
}
test('rejects browser requests and malformed IDs and accepts changing meetings',async t=>{
 assert.equal((await post(t,env,'/zoom','123456789',undefined,{origin:'https://example.org'}))[0],403);
 assert.equal((await post(t,env,'/zoom','12345abc9'))[0],400);
 for(const id of ['999999999','12345678901']){
   const [status,{jwt}]=await post(t,env,'/zoom',id);
   assert.equal(status,200);
   const claims=JSON.parse(Buffer.from(jwt.split('.')[1],'base64url'));
   assert.equal(claims.mn,id);
   assert.equal(claims.role,0);
 }
 assert.equal((await post(t,env,'/zoom','123456789'))[0],200);
});
test('mock and missing credentials fail closed',async t=>{
 assert.equal((await post(t,{},'/clip',''))[0],409);
 assert.equal((await post(t,{IRIS_MODE:'live'},'/clip',''))[0],503);
});
test('IRIS submits a clip and polls for a final result',async t=>{
 let n=0;
 const reply=await post(t,{IRIS_MODE:'live',SIGN_SPEAK_API_KEY:'fake'},'/clip','0000ftypmp42',async(url,options)=>{
 if(!n++) {assert.equal(JSON.parse(options.body).model,'iris.5.glance');return Response.json({status:'queued',id:'slrtx_x'});}
 assert.match(url,/translations\/slrtx_x$/);return Response.json({status:'completed',text:'Approved test'});
 });
 assert.deepEqual(reply,[200,{text:'Approved test'}]);
});
test('failed jobs cannot return partial text as final',async t=>{
 const reply=await post(t,{IRIS_MODE:'live',SIGN_SPEAK_API_KEY:'fake'},'/clip','0000ftypmp42',
   async()=>Response.json({status:'failed',text:'Not final'}));
 assert.equal(reply[0],502);
 assert.equal(reply[1].text,undefined);
});
test('realtime mint only returns the ephemeral credential',async t=>{
 const reply=await post(t,{IRIS_MODE:'live',SIGN_SPEAK_API_KEY:'fake'},'/realtime','',
   async(url,options)=>{
     assert.equal(options.headers['Sign-Speak-Beta'],'sign-activity-detection');
     const {session}=JSON.parse(options.body);
     assert.equal(session.slr.fps,15);
     assert.equal(session.slr.model,'iris.5.glance');
     assert.deepEqual(session.slr.interim,{model:'iris.5.glimpse',rate_hz:3});
     assert.deepEqual(session.slr.sign_activity_detection,{enabled:true,autotrigger:true});
     return Response.json({session,client_secret:{value:'one-call'},private:'ignored'});
   });
 assert.deepEqual(reply,[200,{clientSecret:'one-call',iceServers:[]}]);
});

test('hosted sign-in requires the configured domain and access code',async t=>{
 const config={...env,SIGNIT_HOST:'example.org',SIGNIT_ACCESS_KEY:'a'.repeat(32)};
 const headers={host:'example.org'};
 const send=()=>post(t,config,'/zoom','123456789',undefined,headers);
 assert.equal((await send())[0],401);
 headers.authorization='Bearer '+config.SIGNIT_ACCESS_KEY;
 assert.equal((await send())[0],200);
 headers.host='other.example.org';
 assert.equal((await send())[0],403);
});
