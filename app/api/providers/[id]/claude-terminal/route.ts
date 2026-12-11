import { getAuthenticatedUserId } from "@/server/auth/auth";
import { getProviderConnection } from "@/server/providers/provider-connections";
import { isClaudeCliConnection } from "@/server/providers/claude-code/cli-login";
import { spawnPreparedClaude } from "@/server/providers/claude-code/prepared-runtime";
import { claudeTerminalPage, privateHeaders } from "@/server/providers/claude-code/terminal-page";
import { privateTerminalOrigin, boundedTerminalBody } from "@/server/providers/claude-code/terminal-request";
import { claudeTerminals, validTerminalKey } from "@/server/providers/claude-code/terminal-sessions";
import { openClaudeTerminal, terminalReasonHeader } from "@/server/providers/claude-code/terminal-failures";
import { logError } from "@/server/runtime/error-logs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 310;
type Context={params:Promise<{id:string}>};
// The reason header only distinguishes fixed causes (bad ticket vs. runtime start); it never carries details.
const deny=(status:number,reason?:string)=>new Response(null,{status,headers:reason?{...privateHeaders,[terminalReasonHeader]:reason}:privateHeaders});

async function owned(req:Request,context:Context) {
  const owner=await getAuthenticatedUserId(req);
  if (!owner) return {error:deny(401)};
  const id=(await context.params).id;
  const connection=getProviderConnection(id,owner);
  if (!connection || !isClaudeCliConnection(connection)) return {error:deny(404)};
  return {owner,id};
}
export async function GET(req:Request,context:Context) {
  const display=new URL(req.url).searchParams.get("display")==="1";
  // A static sandbox document has no authority or state, even if visited directly.
  if (!display) { const result=await owned(req,context); if(result.error)return result.error; }
  try {return await claudeTerminalPage(display);} catch {return deny(503);}
}
export async function POST(req:Request,context:Context) {
  if (!privateTerminalOrigin(req)) return deny(403);
  const target=await owned(req,context); if(target.error)return target.error;
  const body=await boundedTerminalBody(req);
  if (!body || !validTerminalKey(body.key)) return deny(400);
  const {owner,id}=target;
  if (body.action==="open") {
    const result=openClaudeTerminal(claudeTerminals,owner,id,body.key,()=>spawnPreparedClaude("login",owner,id),req.signal);
    if(!result.ok) {
      if(result.reason==="runtime") logError({level:"error",source:"api",userId:owner,message:"Claude private sign-in could not start the prepared runtime",context:{route:"claude-terminal",connectionId:id,reason:result.reason}});
      return deny(result.status,result.reason);
    }
    const opened=result.opened;
    return new Response(opened.stream,{headers:{...privateHeaders,"Content-Type":"application/octet-stream","X-Accel-Buffering":"no","X-Metis-Terminal-Session":opened.key}});
  }
  if(body.action==="close")return deny(claudeTerminals.close(owner,id,body.key)?204:410);
  if(body.action==="input" && typeof body.input==="string" && body.input.length>0 && body.input.length<=2048)
    return deny(claudeTerminals.input(owner,id,body.key,body.input)?204:410);
  return deny(400);
}
