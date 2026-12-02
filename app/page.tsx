import { Suspense } from "react";
import AppShell from "@/features/app-shell/app-shell";
import { config } from "@/server/runtime/config";

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-dvh items-center justify-center text-sm text-muted-foreground">
          …
        </main>
      }
    >
      <AppShell defaultCwd={config.agentCwd} />
    </Suspense>
  );
}
