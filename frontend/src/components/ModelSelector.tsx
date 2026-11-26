import { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, Eye, Search, Settings2, Sparkles, Wrench, Zap } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { useClickOutside } from '../hooks/useClickOutside';
import type { ModelInfo } from '../lib/types';
import { Badge } from './ui/Primitives';

export function CapabilityDots({ model }: { model: ModelInfo }) {
  const items = [
    { key: 'vision', value: model.capabilities.vision, Icon: Eye, label: 'Image input' },
    { key: 'tools', value: model.capabilities.tool_calls, Icon: Wrench, label: 'Tool calling' },
  ] as const;
  return (
    <span className="flex items-center gap-1">
      {items.map(({ key, value, Icon, label }) => (
        <span
          key={key}
          title={`${label}: ${value === null ? 'not verified' : value ? 'verified' : 'not supported'}`}
          className={`flex h-5 w-5 items-center justify-center rounded-xs border ${
            value === null
              ? 'border-line text-faint'
              : value
                ? 'border-success/40 bg-success/10 text-success'
                : 'border-line text-faint opacity-50'
          }`}
        >
          <Icon size={11} />
        </span>
      ))}
    </span>
  );
}

function AvailabilityDot({ model }: { model: ModelInfo }) {
  const tone =
    model.available === null ? 'bg-faint' : model.available ? 'bg-success' : 'bg-danger';
  const label =
    model.available === null ? 'Not tested yet' : model.available ? 'Responded to a live test' : 'Unavailable';
  return <span title={label} className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone}`} />;
}

export function ModelSelector({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const models = useAppStore((state) => state.models);
  const families = useAppStore((state) => state.families);
  const selectedModel = useAppStore((state) => state.selectedModel);
  const selectModel = useAppStore((state) => state.selectModel);
  const openSettings = useAppStore((state) => state.openSettings);
  const chatConfigured = useAppStore((state) => state.chatConfigured);

  useClickOutside(containerRef, open, () => setOpen(false));

  const selected = models.find((model) => model.id === selectedModel);

  const grouped = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = models.filter(
      (model) =>
        !needle ||
        model.id.toLowerCase().includes(needle) ||
        model.display_name.toLowerCase().includes(needle) ||
        model.vendor.toLowerCase().includes(needle) ||
        model.family.toLowerCase().includes(needle),
    );
    const order = [...families, ...new Set(matches.map((m) => m.family))];
    const seen = new Set<string>();
    const result: [string, ModelInfo[]][] = [];
    for (const family of order) {
      if (seen.has(family)) continue;
      seen.add(family);
      const list = matches.filter((model) => model.family === family);
      if (list.length) result.push([family, list]);
    }
    return result;
  }, [models, families, query]);

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={`group inline-flex items-center gap-2 rounded-md border border-line bg-panel transition-colors hover:bg-hover ${
          compact ? 'h-9 px-2.5' : 'h-10 px-3'
        }`}
      >
        <Sparkles size={15} className="text-accent" />
        <span className="max-w-[190px] truncate text-[13.5px] font-semibold text-ink">
          {selected?.display_name ?? 'Select a model'}
        </span>
        {selected ? <AvailabilityDot model={selected} /> : null}
        <ChevronDown
          size={15}
          className={`text-faint transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      <AnimatePresence>
        {open ? (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.14, ease: 'easeOut' }}
            className="absolute left-0 top-[calc(100%+8px)] z-40 w-[380px] overflow-hidden rounded-lg border border-line bg-panel shadow-2xl shadow-black/25"
            role="listbox"
          >
            <div className="border-b border-line p-2.5">
              <div className="relative">
                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
                <input
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={`Search ${models.length} models by name, family or vendor`}
                  className="h-9 w-full rounded-sm border border-line bg-bg-subtle pl-8 pr-3 text-[13px] placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </div>
              {!chatConfigured ? (
                <p className="mt-2 px-1 text-[11.5px] leading-relaxed text-warning">
                  No chat provider key configured yet. Add one in Settings → Providers to chat.
                </p>
              ) : null}
            </div>

            <div className="max-h-[380px] overflow-y-auto py-1.5">
              {grouped.length === 0 ? (
                <p className="px-4 py-6 text-center text-[13px] text-faint">No model matches “{query}”.</p>
              ) : (
                grouped.map(([family, list]) => (
                  <div key={family} className="px-1.5 pb-1">
                    <p className="px-2.5 py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">
                      {family}
                    </p>
                    {list.map((model) => {
                      const active = model.id === selectedModel;
                      return (
                        <button
                          key={model.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          disabled={!model.enabled}
                          onClick={() => {
                            selectModel(model.id);
                            setOpen(false);
                            setQuery('');
                          }}
                          className={`flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-left transition-colors disabled:opacity-40 ${
                            active ? 'bg-accent-soft' : 'hover:bg-hover'
                          }`}
                        >
                          <span className="w-4 shrink-0">
                            {active ? <Check size={14} className="text-accent" /> : null}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span className="truncate text-[13.5px] font-medium text-ink">
                                {model.display_name}
                              </span>
                              <AvailabilityDot model={model} />
                            </span>
                            <span className="mt-0.5 block truncate font-mono text-[11px] text-faint">
                              {model.id}
                            </span>
                          </span>
                          <CapabilityDots model={model} />
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-line bg-bg-subtle px-3 py-2">
              <span className="flex items-center gap-1.5 text-[11px] text-faint">
                <Zap size={12} /> Grey icons mean unverified
              </span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  openSettings('models');
                }}
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-accent hover:underline"
              >
                <Settings2 size={13} /> Test &amp; configure
              </button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

export function ModelBadge({ modelId }: { modelId: string | null }) {
  const models = useAppStore((state) => state.models);
  const model = models.find((item) => item.id === modelId);
  if (!model) return null;
  return (
    <Badge tone="neutral" className="font-mono">
      {model.display_name}
    </Badge>
  );
}