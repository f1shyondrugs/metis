import { getAuthenticatedUserId,isAuthenticated } from "@/server/auth/auth";
import { REFERENCE_KINDS,type ReferenceKind } from "@/shared/references/reference-search";
import { searchReferences } from "@/server/workspaces/reference-search-server";
import { config } from "@/server/runtime/config";
import { callRemoteGatewayTool } from "@/server/devices/remote-gateway";
import { isHostAdmin, requireUserExecutionIdentity } from "@/server/auth/user-access";
import { mergeWorkspaceReferenceFiles, searchWorkspaceReferenceFiles } from "@/server/workspaces/workspace-reference-search";

export const runtime="nodejs";
export const dynamic="force-dynamic";

function workspaceHint(req: Request, name: string) {
 const raw = req.headers.get(name);
 if (!raw || raw.length > 12_288) return undefined;
 try { return decodeURIComponent(raw); } catch { return undefined; }
}

export async function GET(req:Request){
 if(!(await isAuthenticated(req)))return Response.json({error:"Unauthorized"},{status:401});
 const ownerId=await getAuthenticatedUserId(req);
 if(!ownerId)return Response.json({error:"Account context required"},{status:401});
 const url=new URL(req.url),kind=url.searchParams.get("kind") as ReferenceKind|null;
 if(kind && !(REFERENCE_KINDS as readonly string[]).includes(kind))return Response.json({error:"Unknown reference category"},{status:400});
 const rawKinds=url.searchParams.get("kinds");
 const kinds=rawKinds ? rawKinds.split(",") as ReferenceKind[] : undefined;
 if(kinds && (kinds.length>REFERENCE_KINDS.length || kinds.some(value=>!(REFERENCE_KINDS as readonly string[]).includes(value)) || (kind && !kinds.includes(kind))))return Response.json({error:"Unknown reference category"},{status:400});
 const currentChatId=url.searchParams.get("chatId")||"";
 const projectId=currentChatId ? undefined : url.searchParams.get("projectId")?.slice(0,200);
 try{
  const query=(url.searchParams.get("q")||"").trim().slice(0,kind==="file"?1000:200);
  const directory=kind==="file" ? workspaceHint(req,"x-metis-reference-directory") : undefined;
  const openFile=kind==="file" ? workspaceHint(req,"x-metis-reference-file") : undefined;
  const absolute=kind==="file" && query.startsWith("/");
  const workspace = async () => {
   try {
    const identity=requireUserExecutionIdentity(ownerId);
    const results = await searchWorkspaceReferenceFiles(identity.workspaceRoot,query,{directory,openFile},args=>
     callRemoteGatewayTool("file_search",args,{
      userId:ownerId,uid:identity.uid,gid:identity.gid,home:identity.home,osUsername:identity.username,
      workspaceRoot:identity.workspaceRoot,rootMappingAuthorized: identity.uid === 0, allowRoot: identity.uid === 0 && config.allowRootAgents,isHostAdmin:isHostAdmin(ownerId),
     }),req.signal);
    const current=requireUserExecutionIdentity(ownerId);
    return current.workspaceRoot===identity.workspaceRoot && current.username===identity.username
     && current.uid===identity.uid && current.gid===identity.gid ? results : [];
   } catch { return []; } // An unmapped account still has its previously authorized chat references.
  };
  const [payload,local]=await Promise.all([
   absolute ? {results:[],indexing:false}
    : searchReferences({ownerId,kind,kinds,currentChatId,projectId,query:query.slice(0,200)},req.signal),
   absolute || directory || openFile ? workspace() : [],
  ]);
  if(req.signal.aborted)return new Response(null,{status:499});
  const results=local.length?mergeWorkspaceReferenceFiles(local,payload.results):payload.results;
  return Response.json({...payload,results,currentChatId},{headers:{"Cache-Control":"private, no-store"}});
 }catch(error){
  if(error instanceof Error && error.name==="AbortError")return new Response(null,{status:499});
  return Response.json({error:"Could not load context. Try again."},{status:503});
 }
}
