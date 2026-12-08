// A custom page icon is a tiny self-contained still image, never a URL or
// attachment grant. It travels with normal note permissions, copies and archives.
export const NOTE_ICON_SIDE = 64;
export const NOTE_ICON_BYTES = 4096;
export const NOTE_IMAGE_TAG = "noteimg:";
export const MAX_NOTE_ICON = NOTE_IMAGE_TAG.length + 4*Math.ceil(NOTE_ICON_BYTES/3);
export function noteImageSource(value:string): string|null {
  if (!value.startsWith(NOTE_IMAGE_TAG)||value.length>MAX_NOTE_ICON) return null;
  const b64=value.slice(NOTE_IMAGE_TAG.length);
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b64))return null;
  let bin:string;
  try {bin=atob(b64);} catch {return null;}
  if (bin.length<26||bin.length>NOTE_ICON_BYTES||bin.slice(0,4)!=="RIFF"||bin.slice(8,12)!=="WEBP")return null;
  const n=(p:number)=>bin.charCodeAt(p);
  const u=(p:number,width:number)=>{let v=0;for(let i=0;i<width;i++)v+=n(p+i)*256**i;return v;};
  if(u(4,4)+8!==bin.length)return null;
  let image=false,alpha=false,extended=false;
  for(let at=12;at<bin.length;){
    const type=bin.slice(at,at+4),len=u(at+4,4),p=at+8;
    if(!len||p+len+(len%2)>bin.length)return null;
    if(type==="VP8X"&&at===12&&len===10){
      if(n(p)!==16 || u(p+1,3)!==0 || u(p+4,3)+1!==NOTE_ICON_SIDE || u(p+7,3)+1!==NOTE_ICON_SIDE)return null;
      extended=true;
    }else if(type==="ALPH"&&extended&&!image&&!alpha){alpha=true;}
    else if(type==="VP8 "&&!image){
      if(len<10 || (n(p)&1)!==0 || u(p+3,3)!==0x2a019d || (u(p+6,2)&16383)!==NOTE_ICON_SIDE || (u(p+8,2)&16383)!==NOTE_ICON_SIDE)return null;
      image=true;
    }else if(type==="VP8L"&&!image&&!extended){
      const size=u(p+1,4);
      if(len<5||n(p)!==47||(size&16383)+1!==NOTE_ICON_SIDE||((size>>>14)&16383)+1!==NOTE_ICON_SIDE||(size>>>29)!==0)return null;
      image=true;
    }else return null; // No animation, external data, or metadata chunks.
    at=p+len+(len%2);
  }
  return image&&(!extended||alpha)?"data:image/webp;base64,"+b64:null;
}
