"use client";

import { flushSync } from "react-dom";
import { useRef, useState } from "react";
import { addProviderChoices, chooseAddProvider, type LaunchResult } from "./claude-cli-launch";
import { SettingsFeaturePane } from "@/features/settings/navigation/settings-pane";
import { ProviderSettingsLayout, providerConnectionStatus, ProviderSettingsRow } from "@/features/settings/sections/provider-settings-layout";
import { PlugZap, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { ProviderLogo } from "@/shared/model-picker/provider-logo";
import { cn } from "@/shared/ui/utils";
import { CustomSelect } from "@/features/settings/navigation/settings-navigation-controls";
import { Input } from "@/shared/ui/input";
import { API_KEY_URLS } from "@/features/settings/sections/provider-connection-types";
import { ClaudeCliSignIn } from "./claude-cli-sign-in";
import type { useProviderConnections } from "./use-provider-connections";
import type { ProviderConnection } from "./provider-connection-types";
export function ProviderConnectionsPane({ provider, backToSettings, setDeleteTarget }: {
  provider: ReturnType<typeof useProviderConnections>;
  backToSettings: (sectionId: string) => void;
  setDeleteTarget: (value: { type: "provider"; item: ProviderConnection }) => void;
}) {
  const {
    sortedProviderConnections,
    providerDefinitions,
    providerDraft,
    providerAdding,
    providersLoaded,
    providersError,
    providerBusy,
    providerConnections,
    editProviderConnection,
    resetProviderDraft,
    loadProviders,
    toggleProviderConnection,
    selectedProviderConnection,
    selectedProviderDefinition,
    testProviderConnection,
    selectProvider,
    selectableProviders,
    setProviderDraft,
    saveProviderConnection,
    connectProviderOAuth,
    setProviderAdding,
    oauthFlow,
    oauthCode,
    setOauthCode,
    submitOAuthCode,
    discoverProviderModels,
  } = provider;
  const launchRef = useRef<(() => void) | null>(null);
  const [addAttempt, setAddAttempt] = useState(0);
  const startAdd = () => { setAddAttempt(n => n + 1); resetProviderDraft(); };
  const choices = addProviderChoices(selectableProviders);
  const [handoff, setHandoff] = useState<{id: string; result: LaunchResult} | null>(null);
  const claudeCli = providerDraft.providerKey === "claude-code" && providerDraft.authType === "local";

  const providerPanel = (
<SettingsFeaturePane
 backLabel="Models"
 slot="providers-manager"
 onBack={() => backToSettings("settings-providers")}
 >
<div className="@container/providers min-w-0">
   <ProviderSettingsLayout
     connections={sortedProviderConnections}
     definitions={providerDefinitions}
     selectedId={providerDraft.id}
     adding={providerAdding}
     loaded={providersLoaded}
     error={providersError}
     busy={providerBusy}
     onSelect={id => {
       const connection = providerConnections.find(item => item.id === id);
       if (connection) editProviderConnection(connection);
     }}
     onAdd={startAdd}
     onRefresh={loadProviders}
     onToggle={async id => {
       const connection = providerConnections.find(item => item.id === id);
       if (connection) await toggleProviderConnection(connection);
     }}
   >
     {!providersLoaded && !providerConnections.length ? (
       <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading provider settings…</p>
     ) : !selectedProviderConnection && !providerAdding ? (
       <div className="flex min-h-64 flex-col items-center justify-center gap-3 text-center">
         <PlugZap aria-hidden="true" className="size-7 text-muted-foreground" />
         <p className="text-sm font-medium">Connect your first provider</p>
         <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">Add an API, account, CLI, or local connection.</p>
         <Button type="button" variant="outline" disabled={!providersLoaded || !providerDefinitions.length} onClick={startAdd}><Plus aria-hidden="true" className="size-4" /> Add provider</Button>
       </div>
     ) : (
       <div id="provider-connection-form" className="min-w-0">
         <div className="flex min-w-0 items-start justify-between gap-3 border-b border-border/60 pb-4">
           <div className="flex min-w-0 items-start gap-3">
             <ProviderLogo providerId={providerDraft.providerKey} className="mt-0.5 size-5 shrink-0" />
             <div className="min-w-0">
               <h4 className="break-words text-sm font-semibold">{providerAdding ? "Add provider" : selectedProviderConnection?.label}</h4>
               <p className="mt-1 text-xs text-muted-foreground">{selectedProviderDefinition?.name || providerDraft.providerKey}</p>
             </div>
           </div>
           {selectedProviderConnection ? (
             <Button type="button" size="sm" variant="outline" disabled={providerBusy || !providersLoaded || provider.checkingId != null} onClick={() => void testProviderConnection(selectedProviderConnection)}>
               <PlugZap aria-hidden="true" className="size-3.5" /> {provider.checkingId === selectedProviderConnection.id ? "Checking…" : claudeCli ? "Check sign-in" : "Test"}
             </Button>
           ) : null}
         </div>
         {selectedProviderConnection ? (
           <div className="border-b border-border/60 py-4">
             <p className="text-sm font-medium">Status</p>
             <p className={cn("mt-1 text-xs", selectedProviderConnection.enabled && selectedProviderConnection.lastError ? "text-destructive" : "text-muted-foreground")}>
               {providerConnectionStatus(selectedProviderConnection)}
               {selectedProviderConnection.lastCheckedAt ? ` · Checked ${new Date(selectedProviderConnection.lastCheckedAt).toLocaleString("en-GB")}` : ""}
             </p>
             {selectedProviderConnection.lastError ? <p className="mt-2 break-words text-xs text-destructive">{claudeCli ? "Could not verify Claude sign-in and load its model list. Check sign-in or refresh models to retry." : selectedProviderConnection.lastError}</p> : null}
           </div>
         ) : null}
         <fieldset disabled={providerBusy || !providersLoaded} className="min-w-0 disabled:opacity-60">
           <legend className="sr-only">Provider connection settings</legend>
           {providerAdding ? (
             <ProviderSettingsRow label="Provider">
               <CustomSelect value={choices.find(option => option.providerLogo === providerDraft.providerKey && option.method === providerDraft.authType)?.value ?? providerDraft.providerKey}
                 onValueChange={value => {
                   // Commit the new draft while the picker click still has browser activation.
                   chooseAddProvider(choices, value, (key, method) => flushSync(() => selectProvider(key, method)),
                     () => launchRef.current?.());
                 }} ariaLabel="Provider" className="w-full"
                 options={choices} />
             </ProviderSettingsRow>
           ) : null}
           <ProviderSettingsRow label="Display name" htmlFor="provider-display-name" description="The name shown in your model picker.">
             <Input id="provider-display-name" value={providerDraft.label} onChange={event => setProviderDraft(current => ({ ...current, label: event.target.value }))} aria-label="Connection name" />
           </ProviderSettingsRow>
           <ProviderSettingsRow label="Connection ID" htmlFor="provider-connection-id" description="A unique identifier for this connection.">
             <Input id="provider-connection-id" value={providerDraft.slug} onChange={event => setProviderDraft(current => ({ ...current, slug: event.target.value }))} disabled={Boolean(providerDraft.id)} aria-label="Connection ID" />
           </ProviderSettingsRow>
           <h5 className="pt-6 pb-1 text-sm font-semibold">Authentication</h5>
           <ProviderSettingsRow label="Method">
             <CustomSelect value={providerDraft.authType}
               onValueChange={authType => setProviderDraft(current => ({
                 ...current,
                 authType,
                 ...(current.providerKey === "claude-code" && current.label === "Claude Code" && authType === "local"
                   ? { label: "Claude Code CLI" }
                   : current.providerKey === "claude-code" && current.label === "Claude Code CLI" && authType === "oauth"
                     ? { label: "Claude Code" }
                     : {}),
               }))}
               ariaLabel="Authentication method" disabled={Boolean(providerDraft.id)} className="w-full"
               options={(selectedProviderDefinition?.authTypes || []).map(authType => ({
                 value: authType,
                 label: authType === "api_key"
                   ? (providerDraft.providerKey === "antigravity" ? "Gemini API key (SDK)" : "API key")
                   : authType === "oauth"
                     ? (providerDraft.providerKey === "antigravity" ? "OAuth (agy CLI)" : "OAuth")
                     : authType === "vertex_adc" ? "Google Vertex / ADC"
                       : authType === "account" ? "Official account credentials"
                         : authType === "local" ? (providerDraft.providerKey === "claude-code" ? "Official CLI login (subscription)" : "CLI on this machine") : "Local endpoint",
               }))} />
           </ProviderSettingsRow>
           {providerDraft.authType !== "local" && providerDraft.authType !== "vertex_adc" && providerDraft.authType !== "oauth" ? (
             <ProviderSettingsRow label={providerDraft.authType === "account" ? "Account credentials" : "API key"} htmlFor="provider-credential"
               description={selectedProviderConnection?.hasSecret ? "Leave blank to keep your saved credentials." : "Stored securely. This value is write-only."}>
               <Input id="provider-credential" type="password" value={providerDraft.secret}
                 onChange={event => setProviderDraft(current => ({ ...current, secret: event.target.value }))}
                 placeholder={providerDraft.authType === "account" ? "Paste auth.json content" : selectedProviderConnection?.hasSecret ? "Credentials saved" : "Enter API key"}
                 aria-label="Provider credential" autoComplete="new-password" />
               {providerDraft.authType === "api_key" && API_KEY_URLS[providerDraft.providerKey] ? (
                 <a href={API_KEY_URLS[providerDraft.providerKey]} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs text-primary underline underline-offset-2">
                   Get {selectedProviderDefinition?.name || "provider"} API key
                 </a>
               ) : null}
             </ProviderSettingsRow>
           ) : null}
           {providerDraft.authType === "vertex_adc" || (providerDraft.providerKey === "antigravity" && providerDraft.authType === "oauth") ? (
             <>
               <h5 className="pt-6 pb-1 text-sm font-semibold">Google Cloud</h5>
               <ProviderSettingsRow label="Project" htmlFor="provider-gcp-project" description={providerDraft.authType === "oauth" ? "Optional. Required for workspace accounts." : "Your Google Cloud project."}>
                 <Input id="provider-gcp-project" value={providerDraft.project} onChange={event => setProviderDraft(current => ({ ...current, project: event.target.value }))} aria-label="GCP project" />
               </ProviderSettingsRow>
               {providerDraft.authType === "vertex_adc" ? (
                 <ProviderSettingsRow label="Location" htmlFor="provider-gcp-location">
                   <Input id="provider-gcp-location" value={providerDraft.location} onChange={event => setProviderDraft(current => ({ ...current, location: event.target.value }))} placeholder="us-central1" aria-label="GCP location" />
                 </ProviderSettingsRow>
               ) : null}
             </>
           ) : providerDraft.providerKey !== "cursor" && providerDraft.providerKey !== "grok-build" && providerDraft.providerKey !== "opencode" && providerDraft.authType !== "oauth" && providerDraft.authType !== "local" ? (
             <>
               <h5 className="pt-6 pb-1 text-sm font-semibold">Connection</h5>
               <ProviderSettingsRow label="Base URL" htmlFor="provider-base-url" description="The API endpoint for this connection.">
                 <Input id="provider-base-url" value={providerDraft.baseUrl} onChange={event => setProviderDraft(current => ({ ...current, baseUrl: event.target.value }))} placeholder="https://api.example.com/v1" aria-label="Provider base URL" />
               </ProviderSettingsRow>
             </>
           ) : null}
           {claudeCli ? (
             <ClaudeCliSignIn launchRef={launchRef} key={providerDraft.id ? "saved:" + providerDraft.id : "new:" + addAttempt + ":" + providerDraft.slug} connectionId={providerDraft.id}
               disabled={!providersLoaded || providerBusy || (!providerDraft.id && !providerDraft.label.trim())}
               enrollment={provider.claudeCliEnrollment} create={provider.createClaudeCliConnection}
               initial={handoff?.id === providerDraft.id ? handoff.result : undefined} clearInitial={() => setHandoff(null)}
               onCreated={(connection, result) => {
                 setHandoff({ id: connection.id, result });
                 provider.selectCreatedClaudeCli(connection);
               }} />
           ) : selectedProviderDefinition?.setupHint ? <p className="mt-4 text-xs leading-relaxed text-muted-foreground">{selectedProviderDefinition.setupHint}</p> : null}
           <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border/60 pt-4">
             {providerDraft.authType === "oauth" ? (
               <>
                 {providerDraft.id ? <Button type="button" onClick={() => void saveProviderConnection()} disabled={providerBusy || !providersLoaded || !providerDraft.label.trim()}>{providerBusy ? "Saving…" : "Save changes"}</Button> : null}
                 <Button type="button" variant={providerDraft.id ? "outline" : "default"} onClick={() => void connectProviderOAuth()} disabled={providerBusy || !providersLoaded || !providerDraft.label.trim()}>
                   {providerBusy ? "Connecting…" : providerDraft.id ? "Reconnect OAuth" : "Connect via OAuth"}
                 </Button>
               </>
             ) : !claudeCli || providerDraft.id ? (
               <Button type="button" onClick={() => void saveProviderConnection()} disabled={providerBusy || !providersLoaded || !providerDraft.label.trim()}>
                 {providerBusy ? "Saving…" : providerDraft.id ? "Save changes" : "Save connection"}
               </Button>
             ) : null}
             {providerAdding ? (
               <Button type="button" variant="ghost" onClick={() => { setProviderAdding(false); setProviderDraft(current => ({ ...current, id: "", secret: "" })); }} disabled={providerBusy}>Cancel</Button>
             ) : null}
           </div>
         </fieldset>
                {oauthFlow ? (
                  <div className="space-y-3 rounded-lg border border-border/60 bg-muted/20 p-3">
                    <div>
                      <p className="text-sm font-medium">
                        OAuth: {oauthFlow.status}
                      </p>
                      {oauthFlow.instructions ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {oauthFlow.instructions}
                        </p>
                      ) : null}
                    </div>
                    {oauthFlow.authUrl ? (
                      <a
                        href={oauthFlow.authUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="block break-all text-xs text-primary underline underline-offset-2"
                      >
                        Open OAuth authorization link
                      </a>
                    ) : null}
                    {oauthFlow.userCode ? (
                      <div className="rounded-md border border-primary/30 bg-primary/10 px-3 py-2">
                        <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          Device code
                        </p>
                        <p className="mt-1 select-all font-mono text-xl font-semibold tracking-[0.18em] text-foreground">
                          {oauthFlow.userCode}
                        </p>
                      </div>
                    ) : null}
                    {oauthFlow.manualInputRequired ? (
                      <div className="flex gap-2">
                        <Input
                          value={oauthCode}
                          onChange={(event) => setOauthCode(event.target.value)}
                          placeholder="Code or complete callback URL"
                          aria-label="OAuth code or callback URL"
                        />
                        <Button type="button" onClick={() => void submitOAuthCode()} disabled={!oauthCode.trim()}>
                          Submit
                        </Button>
                      </div>
                    ) : null}
                    {oauthFlow.providerKey === "claude-code" ? (
                      <p className="text-xs text-amber-400">
                        Claude OAuth is an experimental personal-use flow and may conflict with Anthropic's current third-party usage restrictions.
                      </p>
                    ) : null}
                    {oauthFlow.providerKey === "antigravity" ? (
                      <p className="text-xs text-amber-400">
                        Antigravity OAuth uses the official agy CLI remote-login flow and stores its token profile per connection.
                      </p>
                    ) : null}
                    {oauthFlow.error ? (
                      <p className="text-xs text-red-400">{oauthFlow.error}</p>
                    ) : null}
                  </div>
                ) : null}

         {selectedProviderConnection ? (
           <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-4">
             <Button type="button" size="sm" variant="ghost" disabled={providerBusy || !providersLoaded} onClick={() => void discoverProviderModels(selectedProviderConnection)}>
               <RefreshCw aria-hidden="true" className="size-3.5" /> Refresh models
             </Button>
             <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={providerBusy || !providersLoaded} onClick={() => setDeleteTarget({ type: "provider", item: selectedProviderConnection })}>
               <Trash2 aria-hidden="true" className="size-3.5" /> Delete connection
             </Button>
           </div>
         ) : null}
       </div>
     )}
   </ProviderSettingsLayout>
 </div>
 </SettingsFeaturePane>
  );
  return providerPanel;
}
