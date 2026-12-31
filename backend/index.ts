import postgres from 'npm:postgres@3.4.5'
const sql=postgres(Deno.env.get('SUPABASE_DB_URL')!,{prepare:false,max:1,idle_timeout:5})
async function authorized(req:Request, digest:string){
  const key=req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
  if(!key)return false
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key))
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("")===digest
}
import { handle } from './provider.mjs'
Deno.serve(async req=>{
  const reply=(status:number,data:unknown)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
  if(req.method!=='POST'||req.headers.has('origin')||req.headers.get('x-signit')!=='mobile'||!await authorized(req,"a8605424665d5c8fbf5cf409082e87c49fbab04d0e470d52897ae6303996f3ae"))return reply(401,{error:'SignIt device not paired.'})
  const path=new URL(req.url).pathname.split('/').pop()
  if(!['zoom','clip','realtime'].includes(path??''))return reply(404,{error:'Unknown request'})
  try{
    const [row]=await sql`select decrypted_secret from vault.decrypted_secrets where name='signit_providers'`
    const env={...JSON.parse(row.decrypted_secret),IRIS_MODE:'live'}
    return await handle(env,fetch,{url:'/'+path,body:req.body??[]},reply)
  }catch{return reply(503,{error:'SignIt service unavailable.'})}
})
