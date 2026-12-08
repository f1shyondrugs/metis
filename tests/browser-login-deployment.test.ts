import test from "node:test";
import assert from "node:assert/strict";
import {serviceProtocol} from "../services/browser-login/service-protocol";
import {loginDeploymentMode,questionBackend} from "../services/browser-login/deployment-mode";

test("configured protocols never downgrade a browser request; shared console and management remain on the original peer route",()=>{
  for(const op of ["list","named_vault_mutate","console_prepare","console_status","renew_input","forget_chat"])
    for(const mode of ["legacy","native-private"] as const)assert.equal(serviceProtocol(mode,"/",op),"engine");
  for(const op of ["prepare","prepare_named","action","owner_preview","fill","status","close"]){
    assert.equal(serviceProtocol("legacy","/",op),"engine");
    assert.throws(()=>serviceProtocol("native-private","/",op));
  }
  assert.throws(()=>serviceProtocol("legacy","/ordinary","prepare"));
  assert.equal(serviceProtocol("native-private","/ordinary",undefined),"ordinary");
  assert.throws(()=>serviceProtocol("native-private","/unknown","list"));
});
test("unmarked old questions remain legacy; mode switches cannot retarget pending handles",()=>{
  const old=process.env.METIS_ORDINARY_BROWSER_MODE;
  try {
    delete process.env.METIS_ORDINARY_BROWSER_MODE;
    assert.equal(questionBackend(),"legacy");assert.throws(()=>questionBackend("native-private"));
    process.env.METIS_ORDINARY_BROWSER_MODE="native-private";
    assert.throws(()=>questionBackend());assert.equal(questionBackend("native-private"),"native-private");
    assert.throws(()=>loginDeploymentMode("auto"));
  }finally{if(old===undefined)delete process.env.METIS_ORDINARY_BROWSER_MODE;else process.env.METIS_ORDINARY_BROWSER_MODE=old;}
});
