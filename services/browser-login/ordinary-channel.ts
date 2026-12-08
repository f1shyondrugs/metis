import {createPublicKey,diffieHellman,generateKeyPairSync,hkdfSync,type KeyObject} from "node:crypto";

// Private transport between two trusted adapters; public keys, never private keys,
// cross the peer-checked socket. The existing vetted AES-GCM envelope handles data.
export function newOrdinaryPeer() {
 const {privateKey,publicKey}=generateKeyPairSync("x25519");
 return {privateKey,publicKey:publicKey.export({format:"der",type:"spki"}).toString("base64url")};
}
export function ordinaryKey(privateKey:KeyObject,wire:unknown,binding:string,id:string) {
 if(typeof wire!=="string"||wire.length!==59||!/^[A-Za-z0-9_-]+$/.test(wire))throw Error("Invalid recipient");
 const der=Buffer.from(wire,"base64url"),peer=createPublicKey({key:der,format:"der",type:"spki"});
 if(peer.asymmetricKeyType!=="x25519"||der.toString("base64url")!==wire)throw Error("Invalid recipient");
 const secret=diffieHellman({privateKey,publicKey:peer});
 try {return Buffer.from(hkdfSync("sha256",secret,Buffer.from(id),Buffer.from("metis:browser:field-delivery:v1:"+binding),32));}
 finally{secret.fill(0);}
}
export type OrdinaryField="username"|"email"|"password";
export type OrdinaryTarget={owner:string;chat:string;origin:string;targetId:string;fields:readonly OrdinaryField[];credentialId?:string};
export const canonicalTarget=(t:OrdinaryTarget)=>JSON.stringify([t.owner,t.chat,t.origin,t.targetId,t.fields,t.credentialId??null]);
