"use client";
import { useCallback } from "react";
import { chatHref } from "@/features/chat/session/chat-navigation";


type UseNavigateChatBindings = {

};
export function useNavigateChat(read: () => UseNavigateChatBindings, dependencies: React.DependencyList) {
  const navigateChat = useCallback((id: string | null, replace = false) => {
    const {

    } = read();
      const href = chatHref(id);
      // Chat/view switches only change the query string. Using the native
      // History API keeps this an instant SPA state change instead of asking
      // the App Router to perform a navigation that can race local chat state.
      if (replace) window.history.replaceState(null, "", href);
      else window.history.pushState(null, "", href);
    }, dependencies);
  return navigateChat;
}
