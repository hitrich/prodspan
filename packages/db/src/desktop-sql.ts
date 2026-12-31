// Compile the application's analytics templates to the embedded SQL dialect.
// Only code-owned SQL enters here. User data stays in ClickHouse's named
// placeholders until it is bound by SQLite, including PQL and array arguments.
const aggregates =
  /\b(countIf|sumIf|maxIf|minIf|avgIf|uniqExact|uniqExactIf|uniqHLL12If|groupUniqArray|groupUniqArrayIf|argMax|argMin|argMaxIf|argMinIf)\(/;

function args(sql: string, start: number) {
  let depth = 0,
    part = start;
  const values: string[] = [];
  for (let i = start; i < sql.length; i++) {
    const c = sql[i];
    if (c === "'") {
      i = sql.indexOf("'", i + 1);
      if (i < 0) break;
    } else if (c === "(") depth++;
    else if (c === ")" && depth > 0) depth--;
    else if (depth === 0 && (c === "," || c === ")")) {
      values.push(sql.slice(part, i).trim());
      if (c === ")") return { values, end: i + 1 };
      part = i + 1;
    }
  }
  throw Error("Incomplete analytics expression");
}

function aggregateSql(sql: string): string {
  let out = "";
  while (true) {
    const next = aggregates.exec(sql);
    if (!next) return out + sql;
    const name = next[1]!;
    const { values, end } = args(sql, next.index + next[0].length);
    const items = values.map(aggregateSql);
    const condition = name.endsWith("If") ? items.pop() : null;
    const filter = condition ? " FILTER (WHERE " + condition + ")" : "";
    const [x, by] = items;
    out += sql.slice(0, next.index);
    if (name.startsWith("arg")) {
      out +=
        "extreme(json_group_array(json_array(" +
        x +
        "," +
        by +
        "))" +
        filter +
        "," +
        (name.includes("Max") ? 1 : -1) +
        ")";
    } else if (name.startsWith("uniq")) {
      out += "count(DISTINCT " + x + ")" + filter;
    } else if (name.startsWith("groupUniqArray")) {
      out +=
        "json_group_array(DISTINCT " +
        x +
        ") FILTER (WHERE " +
        x +
        " IS NOT NULL" +
        (condition ? " AND (" + condition + ")" : "") +
        ")";
    } else {
      const kind = name === "sumIf" ? "total" : name.slice(0, -2);
      out += kind + "(" + (x ?? "*") + ")" + filter;
    }
    sql = sql.slice(end);
  }
}

// GROUPING SETS in the histogram, facet and period-comparison reads. Each
// branch uses the same snapshot. LIMIT BY applies independently per facet.
function groups(sql: string) {
  const grouping = / GROUP BY GROUPING SETS \(((?:\([\w,]+\),?)+)\)/.exec(sql);
  if (grouping) {
    const start = sql.startsWith("SELECT * FROM (") ? "SELECT * FROM (".length : 0;
    const source = sql.slice(start, grouping.index);
    const parts = grouping[1]!.split("),(").map((g) => {
      const fields = g.replace(/[()]/g, "").split(",");
      return (
        source.replace(/grouping\((\w+)\)/g, (_, key) => (fields.includes(key) ? "0" : "1")) +
        " GROUP BY " +
        fields.join(",")
      );
    });
    sql = sql.slice(0, start) + parts.join(" UNION ALL ") + sql.slice(grouping.index + grouping[0].length);
  }
  const limit = / ORDER BY field,n DESC,value LIMIT 25 BY (.*)$/.exec(sql);
  if (limit) {
    const fields = limit[1]!.includes("slot") ? "slot,field,value,n" : "field,value,n";
    sql =
      "SELECT " +
      fields +
      " FROM (SELECT *,row_number() OVER (PARTITION BY " +
      limit[1] +
      " ORDER BY n DESC,value) AS pos FROM (" +
      sql.slice(0, limit.index) +
      ")) WHERE pos<=25 ORDER BY field,n DESC,value";
  }
  return sql;
}

// ClickHouse permits aliases in sibling expressions. Inline the few such
// expressions used by these templates before lowering aggregate functions.
function aliases(sql: string) {
  if (sql.includes("AS current_window, intDiv")) {
    const compare =
      /(?:timestamp|bucket_1[hm])>=fromUnixTimestamp64Milli\(\{lo:Int64\}\) AS current_window/.exec(sql);
    if (compare) sql = sql.replace("if(current_window,{lo:", "if(" + compare[0].split(" AS ")[0] + ",{lo:");
  }
  if (sql.includes(" AS reached SELECT ")) {
    const reached = /WITH (.+?) AS reached SELECT /.exec(sql)![1]!;
    const activation = "reached AND funnel_step='aha_activated'";
    sql = sql
      .replace("WITH " + reached + " AS reached SELECT ", "SELECT ")
      .replace("ever_activated=1", "max(" + activation + ")=1")
      .replace(/first_activation([<+])/g, "minIf(toDate(timestamp)," + activation + ")$1")
      .replace(/\breached\b/g, "(" + reached + ")");
  }
  if (sql.startsWith("WITH ") && sql.includes(" AS invitations SELECT ")) {
    const names = ["metric", "funnel", "referral", "sharing_users", "invitations"];
    const cols = sql
      .slice(5, sql.indexOf(" SELECT "))
      .split(/ AS (?:metric|funnel|referral|sharing_users|invitations),? ?/);
    sql = sql
      .slice(sql.indexOf("SELECT "))
      .replace(
        "total_spend_usd/nullIf(paid_conversions,0)",
        "round(sumIf(numeric_attributes['spend_usd']+numeric_attributes['bounty_payout_usd'],metric),2)/nullIf(uniqExactIf(user_id,funnel AND funnel_step='paid_converted'),0)",
      );
    for (let i = names.length - 1; i >= 0; i--)
      sql = sql.replace(new RegExp("\\b" + names[i] + "\\b", "g"), "(" + cols[i] + ")");
  }
  if (sql.startsWith("WITH fromUnixTimestamp64Milli({lo:Int64}) AS edge "))
    sql = sql.slice(sql.indexOf("SELECT ")).replace(/\bedge\b/g, "{lo:Int64}");
  return sql;
}

export function desktopSql(input: string) {
  const now = Date.now();
  let sql = input
    .trim()
    .replace(/\s+/g, " ")
    .replace(/ FORMAT JSONEachRow$/, "")
    .replace(/ SETTINGS .+$/, "");
  if (!/^(SELECT|WITH) /i.test(sql)) throw Error("Expected an analytics read");
  // The local primary key already makes signal_id unique in a workspace.
  sql = aliases(sql)
    .replace(/ LIMIT 1 BY signal_id$/, "")
    .replace(/\bavgOrNull\(/g, "avg(");
  if (sql.includes("arrayJoin(days)"))
    sql = sql
      .replace("arrayJoin(days) AS anchor, anchor>=", "d.value AS anchor, d.value>=")
      .replace(
        "GROUP BY account_id)) WHERE anchor",
        "GROUP BY account_id) CROSS JOIN json_each(days) d) WHERE anchor",
      );
  if (sql.includes("arrayFilter(d ->"))
    sql = sql
      .replace("arrayJoin(arrayFilter(d -> d BETWEEN 60 AND 89,days))", "d.value")
      .replace(
        "GROUP BY account_id)) GROUP BY cohort",
        "GROUP BY account_id) CROSS JOIN json_each(days) d WHERE d.value BETWEEN 60 AND 89) GROUP BY cohort",
      );
  sql = sql.replace(
    /arrayJoin\(competitor_mentions\)([^;]*?) FROM product_signals/g,
    "mentions.value$1 FROM product_signals CROSS JOIN json_each(competitor_mentions) mentions",
  );
  sql = sql
    .replace(/\b(FROM|JOIN) prodspan\./g, "$1 ")
    .replace(/\bmatch\(/g, "pqlMatch(")
    .replace(/\bPREWHERE\b/g, "WHERE")
    .replace(/ FINAL\b/g, "")
    .replace(/\bnow(?:64)?\((?:'UTC'|3)?\)/g, String(now))
    .replace(/\btoday\(\)/g, String(Math.floor(now / 86400000)))
    .replace(/\bINTERVAL (\d+) (DAY|HOUR|MINUTE|SECOND)\b/g, (_, n, unit) =>
      String(
        Number(n) *
          ({ DAY: 86400000, HOUR: 3600000, MINUTE: 60000, SECOND: 1000 } as Record<string, number>)[unit]!,
      ),
    )
    .replace(/toString\(toDate\((\w+), ?'UTC'\)\)/g, "strftime('%Y-%m-%d',$1/1000,'unixepoch')")
    .replace(/indexOf\(\['info','low','medium','high','critical'\],severity\)/g, "severityIndex(severity)")
    .replace(
      /\b(numeric_attributes|attributes)\[([^\]]+)\]/g,
      (_, name, key) => "mapValue(" + name + "," + key + "," + (name === "attributes" ? "''" : "0") + ")",
    )
    .replace(/\bIN (\{\w+:Array\(\w+\)\})/g, "IN (SELECT value FROM json_each($1))")
    .replace(/\bLIKE (\{\w+:String\})/g, "LIKE $1 ESCAPE '\\'")
    .replace(/\bCAST\(\[\], ?'Array\(String\)'\)/g, "'[]'")
    .replace(/\[([^\]]*)\] AS dimension_key/g, "json_array($1) AS dimension_key")
    .replace(/\btuple\(is_churn_signal, ?timestamp\)/g, "(is_churn_signal*10000000000000+timestamp)")
    .replace(/uniqHLL12IfMerge\(unique_(user|account)s_state\)/g, "count(DISTINCT nullif($1_id,''))")
    .replace(/sumMerge\(/g, "total(")
    .replace(
      /quantilesTDigestIfMerge\(0.50,0.95,0.99\)\(latency_quantiles_state\)\[2\]/g,
      "quantileTDigestIf(0.95)(latency_ms,latency_ms>0)",
    )
    .replace(
      /quantileTDigestIfMerge\(0.75\)\(cls_p75_state\)/g,
      "quantileTDigestIf(0.75)(cls_score,cls_score>0)",
    )
    .replace(
      /quantileTDigestIf\(([\d.]+)\)\((\w+),([^)]+)\)/g,
      "percentile(json_group_array($2) FILTER (WHERE $3),$1)",
    )
    .replace(
      /quantile(?:Exact(?:OrNull)?)?\(([\d.]+)\)\((\w+)\)( OVER \(\))?/g,
      "percentile(json_group_array($2)$3,$1)",
    )
    .replace(/\//g, "*1.0/");
  sql = groups(sql);
  return aggregateSql(sql).replace(/\bif\(/g, "iif(");
}
