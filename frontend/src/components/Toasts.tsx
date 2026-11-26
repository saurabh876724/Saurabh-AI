import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

const ICONS = {
  info: Info,
  success: CheckCircle2,
  error: AlertTriangle,
} as const;

const TONES = {
  info: 'border-line bg-panel text-ink',
  success: 'border-success/40 bg-panel text-ink',
  error: 'border-danger/45 bg-panel text-ink',
} as const;

const ICON_TONES = {
  info: 'text-accent',
  success: 'text-success',
  error: 'text-danger',
} as const;

export function Toasts() {
  const toasts = useAppStore((state) => state.toasts);
  const dismiss = useAppStore((state) => state.dismissToast);

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[70] flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const Icon = ICONS[toast.tone];
          return (
            <motion.div
              key={toast.id}
              layout
              initial={{ opacity: 0, x: 24, scale: 0.97 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 24, scale: 0.97 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              role="status"
              className={`pointer-events-auto flex items-start gap-2.5 rounded-md border px-3 py-2.5 shadow-xl shadow-black/20 ${TONES[toast.tone]}`}
            >
              <Icon size={15} className={`mt-0.5 shrink-0 ${ICON_TONES[toast.tone]}`} />
              <p className="min-w-0 flex-1 text-[12.5px] leading-relaxed">{toast.message}</p>
              <button
                type="button"
                onClick={() => dismiss(toast.id)}
                aria-label="Dismiss notification"
                className="rounded-xs p-0.5 text-faint transition-colors hover:text-ink"
              >
                <X size={14} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}