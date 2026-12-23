import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyRestrictions,
  expectedAudioLanguages,
  primaryRestriction,
  verifyReupload,
  type ReuploadMeta,
} from "../lib/dead-link.ts";
import { verifyCandidate, type VideoMeta } from "../lib/trailer-verifier.ts";
import type { HeroItem } from "../lib/hero-types.ts";

function meta(overrides: Partial<ReuploadMeta> = {}): ReuploadMeta {
  return {
    videoId: "abc123DEF45",
    title: "Uri The Surgical Strike 2019 Full Movie",
    channel: "RSVP Movies",
    durationSeconds: 130 * 60,
    playable: true,
    embeddable: true,
    ...overrides,
  };
}

test("expectedAudioLanguages constrains Indian titles and leavesHollywood open", () => {
  assert.deepEqual(expectedAudioLanguages({ tags: ["Hindi"] }), ["hi"]);
  assert.deepEqual(expectedAudioLanguages({ tags: ["Haryanvi"] }), ["hi"]);
  assert.deepEqual(expectedAudioLanguages({ tags: ["Bollywood"] }), ["hi"]);
  assert.deepEqual(expectedAudioLanguages({ language: "Tamil" }), ["ta"]);
  assert.deepEqual(expectedAudioLanguages({ tags: ["Hollywood", "Hindi Dubbed"] }), ["hi"]);
  // Untagged foreign originals are allowed in their original language.
  assert.deepEqual(expectedAudioLanguages({ tags: ["Hollywood"] }), []);
  assert.deepEqual(expectedAudioLanguages({ tags: ["Korean"] }), []);
});

test("classifyRestrictions detects bot check without marking sign-in required", () => {
  const restrictions = classifyRestrictions({
    ...meta(),
    botBlocked: true,
    error: "Sign in to confirm you're not a bot",
  });
  assert.equal(restrictions.length, 1);
  assert.equal(restrictions[0].kind, "bot-check");
  assert.equal(restrictions[0].blocking, false);
});

test("classifyRestrictions detects age, sign-in and region blocks as blocking", () => {
  const age = classifyRestrictions({
    ...meta(),
    ageRestricted: true,
    error: "Age-restricted video",
  });
  assert.ok(age.some((item) => item.kind === "age-restricted" && item.blocking));

  const signIn = classifyRestrictions({
    ...meta(),
    playable: false,
    requiresSignIn: true,
  });
  assert.ok(signIn.some((item) => item.kind === "sign-in-required" && item.blocking));

  const region = classifyRestrictions({
    ...meta(),
    playable: false,
    error: "This video is not available in your country",
  });
  assert.ok(region.some((item) => item.kind === "region-blocked" && item.blocking));
});

test("classifyRestrictions flags wrong audio language only when audio is known", () => {
  const wrong = classifyRestrictions({
    ...meta(),
    tags: ["Hindi"],
    defaultAudioLanguage: "en",
  });
  assert.ok(wrong.some((item) => item.kind === "wrong-language" && item.blocking));

  const right = classifyRestrictions({
    ...meta(),
    tags: ["Hindi"],
    defaultAudioLanguage: "hi",
  });
  assert.equal(right.length, 0);

  // Unknown default audio language cannot be judged as wrong.
  const unknown = classifyRestrictions({ ...meta(), tags: ["Hindi"] });
  assert.equal(unknown.length, 0);

  // Untagged Hollywood original in English is fine.
  const english = classifyRestrictions({
    ...meta(),
    tags: ["Hollywood"],
    defaultAudioLanguage: "en",
  });
  assert.equal(english.length, 0);
});

test("primaryRestriction prefers a blocking restriction over bot-check", () => {
  const primary = primaryRestriction([
    { kind: "bot-check", blocking: false, detail: "bot" },
    { kind: "age-restricted", blocking: true, detail: "age" },
    { kind: "wrong-language", blocking: true, detail: "lang" },
  ]);
  assert.equal(primary?.kind, "age-restricted");
  assert.equal(
    primaryRestriction([{ kind: "bot-check", blocking: false, detail: "bot" }])?.kind,
    "bot-check",
  );
});

test("verifyReupload rejects age, sign-in, bot and wrong-language candidates", () => {
  const movie = { id: "5DIVobt06Eg", title: "Uri: The Surgical Strike", year: 2019 };

  const age = verifyReupload(movie, meta({ ageRestricted: true }));
  assert.equal(age.accepted, false);
  assert.ok(age.failures.some((failure) => /age restriction/i.test(failure)));

  const signIn = verifyReupload(movie, meta({ playable: false, requiresSignIn: true }));
  assert.equal(signIn.accepted, false);
  assert.ok(signIn.failures.some((failure) => /sign-in|LOGIN_REQUIRED/i.test(failure)));

  const bot = verifyReupload(movie, meta({ botBlocked: true }));
  assert.equal(bot.accepted, false);
  assert.ok(bot.failures.some((failure) => /bot check/i.test(failure)));

  const wrongLanguage = verifyReupload(
    { ...movie, tags: ["Hindi"] },
    meta({ defaultAudioLanguage: "en" }),
  );
  assert.equal(wrongLanguage.accepted, false);
  assert.ok(wrongLanguage.failures.some((failure) => /audio language/i.test(failure)));

  const rightLanguage = verifyReupload(
    { ...movie, tags: ["Hindi"] },
    meta({ defaultAudioLanguage: "hi" }),
  );
  assert.equal(rightLanguage.accepted, true, rightLanguage.failures.join("; "));
});

const trailerItem: HeroItem = {
  id: "dune-part-three-movie",
  title: "DUNE: PART THREE",
  badge: "EPIC FINALE",
  genre: "English | Hindi | Sci-Fi",
  description: "A TOTT GRAND PRESENTATION",
  certification: "U/A 16+",
  year: 2026,
  trailer: {
    youtubeId: "WTBnlP4IRRo",
    match: ["dune", "part three"],
    channels: ["Warner Bros. India"],
    requireHindi: true,
    minPublishedAt: "2025-01-01",
  },
};

function trailerMeta(overrides: Partial<VideoMeta> = {}): VideoMeta {
  return {
    videoId: "WTBnlP4IRRo",
    title: "Dune: Part Three | Official Hindi Trailer | Warner Bros. India",
    channel: "Warner Bros. India",
    durationSeconds: 168,
    publishedAt: "2026-11-10T10:00:00.000Z",
    description: "Dune Part Three in cinemas. Hindi version.",
    defaultAudioLanguage: "hi",
    playable: true,
    embeddable: true,
    ...overrides,
  };
}

test("verifyCandidate rejects restricted trailer candidates", () => {
  const now = new Date("2026-12-14T00:00:00.000Z");
  for (const [flag, message] of [
    ["ageRestricted", /age-restricted/],
    ["requiresSignIn", /requires sign-in/],
    ["botBlocked", /bot check/],
    ["regionBlocked", /region-blocked/],
  ] as const) {
    const result = verifyCandidate(trailerItem, trailerMeta({ [flag]: true }), { now });
    assert.equal(result.accepted, false, `${flag} should reject`);
    assert.match(result.failures.join("; "), message);
  }
  // Non-restricted meta still passes, proving the fixture is valid.
  const ok = verifyCandidate(trailerItem, trailerMeta(), { now, confidence: 0.9 });
  assert.equal(ok.accepted, true, ok.failures.join("; "));
});
