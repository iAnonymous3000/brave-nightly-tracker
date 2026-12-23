export { ContentType } from "./bindings.mjs";
import { createContext, createElement, useContext, useEffect, useState } from "react";

// Substitute only the data sources. The upstream component decides which
// conversations, menu actions, workspaces and progress indicators to render.
const HistoryContext = createContext(null);
export const ActiveChatContext = createContext({});
export const useActiveChat = () => useContext(ActiveChatContext);
export const useAIChat = () => useContext(HistoryContext);
export const useIsSmall = () => window.matchMedia("(max-width: 1024px)").matches;
export const useConversation = () => {
  const { conversationState } = useAIChat();
  return {
    conversationUuid: conversationState.conversationUuid,
    conversationHistory: [],
    api: {
      useGetStateData: () => conversationState,
      useGetConversationHistory: () => ({ getConversationHistoryData: [], isPlaceholderData: false }),
    },
  };
};

export const ConversationGenerationState = {
  kGenerating: 1, kCompletedNotViewed: 2, kAwaitingUserInput: 3,
};

export function MockContext({ service, children, initialState = {}, aiChatOverrides, uiHandler }) {
  const [conversations, setConversations] = useState([]);
  const [editingConversationId, setEditingConversationId] = useState(null);
  const [showSidebar, setShowSidebar] = useState(true);
  useEffect(() => {
    service?.getConversations().then((data) => setConversations(data.conversations));
  }, [service]);
  const value = {
    conversations, editingConversationId, setEditingConversationId,
    isStandalone: initialState.isStandalone,
    isHistoryFeatureEnabled: true,
    showSidebar, toggleSidebar: () => setShowSidebar((visible) => !visible),
    conversationState: initialState.conversationState ?? {},
    api: {
      service, uiHandler,
      useCurrentOnConversationGenerationStateChanged: () => ({ data: [initialState.conversationGenerationState] }),
    },
    ...initialState.serviceState,
    ...aiChatOverrides,
  };
  return createElement(HistoryContext.Provider, { value }, children);
}
