import { useEffect, useState } from 'react';
import { Brain, Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { formatDateTime } from '../../lib/format';
import type { MemoryKind } from '../../lib/types';
import { Badge, Button, EmptyState, Field, IconButton, Notice, Select, Toggle } from '../ui/Primitives';

const KINDS: { value: MemoryKind; label: string }[] = [
  { value: 'preference', label: 'Preference' },
  { value: 'fact', label: 'Fact' },
  { value: 'instruction', label: 'Standing instruction' },
  { value: 'context', label: 'Project context' },
];

export function MemoryTab() {
  const memories = useAppStore((state) => state.memories);
  const enabled = useAppStore((state) => state.memoryEnabled);
  const setEnabled = useAppStore((state) => state.setMemoryEnabled);
  const refresh = useAppStore((state) => state.refreshMemories);
  const add = useAppStore((state) => state.addMemory);
  const edit = useAppStore((state) => state.editMemory);
  const toggleItem = useAppStore((state) => state.toggleMemoryItem);
  const remove = useAppStore((state) => state.removeMemory);

  const [content, setContent] = useState('');
  const [kind, setKind] = useState<MemoryKind>('preference');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async () => {
    if (!content.trim()) return;
    setBusy(true);
    await add(content.trim(), kind);
    setBusy(false);
    setContent('');
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-4 rounded-md border border-line bg-panel p-3.5">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-ink">Long-term memory</p>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-faint">
            When enabled, these entries are added to each request. Nothing is saved automatically — you
            decide what is remembered.
          </p>
        </div>
        <Toggle checked={enabled} onChange={(value) => void setEnabled(value)} label="Enable memory" />
      </div>

      <Notice tone="warning">
        Do not store passwords, API keys, financial details or other sensitive information here. Memory is
        sent to the model provider with every request.
      </Notice>

      <section className="rounded-md border border-line bg-panel p-3.5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_180px]">
          <Field label="What should be remembered?" htmlFor="memory-content">
            <textarea
              id="memory-content"
              value={content}
              onChange={(event) => setContent(event.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="I prefer Python with type hints and short explanations."
              className="w-full resize-y rounded-sm border border-line bg-bg-subtle px-3 py-2 text-[13px] leading-relaxed text-ink placeholder:text-faint focus:border-accent focus:outline-none"
            />
          </Field>
          <Field label="Type" htmlFor="memory-kind">
            <Select
              id="memory-kind"
              value={kind}
              onChange={(event) => setKind(event.target.value as MemoryKind)}
            >
              {KINDS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Button variant="primary" size="sm" disabled={busy || !content.trim()} onClick={() => void submit()}>
            <Plus size={13} /> Save memory
          </Button>
          <span className="text-[11px] text-faint">{content.length}/2000</span>
        </div>
      </section>

      {memories.length === 0 ? (
        <EmptyState
          icon={<Brain size={18} />}
          title="Nothing remembered yet"
          body="Save a preference or a standing instruction and it will be applied to future conversations."
        />
      ) : (
        <div className="space-y-2">
          {memories.map((memory) => (
            <div
              key={memory.id}
              className={`rounded-md border bg-panel p-3 ${memory.enabled ? 'border-line' : 'border-line opacity-60'}`}
            >
              <div className="flex items-center gap-2">
                <Badge tone="accent">{memory.kind}</Badge>
                <Badge tone="neutral">{memory.scope}</Badge>
                <span className="ml-auto text-[10.5px] text-faint">
                  {formatDateTime(memory.updated_at)}
                </span>
              </div>

              {editing === memory.id ? (
                <div className="mt-2">
                  <textarea
                    autoFocus
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    rows={3}
                    className="w-full resize-y rounded-sm border border-accent/50 bg-bg-subtle px-3 py-2 text-[13px] leading-relaxed text-ink focus:outline-none"
                  />
                  <div className="mt-2 flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                      <X size={13} /> Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!draft.trim()}
                      onClick={() => {
                        void edit(memory.id, draft.trim());
                        setEditing(null);
                      }}
                    >
                      <Check size={13} /> Save
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-ink">
                  {memory.content}
                </p>
              )}

              <div className="mt-2.5 flex items-center gap-2">
                <Toggle
                  checked={memory.enabled === 1}
                  onChange={(value) => void toggleItem(memory.id, value)}
                  label={`Enable memory: ${memory.content.slice(0, 40)}`}
                />
                <span className="text-[11px] text-faint">
                  {memory.enabled ? 'Included in requests' : 'Paused'}
                </span>
                <span className="ml-auto flex items-center gap-1">
                  <IconButton
                    label="Edit memory"
                    onClick={() => {
                      setEditing(memory.id);
                      setDraft(memory.content);
                    }}
                  >
                    <Pencil size={14} />
                  </IconButton>
                  <IconButton label="Delete memory" onClick={() => void remove(memory.id)}>
                    <Trash2 size={14} />
                  </IconButton>
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}