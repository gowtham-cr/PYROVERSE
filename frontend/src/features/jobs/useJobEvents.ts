import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, type JobOut } from "../../api/client";

const TERMINAL = new Set(["succeeded", "failed"]);

/**
 * Live job state: subscribes to the server-sent event stream while the job is
 * queued or running, falls back to polling where EventSource is unavailable,
 * and refreshes run lists when the job finishes.
 */
export function useJobEvents(initial: JobOut): JobOut {
  const [job, setJob] = useState(initial);
  const qc = useQueryClient();
  const id = initial.id;
  const terminal = TERMINAL.has(job.status);

  useEffect(() => setJob(initial), [initial]);

  useEffect(() => {
    if (terminal) return;
    const finish = (j: JobOut) => {
      setJob(j);
      if (TERMINAL.has(j.status)) {
        for (const key of [["jobs"], ["runs"], ["runsFull"], ["overview"]]) qc.invalidateQueries({ queryKey: key });
      }
    };
    if (typeof EventSource === "undefined") {
      const t = setInterval(() => api.job(id).then(finish).catch(() => undefined), 1500);
      return () => clearInterval(t);
    }
    const es = new EventSource(`/api/v1/jobs/${id}/events`);
    es.addEventListener("status", (e) => {
      const j = JSON.parse((e as MessageEvent<string>).data) as JobOut;
      finish(j);
      if (TERMINAL.has(j.status)) es.close();
    });
    es.addEventListener("timeout", () => es.close());
    return () => es.close();
  }, [id, terminal, qc]);

  return job;
}
