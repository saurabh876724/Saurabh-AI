import { create } from 'zustand';
import { ApiError, api, streamSse } from '../lib/api';
import type {
  AgentStep,
  Conversation,
  DocFormat,
  DocumentRecord,
  FileRecord,
  GeneratedImage,
  MemoryKind,
  MemoryRecord,
  Message,
  ModelInfo,
  PermissionPrompt,
  PreferenceRole,
  Project,
  ProvidersResponse,
  Source,
  StatusResponse,
  Toast,
  ToolInfo,
  ToolLog,
} from '../lib/types';

export type SettingsTab = 'general' | 'models' | 'providers' | 'memory' | 'agent' | 'about';
export type Panel = 'none' | 'documents' | 'files' | 'images';

interface TurnMeta {
  notices: string[];
  sources: Source[];
  steps: AgentStep[];
}

const PENDING_ID = 'pending-assistant';

interface AppState {
  ready: boolean;
  bootError: string | null;
  status: StatusResponse | null;
  providers: ProvidersResponse | null;

  models: ModelInfo[];
  families: string[];
  preferences: Record<PreferenceRole, string | null>;
  chatConfigured: boolean;
  selectedModel: string;

  conversations: Conversation[];
  projects: Project[];
  activeId: string | null;
  messages: Message[];
  loadingConversation: boolean;
  sidebarSearch: string;
  projectFilter: string | null;

  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  theme: 'dark' | 'light';
  sendOnEnter: boolean;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  panel: Panel;

  attachments: FileRecord[];
  uploading: number;
  draft: string;
  documents: DocumentRecord[];
  memories: MemoryRecord[];
  memoryEnabled: boolean;
  tools: ToolInfo[];
  toolLogs: ToolLog[];

  useMemory: boolean;
  useSearch: boolean;
  agentMode: boolean;

  streaming: boolean;
  streamId: string | null;
  turnMeta: Record<string, TurnMeta>;
  permission: PermissionPrompt | null;
  agentRunId: string | null;
  generatedImages: GeneratedImage[];
  imageBusy: boolean;

  toasts: Toast[];
  verifying: string | null;

  boot: () => Promise<void>;
  toast: (message: string, tone?: Toast['tone']) => void;
  dismissToast: (id: string) => void;

  setTheme: (theme: 'dark' | 'light') => void;
  toggleSidebar: () => void;
  setMobileNav: (open: boolean) => void;
  setSidebarSearch: (value: string) => void;
  setProjectFilter: (id: string | null) => void;
  openSettings: (tab?: SettingsTab) => void;
  closeSettings: () => void;
  setPanel: (panel: Panel) => void;
  setSendOnEnter: (value: boolean) => void;

  refreshConversations: () => Promise<void>;
  newChat: () => void;
  openConversation: (id: string) => Promise<void>;
  renameConversation: (id: string, title: string) => Promise<void>;
  deleteConversation: (id: string) => Promise<void>;
  createProject: (name: string) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;

  selectModel: (id: string) => void;
  refreshModels: () => Promise<void>;
  setPreference: (role: PreferenceRole, modelId: string | null) => Promise<void>;
  verifyModel: (id: string, vision: boolean, tools: boolean) => Promise<void>;

  uploadFiles: (files: File[]) => Promise<void>;
  removeAttachment: (id: string) => void;
  setDraft: (text: string) => void;
  appendDraft: (text: string) => void;

  send: (text: string) => Promise<void>;
  editAndResend: (messageId: string, text: string) => Promise<void>;
  regenerate: (messageId: string) => Promise<void>;
  stop: () => Promise<void>;

  toggleMemory: (value: boolean) => void;
  toggleSearch: (value: boolean) => void;
  toggleAgent: (value: boolean) => void;

  refreshMemories: () => Promise<void>;
  addMemory: (content: string, kind: MemoryKind) => Promise<void>;
  editMemory: (id: string, content: string) => Promise<void>;
  toggleMemoryItem: (id: string, enabled: boolean) => Promise<void>;
  removeMemory: (id: string) => Promise<void>;
  setMemoryEnabled: (enabled: boolean) => Promise<void>;

  refreshDocuments: () => Promise<void>;
  exportMessage: (messageId: string, format: DocFormat) => Promise<void>;
  createDocument: (payload: { format: DocFormat; title: string; markdown: string }) => Promise<void>;
  removeDocument: (id: string) => Promise<void>;

  refreshTools: () => Promise<void>;
  refreshLogs: () => Promise<void>;
  decidePermission: (approved: boolean) => Promise<void>;
  cancelAgent: () => Promise<void>;

  generateImage: (prompt: string, size: string, count: number) => Promise<void>;
  refreshProviders: () => Promise<void>;
}

let controller: AbortController | null = null;
let pendingText = '';
let flushHandle: number | null = null;
let flushIsFrame = false;

function emptyMeta(): TurnMeta {
  return { notices: [], sources: [], steps: [] };
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) {
    if (error.name === 'AbortError') return 'Generation stopped.';
    return error.message;
  }
  return 'Something went wrong.';
}

function placeholderMessage(conversationId: string, modelId: string): Message {
  return {
    id: PENDING_ID,
    conversation_id: conversationId,
    seq: Number.MAX_SAFE_INTEGER,
    role: 'assistant',
    content: '',
    model_id: modelId,
    attachments: [],
    usage: null,
    status: 'streaming',
    error: null,
    created_at: new Date().toISOString(),
  };
}

export const useAppStore = create<AppState>((set, get) => {
  const applyChunk = () => {
    flushHandle = null;
    const chunk = pendingText;
    pendingText = '';
    if (!chunk) return;
    set((state) => ({
      messages: state.messages.map((message) =>
        message.id === state.streamId || message.id === PENDING_ID
          ? { ...message, content: message.content + chunk }
          : message,
      ),
    }));
  };

  /** Coalesce token deltas into one render per frame, or per tick when hidden. */
  const queueDelta = (text: string) => {
    pendingText += text;
    if (flushHandle !== null) return;
    // A hidden tab never fires rAF, which would stall the reply until it is shown again.
    flushIsFrame = document.visibilityState === 'visible';
    flushHandle = flushIsFrame
      ? requestAnimationFrame(applyChunk)
      : window.setTimeout(applyChunk, 60);
  };

  const flushNow = () => {
    if (flushHandle !== null) {
      if (flushIsFrame) cancelAnimationFrame(flushHandle);
      else window.clearTimeout(flushHandle);
    }
    applyChunk();
  };

  const patchMeta = (id: string, patch: (meta: TurnMeta) => TurnMeta) => {
    set((state) => ({
      turnMeta: { ...state.turnMeta, [id]: patch(state.turnMeta[id] ?? emptyMeta()) },
    }));
  };

  const finishTurn = async (conversationId: string | null) => {
    flushNow();
    controller = null;
    set({ streaming: false, streamId: null, agentRunId: null, permission: null });
    if (!conversationId) return;
    try {
      const detail = await api.conversation(conversationId);
      set({ messages: detail.messages, activeId: conversationId });
      await get().refreshConversations();
    } catch {
      /* the streamed text stays on screen if the refresh fails */
    }
  };

  const runStream = async (
    path: '/chat/stream' | '/agent/run',
    payload: Record<string, unknown>,
    seedMessages: Message[],
  ) => {
    controller = new AbortController();
    pendingText = '';
    let conversationId = (payload.conversation_id as string | null) ?? null;
    let assistantId = PENDING_ID;
    set({ streaming: true, streamId: PENDING_ID, messages: seedMessages, permission: null });

    try {
      await streamSse(
        path,
        payload,
        ({ event, data }) => {
          if (event === 'meta') {
            conversationId = data.conversation_id ?? conversationId;
            assistantId = data.message_id ?? PENDING_ID;
            set((state) => ({
              activeId: conversationId,
              streamId: assistantId,
              agentRunId: data.run_id ?? state.agentRunId,
              messages: state.messages.map((message) =>
                message.id === PENDING_ID
                  ? { ...message, id: assistantId, conversation_id: conversationId ?? message.conversation_id }
                  : message,
              ),
              turnMeta: { ...state.turnMeta, [assistantId]: state.turnMeta[PENDING_ID] ?? emptyMeta() },
            }));
            return;
          }
          if (event === 'delta') {
            queueDelta(String(data.text ?? ''));
            return;
          }
          if (event === 'notice') {
            patchMeta(assistantId, (meta) => ({ ...meta, notices: [...meta.notices, String(data.message)] }));
            return;
          }
          if (event === 'sources') {
            patchMeta(assistantId, (meta) => ({ ...meta, sources: (data.sources ?? []) as Source[] }));
            return;
          }
          if (event === 'usage') {
            set((state) => ({
              messages: state.messages.map((message) =>
                message.id === assistantId ? { ...message, usage: data as Message['usage'] } : message,
              ),
            }));
            return;
          }
          if (event === 'step') {
            patchMeta(assistantId, (meta) => ({
              ...meta,
              steps: [...meta.steps, { kind: 'step', label: `Step ${data.step} of ${data.max_steps}` }],
            }));
            return;
          }
          if (event === 'tool_call') {
            patchMeta(assistantId, (meta) => ({
              ...meta,
              steps: [
                ...meta.steps,
                {
                  kind: 'tool_call',
                  label: String(data.tool),
                  detail: JSON.stringify(data.arguments ?? {}, null, 2),
                  status: 'running',
                },
              ],
            }));
            return;
          }
          if (event === 'tool_result') {
            patchMeta(assistantId, (meta) => ({
              ...meta,
              steps: [
                ...meta.steps,
                {
                  kind: 'tool_result',
                  label: String(data.tool),
                  detail: String(data.result ?? ''),
                  status: String(data.status ?? 'complete'),
                },
              ],
            }));
            return;
          }
          if (event === 'permission') {
            flushNow();
            set({ permission: data as PermissionPrompt });
            return;
          }
          if (event === 'error') {
            flushNow();
            set((state) => ({
              messages: state.messages.map((message) =>
                message.id === assistantId
                  ? { ...message, status: 'error', error: String(data.message ?? 'Generation failed.') }
                  : message,
              ),
            }));
            get().toast(String(data.message ?? 'Generation failed.'), 'error');
            return;
          }
          if (event === 'done' || event === 'stopped') {
            flushNow();
            const content = typeof data.content === 'string' ? data.content : null;
            set((state) => ({
              messages: state.messages.map((message) =>
                message.id === assistantId
                  ? {
                      ...message,
                      content: content ?? message.content,
                      status: event === 'stopped' ? 'stopped' : 'complete',
                      usage: (data.usage as Message['usage']) ?? message.usage,
                    }
                  : message,
              ),
            }));
          }
        },
        controller.signal,
      );
    } catch (error) {
      flushNow();
      const aborted = error instanceof Error && error.name === 'AbortError';
      if (!aborted) {
        const message = errorMessage(error);
        set((state) => ({
          messages: state.messages.map((item) =>
            item.id === assistantId ? { ...item, status: 'error', error: message } : item,
          ),
        }));
        get().toast(message, 'error');
      }
    } finally {
      await finishTurn(conversationId);
    }
  };

  return {
    ready: false,
    bootError: null,
    status: null,
    providers: null,
    models: [],
    families: [],
    preferences: { default: null, coding: null, reasoning: null, fast: null, vision: null },
    chatConfigured: false,
    selectedModel: '',
    conversations: [],
    projects: [],
    activeId: null,
    messages: [],
    loadingConversation: false,
    sidebarSearch: '',
    projectFilter: null,
    sidebarCollapsed: false,
    mobileNavOpen: false,
    theme: 'dark',
    sendOnEnter: true,
    settingsOpen: false,
    settingsTab: 'general',
    panel: 'none',
    attachments: [],
    uploading: 0,
    draft: '',
    documents: [],
    memories: [],
    memoryEnabled: true,
    tools: [],
    toolLogs: [],
    useMemory: true,
    useSearch: false,
    agentMode: false,
    streaming: false,
    streamId: null,
    turnMeta: {},
    permission: null,
    agentRunId: null,
    generatedImages: [],
    imageBusy: false,
    toasts: [],
    verifying: null,

    boot: async () => {
      try {
        const [status, modelsResponse, conversationList, projectList, userSettings] = await Promise.all([
          api.status(),
          api.models(),
          api.conversations(),
          api.projects(),
          api.userSettings(),
        ]);
        const preferred =
          modelsResponse.preferences.default ?? modelsResponse.models.find((m) => m.enabled)?.id ?? '';
        const theme = userSettings.theme === 'light' ? 'light' : 'dark';
        document.documentElement.classList.toggle('dark', theme === 'dark');
        set({
          ready: true,
          status,
          models: modelsResponse.models,
          families: modelsResponse.families,
          preferences: modelsResponse.preferences,
          chatConfigured: modelsResponse.configured,
          selectedModel: preferred,
          conversations: conversationList.conversations,
          projects: projectList.projects,
          theme,
          sidebarCollapsed: userSettings.sidebar_collapsed === 'true',
          sendOnEnter: userSettings.send_on_enter !== 'false',
          useMemory: userSettings.default_use_memory !== 'false',
          useSearch: userSettings.default_use_search === 'true',
        });
        void get().refreshMemories();
        void get().refreshDocuments();
        void get().refreshTools();
      } catch (error) {
        set({ ready: true, bootError: errorMessage(error) });
      }
    },

    toast: (message, tone = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      set((state) => ({ toasts: [...state.toasts, { id, message, tone }] }));
      window.setTimeout(() => get().dismissToast(id), tone === 'error' ? 7000 : 4000);
    },
    dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),

    setTheme: (theme) => {
      document.documentElement.classList.toggle('dark', theme === 'dark');
      set({ theme });
      void api.saveUserSettings({ theme }).catch(() => undefined);
    },
    toggleSidebar: () => {
      const collapsed = !get().sidebarCollapsed;
      set({ sidebarCollapsed: collapsed });
      void api.saveUserSettings({ sidebar_collapsed: String(collapsed) }).catch(() => undefined);
    },
    setSidebarSearch: (value) => {
      set({ sidebarSearch: value });
      void get().refreshConversations();
    },
    setMobileNav: (open) => set({ mobileNavOpen: open }),
    setProjectFilter: (id) => {
      set({ projectFilter: id });
      void get().refreshConversations();
    },
    openSettings: (tab = 'general') => set({ settingsOpen: true, settingsTab: tab }),
    closeSettings: () => set({ settingsOpen: false }),
    setPanel: (panel) => set({ panel }),
    setSendOnEnter: (value) => {
      set({ sendOnEnter: value });
      void api.saveUserSettings({ send_on_enter: String(value) }).catch(() => undefined);
    },

    refreshConversations: async () => {
      try {
        const { sidebarSearch, projectFilter } = get();
        const result = await api.conversations(sidebarSearch, projectFilter);
        set({ conversations: result.conversations });
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },

    newChat: () => {
      if (get().streaming) void get().stop();
      set({
        activeId: null,
        messages: [],
        attachments: [],
        panel: 'none',
        turnMeta: {},
        generatedImages: [],
        mobileNavOpen: false,
      });
    },

    openConversation: async (id) => {
      if (get().streaming) await get().stop();
      set({
        loadingConversation: true,
        activeId: id,
        panel: 'none',
        attachments: [],
        mobileNavOpen: false,
      });
      try {
        const detail = await api.conversation(id);
        set({
          messages: detail.messages,
          loadingConversation: false,
          selectedModel: detail.conversation.model_id || get().selectedModel,
        });
        void get().refreshDocuments();
      } catch (error) {
        set({ loadingConversation: false });
        get().toast(errorMessage(error), 'error');
      }
    },

    renameConversation: async (id, title) => {
      try {
        await api.updateConversation(id, { title });
        await get().refreshConversations();
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },

    deleteConversation: async (id) => {
      try {
        await api.deleteConversation(id);
        if (get().activeId === id) set({ activeId: null, messages: [], turnMeta: {} });
        await get().refreshConversations();
        get().toast('Conversation deleted.', 'success');
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },

    createProject: async (name) => {
      try {
        await api.createProject(name);
        const result = await api.projects();
        set({ projects: result.projects });
        get().toast('Project created.', 'success');
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },

    deleteProject: async (id) => {
      try {
        await api.deleteProject(id);
        const result = await api.projects();
        set({ projects: result.projects, projectFilter: get().projectFilter === id ? null : get().projectFilter });
        await get().refreshConversations();
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },

    selectModel: (id) => {
      set({ selectedModel: id });
      const activeId = get().activeId;
      if (activeId) void api.updateConversation(activeId, { model_id: id }).catch(() => undefined);
    },

    refreshModels: async () => {
      try {
        const result = await api.models();
        set({
          models: result.models,
          families: result.families,
          preferences: result.preferences,
          chatConfigured: result.configured,
        });
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },

    setPreference: async (role, modelId) => {
      try {
        const result = await api.setPreference(role, modelId);
        set({ preferences: result.preferences });
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },

    verifyModel: async (id, vision, tools) => {
      set({ verifying: id });
      try {
        const result = await api.verifyModel(id, vision, tools);
        await get().refreshModels();
        const status = result.status;
        if (status.available) {
          get().toast(`${id} responded in ${status.latency_ms ?? '?'} ms.`, 'success');
        } else {
          get().toast(`${id} unavailable: ${status.error ?? 'no response'}`, 'error');
        }
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      } finally {
        set({ verifying: null });
      }
    },

    uploadFiles: async (files) => {
      if (!files.length) return;
      set((state) => ({ uploading: state.uploading + files.length }));
      for (const file of files) {
        try {
          const record = await api.uploadFile(file, get().activeId);
          set((state) => ({ attachments: [...state.attachments, record] }));
          if (record.extraction_status === 'partial') {
            get().toast(`${record.original_name}: ${record.extraction_note ?? 'partially extracted'}`, 'info');
          } else if (record.extraction_status === 'failed') {
            get().toast(`${record.original_name}: ${record.extraction_note ?? 'extraction failed'}`, 'error');
          }
        } catch (error) {
          get().toast(`${file.name}: ${errorMessage(error)}`, 'error');
        } finally {
          set((state) => ({ uploading: Math.max(0, state.uploading - 1) }));
        }
      }
    },

    removeAttachment: (id) => set((state) => ({ attachments: state.attachments.filter((a) => a.id !== id) })),

    setDraft: (text) => set({ draft: text }),
    appendDraft: (text) => set((state) => ({ draft: state.draft ? `${state.draft} ${text}` : text })),

    send: async (text) => {
      const state = get();
      if (state.streaming) return;
      const content = text.trim();
      if (!content && !state.attachments.length) return;
      if (!state.selectedModel) {
        get().toast('Select a model first.', 'error');
        return;
      }
      const now = new Date().toISOString();
      const userMessage: Message = {
        id: `local-user-${Date.now()}`,
        conversation_id: state.activeId ?? '',
        seq: state.messages.length + 1,
        role: 'user',
        content,
        model_id: null,
        attachments: state.attachments.map((file) => ({
          id: file.id,
          original_name: file.original_name,
          kind: file.kind,
          mime_type: file.mime_type,
          size_bytes: file.size_bytes,
          extraction_status: file.extraction_status,
        })),
        usage: null,
        status: 'complete',
        error: null,
        created_at: now,
      };
      const seed = [
        ...state.messages,
        userMessage,
        placeholderMessage(state.activeId ?? '', state.selectedModel),
      ];
      const payload = {
        model_id: state.selectedModel,
        content,
        conversation_id: state.activeId,
        attachment_ids: state.attachments.map((file) => file.id),
        use_memory: state.useMemory,
        use_search: state.useSearch,
      };
      set({ attachments: [], draft: '' });
      if (state.agentMode) {
        await runStream('/agent/run', { ...payload, prompt: content }, seed);
        void get().refreshLogs();
      } else {
        await runStream('/chat/stream', payload, seed);
      }
    },

    editAndResend: async (messageId, text) => {
      const state = get();
      if (state.streaming || !state.activeId) return;
      const target = state.messages.find((message) => message.id === messageId);
      if (!target) return;
      const kept = state.messages.filter((message) => message.seq < target.seq);
      const seed = [
        ...kept,
        { ...target, content: text },
        placeholderMessage(state.activeId, state.selectedModel),
      ];
      await runStream(
        '/chat/stream',
        {
          model_id: state.selectedModel,
          content: text,
          conversation_id: state.activeId,
          edit_message_id: messageId,
          use_memory: state.useMemory,
          use_search: state.useSearch,
        },
        seed,
      );
    },

    regenerate: async (messageId) => {
      const state = get();
      if (state.streaming || !state.activeId) return;
      const target = state.messages.find((message) => message.id === messageId);
      if (!target) return;
      const kept = state.messages.filter((message) => message.seq < target.seq);
      await runStream(
        '/chat/stream',
        {
          model_id: state.selectedModel,
          conversation_id: state.activeId,
          regenerate_message_id: messageId,
          use_memory: state.useMemory,
          use_search: state.useSearch,
        },
        [...kept, placeholderMessage(state.activeId, state.selectedModel)],
      );
    },

    stop: async () => {
      const { streamId, agentRunId } = get();
      if (agentRunId) await api.cancelAgent(agentRunId).catch(() => undefined);
      else if (streamId && streamId !== PENDING_ID) await api.stopChat(streamId).catch(() => undefined);
      // Do not abort the fetch: the backend still owes a terminal `stopped` event
      // carrying the saved partial text, and aborting races with that write.
    },

    toggleMemory: (value) => {
      set({ useMemory: value });
      void api.saveUserSettings({ default_use_memory: String(value) }).catch(() => undefined);
    },
    toggleSearch: (value) => {
      set({ useSearch: value });
      void api.saveUserSettings({ default_use_search: String(value) }).catch(() => undefined);
    },
    toggleAgent: (value) => set({ agentMode: value }),

    refreshMemories: async () => {
      try {
        const result = await api.memories();
        set({ memories: result.memories, memoryEnabled: result.enabled });
      } catch {
        /* memory panel shows its own error state */
      }
    },
    addMemory: async (content, kind) => {
      try {
        await api.createMemory(content, kind, 'global');
        await get().refreshMemories();
        get().toast('Memory saved.', 'success');
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },
    editMemory: async (id, content) => {
      try {
        await api.updateMemory(id, { content });
        await get().refreshMemories();
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },
    toggleMemoryItem: async (id, enabled) => {
      try {
        await api.updateMemory(id, { enabled });
        await get().refreshMemories();
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },
    removeMemory: async (id) => {
      try {
        await api.deleteMemory(id);
        await get().refreshMemories();
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },
    setMemoryEnabled: async (enabled) => {
      try {
        const result = await api.setMemoryEnabled(enabled);
        set({ memoryEnabled: result.enabled });
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },

    refreshDocuments: async () => {
      try {
        const result = await api.documents(get().activeId);
        set({ documents: result.documents });
      } catch {
        /* documents panel shows its own empty state */
      }
    },
    exportMessage: async (messageId, format) => {
      try {
        const record = await api.documentFromMessage(messageId, format);
        set((state) => ({ documents: [record, ...state.documents] }));
        get().toast(`${record.stored_name} is ready to download.`, 'success');
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },
    createDocument: async (payload) => {
      try {
        const record = await api.generateDocument({ ...payload, conversation_id: get().activeId });
        set((state) => ({ documents: [record, ...state.documents] }));
        get().toast(`${record.stored_name} created.`, 'success');
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },
    removeDocument: async (id) => {
      try {
        await api.deleteDocument(id);
        set((state) => ({ documents: state.documents.filter((doc) => doc.id !== id) }));
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },

    refreshTools: async () => {
      try {
        const result = await api.agentTools();
        set({ tools: result.tools });
      } catch {
        /* agent tab shows its own error state */
      }
    },
    refreshLogs: async () => {
      try {
        const result = await api.toolLogs(get().activeId);
        set({ toolLogs: result.logs });
      } catch {
        /* ignore */
      }
    },
    decidePermission: async (approved) => {
      const prompt = get().permission;
      if (!prompt) return;
      set({ permission: null });
      try {
        await api.approveTool(prompt.run_id, prompt.call_id, approved);
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },
    cancelAgent: async () => {
      const runId = get().agentRunId;
      if (runId) await api.cancelAgent(runId).catch(() => undefined);
    },

    generateImage: async (prompt, size, count) => {
      set({ imageBusy: true });
      try {
        const result = await api.generateImages(prompt, size, count, get().activeId);
        set((state) => ({ generatedImages: [...result.images, ...state.generatedImages] }));
        get().toast(`${result.images.length} image(s) generated.`, 'success');
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      } finally {
        set({ imageBusy: false });
      }
    },

    refreshProviders: async () => {
      try {
        const [providers, status] = await Promise.all([api.providers(), api.status()]);
        set({ providers, status, chatConfigured: status.providers.chat.configured });
      } catch (error) {
        get().toast(errorMessage(error), 'error');
      }
    },
  };
});

export function selectModelInfo(state: AppState): ModelInfo | undefined {
  return state.models.find((model) => model.id === state.selectedModel);
}