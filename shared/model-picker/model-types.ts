

export type ModelParamValue = {
  value: string;
  displayName?: string;
};

export type ModelParameter = import("@/shared/model-picker/model-params").ModelParameter;

export type ModelParamSelection = {
  id: string;
  value: string;
};

export type ModelInfo = {
  id: string;
  legacyIds?: string[];
  displayName: string;
  contextWindow?: number;
  contextWindowSource?: import("@/shared/model-picker/types").ProviderModelDefinition["contextWindowSource"];
  description?: string;
  providerId?: string;
  providerName?: string;
  connectionId?: string;
  connectionLabel?: string;
  source?: "cursor" | "catalog" | "discovered";
  tags?: string[];
  capabilities?: Record<string, boolean>;
  parameters?: ModelParameter[];
  defaultParams?: ModelParamSelection[];
};
