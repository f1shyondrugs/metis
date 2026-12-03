"use client";

import { Check, Link2, Pin, Search, X } from "lucide-react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { ModelChain } from "@/server/providers/model-chain-types";
import type { ModelInfo } from "@/shared/model-picker/model-types";
import { modelAccountKey, modelMatchesAccount, type ModelAccountGroup } from "@/shared/model-picker/model-account-groups";
import { contextWindowForModel } from "@/shared/model-picker/context-window";
import { modelDisplayName } from "@/shared/model-picker/model-display";
import { ProviderLogo } from "@/shared/model-picker/provider-logo";
import { modelForSelection } from "@/shared/model-picker/model-selection";
import { modelKey, parseModelKey } from "@/shared/model-picker/types";
import { Button } from "@/shared/ui/button";
import { DropdownMenuContent, DropdownMenuItem } from "@/shared/ui/dropdown-menu";
import { Input } from "@/shared/ui/input";
import { cn } from "@/shared/ui/utils";

type Props = {
  align: "start" | "center";
  models: ModelInfo[];
  modelId: string;
  selectedModelId: string;
  availableProviders: ModelAccountGroup[];
  lastModelByProvider: Record<string, string>;
  favoriteModelKeys: string[];
  modelLocked: boolean;
  search: {
    value: string;
    onChange: (value: string) => void;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    inputRef: RefObject<HTMLInputElement | null>;
    providerFilter: string;
    setProviderFilter: (provider: string) => void;
    customModelInputs: Record<string, string>;
    setCustomModelInputs: Dispatch<SetStateAction<Record<string, string>>>;
  };
  chains: {
    catalog: { chains: ModelChain[]; error: string; refresh: () => void };
    selected: { chain: ModelChain | null; error: string; refresh: () => void };
    selectionBusy: boolean;
    select: (chain: ModelChain) => void;
  };
  selectModel: (id: string) => void;
  toggleFavoriteModel: (id: string) => void;
  closeMenus: () => void;
};

export function ChatModelMenuContent({
  align, models, modelId, selectedModelId, availableProviders, lastModelByProvider,
  favoriteModelKeys, modelLocked, search, chains, selectModel, toggleFavoriteModel, closeMenus,
}: Props) {
  const {
    value: modelSearch, onChange: setModelSearch, open: modelSearchOpen,
    onOpenChange: setModelSearchOpen, inputRef: modelSearchRef,
    providerFilter: modelProviderFilter, setProviderFilter: setModelProviderFilter,
    customModelInputs, setCustomModelInputs,
  } = search;
  const { catalog: modelChains, selected: chatModelChain, selectionBusy: chainSelectionBusy, select: selectChain } = chains;
  const selectedKey = parseModelKey(modelId);
  const normalizedModelSearch = modelSearch.trim().toLowerCase();
  const providerQueryMatch = normalizedModelSearch.match(/^([a-z0-9_-]+):(.*)$/);
  const providerQuery = providerQueryMatch &&
    availableProviders.some((provider) => provider.providerId === providerQueryMatch[1])
    ? providerQueryMatch[1]
    : null;
  const effectiveProviderFilter = providerQuery || (modelProviderFilter === "chains" && !modelChains.chains.length ? "all" : modelProviderFilter);
  const matchingChains = effectiveProviderFilter === "all" || effectiveProviderFilter === "chains"
    ? modelChains.chains.filter(chain => (chain.name + " " + chain.steps.map(step => modelForSelection(models, step.modelId)?.displayName || step.modelId).join(" ")).toLowerCase().includes(normalizedModelSearch)) : [];
  const modelSearchTerm = providerQuery
    ? providerQueryMatch?.[2].trim() || ""
    : normalizedModelSearch;
  const providerModels = effectiveProviderFilter === "all"
    ? models
    : models.filter((model) => modelMatchesAccount(model, effectiveProviderFilter));
  const matchingModels = providerModels.filter((model) =>
    `${model.displayName} ${model.id} ${model.description || ""} ${model.providerName || ""} ${model.connectionLabel || ""}`
      .toLowerCase()
      .includes(modelSearchTerm),
  );
  const customPinnedEntries = favoriteModelKeys
    .filter((key) => !models.some((model) => model.id === key))
    .map((key) => {
      const parsed = parseModelKey(key);
      const provider = availableProviders.find((entry) => entry.value === modelAccountKey({ id: key }));
      return {
        id: key,
        displayName: parsed.modelId,
        providerId: parsed.providerKey,
        providerName: provider?.label || parsed.providerKey,
        connectionId: parsed.connectionId,
        connectionLabel: provider?.label,
        source: "discovered" as const,
        contextWindow: contextWindowForModel({ id: parsed.modelId, displayName: parsed.modelId }),
      } satisfies ModelInfo;
    })
    .filter((model) =>
      modelMatchesAccount(model, effectiveProviderFilter) &&
      `${model.displayName} ${model.id} ${model.providerName || ""}`
        .toLowerCase()
        .includes(modelSearchTerm),
    );
  const favoriteEntries = effectiveProviderFilter === "all"
    ? [
        ...matchingModels.filter((model) => favoriteModelKeys.includes(model.id)),
        ...customPinnedEntries,
      ]
    : [];
  const featuredIds = new Set(favoriteEntries.map((entry) => entry.id));
  const groupedModels = new Map<string, ModelAccountGroup & { models: ModelInfo[] }>();
  if (!modelSearchTerm || effectiveProviderFilter !== "all") {
    for (const provider of availableProviders) {
      if (effectiveProviderFilter !== "all" && provider.value !== effectiveProviderFilter && provider.providerId !== effectiveProviderFilter) continue;
      groupedModels.set(provider.value, { ...provider, models: [] });
    }
  }
  for (const model of matchingModels.filter((entry) => !featuredIds.has(entry.id))) {
    const accountKey = modelAccountKey(model);
    const group = groupedModels.get(accountKey);
    if (group) {
      group.models.push(model);
    } else {
      const account = availableProviders.find(provider => provider.value === accountKey)!;
      groupedModels.set(accountKey, { ...account, models: [model] });
    }
  }

  function chooseCustomModel(providerId: string, connectionId?: string) {
    const accountKey = connectionId ? providerId + ":" + connectionId : providerId;
    const customId = customModelInputs[accountKey]?.trim();
    if (!customId) return;
    const nextId = modelKey(providerId, customId, connectionId);
    void selectModel(nextId);
    setModelSearch("");
    closeMenus();
  }

  function renderModelOption(model: ModelInfo) {
    const favorite = favoriteModelKeys.includes(model.id);
    return (
      <DropdownMenuItem
        key={model.id}
        data-model-selected={model.id === selectedModelId ? "true" : "false"}
        onClick={() => {
          void selectModel(model.id);
          setModelSearch("");
        }}
        className="flex items-center gap-2"
      >
        <Check
          className={cn(
            "size-3.5 shrink-0",
            model.id === selectedModelId ? "opacity-100" : "opacity-0",
          )}
        />
        <ProviderLogo providerId={model.providerId} />
        <span className="min-w-0 flex-1 truncate">
          {modelDisplayName(model)}
          {model.connectionLabel || model.providerName ? (
            <span className="ml-1 text-[10px] text-muted-foreground">
              · {model.connectionLabel || model.providerName}
            </span>
          ) : null}
        </span>
        <button
          type="button"
          className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground"
          aria-label={favorite ? `Unpin ${model.displayName}` : `Pin ${model.displayName}`}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            toggleFavoriteModel(model.id);
          }}
        >
          <Pin className={cn("size-3", favorite ? "fill-current text-primary" : "")} />
        </button>
      </DropdownMenuItem>
    );
  }

  return (
    <DropdownMenuContent
      align={align}
      collisionPadding={8}
      data-model-menu="selector"
      className="w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] rounded-xl p-1.5 sm:w-72 sm:p-1"
    >
      <div className="p-1.5">
        {modelSearchOpen ? (
          <div className="flex items-center gap-1">
            <Input
              ref={modelSearchRef}
              value={modelSearch}
              onChange={(event) => setModelSearch(event.target.value)}
              placeholder="Search or provider:model…"
              aria-label="Search models"
              className="h-10 flex-1 text-sm sm:h-8 sm:text-xs"
              onKeyDown={(event) => event.stopPropagation()}
            />
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              className="size-8 shrink-0"
              aria-label="Close model search"
              onClick={() => {
                setModelSearch("");
                setModelSearchOpen(false);
              }}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 w-full justify-start gap-2 px-2 text-xs font-normal text-muted-foreground"
            onClick={() => setModelSearchOpen(true)}
          >
            <Search className="size-3.5" />
            Search models
          </Button>
        )}
      </div>
      <div className="flex gap-1 overflow-x-auto border-b border-border/60 px-1 pb-1">
        {[
          { value: "all", providerId: "", label: "All" },
          ...(modelChains.chains.length ? [{ value: "chains", providerId: "", label: "Chains" }] : []),
          ...availableProviders,
        ].map((provider) => (
          <button
            key={provider.value}
            type="button"
            aria-pressed={effectiveProviderFilter === provider.value}
            className={cn(
              "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] transition-colors",
              effectiveProviderFilter === provider.value
                ? "bg-muted text-foreground ring-1 ring-border/70"
                : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
            )}
            onClick={() => {
              setModelProviderFilter(provider.value);
              setModelSearch("");
              if (provider.value === "all" || provider.value === "chains") return;
              const rememberedModelId = lastModelByProvider[provider.value];
              if (
                rememberedModelId &&
                rememberedModelId !== modelId &&
                modelMatchesAccount({ id: rememberedModelId }, provider.value) &&
                models.some((model) => model.id === rememberedModelId)
              ) {
                void selectModel(rememberedModelId);
              }
            }}
          >
            {provider.value === "all" ? null : provider.value === "chains" ? <Link2 className="size-3" aria-hidden="true"/> : <ProviderLogo providerId={provider.providerId} className="size-3" />}
            {provider.label}
          </button>
        ))}
      </div>
      <div className="max-h-[min(52dvh,24rem)] overflow-y-auto sm:max-h-60">
        {matchingChains.length ? <div aria-label="Model chains"><p className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground"><Link2 className="size-3"/>Chains</p>{matchingChains.map(chain => <DropdownMenuItem key={chain.id} disabled={chainSelectionBusy || modelLocked} className="min-h-11 gap-2" onSelect={() => { closeMenus(); void selectChain(chain); }}><Check className={cn("size-3.5 shrink-0", chatModelChain.chain?.id === chain.id ? "opacity-100" : "opacity-0")}/><Link2 className="size-4 shrink-0"/><span className="min-w-0"><span className="block truncate text-xs">{chain.name}</span><span className="block truncate text-[10px] text-muted-foreground">{chain.steps.map(step => modelForSelection(models, step.modelId)?.displayName || step.modelId).join(" → ")}</span></span></DropdownMenuItem>)}</div> : null}
        {chatModelChain.error && <p role="alert" className="px-2.5 py-2 text-xs text-destructive">{chatModelChain.error}<button type="button" className="ml-2 underline" onClick={chatModelChain.refresh}>Retry</button></p>}
        {modelChains.error && <p role="alert" className="px-2.5 py-2 text-xs text-destructive">{modelChains.error}<button type="button" className="ml-2 underline" onClick={modelChains.refresh}>Retry</button></p>}
        {favoriteEntries.length ? (
          <div>
            <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              <Pin className="size-3 fill-current text-primary" aria-hidden="true" />
              Pinned
            </div>
            {favoriteEntries.map(renderModelOption)}
          </div>
        ) : null}
        {[...groupedModels.entries()].map(([accountKey, group]) => {
          const { providerId, connectionId } = group;
          const pinnedCustom = customPinnedEntries.find((model) => modelAccountKey(model) === accountKey);
          const customValue =
            customModelInputs[accountKey] ||
            pinnedCustom?.displayName ||
            (modelAccountKey({ id: modelId }) === accountKey && !models.some((model) => model.id === modelId)
              ? selectedKey.modelId
              : "");
          const customKey = customValue.trim()
            ? modelKey(providerId, customValue.trim(), connectionId)
            : "";
          const customPinned = customKey ? favoriteModelKeys.includes(customKey) : false;
          return (
            <div key={accountKey}>
              <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                <ProviderLogo providerId={providerId} className="size-3" />
                {group.label}
              </div>
              {group.models.map(renderModelOption)}
              <div className="py-1">
                <div className="flex items-center gap-1.5 rounded-md px-1.5 py-1">
                  <Check className={cn("size-3.5 shrink-0", modelId === customKey ? "opacity-100" : "opacity-0")} />
                  <ProviderLogo providerId={providerId} className="size-4" />
                  <Input
                    value={customValue}
                    onChange={(event) =>
                      setCustomModelInputs((current) => ({
                        ...current,
                        [accountKey]: event.target.value,
                      }))
                    }
                    onKeyDown={(event) => {
                      event.stopPropagation();
                      if (event.key === "Enter") {
                        event.preventDefault();
                        chooseCustomModel(providerId, connectionId);
                      }
                    }}
                    placeholder="Custom model ID"
                    aria-label={`Custom ${group.label} model ID`}
                    className="h-7 min-w-0 flex-1 border-0 bg-transparent px-0 pl-1.5 text-xs shadow-none focus-visible:ring-0"
                  />
                  <button
                    type="button"
                    disabled={!customKey}
                    className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                    aria-label={customPinned ? `Unpin custom ${group.label} model` : `Pin custom ${group.label} model`}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      if (customKey) toggleFavoriteModel(customKey);
                    }}
                  >
                    <Pin className={cn("size-3", customPinned ? "fill-current text-primary" : "")} />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
        {matchingModels.length === 0 && customPinnedEntries.length === 0 && matchingChains.length === 0 ? (
          <p className="px-2.5 py-3 text-xs text-muted-foreground">
            No models found.
          </p>
        ) : null}
      </div>
    </DropdownMenuContent>
  );
}
