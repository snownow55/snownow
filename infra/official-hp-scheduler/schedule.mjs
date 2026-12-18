const hpWorkflow = "collect-official-hp-manual.yml";
const morningChecks = ["06:45", "07:00", "07:15", "07:30", "07:45", "08:00", "08:15", "08:30"];

export const schedule = [
  { facility: "kokusai", workflow: "collect-official-kokusai.yml", refresh: ["08:15", "09:15"] },
  { facility: "kurodake", refresh: ["08:15", "08:45"] },
  { facility: "mount-racey", refresh: ["08:15", "09:00", "09:30"] },
  { facility: "nayoro-piyashiri", refresh: ["09:00", "09:30"] },
  { facility: "sanlaiva" },
  { facility: "asari" },
  { facility: "bankei", followUp: ["00:05", "09:30"] },
  { facility: "kamui" },
].map(({ facility, workflow = hpWorkflow, refresh = [], followUp = [] }) => ({
  facility, workflow, refresh,
  times: [...new Set([...morningChecks, ...followUp, ...refresh])].sort(),
}));

// Paid reads use three separate slots. A saved report suppresses the rest of the day.
schedule.push({facility:"hinata", workflow:"collect-hinata.yml", refresh:[], times:["07:05","08:05","09:05"]});

const minute = 60_000;
const day = 24 * 60 * minute;
export const timeZoneOffset = 9 * 60 * minute;
export const catchUp = 10 * minute;

export function dueSlots(now, entries = schedule) {
  const localStart = Math.floor((now + timeZoneOffset) / day) * day;
  const date = new Date(localStart).toISOString().slice(0, 10);
  return entries.flatMap(({ facility, workflow, times }) => times.flatMap((time) => {
    const [hours, minutes] = time.split(":").map(Number);
    const planned = localStart - timeZoneOffset + (hours * 60 + minutes) * minute;
    return planned <= now && planned > now - catchUp
      ? [{ key: `${date}/${facility}/${time}`, facility, workflow, planned, deadline: planned + catchUp }]
      : [];
  }));
}

export function retryAfter(response, attempts, now) {
  const header = response.headers.get("Retry-After");
  const delay = header === null ? 0 : /^\d+$/.test(header)
    ? Number(header) * 1000 : Math.max(0, Date.parse(header) - now) || 0;
  return now + Math.max(delay, [1, 3, 5][attempts - 1] * minute);
}

export function isRefreshSlot(slot) {
  const time = slot.key.split("/")[2];
  return schedule.find(({ facility }) => facility === slot.facility)?.refresh.includes(time) === true;
}
