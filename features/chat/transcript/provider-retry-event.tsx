import type { ProviderRetryPart } from "@/server/providers/provider-retry";
import { RunEventDivider } from "@/features/chat/run/run-event-divider";

export function ProviderRetryEvent({ event }: { event: ProviderRetryPart }) {
  return <RunEventDivider event={event} />;
}
