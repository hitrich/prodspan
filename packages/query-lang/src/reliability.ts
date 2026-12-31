/** Sample k trials without replacement. Null means there were too few trials. */
export function passMetrics(n: number, c: number, k: number) {
  if (![n, c, k].every(Number.isSafeInteger) || c < 0 || c > n || k < 1 || k > 1000)
    throw new RangeError("Invalid trial counts");
  if (n < k) return null;
  function ratio(x: number) {
    if (x < k) return 0;
    let result = 1;
    for (let j = 0; j < k; j++) result *= (x - j) / (n - j);
    return result;
  }
  const passPowK = ratio(c),
    passAtK = 1 - ratio(n - c);
  return { passPowK, passAtK, gap: Math.max(0, passAtK - passPowK) };
}

// c and n are per-task counts. Cast before subtraction, even for unselected ClickHouse branches.
export function trialSql(k: number) {
  if (!Number.isSafeInteger(k) || k < 1 || k > 1000) throw new RangeError("Invalid trial horizon");
  const lg = (s: string) => "lgamma(toFloat64(greatest(" + s + "+1,1)))";
  const ratio = (s: string) =>
    "if(" +
    s +
    "<" +
    k +
    ",0.,least(1.,exp(" +
    lg(s) +
    "-" +
    lg(s + "-" + k) +
    "+" +
    lg("toInt64(n)-" + k) +
    "-" +
    lg("toInt64(n)") +
    ")))";
  return { passPowK: ratio("toInt64(c)"), passAtK: "1.-" + ratio("(toInt64(n)-toInt64(c))") };
}
