import { chQuery } from "./clickhouse.ts";

// Account return rate on the launch's surface. Treat an absent cohort as
// missing rather than telling a founder all their customers churned.
export async function getLaunchRetention(workspaceId: string, surfaces: string[]) {
  if (!surfaces.length) return [];
  return chQuery<{ surface_id: string; d30_rate: number | null; m3_rate: number | null }>(
    `
 SELECT surface_id,
  round(100*countIf(d30 AND recent)/nullIf(countIf(d30),0),2) AS d30_rate,
  round(100*countIf(m3 AND recent)/nullIf(countIf(m3),0),2) AS m3_rate
 FROM (
  SELECT surface_id,account_id,countIf(timestamp >= now() - INTERVAL 7 DAY)>0 AS recent,
  countIf(timestamp >= now() - INTERVAL 37 DAY AND timestamp < now() - INTERVAL 30 DAY)>0 AS d30,
  countIf(timestamp >= now() - INTERVAL 97 DAY AND timestamp < now() - INTERVAL 90 DAY)>0 AS m3
  FROM product_signals FINAL
  WHERE workspace_id={workspaceId:UUID} AND surface_id IN {surfaces:Array(UUID)}
   AND timestamp>=now()-INTERVAL 97 DAY AND timestamp<now()
   AND account_id!='' AND is_deleted=0 AND facet_type!='distribution'
  GROUP BY surface_id,account_id
 ) GROUP BY surface_id`,
    { workspaceId, surfaces },
  ).then((rows) =>
    rows.map((r) => {
      return { surface_id: r.surface_id, d30: r.d30_rate, m3: r.m3_rate };
    }),
  );
}
