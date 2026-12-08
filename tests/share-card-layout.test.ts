import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { shareOgPreset } from "../server/chats/share-og-layout";
import { shareImageResponse } from "../server/chats/share-og-image";

const shape = shareOgPreset("note", "View this notebook on Metis", true);
type Box = { left: number; top: number; width: number; height: number };
async function bounds(bytes: Buffer, box: Box, accept: (r: number, g: number, b: number) => boolean) {
  const {data, info} = await sharp(bytes).extract(box).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let l = info.width, t = info.height, r = -1, b = -1;
  for (let y=0; y<info.height; y++) for (let x=0; x<info.width; x++) {
    const off = (y*info.width+x)*info.channels;
    if (accept(data[off], data[off+1], data[off+2])) {
      l=Math.min(l,x); r=Math.max(r,x); t=Math.min(t,y); b=Math.max(b,y);
    }
  }
  assert.ok(r>=l && b>=t,"expected visible ink in the rendered slot");
  return {x:l+box.left,y:t+box.top,w:r-l+1,h:b-t+1};
}
const green = (r:number,g:number,b:number) => r<30 && g>220 && b<30;
const light = (r:number,g:number,b:number) => Math.min(r,g,b)>140;

test("actual note PNG repeats the chosen square icon and fits the entire banner without stretching", async () => {
  const png = async (width:number,height:number,color:string) => "data:image/png;base64," +
    (await sharp({create:{width,height,channels:4,background:color}}).png().toBuffer()).toString("base64");
  const title = "motion graphic lieder";
  const result = await shareImageResponse(title,shape,{title,
    icon:{kind:"image",src:await png(64,64,"#00ff00")},
    banner:{kind:"image",src:await png(200,100,"#ff0000"),fit:"contain",fade:false}});
  const bytes = Buffer.from(await result.arrayBuffer());
  assert.equal(bytes.readUInt32BE(16),1200); assert.equal(bytes.readUInt32BE(20),630);
  for (const slot of [shape.icon!,shape.rail!.icon]) {
    const area = await bounds(bytes,slot,green);
    assert.deepEqual([area.w,area.h],[slot.width,slot.height]);
  }
  const cover = await bounds(bytes,shape.banner!,(r,g,b) => r>220 && g<30 && b<30);
  assert.equal(cover.w,cover.h*2);
  assert.equal(cover.x+cover.w/2,shape.banner!.left+shape.banner!.width/2);
  const plus=await bounds(bytes,{left:1045,top:142,width:40,height:46},light);
  const more=await bounds(bytes,{left:1088,top:142,width:51,height:46},light);
  assert.ok(Math.abs((plus.y+plus.h/2)-(more.y+more.h/2))<=1);
  assert.ok(1148-(more.x+more.w)>=24,"right breathing room");
});

test("colored Lucide aliases render in both places without a banner; absent icon uses neutral fallback",async()=>{
  const preset=shareOgPreset("note","View this notebook on Metis");
  assert.equal(preset.banner,null); const title="مرحبا · A & B <notes> 🌿".repeat(4);
  const render=async(icon: {kind:"lucide";name:string;color:string}|null) =>
    Buffer.from(await (await shareImageResponse(title,preset,{title,icon,banner:null})).arrayBuffer());
  const custom=await render({kind:"lucide",name:"activity-square",color:"#00ff00"});
  for(const slot of [preset.rail!.icon,preset.icon!]) {
    const ink=await bounds(custom,slot,(r,g,b)=>g>r+20 && g>b+20);
    assert.ok(ink.w>=ink.h-2&&ink.w<=ink.h+2);
  }
  assert.notDeepEqual(await render(null),custom);
  await bounds(custom,preset.title,light);
});

test("short titles start at the native article or chat-heading inset, with no centered hero",async()=>{
  for (const kind of ["note","chat"] as const) {
    for (const hasCover of kind === "note" ? [false,true] : [false]) {
      const preset = shareOgPreset(kind, "View on Metis", hasCover);
      const note = kind === "note" ? { title:"Mix", icon:null, banner:hasCover ? {kind:"color" as const,color:"#765432"} : null } : undefined;
      const bytes = Buffer.from(await (await shareImageResponse("Mix",preset,note)).arrayBuffer());
      // At the bottom crop the application's surface continues, not its outer mat.
      const last = await sharp(bytes).extract({left:110,top:629,width:1,height:1}).removeAlpha().raw().toBuffer();
      assert.deepEqual([...last],[7,7,7]);
      if (kind === "chat") {
        assert.equal(preset.icons.length,0);
        assert.deepEqual(preset.labels.map(label => label.text),["View on Metis"]);
        assert.ok(preset.title.width >= 900);
      }
      const ink = await bounds(bytes,preset.title,light);
      assert.ok(Math.abs(ink.x - preset.title.left) <= 2 && Math.abs(ink.y - preset.title.top) <= 2);
      if (preset.icon) assert.equal(preset.icon.left,preset.title.left,"note icon and title share article inset");
      if (preset.banner) {
        assert.ok(preset.banner.left < preset.title.left && preset.banner.width > preset.title.width);
        assert.ok(preset.icon!.top > preset.banner.top + preset.banner.height);
      }
    }
  }
});
