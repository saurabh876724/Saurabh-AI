import { useEffect, useState } from 'react';
import { ExternalLink, Eye, EyeOff, KeyRound, Loader2, Save } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { api } from '../../lib/api';
import type { ProviderUpdate } from '../../lib/types';
import { Badge, Button, Field, Input, Notice, Select } from '../ui/Primitives';

function SecretInput({
  id,
  value,
  onChange,
  hint,
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  placeholder: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <div className="relative">
        <Input
          id={id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          className="pr-9 font-mono text-[12.5px]"
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          aria-label={visible ? 'Hide key' : 'Show key'}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-faint hover:text-ink"
        >
          {visible ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
      </div>
      {hint ? <p className="mt-1 font-mono text-[10.5px] text-faint">Stored: {hint}</p> : null}
    </div>
  );
}

function SectionCard({
  title,
  description,
  configured,
  children,
}: {
  title: string;
  description: string;
  configured: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-md border border-line bg-panel p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-faint">{description}</p>
        </div>
        <Badge tone={configured ? 'success' : 'warning'}>{configured ? 'Configured' : 'Not configured'}</Badge>
      </div>
      <div className="mt-3.5 space-y-3">{children}</div>
    </section>
  );
}

export function ProvidersTab() {
  const providers = useAppStore((state) => state.providers);
  const refreshProviders = useAppStore((state) => state.refreshProviders);
  const refreshModels = useAppStore((state) => state.refreshModels);
  const toast = useAppStore((state) => state.toast);
  const privacyNote = useAppStore((state) => state.status?.privacy_note);

  const [form, setForm] = useState<ProviderUpdate>({});
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void refreshProviders().finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (patch: ProviderUpdate) => setForm((current) => ({ ...current, ...patch }));

  const save = async () => {
    const payload = Object.fromEntries(
      Object.entries(form).filter(([, value]) => value !== '' && value !== undefined),
    ) as ProviderUpdate;
    if (!Object.keys(payload).length) {
      toast('Nothing to save.', 'info');
      return;
    }
    setSaving(true);
    try {
      const result = await api.saveProviders(payload);
      setForm({});
      await refreshProviders();
      await refreshModels();
      toast(`Saved ${result.saved.length} setting(s) to the local .env file.`, 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading || !providers) {
    return (
      <div className="space-y-3">
        {[0, 1, 2].map((index) => (
          <div key={index} className="shimmer h-32 rounded-md" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Notice tone="info">
        Keys are written to the backend <span className="font-mono">.env</span> file on this machine and are
        never returned to the browser. Only a masked hint is shown.
      </Notice>

      <SectionCard
        title="Coarena — chat models"
        description={`OpenAI-compatible gateway. Free tier: ${providers.coarena.free_tier}.`}
        configured={providers.coarena.configured}
      >
        <Field
          label="API key"
          hint={
            <a
              href={providers.coarena.key_page}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-accent hover:underline"
            >
              Create a key at coarena.ai <ExternalLink size={11} />
            </a>
          }
          htmlFor="coarena-key"
        >
          <SecretInput
            id="coarena-key"
            value={form.coarena_api_key ?? ''}
            onChange={(value) => update({ coarena_api_key: value })}
            hint={providers.coarena.key_hint || undefined}
            placeholder="Paste your Coarena API key"
          />
        </Field>
        <Field label="Base URL" htmlFor="coarena-url">
          <Input
            id="coarena-url"
            value={form.coarena_base_url ?? providers.coarena.base_url}
            onChange={(event) => update({ coarena_base_url: event.target.value })}
            className="font-mono text-[12.5px]"
          />
        </Field>
        {privacyNote ? <Notice tone="warning">{privacyNote}</Notice> : null}
      </SectionCard>

      <SectionCard
        title="CanTrustAI — chat models"
        description={`OpenAI-compatible gateway. ${providers.cantrust.free_tier}`}
        configured={providers.cantrust.configured}
      >
        <Field
          label="API key"
          hint={
            <a
              href={providers.cantrust.key_page}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-accent hover:underline"
            >
              Create a key at cantrustai.xyz <ExternalLink size={11} />
            </a>
          }
          htmlFor="cantrust-key"
        >
          <SecretInput
            id="cantrust-key"
            value={form.cantrust_api_key ?? ''}
            onChange={(value) => update({ cantrust_api_key: value })}
            hint={providers.cantrust.key_hint || undefined}
            placeholder="Paste your CanTrustAI API key"
          />
        </Field>
        <Field label="Base URL" htmlFor="cantrust-url">
          <Input
            id="cantrust-url"
            value={form.cantrust_base_url ?? providers.cantrust.base_url}
            onChange={(event) => update({ cantrust_base_url: event.target.value })}
            className="font-mono text-[12.5px]"
          />
        </Field>
        <p className="text-[11.5px] leading-relaxed text-faint">
          Model IDs here are namespaced, for example <span className="font-mono">anthropic/claude-haiku-5.5</span>.
          Your key only accepts the models on its allowlist; anything else is rejected.
        </p>
      </SectionCard>

      <SectionCard
        title="Web search"
        description="Needed for real internet research. Without it the assistant states that no search happened."
        configured={providers.search.configured}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Provider" htmlFor="search-provider">
            <Select
              id="search-provider"
              value={form.search_provider ?? providers.search.provider}
              onChange={(event) => update({ search_provider: event.target.value })}
            >
              <option value="none">None (disabled)</option>
              <option value="tavily">Tavily</option>
              <option value="brave">Brave Search</option>
            </Select>
          </Field>
          <Field label="API key" htmlFor="search-key">
            <SecretInput
              id="search-key"
              value={form.search_api_key ?? ''}
              onChange={(value) => update({ search_api_key: value })}
              hint={providers.search.key_hint || undefined}
              placeholder="Search provider key"
            />
          </Field>
        </div>
      </SectionCard>

      <SectionCard
        title="Image generation"
        description="A dedicated provider. Coarena's image support means image input, not generation."
        configured={providers.image.configured}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Provider" htmlFor="image-provider">
            <Select
              id="image-provider"
              value={form.image_provider ?? providers.image.provider}
              onChange={(event) => update({ image_provider: event.target.value })}
            >
              <option value="none">None (disabled)</option>
              <option value="openai">OpenAI-compatible images API</option>
            </Select>
          </Field>
          <Field label="Model" htmlFor="image-model">
            <Input
              id="image-model"
              value={form.image_model ?? providers.image.model ?? 'gpt-image-1'}
              onChange={(event) => update({ image_model: event.target.value })}
              className="font-mono text-[12.5px]"
            />
          </Field>
        </div>
        <Field label="API key" htmlFor="image-key">
          <SecretInput
            id="image-key"
            value={form.image_api_key ?? ''}
            onChange={(value) => update({ image_api_key: value })}
            hint={providers.image.key_hint || undefined}
            placeholder="Image provider key"
          />
        </Field>
      </SectionCard>

      <SectionCard
        title="Voice"
        description="Browser speech works with no key. Server speech needs an OpenAI-compatible audio API."
        configured={providers.voice.server_stt && providers.voice.server_tts}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Speech to text" htmlFor="stt-provider">
            <Select
              id="stt-provider"
              value={form.stt_provider ?? providers.voice.stt_provider}
              onChange={(event) => update({ stt_provider: event.target.value })}
            >
              <option value="browser">Browser (free, on-device)</option>
              <option value="openai">Server (OpenAI-compatible)</option>
              <option value="none">Disabled</option>
            </Select>
          </Field>
          <Field label="Text to speech" htmlFor="tts-provider">
            <Select
              id="tts-provider"
              value={form.tts_provider ?? providers.voice.tts_provider}
              onChange={(event) => update({ tts_provider: event.target.value })}
            >
              <option value="browser">Browser (free, on-device)</option>
              <option value="openai">Server (OpenAI-compatible)</option>
              <option value="none">Disabled</option>
            </Select>
          </Field>
        </div>
        <Field label="API key" htmlFor="voice-key">
          <SecretInput
            id="voice-key"
            value={form.voice_api_key ?? ''}
            onChange={(value) => update({ voice_api_key: value })}
            hint={providers.voice.key_hint || undefined}
            placeholder="Only needed for server speech"
          />
        </Field>
        <p className="text-[11.5px] text-faint">
          Active voice: {providers.voice.stt_configured ? 'input ready' : 'input unavailable'} ·{' '}
          {providers.voice.tts_configured ? 'output ready' : 'output unavailable'}
        </p>
      </SectionCard>

      <div className="sticky bottom-0 -mx-1 flex items-center gap-3 border-t border-line bg-bg px-1 py-3">
        <Button variant="primary" onClick={() => void save()} disabled={saving}>
          {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
          Save to local .env
        </Button>
        <span className="flex items-center gap-1.5 text-[11.5px] text-faint">
          <KeyRound size={13} /> Changes apply immediately — no restart needed.
        </span>
      </div>
    </div>
  );
}