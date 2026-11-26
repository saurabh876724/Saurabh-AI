import { useRef } from 'react';
import { ArrowDown } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { useAutoScroll } from '../hooks/useAutoScroll';
import { MessageItem } from './MessageItem';
import { WelcomeScreen } from './WelcomeScreen';

export function MessageList({
  onSpeak,
  onStopSpeaking,
  speaking,
}: {
  onSpeak: (text: string) => void;
  onStopSpeaking: () => void;
  speaking: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const messages = useAppStore((state) => state.messages);
  const loading = useAppStore((state) => state.loadingConversation);
  const streaming = useAppStore((state) => state.streaming);
  const streamId = useAppStore((state) => state.streamId);
  const setDraft = useAppStore((state) => state.setDraft);
  const streamingLength = messages.find((message) => message.id === streamId)?.content.length ?? 0;

  const { pinned, scrollToBottom } = useAutoScroll(scrollRef, `${messages.length}:${streamingLength}`);

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scrollRef} className="h-full overflow-y-auto">
        {loading ? (
          <div className="mx-auto w-full max-w-[820px] space-y-5 px-4 py-8">
            {[0, 1, 2].map((index) => (
              <div key={index} className="space-y-2">
                <div className="shimmer h-3.5 w-32 rounded-xs" />
                <div className="shimmer h-3.5 w-full rounded-xs" />
                <div className="shimmer h-3.5 w-4/5 rounded-xs" />
              </div>
            ))}
          </div>
        ) : messages.length === 0 ? (
          <WelcomeScreen onPick={setDraft} />
        ) : (
          <div className="mx-auto w-full max-w-[820px] divide-y divide-line/60 px-4 py-4">
            {messages
              .filter((message) => message.role === 'user' || message.role === 'assistant')
              .map((message) => (
                <MessageItem
                  key={message.id}
                  message={message}
                  onSpeak={onSpeak}
                  onStopSpeaking={onStopSpeaking}
                  speaking={speaking}
                />
              ))}
            <div className="h-2" />
          </div>
        )}
      </div>

      {!pinned && messages.length > 0 ? (
        <button
          type="button"
          onClick={scrollToBottom}
          aria-label="Scroll to latest message"
          className="absolute bottom-4 left-1/2 flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full border border-line bg-panel text-muted shadow-lg transition-colors hover:text-ink"
        >
          <ArrowDown size={16} />
        </button>
      ) : null}

      {streaming ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-8 bg-gradient-to-b from-bg to-transparent" />
      ) : null}
    </div>
  );
}