import { Database, HardDrive, ShieldCheck } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Notice } from '../ui/Primitives';

export function AboutTab() {
  const status = useAppStore((state) => state.status);
  const models = useAppStore((state) => state.models);

  if (!status) return null;

  const counts = [
    { label: 'Conversations', value: status.counts.conversations },
    { label: 'Messages', value: status.counts.messages },
    { label: 'Files', value: status.counts.files },
    { label: 'Documents', value: status.counts.documents },
    { label: 'Memories', value: status.counts.memories },
  ];

  const providers = [
    {
      label: 'Chat',
      value: status.providers.chat.active.join(' + ') || 'none configured',
      ok: status.providers.chat.configured,
    },
    { label: 'Web search', value: status.providers.search.provider, ok: status.providers.search.configured },
    { label: 'Image generation', value: status.providers.image.provider, ok: status.providers.image.configured },
    {
      label: 'Speech to text',
      value: status.providers.voice.stt_provider,
      ok: status.providers.voice.stt_configured,
    },
    {
      label: 'Text to speech',
      value: status.providers.voice.tts_provider,
      ok: status.providers.voice.tts_configured,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-md border border-line bg-panel p-4">
        <span className="flex h-11 w-11 items-center justify-center rounded-md accent-gradient text-[17px] font-bold text-accent-ink">
          S
        </span>
        <div>
          <p className="text-[14px] font-semibold text-ink">{status.app}</p>
          <p className="text-[11.5px] text-faint">
            Version {status.version} · {models.length} models registered ·{' '}
            {models.filter((model) => model.available === true).length} verified live
          </p>
        </div>
      </div>

      <Notice tone="warning">{status.privacy_note}</Notice>

      <section className="rounded-md border border-line bg-panel p-3.5">
        <h3 className="flex items-center gap-2 text-[13px] font-semibold text-ink">
          <ShieldCheck size={14} className="text-success" /> How your data is handled
        </h3>
        <ul className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-muted">
          <li>Provider keys live only in the backend .env file and are never sent to the browser.</li>
          <li>Conversations, files, documents and memory are stored in a local SQLite database.</li>
          <li>The backend requires a local access token that never reaches browser JavaScript.</li>
          <li>Prompts and replies do leave this machine — they are sent to the model provider you choose.</li>
        </ul>
      </section>

      <section>
        <h3 className="flex items-center gap-2 text-[13px] font-semibold text-ink">
          <Database size={14} className="text-accent" /> Local database
        </h3>
        <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-5">
          {counts.map((item) => (
            <div key={item.label} className="rounded-md border border-line bg-panel px-3 py-2.5">
              <p className="text-[19px] font-semibold leading-tight text-ink">{item.value}</p>
              <p className="mt-0.5 text-[11px] text-faint">{item.label}</p>
            </div>
          ))}
        </div>
        <p className="mt-2 flex items-start gap-1.5 break-all font-mono text-[10.5px] leading-relaxed text-faint">
          <HardDrive size={12} className="mt-0.5 shrink-0" />
          {status.storage_dir}
        </p>
      </section>

      <section>
        <h3 className="text-[13px] font-semibold text-ink">Providers</h3>
        <div className="mt-2.5 divide-y divide-line overflow-hidden rounded-md border border-line bg-panel">
          {providers.map((provider) => (
            <div key={provider.label} className="flex items-center gap-3 px-3.5 py-2.5">
              <span className="text-[12.5px] text-ink">{provider.label}</span>
              <span className="font-mono text-[11.5px] text-faint">{provider.value}</span>
              <Badge tone={provider.ok ? 'success' : 'warning'} className="ml-auto">
                {provider.ok ? 'ready' : 'awaiting setup'}
              </Badge>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-md border border-line bg-panel p-3.5">
        <h3 className="text-[13px] font-semibold text-ink">Limits</h3>
        <div className="mt-2 grid grid-cols-1 gap-1.5 text-[12px] text-muted sm:grid-cols-3">
          <p>Upload size: {status.limits.max_upload_mb} MB</p>
          <p>Context budget: {status.limits.max_context_chars.toLocaleString()} chars</p>
          <p>Provider rate: {status.limits.coarena_max_rpm} req/min</p>
        </div>
      </section>
    </div>
  );
}