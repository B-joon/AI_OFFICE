/**
 * Chat store — Zustand store for chat messages.
 * Manages messages, streaming state, and chat mode (direct/auto-routed).
 * API calls are placeholders (Phase 2 backend).
 */

import { create } from 'zustand';
import type { SenderType, ChatChannel } from '@shared/types';

export interface ChatMessage {
  id: string;
  projectId: string;
  agentId: string | null;
  agentName: string | null;
  senderType: SenderType;
  channel: ChatChannel;
  targetAgentId: string | null;
  content: string;
  createdAt: string;
}

export type ChatMode = 'auto' | 'direct';

interface StreamingChunk {
  content: string;
  agentId: string;
  agentName: string;
}

interface ChatState {
  messages: ChatMessage[];
  streamingMessages: Map<string, StreamingChunk>;
  mode: ChatMode;
  selectedAgentId: string | null;
  isLoading: boolean;
  hasMore: boolean;
}

interface ChatActions {
  setMode: (mode: ChatMode) => void;
  selectAgent: (agentId: string | null) => void;
  sendMessage: (content: string) => void;
  addMessage: (msg: ChatMessage) => void;
  updateStreamingChunk: (id: string, chunk: StreamingChunk) => void;
  finalizeStreaming: (id: string, finalMessage: ChatMessage) => void;
  loadHistory: (projectId: string, before?: string) => Promise<void>;
  clearMessages: () => void;
}

let messageCounter = 0;
function localId(): string {
  return `local_${Date.now()}_${++messageCounter}`;
}

export const useChatStore = create<ChatState & ChatActions>((set, get) => ({
  messages: [],
  streamingMessages: new Map(),
  mode: 'auto',
  selectedAgentId: null,
  isLoading: false,
  hasMore: false,

  setMode: (mode) => set({ mode }),

  selectAgent: (agentId) => set({ selectedAgentId: agentId }),

  sendMessage: (content) => {
    const { mode, selectedAgentId, messages } = get();

    const userMsg: ChatMessage = {
      id: localId(),
      projectId: 'current',
      agentId: null,
      agentName: null,
      senderType: 'user',
      channel: mode === 'direct' ? 'direct' : 'general',
      targetAgentId: mode === 'direct' ? selectedAgentId : null,
      content,
      createdAt: new Date().toISOString(),
    };

    set({ messages: [...messages, userMsg] });

    // Phase 2: POST /api/chat/messages + WebSocket streaming
    // For now, simulate a system acknowledgment
    if (mode === 'auto') {
      const sysMsg: ChatMessage = {
        id: localId(),
        projectId: 'current',
        agentId: null,
        agentName: null,
        senderType: 'system',
        channel: 'general',
        targetAgentId: null,
        content: 'Message received. Secretary will route your request.',
        createdAt: new Date().toISOString(),
      };
      setTimeout(() => {
        set((s) => ({ messages: [...s.messages, sysMsg] }));
      }, 500);
    }
  },

  addMessage: (msg) => {
    set((s) => ({ messages: [...s.messages, msg] }));
  },

  updateStreamingChunk: (id, chunk) => {
    const next = new Map(get().streamingMessages);
    const existing = next.get(id);
    if (existing) {
      next.set(id, { ...existing, content: existing.content + chunk.content });
    } else {
      next.set(id, chunk);
    }
    set({ streamingMessages: next });
  },

  finalizeStreaming: (id, finalMessage) => {
    const next = new Map(get().streamingMessages);
    next.delete(id);
    set((s) => ({
      streamingMessages: next,
      messages: [...s.messages, finalMessage],
    }));
  },

  loadHistory: async (_projectId, _before) => {
    // Phase 2: GET /api/chat/messages?projectId=...&before=...
    set({ isLoading: false, hasMore: false });
  },

  clearMessages: () => set({ messages: [], streamingMessages: new Map() }),
}));
