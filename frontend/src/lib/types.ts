export type Role = 'system' | 'user' | 'assistant' | 'tool';
export type MessageStatus = 'complete' | 'streaming' | 'stopped' | 'error';
export type DocFormat = 'pdf' | 'docx' | 'xlsx' | 'pptx';
export type PreferenceRole = 'default' | 'coding' | 'reasoning' | 'fast' | 'vision';

export interface Usage {
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number | null;
}

export interface Attachment {
  id: string;
  original_name: string;
  kind: string;
  mime_type: string;
  size_bytes: number;
  extraction_status: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  seq: number;
  role: Role;
  content: string;
  model_id: string | null;
  attachments: Attachment[];
  usage: Usage | null;
  status: MessageStatus;
  error: string | null;
  created_at: string;
}

export interface Conversation {
  id: string;
  title: string;
  project_id: string | null;
  model_id: string | null;
  system_prompt: string;
  archived: number;
  created_at: string;
  updated_at: string;
  message_count?: number;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  created_at: string;
  conversation_count?: number;
}

export interface Capabilities {
  vision: boolean | null;
  tool_calls: boolean | null;
  streaming: boolean | null;
}

export interface ModelInfo {
  id: string;
  display_name: string;
  family: string;
  vendor: string;
  provider: string;
  capabilities: Capabilities;
  params: Record<string, unknown>;
  enabled: boolean;
  available: boolean | null;
  verified: boolean;
  checked_at: string | null;
  latency_ms: number | null;
  error: string | null;
}

export interface ModelsResponse {
  provider: string;
  configured: boolean;
  families: string[];
  preferences: Record<PreferenceRole, string | null>;
  models: ModelInfo[];
}

export interface ProbeStatus {
  model_id: string;
  available: number | null;
  vision: number | null;
  tool_calls: number | null;
  latency_ms: number | null;
  error: string | null;
  source: string;
  checked_at: string;
}

export interface FileRecord {
  id: string;
  conversation_id: string | null;
  original_name: string;
  stored_name: string;
  mime_type: string;
  size_bytes: number;
  kind: string;
  extraction_status: string;
  extracted_chars: number;
  total_units: number | null;
  extracted_units: number | null;
  unit_label: string | null;
  extraction_note: string | null;
  created_at: string;
}

export interface DocumentRecord {
  id: string;
  conversation_id: string | null;
  message_id: string | null;
  title: string;
  format: DocFormat;
  stored_name: string;
  size_bytes: number;
  created_at: string;
}

export type MemoryKind = 'preference' | 'fact' | 'instruction' | 'context';

export interface MemoryRecord {
  id: string;
  scope: 'global' | 'project';
  project_id: string | null;
  kind: MemoryKind;
  content: string;
  enabled: number;
  created_at: string;
  updated_at: string;
}

export type ToolLogStatus =
  | 'pending'
  | 'approved'
  | 'denied'
  | 'running'
  | 'complete'
  | 'error'
  | 'cancelled';

export interface ToolLog {
  id: string;
  conversation_id: string | null;
  tool: string;
  arguments: string;
  status: ToolLogStatus;
  requires_permission: number;
  result: string | null;
  error: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface ToolInfo {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  requires_permission: boolean;
  disabled_reason: string | null;
}

export interface Source {
  title: string;
  url: string;
  snippet: string;
  content?: string;
}

export interface ChatPayload {
  model_id: string;
  content?: string;
  conversation_id?: string | null;
  attachment_ids?: string[];
  edit_message_id?: string | null;
  regenerate_message_id?: string | null;
  use_memory?: boolean;
  use_search?: boolean;
  temperature?: number | null;
  max_tokens?: number | null;
  system_prompt?: string | null;
}

export interface ProviderStatus {
  provider: string;
  configured: boolean;
  hint: string | null;
  model?: string | null;
  key_hint?: string;
}

export interface VoiceStatus {
  stt_provider: string;
  tts_provider: string;
  stt_configured: boolean;
  tts_configured: boolean;
  server_stt: boolean;
  server_tts: boolean;
  tts_voice: string;
  hint: string | null;
  key_hint?: string;
}

export interface StatusResponse {
  app: string;
  version: string;
  models_registered: number;
  counts: {
    conversations: number;
    messages: number;
    files: number;
    documents: number;
    memories: number;
  };
  storage_dir: string;
  agent_workspace: string;
  providers: {
    chat: { configured: boolean; active: string[] };
    search: ProviderStatus;
    image: ProviderStatus;
    voice: VoiceStatus;
  };
  limits: {
    max_upload_mb: number;
    max_context_chars: number;
    coarena_max_rpm: number;
  };
  privacy_note: string;
}

export interface ChatProviderStatus {
  configured: boolean;
  base_url: string;
  key_hint: string;
  key_page: string;
  free_tier: string;
}

export interface ProvidersResponse {
  coarena: ChatProviderStatus;
  cantrust: ChatProviderStatus;
  search: ProviderStatus;
  image: ProviderStatus;
  voice: VoiceStatus;
  agent: {
    workspace: string;
    allow_python: boolean;
    allow_browser: boolean;
    tool_timeout_seconds: number;
  };
}

export interface ProviderUpdate {
  coarena_api_key?: string;
  coarena_base_url?: string;
  cantrust_api_key?: string;
  cantrust_base_url?: string;
  search_provider?: string;
  search_api_key?: string;
  image_provider?: string;
  image_api_key?: string;
  image_model?: string;
  stt_provider?: string;
  tts_provider?: string;
  voice_api_key?: string;
  agent_workspace?: string;
  agent_allow_python?: boolean;
  agent_allow_browser?: boolean;
}

export type UserSettingKey =
  | 'theme'
  | 'sidebar_collapsed'
  | 'send_on_enter'
  | 'stream_responses'
  | 'default_use_memory'
  | 'default_use_search'
  | 'font_size';

export type UserSettings = Partial<Record<UserSettingKey, string | null>>;

export interface GeneratedImage {
  id: string;
  url: string;
  filename: string;
  revised_prompt: string | null;
}

export interface PermissionPrompt {
  run_id: string;
  call_id: string;
  tool: string;
  arguments: Record<string, unknown>;
  timeout_seconds: number;
}

export interface AgentStep {
  kind: 'step' | 'tool_call' | 'tool_result';
  label: string;
  detail?: string;
  status?: string;
}

export interface Toast {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
}