export const schedule = [
  { facility: "kokusai", workflow: "collect-official-kokusai.yml", times: ["07:12", "08:18", "09:12"] },
  { facility: "kurodake", workflow: "collect-official-hp-manual.yml", times: ["07:35", "08:15", "08:45"] },
  { facility: "mount-racey", workflow: "collect-official-hp-manual.yml", times: ["07:00", "08:00", "08:45"] },
  { facility: "nayoro-piyashiri", workflow: "collect-official-hp-manual.yml", times: ["07:00", "07:25", "08:15"], retryOnlyIfWithheld: true },
  { facility: "sanlaiva", workflow: "collect-official-hp-manual.yml", times: ["07:25", "08:00", "08:45"], retryOnlyIfWithheld: true },
  { facility: "bankei", workflow: "collect-official-hp-manual.yml", times: ["06:50", "07:20", "08:30", "10:30"], retryOnlyIfWithheld: true },
  { facility: "asari", workflow: "collect-official-hp-manual.yml", times: ["07:20", "08:00", "08:35"], retryOnlyIfWithheld: true },
  { facility: "kamui", workflow: "collect-official-hp-manual.yml", times: ["07:00", "07:25", "08:20"], retryOnlyIfWithheld: true },
];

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


export function precedingPublicationCheck(slot, entries = schedule) {
  const entry = entries.find(({ facility }) => facility === slot.facility);
  if (!entry?.retryOnlyIfWithheld) return null;
  const [date, facility, time] = slot.key.split("/");
  const index = entry.times.indexOf(time);
  return index > 0 ? [date, facility, entry.times[index - 1]].join("/") : null;
}
