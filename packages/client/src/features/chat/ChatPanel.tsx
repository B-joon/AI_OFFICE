/**
 * ChatPanel — main chat component with Direct / Auto-Routed mode toggle.
 * Direct: select agent -> 1:1 conversation.
 * Auto-Routed: secretary auto-assigns (channel='general').
 */

import { useCallback } from 'react';
import { useChatStore, type ChatMode } from '../../stores/chatStore';
import { useAgentStore } from '../../stores/agentStore';
import { MessageList } from './MessageList';
import { ChatInput } from './ChatInput';

function ModeToggle({ mode, onChangeMode }: { mode: ChatMode; onChangeMode: (m: ChatMode) => void }) {
  return (
    <div className="flex border-b border-[var(--color-border)]">
      <button
        onClick={() => onChangeMode('auto')}
        className={`flex-1 py-2 text-xs font-medium transition ${
          mode === 'auto'
            ? 'border-b-2 border-[var(--color-primary)] text-[var(--color-primary)]'
            : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
        }`}
      >
        Auto-Routed
      </button>
      <button
        onClick={() => onChangeMode('direct')}
        className={`flex-1 py-2 text-xs font-medium transition ${
          mode === 'direct'
            ? 'border-b-2 border-[var(--color-primary)] text-[var(--color-primary)]'
            : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
        }`}
      >
        Direct Chat
      </button>
    </div>
  );
}

function AgentSelector({
  selectedAgentId,
  onSelect,
}: {
  selectedAgentId: string | null;
  onSelect: (id: string) => void;
}) {
  const agents = useAgentStore((s) => s.agents);
  const agentList = Array.from(agents.values()).filter((a) => !a.isDeleting);

  if (agentList.length === 0) {
    return (
      <div className="border-b border-[var(--color-border)] px-3 py-2 text-xs text-[var(--color-text-muted)]">
        No agents available
      </div>
    );
  }

  return (
    <div className="flex gap-1.5 overflow-x-auto border-b border-[var(--color-border)] px-3 py-2">
      {agentList.map((agent) => (
        <button
          key={agent.id}
          onClick={() => onSelect(agent.id)}
          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition ${
            selectedAgentId === agent.id
              ? 'bg-[var(--color-primary)] text-white'
              : 'bg-[var(--color-surface-elevated,#2a2a3e)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
          }`}
        >
          {agent.name}
        </button>
      ))}
    </div>
  );
}

export function ChatPanel() {
  const { messages, streamingMessages, mode, selectedAgentId, setMode, selectAgent, sendMessage } =
    useChatStore();

  const handleSend = useCallback(
    (content: string) => {
      sendMessage(content);
    },
    [sendMessage],
  );

  const handleModeChange = useCallback(
    (m: ChatMode) => {
      setMode(m);
    },
    [setMode],
  );

  const directDisabled = mode === 'direct' && !selectedAgentId;

  return (
    <div className="flex h-full flex-col">
      <ModeToggle mode={mode} onChangeMode={handleModeChange} />
      {mode === 'direct' && (
        <AgentSelector selectedAgentId={selectedAgentId} onSelect={selectAgent} />
      )}
      <MessageList messages={messages} streamingMessages={streamingMessages} />
      <ChatInput
        onSend={handleSend}
        disabled={directDisabled}
        placeholder={
          directDisabled
            ? 'Select an agent to start chatting'
            : mode === 'auto'
              ? 'Type a message (auto-routed by Secretary)...'
              : 'Type a message...'
        }
      />
    </div>
  );
}
