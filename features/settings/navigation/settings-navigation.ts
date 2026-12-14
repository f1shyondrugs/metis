export type SettingsSection = { id: string; label: string; keywords?: string; parentSectionId?: string; desktopOnly?: boolean };
export const SETTINGS_SECTIONS: Record<string, SettingsSection[]> = {
  security: [
    { id: "settings-passkeys", label: "Passkeys", keywords: "passkey webauthn sign in login fingerprint biometrics security key pin passschlussel passschlüssel fingerabdruck sicherheitsschlüssel" },
    { id: "settings-credential-vault", label: "Credential Vault", keywords: "password credentials login vault security sicherheit zugangsdaten" },
  ],
  general: [
    { id: "settings-appearance", label: "Appearance", keywords: "theme colors colour midnight graphite nord forest sand paper gray grey dark light design custom json import export fonts spacing radius aussehen farben grau schrift abstand" },
    { id: "settings-attachments", label: "Attachments", keywords: "upload file size limit unlimited MB GB anhänge anhaenge dateigröße dateigrosse größe unbegrenzt" },
    { id: "settings-notifications", label: "Notifications", keywords: "sound cues finish sound custom audio browser push remote client toasts chat title server domain benachrichtigungen ton chat titel domäne" },
    { id: "settings-voice-input", label: "Voice & dictionary", keywords: "voice input microphone recording transcription speech dictation api key realtime mikrofon sprache diktat" },
    { id: "settings-dictionary", label: "Dictionary", parentSectionId: "settings-voice-input", keywords: "voice words spellings worter wörter worterbuch wörterbuch" },
    { id: "settings-browser", label: "Browser", keywords: "realtime preview stream fps viewport width height echtzeit breite hohe höhe" },
    { id: "settings-browser-storage", label: "Browser storage", parentSectionId: "settings-browser", keywords: "cookies persistent website sessions localstorage sessionstorage speicher sitzungen" },
    { id: "settings-application-logs", label: "Application logs", keywords: "diagnostics frontend browser API worker runtime errors remote audit protokolle diagnose" },
    { id: "settings-discord", label: "Discord", keywords: "discord rich presence status activity", desktopOnly: true },
    { id: "settings-links", label: "Website, GitHub & desktop download", keywords: "links website github source code webseite quellcode desktop app installer download herunterladen" },
  ],
  models: [
    { id: "settings-usage", label: "Usage", keywords: "quota cost limits tokens plan verbrauch kosten kontingent" },
    { id: "settings-providers", label: "Providers", keywords: "ai connections api key oauth credentials anbieter verbindungen schlüssel" },
    { id: "settings-model-chains", label: "Model Chains", keywords: "fallback routing order usage unavailable retry chain kette modelle" },
    { id: "settings-versions", label: "Versions", keywords: "cli installed version update versionen" },
  ],
  agent: [
    { id: "settings-agent-runtime", label: "Runtime & recovery", keywords: "settings einstellungen runtime unlimited minutes subagents project agents provider limits reset recovery retry errors automatic continuing laufzeit zeitlimit warten fehler fehlerbehandlung wiederholen" },
    { id: "settings-subagent-model", label: "Subagent model", keywords: "delegation standard model modell unteragent" },
    { id: "settings-token-compression", label: "Token compression", keywords: "context tool results chat history rtk caveman kompression kontext" },
    { id: "settings-memories", label: "Note Brain", keywords: "memories global memory facts preferences erinnerungen gedächtnis" },
  ],
  devices: [
    { id: "settings-remote-clients", label: "Remote clients", keywords: "devices pairing desktop pc windows linux macos permissions geräte verbinden" },
  ],
  chats: [
    { id: "settings-archived", label: "Archived chats", keywords: "restore archive archiv wiederherstellen" },
    { id: "settings-deleted", label: "Recently deleted", keywords: "deleted trash recycle bin restore recover chats gelöscht geloscht papierkorb wiederherstellen" },
    { id: "settings-shared", label: "Shared chats", keywords: "sharing public links teilen freigaben" },
    { id: "settings-import-transcript", label: "Import transcript", keywords: "chat import history codex jsonl verlauf importieren" },
    { id: "settings-quick-import", label: "Quick import", keywords: "import skills MCP Claude Codex Cursor configuration importieren" },
  ],
  admin: [
    { id: "settings-admin-tool-policy", label: "Security & permissions", keywords: "host tool policy terminal files allow block approval security sicherheit berechtigungen bestätigung" },
    { id: "settings-users", label: "Users", keywords: "accounts passwords access benutzer konten passwort" },
    { id: "settings-server-variables", label: "Server Variables", keywords: "advanced configuration environment env public address url domain server variablen erweiterte einstellungen serveradresse" },
  ],
};

export const SETTINGS_TABS = [
  { value: "general", label: "General", keywords: "allgemein" },
  { value: "security", label: "Security", keywords: "sicherheit" },
  { value: "models", label: "Models", keywords: "modelle" },
  { value: "agent", label: "Agent" },
  { value: "devices", label: "Devices", keywords: "geräte" },
  { value: "chats", label: "Chats", keywords: "archive deleted trash sharing chats" },
  { value: "admin", label: "Admin" },
  { value: "updates", label: "Updates", keywords: "automatic schedule channel stable beta releases aktualisierung automatisch zeitplan" },
] as const;

export function visibleSettingsTabs(isHostAdmin: boolean) {
  return SETTINGS_TABS.filter(tab => isHostAdmin || tab.value !== "admin");
}

/** `desktop` adds the pages that only work inside the desktop app. */
export function visibleSettingsSections(tab: string, isHostAdmin: boolean, desktop = false) {
  if (tab === "admin" && !isHostAdmin) return [];
  return (SETTINGS_SECTIONS[tab] || []).filter(item => desktop || !item.desktopOnly);
}

export function settingsOverviewSections(tab: string, isHostAdmin: boolean, desktop = false) {
  return visibleSettingsSections(tab, isHostAdmin, desktop).filter(item => !item.parentSectionId);
}

export type SettingsSearchEntry = {
  id: string;
  tab: string;
  label: string;
  category: string;
  keywords?: string;
  sectionId?: string;
};

export function settingsSearchEntries(isHostAdmin: boolean, desktop = false): SettingsSearchEntry[] {
  return visibleSettingsTabs(isHostAdmin).flatMap(tab => {
    const category = tab.label;
    return [
      { id: tab.value, tab: tab.value, label: category, category: "Settings", keywords: "keywords" in tab ? tab.keywords : undefined },
      ...visibleSettingsSections(tab.value, isHostAdmin, desktop).map(item => ({
        id: item.id, tab: tab.value, sectionId: item.id, label: item.label, category, keywords: item.keywords,
      })),
    ];
  });
}

function normalize(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase().trim();
}

export function searchSettings(entries: readonly SettingsSearchEntry[], query: string): SettingsSearchEntry[] {
  const normalized = normalize(query);
  const terms = normalized.split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return entries
    .map((entry, order) => {
      const label = normalize(entry.label);
      const text = normalize([entry.label, entry.category, entry.keywords].filter(Boolean).join(" "));
      const score = label === normalized ? 0 : label.startsWith(normalized) ? 1 : label.includes(normalized) ? 2 : 3;
      return { entry, order, score, matches: terms.every(term => text.includes(term)) };
    })
    .filter(item => item.matches)
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .map(item => item.entry);
}
