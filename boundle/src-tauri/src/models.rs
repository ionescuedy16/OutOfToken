use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AdminRole {
    Owner,
    Administrator,
    Editor,
    Viewer,
}

impl AdminRole {
    pub fn as_str(&self) -> &'static str {
        match self {
            AdminRole::Owner => "owner",
            AdminRole::Administrator => "administrator",
            AdminRole::Editor => "editor",
            AdminRole::Viewer => "viewer",
        }
    }

    pub fn parse(s: &str) -> Result<Self, String> {
        match s {
            "owner" => Ok(AdminRole::Owner),
            "administrator" => Ok(AdminRole::Administrator),
            "editor" => Ok(AdminRole::Editor),
            "viewer" => Ok(AdminRole::Viewer),
            other => Err(format!("Unknown role: {other}")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AdminActionKind {
    Read,
    Create,
    Update,
    Archive,
    SoftDelete,
    Restore,
    PermanentDelete,
    ManageMembers,
    ImportExport,
}

impl AdminActionKind {
    pub fn as_str(self) -> &'static str {
        match self {
            AdminActionKind::Read => "read",
            AdminActionKind::Create => "create",
            AdminActionKind::Update => "update",
            AdminActionKind::Archive => "archive",
            AdminActionKind::SoftDelete => "soft_delete",
            AdminActionKind::Restore => "restore",
            AdminActionKind::PermanentDelete => "permanent_delete",
            AdminActionKind::ManageMembers => "manage_members",
            AdminActionKind::ImportExport => "import_export",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminMember {
    pub id: String,
    pub name: String,
    pub email: String,
    pub role: AdminRole,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawIdea {
    pub id: String,
    pub text: String,
    pub author: String,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub priority: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bundle_id: Option<String>,
    pub feasibility_score: f64,
    pub ai_reasoning: String,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureBundle {
    pub id: String,
    pub title: String,
    pub summary: String,
    #[serde(default)]
    pub public_description: String,
    pub feasibility_score: f64,
    pub effort: String,
    pub status: String,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub is_public: bool,
    #[serde(default)]
    pub upvotes: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub has_upvoted: Option<bool>,
    #[serde(default)]
    pub source_idea_ids: Vec<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blueprint: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deep_research: Option<Value>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub tagline: String,
    #[serde(default)]
    pub domain: String,
    #[serde(default = "default_accent")]
    pub accent_color: String,
    #[serde(default)]
    pub tech_stack: Vec<String>,
    #[serde(default)]
    pub ideas: Vec<RawIdea>,
    #[serde(default)]
    pub bundles: Vec<FeatureBundle>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub canvas_gate: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub canvas_gate_reviews: Option<Value>,
}

fn default_accent() -> String {
    "emerald".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashRecord {
    pub id: String,
    pub resource_type: String,
    pub resource_id: String,
    pub workspace_id: String,
    pub workspace_name: String,
    pub title: String,
    pub deleted_by: String,
    pub deleted_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub snapshot: Value,
    #[serde(default)]
    pub relationships: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminAuditEntry {
    pub id: String,
    pub actor_id: String,
    pub actor_name: String,
    pub actor_role: AdminRole,
    pub operation: String,
    pub resource_type: String,
    pub resource_id: String,
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub result: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyLink {
    #[serde(rename = "type")]
    pub link_type: String,
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyReport {
    pub resource_type: String,
    pub resource_id: String,
    pub title: String,
    pub links: Vec<DependencyLink>,
    pub warning: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminOverview {
    pub total_workspaces: i64,
    pub total_ideas: i64,
    pub total_bundles: i64,
    pub bundles_with_research: i64,
    pub archived_ideas: i64,
    pub archived_bundles: i64,
    pub trash_count: i64,
    pub member_count: i64,
    pub audit_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminBootstrapState {
    pub workspaces: Vec<Workspace>,
    pub members: Vec<AdminMember>,
    pub trash: Vec<TrashRecord>,
    pub audit: Vec<AdminAuditEntry>,
    pub active_actor_id: String,
    pub storage_backend: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BulkIdeaTarget {
    pub workspace_id: String,
    pub idea_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BulkIdeaPayload {
    pub tag: Option<String>,
    pub target_bundle_id: Option<String>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BulkOperationResponse {
    pub succeeded: usize,
    pub skipped: usize,
    pub failed: usize,
    pub errors: Vec<String>,
    pub audit: AdminAuditEntry,
    pub state: AdminBootstrapState,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MutationResponse {
    pub state: AdminBootstrapState,
    pub audit: AdminAuditEntry,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaginatedResources {
    pub resource_type: String,
    pub total: i64,
    pub page: i64,
    pub page_size: i64,
    pub items: Vec<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub valid: bool,
    pub workspace_count: usize,
    pub idea_count: usize,
    pub bundle_count: usize,
    pub duplicate_workspace_ids: Vec<String>,
    pub duplicate_idea_ids: Vec<String>,
    pub errors: Vec<String>,
}
