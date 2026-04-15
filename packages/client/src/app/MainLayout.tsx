import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { Header } from '../components/Header';
import { useSystemStore } from '../stores/systemStore';
import { OfficeCanvas } from '../features/office/OfficeCanvas';
import { ChatPanel } from '../features/chat/ChatPanel';
import { AgentDashboard } from '../features/dashboard/AgentDashboard';
import { ToastContainer } from '../features/notifications/ToastContainer';
import { Banner } from '../features/notifications/Banner';

function DesktopLayout() {
  return (
    <PanelGroup direction="horizontal" className="flex-1">
      <Panel defaultSize={25} minSize={15} maxSize={40}>
        <div className="h-full border-r border-[var(--color-border)] bg-[var(--color-surface)]">
          <ChatPanel />
        </div>
      </Panel>

      <PanelResizeHandle className="w-1" />

      <Panel defaultSize={50} minSize={30}>
        <OfficeCanvas />
      </Panel>

      <PanelResizeHandle className="w-1" />

      <Panel defaultSize={25} minSize={15} maxSize={40}>
        <div className="h-full border-l border-[var(--color-border)] bg-[var(--color-surface)]">
          <AgentDashboard />
        </div>
      </Panel>
    </PanelGroup>
  );
}

const TAB_LABELS = {
  chat: 'Chat',
  office: 'Office',
  dashboard: 'Dashboard',
} as const;

function MobileLayout() {
  const { activeTab, setActiveTab } = useSystemStore();

  return (
    <div className="flex flex-1 flex-col">
      {/* Tab content */}
      <div className="flex-1 overflow-hidden">
        {activeTab === 'chat' && (
          <div className="h-full bg-[var(--color-surface)]">
            <ChatPanel />
          </div>
        )}
        {activeTab === 'office' && <OfficeCanvas />}
        {activeTab === 'dashboard' && (
          <div className="h-full bg-[var(--color-surface)]">
            <AgentDashboard />
          </div>
        )}
      </div>

      {/* Bottom tab bar */}
      <nav className="flex h-12 border-t border-[var(--color-border)] bg-[var(--color-surface)]">
        {(['chat', 'office', 'dashboard'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`flex flex-1 items-center justify-center text-xs font-medium transition ${
              activeTab === tab
                ? 'text-[var(--color-primary)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            {TAB_LABELS[tab]}
          </button>
        ))}
      </nav>
    </div>
  );
}

export function MainLayout() {
  const isMobile = useSystemStore((s) => s.isMobile);

  return (
    <div className="flex h-screen w-screen flex-col">
      <Banner />
      <Header />
      {isMobile ? <MobileLayout /> : <DesktopLayout />}
      <ToastContainer />
    </div>
  );
}
