import postgres from 'npm:postgres@3.4.5'
import { handleZoomGateway } from './zoom-gateway.mjs'
import { gatewayTokenHash } from './web-gateway-key.mjs'

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 1, idle_timeout: 5 })
const reply = (status: number, data: unknown) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
const loadProvider = async () => {
  const [row] = await sql`select decrypted_secret from vault.decrypted_secrets where name='signit_providers'`
  return JSON.parse(row.decrypted_secret)
}
Deno.serve(async req => {
  if (!new URL(req.url).pathname.endsWith('/zoom-web')) return reply(404, { error: 'Not found' })
  return await handleZoomGateway(req, gatewayTokenHash, loadProvider, reply)
})
