"use client";
import { useState } from "react";
import { toast } from "sonner";

type CompressionPreviewResult = {
  text: string;
  inputChars: number;
  outputChars: number;
  savingsPercent: number;
};

export function useCompressionPreview(compressionMode: string) {
  const [compressionPreview, setCompressionPreview] = useState("");
  const [compressionPreviewResult, setCompressionPreviewResult] = useState<CompressionPreviewResult | null>(null);
  const [compressionPreviewBusy, setCompressionPreviewBusy] = useState(false);

  async function analyzeCompressionPreview() {
    setCompressionPreviewBusy(true);
    try {
      const response = await fetch("/api/compression/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: compressionPreview, mode: compressionMode }),
      });
      const data = await response.json() as typeof compressionPreviewResult & { error?: string };
      if (!response.ok) throw new Error(data.error || "Preview failed");
      setCompressionPreviewResult(data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Preview failed");
    } finally {
      setCompressionPreviewBusy(false);
    }
  }

  return {
    compressionPreview,
    setCompressionPreview,
    compressionPreviewResult,
    compressionPreviewBusy,
    analyzeCompressionPreview,
  };
}
