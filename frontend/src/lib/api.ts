import type {
  ChatPayload,
  Conversation,
  DocFormat,
  DocumentRecord,
  FileRecord,
  GeneratedImage,
  MemoryKind,
  MemoryRecord,
  Message,
  ModelsResponse,
  PreferenceRole,
  ProbeStatus,
  Project,
  ProvidersResponse,
  ProviderUpdate,
  StatusResponse,
  ToolInfo,
  ToolLog,
  UserSettings,
  VoiceStatus,
} from './types';

export class ApiError extends Error {
  code: string;
  status: number;

  constructor(message: string, status: number, code = 'error') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

const BASE = '/api';
let sessionRequest: Promise<boolean> | null = null;

/** Shared so parallel 401s open one session instead of racing each other. */
function openSession(): Promise<boolean> {
  sessionRequest ??= fetch(`${BASE}/session`, { method: 'POST', credentials: 'same-origin' })
    .then((response) => response.ok)
    .catch(() => false)
    .finally(() => {
      sessionRequest = null;
    });
  return sessionRequest;
}

async function parseError(response: Response): Promise<ApiError> {
  let message = `Request failed (${response.status}).`;
  let code = 'error';
  try {
    const body = await response.json();
    const detail = body?.error ?? body;
    if (typeof detail?.message === 'string') message = detail.message;
    else if (typeof detail?.detail === 'string') message = detail.detail;
    if (typeof detail?.code === 'string') code = detail.code;
  } catch {
    /* keep the generic message */
  }
  return new ApiError(message, response.status, code);
}

async function request<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const response = await fetch(`${BASE}${path}`, { credentials: 'same-origin', ...init });
  if (response.status === 401 && retry && (await openSession())) {
    return request<T>(path, init, false);
  }
  if (!response.ok) throw await parseError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

function json(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export interface SseEvent {
  event: string;
  data: Record<string, any>;
}

/** Read a text/event-stream body, invoking onEvent for every complete frame. */
export async function streamSse(
  path: string,
  body: unknown,
  onEvent: (event: SseEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  let response = await fetch(`${BASE}${path}`, {
    ...json('POST', body),
    signal,
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
  });
  if (response.status === 401 && (await openSession())) {
    response = await fetch(`${BASE}${path}`, {
      ...json('POST', body),
      signal,
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    });
  }
  if (!response.ok) throw await parseError(response);
  if (!response.body) throw new ApiError('The server returned no stream.', 502, 'no_stream');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const flush = (frame: string) => {
    if (!frame.trim()) return;
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return;
    try {
      onEvent({ event, data: JSON.parse(dataLines.join('\n')) });
    } catch {
      /* ignore malformed frames rather than killing the stream */
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        flush(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
      }
    }
    flush(buffer);
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

export const api = {
  health: () => request<{ status: string; service: string }>('/health'),
  status: () => request<StatusResponse>('/status'),
  userSettings: () => request<UserSettings>('/settings'),
  saveUserSettings: (values: Record<string, string>) =>
    request<UserSettings>('/settings', json('PUT', { values })),
  providers: () => request<ProvidersResponse>('/providers'),
  saveProviders: (payload: ProviderUpdate) =>
    request<{ saved: string[]; configured: { chat: boolean } }>('/providers', json('PUT', payload)),

  models: () => request<ModelsResponse>('/models'),
  remoteModels: () => request<{ models: string[] }>('/models/remote'),
  setPreference: (role: PreferenceRole, model_id: string | null) =>
    request<{ preferences: Record<PreferenceRole, string | null> }>(
      '/models/preferences',
      json('PUT', { role, model_id }),
    ),
  verifyModel: (modelId: string, vision: boolean, tools: boolean) =>
    request<{ model_id: string; status: ProbeStatus; rpm_limit: number }>(
      `/models/${encodeURIComponent(modelId)}/verify?vision=${vision}&tools=${tools}`,
      { method: 'POST' },
    ),

  conversations: (search = '', projectId?: string | null) => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (projectId) params.set('project_id', projectId);
    const query = params.toString();
    return request<{ conversations: Conversation[] }>(`/conversations${query ? `?${query}` : ''}`);
  },
  createConversation: (payload: Partial<Conversation> = {}) =>
    request<Conversation>('/conversations', json('POST', payload)),
  conversation: (id: string) =>
    request<{ conversation: Conversation; messages: Message[] }>(`/conversations/${id}`),
  updateConversation: (id: string, payload: Partial<Conversation>) =>
    request<Conversation>(`/conversations/${id}`, json('PATCH', payload)),
  deleteConversation: (id: string) =>
    request<{ deleted: string }>(`/conversations/${id}`, { method: 'DELETE' }),

  projects: () => request<{ projects: Project[] }>('/projects'),
  createProject: (name: string, description = '') =>
    request<Project>('/projects', json('POST', { name, description })),
  deleteProject: (id: string) => request<{ deleted: string }>(`/projects/${id}`, { method: 'DELETE' }),

  stopChat: (messageId: string) =>
    request<{ stopped: boolean | string; message_id?: string; reason?: string }>(
      '/chat/stop',
      json('POST', { message_id: messageId }),
    ),

  uploadFile: async (file: File, conversationId?: string | null): Promise<FileRecord> => {
    const form = new FormData();
    form.append('file', file);
    if (conversationId) form.append('conversation_id', conversationId);
    return request<FileRecord>('/files/upload', { method: 'POST', body: form });
  },
  files: (conversationId?: string | null) =>
    request<{ files: FileRecord[] }>(`/files${conversationId ? `?conversation_id=${conversationId}` : ''}`),
  deleteFile: (id: string) => request<{ deleted: string }>(`/files/${id}`, { method: 'DELETE' }),
  fileUrl: (id: string) => `${BASE}/files/${id}/download`,

  generateDocument: (payload: {
    format: DocFormat;
    title: string;
    markdown?: string;
    table?: { headers: string[]; rows: string[][] };
    conversation_id?: string | null;
    message_id?: string | null;
  }) => request<DocumentRecord>('/documents/generate', json('POST', payload)),
  documentFromMessage: (messageId: string, format: DocFormat, title?: string) =>
    request<DocumentRecord>('/documents/from-message', json('POST', { message_id: messageId, format, title })),
  documents: (conversationId?: string | null) =>
    request<{ documents: DocumentRecord[] }>(
      `/documents${conversationId ? `?conversation_id=${conversationId}` : ''}`,
    ),
  documentUrl: (id: string) => `${BASE}/documents/${id}/download`,
  deleteDocument: (id: string) => request<{ deleted: string }>(`/documents/${id}`, { method: 'DELETE' }),

  memories: () => request<{ enabled: boolean; memories: MemoryRecord[] }>('/memory'),
  createMemory: (content: string, kind: MemoryKind, scope: 'global' | 'project', projectId?: string | null) =>
    request<MemoryRecord>('/memory', json('POST', { content, kind, scope, project_id: projectId ?? null })),
  updateMemory: (id: string, payload: { content?: string; kind?: MemoryKind; enabled?: boolean }) =>
    request<MemoryRecord>(`/memory/${id}`, json('PATCH', payload)),
  deleteMemory: (id: string) => request<{ deleted: string }>(`/memory/${id}`, { method: 'DELETE' }),
  setMemoryEnabled: (enabled: boolean) => request<{ enabled: boolean }>('/memory/status', json('PUT', { enabled })),

  agentTools: () => request<{ tools: ToolInfo[]; workspace: string }>('/agent/tools'),
  approveTool: (runId: string, callId: string, approved: boolean) =>
    request<{ approved: boolean }>('/agent/approve', json('POST', { run_id: runId, call_id: callId, approved })),
  cancelAgent: (runId: string) => request<{ cancelled: string }>('/agent/cancel', json('POST', { run_id: runId })),
  toolLogs: (conversationId?: string | null) =>
    request<{ logs: ToolLog[] }>(`/agent/logs${conversationId ? `?conversation_id=${conversationId}` : ''}`),

  voiceStatus: () => request<VoiceStatus>('/voice/status'),
  speak: async (text: string): Promise<Blob> => {
    const response = await fetch(`${BASE}/voice/speak`, { ...json('POST', { text }), credentials: 'same-origin' });
    if (!response.ok) throw await parseError(response);
    return response.blob();
  },
  transcribe: async (audio: Blob): Promise<string> => {
    const form = new FormData();
    form.append('audio', audio, 'recording.webm');
    const result = await request<{ text: string }>('/voice/transcribe', { method: 'POST', body: form });
    return result.text;
  },

  imageStatus: () => request<{ provider: string; configured: boolean; model: string | null; hint: string | null }>(
    '/images/status',
  ),
  generateImages: (prompt: string, size: string, count: number, conversationId?: string | null) =>
    request<{ images: GeneratedImage[]; provider: string }>(
      '/images/generate',
      json('POST', { prompt, size, count, conversation_id: conversationId ?? null }),
    ),
};

export type { ChatPayload };