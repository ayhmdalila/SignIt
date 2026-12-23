import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';

import {handle} from './provider.mjs';
export {meetingToken} from './provider.mjs';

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
    return handle(env,request,{url:req.url,body:req},reply);
  });
}

if(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  server(process.env).listen(process.env.SIGNIT_HOST?Number(process.env.PORT||8787):8787,
    process.env.SIGNIT_HOST?'0.0.0.0':'127.0.0.1',()=>console.log('SignIt backend ready'));
