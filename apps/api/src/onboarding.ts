import { chQuery, withWorkspace } from "@prodspan/db";
import type { Principal } from "@prodspan/domain";
import { requireRole } from "./http";

// Only invoked by the signed-in setup page. Read the current records again on
// return from a guide so a disconnect or a deleted draft also updates progress.
export async function onboardingStatus(actor: Principal) {
  requireRole(actor, "product_lead");
  const ws = actor.workspace_id;
  const [state, signals] = await Promise.all([
    withWorkspace(ws, async (db) => {
      const { rows } = await db.query(
        `SELECT
          (SELECT coalesce(json_agg(s), '[]') FROM (
            SELECT id, slug, name, website_url, website_crawled_at FROM product_surfaces
            WHERE workspace_id=$1 AND deleted_at IS NULL AND slug <> 'unassigned'
            ORDER BY created_at DESC, id DESC
          ) s) AS surfaces,
          (SELECT coalesce(json_agg(c), '[]') FROM (
            SELECT id, provider, name, status, config->>'surface_slug' AS surface_slug, last_synced_at, last_webhook_at,
              last_webhook_accepted, consecutive_failures,
              (SELECT status FROM connector_sync_runs r
                WHERE r.workspace_id=$1 AND r.connector_id=connectors.id
                ORDER BY r.started_at DESC LIMIT 1) AS latest_sync
            FROM connectors WHERE workspace_id=$1 AND deleted_at IS NULL
            ORDER BY updated_at DESC, id DESC
          ) c) AS sources,
          (SELECT row_to_json(i) FROM (
            SELECT id, title, status, pain_evidence_count, promoted_bet_id
            FROM market_opportunities WHERE workspace_id=$1 AND deleted_at IS NULL
              AND status IN ('shortlisted','rejected_generic','promoted_to_bet')
              AND icp_profile_json->>'synthetic' IS DISTINCT FROM 'true'
            ORDER BY (created_by IS NOT DISTINCT FROM $2::uuid) DESC, updated_at DESC, id DESC
            LIMIT 1
          ) i) AS idea,
          (SELECT coalesce(json_agg(b), '[]') FROM (
            SELECT DISTINCT ON (surface_id) surface_id, title FROM strategic_bets
            WHERE workspace_id=$1 AND deleted_at IS NULL AND surface_id IS NOT NULL
            ORDER BY surface_id, created_at DESC, id DESC
          ) b) AS bets,
          (SELECT coalesce(json_agg(p), '[]') FROM (
            SELECT DISTINCT ON (bet.surface_id) bet.surface_id, plan.id, plan.title,
              (SELECT count(*) FROM gtm_channel_campaigns campaign
                WHERE campaign.workspace_id=$1 AND campaign.blueprint_id=plan.id
                  AND campaign.deleted_at IS NULL AND campaign.status <> 'killed') AS campaigns
            FROM gtm_launch_blueprints plan
            JOIN strategic_bets bet ON bet.id=plan.target_bet_id AND bet.workspace_id=$1
            WHERE plan.workspace_id=$1 AND plan.deleted_at IS NULL AND bet.deleted_at IS NULL
              AND bet.surface_id IS NOT NULL AND plan.status <> 'archived'
            ORDER BY bet.surface_id, plan.created_at DESC, plan.id DESC
          ) p) AS plans`,
        [ws, actor.user_id],
      );
      return rows[0];
    }),
    // Count events separately from connection health. A successful empty sync
    // must never become a claim that we have seen a customer's first event.
    chQuery<{ surface_slug: string; total: number; tracked: number; imported: number }>(
      `SELECT surface_slug, toFloat64(count()) AS total,
        toFloat64(countIf((source IN ('sdk','webhook') AND signal_type='feature_adoption')
          OR (source='gtm_attribution' AND signal_type='acquisition_funnel_drop'
              AND funnel_step!='' AND numeric_attributes['dropoff_flag']=0))) AS tracked,
        toFloat64(countIf(source IN ('manual','csv','csv_drop','file_drop_transcript')
          OR (source='webhook' AND modality='qualitative'))) AS imported
       FROM product_signals
       WHERE workspace_id={ws:UUID} AND is_deleted=0
         AND timestamp >= now() - INTERVAL 30 DAY AND timestamp <= now64(3)
       GROUP BY surface_slug`,
      { ws },
    ).catch(() => null),
  ]);
  return { ...state, signals };
}
