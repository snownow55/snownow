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

// Stagger new sources so the existing early dispatches retain their slots.
// Undated Otaru readings receive a morning refresh even after early success.
schedule.push(
  { facility: "onuma", workflow: hpWorkflow, refresh: [], times: ["07:42","08:42","09:42","11:42"] },
  { facility: "haginoyama", workflow: hpWorkflow, refresh: [], times: ["08:03","08:21","08:52","09:22"] },
  { facility: "pirika", workflow: hpWorkflow, refresh: [], times: ["08:11","08:41","09:14","09:44","10:14"] },
  { facility: "nanae", workflow: hpWorkflow, refresh: [], times: ["07:52","08:22","09:12","10:12","11:47"] },
  { facility: "horotachi", workflow: hpWorkflow, refresh: [], times: ["07:53","08:23","09:13","10:13"] },
  { facility: "onze", workflow: hpWorkflow, refresh: [], times: ["07:24","07:49","08:09","08:39","09:09"] },
  { facility: "orofure", workflow: hpWorkflow, refresh: [], times: ["06:47","07:02","07:17","07:27","07:47","08:02","08:17","08:32","09:02"] },
  { facility: "moiwa", workflow: hpWorkflow, refresh: ["08:47"], times: ["06:48","07:03","07:18","07:28","07:48","08:03","08:18","08:33","08:47","09:18"] },
  { facility: "asahidake", workflow: hpWorkflow, refresh: ["09:04"], times: ["06:49","07:04","07:19","07:29","07:49","08:04","08:19","08:34","09:04","09:19"] },
  { facility: "tenguyama", workflow: hpWorkflow, refresh: ["08:36"], times: ["06:51","07:06","07:21","07:46","08:06","08:36","09:06"] },
);

// Paid reads use three separate slots. A saved report suppresses the rest of the day.
schedule.push({facility:"hinata", workflow:"collect-hinata.yml", refresh:[], times:["07:05","08:05","09:05"]});

// Shadow only until each source is verified and explicitly added to LIVE_FACILITIES_ADDITIONAL.
schedule.push(
  {facility:"bibai", workflow:hpWorkflow, refresh:[], times:["07:37","08:07","08:37","09:07"]},
  {facility:"kitanaganuma", workflow:hpWorkflow, refresh:[], times:["07:39","08:13","08:43","09:17"]},
  {facility:"ig-pippu", workflow:"collect-instagram.yml", refresh:[], times:["07:54","08:24","09:14"]},
  {facility:"ig-horotachi", workflow:"collect-instagram.yml", refresh:[], times:["08:26","09:16","10:16"]},
);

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
