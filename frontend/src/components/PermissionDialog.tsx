import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ShieldAlert, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { Button } from './ui/Primitives';

export function PermissionDialog() {
  const permission = useAppStore((state) => state.permission);
  const decide = useAppStore((state) => state.decidePermission);
  const cancelAgent = useAppStore((state) => state.cancelAgent);
  const [remaining, setRemaining] = useState(0);

  useEffect(() => {
    if (!permission) return;
    setRemaining(permission.timeout_seconds);
    const timer = window.setInterval(() => {
      setRemaining((value) => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [permission]);

  return (
    <AnimatePresence>
      {permission ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />
          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-label="Tool approval required"
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.16 }}
            className="relative w-full max-w-[520px] overflow-hidden rounded-lg border border-warning/40 bg-panel shadow-2xl"
          >
            <div className="flex items-start gap-3 border-b border-line px-4 py-3.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-warning/40 bg-warning/10 text-warning">
                <ShieldAlert size={17} />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-[14px] font-semibold text-ink">Approval required</h2>
                <p className="mt-0.5 text-[12px] leading-relaxed text-muted">
                  The agent wants to run <span className="font-mono text-ink">{permission.tool}</span>.
                  Nothing happens until you approve it.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void cancelAgent()}
                aria-label="Cancel the agent run"
                className="rounded-xs p-1 text-faint hover:bg-hover hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <div className="px-4 py-3.5">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-faint">
                Arguments
              </p>
              <pre className="mt-1.5 max-h-56 overflow-auto rounded-sm border border-line bg-code px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-muted">
                {JSON.stringify(permission.arguments, null, 2)}
              </pre>
              <p className="mt-2.5 text-[11.5px] text-faint">
                Auto-denies in {remaining}s if you do nothing.
              </p>
            </div>

            <div className="flex items-center gap-2 border-t border-line bg-bg-subtle px-4 py-3">
              <Button variant="danger" onClick={() => void decide(false)}>
                Deny
              </Button>
              <Button variant="ghost" onClick={() => void cancelAgent()}>
                Stop the run
              </Button>
              <Button variant="primary" className="ml-auto" onClick={() => void decide(true)}>
                Approve once
              </Button>
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}