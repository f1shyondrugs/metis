import sharp from "sharp";
import {getAuthenticatedUserId} from "@/server/auth/auth";
import {getNote} from "@/server/agents/shared-context";
import {browserLoginSameOrigin} from "@/server/workspaces/browser-login-client";
import {NOTE_ICON_BYTES,NOTE_ICON_SIDE,NOTE_IMAGE_TAG,noteImageSource} from "@/shared/references/note-image-icon";

export const runtime="nodejs";
const reply=(result:object,status=200)=>Response.json(result,{status,headers:{"Cache-Control":"private, no-store"}});
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
  const owner=await getAuthenticatedUserId(req);
  if(!owner)return reply({error:"Unauthorized"},401);
  if(!browserLoginSameOrigin(req))return reply({error:"Forbidden"},403);
  const {id}=await params;
  if(!getNote(id,owner))return reply({error:"Page not found."},404);
  if(req.headers.get("content-type")!=="image/png" || !req.body)return reply({error:"Expected a cropped PNG."},400);
  const max=64*1024;if(Number(req.headers.get("content-length"))>max)return reply({error:"Crop is too large."},413);
  try{
    const reader=req.body.getReader(), chunks:Uint8Array[]=[];let total=0;
    for(;;){const {done,value}=await reader.read();if(done)break;if((total+=value.byteLength)>max){await reader.cancel();return reply({error:"Crop is too large."},413);}chunks.push(value);}
    const png=Buffer.concat(chunks);
    if(png.length<33||!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||
       png.readUInt32BE(16)!==NOTE_ICON_SIDE||png.readUInt32BE(20)!==NOTE_ICON_SIDE)return reply({error:"Expected a square icon crop."},400);
    const bytes=await sharp(png,{limitInputPixels:NOTE_ICON_SIDE**2,failOn:"error"}).webp({quality:72,alphaQuality:70,effort:3}).toBuffer();
    const icon=NOTE_IMAGE_TAG+bytes.toString("base64");
    if(bytes.length>NOTE_ICON_BYTES||!noteImageSource(icon))return reply({error:"Could not encode this icon."},422);
    return getNote(id,owner)?reply({icon}):reply({error:"Page not found."},404);
  }catch{return reply({error:"Could not decode the icon crop."},400);}
}
