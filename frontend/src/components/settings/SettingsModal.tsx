import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Bot, Brain, Info, KeyRound, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { SettingsTab } from '../../store/useAppStore';
import { GeneralTab } from './GeneralTab';
import { ModelsTab } from './ModelsTab';
import { ProvidersTab } from './ProvidersTab';
import { MemoryTab } from './MemoryTab';
import { AgentTab } from './AgentTab';
import { AboutTab } from './AboutTab';

const TABS: { id: SettingsTab; label: string; Icon: typeof Info }[] = [
  { id: 'general', label: 'General', Icon: SlidersHorizontal },
  { id: 'models', label: 'Models', Icon: Sparkles },
  { id: 'providers', label: 'Providers', Icon: KeyRound },
  { id: 'memory', label: 'Memory', Icon: Brain },
  { id: 'agent', label: 'Agent & tools', Icon: Bot },
  { id: 'about', label: 'About', Icon: Info },
];

export function SettingsModal() {
  const open = useAppStore((state) => state.settingsOpen);
  const tab = useAppStore((state) => state.settingsTab);
  const openSettings = useAppStore((state) => state.openSettings);
  const close = useAppStore((state) => state.closeSettings);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  return (
    <AnimatePresence>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-6">
          <motion.button
            type="button"
            aria-label="Close settings"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={close}
            className="absolute inset-0 bg-black/55 backdrop-blur-sm"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Settings"
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="relative flex h-full w-full max-w-[940px] overflow-hidden border border-line bg-bg shadow-2xl sm:h-[86vh] sm:rounded-lg"
          >
            <nav className="hidden w-[196px] shrink-0 flex-col border-r border-line bg-bg-subtle p-2.5 sm:flex">
              <p className="px-2 py-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">
                Settings
              </p>
              {TABS.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => openSettings(id)}
                  aria-current={tab === id}
                  className={`flex items-center gap-2.5 rounded-sm px-2.5 py-2 text-left text-[13px] font-medium transition-colors ${
                    tab === id ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-hover hover:text-ink'
                  }`}
                >
                  <Icon size={15} />
                  {label}
                </button>
              ))}
            </nav>

            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex items-center gap-2 border-b border-line px-4 py-3">
                <h2 className="text-[14px] font-semibold text-ink">
                  {TABS.find((item) => item.id === tab)?.label}
                </h2>
                <button
                  type="button"
                  onClick={close}
                  aria-label="Close settings"
                  className="ml-auto rounded-sm p-1.5 text-faint transition-colors hover:bg-hover hover:text-ink"
                >
                  <X size={17} />
                </button>
              </div>

              <div className="flex gap-1 overflow-x-auto border-b border-line px-2 py-1.5 sm:hidden">
                {TABS.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => openSettings(id)}
                    className={`shrink-0 rounded-sm px-2.5 py-1.5 text-[12.5px] font-medium ${
                      tab === id ? 'bg-accent-soft text-accent' : 'text-muted'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {tab === 'general' ? <GeneralTab /> : null}
                {tab === 'models' ? <ModelsTab /> : null}
                {tab === 'providers' ? <ProvidersTab /> : null}
                {tab === 'memory' ? <MemoryTab /> : null}
                {tab === 'agent' ? <AgentTab /> : null}
                {tab === 'about' ? <AboutTab /> : null}
              </div>
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}