use chrono::Utc;
use sqlx::{
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    Row, SqlitePool,
};
use std::path::Path;
use std::str::FromStr;

use crate::models::{
    AdminAuditEntry, AdminMember, AdminRole, FeatureBundle, RawIdea, TrashRecord, Workspace,
};

pub async fn init_pool(db_path: &Path) -> Result<SqlitePool, String> {
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create SQLite directory: {e}"))?;
    }
    let url = format!("sqlite://{}", db_path.to_string_lossy().replace('\\', "/"));
    let options = SqliteConnectOptions::from_str(&url)
        .map_err(|e| format!("Invalid SQLite URL: {e}"))?
        .create_if_missing(true)
        .foreign_keys(true);

    let pool = SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await
        .map_err(|e| format!("Failed to connect SQLite pool: {e}"))?;

    run_migrations(&pool).await?;
    seed_default_members_and_settings(&pool).await?;
    Ok(pool)
}

#[cfg(test)]
pub async fn init_memory_pool() -> Result<SqlitePool, String> {
    let options = SqliteConnectOptions::from_str("sqlite::memory:")
        .map_err(|e| e.to_string())?
        .foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .map_err(|e| e.to_string())?;
    run_migrations(&pool).await?;
    seed_default_members_and_settings(&pool).await?;
    Ok(pool)
}

pub async fn run_migrations(pool: &SqlitePool) -> Result<(), String> {
    let migrator = sqlx::migrate!("./migrations");
    match migrator.run(pool).await {
        Ok(()) => Ok(()),
        Err(sqlx::migrate::MigrateError::VersionMismatch(version)) => {
            // Windows Git CRLF/LF normalization can alter file checksums for already-applied
            // idempotent migrations. Sync the stored checksum so existing user data is preserved.
            if let Some(m) = migrator.iter().find(|m| m.version == version) {
                sqlx::query("UPDATE _sqlx_migrations SET checksum = ? WHERE version = ?")
                    .bind(m.checksum.as_ref())
                    .bind(version)
                    .execute(pool)
                    .await
                    .map_err(|e| format!("Failed to reconcile migration checksum: {e}"))?;
                migrator
                    .run(pool)
                    .await
                    .map_err(|e| format!("SQLite migration failed after checksum sync: {e}"))
            } else {
                Err(format!("SQLite migration version mismatch for v{version}"))
            }
        }
        Err(e) => Err(format!("SQLite migration failed: {e}")),
    }
}

async fn seed_default_members_and_settings(pool: &SqlitePool) -> Result<(), String> {
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM admin_members")
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;

    if count == 0 {
        let defaults = [
            ("mem-owner", "Workspace Owner", "owner@bundleforge.local", "owner"),
            ("mem-admin", "Product Admin", "admin@bundleforge.local", "administrator"),
            ("mem-editor", "Research Editor", "editor@bundleforge.local", "editor"),
            ("mem-viewer", "Stakeholder Viewer", "viewer@bundleforge.local", "viewer"),
        ];
        for (id, name, email, role) in defaults {
            sqlx::query(
                "INSERT OR IGNORE INTO admin_members (id, name, email, role, created_at) VALUES (?, ?, ?, ?, ?)",
            )
            .bind(id)
            .bind(name)
            .bind(email)
            .bind(role)
            .bind("2026-01-01T00:00:00.000Z")
            .execute(pool)
            .await
            .map_err(|e| e.to_string())?;
        }
    }

    let now = Utc::now().to_rfc3339();
    sqlx::query("INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)")
        .bind("active_actor_id")
        .bind("mem-owner")
        .bind(&now)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;

    sqlx::query("INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)")
        .bind("trash_retention_days")
        .bind("30")
        .bind(&now)
        .execute(pool)
        .await
        .map_err(|e| e.to_string())?;

    Ok(())
}

pub async fn load_workspaces(pool: &SqlitePool) -> Result<Vec<Workspace>, String> {
    let ws_rows = sqlx::query(
        "SELECT id, name, tagline, domain, accent_color, tech_stack_json, canvas_gate_json, canvas_gate_reviews_json FROM workspaces ORDER BY created_at ASC",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    let mut result = Vec::with_capacity(ws_rows.len());
    for row in ws_rows {
        let ws_id: String = row.get("id");
        let tech_stack_json: String = row.get("tech_stack_json");
        let canvas_gate_json: Option<String> = row.get("canvas_gate_json");
        let canvas_gate_reviews_json: Option<String> = row.get("canvas_gate_reviews_json");

        let bundle_rows = sqlx::query(
            "SELECT id, title, summary, public_description, feasibility_score, effort, status, archived, is_public, upvotes, has_upvoted, source_idea_ids_json, tags_json, blueprint_json, deep_research_json, updated_at FROM bundles WHERE workspace_id = ? ORDER BY updated_at DESC",
        )
        .bind(&ws_id)
        .fetch_all(pool)
        .await
        .map_err(|e| e.to_string())?;

        let mut bundles = Vec::with_capacity(bundle_rows.len());
        for b in bundle_rows {
            let source_ids_raw: String = b.get("source_idea_ids_json");
            let tags_raw: String = b.get("tags_json");
            let bp_raw: Option<String> = b.get("blueprint_json");
            let dr_raw: Option<String> = b.get("deep_research_json");
            let has_upvoted_i: i64 = b.get("has_upvoted");

            bundles.push(FeatureBundle {
                id: b.get("id"),
                title: b.get("title"),
                summary: b.get("summary"),
                public_description: b.get("public_description"),
                feasibility_score: b.get("feasibility_score"),
                effort: b.get("effort"),
                status: b.get("status"),
                archived: b.get::<i64, _>("archived") != 0,
                is_public: b.get::<i64, _>("is_public") != 0,
                upvotes: b.get("upvotes"),
                has_upvoted: if has_upvoted_i != 0 { Some(true) } else { None },
                source_idea_ids: serde_json::from_str(&source_ids_raw).unwrap_or_default(),
                tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
                blueprint: bp_raw.and_then(|s| serde_json::from_str(&s).ok()),
                deep_research: dr_raw.and_then(|s| serde_json::from_str(&s).ok()),
                updated_at: b.get("updated_at"),
            });
        }

        let idea_rows = sqlx::query(
            "SELECT id, text, author, created_at, updated_at, status, priority, notes, bundle_id, feasibility_score, ai_reasoning, tags_json FROM ideas WHERE workspace_id = ? ORDER BY created_at DESC",
        )
        .bind(&ws_id)
        .fetch_all(pool)
        .await
        .map_err(|e| e.to_string())?;

        let mut ideas = Vec::with_capacity(idea_rows.len());
        for i in idea_rows {
            let tags_raw: String = i.get("tags_json");
            ideas.push(RawIdea {
                id: i.get("id"),
                text: i.get("text"),
                author: i.get("author"),
                created_at: i.get("created_at"),
                updated_at: i.get("updated_at"),
                status: i.get("status"),
                priority: i.get("priority"),
                notes: i.get("notes"),
                bundle_id: i.get("bundle_id"),
                feasibility_score: i.get("feasibility_score"),
                ai_reasoning: i.get("ai_reasoning"),
                tags: serde_json::from_str(&tags_raw).unwrap_or_default(),
            });
        }

        result.push(Workspace {
            id: ws_id,
            name: row.get("name"),
            tagline: row.get("tagline"),
            domain: row.get("domain"),
            accent_color: row.get("accent_color"),
            tech_stack: serde_json::from_str(&tech_stack_json).unwrap_or_default(),
            ideas,
            bundles,
            canvas_gate: canvas_gate_json.and_then(|s| serde_json::from_str(&s).ok()),
            canvas_gate_reviews: canvas_gate_reviews_json
                .and_then(|s| serde_json::from_str(&s).ok()),
        });
    }

    Ok(result)
}

pub async fn upsert_workspace_tree(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    ws: &Workspace,
) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    let tech_stack_json = serde_json::to_string(&ws.tech_stack).map_err(|e| e.to_string())?;
    let canvas_gate_json = ws
        .canvas_gate
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| e.to_string())?;
    let canvas_gate_reviews_json = ws
        .canvas_gate_reviews
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| e.to_string())?;

    sqlx::query(
        "INSERT INTO workspaces (id, name, tagline, domain, accent_color, tech_stack_json, canvas_gate_json, canvas_gate_reviews_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           tagline = excluded.tagline,
           domain = excluded.domain,
           accent_color = excluded.accent_color,
           tech_stack_json = excluded.tech_stack_json,
           canvas_gate_json = excluded.canvas_gate_json,
           canvas_gate_reviews_json = excluded.canvas_gate_reviews_json,
           updated_at = excluded.updated_at",
    )
    .bind(&ws.id)
    .bind(&ws.name)
    .bind(&ws.tagline)
    .bind(&ws.domain)
    .bind(&ws.accent_color)
    .bind(&tech_stack_json)
    .bind(&canvas_gate_json)
    .bind(&canvas_gate_reviews_json)
    .bind(&now)
    .bind(&now)
    .execute(&mut **tx)
    .await
    .map_err(|e| e.to_string())?;

    // Upsert bundles first so idea foreign keys to bundle_id remain valid
    let bundle_ids: Vec<&str> = ws.bundles.iter().map(|b| b.id.as_str()).collect();
    for b in &ws.bundles {
        let source_ids_json =
            serde_json::to_string(&b.source_idea_ids).map_err(|e| e.to_string())?;
        let tags_json = serde_json::to_string(&b.tags).map_err(|e| e.to_string())?;
        let bp_json = b
            .blueprint
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string())?;
        let dr_json = b
            .deep_research
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string())?;

        sqlx::query(
            "INSERT INTO bundles (id, workspace_id, title, summary, public_description, feasibility_score, effort, status, archived, is_public, upvotes, has_upvoted, source_idea_ids_json, tags_json, blueprint_json, deep_research_json, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               workspace_id = excluded.workspace_id,
               title = excluded.title,
               summary = excluded.summary,
               public_description = excluded.public_description,
               feasibility_score = excluded.feasibility_score,
               effort = excluded.effort,
               status = excluded.status,
               archived = excluded.archived,
               is_public = excluded.is_public,
               upvotes = excluded.upvotes,
               has_upvoted = excluded.has_upvoted,
               source_idea_ids_json = excluded.source_idea_ids_json,
               tags_json = excluded.tags_json,
               blueprint_json = excluded.blueprint_json,
               deep_research_json = excluded.deep_research_json,
               updated_at = excluded.updated_at",
        )
        .bind(&b.id)
        .bind(&ws.id)
        .bind(&b.title)
        .bind(&b.summary)
        .bind(&b.public_description)
        .bind(b.feasibility_score)
        .bind(&b.effort)
        .bind(&b.status)
        .bind(if b.archived { 1 } else { 0 })
        .bind(if b.is_public { 1 } else { 0 })
        .bind(b.upvotes)
        .bind(if b.has_upvoted.unwrap_or(false) { 1 } else { 0 })
        .bind(&source_ids_json)
        .bind(&tags_json)
        .bind(&bp_json)
        .bind(&dr_json)
        .bind(&b.updated_at)
        .execute(&mut **tx)
        .await
        .map_err(|e| e.to_string())?;
    }

    for idea in &ws.ideas {
        let tags_json = serde_json::to_string(&idea.tags).map_err(|e| e.to_string())?;
        // Ensure FK safety: only reference bundle_id if bundle exists in this workspace
        let valid_bundle_id = idea
            .bundle_id
            .as_deref()
            .filter(|bid| bundle_ids.contains(bid));

        sqlx::query(
            "INSERT INTO ideas (id, workspace_id, text, author, created_at, updated_at, status, priority, notes, bundle_id, feasibility_score, ai_reasoning, tags_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               workspace_id = excluded.workspace_id,
               text = excluded.text,
               author = excluded.author,
               updated_at = excluded.updated_at,
               status = excluded.status,
               priority = excluded.priority,
               notes = excluded.notes,
               bundle_id = excluded.bundle_id,
               feasibility_score = excluded.feasibility_score,
               ai_reasoning = excluded.ai_reasoning,
               tags_json = excluded.tags_json",
        )
        .bind(&idea.id)
        .bind(&ws.id)
        .bind(&idea.text)
        .bind(&idea.author)
        .bind(&idea.created_at)
        .bind(&idea.updated_at)
        .bind(&idea.status)
        .bind(&idea.priority)
        .bind(&idea.notes)
        .bind(valid_bundle_id)
        .bind(idea.feasibility_score)
        .bind(&idea.ai_reasoning)
        .bind(&tags_json)
        .execute(&mut **tx)
        .await
        .map_err(|e| e.to_string())?;
    }

    Ok(())
}

pub async fn load_members(pool: &SqlitePool) -> Result<Vec<AdminMember>, String> {
    let rows = sqlx::query(
        "SELECT id, name, email, role, created_at FROM admin_members ORDER BY created_at ASC",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let role_str: String = r.get("role");
        out.push(AdminMember {
            id: r.get("id"),
            name: r.get("name"),
            email: r.get("email"),
            role: AdminRole::parse(&role_str)?,
            created_at: r.get("created_at"),
        });
    }
    Ok(out)
}

pub async fn load_trash(pool: &SqlitePool) -> Result<Vec<TrashRecord>, String> {
    let rows = sqlx::query(
        "SELECT id, resource_type, resource_id, workspace_id, workspace_name, title, deleted_by, deleted_at, reason, snapshot_json, relationships_json FROM trash_records ORDER BY deleted_at DESC",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let snap: String = r.get("snapshot_json");
        let rels: String = r.get("relationships_json");
        out.push(TrashRecord {
            id: r.get("id"),
            resource_type: r.get("resource_type"),
            resource_id: r.get("resource_id"),
            workspace_id: r.get("workspace_id"),
            workspace_name: r.get("workspace_name"),
            title: r.get("title"),
            deleted_by: r.get("deleted_by"),
            deleted_at: r.get("deleted_at"),
            reason: r.get("reason"),
            snapshot: serde_json::from_str(&snap).unwrap_or(serde_json::Value::Null),
            relationships: serde_json::from_str(&rels).unwrap_or_default(),
        });
    }
    Ok(out)
}

pub async fn load_audit(pool: &SqlitePool, limit: i64) -> Result<Vec<AdminAuditEntry>, String> {
    let rows = sqlx::query(
        "SELECT id, actor_id, actor_name, actor_role, operation, resource_type, resource_id, summary, reason, result, timestamp FROM admin_audit_log ORDER BY timestamp DESC LIMIT ?",
    )
    .bind(limit)
    .fetch_all(pool)
    .await
    .map_err(|e| e.to_string())?;

    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let role_str: String = r.get("actor_role");
        out.push(AdminAuditEntry {
            id: r.get("id"),
            actor_id: r.get("actor_id"),
            actor_name: r.get("actor_name"),
            actor_role: AdminRole::parse(&role_str).unwrap_or(AdminRole::Viewer),
            operation: r.get("operation"),
            resource_type: r.get("resource_type"),
            resource_id: r.get("resource_id"),
            summary: r.get("summary"),
            reason: r.get("reason"),
            result: r.get("result"),
            timestamp: r.get("timestamp"),
        });
    }
    Ok(out)
}

pub async fn get_active_actor_id(pool: &SqlitePool) -> Result<String, String> {
    let val: Option<String> =
        sqlx::query_scalar("SELECT value FROM app_settings WHERE key = 'active_actor_id'")
            .fetch_optional(pool)
            .await
            .map_err(|e| e.to_string())?;
    Ok(val.unwrap_or_else(|| "mem-owner".to_string()))
}
