"use client";
import { modelAccountKey } from "@/shared/model-picker/model-account-groups";
import { Check, ChevronDown } from "lucide-react";
import { ProviderLogo } from "@/shared/model-picker/provider-logo";
import { ProjectModelLock } from "@/features/projects/project-model-select";
import { ModelOptionsMenu } from "@/shared/model-picker/model-options-menu";
import { ContextUsageText, PlanUsageGauge } from "@/features/chat/composer/quota-gauges";
import { Button } from "@/shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { Skeleton } from "@/shared/ui/skeleton";
import { type RuntimeMode } from "@/shared/contracts/runtime-mode";
import { ModeIcon, RuntimeModeIcon } from "@/features/chat/composer/mode-icons";
import { RUNTIME_MODE_OPTIONS } from "@/features/chat/session/chat-preference-contract";

type ComposerControlsFooterProps = {
  state: {
    modelsLoaded: boolean;
    selectedMode: import("@/server/db/store").AgentMode;
    modes: import("@/server/db/store").AgentMode[];
    runtimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access";
    projectModelLock: string | undefined;
    selectedModelLabel: string;
    selectedModel: import("@/shared/model-picker/model-types").ModelInfo | { id: string; displayName: string; providerId: string; providerName: string | undefined; connectionId: string | undefined; connectionLabel: string | undefined; contextWindow: number | undefined; };
    selectedAttrs: string;
    modelMenuOpen: boolean;
    modelId: string;
    modelParams: import("@/shared/model-picker/model-types").ModelParamSelection[];
    modelOptionLock: string | undefined;
    activeChatId?: string | null;
    contextReady: boolean;
    contextUsed: number;
    contextTotal: number;
    contextModelMaximum: number | undefined;
    contextEstimated: boolean;
    latestUsage: import("@/shared/model-picker/chat-context-usage").ContextSample | undefined;
    contextSelection: string | undefined;
    contextCompacting: boolean;
    selectedUsage: import("@/features/account/usage-display").UsageProvider | null;
    selectedUsageProviderName: string;
  };
  actions: {
    selectMode: (nextModeId: string) => Promise<void>;
    selectRuntimeMode: (nextRuntimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access") => Promise<void>;
    setModelMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setModelSearch: React.Dispatch<React.SetStateAction<string>>;
    setModelSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setModelProviderFilter: React.Dispatch<React.SetStateAction<string>>;
    renderModelDropdownContent: (align: "start" | "center") => React.JSX.Element;
    applyModelParams: (next: import("@/shared/model-picker/model-types").ModelParamSelection[], scope?: "chat") => void;
  };
};

export function ComposerControlsFooter({ state, actions }: ComposerControlsFooterProps) {
  const {
    modelsLoaded, selectedMode, modes, runtimeMode, projectModelLock, selectedModelLabel, selectedModel,
    selectedAttrs, modelMenuOpen, modelId, modelParams, modelOptionLock, contextReady, contextUsed,
    contextTotal, contextModelMaximum, contextEstimated, latestUsage, contextSelection,
    contextCompacting, selectedUsage, selectedUsageProviderName,
  } = state;
  const {
    selectMode, selectRuntimeMode, setModelMenuOpen, setModelSearch, setModelSearchOpen,
    setModelProviderFilter, renderModelDropdownContent, applyModelParams,
  } = actions;
  return (
      <div className="flex min-h-8 items-center px-1.5 md:min-h-7 md:px-1">
        {!modelsLoaded ? (
          <div className="flex items-center gap-2 px-1.5 text-xs text-muted-foreground/70" role="status" aria-label="Loading models">
            <Skeleton className="h-6 w-24 rounded-full bg-muted/60" />
            <span>Loading models…</span>
          </div>
        ) : (
          <div className="group/model flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
            {selectedMode ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Agent mode: ${selectedMode.name}`}
                    className="hidden h-7 min-w-0 max-w-[11rem] shrink-0 items-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 text-xs font-medium text-muted-foreground/75 hover:bg-muted/35 hover:text-foreground md:flex"
                    title={`${selectedMode.name} — ${selectedMode.description}`}
                  >
                    <ModeIcon mode={selectedMode} className="size-3.5 shrink-0" />
                    <span className="truncate">{selectedMode.name}</span>
                    <ChevronDown className="size-3 shrink-0 opacity-55" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" collisionPadding={8} className="w-[min(15rem,calc(100vw-1rem))] rounded-xl">
                  <div className="px-2 py-1.5 text-[11px] text-muted-foreground">Agent mode</div>
                  {modes.map((mode) => (
                    <DropdownMenuItem key={mode.id} onClick={() => void selectMode(mode.id)}>
                      <ModeIcon mode={mode} className="size-4" />
                      <span className="min-w-0 flex-1">
                        <span className="block">{mode.name}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">{mode.description}</span>
                      </span>
                      {mode.id === selectedMode.id ? <Check className="size-3.5" /> : null}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Runtime permissions: ${RUNTIME_MODE_OPTIONS.find((option) => option.value === runtimeMode)?.label || "Full access"}`}
                  className="hidden size-7 shrink-0 items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground/65 hover:bg-muted/35 hover:text-foreground md:flex md:h-7 md:w-auto md:max-w-32 md:gap-1.5 md:px-1.5"
                  title={`Runtime permissions: ${RUNTIME_MODE_OPTIONS.find((option) => option.value === runtimeMode)?.label || "Full access"}`}
                >
                  <RuntimeModeIcon mode={runtimeMode} className="size-3.5 shrink-0" />
                  <span className="hidden truncate md:inline">
                    {RUNTIME_MODE_OPTIONS.find((option) => option.value === runtimeMode)?.label || "Full access"}
                  </span>
                  <ChevronDown className="hidden size-3 shrink-0 opacity-60 md:block" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" collisionPadding={8} className="w-[min(15rem,calc(100vw-1rem))] rounded-xl">
                <div className="px-2 py-1.5 text-[11px] text-muted-foreground">Runtime permissions</div>
                {RUNTIME_MODE_OPTIONS.map((option) => (
                  <DropdownMenuItem
                    key={option.value}
                    title={option.value === "auto-accept-edits" ? "Accept file edits; ask before commands" : option.value === "auto" ? "Run file edits and commands automatically" : undefined}
                    onClick={() => void selectRuntimeMode(option.value)}
                  >
                    <RuntimeModeIcon mode={option.value} className="size-4" />
                    <span className="min-w-0 flex-1">{option.label}</span>
                    {option.value === runtimeMode ? <Check className="size-3.5" /> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {projectModelLock ? <ProjectModelLock message={projectModelLock} className="hidden min-w-0 max-w-[22rem] shrink md:inline-flex">
              <Button type="button" variant="ghost" size="sm" disabled aria-label={`Model: ${selectedModelLabel}`} className="h-7 min-w-0 max-w-full shrink gap-1.5 px-1.5 text-xs">
                <ProviderLogo providerId={selectedModel.providerId}/><span className="truncate">{selectedModelLabel} {selectedAttrs}</span>
              </Button>
            </ProjectModelLock> : (
            <DropdownMenu
              open={modelMenuOpen}
              onOpenChange={(open) => {
                setModelMenuOpen(open);
                if (!open) return;
                setModelSearch("");
                setModelSearchOpen(false);
                setModelProviderFilter(modelAccountKey({ id: modelId }));
              }}
            >
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="hidden h-7 min-w-0 max-w-[22rem] shrink justify-start gap-1.5 rounded-md px-1.5 text-xs font-normal text-foreground/90 hover:bg-muted/25 hover:text-foreground md:inline-flex"
                  title={`Model: ${selectedModelLabel}`}
                  aria-label={`Model: ${selectedModelLabel}${selectedAttrs ? " "+selectedAttrs : ""}`}
                >
                  {modelId ? <ProviderLogo providerId={selectedModel.providerId} /> : null}
                  <span className="min-w-0 truncate">
                    <span className="text-foreground">{selectedModelLabel}</span>
                    {selectedAttrs ? (
                      <span className="hidden text-muted-foreground md:inline">{" "}{selectedAttrs}</span>
                    ) : null}
                  </span>
                  <ChevronDown className="size-3 shrink-0 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              {renderModelDropdownContent("start")}
            </DropdownMenu>
            )}
            <span className="order-2 ml-auto flex size-8 shrink-0 items-center justify-center md:order-none md:ml-0 md:size-auto">
              <ModelOptionsMenu
                key={`${state.activeChatId ?? "draft"}:${selectedModel.id}`}
                model={selectedModel}
                allowCustomJson={Boolean(modelId)}
                modelParams={modelParams}
                onModelParamsChange={applyModelParams}
                modelLockReason={modelOptionLock}
                mobileComposerControls={{
                  modes,
                  selectedModeId: selectedMode?.id,
                  onModeChange: (nextModeId) => void selectMode(nextModeId),
                  runtimeMode,
                  runtimeOptions: RUNTIME_MODE_OPTIONS,
                  onRuntimeModeChange: (nextRuntimeMode) => void selectRuntimeMode(nextRuntimeMode as RuntimeMode),
                }}
                className="size-8 rounded-lg border-0 bg-transparent text-muted-foreground/55 hover:bg-muted/35 hover:text-foreground md:size-7 md:rounded-md"
              />
            </span>
            <div className="order-1 flex min-w-0 shrink-0 items-center gap-1 md:order-none md:ml-auto md:mr-1.5 md:gap-0.5">
              <div className="flex min-w-0 items-center gap-1 text-[10px] text-muted-foreground/45 md:hidden">
                <span className="shrink-0">Context</span>
                {contextReady ? <ContextUsageText
                  used={contextUsed}
                  total={contextTotal}
                  modelMaximum={contextModelMaximum}
                  estimated={contextEstimated}
                  measuredAt={contextEstimated ? undefined : latestUsage?.completedAt}
                  source={contextEstimated
                    ? "current chat estimate"
                    : latestUsage?.contextWindowSource === "runtime"
                      ? "provider context telemetry"
                      : "last model run"}
                  selectionLabel={contextSelection}
                  compacting={contextCompacting}
                  className="h-8 px-0.5 text-[10px] text-muted-foreground/70 hover:text-foreground"
                /> : <span aria-label="Context count unavailable">—</span>}
                <span aria-hidden="true" className="mx-0.5 h-3 w-px shrink-0 bg-border/55" />
                <span className="shrink-0">Usage</span>
                <PlanUsageGauge
                  provider={selectedUsage}
                  providerName={selectedUsageProviderName}
                  className="h-8 px-0.5 text-[10px]"
                />
              </div>
              {contextReady ? <ContextUsageText
                used={contextUsed}
                total={contextTotal}
                modelMaximum={contextModelMaximum}
                estimated={contextEstimated}
                measuredAt={contextEstimated ? undefined : latestUsage?.completedAt}
                source={contextEstimated
                  ? "current chat estimate"
                  : latestUsage?.contextWindowSource === "runtime"
                    ? "provider context telemetry"
                    : "last model run"}
                selectionLabel={contextSelection}
                compacting={contextCompacting}
                className="hidden h-7 px-0.5 text-[11px] text-muted-foreground/50 hover:text-foreground md:inline-flex"
              /> : <span className="hidden md:inline" aria-label="Context count unavailable">—</span>}
              {selectedModel.providerId === "claude-code" && <span className="hidden shrink-0 text-[10px] text-muted-foreground/60 md:inline">Usage</span>}
              <PlanUsageGauge
                provider={selectedUsage}
                providerName={selectedUsageProviderName}
                className="hidden h-7 px-1 text-[10px] md:inline-flex"
              />
            </div>
          </div>
        )}
      </div>
  );
}
