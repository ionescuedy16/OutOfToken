-- BundleForge Tauri 2 SQLite Schema (v1)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    tagline TEXT NOT NULL DEFAULT '',
    domain TEXT NOT NULL DEFAULT '',
    accent_color TEXT NOT NULL DEFAULT 'emerald',
    tech_stack_json TEXT NOT NULL DEFAULT '[]',
    canvas_gate_json TEXT,
    canvas_gate_reviews_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bundles (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    public_description TEXT NOT NULL DEFAULT '',
    feasibility_score INTEGER NOT NULL DEFAULT 0,
    effort TEXT NOT NULL DEFAULT 'M',
    status TEXT NOT NULL DEFAULT 'Planned',
    archived INTEGER NOT NULL DEFAULT 0,
    is_public INTEGER NOT NULL DEFAULT 0,
    upvotes INTEGER NOT NULL DEFAULT 0,
    has_upvoted INTEGER NOT NULL DEFAULT 0,
    source_idea_ids_json TEXT NOT NULL DEFAULT '[]',
    tags_json TEXT NOT NULL DEFAULT '[]',
    blueprint_json TEXT,
    deep_research_json TEXT,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bundles_workspace ON bundles(workspace_id);
CREATE INDEX IF NOT EXISTS idx_bundles_archived ON bundles(archived);

CREATE TABLE IF NOT EXISTS ideas (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT 'Team Member',
    created_at TEXT NOT NULL,
    updated_at TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    priority TEXT DEFAULT 'medium',
    notes TEXT,
    bundle_id TEXT REFERENCES bundles(id) ON DELETE SET NULL,
    feasibility_score INTEGER NOT NULL DEFAULT 0,
    ai_reasoning TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_ideas_workspace ON ideas(workspace_id);
CREATE INDEX IF NOT EXISTS idx_ideas_bundle ON ideas(bundle_id);
CREATE INDEX IF NOT EXISTS idx_ideas_status ON ideas(status);

CREATE TABLE IF NOT EXISTS admin_members (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'administrator', 'editor', 'viewer')),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trash_records (
    id TEXT PRIMARY KEY,
    resource_type TEXT NOT NULL CHECK (resource_type IN ('idea', 'bundle', 'workspace', 'deep_research')),
    resource_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    workspace_name TEXT NOT NULL,
    title TEXT NOT NULL,
    deleted_by TEXT NOT NULL,
    deleted_at TEXT NOT NULL,
    reason TEXT,
    snapshot_json TEXT NOT NULL,
    relationships_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_trash_type ON trash_records(resource_type);
CREATE INDEX IF NOT EXISTS idx_trash_deleted_at ON trash_records(deleted_at);

CREATE TABLE IF NOT EXISTS admin_audit_log (
    id TEXT PRIMARY KEY,
    actor_id TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    operation TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    summary TEXT NOT NULL,
    reason TEXT,
    result TEXT NOT NULL CHECK (result IN ('success', 'partial', 'denied', 'failed')),
    timestamp TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON admin_audit_log(timestamp);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
