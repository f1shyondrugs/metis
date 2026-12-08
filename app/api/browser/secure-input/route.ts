import { getAuthenticatedUserId } from "@/server/auth/auth";
import { activeProtectedQuestion } from "@/server/auth/active-protected-question";
import { ProtectedLoginError } from "@/server/auth/protected-login-errors";
import { browserLoginRequest, browserLoginSameOrigin } from "@/server/workspaces/browser-login-client";
import {questionBackend} from "@/services/browser-login/deployment-mode";
import {ordinaryLogin} from "@/server/workspaces/ordinary-login-adapter";
import { z } from "zod";
export const runtime="nodejs";
export const dynamic="force-dynamic";

export async function POST(req:Request) {
  const headers={"Cache-Control":"no-store"};
  if(!req.headers.get("cookie") || req.headers.has("x-chat-password"))return Response.json({error:"Unauthorized"},{status:401,headers});
  const owner=await getAuthenticatedUserId(req);
  if(!owner)return Response.json({error:"Unauthorized"},{status:401,headers});
  if(!browserLoginSameOrigin(req))return Response.json({error:"Forbidden"},{status:403,headers});
  try {
    const text=await req.text();if(Buffer.byteLength(text)>20000)throw Error();
    const body=z.object({questionId:z.string().uuid(),password:z.string().min(1).max(4096).optional(),username:z.string().min(1).max(512).optional(),email:z.string().email().max(320).optional(),persist:z.boolean().default(false)}).strict().parse(JSON.parse(text));
    const pending=activeProtectedQuestion(owner,body.questionId), secure=pending?.secure;
    if(!pending || !secure || secure.kind==="mcp" ||
       (secure.expiresAt!==null && !(Date.parse(secure.expiresAt)>Date.now())))throw Error();
    const required=secure.kind==="console"?["password"]as const:secure.fields??["password"];
    if(required.some(key=>!body[key as "password"|"username"|"email"])||secure.kind==="console"&&(body.username||body.email))throw Error();
    if(secure.kind==="console" && secure.expiresAt===null){
      await browserLoginRequest(owner,pending.chatId,"console_recheck",{requestId:secure.requestId},true);
      if(activeProtectedQuestion(owner,body.questionId)?.secure.requestId!==secure.requestId)throw Error();
    }
    if(secure.kind==="console")await browserLoginRequest(owner,pending.chatId,"console_fill",{requestId:secure.requestId,password:body.password,persist:body.persist},true);
    else if(questionBackend(secure.browserMode)==="legacy")await browserLoginRequest(owner,pending.chatId,"fill",{requestId:secure.requestId,password:body.password,username:body.username,email:body.email,persist:body.persist},true);
    else {
      const values=Object.fromEntries(Object.entries({password:body.password,username:body.username,email:body.email}).filter(([,v])=>v!==undefined));
      if(Object.keys(values).length!==required.length)throw Error();
      await ordinaryLogin.fill(owner,pending.chatId,secure.requestId,values,body.persist,()=>activeProtectedQuestion(owner,body.questionId)?.secure.requestId===secure.requestId);
    }
    body.password="";body.username="";body.email="";
    return Response.json({status:body.persist?"filled_and_saved":"filled_for_chat"},{headers});
  }catch(error){return Response.json({error:error instanceof ProtectedLoginError?error.message:"This protected form is no longer active. Check the current question in the chat."},{status:409,headers});}
}
