import assert from "node:assert/strict";
import test from "node:test";
import {
  assessTitleMatch,
  auditMovie,
  hasWatchLink,
  isEnglishOnly,
  youtubeIdFrom,
  type MovieAuditTarget,
} from "../lib/movie-audit.ts";
import {
  isMovieHidden,
  needsDecision,
  type MovieHealthEntry,
} from "../lib/dead-link.ts";
import { to5W1H } from "../lib/activity-log.ts";
import type { HeroRun } from "../lib/hero-types.ts";

function target(overrides: Partial<MovieAuditTarget> = {}): MovieAuditTarget {
  return {
    id: "5DIVobt06Eg",
    title: "Uri: The Surgical Strike",
    source: "catalog",
    ...overrides,
  };
}

function entry(overrides: Partial<MovieHealthEntry> = {}): MovieHealthEntry {
  return {
    id: "5DIVobt06Eg",
    title: "Uri: The Surgical Strike",
    videoId: "5DIVobt06Eg",
    status: "unverified",
    reason: "Movie audit: flagged",
    checkedAt: "2026-12-19T00:00:00.000Z",
    decision: "pending",
    ...overrides,
  };
}

// --- watch link -----------------------------------------------------------

test("catalogue slug ids have no watch link", () => {
  assert.equal(hasWatchLink(target({ id: "stree" })), false);
  assert.equal(hasWatchLink(target({ id: "pathaan2-upcoming" })), false);
  const findings = auditMovie(target({ id: "stree", title: "Stree" }));
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "no-watch-link");
});

test("bare and re-listed YouTube ids count as a watch link", () => {
  assert.equal(hasWatchLink(target({ id: "J1r5hG9Z91E" })), true);
  assert.equal(hasWatchLink(target({ id: "ePO5M5DE01I_1" })), true);
  assert.equal(auditMovie(target({ id: "J1r5hG9Z91E" })).length, 0);
});

test("db/queue targets need a playable YouTube watchUrl", () => {
  assert.equal(hasWatchLink(target({ source: "db" })), false);
  assert.equal(
    hasWatchLink(target({ source: "db", watchUrl: "https://www.youtube.com/watch?v=J1r5hG9Z91E" })),
    true,
  );
  assert.equal(
    hasWatchLink(target({ source: "db", watchUrl: "https://vimeo.com/12345" })),
    false,
    "non-YouTube links cannot play in MoviePlayer",
  );
  assert.equal(youtubeIdFrom("https://youtu.be/J1r5hG9Z91E?t=10"), "J1r5hG9Z91E");
});

// --- language -------------------------------------------------------------

test("English-only titles are flagged, dubbed/Indian ones are not", () => {
  assert.equal(isEnglishOnly(target({ language: "English" })), true);
  assert.equal(isEnglishOnly(target({ tags: ["1080p", "Hollywood", "Action"] })), true);
  assert.equal(
    isEnglishOnly(target({ tags: ["1080p", "Hollywood", "Hindi Dubbed", "Action"] })),
    false,
    "Hollywood + Hindi Dubbed is the site's normal dubbed upload",
  );
  assert.equal(isEnglishOnly(target({ language: "Hindi", tags: ["Hollywood"] })), false);
  assert.equal(isEnglishOnly(target({ tags: ["Haryanvi", "HD"] })), false);
  assert.equal(isEnglishOnly(target({ tags: ["Korean", "Hindi Dubbed"] })), false);
  assert.equal(isEnglishOnly(target({ tags: ["1080p", "Action"] })), false);
});

test("auditMovie reports both findings together", () => {
  const findings = auditMovie(
    target({ id: "english-only-slug", language: "English", tags: ["Hollywood"] }),
  );
  assert.deepEqual(
    findings.map((finding) => finding.kind).sort(),
    ["english-only", "no-watch-link"],
  );
});

// --- title match ----------------------------------------------------------

test("dubbed/re-upload titles still match the catalogue title", () => {
  assert.equal(assessTitleMatch("Hera Pheri", "Hera Pheri (2000) Full Movie Hindi Dubbed").mismatch, false);
  assert.equal(assessTitleMatch("Uri: The Surgical Strike", "Uri The Surgical Strike Full Movie Hindi").mismatch, false);
});

test("an unrelated video title is a mismatch suspect", () => {
  const result = assessTitleMatch("Hera Pheri", "Funniest Comedy Scenes Compilation 2024");
  assert.equal(result.mismatch, true);
  assert.ok(result.score < 0.5);
});

test("single-word and empty titles never mismatch on their own", () => {
  assert.equal(assessTitleMatch("War", "War 2 Official Trailer").mismatch, false);
  assert.equal(assessTitleMatch("", "anything").mismatch, false);
});

// --- hide semantics -------------------------------------------------------

test("audit-unlisted entries are hidden until the admin says keep", () => {
  assert.equal(isMovieHidden(entry({ audit: { unlisted: true, findings: [], checkedAt: "2026-12-19T00:00:00.000Z" } })), true);
  assert.equal(
    isMovieHidden(
      entry({
        decision: "keep",
        audit: { unlisted: true, findings: [], checkedAt: "2026-12-19T00:00:00.000Z" },
      }),
    ),
    false,
    "admin keep overrides the audit",
  );
  assert.equal(
    isMovieHidden(entry({ audit: { unlisted: false, findings: [], checkedAt: "2026-12-19T00:00:00.000Z" } })),
    false,
  );
  // dead-link behaviour is unchanged
  assert.equal(isMovieHidden(entry({ status: "dead" })), true);
  assert.equal(isMovieHidden(entry({ status: "dead", decision: "keep" })), false);
  assert.equal(isMovieHidden(entry({ status: "ok" })), false);
});

test("audit-unlisted entries need an admin decision", () => {
  assert.equal(needsDecision(entry({ audit: { unlisted: true, findings: [], checkedAt: "2026-12-19T00:00:00.000Z" } })), true);
  assert.equal(
    needsDecision(
      entry({
        decision: "keep",
        audit: { unlisted: true, findings: [], checkedAt: "2026-12-19T00:00:00.000Z" },
      }),
    ),
    false,
    "a decided entry is no longer pending",
  );
  assert.equal(needsDecision(entry({ status: "dead" })), true);
});

// --- activity log ---------------------------------------------------------

test("the activity log renders movie-audit runs", () => {
  const run: HeroRun = {
    id: "audit-1",
    startedAt: "2026-12-19T00:00:00.000Z",
    finishedAt: "2026-12-19T00:01:00.000Z",
    trigger: "deploy",
    kind: "movie-audit",
    scope: "Movie audit · 3 titles",
    provider: "groq",
    status: "partial",
    summary: { total: 3, kept: 1, replaced: 2, pinned: 0, errors: 0 },
    items: [
      { id: "stree", title: "Stree", action: "unlisted", reason: "no-watch-link: slug", rejected: [] },
      { id: "ok", title: "OK", action: "kept", reason: "Clean", rejected: [] },
    ],
  };
  const view = to5W1H(run);
  assert.match(view.what.headline, /Movie audit: 3 checked · 2 unlisted/);
  assert.match(view.how.headline, /mismatch verdict → unlist for admin review/);
});
