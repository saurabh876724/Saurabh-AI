import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle } from 'lucide-react';
import { useAppStore } from './store/useAppStore';
import { useSpeech } from './hooks/useSpeech';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { MessageList } from './components/MessageList';
import { Composer } from './components/Composer';
import { SidePanel } from './components/SidePanel';
import { SettingsModal } from './components/settings/SettingsModal';
import { PermissionDialog } from './components/PermissionDialog';
import { Toasts } from './components/Toasts';
import { Button } from './components/ui/Primitives';

export default function App() {
  const boot = useAppStore((state) => state.boot);
  const ready = useAppStore((state) => state.ready);
  const bootError = useAppStore((state) => state.bootError);
  const status = useAppStore((state) => state.status);
  const appendDraft = useAppStore((state) => state.appendDraft);
  const mobileNavOpen = useAppStore((state) => state.mobileNavOpen);
  const setMobileNav = useAppStore((state) => state.setMobileNav);

  const speech = useSpeech({
    serverStt: status?.providers.voice.server_stt ?? false,
    serverTts: status?.providers.voice.server_tts ?? false,
    onTranscript: appendDraft,
  });

  useEffect(() => {
    void boot();
  }, [boot]);

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center bg-bg">
        <div className="flex flex-col items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-lg accent-gradient text-[19px] font-bold text-accent-ink">
            S
          </span>
          <span className="text-[13px] text-faint">Starting Saurabh AI…</span>
        </div>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="flex h-full items-center justify-center bg-bg p-6">
        <div className="w-full max-w-md rounded-lg border border-line bg-panel p-5">
          <span className="flex h-10 w-10 items-center justify-center rounded-md border border-danger/40 bg-danger/10 text-danger">
            <AlertTriangle size={18} />
          </span>
          <h1 className="mt-3 text-[16px] font-semibold text-ink">Cannot reach the backend</h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{bootError}</p>
          <p className="mt-3 text-[12.5px] leading-relaxed text-faint">
            Start the backend, then reload this page:
          </p>
          <pre className="mt-2 overflow-auto rounded-sm border border-line bg-code px-3 py-2 font-mono text-[11.5px] text-muted">
            backend\.venv\Scripts\python -m uvicorn app.main:app --app-dir backend --port 8000
          </pre>
          <Button variant="primary" className="mt-4" onClick={() => window.location.reload()}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full overflow-hidden bg-bg">
      <div className="hidden lg:flex">
        <Sidebar />
      </div>

      <AnimatePresence>
        {mobileNavOpen ? (
          <div className="fixed inset-0 z-50 lg:hidden">
            <motion.button
              type="button"
              aria-label="Close sidebar"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileNav(false)}
              className="absolute inset-0 bg-black/55"
            />
            <motion.div
              initial={{ x: -290 }}
              animate={{ x: 0 }}
              exit={{ x: -290 }}
              transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
              className="absolute inset-y-0 left-0 shadow-2xl"
            >
              <Sidebar />
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <div className="flex min-h-0 flex-1">
          <main className="flex min-w-0 flex-1 flex-col">
            <MessageList
              onSpeak={(text) => void speech.speak(text)}
              onStopSpeaking={speech.stopSpeaking}
              speaking={speech.speaking}
            />
            <Composer speech={speech} />
          </main>
          <SidePanel />
        </div>
      </div>

      <SettingsModal />
      <PermissionDialog />
      <Toasts />
    </div>
  );
}