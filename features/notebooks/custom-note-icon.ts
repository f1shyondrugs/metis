import {parseImageFraming} from "@/shared/attachments/image-framing";
import {NOTE_ICON_SIDE,noteImageSource} from "@/shared/references/note-image-icon";

export async function makeIconPreview(file:File){
  if (!file.size || file.size>12*1024*1024)throw Error("Choose an image smaller than 12 MB.");
  const b=new Uint8Array(await file.slice(0,12).arrayBuffer());
  const png=[137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v),jpg=b[0]===255&&b[1]===216&&b[2]===255;
  const webp=String.fromCharCode(...b.slice(0,4))==="RIFF"&&String.fromCharCode(...b.slice(8,12))==="WEBP";
  if(!png&&!jpg&&!webp)throw Error("Choose a PNG, JPEG or WebP image.");
  return URL.createObjectURL(file);
}
export async function createCroppedNoteIcon(id:string,url:string,framed:string,signal:AbortSignal){
  const {source,framing,valid}=parseImageFraming(framed);
  if(!valid || source!==url || !url.startsWith("blob:") || !framing)throw Error("Invalid crop.");
  const img=new Image();img.src=url;await img.decode();
  if(!img.naturalWidth||!img.naturalHeight||img.naturalWidth*img.naturalHeight>24_000_000)throw Error("The image must be smaller than 24 megapixels.");
  const side=NOTE_ICON_SIDE,canvas=document.createElement("canvas");canvas.width=side;canvas.height=side;
  const ctx=canvas.getContext("2d");if(!ctx)throw Error("Image processing unavailable.");
  const w=img.naturalWidth,h=img.naturalHeight;
  if(framing.mode==="crop"){
    const a=framing.area;ctx.drawImage(img,w*a.x/100,h*a.y/100,w*a.width/100,h*a.height/100,0,0,side,side);
  }else{
    const k=side/Math.max(w,h);ctx.drawImage(img,(side-k*w)/2,(side-k*h)/2,w*k,h*k);
  }
  const png=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("Could not crop image.")),"image/png"));
  const res=await fetch("/api/notes/"+encodeURIComponent(id)+"/icon-image",{method:"POST",headers:{"Content-Type":"image/png"},body:png,signal});
  const body=await res.json().catch(()=>({}));if(!res.ok||typeof body.icon!=="string"||!noteImageSource(body.icon))throw Error(body.error||"Could not save icon.");
  return body.icon as string;
}
