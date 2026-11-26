import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowUp,
  Bot,
  Brain,
  FileText,
  Globe,
  Image as ImageIcon,
  Loader2,
  Mic,
  Paperclip,
  Square,
  X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { formatBytes } from '../lib/format';
import type { FileRecord } from '../lib/types';
import { Notice } from './ui/Primitives';

const DOCUMENT_ACCEPT = '.pdf,.docx,.txt,.csv,.xlsx,.pptx';
const IMAGE_ACCEPT = '.png,.jpg,.jpeg';

function AttachmentChip({ file, onRemove }: { file: FileRecord; onRemove: () => void }) {
  const partial = file.extraction_status === 'partial';
  const failed = file.extraction_status === 'failed';
  const detail =
    file.kind === 'image'
      ? formatBytes(file.size_bytes)
      : file.extracted_chars
        ? `${file.extracted_chars.toLocaleString()} chars${
            file.unit_label ? ` · ${file.extracted_units}/${file.total_units} ${file.unit_label}` : ''
          }`
        : 'no text extracted';

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.94 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.94 }}
      transition={{ duration: 0.14 }}
      className={`group flex items-center gap-2 rounded-sm border bg-panel py-1.5 pl-2 pr-1.5 ${
        failed ? 'border-danger/40' : partial ? 'border-warning/40' : 'border-line'
      }`}
    >
      <span className={failed ? 'text-danger' : partial ? 'text-warning' : 'text-accent'}>
        {file.kind === 'image' ? <ImageIcon size={14} /> : <FileText size={14} />}
      </span>
      <span className="min-w-0">
        <span className="block max-w-[190px] truncate text-[12.5px] font-medium text-ink">
          {file.original_name}
        </span>
        <span className="block text-[10.5px] text-faint">{detail}</span>
      </span>
      {partial || failed ? (
        <span title={file.extraction_note ?? ''} className={failed ? 'text-danger' : 'text-warning'}>
          <AlertTriangle size={13} />
        </span>
      ) : null}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${file.original_name}`}
        className="rounded-xs p-1 text-faint transition-colors hover:bg-hover hover:text-danger"
      >
        <X size={13} />
      </button>
    </motion.div>
  );
}

function ModeToggle({
  active,
  onClick,
  icon,
  label,
  title,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  title: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={`inline-flex h-8 items-center gap-1.5 rounded-sm border px-2.5 text-[12.5px] font-medium transition-colors ${
        active
          ? 'border-accent/45 bg-accent-soft text-accent'
          : 'border-line text-muted hover:bg-hover hover:text-ink'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

export function Composer({
  speech,
}: {
  speech: {
    sttAvailable: boolean;
    listening: boolean;
    interim: string;
    error: string | null;
    startListening: () => void;
    stopListening: () => void;
  };
}) {
  const [dragging, setDragging] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  const text = useAppStore((state) => state.draft);
  const setText = useAppStore((state) => state.setDraft);
  const attachments = useAppStore((state) => state.attachments);
  const uploading = useAppStore((state) => state.uploading);
  const uploadFiles = useAppStore((state) => state.uploadFiles);
  const removeAttachment = useAppStore((state) => state.removeAttachment);
  const send = useAppStore((state) => state.send);
  const stop = useAppStore((state) => state.stop);
  const streaming = useAppStore((state) => state.streaming);
  const sendOnEnter = useAppStore((state) => state.sendOnEnter);
  const useMemory = useAppStore((state) => state.useMemory);
  const useSearch = useAppStore((state) => state.useSearch);
  const agentMode = useAppStore((state) => state.agentMode);
  const toggleMemory = useAppStore((state) => state.toggleMemory);
  const toggleSearch = useAppStore((state) => state.toggleSearch);
  const toggleAgent = useAppStore((state) => state.toggleAgent);
  const status = useAppStore((state) => state.status);
  const chatConfigured = useAppStore((state) => state.chatConfigured);
  const openSettings = useAppStore((state) => state.openSettings);
  const selectedModel = useAppStore((state) => state.selectedModel);

  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, 220)}px`;
  }, [text]);

  const submit = () => {
    const value = text.trim();
    if (!value && !attachments.length) return;
    void send(value);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && sendOnEnter && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!streaming) submit();
    }
  };

  const onDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length) void uploadFiles(files);
  };

  const canSend = (text.trim().length > 0 || attachments.length > 0) && !!selectedModel && !uploading;

  return (
    <div className="px-4 pb-4 pt-1">
      <div className="mx-auto w-full max-w-[820px]">
        {!chatConfigured ? (
          <div className="mb-2">
            <Notice tone="warning">
              <span className="flex flex-wrap items-center gap-1.5">
                <AlertTriangle size={13} />
                Coarena is not configured, so no model can answer yet.
                <button
                  type="button"
                  onClick={() => openSettings('providers')}
                  className="font-semibold underline underline-offset-2"
                >
                  Add your API key
                </button>
              </span>
            </Notice>
          </div>
        ) : null}

        {speech.error ? (
          <div className="mb-2">
            <Notice tone="danger">{speech.error}</Notice>
          </div>
        ) : null}

        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`rounded-lg border bg-panel shadow-lg shadow-black/5 transition-colors ${
            dragging ? 'border-accent bg-accent-soft' : 'border-line focus-within:border-line-strong'
          }`}
        >
          <AnimatePresence initial={false}>
            {attachments.length || uploading ? (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="overflow-hidden"
              >
                <div className="flex flex-wrap gap-2 border-b border-line px-3 py-2.5">
                  <AnimatePresence>
                    {attachments.map((file) => (
                      <AttachmentChip
                        key={file.id}
                        file={file}
                        onRemove={() => removeAttachment(file.id)}
                      />
                    ))}
                  </AnimatePresence>
                  {uploading ? (
                    <span className="inline-flex items-center gap-2 rounded-sm border border-line bg-raised px-2.5 py-2 text-[12px] text-muted">
                      <Loader2 size={13} className="animate-spin" />
                      Uploading and extracting…
                    </span>
                  ) : null}
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>

          {speech.listening && speech.interim ? (
            <p className="border-b border-line px-3.5 py-2 text-[13px] italic text-faint">
              {speech.interim}
            </p>
          ) : null}

          <textarea
            ref={textareaRef}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            rows={1}
            placeholder={
              agentMode
                ? 'Describe a task for the agent — it will plan, then ask before acting…'
                : 'Ask anything, attach a document or image, or drop files here…'
            }
            aria-label="Message"
            className="max-h-[220px] w-full resize-none bg-transparent px-3.5 py-3 text-[14.5px] leading-relaxed text-ink placeholder:text-faint focus:outline-none"
          />

          <div className="flex flex-wrap items-center gap-1.5 px-2.5 pb-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept={DOCUMENT_ACCEPT}
              multiple
              hidden
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                if (files.length) void uploadFiles(files);
                event.target.value = '';
              }}
            />
            <input
              ref={imageInputRef}
              type="file"
              accept={IMAGE_ACCEPT}
              multiple
              hidden
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                if (files.length) void uploadFiles(files);
                event.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title={`Attach a document (max ${status?.limits.max_upload_mb ?? 25} MB)`}
              aria-label="Attach document"
              className="inline-flex h-8 w-8 items-center justify-center rounded-sm text-muted transition-colors hover:bg-hover hover:text-ink"
            >
              <Paperclip size={16} />
            </button>
            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              title="Attach an image (needs a verified vision model)"
              aria-label="Attach image"
              className="inline-flex h-8 w-8 items-center justify-center rounded-sm text-muted transition-colors hover:bg-hover hover:text-ink"
            >
              <ImageIcon size={16} />
            </button>
            <button
              type="button"
              onClick={() => (speech.listening ? speech.stopListening() : speech.startListening())}
              disabled={!speech.sttAvailable}
              title={
                speech.sttAvailable
                  ? speech.listening
                    ? 'Stop listening'
                    : 'Dictate with your microphone'
                  : 'No speech-to-text available. Configure a provider in Settings.'
              }
              aria-label={speech.listening ? 'Stop listening' : 'Start voice input'}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-sm transition-colors disabled:opacity-35 ${
                speech.listening
                  ? 'bg-danger/15 text-danger'
                  : 'text-muted hover:bg-hover hover:text-ink'
              }`}
            >
              <Mic size={16} className={speech.listening ? 'pulse-dot' : ''} />
            </button>

            <span className="mx-1 h-5 w-px bg-line" />

            <ModeToggle
              active={useSearch}
              onClick={() => toggleSearch(!useSearch)}
              icon={<Globe size={13} />}
              label="Search"
              title={
                status?.providers.search.configured
                  ? 'Search the web before answering'
                  : 'No search provider configured — the assistant will say so instead of pretending'
              }
            />
            <ModeToggle
              active={useMemory}
              onClick={() => toggleMemory(!useMemory)}
              icon={<Brain size={13} />}
              label="Memory"
              title="Include your saved long-term memory"
            />
            <ModeToggle
              active={agentMode}
              onClick={() => toggleAgent(!agentMode)}
              icon={<Bot size={13} />}
              label="Agent"
              title="Let the model use tools. Every sensitive action asks for your approval."
            />

            <span className="ml-auto flex items-center gap-2">
              <span className="hidden text-[11px] text-faint sm:block">
                {sendOnEnter ? 'Enter to send · Shift+Enter for a new line' : 'Use the send button'}
              </span>
              {streaming ? (
                <button
                  type="button"
                  onClick={() => void stop()}
                  aria-label="Stop generating"
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line bg-raised px-3 text-[13px] font-semibold text-ink transition-colors hover:bg-hover"
                >
                  <Square size={13} className="fill-current" /> Stop
                </button>
              ) : (
                <button
                  type="button"
                  onClick={submit}
                  disabled={!canSend}
                  aria-label="Send message"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-md accent-gradient text-accent-ink transition-opacity disabled:opacity-30"
                >
                  <ArrowUp size={17} />
                </button>
              )}
            </span>
          </div>
        </div>

        <p className="mt-2 text-center text-[11px] leading-relaxed text-faint">
          {status?.privacy_note ??
            'Saurabh AI can make mistakes. Verify important information before relying on it.'}
        </p>
      </div>
    </div>
  );
}