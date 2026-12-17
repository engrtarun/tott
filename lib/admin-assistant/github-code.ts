// Live GitHub code read + approved branch commits (Git Data API).
//
// Reads fall back to the bundled snapshot when unavailable. Branch writes are
// hard-gated by GITHUB_CODE_WRITE=true, always target `assistant/<slug>` and
// never main/master.

import { validateCodeChangePath } from "./proposal-rules";

const GITHUB_API = "https://api.github.com";
const API_VERSION = "2022-11-28";

export type GitHubCodeConfig = { token: string; repo: string; baseBranch: string };

export function githubCodeConfig(): GitHubCodeConfig | null {
  const token = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "").trim();
  const repo = (process.env.GITHUB_REPO || "").trim();
  if (!token || !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) return null;
  const baseBranch = (process.env.GITHUB_BRANCH || "main").trim() || "main";
  return { token, repo, baseBranch };
}

function ghHeaders(token: string): Record<string, string> {
  return {
    "User-Agent": "tott-admin-assistant",
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": API_VERSION,
  };
}

async function gh(config: GitHubCodeConfig, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${GITHUB_API}/repos/${config.repo}${path}`, {
    ...init,
    headers: { ...ghHeaders(config.token), ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
}

/** Read the current content of a source file from the configured branch. */
export async function readLiveFile(path: string): Promise<{
  path: string;
  ref: string;
  sha: string;
  content: string;
  htmlUrl?: string;
} | null> {
  const clean = validateCodeChangePath(path);
  const config = githubCodeConfig();
  if (!config) throw new Error("GitHub code access is not configured (GITHUB_TOKEN + GITHUB_REPO)");
  const url = `/contents/${clean.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(config.baseBranch)}`;
  const response = await gh(config, url);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub contents ${response.status}`);
  const body = (await response.json()) as { sha?: string; content?: string; html_url?: string; type?: string };
  if (body.type !== "file" || !body.sha) throw new Error("Path is not a file in GitHub");
  const content = Buffer.from((body.content ?? "").replace(/\n/g, ""), "base64").toString("utf8");
  return {
    path: clean,
    ref: config.baseBranch,
    sha: body.sha,
    content,
    ...(body.html_url ? { htmlUrl: body.html_url } : {}),
  };
}

export function validateAssistantBranch(raw: string): string {
  const branch = raw.trim();
  if (!/^assistant\/[a-z0-9][a-z0-9-]{1,40}$/.test(branch)) {
    throw new Error("Branch must look like assistant/<lowercase-slug>");
  }
  if (branch === "main" || branch === "master") throw new Error("Never commit directly to main");
  return branch;
}

export type CommitResult = {
  branch: string;
  commitSha: string;
  commitUrl?: string;
  files: string[];
  created: boolean;
};

/**
 * Atomically commit files to an `assistant/*` branch using Git Data API:
 * blob → tree (with base_tree) → commit → ref. Never touches main.
 */
export async function commitFilesToBranch(input: {
  branch: string;
  files: Array<{ path: string; content: string }>;
  message: string;
}): Promise<CommitResult> {
  if (process.env.GITHUB_CODE_WRITE !== "true") {
    throw new Error(
      "Code writes are disabled. Set GITHUB_CODE_WRITE=true (and a fine-grained token) to commit approved changes to an assistant branch.",
    );
  }
  const config = githubCodeConfig();
  if (!config) throw new Error("GitHub code access is not configured (GITHUB_TOKEN + GITHUB_REPO)");
  if (input.files.length === 0) throw new Error("No files to commit");
  const branch = validateAssistantBranch(input.branch);

  // Reuse the assistant branch if it exists, otherwise branch from base.
  let parentSha: string | null = null;
  let created = true;
  const existing = await gh(config, `/git/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`);
  if (existing.ok) {
    const ref = (await existing.json()) as { object?: { sha?: string } };
    parentSha = ref.object?.sha ?? null;
    created = false;
  } else if (existing.status !== 404) {
    throw new Error(`GitHub ref lookup ${existing.status}`);
  }
  if (!parentSha) {
    const baseRef = await gh(
      config,
      `/git/ref/heads/${config.baseBranch.split("/").map(encodeURIComponent).join("/")}`,
    );
    if (!baseRef.ok) throw new Error(`GitHub base branch lookup ${baseRef.status}`);
    const ref = (await baseRef.json()) as { object?: { sha?: string } };
    parentSha = ref.object?.sha ?? null;
    if (!parentSha) throw new Error("Base branch has no commit");
  }
  const commitResponse = await gh(config, `/git/commits/${parentSha}`);
  if (!commitResponse.ok) throw new Error(`GitHub commit lookup ${commitResponse.status}`);
  const baseCommit = (await commitResponse.json()) as { tree?: { sha?: string } };
  const baseTree = baseCommit.tree?.sha;
  if (!baseTree) throw new Error("Base commit has no tree");

  const blobs: Array<{ path: string; sha: string }> = [];
  for (const file of input.files) {
    const clean = validateCodeChangePath(file.path);
    if (file.content.length > 200_000) throw new Error(`${clean} exceeds the 200k commit limit`);
    const blob = await gh(config, "/git/blobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: file.content, encoding: "utf-8" }),
    });
    if (!blob.ok) throw new Error(`GitHub blob ${blob.status}: ${(await blob.text()).slice(0, 160)}`);
    const body = (await blob.json()) as { sha?: string };
    if (!body.sha) throw new Error("GitHub blob returned no sha");
    blobs.push({ path: clean, sha: body.sha });
  }

  const treeResponse = await gh(config, "/git/trees", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      base_tree: baseTree,
      tree: blobs.map((blob) => ({ path: blob.path, mode: "100644", type: "blob", sha: blob.sha })),
    }),
  });
  if (!treeResponse.ok) {
    throw new Error(`GitHub tree ${treeResponse.status}: ${(await treeResponse.text()).slice(0, 160)}`);
  }
  const tree = (await treeResponse.json()) as { sha?: string };
  if (!tree.sha) throw new Error("GitHub tree returned no sha");

  const newCommit = await gh(config, "/git/commits", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: `[Skip CI] ${input.message.slice(0, 200)}`,
      tree: tree.sha,
      parents: [parentSha],
    }),
  });
  if (!newCommit.ok) {
    throw new Error(`GitHub commit ${newCommit.status}: ${(await newCommit.text()).slice(0, 160)}`);
  }
  const commit = (await newCommit.json()) as { sha?: string; html_url?: string };
  if (!commit.sha) throw new Error("GitHub commit returned no sha");

  const refResponse = created
    ? await gh(config, "/git/refs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }),
      })
    : await gh(config, `/git/refs/heads/${branch.split("/").map(encodeURIComponent).join("/")}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sha: commit.sha, force: false }),
      });
  if (!refResponse.ok) {
    throw new Error(`GitHub ref update ${refResponse.status}: ${(await refResponse.text()).slice(0, 160)}`);
  }

  return {
    branch,
    commitSha: commit.sha,
    ...(commit.html_url ? { commitUrl: commit.html_url } : {}),
    files: blobs.map((blob) => blob.path),
    created,
  };
}
