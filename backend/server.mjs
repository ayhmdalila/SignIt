import { createServer } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const maxBytes = 8 * 1024 * 1024;
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');

export function meetingToken(env, meetingId, now = Math.floor(Date.now()/1000)) {
  const iat = now - 30, exp = now + 3600;
  const body = encode({alg:'HS256',typ:'JWT'}) + '.' +
    encode({appKey:env.ZOOM_CLIENT_ID,mn:meetingId,role:0,iat,exp,tokenExp:exp});
  return body + '.' + createHmac('sha256',env.ZOOM_CLIENT_SECRET).update(body).digest('base64url');
}

export function server(env, request = fetch) {
  const hosted=!!env.SIGNIT_HOST;
  const key=Buffer.from(env.SIGNIT_ACCESS_KEY||'');
  if(hosted && (key.length<32 || !/^[a-z0-9.-]+$/.test(env.SIGNIT_HOST))) throw Error('Configure hosted domain and a strong access key');
  return createServer(async (req,res) => {
    const reply = (code,data) => {
      res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(data));
    };
    const fail = (status,error) => reply(status,{error});
    if(hosted){
      const supplied=Buffer.from(req.headers.authorization||'');
      const expected=Buffer.concat([Buffer.from('Bearer '),key]);
      if(supplied.length!==expected.length || !timingSafeEqual(supplied,expected)) return fail(401,'Check SignIt access code.');
    }
    if (req.headers.host !== (env.SIGNIT_HOST||'127.0.0.1:8787') || req.headers.origin ||
        req.method !== 'POST' || req.headers['x-signit'] !== 'mobile') return fail(403,'Access denied');
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if(size > maxBytes) return fail(413,'Clip too large');
        chunks.push(chunk);
      }
      const data = Buffer.concat(chunks);
      if(req.url === '/zoom') {
        if(!env.ZOOM_CLIENT_ID || !env.ZOOM_CLIENT_SECRET)
          return fail(503,'Zoom development credentials missing');
        const meetingId = data.toString();
        if(!/^\d{9,11}$/.test(meetingId))
          return fail(400,'Enter a 9 to 11 digit Zoom meeting ID');
        return reply(200,{jwt:meetingToken(env,meetingId)});
      }
      if(!['/clip','/realtime'].includes(req.url)) return fail(404,'Unknown request');
      if(env.IRIS_MODE !== 'live') return fail(409,'Live recognition disabled on server');
      if(!env.SIGN_SPEAK_API_KEY) return fail(503,'Sign-Speak credentials missing');
      const live = req.url === '/realtime';
      if(!live && (data.length < 12 || data.toString('ascii',4,8) !== 'ftyp'))
        return fail(400,'Expected MP4 video');
      const model = 'iris.5.glance';
      const upstream = await request('https://api.sign-speak.com/v1/' +
          (live ? 'realtime/client_secrets' : 'sign/translations'), {
        method:'POST', signal:AbortSignal.timeout(45000),
        headers:{...(live?{'Sign-Speak-Beta':'sign-activity-detection'}:{}),Authorization:'Bearer '+env.SIGN_SPEAK_API_KEY,'Content-Type':'application/json'},
        body:JSON.stringify(live ? {session:{modalities:['slr'],slr:{model,fps:15,interim:{model:"iris.5.glimpse",rate_hz:3},sign_activity_detection:{enabled:true,autotrigger:true}}}} :
          {model,input:{data:data.toString('base64'),mime_type:'video/mp4'}})
      });
      if(!upstream.ok) return fail(502,'Sign-Speak request failed ('+upstream.status+')');
      let result = await upstream.json();
      for(let attempt=0; !live && ['queued','pending','processing','running','in_progress'].includes(result.status); attempt++) {
        if(attempt >= 25 || !/^slrtx_[a-zA-Z0-9_-]+$/.test(result.id))
          return fail(504,'Translation timed out');
        await new Promise(resolve=>setTimeout(resolve,1000));
        const poll = await request('https://api.sign-speak.com/v1/sign/translations/'+result.id,{
          headers:{...(live?{'Sign-Speak-Beta':'sign-activity-detection'}:{}),Authorization:'Bearer '+env.SIGN_SPEAK_API_KEY},signal:AbortSignal.timeout(10000)
        });
        if(!poll.ok) return fail(502,'Sign-Speak status failed ('+poll.status+')');
        result = await poll.json();
      }
      if(!live && result.status !== 'completed') return fail(502,'Recognition did not complete');
      const value = live ? result.client_secret?.value : result.text;
      if(typeof value !== 'string' || !value.trim()) return fail(502,'No usable Sign-Speak result');
      if(live && result.session?.slr?.sign_activity_detection?.autotrigger!==true)
        return fail(502,'Automatic recognition unavailable for this session');
      const iceServers=(result.ice_servers??[]).map(({urls,username,credential})=>({urls,username,credential}));
      return reply(200,live ? {clientSecret:value,iceServers} : {text:value,seconds:result.usage?.input_seconds});
    } catch { return fail(502,'Service unavailable or timed out'); }
  });
}

if(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  server(process.env).listen(process.env.SIGNIT_HOST?Number(process.env.PORT||8787):8787,
    process.env.SIGNIT_HOST?'0.0.0.0':'127.0.0.1',()=>console.log('SignIt backend ready'));
