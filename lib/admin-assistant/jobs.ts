// In-memory job store for approved long-running actions (Kohinoor renders,
// yt-dlp downloads). Jobs are small and TTL-bound; generated image bytes stay
// in this isolate's memory and are never written to GitHub chats.

import { kohinoorGenerate } from "./kohinoor";
import { ytdlpJobStatus, ytdlpStartDownload } from "./ytdlp";

export type KohinoorCandidate = {
  style: string;
  prompt: string;
  ratio: string;
  provider: string;
  contentType: string;
  bytes: number;
  dataUrl: string;
  url?: string;
};

export type AssistantJob = {
  id: string;
  kind: "kohinoor_poster" | "ytdlp_download";
  status: "queued" | "running" | "done" | "failed";
  progress: string;
  createdAt: string;
  updatedAt: string;
  result?:
    | { kind: "kohinoor"; candidates: KohinoorCandidate[] }
    | { kind: "ytdlp"; runnerJobId: string; status?: string; progress?: number; result?: unknown };
  error?: string;
};

type InternalJob = AssistantJob & { runnerJobId?: string };

const globalStore = globalThis as unknown as { __tottAssistantJobs?: Map<string, InternalJob> };
const jobs: Map<string, InternalJob> = (globalStore.__tottAssistantJobs ??= new Map());
const JOB_TTL_MS = 30 * 60_000;
const MAX_JOBS = 30;

function newJobId(): string {
  const random = Array.from({ length: 6 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
  return `job_${Date.now().toString(36)}_${random}`;
}

function prune(): void {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs) {
    if (new Date(job.updatedAt).getTime() < cutoff) jobs.delete(id);
  }
  while (jobs.size > MAX_JOBS) {
    const oldest = [...jobs.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    if (!oldest) break;
    jobs.delete(oldest.id);
  }
}

export function publicJob(job: InternalJob): AssistantJob {
  const { runnerJobId: _omit, ...rest } = job;
  void _omit;
  return rest;
}

export function startKohinoorJob(input: {
  prompts: Array<{ style: string; prompt: string }>;
  aspectRatio: "2:3" | "3:4" | "16:9" | "1:1" | "9:16";
  image?: string;
  model?: string;
}): AssistantJob {
  prune();
  const now = new Date().toISOString();
  const job: InternalJob = {
    id: newJobId(),
    kind: "kohinoor_poster",
    status: "queued",
    progress: `Queued ${input.prompts.length} Qwen render(s)`,
    createdAt: now,
    updatedAt: now,
  };
  jobs.set(job.id, job);

  void (async () => {
    job.status = "running";
    job.updatedAt = new Date().toISOString();
    const candidates: KohinoorCandidate[] = [];
    const failures: string[] = [];
    for (const entry of input.prompts) {
      job.progress = `Rendering ${entry.style} · ${input.aspectRatio} via Qwen`;
      job.updatedAt = new Date().toISOString();
      try {
        const image = await kohinoorGenerate({
          prompt: entry.prompt,
          aspectRatio: input.aspectRatio,
          ...(input.image ? { image: input.image } : {}),
          ...(input.model ? { model: input.model } : {}),
        });
        candidates.push({
          style: entry.style,
          prompt: entry.prompt,
          ratio: input.aspectRatio,
          provider: image.provider,
          contentType: image.contentType,
          bytes: image.bytes,
          dataUrl: image.dataUrl,
          ...(image.url ? { url: image.url } : {}),
        });
      } catch (error) {
        failures.push(`${entry.style}: ${(error as Error).message}`);
      }
    }
    if (candidates.length > 0) {
      job.status = "done";
      job.result = { kind: "kohinoor", candidates };
      job.progress = `${candidates.length} Qwen candidate(s) ready`;
    } else {
      job.status = "failed";
      job.error = (failures[0] || "Qwen returned no candidates").slice(0, 600);
      job.progress = "Qwen generation failed";
    }
    job.updatedAt = new Date().toISOString();
  })();

  return publicJob(job);
}

export async function startYtdlpJob(input: {
  url: string;
  mode: "video" | "audio";
  maxHeight?: number;
  subtitles?: boolean;
}): Promise<AssistantJob> {
  prune();
  const now = new Date().toISOString();
  const job: InternalJob = {
    id: newJobId(),
    kind: "ytdlp_download",
    status: "queued",
    progress: "Starting download job",
    createdAt: now,
    updatedAt: now,
  };
  jobs.set(job.id, job);
  try {
    const started = await ytdlpStartDownload(input);
    job.runnerJobId = started.jobId;
    job.status = "running";
    job.progress = "Download queued on runner";
    job.result = { kind: "ytdlp", runnerJobId: started.jobId };
  } catch (error) {
    job.status = "failed";
    job.error = (error as Error).message.slice(0, 500);
    job.progress = "Runner rejected the download";
  }
  job.updatedAt = new Date().toISOString();
  return publicJob(job);
}

export async function getJob(id: string): Promise<AssistantJob | null> {
  if (!/^job_[a-z0-9_]{6,40}$/.test(id)) return null;
  const job = jobs.get(id);
  if (!job) return null;
  if (job.kind === "ytdlp_download" && job.runnerJobId && job.status === "running") {
    try {
      const status = await ytdlpJobStatus(job.runnerJobId);
      job.result = {
        kind: "ytdlp",
        runnerJobId: job.runnerJobId,
        status: status.status,
        progress: status.progress,
        result: status.result,
      };
      job.progress = status.status === "running" ? `Downloading${status.progress ? ` · ${Math.round(status.progress)}%` : ""}` : status.status;
      if (status.status === "done") job.status = "done";
      else if (status.status === "failed") {
        job.status = "failed";
        job.error = status.error || "Download failed";
      }
      job.updatedAt = new Date().toISOString();
    } catch (error) {
      job.updatedAt = new Date().toISOString();
      job.error = (error as Error).message.slice(0, 300);
    }
  }
  return publicJob(job);
}
