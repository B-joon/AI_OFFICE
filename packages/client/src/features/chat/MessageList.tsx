/**
 * MessageList — renders chat message bubbles with auto-scroll.
 * Styles: user (right, blue), agent (left, avatar+name), system (center, gray).
 * Typing indicator shown for streaming messages.
 */

import { useRef, useEffect, useCallback, useState } from 'react';
import type { ChatMessage } from '../../stores/chatStore';

interface MessageListProps {
  messages: ChatMessage[];
  streamingMessages: Map<string, { content: string; agentId: string; agentName: string }>;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function UserBubble({ msg }: { msg: ChatMessage }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[75%] rounded-2xl rounded-br-sm bg-blue-600 px-3 py-2 text-sm text-white">
        <p className="whitespace-pre-wrap break-words">{msg.content}</p>
        <p className="mt-1 text-[10px] text-blue-200">{formatTime(msg.createdAt)}</p>
      </div>
    </div>
  );
}

function AgentBubble({ msg }: { msg: ChatMessage }) {
  const initial = (msg.agentName ?? 'A').charAt(0).toUpperCase();

  return (
    <div className="flex gap-2">
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white">
        {initial}
      </div>
      <div className="max-w-[75%]">
        <p className="mb-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
          {msg.agentName ?? 'Agent'}
        </p>
        <div className="rounded-2xl rounded-tl-sm bg-[var(--color-surface-elevated,#2a2a3e)] px-3 py-2 text-sm text-[var(--color-text)]">
          <p className="whitespace-pre-wrap break-words">{msg.content}</p>
          <p className="mt-1 text-[10px] text-[var(--color-text-muted)]">{formatTime(msg.createdAt)}</p>
        </div>
      </div>
    </div>
  );
}

function SystemBubble({ msg }: { msg: ChatMessage }) {
  return (
    <div className="flex justify-center">
      <div className="rounded-lg bg-gray-700/50 px-3 py-1.5 text-xs text-gray-400">
        {msg.content}
      </div>
    </div>
  );
}

function TypingIndicator({ agentName }: { agentName: string }) {
  return (
    <div className="flex gap-2">
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white">
        {agentName.charAt(0).toUpperCase()}
      </div>
      <div>
        <p className="mb-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">{agentName}</p>
        <div className="flex gap-1 rounded-2xl rounded-tl-sm bg-[var(--color-surface-elevated,#2a2a3e)] px-4 py-3">
          <span className="inline-block h-2 w-2 animate-bounce rounded-full bg-gray-400 [animation-delay:0ms]" />
          <span className="inline-block h-2 w-2 animate-bounce rounded-full bg-gray-400 [animation-delay:150ms]" />
          <span className="inline-block h-2 w-2 animate-bounce rounded-full bg-gray-400 [animation-delay:300ms]" />
        </div>
      </div>
    </div>
  );
}

export function MessageList({ messages, streamingMessages }: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [pinToBottom, setPinToBottom] = useState(true);

  // Auto-scroll when pinned
  useEffect(() => {
    if (pinToBottom) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, streamingMessages.size, pinToBottom]);

  // Release pin when user scrolls up
  const handleScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setPinToBottom(distFromBottom < 40);
  }, []);

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      className="flex-1 space-y-3 overflow-y-auto p-3"
    >
      {messages.length === 0 && (
        <div className="flex h-full items-center justify-center text-sm text-[var(--color-text-muted)]">
          No messages yet. Start a conversation!
        </div>
      )}

      {messages.map((msg) => {
        switch (msg.senderType) {
          case 'user':
            return <UserBubble key={msg.id} msg={msg} />;
          case 'agent':
            return <AgentBubble key={msg.id} msg={msg} />;
          case 'system':
            return <SystemBubble key={msg.id} msg={msg} />;
          default:
            return null;
        }
      })}

      {/* Streaming / typing indicators */}
      {Array.from(streamingMessages.entries()).map(([id, chunk]) => (
        <TypingIndicator key={id} agentName={chunk.agentName} />
      ))}

      <div ref={bottomRef} />
    </div>
  );
}
