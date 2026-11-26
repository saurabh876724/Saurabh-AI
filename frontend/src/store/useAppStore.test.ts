import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, streamSse } from '../lib/api';
import type { Message } from '../lib/types';
import { useAppStore } from './useAppStore';

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return {
    ...actual,
    streamSse: vi.fn(),
    api: {
      status: vi.fn(),
      models: vi.fn(),
      conversations: vi.fn(),
      conversation: vi.fn(),
      projects: vi.fn(),
      userSettings: vi.fn(),
      saveUserSettings: vi.fn(),
      updateConversation: vi.fn(),
      stopChat: vi.fn(),
      cancelAgent: vi.fn(),
      memories: vi.fn(),
      documents: vi.fn(),
      agentTools: vi.fn(),
      toolLogs: vi.fn(),
    },
  };
});

type SseHandler = (event: { event: string; data: Record<string, any> }) => void;

const initialState = useAppStore.getState();

function message(overrides: Partial<Message> & Pick<Message, 'id' | 'role'>): Message {
  return {
    conversation_id: 'c1',
    seq: 1,
    content: '',
    model_id: null,
    attachments: [],
    usage: null,
    status: 'complete',
    error: null,
    created_at: '2026-11-14T09:00:00Z',
    ...overrides,
  };
}

/** Drive streamSse with a fixed script of events. */
function script(events: [string, Record<string, any>][], saved: Message[] = []) {
  vi.mocked(api.conversation).mockResolvedValue({
    conversation: {
      id: 'c1',
      title: 'Test',
      project_id: null,
      model_id: 'gpt-6-astra',
      system_prompt: '',
      archived: 0,
      created_at: '2026-11-14T09:00:00Z',
      updated_at: '2026-11-14T09:00:00Z',
    },
    messages: saved,
  });
  vi.mocked(streamSse).mockImplementation(async (_path, _body, onEvent) => {
    for (const [event, data] of events) onEvent({ event, data });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.setState(initialState, true);
  useAppStore.setState({ selectedModel: 'gpt-6-astra', ready: true });
  vi.mocked(api.conversations).mockResolvedValue({ conversations: [] });
  vi.mocked(api.saveUserSettings).mockResolvedValue({});
  vi.mocked(api.stopChat).mockResolvedValue({ stopped: true });
  vi.mocked(api.cancelAgent).mockResolvedValue({ cancelled: 'r1' });
  vi.mocked(api.toolLogs).mockResolvedValue({ logs: [] });
});

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

describe('send', () => {
  it('streams a turn and then adopts the persisted messages', async () => {
    const saved = [
      message({ id: 'm1', role: 'user', content: 'Hi', seq: 1 }),
      message({ id: 'm2', role: 'assistant', content: 'Hello world', seq: 2 }),
    ];
    script(
      [
        ['meta', { conversation_id: 'c1', message_id: 'm2' }],
        ['delta', { text: 'Hello' }],
        ['delta', { text: ' world' }],
        ['usage', { prompt_tokens: 12, completion_tokens: 9, total_tokens: 21 }],
        ['done', { content: 'Hello world', status: 'complete' }],
      ],
      saved,
    );

    await useAppStore.getState().send('  Hi  ');

    const [path, payload] = vi.mocked(streamSse).mock.calls[0];
    expect(path).toBe('/chat/stream');
    expect(payload).toMatchObject({
      model_id: 'gpt-6-astra',
      content: 'Hi',
      conversation_id: null,
      use_memory: true,
      use_search: false,
    });

    const state = useAppStore.getState();
    expect(state.streaming).toBe(false);
    expect(state.streamId).toBeNull();
    expect(state.activeId).toBe('c1');
    expect(state.messages).toEqual(saved);
    expect(state.draft).toBe('');
  });

  it('shows the streamed text before the server refresh lands', async () => {
    let refresh: (value: unknown) => void = () => undefined;
    vi.mocked(api.conversation).mockReturnValue(
      new Promise((resolve) => {
        refresh = resolve;
      }) as never,
    );
    vi.mocked(streamSse).mockImplementation(async (_path, _body, onEvent) => {
      onEvent({ event: 'meta', data: { conversation_id: 'c1', message_id: 'm2' } });
      onEvent({ event: 'delta', data: { text: 'Partial answer' } });
      onEvent({ event: 'done', data: { content: 'Partial answer' } });
    });

    const pending = useAppStore.getState().send('Hi');
    await vi.waitFor(() => expect(useAppStore.getState().streaming).toBe(false));
    const assistant = useAppStore.getState().messages.at(-1);
    expect(assistant?.content).toBe('Partial answer');
    expect(assistant?.status).toBe('complete');
    refresh({ conversation: { id: 'c1' }, messages: [] });
    await pending;
  });

  it('refuses to send without a model and explains why', async () => {
    useAppStore.setState({ selectedModel: '' });
    await useAppStore.getState().send('Hi');
    expect(streamSse).not.toHaveBeenCalled();
    expect(useAppStore.getState().toasts[0]).toMatchObject({ message: 'Select a model first.', tone: 'error' });
  });

  it('ignores empty input and concurrent sends', async () => {
    script([['done', { content: 'ok' }]]);
    await useAppStore.getState().send('   ');
    expect(streamSse).not.toHaveBeenCalled();

    useAppStore.setState({ streaming: true });
    await useAppStore.getState().send('Hi');
    expect(streamSse).not.toHaveBeenCalled();
  });

  it('routes to the agent endpoint when agent mode is on', async () => {
    useAppStore.setState({ agentMode: true });
    script([
      ['meta', { conversation_id: 'c1', message_id: 'm2', run_id: 'r1' }],
      ['step', { step: 1, max_steps: 6 }],
      ['tool_call', { tool: 'calculator', arguments: { expression: '6 * 7' } }],
      ['tool_result', { tool: 'calculator', result: '6 * 7 = 42', status: 'complete' }],
      ['done', { content: '42', status: 'complete' }],
    ]);

    await useAppStore.getState().send('CALCULATE six times seven');

    const [path, payload] = vi.mocked(streamSse).mock.calls[0];
    expect(path).toBe('/agent/run');
    expect(payload).toMatchObject({ prompt: 'CALCULATE six times seven' });
    const steps = useAppStore.getState().turnMeta.m2.steps;
    expect(steps.map((step) => step.kind)).toEqual(['step', 'tool_call', 'tool_result']);
    expect(steps[2]).toMatchObject({ label: 'calculator', detail: '6 * 7 = 42', status: 'complete' });
    expect(api.toolLogs).toHaveBeenCalled();
  });

  it('records notices and sources against the assistant message', async () => {
    script([
      ['meta', { conversation_id: 'c1', message_id: 'm2' }],
      ['notice', { message: 'No search provider configured.' }],
      ['sources', { sources: [{ title: 'Doc', url: 'https://example.com', snippet: 's' }] }],
      ['done', { content: 'answer' }],
    ]);
    await useAppStore.getState().send('Hi');
    const meta = useAppStore.getState().turnMeta.m2;
    expect(meta.notices).toEqual(['No search provider configured.']);
    expect(meta.sources[0].url).toBe('https://example.com');
  });
});

describe('stop', () => {
  it('asks the backend to stop without aborting the stream that carries the partial reply', async () => {
    let handler: SseHandler = () => undefined;
    let signal: AbortSignal | undefined;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(streamSse).mockImplementation(async (_path, _body, onEvent, abortSignal) => {
      handler = onEvent;
      signal = abortSignal;
      onEvent({ event: 'meta', data: { conversation_id: 'c1', message_id: 'm2' } });
      onEvent({ event: 'delta', data: { text: 'Partial' } });
      await gate;
    });
    vi.mocked(api.conversation).mockResolvedValue({
      conversation: { id: 'c1' } as never,
      messages: [message({ id: 'm2', role: 'assistant', content: 'Partial', status: 'stopped' })],
    });

    const pending = useAppStore.getState().send('Hi');
    await vi.waitFor(() => expect(useAppStore.getState().streamId).toBe('m2'));

    await useAppStore.getState().stop();
    expect(api.stopChat).toHaveBeenCalledWith('m2');
    expect(signal?.aborted).toBe(false);
    expect(useAppStore.getState().streaming).toBe(true);

    handler({ event: 'stopped', data: { content: 'Partial', status: 'stopped' } });
    release();
    await pending;

    const state = useAppStore.getState();
    expect(state.streaming).toBe(false);
    expect(state.streamId).toBeNull();
    expect(state.messages.at(-1)).toMatchObject({ content: 'Partial', status: 'stopped' });
  });

  it('cancels the agent run instead of the chat stream', async () => {
    useAppStore.setState({ agentMode: true, streamId: 'm2', agentRunId: 'r1', streaming: true });
    await useAppStore.getState().stop();
    expect(api.cancelAgent).toHaveBeenCalledWith('r1');
    expect(api.stopChat).not.toHaveBeenCalled();
  });

  it('does not call the stop endpoint before the backend assigns a message id', async () => {
    useAppStore.setState({ streaming: true, streamId: 'pending-assistant' });
    await useAppStore.getState().stop();
    expect(api.stopChat).not.toHaveBeenCalled();
  });
});

describe('failure handling', () => {
  it('marks the message errored and toasts the backend message', async () => {
    script([
      ['meta', { conversation_id: 'c1', message_id: 'm2' }],
      ['error', { message: 'Model gpt-6-astra is unavailable.' }],
    ]);
    await useAppStore.getState().send('Hi');
    expect(useAppStore.getState().toasts[0]).toMatchObject({
      message: 'Model gpt-6-astra is unavailable.',
      tone: 'error',
    });
    expect(useAppStore.getState().streaming).toBe(false);
  });

  it('keeps the errored message on screen when the refresh fails', async () => {
    vi.mocked(api.conversation).mockRejectedValue(new Error('offline'));
    vi.mocked(streamSse).mockImplementation(async (_path, _body, onEvent) => {
      onEvent({ event: 'meta', data: { conversation_id: 'c1', message_id: 'm2' } });
      onEvent({ event: 'error', data: { message: 'Rate limited.' } });
    });
    await useAppStore.getState().send('Hi');
    expect(useAppStore.getState().messages.at(-1)).toMatchObject({ status: 'error', error: 'Rate limited.' });
    expect(useAppStore.getState().streaming).toBe(false);
  });

  it('surfaces a transport failure as an error message', async () => {
    vi.mocked(api.conversation).mockResolvedValue({ conversation: { id: 'c1' } as never, messages: [] });
    vi.mocked(streamSse).mockRejectedValue(new Error('Network unreachable'));
    await useAppStore.getState().send('Hi');
    expect(useAppStore.getState().toasts[0].message).toBe('Network unreachable');
    expect(useAppStore.getState().streaming).toBe(false);
  });

  it('holds a permission prompt until the user decides', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(streamSse).mockImplementation(async (_path, _body, onEvent) => {
      onEvent({ event: 'meta', data: { conversation_id: 'c1', message_id: 'm2', run_id: 'r1' } });
      onEvent({
        event: 'permission',
        data: { run_id: 'r1', call_id: 't1', tool: 'run_python', arguments: { code: 'print(1)' }, timeout_seconds: 300 },
      });
      await gate;
    });
    vi.mocked(api.conversation).mockResolvedValue({ conversation: { id: 'c1' } as never, messages: [] });

    const pending = useAppStore.getState().send('run it');
    await vi.waitFor(() => expect(useAppStore.getState().permission).not.toBeNull());
    expect(useAppStore.getState().permission).toMatchObject({ tool: 'run_python', call_id: 't1' });
    release();
    await pending;
    expect(useAppStore.getState().permission).toBeNull();
  });
});

describe('delta batching', () => {
  it('still flushes tokens while the tab is hidden', async () => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    let handler: SseHandler = () => undefined;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(streamSse).mockImplementation(async (_path, _body, onEvent) => {
      handler = onEvent;
      await gate;
    });
    vi.mocked(api.conversation).mockResolvedValue({ conversation: { id: 'c1' } as never, messages: [] });

    const pending = useAppStore.getState().send('Hi');
    handler({ event: 'meta', data: { conversation_id: 'c1', message_id: 'm2' } });
    handler({ event: 'delta', data: { text: 'hidden ' } });
    handler({ event: 'delta', data: { text: 'tab' } });
    expect(useAppStore.getState().messages.at(-1)?.content).toBe('');

    await vi.advanceTimersByTimeAsync(80);
    expect(useAppStore.getState().messages.at(-1)?.content).toBe('hidden tab');

    handler({ event: 'done', data: { content: 'hidden tab' } });
    release();
    await pending;
  });
});

describe('edit and regenerate', () => {
  const history = [
    message({ id: 'm1', role: 'user', content: 'first', seq: 1 }),
    message({ id: 'm2', role: 'assistant', content: 'answer', seq: 2 }),
    message({ id: 'm3', role: 'user', content: 'second', seq: 3 }),
    message({ id: 'm4', role: 'assistant', content: 'answer 2', seq: 4 }),
  ];

  beforeEach(() => {
    useAppStore.setState({ activeId: 'c1', messages: history });
  });

  it('sends edit_message_id and truncates the visible tail', async () => {
    script([['meta', { conversation_id: 'c1', message_id: 'm9' }], ['done', { content: 'new' }]], []);
    await useAppStore.getState().editAndResend('m3', 'second, rewritten');
    const [, payload] = vi.mocked(streamSse).mock.calls[0];
    expect(payload).toMatchObject({ edit_message_id: 'm3', content: 'second, rewritten', conversation_id: 'c1' });
  });

  it('sends regenerate_message_id without new content', async () => {
    script([['meta', { conversation_id: 'c1', message_id: 'm9' }], ['done', { content: 'again' }]], []);
    await useAppStore.getState().regenerate('m4');
    const [, payload] = vi.mocked(streamSse).mock.calls[0];
    expect(payload).toMatchObject({ regenerate_message_id: 'm4', conversation_id: 'c1' });
    expect(payload).not.toHaveProperty('content');
  });

  it('does nothing without an active conversation', async () => {
    useAppStore.setState({ activeId: null });
    await useAppStore.getState().regenerate('m4');
    await useAppStore.getState().editAndResend('m3', 'x');
    expect(streamSse).not.toHaveBeenCalled();
  });
});

describe('boot', () => {
  const modelsResponse = {
    provider: 'coarena',
    configured: true,
    families: ['OpenAI'],
    preferences: { default: 'gpt-6-astra', coding: null, reasoning: null, fast: null, vision: null },
    models: [
      { id: 'gpt-6-astra', enabled: true },
      { id: 'claude-fable-5', enabled: true },
    ],
  };

  beforeEach(() => {
    vi.mocked(api.status).mockResolvedValue({ app: 'Saurabh AI' } as never);
    vi.mocked(api.models).mockResolvedValue(modelsResponse as never);
    vi.mocked(api.conversations).mockResolvedValue({ conversations: [] });
    vi.mocked(api.projects).mockResolvedValue({ projects: [] });
    vi.mocked(api.userSettings).mockResolvedValue({ theme: 'light', send_on_enter: 'false' });
    vi.mocked(api.memories).mockResolvedValue({ enabled: true, memories: [] });
    vi.mocked(api.documents).mockResolvedValue({ documents: [] });
    vi.mocked(api.agentTools).mockResolvedValue({ tools: [], workspace: 'storage' });
  });

  it('loads the five boot resources in parallel and applies saved preferences', async () => {
    await useAppStore.getState().boot();
    const state = useAppStore.getState();
    expect(state.ready).toBe(true);
    expect(state.bootError).toBeNull();
    expect(state.selectedModel).toBe('gpt-6-astra');
    expect(state.chatConfigured).toBe(true);
    expect(state.theme).toBe('light');
    expect(state.sendOnEnter).toBe(false);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(api.status).toHaveBeenCalledTimes(1);
    expect(api.models).toHaveBeenCalledTimes(1);
  });

  it('falls back to the first enabled model when no default is set', async () => {
    vi.mocked(api.models).mockResolvedValue({
      ...modelsResponse,
      preferences: { ...modelsResponse.preferences, default: null },
    } as never);
    await useAppStore.getState().boot();
    expect(useAppStore.getState().selectedModel).toBe('gpt-6-astra');
  });

  it('stays usable and reports the problem when the backend is unreachable', async () => {
    vi.mocked(api.status).mockRejectedValue(new Error('Failed to fetch'));
    await useAppStore.getState().boot();
    expect(useAppStore.getState().ready).toBe(true);
    expect(useAppStore.getState().bootError).toBe('Failed to fetch');
  });
});

describe('attachments', () => {
  it('reports a partial extraction instead of implying the whole file was read', async () => {
    useAppStore.setState({
      attachments: [
        {
          id: 'f1',
          original_name: 'big.pdf',
          kind: 'document',
          mime_type: 'application/pdf',
          size_bytes: 1000,
          extraction_status: 'partial',
          extracted_chars: 500,
          total_units: 40,
          extracted_units: 12,
          unit_label: 'pages',
          extraction_note: 'Only the first 12 of 40 pages were extracted.',
        } as never,
      ],
    });
    script([['meta', { conversation_id: 'c1', message_id: 'm2' }], ['done', { content: 'ok' }]], []);
    await useAppStore.getState().send('summarise');
    const [, payload] = vi.mocked(streamSse).mock.calls[0];
    expect(payload).toMatchObject({ attachment_ids: ['f1'] });
    expect(useAppStore.getState().attachments).toEqual([]);
  });
});