CREATE TABLE IF NOT EXISTS projects (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversations (
    id            TEXT PRIMARY KEY,
    title         TEXT NOT NULL DEFAULT 'New chat',
    project_id    TEXT REFERENCES projects(id) ON DELETE SET NULL,
    model_id      TEXT,
    system_prompt TEXT NOT NULL DEFAULT '',
    archived      INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id              TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    seq             INTEGER NOT NULL,
    role            TEXT NOT NULL CHECK (role IN ('system', 'user', 'assistant', 'tool')),
    content         TEXT NOT NULL DEFAULT '',
    model_id        TEXT,
    attachments     TEXT NOT NULL DEFAULT '[]',
    usage           TEXT,
    status          TEXT NOT NULL DEFAULT 'complete'
                    CHECK (status IN ('complete', 'streaming', 'stopped', 'error')),
    error           TEXT,
    created_at      TEXT NOT NULL,
    UNIQUE (conversation_id, seq)
);

CREATE TABLE IF NOT EXISTS model_preferences (
    role       TEXT PRIMARY KEY,
    model_id   TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_status (
    model_id   TEXT PRIMARY KEY,
    available  INTEGER,
    vision     INTEGER,
    tool_calls INTEGER,
    latency_ms INTEGER,
    error      TEXT,
    source     TEXT NOT NULL DEFAULT 'probe',
    checked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS files (
    id                TEXT PRIMARY KEY,
    conversation_id   TEXT REFERENCES conversations(id) ON DELETE CASCADE,
    original_name     TEXT NOT NULL,
    stored_name       TEXT NOT NULL,
    mime_type         TEXT NOT NULL,
    size_bytes        INTEGER NOT NULL,
    kind              TEXT NOT NULL,
    extraction_status TEXT NOT NULL DEFAULT 'pending',
    extracted_text    TEXT NOT NULL DEFAULT '',
    extracted_chars   INTEGER NOT NULL DEFAULT 0,
    total_units       INTEGER,
    extracted_units   INTEGER,
    unit_label        TEXT,
    extraction_note   TEXT,
    created_at        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memories (
    id         TEXT PRIMARY KEY,
    scope      TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('global', 'project')),
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL DEFAULT 'fact'
               CHECK (kind IN ('preference', 'fact', 'instruction', 'context')),
    content    TEXT NOT NULL,
    enabled    INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
    id              TEXT PRIMARY KEY,
    conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
    message_id      TEXT,
    title           TEXT NOT NULL,
    format          TEXT NOT NULL,
    stored_name     TEXT NOT NULL,
    size_bytes      INTEGER NOT NULL,
    created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tool_logs (
    id                  TEXT PRIMARY KEY,
    conversation_id     TEXT REFERENCES conversations(id) ON DELETE CASCADE,
    tool                TEXT NOT NULL,
    arguments           TEXT NOT NULL DEFAULT '{}',
    status              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'approved', 'denied', 'running',
                                          'complete', 'error', 'cancelled')),
    requires_permission INTEGER NOT NULL DEFAULT 0,
    result              TEXT,
    error               TEXT,
    created_at          TEXT NOT NULL,
    finished_at         TEXT
);

CREATE TABLE IF NOT EXISTS settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, seq);
CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversations(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_files_conversation ON files(conversation_id);
CREATE INDEX IF NOT EXISTS idx_memories_enabled ON memories(enabled);
CREATE INDEX IF NOT EXISTS idx_tool_logs_conversation ON tool_logs(conversation_id);
CREATE INDEX IF NOT EXISTS idx_documents_conversation ON documents(conversation_id);