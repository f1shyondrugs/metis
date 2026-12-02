"use client";
import { useRef, useState } from "react";
import type { FinishSound } from "@/features/settings/sections/finish-sound-types";


export function useChatActivityState() {

  const [notificationsReady, setNotificationsReady] = useState(false);
  const [soundCuesEnabled, setSoundCuesEnabled] = useState(false);
  const [finishSound, setFinishSound] = useState<FinishSound | null>(null);
  const [unreadChatIds, setUnreadChatIds] = useState<string[]>([]);
  const [documentVisible, setDocumentVisible] = useState(true);
  const latestActivityRef = useRef(new Map<string, number>());
  const renderedActivityRef = useRef(new Map<string, number>());
  const acknowledgedActivityRef = useRef(new Map<string, number>());
  const chatSyncConnectedRef = useRef(false);
  const chatSyncRefreshTimerRef = useRef<number | null>(null);
  const pendingChatSyncRef = useRef<Map<string, "created" | "updated" | "deleted">>(new Map());
  const chatListInitializedRef = useRef(false);
  return {
    notificationsReady, setNotificationsReady, soundCuesEnabled, setSoundCuesEnabled, finishSound,
    setFinishSound, unreadChatIds, setUnreadChatIds, documentVisible, setDocumentVisible,
    latestActivityRef, renderedActivityRef, acknowledgedActivityRef, chatSyncConnectedRef,
    chatSyncRefreshTimerRef, pendingChatSyncRef,
  };
}
