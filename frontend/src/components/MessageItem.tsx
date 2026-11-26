import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileText,
  Image as ImageIcon,
  Link2,
  Pencil,
  RefreshCw,
  Square,
  Volume2,
  Wrench,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { useClickOutside } from '../hooks/useClickOutside';
import { copyText, formatBytes, formatTime } from '../lib/format';
import type { AgentStep, DocFormat, Message, Source } from '../lib/types';
import { Markdown } from './Markdown';
import { Badge, Notice } from './ui/Primitives';

const FORMATS: { format: DocFormat; label: string }[] = [
  { format: 'pdf', label: 'PDF report' },
  { format: 'docx', label: 'Word document' },
  { format: 'xlsx', label: 'Excel workbook' },
  { format: 'pptx', label: 'PowerPoint deck' },
];

function ActionButton({
  label,
  onClick,
  children,
  active,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`inline-flex h-7 items-center gap-1.5 rounded-xs px-2 text-[12px] font-medium transition-colors ${
        active ? 'bg-accent-soft text-accent' : 'text-faint hover:bg-hover hover:text-ink'
      }`}
    >
      {children}
    </button>
  );
}

function ExportMenu({ messageId }: { messageId: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const exportMessage = useAppStore((state) => state.exportMessage);
  useClickOutside(ref, open, () => setOpen(false));

  return (
    <div className="relative" ref={ref}>
      <ActionButton label="Export as document" onClick={() => setOpen((value) => !value)} active={open}>
        <Download size={13} /> Export
        <ChevronDown size={11} />
      </ActionButton>
      <AnimatePresence>
        {open ? (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.12 }}
            className="absolute bottom-[calc(100%+6px)] left-0 z-30 w-52 overflow-hidden rounded-md border border-line bg-panel py-1 shadow-xl shadow-black/25"
          >
            {FORMATS.map(({ format, label }) => (
              <button
                key={format}
                type="button"
                onClick={() => {
                  setOpen(false);
                  void exportMessage(messageId, format);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] text-muted transition-colors hover:bg-hover hover:text-ink"
              >
                <FileText size={14} className="text-accent" />
                {label}
                <span className="ml-auto font-mono text-[10.5px] uppercase text-faint">{format}</span>
              </button>
            ))}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function SourceList({ sources }: { sources: Source[] }) {
  return (
    <div className="mt-3 rounded-md border border-line bg-bg-subtle p-3">
      <p className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.07em] text-faint">
        <Link2 size={12} /> Sources retrieved
      </p>
      <ol className="space-y-1.5">
        {sources.map((source, index) => (
          <li key={source.url} className="flex gap-2 text-[12.5px] leading-relaxed">
            <span className="font-mono text-faint">[{index + 1}]</span>
            <a
              href={source.url}
              target="_blank"
              rel="noreferrer noopener"
              className="min-w-0 text-accent hover:underline"
            >
              <span className="block truncate font-medium">{source.title || source.url}</span>
              <span className="block truncate text-[11px] text-faint">{source.url}</span>
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}

function ToolTrace({ steps }: { steps: AgentStep[] }) {
  const [open, setOpen] = useState(true);
  const calls = steps.filter((step) => step.kind !== 'step');
  if (!calls.length) return null;
  return (
    <div className="mt-3 overflow-hidden rounded-md border border-line bg-bg-subtle">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.07em] text-faint hover:text-muted"
      >
        <Wrench size={12} /> Tool activity ({calls.length})
        <ChevronDown size={12} className={`ml-auto transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open ? (
        <div className="space-y-1.5 border-t border-line px-3 py-2.5">
          {calls.map((step, index) => (
            <div key={`${step.label}-${index}`} className="text-[12px]">
              <div className="flex items-center gap-2">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    step.status === 'error'
                      ? 'bg-danger'
                      : step.status === 'complete'
                        ? 'bg-success'
                        : 'bg-warning'
                  }`}
                />
                <span className="font-mono font-medium text-ink">{step.label}</span>
                <span className="text-faint">
                  {step.kind === 'tool_call' ? 'requested' : (step.status ?? 'complete')}
                </span>
              </div>
              {step.detail ? (
                <pre className="mt-1 max-h-40 overflow-auto rounded-xs border border-line bg-code px-2 py-1.5 font-mono text-[11px] leading-relaxed text-muted">
                  {step.detail.slice(0, 1200)}
                </pre>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function UserMessage({ message }: { message: Message }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [copied, setCopied] = useState(false);
  const editAndResend = useAppStore((state) => state.editAndResend);
  const streaming = useAppStore((state) => state.streaming);

  const onCopy = async () => {
    if (await copyText(message.content)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div className="group flex flex-col items-end gap-1.5">
      {message.attachments.length ? (
        <div className="flex max-w-[75%] flex-wrap justify-end gap-1.5">
          {message.attachments.map((attachment) => (
            <span
              key={attachment.id}
              className="inline-flex items-center gap-1.5 rounded-sm border border-line bg-panel px-2 py-1 text-[11.5px] text-muted"
            >
              {attachment.kind === 'image' ? <ImageIcon size={12} /> : <FileText size={12} />}
              <span className="max-w-[180px] truncate">{attachment.original_name}</span>
              <span className="text-faint">{formatBytes(attachment.size_bytes)}</span>
              {attachment.extraction_status === 'partial' ? (
                <span title="Only part of this file was extracted" className="text-warning">
                  <AlertTriangle size={11} />
                </span>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}

      {editing ? (
        <div className="w-full max-w-[85%] rounded-lg border border-accent/40 bg-panel p-2.5">
          <textarea
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={Math.min(10, Math.max(3, draft.split('\n').length))}
            className="w-full resize-none bg-transparent text-[14.5px] leading-relaxed text-ink focus:outline-none"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setDraft(message.content);
              }}
              className="h-8 rounded-sm px-3 text-[12.5px] font-medium text-muted hover:bg-hover"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!draft.trim()}
              onClick={() => {
                setEditing(false);
                void editAndResend(message.id, draft.trim());
              }}
              className="h-8 rounded-sm accent-gradient px-3 text-[12.5px] font-semibold text-accent-ink disabled:opacity-40"
            >
              Save &amp; resend
            </button>
          </div>
        </div>
      ) : (
        <div className="max-w-[75%] rounded-lg rounded-br-xs border border-line bg-bubble px-3.5 py-2.5 text-[14.5px] leading-relaxed text-ink">
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
        </div>
      )}

      <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <span className="mr-1 text-[10.5px] text-faint">{formatTime(message.created_at)}</span>
        <ActionButton label="Copy message" onClick={onCopy}>
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </ActionButton>
        {!streaming ? (
          <ActionButton
            label="Edit and resend"
            onClick={() => {
              setDraft(message.content);
              setEditing(true);
            }}
          >
            <Pencil size={13} />
          </ActionButton>
        ) : null}
      </div>
    </div>
  );
}

function AssistantMessage({
  message,
  onSpeak,
  onStopSpeaking,
  speaking,
}: {
  message: Message;
  onSpeak: (text: string) => void;
  onStopSpeaking: () => void;
  speaking: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const regenerate = useAppStore((state) => state.regenerate);
  const models = useAppStore((state) => state.models);
  const meta = useAppStore((state) => state.turnMeta[message.id]);
  const model = models.find((item) => item.id === message.model_id);
  const isStreaming = message.status === 'streaming';

  const onCopy = async () => {
    if (await copyText(message.content)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div className="group flex gap-3">
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md accent-gradient text-[12px] font-bold text-accent-ink">
        S
      </span>
      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex flex-wrap items-center gap-2">
          <span className="text-[12.5px] font-semibold text-ink">Saurabh AI</span>
          {model ? (
            <span className="font-mono text-[11px] text-faint">{model.display_name}</span>
          ) : message.model_id ? (
            <span className="font-mono text-[11px] text-faint">{message.model_id}</span>
          ) : null}
          <span className="text-[10.5px] text-faint">{formatTime(message.created_at)}</span>
          {message.status === 'stopped' ? <Badge tone="warning">Stopped</Badge> : null}
          {message.usage?.total_tokens ? (
            <span className="text-[10.5px] text-faint">{message.usage.total_tokens} tokens</span>
          ) : null}
        </div>

        {meta?.notices.length ? (
          <div className="mb-2.5 space-y-1.5">
            {meta.notices.map((notice, index) => (
              <Notice key={index} tone="warning">
                {notice}
              </Notice>
            ))}
          </div>
        ) : null}

        {message.content ? (
          <div className={isStreaming ? 'stream-caret' : ''}>
            <Markdown content={message.content} />
          </div>
        ) : isStreaming ? (
          <div className="flex items-center gap-1.5 py-1.5">
            <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-accent" />
            <span
              className="pulse-dot h-1.5 w-1.5 rounded-full bg-accent"
              style={{ animationDelay: '0.15s' }}
            />
            <span
              className="pulse-dot h-1.5 w-1.5 rounded-full bg-accent"
              style={{ animationDelay: '0.3s' }}
            />
            <span className="ml-1.5 text-[12.5px] text-faint">Thinking…</span>
          </div>
        ) : null}

        {message.error ? (
          <div className="mt-2">
            <Notice tone="danger">
              <span className="flex items-start gap-1.5">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                {message.error}
              </span>
            </Notice>
          </div>
        ) : null}

        {meta?.steps.length ? <ToolTrace steps={meta.steps} /> : null}
        {meta?.sources.length ? <SourceList sources={meta.sources} /> : null}

        {!isStreaming ? (
          <div className="mt-2 flex flex-wrap items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <ActionButton label="Copy response" onClick={onCopy}>
              {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'Copied' : 'Copy'}
            </ActionButton>
            <ActionButton
              label="Regenerate response"
              onClick={() => void regenerate(message.id)}
            >
              <RefreshCw size={13} /> Retry
            </ActionButton>
            {message.content ? <ExportMenu messageId={message.id} /> : null}
            {message.content ? (
              <ActionButton
                label={speaking ? 'Stop speaking' : 'Read aloud'}
                onClick={() => (speaking ? onStopSpeaking() : onSpeak(message.content))}
                active={speaking}
              >
                {speaking ? <Square size={13} /> : <Volume2 size={13} />}
              </ActionButton>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function MessageItem({
  message,
  onSpeak,
  onStopSpeaking,
  speaking,
}: {
  message: Message;
  onSpeak: (text: string) => void;
  onStopSpeaking: () => void;
  speaking: boolean;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      className="py-3"
    >
      {message.role === 'user' ? (
        <UserMessage message={message} />
      ) : (
        <AssistantMessage
          message={message}
          onSpeak={onSpeak}
          onStopSpeaking={onStopSpeaking}
          speaking={speaking}
        />
      )}
    </motion.div>
  );
}