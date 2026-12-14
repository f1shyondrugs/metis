/** Contract between the web app and the desktop app's Discord Rich Presence. */
export type DiscordPresenceView = "chat" | "notes" | "calendar" | "automations" | "project";

export type DiscordPresenceContext = {
  view: DiscordPresenceView;
  provider: string;
  model: string;
  thinking: string;
  fast: boolean;
};

export type DiscordPresenceStats = {
  runningAgents: number;
  tokensToday: number;
  tokensWeek: number;
  tokensMonth: number;
};

export type DiscordSmallIcon = "section" | "provider" | "off";

export type DiscordPresenceSettings = {
  enabled: boolean;
  applicationId: string;
  showModel: boolean;
  showThinking: boolean;
  showFast: boolean;
  showAgents: boolean;
  showTokensToday: boolean;
  showTokensWeek: boolean;
  showTokensMonth: boolean;
  showSectionNames: boolean;
  sleepMode: boolean;
  smallIcon: DiscordSmallIcon;
  showElapsed: boolean;
  showButton: boolean;
};

export type DiscordPresenceCard = {
  details: string;
  state: string;
  largeImage: string;
  largeText: string;
  smallImage: string;
  smallText: string;
  startedAt: number;
  button: { label: string; url: string } | null;
};

export type DiscordPresenceSnapshot = {
  settings: DiscordPresenceSettings;
  status: "off" | "connecting" | "connected" | "unavailable" | "error";
  problem: string;
  preview: DiscordPresenceCard;
};

/** `null` clears a value the page reported earlier; a missing field keeps it. */
export type DiscordPresenceReport = {
  context?: DiscordPresenceContext | null;
  stats?: DiscordPresenceStats | null;
};
