import { motion } from 'framer-motion';
import {
  ArrowRight,
  Bot,
  Code2,
  FileSearch,
  FileText,
  Globe,
  Image as ImageIcon,
  Sparkles,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { ModelSelector } from './ModelSelector';

const STARTERS = [
  {
    icon: Code2,
    title: 'Write and debug code',
    prompt: 'Write a Python function that merges two sorted lists, then explain its time complexity.',
  },
  {
    icon: FileSearch,
    title: 'Analyse a document',
    prompt: 'I will attach a document. Summarise its key points and list any risks or open questions.',
  },
  {
    icon: FileText,
    title: 'Draft a report',
    prompt: 'Draft a one-page project status report template I can export as PDF or Word.',
  },
  {
    icon: Globe,
    title: 'Research a topic',
    prompt: 'Explain how retrieval-augmented generation works and where it fails in practice.',
  },
];

export function WelcomeScreen({ onPick }: { onPick: (prompt: string) => void }) {
  const chatConfigured = useAppStore((state) => state.chatConfigured);
  const openSettings = useAppStore((state) => state.openSettings);
  const models = useAppStore((state) => state.models);
  const verified = models.filter((model) => model.available === true).length;
  const capabilities = [
    { icon: Sparkles, label: `${models.length} models, one interface` },
    { icon: FileText, label: 'PDF · Word · Excel · PowerPoint' },
    { icon: ImageIcon, label: 'Image understanding' },
    { icon: Bot, label: 'Approval-gated tools' },
  ];

  return (
    <div className="mx-auto flex w-full max-w-[820px] flex-col items-center px-4 py-10">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: 'easeOut' }}
        className="flex flex-col items-center text-center"
      >
        <span className="flex h-14 w-14 items-center justify-center rounded-lg accent-gradient text-[22px] font-bold text-accent-ink shadow-lg shadow-accent/20">
          S
        </span>
        <h1 className="mt-5 text-[30px] font-semibold leading-tight tracking-tight text-ink">
          How can I help you, <span className="accent-text-gradient">Saurabh</span>?
        </h1>
        <p className="mt-2 max-w-md text-[14px] leading-relaxed text-muted">
          Chat across Claude, GPT, Gemini and more. Attach files, generate documents, and keep every
          conversation on your own machine.
        </p>
        <div className="mt-5">
          <ModelSelector />
        </div>
        <p className="mt-2.5 text-[11.5px] text-faint">
          {chatConfigured
            ? `${verified} of ${models.length} models have passed a live test`
            : 'Add a chat provider API key to start chatting'}
        </p>
      </motion.div>

      {!chatConfigured ? (
        <motion.button
          type="button"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.15 }}
          onClick={() => openSettings('providers')}
          className="mt-6 inline-flex items-center gap-2 rounded-md border border-accent/40 bg-accent-soft px-4 py-2.5 text-[13px] font-semibold text-accent transition-colors hover:bg-accent/15"
        >
          Configure your API key <ArrowRight size={14} />
        </motion.button>
      ) : null}

      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, delay: 0.1 }}
        className="mt-9 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2"
      >
        {STARTERS.map(({ icon: Icon, title, prompt }) => (
          <button
            key={title}
            type="button"
            onClick={() => onPick(prompt)}
            className="group flex items-start gap-3 rounded-md border border-line bg-panel p-3.5 text-left transition-colors hover:border-line-strong hover:bg-raised"
          >
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-sm border border-line bg-raised text-accent">
              <Icon size={15} />
            </span>
            <span className="min-w-0">
              <span className="block text-[13.5px] font-semibold text-ink">{title}</span>
              <span className="mt-0.5 block text-[12.5px] leading-relaxed text-faint">{prompt}</span>
            </span>
            <ArrowRight
              size={15}
              className="ml-auto mt-1 shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100"
            />
          </button>
        ))}
      </motion.div>

      <div className="mt-7 flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
        {capabilities.map(({ icon: Icon, label }) => (
          <span key={label} className="inline-flex items-center gap-1.5 text-[11.5px] text-faint">
            <Icon size={13} />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}