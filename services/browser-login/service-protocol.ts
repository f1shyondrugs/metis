// Native deployments keep non-browser operations but do not expose legacy browsing.
const privateOperations=new Set(["list","create","update","delete","vault_list","named_vault_list","named_vault_mutate","inspect_console",
  "console_prepare","console_prepare_named","console_elevate","console_recheck","console_fill","console_status","console_read","console_input","console_close","renew_input","forget_chat"]);

/** Called only after the external UID/PID checked peer broker has admitted the web app.
 * Body fields can never select a mode or turn a legacy operation into an ordinary one. */
export function serviceProtocol(mode:"native-private"|"legacy", path:string|undefined, operation:unknown) {
  if(path==="/ordinary" && mode==="native-private")return "ordinary";
  if(path==="/" && (mode==="legacy" || typeof operation==="string" && privateOperations.has(operation)))return "engine";
  throw Error("Unsupported operation");
}
