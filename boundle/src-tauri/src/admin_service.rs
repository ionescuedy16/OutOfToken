use chrono::Utc;
use serde_json::{json, Value};
use sqlx::{Row, SqlitePool};
use std::collections::HashSet;
use uuid::Uuid;

use crate::db::{
    get_active_actor_id, load_audit, load_members, load_trash, load_workspaces,
    upsert_workspace_tree,
};
use crate::models::{
    AdminActionKind, AdminAuditEntry, AdminBootstrapState, AdminMember, AdminOverview, AdminRole,
    BulkIdeaPayload, BulkIdeaTarget, BulkOperationResponse, DependencyLink, DependencyReport,
    FeatureBundle, ImportPreview, MutationResponse, PaginatedResources, RawIdea, Workspace,
};

pub fn can_perform(role: &AdminRole, action: AdminActionKind) -> bool {
    match role {
        AdminRole::Owner => true,
        AdminRole::Administrator => action != AdminActionKind::PermanentDelete,
        AdminRole::Editor => matches!(
            action,
            AdminActionKind::Read
                | AdminActionKind::Create
                | AdminActionKind::Update
                | AdminActionKind::Archive
        ),
        AdminRole::Viewer => action == AdminActionKind::Read,
    }
}

pub async fn resolve_actor(pool: &SqlitePool, actor_id: &str) -> Result<AdminMember, String> {
    let row = sqlx::query(
        "SELECT id, name, email, role, created_at FROM admin_members WHERE id = ?",
    )
    .bind(actor_id)
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?
    .ok_or_else(|| format!("Actor not found: {actor_id}"))?;

    let role_str: String = row.get("role");
    Ok(AdminMember {
        id: row.get("id"),
        name: row.get("name"),
        email: row.get("email"),
        role: AdminRole::parse(&role_str)?,
        created_at: row.get("created_at"),
    })
}

pub async fn authorize(
    pool: &SqlitePool,
    actor_id: &str,
    action: AdminActionKind,
    resource_type: &str,
    resource_id: &str,
) -> Result<AdminMember, String> {
    let actor = resolve_actor(pool, actor_id).await?;
    if !can_perform(&actor.role, action) {
        let entry = build_audit(
            &actor,
            action.as_str(),
            resource_type,
            resource_id,
            &format!(
                "Denied {} on {} ({}) for role {}",
                action.as_str(),
                resource_type,
                resource_id,
                actor.role.as_str()
            ),
            "denied",
            None,
        );
        let _ = insert_audit_pool(pool, &entry).await;
        return Err(format!(
            "Permission denied: role \"{}\" cannot perform \"{}\".",
            actor.role.as_str(),
            action.as_str()
        ));
    }
    Ok(actor)
}

fn build_audit(
    actor: &AdminMember,
    operation: &str,
    resource_type: &str,
    resource_id: &str,
    summary: &str,
    result: &str,
    reason: Option<String>,
) -> AdminAuditEntry {
    AdminAuditEntry {
        id: format!("aud-{}", Uuid::new_v4()),
        actor_id: actor.id.clone(),
        actor_name: actor.name.clone(),
        actor_role: actor.role.clone(),
        operation: operation.to_string(),
        resource_type: resource_type.to_string(),
        resource_id: resource_id.to_string(),
        summary: summary.to_string(),
        reason,
        result: result.to_string(),
        timestamp: Utc::now().to_rfc3339(),
    }
}

async fn insert_audit_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    entry: &AdminAuditEntry,
) -> Result<(), String> {
    sqlx::query(
        "INSERT INTO admin_audit_log (id, actor_id, actor_name, actor_role, operation, resource_type, resource_id, summary, reason, result, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&entry.id)
    .bind(&entry.actor_id)
    .bind(&entry.actor_name)
    .bind(entry.actor_role.as_str())
    .bind(&entry.operation)
    .bind(&entry.resource_type)
    .bind(&entry.resource_id)
    .bind(&entry.summary)
    .bind(&entry.reason)
    .bind(&entry.result)
    .bind(&entry.timestamp)
    .execute(&mut **tx)
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}

async fn insert_audit_pool(pool: &SqlitePool, entry: &AdminAuditEntry) -> Result<(), String> {
    sqlx::query(
        "INSERT INTO admin_audit_log (id, actor_id, actor_name, actor_role, operation, resource_type, resource_id, summary, reason, result, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&entry.id)
    .bind(&entry.actor_id)
    .bind(&entry.actor_name)
    .bind(entry.actor_role.as_str())
    .bind(&entry.operation)
    .bind(&entry.resource_type)
    .bind(&entry.resource_id)
    .bind(&entry.summary)
    .bind(&entry.reason)
    .bind(&entry.result)
    .bind(&entry.timestamp)
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub async fn load_bootstrap_state(pool: &SqlitePool) -> Result<AdminBootstrapState, String> {
    Ok(AdminBootstrapState {
        workspaces: load_workspaces(pool).await?,
        members: load_members(pool).await?,
        trash: load_trash(pool).await?,
        audit: load_audit(pool, 300).await?,
        active_actor_id: get_active_actor_id(pool).await?,
        storage_backend: "sqlite".to_string(),
    })
}

pub async fn bootstrap_state(
    pool: &SqlitePool,
    seed_workspaces: Option<Vec<Workspace>>,
) -> Result<AdminBootstrapState, String> {
    let existing_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workspaces")
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;

    if existing_count == 0 {
        if let Some(seeds) = seed_workspaces {
            if !seeds.is_empty() {
                let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
                for ws in &seeds {
                    upsert_workspace_tree(&mut tx, ws).await?;
                }
                tx.commit().await.map_err(|e| e.to_string())?;
            }
        }
    }

    load_bootstrap_state(pool).await
}

pub async fn sync_workspaces(
    pool: &SqlitePool,
    workspaces: &[Workspace],
) -> Result<AdminBootstrapState, String> {
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    for ws in workspaces {
        upsert_workspace_tree(&mut tx, ws).await?;
    }
    tx.commit().await.map_err(|e| e.to_string())?;
    load_bootstrap_state(pool).await
}

pub async fn get_overview(pool: &SqlitePool, actor_id: &str) -> Result<AdminOverview, String> {
    authorize(pool, actor_id, AdminActionKind::Read, "overview", "global").await?;

    let total_workspaces: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workspaces")
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
    let total_ideas: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ideas")
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
    let total_bundles: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM bundles")
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
    let bundles_with_research: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM bundles WHERE deep_research_json IS NOT NULL AND deep_research_json != ''",
    )
    .fetch_one(pool)
    .await
    .map_err(|e| e.to_string())?;
    let archived_ideas: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM ideas WHERE status = 'archived'")
            .fetch_one(pool)
            .await
            .map_err(|e| e.to_string())?;
    let archived_bundles: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM bundles WHERE archived = 1")
            .fetch_one(pool)
            .await
            .map_err(|e| e.to_string())?;
    let trash_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM trash_records")
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
    let member_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM admin_members")
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
    let audit_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM admin_audit_log")
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;

    Ok(AdminOverview {
        total_workspaces,
        total_ideas,
        total_bundles,
        bundles_with_research,
        archived_ideas,
        archived_bundles,
        trash_count,
        member_count,
        audit_count,
    })
}

pub async fn list_resources(
    pool: &SqlitePool,
    actor_id: &str,
    resource_type: &str,
    workspace_id: Option<&str>,
    search: Option<&str>,
    page: i64,
    page_size: i64,
) -> Result<PaginatedResources, String> {
    authorize(pool, actor_id, AdminActionKind::Read, resource_type, "list").await?;
    let safe_page = page.max(1);
    let safe_size = page_size.clamp(1, 200);
    let offset = (safe_page - 1) * safe_size;
    let query_like = format!("%{}%", search.unwrap_or("").trim().to_lowercase());

    match resource_type {
        "idea" => {
            let total: i64 = if let Some(ws) = workspace_id {
                sqlx::query_scalar(
                    "SELECT COUNT(*) FROM ideas WHERE workspace_id = ? AND (LOWER(text) LIKE ? OR LOWER(tags_json) LIKE ?)",
                )
                .bind(ws)
                .bind(&query_like)
                .bind(&query_like)
                .fetch_one(pool)
                .await
                .map_err(|e| e.to_string())?
            } else {
                sqlx::query_scalar(
                    "SELECT COUNT(*) FROM ideas WHERE LOWER(text) LIKE ? OR LOWER(tags_json) LIKE ?",
                )
                .bind(&query_like)
                .bind(&query_like)
                .fetch_one(pool)
                .await
                .map_err(|e| e.to_string())?
            };

            let rows = if let Some(ws) = workspace_id {
                sqlx::query(
                    "SELECT id, workspace_id, text, author, status, priority, bundle_id, feasibility_score, created_at, updated_at, tags_json
                     FROM ideas WHERE workspace_id = ? AND (LOWER(text) LIKE ? OR LOWER(tags_json) LIKE ?)
                     ORDER BY created_at DESC LIMIT ? OFFSET ?",
                )
                .bind(ws)
                .bind(&query_like)
                .bind(&query_like)
                .bind(safe_size)
                .bind(offset)
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?
            } else {
                sqlx::query(
                    "SELECT id, workspace_id, text, author, status, priority, bundle_id, feasibility_score, created_at, updated_at, tags_json
                     FROM ideas WHERE LOWER(text) LIKE ? OR LOWER(tags_json) LIKE ?
                     ORDER BY created_at DESC LIMIT ? OFFSET ?",
                )
                .bind(&query_like)
                .bind(&query_like)
                .bind(safe_size)
                .bind(offset)
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?
            };

            let items = rows
                .into_iter()
                .map(|r| {
                    let tags_s: String = r.get("tags_json");
                    let tags: Vec<String> = serde_json::from_str(&tags_s).unwrap_or_default();
                    json!({
                        "id": r.get::<String, _>("id"),
                        "workspaceId": r.get::<String, _>("workspace_id"),
                        "text": r.get::<String, _>("text"),
                        "author": r.get::<String, _>("author"),
                        "status": r.get::<String, _>("status"),
                        "priority": r.get::<Option<String>, _>("priority"),
                        "bundleId": r.get::<Option<String>, _>("bundle_id"),
                        "feasibilityScore": r.get::<f64, _>("feasibility_score"),
                        "createdAt": r.get::<String, _>("created_at"),
                        "updatedAt": r.get::<Option<String>, _>("updated_at"),
                        "tags": tags,
                    })
                })
                .collect();

            Ok(PaginatedResources {
                resource_type: "idea".to_string(),
                total,
                page: safe_page,
                page_size: safe_size,
                items,
            })
        }
        "bundle" => {
            let total: i64 = if let Some(ws) = workspace_id {
                sqlx::query_scalar(
                    "SELECT COUNT(*) FROM bundles WHERE workspace_id = ? AND (LOWER(title) LIKE ? OR LOWER(summary) LIKE ?)",
                )
                .bind(ws)
                .bind(&query_like)
                .bind(&query_like)
                .fetch_one(pool)
                .await
                .map_err(|e| e.to_string())?
            } else {
                sqlx::query_scalar(
                    "SELECT COUNT(*) FROM bundles WHERE LOWER(title) LIKE ? OR LOWER(summary) LIKE ?",
                )
                .bind(&query_like)
                .bind(&query_like)
                .fetch_one(pool)
                .await
                .map_err(|e| e.to_string())?
            };

            let rows = if let Some(ws) = workspace_id {
                sqlx::query(
                    "SELECT id, workspace_id, title, summary, status, archived, effort, feasibility_score, updated_at, source_idea_ids_json
                     FROM bundles WHERE workspace_id = ? AND (LOWER(title) LIKE ? OR LOWER(summary) LIKE ?)
                     ORDER BY updated_at DESC LIMIT ? OFFSET ?",
                )
                .bind(ws)
                .bind(&query_like)
                .bind(&query_like)
                .bind(safe_size)
                .bind(offset)
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?
            } else {
                sqlx::query(
                    "SELECT id, workspace_id, title, summary, status, archived, effort, feasibility_score, updated_at, source_idea_ids_json
                     FROM bundles WHERE LOWER(title) LIKE ? OR LOWER(summary) LIKE ?
                     ORDER BY updated_at DESC LIMIT ? OFFSET ?",
                )
                .bind(&query_like)
                .bind(&query_like)
                .bind(safe_size)
                .bind(offset)
                .fetch_all(pool)
                .await
                .map_err(|e| e.to_string())?
            };

            let items = rows
                .into_iter()
                .map(|r| {
                    let ids_s: String = r.get("source_idea_ids_json");
                    let ids: Vec<String> = serde_json::from_str(&ids_s).unwrap_or_default();
                    json!({
                        "id": r.get::<String, _>("id"),
                        "workspaceId": r.get::<String, _>("workspace_id"),
                        "title": r.get::<String, _>("title"),
                        "summary": r.get::<String, _>("summary"),
                        "status": r.get::<String, _>("status"),
                        "archived": r.get::<i64, _>("archived") != 0,
                        "effort": r.get::<String, _>("effort"),
                        "feasibilityScore": r.get::<f64, _>("feasibility_score"),
                        "updatedAt": r.get::<String, _>("updated_at"),
                        "sourceIdeaIds": ids,
                    })
                })
                .collect();

            Ok(PaginatedResources {
                resource_type: "bundle".to_string(),
                total,
                page: safe_page,
                page_size: safe_size,
                items,
            })
        }
        other => Err(format!("Unsupported resource type for listing: {other}")),
    }
}

pub async fn get_dependencies(
    pool: &SqlitePool,
    actor_id: &str,
    resource_type: &str,
    workspace_id: &str,
    resource_id: &str,
) -> Result<DependencyReport, String> {
    authorize(pool, actor_id, AdminActionKind::Read, resource_type, resource_id).await?;

    let ws_name: Option<String> =
        sqlx::query_scalar("SELECT name FROM workspaces WHERE id = ?")
            .bind(workspace_id)
            .fetch_optional(pool)
            .await
            .map_err(|e| e.to_string())?;

    let Some(ws_name) = ws_name else {
        return Ok(DependencyReport {
            resource_type: resource_type.to_string(),
            resource_id: resource_id.to_string(),
            title: resource_id.to_string(),
            links: vec![],
            warning: "Workspace not found.".to_string(),
        });
    };

    match resource_type {
        "bundle" => {
            let b_row = sqlx::query(
                "SELECT title, deep_research_json FROM bundles WHERE id = ? AND workspace_id = ?",
            )
            .bind(resource_id)
            .bind(workspace_id)
            .fetch_optional(pool)
            .await
            .map_err(|e| e.to_string())?;

            let title = b_row
                .as_ref()
                .map(|r| r.get::<String, _>("title"))
                .unwrap_or_else(|| resource_id.to_string());
            let has_research = b_row
                .as_ref()
                .and_then(|r| r.get::<Option<String>, _>("deep_research_json"))
                .is_some();

            let idea_rows = sqlx::query(
                "SELECT id, text FROM ideas WHERE workspace_id = ? AND bundle_id = ?",
            )
            .bind(workspace_id)
            .bind(resource_id)
            .fetch_all(pool)
            .await
            .map_err(|e| e.to_string())?;

            let mut links: Vec<DependencyLink> = idea_rows
                .iter()
                .map(|r| {
                    let txt: String = r.get("text");
                    DependencyLink {
                        link_type: "Idea".to_string(),
                        id: r.get("id"),
                        label: txt.chars().take(72).collect(),
                    }
                })
                .collect();

            if has_research {
                links.push(DependencyLink {
                    link_type: "Deep Research".to_string(),
                    id: resource_id.to_string(),
                    label: "Attached WWW Deep Research report".to_string(),
                });
            }

            let warning = if !idea_rows.is_empty() {
                format!(
                    "Deleting this bundle will NOT delete its {} contained idea(s). They will be unlinked and returned to \"pending\".",
                    idea_rows.len()
                )
            } else {
                "This bundle has no linked ideas and will be moved to Trash.".to_string()
            };

            Ok(DependencyReport {
                resource_type: "bundle".to_string(),
                resource_id: resource_id.to_string(),
                title,
                links,
                warning,
            })
        }
        "idea" => {
            let row = sqlx::query(
                "SELECT text, bundle_id FROM ideas WHERE id = ? AND workspace_id = ?",
            )
            .bind(resource_id)
            .bind(workspace_id)
            .fetch_optional(pool)
            .await
            .map_err(|e| e.to_string())?;

            let mut links = vec![DependencyLink {
                link_type: "Workspace".to_string(),
                id: workspace_id.to_string(),
                label: ws_name,
            }];

            let (title, bundle_id) = match row {
                Some(r) => {
                    let txt: String = r.get("text");
                    let bid: Option<String> = r.get("bundle_id");
                    (txt.chars().take(72).collect::<String>(), bid)
                }
                None => (resource_id.to_string(), None),
            };

            if let Some(ref bid) = bundle_id {
                if let Some(b_title) =
                    sqlx::query_scalar::<_, String>("SELECT title FROM bundles WHERE id = ?")
                        .bind(bid)
                        .fetch_optional(pool)
                        .await
                        .map_err(|e| e.to_string())?
                {
                    links.push(DependencyLink {
                        link_type: "Bundle".to_string(),
                        id: bid.clone(),
                        label: b_title,
                    });
                }
            }

            let warning = if bundle_id.is_some() {
                "Moving this idea to Trash will unlink it from its parent bundle (preserving the bundle)."
                    .to_string()
            } else {
                "This idea will be moved to Trash and can be restored later.".to_string()
            };

            Ok(DependencyReport {
                resource_type: "idea".to_string(),
                resource_id: resource_id.to_string(),
                title,
                links,
                warning,
            })
        }
        "deep_research" => {
            let b_title: Option<String> =
                sqlx::query_scalar("SELECT title FROM bundles WHERE id = ? AND workspace_id = ?")
                    .bind(resource_id)
                    .bind(workspace_id)
                    .fetch_optional(pool)
                    .await
                    .map_err(|e| e.to_string())?;

            let title = b_title
                .as_ref()
                .map(|t| format!("Deep Research: {t}"))
                .unwrap_or_else(|| resource_id.to_string());
            let links = b_title
                .map(|t| {
                    vec![DependencyLink {
                        link_type: "Bundle".to_string(),
                        id: resource_id.to_string(),
                        label: t,
                    }]
                })
                .unwrap_or_default();

            Ok(DependencyReport {
                resource_type: "deep_research".to_string(),
                resource_id: resource_id.to_string(),
                title,
                links,
                warning: "Moving this Deep Research report to Trash keeps the parent bundle intact."
                    .to_string(),
            })
        }
        _ => Err(format!("Unsupported dependency resource type: {resource_type}")),
    }
}

pub async fn update_idea(
    pool: &SqlitePool,
    actor_id: &str,
    workspace_id: &str,
    idea_id: &str,
    text: &str,
) -> Result<MutationResponse, String> {
    let actor = authorize(pool, actor_id, AdminActionKind::Update, "idea", idea_id).await?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err("Idea text cannot be empty.".to_string());
    }
    let now = Utc::now().to_rfc3339();
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let res = sqlx::query(
        "UPDATE ideas SET text = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
    )
    .bind(trimmed)
    .bind(&now)
    .bind(idea_id)
    .bind(workspace_id)
    .execute(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    if res.rows_affected() == 0 {
        return Err("Idea not found.".to_string());
    }
    let audit = build_audit(
        &actor,
        "update",
        "idea",
        idea_id,
        &format!("Edited idea \"{}\"", trimmed.chars().take(48).collect::<String>()),
        "success",
        None,
    );
    insert_audit_tx(&mut tx, &audit).await?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(MutationResponse {
        state: load_bootstrap_state(pool).await?,
        audit,
        warning: None,
    })
}

pub async fn duplicate_idea(
    pool: &SqlitePool,
    actor_id: &str,
    workspace_id: &str,
    idea_id: &str,
) -> Result<MutationResponse, String> {
    let actor = authorize(pool, actor_id, AdminActionKind::Create, "idea", idea_id).await?;
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let row = sqlx::query(
        "SELECT text, author, priority, notes, feasibility_score, ai_reasoning, tags_json FROM ideas WHERE id = ? AND workspace_id = ?",
    )
    .bind(idea_id)
    .bind(workspace_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| e.to_string())?
    .ok_or_else(|| "Idea not found.".to_string())?;

    let new_id = format!("idea-{}", Uuid::new_v4());
    let now = Utc::now().to_rfc3339();
    let orig_text: String = row.get("text");
    let copy_text = format!("{orig_text} (Copy)");

    sqlx::query(
        "INSERT INTO ideas (id, workspace_id, text, author, created_at, updated_at, status, priority, notes, bundle_id, feasibility_score, ai_reasoning, tags_json)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL, ?, ?, ?)",
    )
    .bind(&new_id)
    .bind(workspace_id)
    .bind(&copy_text)
    .bind(row.get::<String, _>("author"))
    .bind(&now)
    .bind(&now)
    .bind(row.get::<Option<String>, _>("priority"))
    .bind(row.get::<Option<String>, _>("notes"))
    .bind(row.get::<f64, _>("feasibility_score"))
    .bind(row.get::<String, _>("ai_reasoning"))
    .bind(row.get::<String, _>("tags_json"))
    .execute(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;

    let audit = build_audit(
        &actor,
        "create",
        "idea",
        &new_id,
        &format!("Duplicated idea {idea_id}"),
        "success",
        None,
    );
    insert_audit_tx(&mut tx, &audit).await?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(MutationResponse {
        state: load_bootstrap_state(pool).await?,
        audit,
        warning: None,
    })
}

pub async fn update_bundle(
    pool: &SqlitePool,
    actor_id: &str,
    workspace_id: &str,
    bundle_id: &str,
    title: &str,
    summary: &str,
) -> Result<MutationResponse, String> {
    let actor = authorize(pool, actor_id, AdminActionKind::Update, "bundle", bundle_id).await?;
    let trimmed_title = title.trim();
    if trimmed_title.is_empty() {
        return Err("Bundle title cannot be empty.".to_string());
    }
    let today = Utc::now().format("%Y-%m-%d").to_string();
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let res = sqlx::query(
        "UPDATE bundles SET title = ?, summary = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
    )
    .bind(trimmed_title)
    .bind(summary.trim())
    .bind(&today)
    .bind(bundle_id)
    .bind(workspace_id)
    .execute(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;
    if res.rows_affected() == 0 {
        return Err("Bundle not found.".to_string());
    }
    let audit = build_audit(
        &actor,
        "update",
        "bundle",
        bundle_id,
        &format!("Updated bundle \"{trimmed_title}\""),
        "success",
        None,
    );
    insert_audit_tx(&mut tx, &audit).await?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(MutationResponse {
        state: load_bootstrap_state(pool).await?,
        audit,
        warning: None,
    })
}

pub async fn duplicate_bundle(
    pool: &SqlitePool,
    actor_id: &str,
    workspace_id: &str,
    bundle_id: &str,
) -> Result<MutationResponse, String> {
    let actor = authorize(pool, actor_id, AdminActionKind::Create, "bundle", bundle_id).await?;
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let row = sqlx::query(
        "SELECT title, summary, public_description, feasibility_score, effort, status, tags_json FROM bundles WHERE id = ? AND workspace_id = ?",
    )
    .bind(bundle_id)
    .bind(workspace_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| e.to_string())?
    .ok_or_else(|| "Bundle not found.".to_string())?;

    let new_id = format!("bnd-{}", Uuid::new_v4());
    let orig_title: String = row.get("title");
    let copy_title = format!("{orig_title} (Copy)");
    let today = Utc::now().format("%Y-%m-%d").to_string();

    sqlx::query(
        "INSERT INTO bundles (id, workspace_id, title, summary, public_description, feasibility_score, effort, status, archived, is_public, upvotes, has_upvoted, source_idea_ids_json, tags_json, blueprint_json, deep_research_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, '[]', ?, NULL, NULL, ?)",
    )
    .bind(&new_id)
    .bind(workspace_id)
    .bind(&copy_title)
    .bind(row.get::<String, _>("summary"))
    .bind(row.get::<String, _>("public_description"))
    .bind(row.get::<f64, _>("feasibility_score"))
    .bind(row.get::<String, _>("effort"))
    .bind(row.get::<String, _>("status"))
    .bind(row.get::<String, _>("tags_json"))
    .bind(&today)
    .execute(&mut *tx)
    .await
    .map_err(|e| e.to_string())?;

    let audit = build_audit(
        &actor,
        "create",
        "bundle",
        &new_id,
        &format!("Duplicated bundle \"{orig_title}\""),
        "success",
        None,
    );
    insert_audit_tx(&mut tx, &audit).await?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(MutationResponse {
        state: load_bootstrap_state(pool).await?,
        audit,
        warning: None,
    })
}

pub async fn archive_bundle(
    pool: &SqlitePool,
    actor_id: &str,
    workspace_id: &str,
    bundle_id: &str,
    archived: bool,
) -> Result<MutationResponse, String> {
    let actor = authorize(pool, actor_id, AdminActionKind::Archive, "bundle", bundle_id).await?;
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let title: String =
        sqlx::query_scalar("SELECT title FROM bundles WHERE id = ? AND workspace_id = ?")
            .bind(bundle_id)
            .bind(workspace_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Bundle not found.".to_string())?;

    sqlx::query("UPDATE bundles SET archived = ? WHERE id = ? AND workspace_id = ?")
        .bind(if archived { 1 } else { 0 })
        .bind(bundle_id)
        .bind(workspace_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

    let audit = build_audit(
        &actor,
        if archived { "archive" } else { "restore" },
        "bundle",
        bundle_id,
        &format!(
            "{} bundle \"{title}\"",
            if archived { "Archived" } else { "Unarchived" }
        ),
        "success",
        None,
    );
    insert_audit_tx(&mut tx, &audit).await?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(MutationResponse {
        state: load_bootstrap_state(pool).await?,
        audit,
        warning: None,
    })
}

/// Transactional soft-delete into `trash_records`.
/// Deleting a bundle NEVER deletes its contained ideas — they are unlinked and set to `pending`.
pub async fn delete_resource(
    pool: &SqlitePool,
    actor_id: &str,
    resource_type: &str,
    workspace_id: &str,
    resource_id: &str,
    reason: Option<String>,
) -> Result<MutationResponse, String> {
    let actor = authorize(
        pool,
        actor_id,
        AdminActionKind::SoftDelete,
        resource_type,
        resource_id,
    )
    .await?;

    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let ws_name: String = sqlx::query_scalar("SELECT name FROM workspaces WHERE id = ?")
        .bind(workspace_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Workspace not found.".to_string())?;

    let now = Utc::now().to_rfc3339();
    let trash_id = format!("tr-{}", Uuid::new_v4());

    let audit = match resource_type {
        "bundle" => {
            let b_row = sqlx::query(
                "SELECT id, title, summary, public_description, feasibility_score, effort, status, archived, is_public, upvotes, has_upvoted, source_idea_ids_json, tags_json, blueprint_json, deep_research_json, updated_at
                 FROM bundles WHERE id = ? AND workspace_id = ?",
            )
            .bind(resource_id)
            .bind(workspace_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Bundle not found.".to_string())?;

            let source_ids_raw: String = b_row.get("source_idea_ids_json");
            let tags_raw: String = b_row.get("tags_json");
            let bp_raw: Option<String> = b_row.get("blueprint_json");
            let dr_raw: Option<String> = b_row.get("deep_research_json");

            let bundle = FeatureBundle {
                id: b_row.get("id"),
                title: b_row.get("title"),
                summary: b_row.get("summary"),
                public_description: b_row.get("public_description"),
                feasibility_score: b_row.get("feasibility_score"),
                effort: b_row.get("effort"),
                status: b_row.get("status"),
                archived: b_row.get::<i64, _>("archived") != 0,
                is_public: b_row.get::<i64, _>("is_public") != 0,
                upvotes: b_row.get("upvotes"),
                has_upvoted: if b_row.get::<i64, _>("has_upvoted") != 0 {
                    Some(true)
                } else {
                    None
                },
                source_idea_ids: serde_json::from_str(&source_ids_raw).unwrap_or_default(),
                tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                blueprint: bp_raw.and_then(|s| serde_json::from_str(&s).ok()),
                deep_research: dr_raw.and_then(|s| serde_json::from_str(&s).ok()),
                updated_at: b_row.get("updated_at"),
            };

            let linked_rows = sqlx::query(
                "SELECT id FROM ideas WHERE workspace_id = ? AND bundle_id = ?",
            )
            .bind(workspace_id)
            .bind(resource_id)
            .fetch_all(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;

            let mut linked_set: HashSet<String> = linked_rows
                .into_iter()
                .map(|r| r.get::<String, _>("id"))
                .collect();
            for sid in &bundle.source_idea_ids {
                linked_set.insert(sid.clone());
            }
            let linked_vec: Vec<String> = linked_set.into_iter().collect();

            // Unlink contained ideas safely -> set bundle_id = NULL, status = 'pending' (if 'bundled')
            sqlx::query(
                "UPDATE ideas SET bundle_id = NULL, status = CASE WHEN status = 'bundled' THEN 'pending' ELSE status END, updated_at = ?
                 WHERE workspace_id = ? AND bundle_id = ?",
            )
            .bind(&now)
            .bind(workspace_id)
            .bind(resource_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;

            sqlx::query("DELETE FROM bundles WHERE id = ? AND workspace_id = ?")
                .bind(resource_id)
                .bind(workspace_id)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;

            let snapshot_json = serde_json::to_string(&bundle).map_err(|e| e.to_string())?;
            let rels_json = serde_json::to_string(&linked_vec).map_err(|e| e.to_string())?;

            sqlx::query(
                "INSERT INTO trash_records (id, resource_type, resource_id, workspace_id, workspace_name, title, deleted_by, deleted_at, reason, snapshot_json, relationships_json)
                 VALUES (?, 'bundle', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&trash_id)
            .bind(&bundle.id)
            .bind(workspace_id)
            .bind(&ws_name)
            .bind(&bundle.title)
            .bind(&actor.name)
            .bind(&now)
            .bind(&reason)
            .bind(&snapshot_json)
            .bind(&rels_json)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;

            build_audit(
                &actor,
                "delete",
                "bundle",
                &bundle.id,
                &format!(
                    "Moved bundle \"{}\" to Trash (unlinked {} idea(s) safely)",
                    bundle.title,
                    linked_vec.len()
                ),
                "success",
                reason,
            )
        }
        "idea" => {
            let row = sqlx::query(
                "SELECT id, text, author, created_at, updated_at, status, priority, notes, bundle_id, feasibility_score, ai_reasoning, tags_json
                 FROM ideas WHERE id = ? AND workspace_id = ?",
            )
            .bind(resource_id)
            .bind(workspace_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Idea not found.".to_string())?;

            let tags_raw: String = row.get("tags_json");
            let idea = RawIdea {
                id: row.get("id"),
                text: row.get("text"),
                author: row.get("author"),
                created_at: row.get("created_at"),
                updated_at: row.get("updated_at"),
                status: row.get("status"),
                priority: row.get("priority"),
                notes: row.get("notes"),
                bundle_id: row.get("bundle_id"),
                feasibility_score: row.get("feasibility_score"),
                ai_reasoning: row.get("ai_reasoning"),
                tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
            };

            // Remove idea from parent bundle's source_idea_ids_json if linked
            if let Some(ref bid) = idea.bundle_id {
                if let Some(raw_ids) = sqlx::query_scalar::<_, String>(
                    "SELECT source_idea_ids_json FROM bundles WHERE id = ? AND workspace_id = ?",
                )
                .bind(bid)
                .bind(workspace_id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| e.to_string())?
                {
                    let mut ids: Vec<String> = serde_json::from_str(&raw_ids).unwrap_or_default();
                    ids.retain(|id| id != resource_id);
                    let updated_ids = serde_json::to_string(&ids).map_err(|e| e.to_string())?;
                    sqlx::query("UPDATE bundles SET source_idea_ids_json = ? WHERE id = ?")
                        .bind(&updated_ids)
                        .bind(bid)
                        .execute(&mut *tx)
                        .await
                        .map_err(|e| e.to_string())?;
                }
            }

            sqlx::query("DELETE FROM ideas WHERE id = ? AND workspace_id = ?")
                .bind(resource_id)
                .bind(workspace_id)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;

            let rels: Vec<String> = idea.bundle_id.iter().cloned().collect();
            let snapshot_json = serde_json::to_string(&idea).map_err(|e| e.to_string())?;
            let rels_json = serde_json::to_string(&rels).map_err(|e| e.to_string())?;
            let title: String = idea.text.chars().take(80).collect();

            sqlx::query(
                "INSERT INTO trash_records (id, resource_type, resource_id, workspace_id, workspace_name, title, deleted_by, deleted_at, reason, snapshot_json, relationships_json)
                 VALUES (?, 'idea', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&trash_id)
            .bind(&idea.id)
            .bind(workspace_id)
            .bind(&ws_name)
            .bind(&title)
            .bind(&actor.name)
            .bind(&now)
            .bind(&reason)
            .bind(&snapshot_json)
            .bind(&rels_json)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;

            build_audit(
                &actor,
                "delete",
                "idea",
                &idea.id,
                &format!("Moved idea \"{}\" to Trash", idea.text.chars().take(48).collect::<String>()),
                "success",
                reason,
            )
        }
        "deep_research" => {
            let row = sqlx::query(
                "SELECT title, deep_research_json FROM bundles WHERE id = ? AND workspace_id = ?",
            )
            .bind(resource_id)
            .bind(workspace_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Bundle not found.".to_string())?;

            let b_title: String = row.get("title");
            let dr_json: String = row
                .get::<Option<String>, _>("deep_research_json")
                .ok_or_else(|| "Bundle has no Deep Research report to delete.".to_string())?;

            sqlx::query("UPDATE bundles SET deep_research_json = NULL WHERE id = ? AND workspace_id = ?")
                .bind(resource_id)
                .bind(workspace_id)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;

            let rels_json = serde_json::to_string(&vec![resource_id]).map_err(|e| e.to_string())?;
            sqlx::query(
                "INSERT INTO trash_records (id, resource_type, resource_id, workspace_id, workspace_name, title, deleted_by, deleted_at, reason, snapshot_json, relationships_json)
                 VALUES (?, 'deep_research', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&trash_id)
            .bind(resource_id)
            .bind(workspace_id)
            .bind(&ws_name)
            .bind(format!("Deep Research: {b_title}"))
            .bind(&actor.name)
            .bind(&now)
            .bind(&reason)
            .bind(&dr_json)
            .bind(&rels_json)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;

            build_audit(
                &actor,
                "delete",
                "deep_research",
                resource_id,
                &format!("Deleted Deep Research for \"{b_title}\""),
                "success",
                reason,
            )
        }
        other => return Err(format!("Unsupported resource type for deletion: {other}")),
    };

    insert_audit_tx(&mut tx, &audit).await?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(MutationResponse {
        state: load_bootstrap_state(pool).await?,
        audit,
        warning: None,
    })
}

pub async fn restore_resource(
    pool: &SqlitePool,
    actor_id: &str,
    trash_id: &str,
) -> Result<MutationResponse, String> {
    let actor = authorize(pool, actor_id, AdminActionKind::Restore, "trash", trash_id).await?;
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;

    let row = sqlx::query(
        "SELECT id, resource_type, resource_id, workspace_id, workspace_name, title, snapshot_json, relationships_json FROM trash_records WHERE id = ?",
    )
    .bind(trash_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| e.to_string())?
    .ok_or_else(|| "Trash item not found.".to_string())?;

    let resource_type: String = row.get("resource_type");
    let resource_id: String = row.get("resource_id");
    let workspace_id: String = row.get("workspace_id");
    let workspace_name: String = row.get("workspace_name");
    let title: String = row.get("title");
    let snapshot_json: String = row.get("snapshot_json");
    let relationships_json: String = row.get("relationships_json");
    let relationships: Vec<String> = serde_json::from_str(&relationships_json).unwrap_or_default();

    let ws_exists: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM workspaces WHERE id = ?")
        .bind(&workspace_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    if ws_exists == 0 {
        return Err(format!(
            "Cannot restore {resource_type} \"{title}\": parent workspace \"{workspace_name}\" no longer exists."
        ));
    }

    let mut warning: Option<String> = None;

    match resource_type.as_str() {
        "idea" => {
            let idea: RawIdea =
                serde_json::from_str(&snapshot_json).map_err(|e| format!("Corrupt snapshot: {e}"))?;
            let parent_exists = if let Some(ref bid) = idea.bundle_id {
                let c: i64 = sqlx::query_scalar(
                    "SELECT COUNT(*) FROM bundles WHERE id = ? AND workspace_id = ?",
                )
                .bind(bid)
                .bind(&workspace_id)
                .fetch_one(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
                c > 0
            } else {
                false
            };

            let (restored_bundle_id, restored_status) = if parent_exists {
                (idea.bundle_id.clone(), idea.status.clone())
            } else {
                if idea.bundle_id.is_some() {
                    warning = Some("Original bundle was deleted; idea restored as pending.".to_string());
                }
                let st = if idea.status == "bundled" {
                    "pending".to_string()
                } else {
                    idea.status.clone()
                };
                (None, st)
            };

            let tags_json = serde_json::to_string(&idea.tags).map_err(|e| e.to_string())?;
            sqlx::query(
                "INSERT OR REPLACE INTO ideas (id, workspace_id, text, author, created_at, updated_at, status, priority, notes, bundle_id, feasibility_score, ai_reasoning, tags_json)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&idea.id)
            .bind(&workspace_id)
            .bind(&idea.text)
            .bind(&idea.author)
            .bind(&idea.created_at)
            .bind(Utc::now().to_rfc3339())
            .bind(&restored_status)
            .bind(&idea.priority)
            .bind(&idea.notes)
            .bind(&restored_bundle_id)
            .bind(idea.feasibility_score)
            .bind(&idea.ai_reasoning)
            .bind(&tags_json)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;

            if let Some(ref bid) = restored_bundle_id {
                if let Some(raw_ids) = sqlx::query_scalar::<_, String>(
                    "SELECT source_idea_ids_json FROM bundles WHERE id = ?",
                )
                .bind(bid)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| e.to_string())?
                {
                    let mut ids: Vec<String> = serde_json::from_str(&raw_ids).unwrap_or_default();
                    if !ids.contains(&idea.id) {
                        ids.push(idea.id.clone());
                    }
                    let next_ids = serde_json::to_string(&ids).map_err(|e| e.to_string())?;
                    sqlx::query("UPDATE bundles SET source_idea_ids_json = ? WHERE id = ?")
                        .bind(&next_ids)
                        .bind(bid)
                        .execute(&mut *tx)
                        .await
                        .map_err(|e| e.to_string())?;
                }
            }
        }
        "bundle" => {
            let bundle: FeatureBundle =
                serde_json::from_str(&snapshot_json).map_err(|e| format!("Corrupt snapshot: {e}"))?;

            // Reattach only ideas that still exist and are not already bound to another bundle
            let mut reattachable = Vec::new();
            for iid in &relationships {
                let existing_bid: Option<Option<String>> = sqlx::query_scalar(
                    "SELECT bundle_id FROM ideas WHERE id = ? AND workspace_id = ?",
                )
                .bind(iid)
                .bind(&workspace_id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
                if let Some(None) = existing_bid {
                    reattachable.push(iid.clone());
                }
            }

            let source_ids_json =
                serde_json::to_string(&reattachable).map_err(|e| e.to_string())?;
            let tags_json = serde_json::to_string(&bundle.tags).map_err(|e| e.to_string())?;
            let bp_json = bundle
                .blueprint
                .as_ref()
                .map(serde_json::to_string)
                .transpose()
                .map_err(|e| e.to_string())?;
            let dr_json = bundle
                .deep_research
                .as_ref()
                .map(serde_json::to_string)
                .transpose()
                .map_err(|e| e.to_string())?;

            sqlx::query(
                "INSERT OR REPLACE INTO bundles (id, workspace_id, title, summary, public_description, feasibility_score, effort, status, archived, is_public, upvotes, has_upvoted, source_idea_ids_json, tags_json, blueprint_json, deep_research_json, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&bundle.id)
            .bind(&workspace_id)
            .bind(&bundle.title)
            .bind(&bundle.summary)
            .bind(&bundle.public_description)
            .bind(bundle.feasibility_score)
            .bind(&bundle.effort)
            .bind(&bundle.status)
            .bind(if bundle.archived { 1 } else { 0 })
            .bind(if bundle.is_public { 1 } else { 0 })
            .bind(bundle.upvotes)
            .bind(if bundle.has_upvoted.unwrap_or(false) { 1 } else { 0 })
            .bind(&source_ids_json)
            .bind(&tags_json)
            .bind(&bp_json)
            .bind(&dr_json)
            .bind(&bundle.updated_at)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;

            for iid in &reattachable {
                sqlx::query(
                    "UPDATE ideas SET bundle_id = ?, status = 'bundled' WHERE id = ? AND workspace_id = ?",
                )
                .bind(&bundle.id)
                .bind(iid)
                .bind(&workspace_id)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
            }
        }
        "deep_research" => {
            let bundle_exists: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM bundles WHERE id = ? AND workspace_id = ?",
            )
            .bind(&resource_id)
            .bind(&workspace_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
            if bundle_exists == 0 {
                return Err(
                    "Cannot restore Deep Research: parent bundle no longer exists.".to_string(),
                );
            }
            sqlx::query(
                "UPDATE bundles SET deep_research_json = ? WHERE id = ? AND workspace_id = ?",
            )
            .bind(&snapshot_json)
            .bind(&resource_id)
            .bind(&workspace_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
        }
        other => return Err(format!("Unsupported trash resource type: {other}")),
    }

    sqlx::query("DELETE FROM trash_records WHERE id = ?")
        .bind(trash_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

    let audit = build_audit(
        &actor,
        "restore",
        &resource_type,
        &resource_id,
        &format!("Restored {resource_type} \"{title}\" from Trash"),
        "success",
        None,
    );
    insert_audit_tx(&mut tx, &audit).await?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(MutationResponse {
        state: load_bootstrap_state(pool).await?,
        audit,
        warning,
    })
}

pub async fn purge_trash_item(
    pool: &SqlitePool,
    actor_id: &str,
    trash_id: &str,
) -> Result<MutationResponse, String> {
    let actor = authorize(
        pool,
        actor_id,
        AdminActionKind::PermanentDelete,
        "trash",
        trash_id,
    )
    .await?;
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let res = sqlx::query("DELETE FROM trash_records WHERE id = ?")
        .bind(trash_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    if res.rows_affected() == 0 {
        return Err("Trash item not found.".to_string());
    }
    let audit = build_audit(
        &actor,
        "permanent_delete",
        "trash",
        trash_id,
        "Permanently deleted item from Trash",
        "success",
        None,
    );
    insert_audit_tx(&mut tx, &audit).await?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(MutationResponse {
        state: load_bootstrap_state(pool).await?,
        audit,
        warning: None,
    })
}

pub async fn empty_trash(
    pool: &SqlitePool,
    actor_id: &str,
) -> Result<MutationResponse, String> {
    let actor = authorize(pool, actor_id, AdminActionKind::PermanentDelete, "trash", "all").await?;
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let res = sqlx::query("DELETE FROM trash_records")
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;
    let audit = build_audit(
        &actor,
        "permanent_delete",
        "trash",
        "all",
        &format!("Emptied Trash ({} record(s) permanently deleted)", res.rows_affected()),
        "success",
        None,
    );
    insert_audit_tx(&mut tx, &audit).await?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(MutationResponse {
        state: load_bootstrap_state(pool).await?,
        audit,
        warning: None,
    })
}

pub async fn bulk_idea_operation(
    pool: &SqlitePool,
    actor_id: &str,
    targets: &[BulkIdeaTarget],
    action: &str,
    payload: BulkIdeaPayload,
) -> Result<BulkOperationResponse, String> {
    let perm = match action {
        "delete" => AdminActionKind::SoftDelete,
        "archive" => AdminActionKind::Archive,
        _ => AdminActionKind::Update,
    };
    let actor = authorize(
        pool,
        actor_id,
        perm,
        "idea",
        &format!("{}-items", targets.len()),
    )
    .await?;

    let mut succeeded = 0usize;
    let mut skipped = 0usize;
    let mut failed = 0usize;
    let mut errors = Vec::new();
    let now = Utc::now().to_rfc3339();

    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;

    for target in targets {
        let row = sqlx::query(
            "SELECT id, text, author, created_at, updated_at, status, priority, notes, bundle_id, feasibility_score, ai_reasoning, tags_json
             FROM ideas WHERE id = ? AND workspace_id = ?",
        )
        .bind(&target.idea_id)
        .bind(&target.workspace_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

        let Some(row) = row else {
            failed += 1;
            errors.push(format!(
                "Idea {} not found in workspace {}.",
                target.idea_id, target.workspace_id
            ));
            continue;
        };

        let status: String = row.get("status");
        let tags_raw: String = row.get("tags_json");
        let mut tags: Vec<String> = serde_json::from_str(&tags_raw).unwrap_or_default();

        match action {
            "archive" => {
                if status == "archived" {
                    skipped += 1;
                    continue;
                }
                sqlx::query("UPDATE ideas SET status = 'archived', updated_at = ? WHERE id = ?")
                    .bind(&now)
                    .bind(&target.idea_id)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| e.to_string())?;
                succeeded += 1;
            }
            "restore_pending" => {
                if status == "pending" {
                    skipped += 1;
                    continue;
                }
                sqlx::query(
                    "UPDATE ideas SET status = 'pending', bundle_id = NULL, updated_at = ? WHERE id = ?",
                )
                .bind(&now)
                .bind(&target.idea_id)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
                succeeded += 1;
            }
            "add_tag" => {
                let clean = payload
                    .tag
                    .as_deref()
                    .unwrap_or("")
                    .trim()
                    .trim_start_matches('#')
                    .to_lowercase();
                if clean.is_empty() {
                    failed += 1;
                    errors.push("Tag cannot be empty.".to_string());
                    continue;
                }
                if tags.contains(&clean) {
                    skipped += 1;
                    continue;
                }
                tags.push(clean);
                let next_tags = serde_json::to_string(&tags).map_err(|e| e.to_string())?;
                sqlx::query("UPDATE ideas SET tags_json = ?, updated_at = ? WHERE id = ?")
                    .bind(&next_tags)
                    .bind(&now)
                    .bind(&target.idea_id)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| e.to_string())?;
                succeeded += 1;
            }
            "move_bundle" => {
                let Some(ref target_bid) = payload.target_bundle_id else {
                    failed += 1;
                    errors.push("Missing targetBundleId.".to_string());
                    continue;
                };
                let target_exists: i64 = sqlx::query_scalar(
                    "SELECT COUNT(*) FROM bundles WHERE id = ? AND workspace_id = ?",
                )
                .bind(target_bid)
                .bind(&target.workspace_id)
                .fetch_one(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;
                if target_exists == 0 {
                    failed += 1;
                    errors.push(format!(
                        "Target bundle {target_bid} not found in workspace {}.",
                        target.workspace_id
                    ));
                    continue;
                }

                // Remove from old bundle source_idea_ids_json if present
                let old_bid: Option<String> = row.get("bundle_id");
                if let Some(ref obid) = old_bid {
                    if obid != target_bid {
                        if let Some(raw_ids) = sqlx::query_scalar::<_, String>(
                            "SELECT source_idea_ids_json FROM bundles WHERE id = ?",
                        )
                        .bind(obid)
                        .fetch_optional(&mut *tx)
                        .await
                        .map_err(|e| e.to_string())?
                        {
                            let mut ids: Vec<String> =
                                serde_json::from_str(&raw_ids).unwrap_or_default();
                            ids.retain(|x| x != &target.idea_id);
                            let next = serde_json::to_string(&ids).map_err(|e| e.to_string())?;
                            sqlx::query("UPDATE bundles SET source_idea_ids_json = ? WHERE id = ?")
                                .bind(&next)
                                .bind(obid)
                                .execute(&mut *tx)
                                .await
                                .map_err(|e| e.to_string())?;
                        }
                    }
                }

                sqlx::query(
                    "UPDATE ideas SET bundle_id = ?, status = 'bundled', updated_at = ? WHERE id = ?",
                )
                .bind(target_bid)
                .bind(&now)
                .bind(&target.idea_id)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;

                if let Some(raw_ids) = sqlx::query_scalar::<_, String>(
                    "SELECT source_idea_ids_json FROM bundles WHERE id = ?",
                )
                .bind(target_bid)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| e.to_string())?
                {
                    let mut ids: Vec<String> = serde_json::from_str(&raw_ids).unwrap_or_default();
                    if !ids.contains(&target.idea_id) {
                        ids.push(target.idea_id.clone());
                    }
                    let next = serde_json::to_string(&ids).map_err(|e| e.to_string())?;
                    sqlx::query("UPDATE bundles SET source_idea_ids_json = ? WHERE id = ?")
                        .bind(&next)
                        .bind(target_bid)
                        .execute(&mut *tx)
                        .await
                        .map_err(|e| e.to_string())?;
                }
                succeeded += 1;
            }
            "delete" => {
                let ws_name: String =
                    sqlx::query_scalar("SELECT name FROM workspaces WHERE id = ?")
                        .bind(&target.workspace_id)
                        .fetch_optional(&mut *tx)
                        .await
                        .map_err(|e| e.to_string())?
                        .unwrap_or_else(|| target.workspace_id.clone());

                let idea = RawIdea {
                    id: row.get("id"),
                    text: row.get("text"),
                    author: row.get("author"),
                    created_at: row.get("created_at"),
                    updated_at: row.get("updated_at"),
                    status,
                    priority: row.get("priority"),
                    notes: row.get("notes"),
                    bundle_id: row.get("bundle_id"),
                    feasibility_score: row.get("feasibility_score"),
                    ai_reasoning: row.get("ai_reasoning"),
                    tags,
                };

                if let Some(ref bid) = idea.bundle_id {
                    if let Some(raw_ids) = sqlx::query_scalar::<_, String>(
                        "SELECT source_idea_ids_json FROM bundles WHERE id = ?",
                    )
                    .bind(bid)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(|e| e.to_string())?
                    {
                        let mut ids: Vec<String> =
                            serde_json::from_str(&raw_ids).unwrap_or_default();
                        ids.retain(|x| x != &idea.id);
                        let next = serde_json::to_string(&ids).map_err(|e| e.to_string())?;
                        sqlx::query("UPDATE bundles SET source_idea_ids_json = ? WHERE id = ?")
                            .bind(&next)
                            .bind(bid)
                            .execute(&mut *tx)
                            .await
                            .map_err(|e| e.to_string())?;
                    }
                }

                sqlx::query("DELETE FROM ideas WHERE id = ? AND workspace_id = ?")
                    .bind(&idea.id)
                    .bind(&target.workspace_id)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| e.to_string())?;

                let rels: Vec<String> = idea.bundle_id.iter().cloned().collect();
                let snapshot_json = serde_json::to_string(&idea).map_err(|e| e.to_string())?;
                let rels_json = serde_json::to_string(&rels).map_err(|e| e.to_string())?;
                let title: String = idea.text.chars().take(80).collect();

                sqlx::query(
                    "INSERT INTO trash_records (id, resource_type, resource_id, workspace_id, workspace_name, title, deleted_by, deleted_at, reason, snapshot_json, relationships_json)
                     VALUES (?, 'idea', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                )
                .bind(format!("tr-{}", Uuid::new_v4()))
                .bind(&idea.id)
                .bind(&target.workspace_id)
                .bind(&ws_name)
                .bind(&title)
                .bind(&actor.name)
                .bind(&now)
                .bind(&payload.reason)
                .bind(&snapshot_json)
                .bind(&rels_json)
                .execute(&mut *tx)
                .await
                .map_err(|e| e.to_string())?;

                succeeded += 1;
            }
            other => {
                failed += 1;
                errors.push(format!("Unsupported bulk action: {other}"));
            }
        }
    }

    let result_status = if failed > 0 && succeeded == 0 {
        "failed"
    } else if failed > 0 {
        "partial"
    } else {
        "success"
    };

    let audit = build_audit(
        &actor,
        "bulk",
        "idea",
        &format!("{}-items", targets.len()),
        &format!("Bulk \"{action}\": {succeeded} succeeded, {skipped} skipped, {failed} failed"),
        result_status,
        payload.reason,
    );
    insert_audit_tx(&mut tx, &audit).await?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(BulkOperationResponse {
        succeeded,
        skipped,
        failed,
        errors,
        audit,
        state: load_bootstrap_state(pool).await?,
    })
}

pub async fn set_active_actor(
    pool: &SqlitePool,
    member_id: &str,
) -> Result<AdminBootstrapState, String> {
    let _ = resolve_actor(pool, member_id).await?;
    let now = Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO app_settings (key, value, updated_at) VALUES ('active_actor_id', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    )
    .bind(member_id)
    .bind(&now)
    .execute(pool)
    .await
    .map_err(|e| e.to_string())?;
    load_bootstrap_state(pool).await
}

pub async fn update_member_role(
    pool: &SqlitePool,
    actor_id: &str,
    target_id: &str,
    new_role: AdminRole,
) -> Result<MutationResponse, String> {
    let actor = authorize(
        pool,
        actor_id,
        AdminActionKind::ManageMembers,
        "member",
        target_id,
    )
    .await?;

    let target = resolve_actor(pool, target_id).await?;
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let owner_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM admin_members WHERE role = 'owner'")
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;

    if target.role == AdminRole::Owner && new_role != AdminRole::Owner && owner_count <= 1 {
        return Err("Cannot demote the final Owner. Assign another Owner first.".to_string());
    }

    sqlx::query("UPDATE admin_members SET role = ? WHERE id = ?")
        .bind(new_role.as_str())
        .bind(target_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

    let audit = build_audit(
        &actor,
        "permission_change",
        "member",
        target_id,
        &format!(
            "Changed role of {} from {} to {}",
            target.name,
            target.role.as_str(),
            new_role.as_str()
        ),
        "success",
        None,
    );
    insert_audit_tx(&mut tx, &audit).await?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(MutationResponse {
        state: load_bootstrap_state(pool).await?,
        audit,
        warning: None,
    })
}

pub async fn remove_member(
    pool: &SqlitePool,
    actor_id: &str,
    target_id: &str,
) -> Result<MutationResponse, String> {
    let actor = authorize(
        pool,
        actor_id,
        AdminActionKind::ManageMembers,
        "member",
        target_id,
    )
    .await?;

    let target = resolve_actor(pool, target_id).await?;
    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    let owner_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM admin_members WHERE role = 'owner'")
            .fetch_one(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;

    if target.role == AdminRole::Owner && owner_count <= 1 {
        return Err("Cannot remove the final Owner.".to_string());
    }

    sqlx::query("DELETE FROM admin_members WHERE id = ?")
        .bind(target_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

    let audit = build_audit(
        &actor,
        "permission_change",
        "member",
        target_id,
        &format!("Removed member {}", target.name),
        "success",
        None,
    );
    insert_audit_tx(&mut tx, &audit).await?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(MutationResponse {
        state: load_bootstrap_state(pool).await?,
        audit,
        warning: None,
    })
}

pub async fn export_resources(
    pool: &SqlitePool,
    actor_id: &str,
    format: &str,
) -> Result<String, String> {
    let actor = authorize(pool, actor_id, AdminActionKind::ImportExport, "export", format).await?;
    let workspaces = load_workspaces(pool).await?;

    let payload = match format {
        "json" => serde_json::to_string_pretty(&json!({
            "exportedAt": Utc::now().to_rfc3339(),
            "format": "bundleforge-v1",
            "workspaces": workspaces,
        }))
        .map_err(|e| e.to_string())?,
        "csv" => {
            let esc = |v: &str| format!("\"{}\"", v.replace('"', "\"\""));
            let mut rows = vec![
                "workspace,id,status,priority,author,feasibility,bundleId,tags,text,createdAt"
                    .to_string(),
            ];
            for ws in &workspaces {
                for idea in &ws.ideas {
                    rows.push(format!(
                        "{},{},{},{},{},{},{},{},{},{}",
                        esc(&ws.name),
                        esc(&idea.id),
                        esc(&idea.status),
                        esc(idea.priority.as_deref().unwrap_or("medium")),
                        esc(&idea.author),
                        esc(&idea.feasibility_score.to_string()),
                        esc(idea.bundle_id.as_deref().unwrap_or("")),
                        esc(&idea.tags.join(";")),
                        esc(&idea.text),
                        esc(&idea.created_at),
                    ));
                }
            }
            rows.join("\n")
        }
        other => return Err(format!("Unsupported export format: {other}")),
    };

    let audit = build_audit(
        &actor,
        "export",
        "workspace",
        "all",
        &format!("Exported {} workspace(s) as {format}", workspaces.len()),
        "success",
        None,
    );
    let _ = insert_audit_pool(pool, &audit).await;

    Ok(payload)
}

pub async fn preview_import(
    pool: &SqlitePool,
    actor_id: &str,
    raw_json: &str,
) -> Result<ImportPreview, String> {
    authorize(pool, actor_id, AdminActionKind::ImportExport, "import", "preview").await?;
    let existing = load_workspaces(pool).await?;
    parse_and_validate_import(raw_json, &existing).map(|(preview, _)| preview)
}

pub async fn import_resources(
    pool: &SqlitePool,
    actor_id: &str,
    raw_json: &str,
    overwrite_existing: bool,
) -> Result<MutationResponse, String> {
    let actor = authorize(pool, actor_id, AdminActionKind::ImportExport, "import", "commit").await?;
    let existing = load_workspaces(pool).await?;
    let (preview, parsed) = parse_and_validate_import(raw_json, &existing)?;
    if !preview.valid {
        return Err(preview.errors.join("; "));
    }
    if !overwrite_existing && !preview.duplicate_workspace_ids.is_empty() {
        return Err(format!(
            "Import blocked: duplicate workspace ID(s) detected ({}). Enable overwrite_existing explicitly to replace.",
            preview.duplicate_workspace_ids.join(", ")
        ));
    }

    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    for ws in &parsed {
        upsert_workspace_tree(&mut tx, ws).await?;
    }
    let audit = build_audit(
        &actor,
        "import",
        "workspace",
        &format!("{}-workspaces", parsed.len()),
        &format!(
            "Imported {} workspace(s), {} idea(s), {} bundle(s)",
            preview.workspace_count, preview.idea_count, preview.bundle_count
        ),
        "success",
        None,
    );
    insert_audit_tx(&mut tx, &audit).await?;
    tx.commit().await.map_err(|e| e.to_string())?;

    Ok(MutationResponse {
        state: load_bootstrap_state(pool).await?,
        audit,
        warning: None,
    })
}

fn parse_and_validate_import(
    raw_json: &str,
    existing: &[Workspace],
) -> Result<(ImportPreview, Vec<Workspace>), String> {
    let val: Value = match serde_json::from_str(raw_json) {
        Ok(v) => v,
        Err(e) => {
            return Ok((
                ImportPreview {
                    valid: false,
                    workspace_count: 0,
                    idea_count: 0,
                    bundle_count: 0,
                    duplicate_workspace_ids: vec![],
                    duplicate_idea_ids: vec![],
                    errors: vec![format!("Invalid JSON syntax: {e}")],
                },
                vec![],
            ));
        }
    };

    let ws_val = if val.is_array() {
        val
    } else if let Some(arr) = val.get("workspaces").filter(|v| v.is_array()) {
        arr.clone()
    } else {
        return Ok((
            ImportPreview {
                valid: false,
                workspace_count: 0,
                idea_count: 0,
                bundle_count: 0,
                duplicate_workspace_ids: vec![],
                duplicate_idea_ids: vec![],
                errors: vec![
                    "JSON must be an array of workspaces or an object with a \"workspaces\" array."
                        .to_string(),
                ],
            },
            vec![],
        ));
    };

    let parsed: Vec<Workspace> = match serde_json::from_value(ws_val) {
        Ok(list) => list,
        Err(e) => {
            return Ok((
                ImportPreview {
                    valid: false,
                    workspace_count: 0,
                    idea_count: 0,
                    bundle_count: 0,
                    duplicate_workspace_ids: vec![],
                    duplicate_idea_ids: vec![],
                    errors: vec![format!("Workspace schema validation failed: {e}")],
                },
                vec![],
            ));
        }
    };

    let existing_ws_ids: HashSet<&str> = existing.iter().map(|w| w.id.as_str()).collect();
    let existing_idea_ids: HashSet<&str> = existing
        .iter()
        .flat_map(|w| w.ideas.iter().map(|i| i.id.as_str()))
        .collect();

    let mut dup_ws = Vec::new();
    let mut dup_ideas = Vec::new();
    let mut idea_count = 0usize;
    let mut bundle_count = 0usize;

    for ws in &parsed {
        if existing_ws_ids.contains(ws.id.as_str()) {
            dup_ws.push(ws.id.clone());
        }
        idea_count += ws.ideas.len();
        bundle_count += ws.bundles.len();
        for idea in &ws.ideas {
            if existing_idea_ids.contains(idea.id.as_str()) {
                dup_ideas.push(idea.id.clone());
            }
        }
    }

    let valid = !parsed.is_empty();
    let errors = if valid {
        vec![]
    } else {
        vec!["No workspaces found in import payload.".to_string()]
    };

    Ok((
        ImportPreview {
            valid,
            workspace_count: parsed.len(),
            idea_count,
            bundle_count,
            duplicate_workspace_ids: dup_ws,
            duplicate_idea_ids: dup_ideas,
            errors,
        },
        parsed,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_memory_pool;

    fn sample_workspace(idea_count: usize) -> Workspace {
        let mut ideas = Vec::with_capacity(idea_count);
        let mut source_ids = Vec::with_capacity(idea_count);
        for idx in 0..idea_count {
            let id = format!("i-{idx}");
            source_ids.push(id.clone());
            ideas.push(RawIdea {
                id,
                text: format!("Research idea #{idx}"),
                author: "Tester".to_string(),
                created_at: "2026-01-01T00:00:00Z".to_string(),
                updated_at: None,
                status: "bundled".to_string(),
                priority: Some("medium".to_string()),
                notes: None,
                bundle_id: Some("b-1".to_string()),
                feasibility_score: 9.4,
                ai_reasoning: "Strong fit".to_string(),
                tags: vec!["core".to_string()],
            });
        }
        Workspace {
            id: "ws-test".to_string(),
            name: "Test Workspace".to_string(),
            tagline: "Tagline".to_string(),
            domain: "test.local".to_string(),
            accent_color: "emerald".to_string(),
            tech_stack: vec!["Rust".to_string(), "SQLite".to_string()],
            ideas,
            bundles: vec![FeatureBundle {
                id: "b-1".to_string(),
                title: "Core Bundle".to_string(),
                summary: "Bundle summary".to_string(),
                public_description: String::new(),
                feasibility_score: 8.8,
                effort: "M".to_string(),
                status: "Planned".to_string(),
                archived: false,
                is_public: false,
                upvotes: 0,
                has_upvoted: None,
                source_idea_ids: source_ids,
                tags: vec!["core".to_string()],
                blueprint: None,
                deep_research: Some(json!({"bundleId": "b-1", "sources": []})),
                updated_at: "2026-01-01".to_string(),
            }],
            canvas_gate: None,
            canvas_gate_reviews: None,
        }
    }

    #[tokio::test]
    async fn deleting_bundle_with_100_ideas_preserves_all_ideas_as_pending() {
        let pool = init_memory_pool().await.unwrap();
        bootstrap_state(&pool, Some(vec![sample_workspace(100)]))
            .await
            .unwrap();

        let deps = get_dependencies(&pool, "mem-owner", "bundle", "ws-test", "b-1")
            .await
            .unwrap();
        assert_eq!(deps.links.len(), 101); // 100 ideas + 1 deep research

        let res = delete_resource(
            &pool,
            "mem-owner",
            "bundle",
            "ws-test",
            "b-1",
            Some("Reorganizing".to_string()),
        )
        .await
        .unwrap();

        assert_eq!(res.state.workspaces[0].bundles.len(), 0);
        assert_eq!(res.state.workspaces[0].ideas.len(), 100);
        assert!(res
            .state
            .workspaces[0]
            .ideas
            .iter()
            .all(|i| i.bundle_id.is_none() && i.status == "pending"));
        assert_eq!(res.state.trash.len(), 1);

        // Restoring bundle reattaches all 100 ideas
        let trash_id = res.state.trash[0].id.clone();
        let restored = restore_resource(&pool, "mem-owner", &trash_id)
            .await
            .unwrap();
        assert_eq!(restored.state.workspaces[0].bundles.len(), 1);
        assert_eq!(restored.state.workspaces[0].bundles[0].source_idea_ids.len(), 100);
        assert!(restored
            .state
            .workspaces[0]
            .ideas
            .iter()
            .all(|i| i.bundle_id.as_deref() == Some("b-1") && i.status == "bundled"));
    }

    #[tokio::test]
    async fn restoring_idea_whose_parent_bundle_was_deleted_falls_back_to_pending() {
        let pool = init_memory_pool().await.unwrap();
        bootstrap_state(&pool, Some(vec![sample_workspace(2)]))
            .await
            .unwrap();

        let del_idea = delete_resource(&pool, "mem-owner", "idea", "ws-test", "i-0", None)
            .await
            .unwrap();
        let idea_trash_id = del_idea.state.trash[0].id.clone();

        delete_resource(&pool, "mem-owner", "bundle", "ws-test", "b-1", None)
            .await
            .unwrap();

        let restored = restore_resource(&pool, "mem-owner", &idea_trash_id)
            .await
            .unwrap();
        assert!(restored
            .warning
            .as_deref()
            .unwrap_or("")
            .contains("Original bundle was deleted"));
        let idea = restored.state.workspaces[0]
            .ideas
            .iter()
            .find(|i| i.id == "i-0")
            .unwrap();
        assert_eq!(idea.status, "pending");
        assert!(idea.bundle_id.is_none());
    }

    #[tokio::test]
    async fn rbac_enforced_in_rust_and_final_owner_protected() {
        let pool = init_memory_pool().await.unwrap();
        bootstrap_state(&pool, Some(vec![sample_workspace(2)]))
            .await
            .unwrap();

        // Viewer cannot delete
        let viewer_err =
            delete_resource(&pool, "mem-viewer", "idea", "ws-test", "i-0", None).await;
        assert!(viewer_err.is_err());

        // Admin cannot permanently delete / empty trash
        let admin_err = empty_trash(&pool, "mem-admin").await;
        assert!(admin_err.is_err());

        // Final owner cannot be demoted or removed
        assert!(update_member_role(&pool, "mem-owner", "mem-owner", AdminRole::Administrator)
            .await
            .is_err());
        assert!(remove_member(&pool, "mem-owner", "mem-owner")
            .await
            .is_err());

        // Audit log recorded the denied attempts
        let audit = load_audit(&pool, 20).await.unwrap();
        assert!(audit.iter().any(|a| a.result == "denied"));
    }

    #[tokio::test]
    async fn bulk_operation_reports_partial_failure_accurately() {
        let pool = init_memory_pool().await.unwrap();
        bootstrap_state(&pool, Some(vec![sample_workspace(2)]))
            .await
            .unwrap();

        let res = bulk_idea_operation(
            &pool,
            "mem-admin",
            &[
                BulkIdeaTarget {
                    workspace_id: "ws-test".to_string(),
                    idea_id: "i-0".to_string(),
                },
                BulkIdeaTarget {
                    workspace_id: "ws-test".to_string(),
                    idea_id: "missing-id".to_string(),
                },
            ],
            "archive",
            BulkIdeaPayload::default(),
        )
        .await
        .unwrap();

        assert_eq!(res.succeeded, 1);
        assert_eq!(res.failed, 1);
        assert_eq!(res.audit.result, "partial");
        assert_eq!(res.errors.len(), 1);
    }

    #[tokio::test]
    async fn import_detects_duplicates_and_blocks_silent_overwrite() {
        let pool = init_memory_pool().await.unwrap();
        bootstrap_state(&pool, Some(vec![sample_workspace(2)]))
            .await
            .unwrap();

        let exported = export_resources(&pool, "mem-owner", "json").await.unwrap();
        let preview = preview_import(&pool, "mem-owner", &exported).await.unwrap();
        assert!(preview.valid);
        assert_eq!(preview.duplicate_workspace_ids, vec!["ws-test".to_string()]);
        assert_eq!(preview.duplicate_idea_ids.len(), 2);

        // Blocked without explicit overwrite_existing = true
        assert!(import_resources(&pool, "mem-owner", &exported, false)
            .await
            .is_err());

        // Allowed with explicit overwrite_existing = true
        assert!(import_resources(&pool, "mem-owner", &exported, true)
            .await
            .is_ok());

        // CSV export works cleanly
        let csv = export_resources(&pool, "mem-owner", "csv").await.unwrap();
        assert!(csv.contains("Test Workspace"));
    }
}
