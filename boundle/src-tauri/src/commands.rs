use sqlx::SqlitePool;
use tauri::State;

use crate::admin_service;
use crate::db::{load_audit, load_members, load_trash};
use crate::models::{
    AdminAuditEntry, AdminBootstrapState, AdminMember, AdminOverview, AdminRole, BulkIdeaPayload,
    BulkIdeaTarget, BulkOperationResponse, DependencyReport, ImportPreview, MutationResponse,
    PaginatedResources, TrashRecord, Workspace,
};

pub struct AppState {
    pub pool: SqlitePool,
}

#[tauri::command]
pub async fn admin_bootstrap_state(
    state: State<'_, AppState>,
    seed_workspaces: Option<Vec<Workspace>>,
) -> Result<AdminBootstrapState, String> {
    admin_service::bootstrap_state(&state.pool, seed_workspaces).await
}

#[tauri::command]
pub async fn admin_sync_workspaces(
    state: State<'_, AppState>,
    workspaces: Vec<Workspace>,
) -> Result<AdminBootstrapState, String> {
    admin_service::sync_workspaces(&state.pool, &workspaces).await
}

#[tauri::command]
pub async fn admin_get_overview(
    state: State<'_, AppState>,
    actor_id: String,
) -> Result<AdminOverview, String> {
    admin_service::get_overview(&state.pool, &actor_id).await
}

#[tauri::command]
pub async fn admin_list_resources(
    state: State<'_, AppState>,
    actor_id: String,
    resource_type: String,
    workspace_id: Option<String>,
    search: Option<String>,
    page: Option<i64>,
    page_size: Option<i64>,
) -> Result<PaginatedResources, String> {
    admin_service::list_resources(
        &state.pool,
        &actor_id,
        &resource_type,
        workspace_id.as_deref(),
        search.as_deref(),
        page.unwrap_or(1),
        page_size.unwrap_or(25),
    )
    .await
}

#[tauri::command]
pub async fn admin_get_dependencies(
    state: State<'_, AppState>,
    actor_id: String,
    resource_type: String,
    workspace_id: String,
    resource_id: String,
) -> Result<DependencyReport, String> {
    admin_service::get_dependencies(
        &state.pool,
        &actor_id,
        &resource_type,
        &workspace_id,
        &resource_id,
    )
    .await
}

#[tauri::command]
pub async fn admin_update_idea(
    state: State<'_, AppState>,
    actor_id: String,
    workspace_id: String,
    idea_id: String,
    text: String,
) -> Result<MutationResponse, String> {
    admin_service::update_idea(&state.pool, &actor_id, &workspace_id, &idea_id, &text).await
}

#[tauri::command]
pub async fn admin_duplicate_idea(
    state: State<'_, AppState>,
    actor_id: String,
    workspace_id: String,
    idea_id: String,
) -> Result<MutationResponse, String> {
    admin_service::duplicate_idea(&state.pool, &actor_id, &workspace_id, &idea_id).await
}

#[tauri::command]
pub async fn admin_update_bundle(
    state: State<'_, AppState>,
    actor_id: String,
    workspace_id: String,
    bundle_id: String,
    title: String,
    summary: String,
) -> Result<MutationResponse, String> {
    admin_service::update_bundle(
        &state.pool,
        &actor_id,
        &workspace_id,
        &bundle_id,
        &title,
        &summary,
    )
    .await
}

#[tauri::command]
pub async fn admin_duplicate_bundle(
    state: State<'_, AppState>,
    actor_id: String,
    workspace_id: String,
    bundle_id: String,
) -> Result<MutationResponse, String> {
    admin_service::duplicate_bundle(&state.pool, &actor_id, &workspace_id, &bundle_id).await
}

#[tauri::command]
pub async fn admin_archive_bundle(
    state: State<'_, AppState>,
    actor_id: String,
    workspace_id: String,
    bundle_id: String,
    archived: bool,
) -> Result<MutationResponse, String> {
    admin_service::archive_bundle(&state.pool, &actor_id, &workspace_id, &bundle_id, archived).await
}

#[tauri::command]
pub async fn admin_delete_resource(
    state: State<'_, AppState>,
    actor_id: String,
    resource_type: String,
    workspace_id: String,
    resource_id: String,
    reason: Option<String>,
) -> Result<MutationResponse, String> {
    admin_service::delete_resource(
        &state.pool,
        &actor_id,
        &resource_type,
        &workspace_id,
        &resource_id,
        reason,
    )
    .await
}

#[tauri::command]
pub async fn admin_restore_resource(
    state: State<'_, AppState>,
    actor_id: String,
    trash_id: String,
) -> Result<MutationResponse, String> {
    admin_service::restore_resource(&state.pool, &actor_id, &trash_id).await
}

#[tauri::command]
pub async fn admin_purge_trash_item(
    state: State<'_, AppState>,
    actor_id: String,
    trash_id: String,
) -> Result<MutationResponse, String> {
    admin_service::purge_trash_item(&state.pool, &actor_id, &trash_id).await
}

#[tauri::command]
pub async fn admin_empty_trash(
    state: State<'_, AppState>,
    actor_id: String,
) -> Result<MutationResponse, String> {
    admin_service::empty_trash(&state.pool, &actor_id).await
}

#[tauri::command]
pub async fn admin_bulk_operation(
    state: State<'_, AppState>,
    actor_id: String,
    targets: Vec<BulkIdeaTarget>,
    action: String,
    payload: Option<BulkIdeaPayload>,
) -> Result<BulkOperationResponse, String> {
    admin_service::bulk_idea_operation(
        &state.pool,
        &actor_id,
        &targets,
        &action,
        payload.unwrap_or_default(),
    )
    .await
}

#[tauri::command]
pub async fn admin_list_trash(
    state: State<'_, AppState>,
    actor_id: String,
) -> Result<Vec<TrashRecord>, String> {
    admin_service::authorize(
        &state.pool,
        &actor_id,
        crate::models::AdminActionKind::Restore,
        "trash",
        "list",
    )
    .await?;
    load_trash(&state.pool).await
}

#[tauri::command]
pub async fn admin_get_activity_log(
    state: State<'_, AppState>,
    actor_id: String,
    limit: Option<i64>,
) -> Result<Vec<AdminAuditEntry>, String> {
    admin_service::authorize(
        &state.pool,
        &actor_id,
        crate::models::AdminActionKind::Read,
        "audit",
        "list",
    )
    .await?;
    load_audit(&state.pool, limit.unwrap_or(200).clamp(1, 1000)).await
}

#[tauri::command]
pub async fn admin_list_members(
    state: State<'_, AppState>,
    actor_id: String,
) -> Result<Vec<AdminMember>, String> {
    admin_service::authorize(
        &state.pool,
        &actor_id,
        crate::models::AdminActionKind::Read,
        "member",
        "list",
    )
    .await?;
    load_members(&state.pool).await
}

#[tauri::command]
pub async fn admin_set_active_actor(
    state: State<'_, AppState>,
    member_id: String,
) -> Result<AdminBootstrapState, String> {
    admin_service::set_active_actor(&state.pool, &member_id).await
}

#[tauri::command]
pub async fn admin_manage_permissions(
    state: State<'_, AppState>,
    actor_id: String,
    target_id: String,
    new_role: AdminRole,
) -> Result<MutationResponse, String> {
    admin_service::update_member_role(&state.pool, &actor_id, &target_id, new_role).await
}

#[tauri::command]
pub async fn admin_remove_member(
    state: State<'_, AppState>,
    actor_id: String,
    target_id: String,
) -> Result<MutationResponse, String> {
    admin_service::remove_member(&state.pool, &actor_id, &target_id).await
}

#[tauri::command]
pub async fn admin_export_resources(
    state: State<'_, AppState>,
    actor_id: String,
    format: String,
) -> Result<String, String> {
    admin_service::export_resources(&state.pool, &actor_id, &format).await
}

#[tauri::command]
pub async fn admin_preview_import(
    state: State<'_, AppState>,
    actor_id: String,
    raw_json: String,
) -> Result<ImportPreview, String> {
    admin_service::preview_import(&state.pool, &actor_id, &raw_json).await
}

#[tauri::command]
pub async fn admin_import_resources(
    state: State<'_, AppState>,
    actor_id: String,
    raw_json: String,
    overwrite_existing: bool,
) -> Result<MutationResponse, String> {
    admin_service::import_resources(&state.pool, &actor_id, &raw_json, overwrite_existing).await
}
