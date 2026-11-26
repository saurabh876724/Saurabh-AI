import {
  FileDown,
  Files,
  Image as ImageIcon,
  Menu,
  MessageSquarePlus,
  PanelLeftOpen,
  ShieldCheck,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { ModelSelector } from './ModelSelector';
import { Badge, IconButton } from './ui/Primitives';
import type { Panel } from '../store/useAppStore';

const PANELS: { id: Panel; label: string; Icon: typeof Files }[] = [
  { id: 'files', label: 'Files', Icon: Files },
  { id: 'documents', label: 'Documents', Icon: FileDown },
  { id: 'images', label: 'Image studio', Icon: ImageIcon },
];

export function TopBar() {
  const collapsed = useAppStore((state) => state.sidebarCollapsed);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);
  const setMobileNav = useAppStore((state) => state.setMobileNav);
  const activeId = useAppStore((state) => state.activeId);
  const conversations = useAppStore((state) => state.conversations);
  const panel = useAppStore((state) => state.panel);
  const setPanel = useAppStore((state) => state.setPanel);
  const newChat = useAppStore((state) => state.newChat);
  const documents = useAppStore((state) => state.documents);
  const status = useAppStore((state) => state.status);

  const title = conversations.find((item) => item.id === activeId)?.title ?? 'New chat';

  return (
    <header className="relative z-30 flex h-14 shrink-0 items-center gap-2 border-b border-line bg-bg/85 px-3 backdrop-blur">
      <span className="lg:hidden">
        <IconButton label="Open sidebar" onClick={() => setMobileNav(true)}>
          <Menu size={18} />
        </IconButton>
      </span>
      {collapsed ? (
        <span className="hidden lg:block">
          <IconButton label="Expand sidebar" onClick={toggleSidebar}>
            <PanelLeftOpen size={17} />
          </IconButton>
        </span>
      ) : null}

      <ModelSelector compact />

      <span className="mx-1 hidden min-w-0 flex-1 items-center gap-2 md:flex">
        <span className="truncate text-[13px] text-muted">{title}</span>
        {status?.providers.chat.configured ? null : <Badge tone="warning">Key missing</Badge>}
      </span>
      <span className="flex-1 md:hidden" />

      <div className="flex items-center gap-1">
        {PANELS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setPanel(panel === id ? 'none' : id)}
            title={label}
            aria-pressed={panel === id}
            className={`relative inline-flex h-9 items-center gap-1.5 rounded-sm px-2.5 text-[12.5px] font-medium transition-colors ${
              panel === id ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-hover hover:text-ink'
            }`}
          >
            <Icon size={15} />
            <span className="hidden xl:inline">{label}</span>
            {id === 'documents' && documents.length ? (
              <span className="ml-0.5 rounded-full bg-accent px-1.5 text-[10px] font-bold text-accent-ink">
                {documents.length}
              </span>
            ) : null}
          </button>
        ))}
        <span className="mx-1 hidden h-5 w-px bg-line sm:block" />
        <span className="hidden sm:block">
          <IconButton label="New chat" onClick={newChat}>
            <MessageSquarePlus size={17} />
          </IconButton>
        </span>
        <span
          title="Every provider key stays on this machine and is never sent to the browser"
          className="hidden items-center gap-1.5 rounded-sm border border-line px-2 py-1 text-[11px] text-faint lg:flex"
        >
          <ShieldCheck size={13} className="text-success" /> Local only
        </span>
      </div>
    </header>
  );
}