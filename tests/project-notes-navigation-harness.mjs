import fs from "node:fs";
import ts from "typescript";

function readSource(path) {
  return ts.createSourceFile(path, fs.readFileSync(new URL("../" + path, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function collect(tree, predicate) {
  const matches = [];
  function visit(node) {
    if (predicate(node)) matches.push(node);
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return matches;
}

function readFunction(tree, name) {
  const matches = tree.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  if (matches.length !== 1) throw Error(`Expected one ${name} in ${tree.fileName}`);
  return matches[0].getText(tree).replace(/^export /, "");
}

const shell = readSource("features/app-shell/app-shell.tsx");
const navigation = readSource("features/app-shell/use-shell-navigation-effects.tsx");
const routes = readSource("features/chat/session/chat-navigation.ts");
const homes = collect(shell, node => ts.isJsxSelfClosingElement(node) && node.tagName.getText(shell) === "ProjectHome");
const handler = homes[0]?.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(shell) === "onOpenNotes")?.initializer?.expression;
const routeUses = collect(shell, node => ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "useResolveChatRoute");
const prefix = routes.statements.find(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(item => item.name.getText(routes) === "PROJECT_ROUTE_PREFIX"));
if (homes.length !== 1 || !handler || routeUses.length !== 1 || !prefix) throw Error("Could not locate ProjectHome or its wired route effect.");

const routeImplementation = [
  prefix.getText(routes).replace(/^export /, ""),
  readFunction(routes, "parseProjectRouteId"),
  readFunction(navigation, "useResolveChatRoute"),
].join("\n");

export function notesNavigationHarnessSource() {
  return ts.transpileModule(`function createNotesNavigationHarness(){
  let url=new URL('http://fixture/?c=project%3Afixture-project');
  const state={notesOpen:false,focusedNoteId:null,projectHomeId:'fixture-project',workspaceOpen:true,workspaceFullscreen:true,automationsOpen:false,accountView:null,mobileNavOpen:true};
  let routeChatId='project:fixture-project',routeView=null;const authed=true,activeChatIncognito=false,activeChatIdRef={current:null},suppressNotesRouteRef={current:false},draftProjectIdRef={current:'fixture-project'};
  const window={get location(){return url;}};
  let notesWrites=0, pendingEffect;
  const setNotesOpen=value=>{notesWrites++;state.notesOpen=value;},setFocusedNoteId=value=>{state.focusedNoteId=value;},setProjectHomeId=value=>{state.projectHomeId=value;},
    setWorkspaceOpen=value=>{state.workspaceOpen=value;},setWorkspaceFullscreen=value=>{state.workspaceFullscreen=value;},
    setAutomationsOpen=value=>{state.automationsOpen=value;},setAccountView=value=>{state.accountView=value;},setMobileNavOpen=value=>{state.mobileNavOpen=value;};
  const setSidebarAllProjects=()=>{},persistActiveSnapshot=()=>{},setActiveChatId=()=>{},setDraftProjectId=()=>{},loadChat=()=>{},openDraft=()=>{};
  const navigateChat=id=>{url=new URL('http://fixture/?c='+encodeURIComponent(id));};
  const useEffect=callback=>{pendingEffect=callback;};
  ${routeImplementation}
  const onOpenNotes=${handler.getText(shell)};
  function applyRoute(){
   pendingEffect=undefined;
   useResolveChatRoute(()=>({
    authed,routeChatId,routeView,activeChatIdRef,persistActiveSnapshot,setAccountView,setNotesOpen,
    setAutomationsOpen,setWorkspaceOpen,setMobileNavOpen,setActiveChatId,setProjectHomeId,setSidebarAllProjects,
    setWorkspaceFullscreen,draftProjectIdRef,setDraftProjectId,suppressNotesRouteRef,loadChat,activeChatIncognito,
    notesOpen:state.notesOpen,automationsOpen:state.automationsOpen,openDraft,
   }),[]);
   if(!pendingEffect)throw Error('The production hook did not register a route effect.');
   pendingEffect();
  }
  function open(noteId){
   onOpenNotes(noteId);
   // First reconcile the old router props, then the new URL.
   const before=notesWrites;
   applyRoute();
   const staleRouteIgnored=notesWrites===before&&state.notesOpen;
   routeChatId=url.searchParams.get('c');routeView=url.searchParams.get('view');
   const afterStaleRoute=notesWrites;
   applyRoute();
   const notesRouteReconciled=notesWrites===afterStaleRoute+1&&state.notesOpen;
   return {...state,url:url.pathname+url.search,staleRouteIgnored,notesRouteReconciled};
  }
  return {open,state};
 }`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
}
