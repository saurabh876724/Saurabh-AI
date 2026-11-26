import { useMemo, useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw, Search, XCircle } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { streamSse } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import type { PreferenceRole } from '../../lib/types';
import { Badge, Button, Field, Notice, Select } from '../ui/Primitives';

const ROLES: { role: PreferenceRole; label: string; hint: string }[] = [
  { role: 'default', label: 'Default model', hint: 'Used for every new conversation.' },
  { role: 'coding', label: 'Coding model', hint: 'Your pick for writing and debugging code.' },
  { role: 'reasoning', label: 'Reasoning model', hint: 'Your pick for long, careful analysis.' },
  { role: 'fast', label: 'Fast model', hint: 'Your pick for quick, cheap answers.' },
  { role: 'vision', label: 'Image model', hint: 'Used when a message includes an image.' },
];

function CapabilityCell({ value }: { value: boolean | null }) {
  if (value === null) return <span className="text-[11.5px] text-faint">untested</span>;
  return value ? (
    <span className="inline-flex items-center gap-1 text-[11.5px] text-success">
      <CheckCircle2 size={12} /> yes
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-[11.5px] text-faint">
      <XCircle size={12} /> no
    </span>
  );
}

export function ModelsTab() {
  const models = useAppStore((state) => state.models);
  const preferences = useAppStore((state) => state.preferences);
  const setPreference = useAppStore((state) => state.setPreference);
  const verifyModel = useAppStore((state) => state.verifyModel);
  const verifying = useAppStore((state) => state.verifying);
  const refreshModels = useAppStore((state) => state.refreshModels);
  const chatConfigured = useAppStore((state) => state.chatConfigured);
  const status = useAppStore((state) => state.status);
  const toast = useAppStore((state) => state.toast);

  const [query, setQuery] = useState('');
  const [withVision, setWithVision] = useState(true);
  const [withTools, setWithTools] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ done: 0, total: 0 });

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return models;
    return models.filter(
      (model) =>
        model.id.toLowerCase().includes(needle) ||
        model.display_name.toLowerCase().includes(needle) ||
        model.family.toLowerCase().includes(needle),
    );
  }, [models, query]);

  const runBatch = async () => {
    setBatchRunning(true);
    setBatchProgress({ done: 0, total: filtered.length });
    const controller = new AbortController();
    try {
      await streamSse(
        '/models/verify',
        { model_ids: filtered.map((model) => model.id), vision: withVision, tools: withTools },
        ({ event, data }) => {
          if (event === 'start') setBatchProgress({ done: 0, total: Number(data.total ?? 0) });
          if (event === 'result') {
            setBatchProgress((current) => ({ ...current, done: current.done + 1 }));
            void refreshModels();
          }
          if (event === 'done') toast(`Tested ${data.verified} models.`, 'success');
        },
        controller.signal,
      );
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Verification failed.', 'error');
    } finally {
      setBatchRunning(false);
    }
  };

  const rpm = status?.limits.coarena_max_rpm ?? 30;

  return (
    <div className="space-y-5">
      <section>
        <h3 className="text-[13px] font-semibold text-ink">Model preferences</h3>
        <p className="mt-0.5 text-[11.5px] text-faint">
          These are your choices, not claims about the models. Capabilities below come only from live tests.
        </p>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {ROLES.map(({ role, label, hint }) => (
            <Field key={role} label={label} hint={hint} htmlFor={`pref-${role}`}>
              <Select
                id={`pref-${role}`}
                value={preferences[role] ?? ''}
                onChange={(event) => void setPreference(role, event.target.value || null)}
              >
                <option value="">Not set</option>
                {models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.display_name}
                  </option>
                ))}
              </Select>
            </Field>
          ))}
        </div>
      </section>

      <section>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-[13px] font-semibold text-ink">Capability tests</h3>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-faint">
              Each test sends a real request. Batch runs are paced at {rpm} requests/minute to respect the
              free tier.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-[12px] text-muted">
              <input
                type="checkbox"
                checked={withVision}
                onChange={(event) => setWithVision(event.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              Vision
            </label>
            <label className="flex items-center gap-1.5 text-[12px] text-muted">
              <input
                type="checkbox"
                checked={withTools}
                onChange={(event) => setWithTools(event.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              Tools
            </label>
            <Button
              variant="primary"
              size="sm"
              disabled={!chatConfigured || batchRunning || filtered.length === 0}
              onClick={() => void runBatch()}
            >
              {batchRunning ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              {batchRunning ? `${batchProgress.done}/${batchProgress.total}` : `Test ${filtered.length}`}
            </Button>
          </div>
        </div>

        {!chatConfigured ? (
          <div className="mt-3">
            <Notice tone="warning">
              Add your Coarena API key in the Providers tab before testing models. Nothing is assumed to work.
            </Notice>
          </div>
        ) : null}

        <div className="relative mt-3">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter models"
            className="h-9 w-full rounded-sm border border-line bg-bg-subtle pl-8 pr-3 text-[13px] placeholder:text-faint focus:border-accent focus:outline-none"
          />
        </div>

        <div className="mt-3 overflow-hidden rounded-md border border-line">
          <table className="w-full text-left">
            <thead className="bg-raised text-[10.5px] uppercase tracking-[0.06em] text-faint">
              <tr>
                <th className="px-3 py-2 font-semibold">Model</th>
                <th className="px-2 py-2 font-semibold">Live</th>
                <th className="px-2 py-2 font-semibold">Vision</th>
                <th className="px-2 py-2 font-semibold">Tools</th>
                <th className="px-2 py-2 font-semibold">Tested</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-panel">
              {filtered.map((model) => (
                <tr key={model.id} className="align-middle">
                  <td className="px-3 py-2">
                    <span className="block text-[12.5px] font-medium text-ink">{model.display_name}</span>
                    <span className="block font-mono text-[10.5px] text-faint">{model.id}</span>
                    {model.error ? (
                      <span className="mt-0.5 block text-[10.5px] leading-snug text-danger">
                        {model.error}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-2 py-2">
                    {model.available === null ? (
                      <Badge tone="neutral">untested</Badge>
                    ) : model.available ? (
                      <Badge tone="success">{model.latency_ms ?? '?'} ms</Badge>
                    ) : (
                      <Badge tone="danger">down</Badge>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    <CapabilityCell value={model.capabilities.vision} />
                  </td>
                  <td className="px-2 py-2">
                    <CapabilityCell value={model.capabilities.tool_calls} />
                  </td>
                  <td className="px-2 py-2 text-[10.5px] text-faint">
                    {model.checked_at ? formatDateTime(model.checked_at) : '—'}
                  </td>
                  <td className="px-2 py-2 text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!chatConfigured || verifying === model.id || batchRunning}
                      onClick={() => void verifyModel(model.id, withVision, withTools)}
                    >
                      {verifying === model.id ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <RefreshCw size={12} />
                      )}
                      Test
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}