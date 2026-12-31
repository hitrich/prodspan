import type { Redis } from "ioredis";

// Shared by admission and the connector scheduler. The state and its recovery
// timers live in Valkey so workers and API replicas make the same decision.
export const admission = `
local function inspect(wait)
  local key=wait..':pressure'
  local pending=wait..':pending'
  local now=tonumber(redis.call('TIME')[1])
  redis.call('ZREMRANGEBYSCORE',pending,'-inf',now)
  local depth=redis.call('ZCARD',pending)
  local level=redis.call('GET',key)
  if level then return level,depth,now end
  local memory=redis.call('INFO','memory')
  local used=tonumber(string.match(memory,'used_memory:(%d+)')) or 0
  local limit=tonumber(string.match(memory,'maxmemory:(%d+)')) or 0
  local ratio=limit>0 and used/limit or 0
  local samples=redis.call('LRANGE',key..':writes',0,99)
  for i,s in ipairs(samples) do samples[i]=tonumber(s) end
  table.sort(samples)
  local p95=samples[math.ceil(#samples*0.95)] or 0
  redis.call('SET',key..':p95',p95,'EX',60)
  local state=redis.call('GET',key..':state') or 'green'
  local red=key..':red'
  local yellow=key..':yellow'
  if depth>80000 or ratio>0.85 or (state=='red' and (depth>=60000 or ratio>=0.75)) then
    redis.call('SET',red,1,'EX',30)
  end
  if redis.call('EXISTS',red)==1 then
    level='red'
    redis.call('SET',yellow,1,'EX',60)
  elseif state=='red' or depth>40000 or p95>1500 or (state=='yellow' and (depth>=20000 or p95>=500)) then
    level='yellow'
    redis.call('SET',yellow,1,'EX',60)
  elseif redis.call('EXISTS',yellow)==1 then level='yellow'
  else level='green' end
  redis.call('SET',key..':state',level,'EX',120)
  if depth>=100000 or ratio>0.97 then level='full' end
  redis.call('SET',key,level,'EX',1)
  return level,depth,now
end
`;

export type Pressure = { level: "green" | "yellow" | "red" | "full"; pending: number; p95: number };
export async function inspectPressure(store: Redis, wait: string): Promise<Pressure> {
  const [level, pending, p95] = (await store.eval(
    admission +
      `
    local level,pending=inspect(KEYS[1])
    return {level,pending,redis.call('GET',KEYS[1]..':pressure:p95') or '0'}
  `,
    1,
    wait,
  )) as [Pressure["level"], number, string];
  return { level, pending, p95: Number(p95) };
}

export async function recordWrite(store: Redis, wait: string, ms: number) {
  const key = wait + ":pressure:writes";
  await store.multi().lpush(key, Math.ceil(ms)).ltrim(key, 0, 99).expire(key, 60).exec();
}

export async function releaseReservation(store: Redis, wait: string, reservation?: string[]) {
  if (reservation?.length) await store.zrem(wait + ":pending", ...reservation);
}
