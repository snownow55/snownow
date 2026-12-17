const repository = "https://api.github.com/repos/snownow55/snownow";
const slotPrefix = "Official HP ";

export function githubClient(token, request = fetch) {
  if (!token) throw new Error("GITHUB_CREDENTIAL_REQUIRED");
  function api(path, init) {
    return request(repository + path, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(6_000),
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "snow-viking-official-hp-scheduler",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
  }

  async function json(path) {
    const response = await api(path);
    if (!response.ok) throw new Error(`GITHUB_READ_${response.status}`);
    return response.json();
  }

  return {
    dispatch(slot) {
      const inputs = { slot: slot.key };
      if (slot.facility !== "kokusai") inputs.facility = slot.facility;
      return api(`/actions/workflows/${slot.workflow}/dispatches`, {
        method: "POST", body: JSON.stringify({ ref: "main", inputs }),
      });
    },
    async findRun(slot) {
      const created = new Date(slot.planned).toISOString();
      const params = new URLSearchParams({ event: "workflow_dispatch", branch: "main", created: `>=${created}`, per_page: "100" });
      const result = await json(`/actions/workflows/${slot.workflow}/runs?${params}`);
      return result.workflow_runs.find((run) => run.display_title === slotPrefix + slot.key);
    },
    run(id) { return json(`/actions/runs/${id}`); },
    async outcome(run, facility) {
      const { jobs } = await json(`/actions/runs/${run.id}/jobs?filter=latest`);
      const job = jobs.find((entry) => entry.conclusion !== "skipped");
      const steps = job?.steps ?? [];
      const marker = steps.find((step) => step.name === "Official data saved" && step.conclusion === "success");
      const partial = steps.some((step) => step.name === "Bankei readings still pending" && step.conclusion === "success");
      const asariPending = facility === "asari" && steps.some((step) =>
        step.name === "Asari quality still pending" && step.conclusion === "success");
      const withheld = steps.find((step) => step.name === "Official data withheld" && step.conclusion === "success");
      const collection = steps.find((step) => step.name === "Collect official HP" || step.name === "Verify production source and collect once");
      const result = run.conclusion !== "success" ? "failed"
        : marker && asariPending ? "asari_partial"
        : marker ? (facility === "bankei" && partial ? "bankei_partial" : "saved_or_duplicate")
        : withheld ? "withheld" : "unverified";
      return { result, started: job?.started_at ?? run.run_started_at, completed: collection?.completed_at ?? job?.completed_at ?? null };
    },
  };
}
