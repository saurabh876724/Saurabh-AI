import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Download,
  FileDown,
  FileText,
  Files,
  Image as ImageIcon,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { api } from '../lib/api';
import { downloadUrl, formatBytes, formatDateTime } from '../lib/format';
import type { DocFormat, FileRecord } from '../lib/types';
import { Badge, Button, EmptyState, Field, IconButton, Input, Notice, Select } from './ui/Primitives';

const FORMAT_LABELS: Record<DocFormat, string> = {
  pdf: 'PDF',
  docx: 'Word',
  xlsx: 'Excel',
  pptx: 'PowerPoint',
};

function PanelShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  const setPanel = useAppStore((state) => state.setPanel);
  return (
    <motion.aside
      initial={{ width: 0, opacity: 0 }}
      animate={{ width: 340, opacity: 1 }}
      exit={{ width: 0, opacity: 0 }}
      transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
      className="relative z-10 hidden h-full shrink-0 overflow-hidden border-l border-line bg-bg-subtle md:block"
    >
      <div className="flex h-full w-[340px] flex-col">
        <div className="flex items-start gap-2 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[13.5px] font-semibold text-ink">{title}</h2>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-faint">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => setPanel('none')}
            aria-label="Close panel"
            className="rounded-xs p-1 text-faint transition-colors hover:bg-hover hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">{children}</div>
      </div>
    </motion.aside>
  );
}

function FilesPanel() {
  const [files, setFiles] = useState<FileRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const activeId = useAppStore((state) => state.activeId);
  const toast = useAppStore((state) => state.toast);

  const load = async () => {
    setLoading(true);
    try {
      const result = await api.files(activeId);
      setFiles(result.files);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not load files.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const remove = async (id: string) => {
    try {
      await api.deleteFile(id);
      setFiles((current) => current.filter((file) => file.id !== id));
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not delete the file.', 'error');
    }
  };

  return (
    <PanelShell
      title="Files"
      subtitle={activeId ? 'Uploaded and generated files in this chat' : 'All files stored on this machine'}
    >
      {loading ? (
        <div className="space-y-2">
          {[0, 1, 2].map((index) => (
            <div key={index} className="shimmer h-16 rounded-md" />
          ))}
        </div>
      ) : files.length === 0 ? (
        <EmptyState
          icon={<Files size={18} />}
          title="No files yet"
          body="Attach a PDF, Word, Excel, PowerPoint, text file or image with the paperclip in the composer."
        />
      ) : (
        <div className="space-y-2">
          {files.map((file) => (
            <div key={file.id} className="rounded-md border border-line bg-panel p-2.5">
              <div className="flex items-start gap-2">
                <span className="mt-0.5 text-accent">
                  {file.kind === 'image' ? <ImageIcon size={15} /> : <FileText size={15} />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12.5px] font-medium text-ink">{file.original_name}</p>
                  <p className="mt-0.5 text-[11px] text-faint">
                    {formatBytes(file.size_bytes)} · {formatDateTime(file.created_at)}
                  </p>
                </div>
              </div>
              {file.kind !== 'image' ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <Badge
                    tone={
                      file.extraction_status === 'complete'
                        ? 'success'
                        : file.extraction_status === 'partial'
                          ? 'warning'
                          : file.extraction_status === 'failed'
                            ? 'danger'
                            : 'neutral'
                    }
                  >
                    {file.extraction_status}
                  </Badge>
                  <span className="text-[11px] text-faint">
                    {file.extracted_chars.toLocaleString()} chars
                    {file.unit_label ? ` · ${file.extracted_units}/${file.total_units} ${file.unit_label}` : ''}
                  </span>
                </div>
              ) : null}
              {file.extraction_note ? (
                <p className="mt-1.5 text-[11px] leading-relaxed text-warning">{file.extraction_note}</p>
              ) : null}
              <div className="mt-2 flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => downloadUrl(api.fileUrl(file.id), file.original_name)}
                >
                  <Download size={13} /> Download
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void remove(file.id)}>
                  <Trash2 size={13} /> Delete
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </PanelShell>
  );
}

function DocumentsPanel() {
  const documents = useAppStore((state) => state.documents);
  const removeDocument = useAppStore((state) => state.removeDocument);
  const createDocument = useAppStore((state) => state.createDocument);
  const refreshDocuments = useAppStore((state) => state.refreshDocuments);
  const [creating, setCreating] = useState(false);
  const [format, setFormat] = useState<DocFormat>('pdf');
  const [title, setTitle] = useState('');
  const [markdown, setMarkdown] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void refreshDocuments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async () => {
    if (!title.trim() || !markdown.trim()) return;
    setBusy(true);
    await createDocument({ format, title: title.trim(), markdown });
    setBusy(false);
    setCreating(false);
    setTitle('');
    setMarkdown('');
  };

  return (
    <PanelShell
      title="Documents"
      subtitle="Export any reply, or build a document from your own markdown"
    >
      <Button variant="outline" size="sm" className="mb-3 w-full" onClick={() => setCreating((v) => !v)}>
        <Plus size={14} /> {creating ? 'Cancel' : 'New document from markdown'}
      </Button>

      <AnimatePresence initial={false}>
        {creating ? (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className="mb-3 space-y-2.5 rounded-md border border-line bg-panel p-3">
              <Field label="Title" htmlFor="doc-title">
                <Input
                  id="doc-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Quarterly review"
                />
              </Field>
              <Field label="Format" htmlFor="doc-format">
                <Select
                  id="doc-format"
                  value={format}
                  onChange={(event) => setFormat(event.target.value as DocFormat)}
                >
                  {(Object.keys(FORMAT_LABELS) as DocFormat[]).map((key) => (
                    <option key={key} value={key}>
                      {FORMAT_LABELS[key]} (.{key})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label="Markdown content"
                hint={
                  format === 'xlsx'
                    ? 'Include a markdown table — the first table becomes the sheet.'
                    : 'Headings, lists, tables and code blocks are all supported.'
                }
                htmlFor="doc-body"
              >
                <textarea
                  id="doc-body"
                  value={markdown}
                  onChange={(event) => setMarkdown(event.target.value)}
                  rows={7}
                  placeholder={'# Summary\n\n- Point one\n- Point two'}
                  className="w-full resize-y rounded-sm border border-line bg-bg-subtle px-3 py-2 font-mono text-[12px] leading-relaxed text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </Field>
              <Button
                variant="primary"
                size="sm"
                className="w-full"
                disabled={busy || !title.trim() || !markdown.trim()}
                onClick={() => void submit()}
              >
                {busy ? <Loader2 size={13} className="animate-spin" /> : <FileDown size={13} />}
                Generate {FORMAT_LABELS[format]}
              </Button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {documents.length === 0 ? (
        <EmptyState
          icon={<FileDown size={18} />}
          title="No documents yet"
          body="Use Export under any assistant reply to turn it into a PDF, Word file, workbook or deck."
        />
      ) : (
        <div className="space-y-2">
          {documents.map((document) => (
            <div key={document.id} className="rounded-md border border-line bg-panel p-2.5">
              <div className="flex items-start gap-2">
                <span className="mt-0.5 rounded-xs border border-line bg-raised px-1.5 py-0.5 font-mono text-[10px] uppercase text-accent">
                  {document.format}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12.5px] font-medium text-ink">{document.title}</p>
                  <p className="mt-0.5 truncate font-mono text-[10.5px] text-faint">
                    {document.stored_name}
                  </p>
                  <p className="mt-0.5 text-[11px] text-faint">
                    {formatBytes(document.size_bytes)} · {formatDateTime(document.created_at)}
                  </p>
                </div>
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => downloadUrl(api.documentUrl(document.id), document.stored_name)}
                >
                  <Download size={13} /> Download
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void removeDocument(document.id)}>
                  <Trash2 size={13} /> Delete
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </PanelShell>
  );
}

const SIZES = ['1024x1024', '1536x1024', '1024x1536'];

function ImagesPanel() {
  const status = useAppStore((state) => state.status);
  const images = useAppStore((state) => state.generatedImages);
  const busy = useAppStore((state) => state.imageBusy);
  const generateImage = useAppStore((state) => state.generateImage);
  const openSettings = useAppStore((state) => state.openSettings);
  const [prompt, setPrompt] = useState('');
  const [size, setSize] = useState(SIZES[0]);
  const [count, setCount] = useState(1);
  const configured = status?.providers.image.configured ?? false;

  return (
    <PanelShell
      title="Image studio"
      subtitle="Generation uses a dedicated provider — Coarena does not generate images"
    >
      {!configured ? (
        <div className="mb-3 space-y-2">
          <Notice tone="warning">
            <span className="flex items-start gap-1.5">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              {status?.providers.image.hint ??
                'No image-generation provider is configured. Nothing will be generated until you add one.'}
            </span>
          </Notice>
          <Button variant="outline" size="sm" className="w-full" onClick={() => openSettings('providers')}>
            Configure image provider
          </Button>
        </div>
      ) : null}

      <div className="space-y-2.5 rounded-md border border-line bg-panel p-3">
        <Field label="Prompt" htmlFor="image-prompt">
          <textarea
            id="image-prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            rows={4}
            placeholder="A quiet mountain lake at sunrise, soft mist, cinematic light"
            className="w-full resize-y rounded-sm border border-line bg-bg-subtle px-3 py-2 text-[12.5px] leading-relaxed text-ink placeholder:text-faint focus:border-accent focus:outline-none"
          />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Size" htmlFor="image-size">
            <Select id="image-size" value={size} onChange={(event) => setSize(event.target.value)}>
              {SIZES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Count" htmlFor="image-count">
            <Select
              id="image-count"
              value={String(count)}
              onChange={(event) => setCount(Number(event.target.value))}
            >
              {[1, 2, 3, 4].map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Button
          variant="primary"
          size="sm"
          className="w-full"
          disabled={!configured || busy || !prompt.trim()}
          onClick={() => void generateImage(prompt.trim(), size, count)}
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
          {busy ? 'Generating…' : 'Generate image'}
        </Button>
      </div>

      {images.length === 0 ? (
        <div className="mt-3">
          <EmptyState
            icon={<ImageIcon size={18} />}
            title="No generated images"
            body={
              configured
                ? 'Describe an image above and it will appear here, saved to your local storage.'
                : 'Image generation stays disabled until a real provider is configured. Nothing is faked.'
            }
          />
        </div>
      ) : (
        <div className="mt-3 space-y-2.5">
          {images.map((image) => (
            <div key={image.id} className="overflow-hidden rounded-md border border-line bg-panel">
              <img src={image.url} alt={image.filename} className="w-full" loading="lazy" />
              <div className="flex items-center gap-2 p-2">
                <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-faint">
                  {image.filename}
                </span>
                <IconButton
                  label={`Download ${image.filename}`}
                  onClick={() => downloadUrl(image.url, image.filename)}
                >
                  <Download size={14} />
                </IconButton>
              </div>
              {image.revised_prompt ? (
                <p className="border-t border-line px-2.5 py-2 text-[11px] leading-relaxed text-faint">
                  Provider revised the prompt: {image.revised_prompt}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </PanelShell>
  );
}

export function SidePanel() {
  const panel = useAppStore((state) => state.panel);
  return (
    <AnimatePresence initial={false}>
      {panel === 'files' ? <FilesPanel key="files" /> : null}
      {panel === 'documents' ? <DocumentsPanel key="documents" /> : null}
      {panel === 'images' ? <ImagesPanel key="images" /> : null}
    </AnimatePresence>
  );
}