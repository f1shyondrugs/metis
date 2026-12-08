import { lstatSync, realpathSync, readdirSync } from "node:fs";
import path from "node:path";

// A root launcher must establish trust BEFORE starting a second Node process
// that imports code from the release. Never sudo an operator's writable checkout.
export function assertRootPackageCode(root: string, executable: string) {
  const die=()=>{throw Error("Root package updates require root-owned, non-writable release code and a trusted Node runtime.");};
  function trustedPath(target: string) {
    if (!path.isAbsolute(target) || realpathSync(target)!==target) return die();
    for(let p=target;;p=path.dirname(p)) {
      const s=lstatSync(p); if(s.uid!==0 || (s.mode&0o022) || (p!==target && !s.isDirectory()))return die();
      if(p==="/") break;
    }
  }
  trustedPath(root);trustedPath(executable);
  if(!lstatSync(executable).isFile())die();
  const visited=new Set<string>();
  const check=(file:string,boundary:string):void=>{
    const s=lstatSync(file);
    if(s.uid!==0)die();
    if(s.isSymbolicLink()){
      const dest=realpathSync(file);
      if(!dest.startsWith(boundary+path.sep))die();
      if(!visited.has(dest)){trustedPath(dest);check(dest,boundary);}
      return;
    }
    if(s.mode&0o022)die();
    if(visited.has(file))return;
    if(visited.size>500000)die();
    visited.add(file);
    if(s.isDirectory())for(const item of readdirSync(file))check(path.join(file,item),boundary);
    else if(!s.isFile())die();
  };
  for(const name of ["package.json","scripts","public/install","node_modules"]){
    const base=path.join(root,name);trustedPath(base);check(base,base);
  }
}
