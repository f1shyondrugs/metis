import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,rmSync,symlinkSync} from "node:fs";
import {join} from "node:path";
import {assertRootPackageCode} from "../server/updates/linux-package-trust";
test("root updater refuses mutable helper/dependency code before Node launch",{skip:process.platform!=="linux" || process.getuid?.()!==0},()=>{
 const root=mkdtempSync("/opt/metis-root-updater-test-");
 try {
   for(const name of ["scripts","public/install","node_modules"])mkdirSync(join(root,name),{recursive:true,mode:0o755});
   writeFileSync(join(root,"package.json"),"{}");writeFileSync(join(root,"node"),"fixture",{mode:0o755});
   const helper=join(root,"scripts/helper.mjs");writeFileSync(helper,"fixture",{mode:0o600});
   assert.doesNotThrow(()=>assertRootPackageCode(root,join(root,"node")));
   chmodSync(helper,0o666);assert.throws(()=>assertRootPackageCode(root,join(root,"node")),/root-owned/);
   chmodSync(helper,0o600);symlinkSync("/tmp",join(root,"node_modules/foreign"));
   assert.throws(()=>assertRootPackageCode(root,join(root,"node")),/root-owned/);
 }finally{rmSync(root,{recursive:true,force:true})}
});
