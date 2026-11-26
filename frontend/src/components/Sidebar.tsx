import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ChevronLeft,
  ChevronRight,
  FolderClosed,
  MessageSquarePlus,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Search,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { groupByBucket } from '../lib/format';
import { IconButton, Input } from './ui/Primitives';

function Logo({ collapsed }: { collapsed: boolean }) {
  return (
    <div className={`flex items-center gap-2.5 ${collapsed ? 'justify-center' : ''}`}>
      <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-md accent-gradient text-[15px] font-bold text-accent-ink">
        S
      </span>
      {!collapsed ? (
        <span className="min-w-0">
          <span className="block truncate text-[14.5px] font-semibold leading-tight tracking-tight text-ink">
            Saurabh AI
          </span>
          <span className="block text-[11px] leading-tight text-faint">Personal assistant</span>
        </span>
      ) : null}
    </div>
  );
}

export function Sidebar() {
  const collapsed = useAppStore((state) => state.sidebarCollapsed);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);
  const conversations = useAppStore((state) => state.conversations);
  const projects = useAppStore((state) => state.projects);
  const activeId = useAppStore((state) => state.activeId);
  const search = useAppStore((state) => state.sidebarSearch);
  const setSearch = useAppStore((state) => state.setSidebarSearch);
  const projectFilter = useAppStore((state) => state.projectFilter);
  const setProjectFilter = useAppStore((state) => state.setProjectFilter);
  const newChat = useAppStore((state) => state.newChat);
  const openConversation = useAppStore((state) => state.openConversation);
  const renameConversation = useAppStore((state) => state.renameConversation);
  const deleteConversation = useAppStore((state) => state.deleteConversation);
  const createProject = useAppStore((state) => state.createProject);
  const deleteProject = useAppStore((state) => state.deleteProject);
  const theme = useAppStore((state) => state.theme);
  const setTheme = useAppStore((state) => state.setTheme);
  const openSettings = useAppStore((state) => state.openSettings);

  const [projectsOpen, setProjectsOpen] = useState(true);
  const [newProject, setNewProject] = useState('');
  const [addingProject, setAddingProject] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const groups = useMemo(() => groupByBucket(conversations), [conversations]);

  const submitRename = (id: string) => {
    const title = renameValue.trim();
    if (title) void renameConversation(id, title);
    setRenaming(null);
  };

  return (
    <motion.aside
      animate={{ width: collapsed ? 68 : 280 }}
      transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
      className="relative z-20 flex h-full shrink-0 flex-col border-r border-line bg-bg-subtle"
    >
      <div className={`flex items-center gap-2 px-3 pb-2 pt-3.5 ${collapsed ? 'justify-center px-0' : ''}`}>
        {collapsed ? null : <div className="min-w-0 flex-1"><Logo collapsed={false} /></div>}
        {collapsed ? <Logo collapsed /> : null}
        {!collapsed ? (
          <IconButton label="Collapse sidebar" onClick={toggleSidebar}>
            <PanelLeftClose size={17} />
          </IconButton>
        ) : null}
      </div>

      {collapsed ? (
        <div className="flex flex-col items-center gap-1.5 px-2 pb-2">
          <IconButton label="Expand sidebar" onClick={toggleSidebar}>
            <PanelLeftOpen size={17} />
          </IconButton>
          <IconButton label="New chat" onClick={newChat} className="text-accent">
            <MessageSquarePlus size={18} />
          </IconButton>
          <IconButton label="Search conversations" onClick={toggleSidebar}>
            <Search size={17} />
          </IconButton>
          <IconButton label="Projects" onClick={toggleSidebar}>
            <FolderClosed size={17} />
          </IconButton>
        </div>
      ) : (
        <div className="space-y-2.5 px-3 pb-2">
          <button
            type="button"
            onClick={newChat}
            className="flex h-10 w-full items-center gap-2 rounded-md accent-gradient px-3 text-[13.5px] font-semibold text-accent-ink shadow-sm transition-opacity hover:opacity-90"
          >
            <MessageSquarePlus size={16} />
            New chat
          </button>
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search conversations"
              aria-label="Search conversations"
              className="h-9 pl-8 pr-8 text-[13px]"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-faint hover:text-ink"
              >
                <X size={14} />
              </button>
            ) : null}
          </div>
        </div>
      )}

      {collapsed ? (
        <div className="flex-1" />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          <section className="mb-1">
            <button
              type="button"
              onClick={() => setProjectsOpen((value) => !value)}
              className="flex w-full items-center gap-1.5 rounded-sm px-2 py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint hover:text-muted"
            >
              {projectsOpen ? <ChevronLeft size={12} className="-rotate-90" /> : <ChevronRight size={12} />}
              Projects
              <span className="ml-auto font-mono text-[10px] normal-case tracking-normal">
                {projects.length}
              </span>
            </button>
            <AnimatePresence initial={false}>
              {projectsOpen ? (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.16 }}
                  className="overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setProjectFilter(null)}
                    className={`flex w-full items-center gap-2 rounded-sm px-2.5 py-1.5 text-[13px] transition-colors ${
                      projectFilter === null ? 'bg-hover text-ink' : 'text-muted hover:bg-hover'
                    }`}
                  >
                    <FolderClosed size={14} className="text-faint" />
                    All conversations
                  </button>
                  {projects.map((project) => (
                    <div key={project.id} className="group flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setProjectFilter(project.id)}
                        className={`flex min-w-0 flex-1 items-center gap-2 rounded-sm px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                          projectFilter === project.id ? 'bg-hover text-ink' : 'text-muted hover:bg-hover'
                        }`}
                      >
                        <FolderClosed size={14} className="shrink-0 text-accent" />
                        <span className="truncate">{project.name}</span>
                        <span className="ml-auto font-mono text-[10.5px] text-faint">
                          {project.conversation_count ?? 0}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteProject(project.id)}
                        aria-label={`Delete project ${project.name}`}
                        className="mr-1 hidden text-faint hover:text-danger group-hover:block"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                  {addingProject ? (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        const name = newProject.trim();
                        if (name) void createProject(name);
                        setNewProject('');
                        setAddingProject(false);
                      }}
                      className="px-1 py-1"
                    >
                      <Input
                        autoFocus
                        value={newProject}
                        onChange={(event) => setNewProject(event.target.value)}
                        onBlur={() => setAddingProject(false)}
                        placeholder="Project name, then Enter"
                        className="h-8 text-[12.5px]"
                      />
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAddingProject(true)}
                      className="flex w-full items-center gap-2 rounded-sm px-2.5 py-1.5 text-[12.5px] text-faint transition-colors hover:bg-hover hover:text-muted"
                    >
                      <MessageSquarePlus size={13} /> New project
                    </button>
                  )}
                </motion.div>
              ) : null}
            </AnimatePresence>
          </section>

          {groups.length === 0 ? (
            <p className="px-3 py-6 text-center text-[12.5px] leading-relaxed text-faint">
              {search ? `No conversation matches “${search}”.` : 'Your conversations will appear here.'}
            </p>
          ) : (
            groups.map(([bucket, list]) => (
              <section key={bucket} className="mb-1.5">
                <p className="px-2.5 py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">
                  {bucket}
                </p>
                {list.map((conversation) => {
                  const active = conversation.id === activeId;
                  if (renaming === conversation.id) {
                    return (
                      <form
                        key={conversation.id}
                        onSubmit={(event) => {
                          event.preventDefault();
                          submitRename(conversation.id);
                        }}
                        className="px-1 py-0.5"
                      >
                        <Input
                          autoFocus
                          value={renameValue}
                          onChange={(event) => setRenameValue(event.target.value)}
                          onBlur={() => submitRename(conversation.id)}
                          className="h-8 text-[12.5px]"
                        />
                      </form>
                    );
                  }
                  return (
                    <div
                      key={conversation.id}
                      className={`group relative flex items-center rounded-sm transition-colors ${
                        active ? 'bg-accent-soft' : 'hover:bg-hover'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void openConversation(conversation.id)}
                        className="min-w-0 flex-1 px-2.5 py-2 text-left"
                      >
                        <span
                          className={`block truncate text-[13px] ${active ? 'font-medium text-ink' : 'text-muted'}`}
                        >
                          {conversation.title || 'Untitled'}
                        </span>
                        <span className="mt-0.5 block text-[10.5px] text-faint">
                          {conversation.message_count ?? 0} messages
                        </span>
                      </button>
                      {confirmDelete === conversation.id ? (
                        <span className="flex items-center gap-1 pr-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              void deleteConversation(conversation.id);
                              setConfirmDelete(null);
                            }}
                            className="rounded-xs bg-danger px-1.5 py-0.5 text-[10.5px] font-semibold text-white"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(null)}
                            aria-label="Cancel delete"
                            className="text-faint hover:text-ink"
                          >
                            <X size={13} />
                          </button>
                        </span>
                      ) : (
                        <span className="hidden items-center gap-0.5 pr-1.5 group-hover:flex">
                          <button
                            type="button"
                            onClick={() => {
                              setRenaming(conversation.id);
                              setRenameValue(conversation.title);
                            }}
                            aria-label="Rename conversation"
                            className="rounded-xs p-1 text-faint hover:bg-panel hover:text-ink"
                          >
                            <Pencil size={12.5} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(conversation.id)}
                            aria-label="Delete conversation"
                            className="rounded-xs p-1 text-faint hover:bg-panel hover:text-danger"
                          >
                            <Trash2 size={12.5} />
                          </button>
                        </span>
                      )}
                    </div>
                  );
                })}
              </section>
            ))
          )}
        </div>
      )}

      <div
        className={`flex items-center gap-1 border-t border-line px-2 py-2 ${
          collapsed ? 'flex-col' : ''
        }`}
      >
        <IconButton
          label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        >
          {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </IconButton>
        {collapsed ? (
          <IconButton label="Settings" onClick={() => openSettings('general')}>
            <Settings size={17} />
          </IconButton>
        ) : (
          <button
            type="button"
            onClick={() => openSettings('general')}
            className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-sm px-2.5 text-[13px] font-medium text-muted transition-colors hover:bg-hover hover:text-ink"
          >
            <Settings size={16} />
            Settings
          </button>
        )}
      </div>
    </motion.aside>
  );
}