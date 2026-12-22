import assert from "node:assert/strict";
import test from "node:test";
import {
  buildHistoryExclusionKeys,
  candidateExclusionVariants,
  cleanCandidateTitle,
  collectPromptExclusionTitles,
  decidePosterAction,
  enrichCandidateWithFacts,
  evaluateGeneratedPoster,
  evaluatePlannerMovieUpload,
  evaluatePosterSource,
  hasHindiSignal,
  isSuspiciousDescription,
  isTitleExcluded,
  isTransientRejectionReason,
  matchCandidateToFacts,
  normalizeTitleKey,
  parseDiscoveryUploadTitle,
  parseOmdbFacts,
  parseRuntimeMinutes,
  parseWikipediaFilmFacts,
  pickImdbSuggestionPoster,
  plannerNeedsHindiSignal,
  rankWikipediaFilmPages,
  stripTrailingCandidateYear,
  uploadTitleMatchesMovie,
  validateCandidateTitle,
  type QualityFacts,
} from "../lib/upcoming-quality.ts";

const JANNAT_FACTS: QualityFacts = {
  source: "wikipedia-en",
  title: "Jannat",
  year: "2008",
  runtimeMinutes: 140,
  language: "Hindi",
  director: "Kunal Deshmukh",
  overview: "Jannat is a 2008 Indian Hindi-language romantic crime film directed by Kunal Deshmukh.",
};

const MURDER2_FACTS: QualityFacts = {
  source: "wikipedia-en",
  title: "Murder 2",
  year: "2011",
  runtimeMinutes: 130,
  language: "Hindi",
  genre: "Thriller",
  overview: "Murder 2 is a 2011 Indian Hindi-language neo-noir psychological thriller film.",
};

const INCEPTION_FACTS: QualityFacts = {
  source: "wikipedia-en",
  title: "Inception",
  year: "2010",
  runtimeMinutes: 148,
  language: "English",
  overview: "Inception is a 2010 science fiction heist film written and directed by Christopher Nolan.",
};

function upload(overrides: Partial<Parameters<typeof evaluatePlannerMovieUpload>[0]["upload"]> = {}) {
  return {
    videoId: "AbCdEfGhIjK",
    title: "Jannat 2008 Full Movie HD",
    description: "Watch the complete film in Hindi.",
    channel: "Goldmines Movies",
    durationSeconds: 140 * 60,
    playable: true,
    embeddable: true,
    live: false,
    defaultAudioLanguage: "hi",
    ...overrides,
  };
}

/* ----------------------------- title + history ---------------------------- */

test("title keys and exclusion variants normalize case, punctuation and leading The", () => {
  assert.equal(normalizeTitleKey("The Dark Knight & Co.!"), "thedarkknightandco");
  assert.deepEqual(candidateExclusionVariants("The Dark Knight"), ["thedarkknight", "darkknight"]);
  assert.equal(normalizeTitleKey("Jannat 2"), "jannat2");
  assert.equal(normalizeTitleKey("बधाई हो"), "बधाईहो");

  const keys = buildHistoryExclusionKeys({
    catalogTitles: ["The Dark Knight", "Sholay"],
    items: [{ title: "Kantara" }],
  });
  assert.equal(isTitleExcluded("Dark Knight", keys), true);
  assert.equal(isTitleExcluded("KANTARA!", keys), true);
  assert.equal(isTitleExcluded("The Dark Knight Rises", keys), false);
});

test("history exclusion includes recent rejected run titles but forgets very old ones", () => {
  const now = Date.parse("2026-12-18T12:00:00.000Z");
  const recent = new Date(now - 2 * 60 * 60 * 1000).toISOString();
  const old = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  const keys = buildHistoryExclusionKeys({
    catalogTitles: ["Catalog Film"],
    items: [{ title: "Queued Film" }],
    runs: [
      { startedAt: recent, kind: "prepare", items: [{ title: "Rejected Today" }] },
      { startedAt: old, kind: "prepare", items: [{ title: "Forgotten Rejection" }] },
    ],
    nowMs: now,
    rejectedRetentionDays: 7,
  });
  assert.equal(isTitleExcluded("Rejected Today", keys), true);
  assert.equal(isTitleExcluded("Forgotten Rejection", keys), false);
  assert.equal(isTitleExcluded("Catalog Film", keys), true);
  assert.equal(isTitleExcluded("Queued Film", keys), true);
});

test("prompt exclusions list queued/catalog titles as existing and failed runs as rejected", () => {
  const now = Date.parse("2026-12-18T12:00:00.000Z");
  const startedAt = new Date(now - 60 * 60 * 1000).toISOString();
  const titles = collectPromptExclusionTitles({
    catalogTitles: ["Sholay", "Queued Film"],
    items: [{ title: "Queued Film" }],
    runs: [
      {
        startedAt,
        kind: "prepare",
        items: [
          { title: "Shree 420", action: "rejected" },
          { title: "Night of the Living Dead", action: "failed" },
          { title: "Muthal Mariyathai", action: "rejected" },
        ],
      },
    ],
    nowMs: now,
  });
  assert.ok(titles.existing.includes("Queued Film"));
  assert.ok(titles.existing.includes("Sholay"));
  assert.ok(titles.recentRejected.includes("Shree 420"));
  assert.ok(titles.recentRejected.includes("Night of the Living Dead"));
  // Each title appears once across both lists.
  const combined = [...titles.existing, ...titles.recentRejected];
  assert.equal(combined.filter((title) => title === "Shree 420").length, 1);
  assert.equal(combined.filter((title) => title === "Queued Film").length, 1);
});

test("transient quota/network rejections do not poison future planner history", () => {
  const now = Date.parse("2026-12-19T02:00:00.000Z");
  const startedAt = new Date(now - 30 * 60 * 1000).toISOString();
  const runs = [
    {
      startedAt,
      kind: "prepare",
      items: [
        {
          title: "Dhoom 2",
          action: "rejected",
          reason: "Trailer not verified: trailer search failed: YouTube search API returned 429",
        },
        {
          title: "Krrish",
          action: "rejected",
          reason: "Asset gate rejected: movie metadata unavailable",
        },
        {
          title: "Fake Review Movie",
          action: "rejected",
          reason: "Web check failed: not verified on Wikipedia/OMDb",
        },
      ],
    },
  ];
  const keys = buildHistoryExclusionKeys({ runs, nowMs: now });
  assert.equal(isTitleExcluded("Dhoom 2", keys), false);
  assert.equal(isTitleExcluded("Krrish", keys), false);
  assert.equal(isTitleExcluded("Fake Review Movie", keys), true);
  const titles = collectPromptExclusionTitles({ runs, nowMs: now });
  assert.equal(titles.recentRejected.includes("Dhoom 2"), false);
  assert.equal(titles.recentRejected.includes("Fake Review Movie"), true);
  assert.equal(titles.existing.includes("Dhoom 2"), false);
});

test("image-provider quota and auth failures do not blacklist proposed films", () => {
  const now = Date.parse("2026-12-22T15:00:00.000Z");
  const reason =
    'Asset gate rejected: imdb 1000x1500 ref (quality 82): Poster generation failed: Workers AI failed (4006: you have used up your daily free allocation of 10,000 neurons, please upgrade to Cloudflare\'s Workers Paid plan if you would like to continue usage.); Qwen bridge fallback failed (401: {"error":{"message":"The qwen provider needs QWEN_TOKEN. Anonymous guest access is blocked by Qwen risk control."}})';
  assert.equal(isTransientRejectionReason(reason), true);
  assert.equal(
    isTransientRejectionReason("Asset gate rejected: poster vision rejected generated image (score 31/100: cluttered)"),
    false,
  );
  const runs = [
    {
      startedAt: "2026-12-22T09:22:51.651Z",
      kind: "prepare",
      items: [{ title: "Sholay", action: "rejected", reason }],
    },
  ];
  const keys = buildHistoryExclusionKeys({ runs, nowMs: now });
  assert.equal(isTitleExcluded("Sholay", keys), false);
  const titles = collectPromptExclusionTitles({ runs, nowMs: now });
  assert.equal(titles.recentRejected.includes("Sholay"), false);
  assert.equal(titles.existing.includes("Sholay"), false);
});

test("candidate title validation rejects review/upload junk and keeps real film titles", () => {
  for (const bad of [
    "Jannat [review]",
    "Jannat [Review]",
    "Jannat Full Movie",
    "Jannat | Review",
    "Jannat Official Trailer",
    "Jannat Explained",
    "Jannat Movie Review",
    "Jannat (2008) Full Movie HD",
    "https://youtube.com/watch?v=xyz",
    "X",
    "",
  ]) {
    assert.equal(validateCandidateTitle(bad).ok, false, `expected reject: ${bad}`);
  }
  for (const good of [
    "Jannat",
    "Murder 2",
    "Toy Story",
    "Song of the Sea",
    "12th Fail",
    "बधाई हो",
    "Main Ladega",
  ]) {
    assert.equal(validateCandidateTitle(good).ok, true, `expected accept: ${good}`);
  }
  assert.equal(cleanCandidateTitle("  'Jannat (2008)'  "), "Jannat");
  assert.equal(stripTrailingCandidateYear("Jannat 2008", "2008"), "Jannat");
  assert.equal(stripTrailingCandidateYear("Jannat 2", "2012"), "Jannat 2");
  assert.equal(validateCandidateTitle("Lucky Baskhar Hindi").title, "Lucky Baskhar");
  assert.equal(validateCandidateTitle("Hindi Medium").title, "Hindi Medium");
});

/* --------------------------- sequel-safe matching ------------------------- */

test("uploadTitleMatchesMovie is sequel-safe", () => {
  assert.equal(uploadTitleMatchesMovie("Jannat", "Jannat 2008 Full Movie HD"), true);
  assert.equal(uploadTitleMatchesMovie("Jannat", "Jannat 2 Full Movie HD"), false);
  assert.equal(uploadTitleMatchesMovie("Jannat 2", "Jannat 2 2012 Full Movie"), true);
  assert.equal(uploadTitleMatchesMovie("Jannat 2", "Jannat Full Movie"), false);
  assert.equal(uploadTitleMatchesMovie("Murder 2", "Murder 2 2011 Full Movie HD"), true);
  assert.equal(uploadTitleMatchesMovie("Murder 2", "Murder Full Movie"), false);
  assert.equal(uploadTitleMatchesMovie("The Dark Knight", "Dark Knight Full Movie HD"), true);
  assert.equal(uploadTitleMatchesMovie("Toy Story", "Toy Story Full Movie HD"), true);
  assert.equal(uploadTitleMatchesMovie("Kantara", "Kantara 2022 Full Movie"), true);
});

test("uploadTitleMatchesMovie handles chaptered titles and Devanagari aliases", () => {
  // Chapter 1 matches the chapter form, compact sequel form, base-only title
  // and Devanagari transliteration.
  assert.equal(
    uploadTitleMatchesMovie("K.G.F: Chapter 1", "KGF Chapter 1 Full Movie HD"),
    true,
  );
  assert.equal(uploadTitleMatchesMovie("K.G.F: Chapter 1", "KGF 1 Full Movie"), true);
  assert.equal(uploadTitleMatchesMovie("K.G.F: Chapter 1", "KGF Full Movie"), true);
  assert.equal(
    uploadTitleMatchesMovie("K.G.F: Chapter 1", "K.G.F: Chapter 1 Full Hindi Movie"),
    true,
  );
  assert.equal(
    uploadTitleMatchesMovie(
      "K.G.F: Chapter 1",
      "के.जी.एफ: चैप्टर १ फुल मूवी",
    ),
    true,
  );
  // A different chapter/sequel must never match chapter 1.
  assert.equal(uploadTitleMatchesMovie("K.G.F: Chapter 1", "KGF 2 Full Movie"), false);
  assert.equal(
    uploadTitleMatchesMovie("K.G.F: Chapter 1", "KGF Chapter 2 Full Movie"),
    false,
  );
  assert.equal(
    uploadTitleMatchesMovie("K.G.F: Chapter 1", "KGF Part 2 Full Movie"),
    false,
  );
  assert.equal(
    uploadTitleMatchesMovie("K.G.F: Chapter 1", "के.जी.एफ: चैप्टर २ फुल मूवी"),
    false,
  );
  assert.equal(uploadTitleMatchesMovie("K.G.F: Chapter 1", "KGF10 Full Movie"), false);

  // Chapter 2 matches only chapter 2 (in either wording), never base/chapter 1.
  assert.equal(
    uploadTitleMatchesMovie("K.G.F: Chapter 2", "KGF Chapter 2 Full Movie"),
    true,
  );
  assert.equal(uploadTitleMatchesMovie("K.G.F: Chapter 2", "KGF 2 Full Movie"), true);
  assert.equal(uploadTitleMatchesMovie("K.G.F: Chapter 2", "KGF Full Movie"), false);
  assert.equal(
    uploadTitleMatchesMovie("K.G.F: Chapter 2", "KGF Chapter 1 Full Movie"),
    false,
  );
  // A numeric title like "KGF 2" also matches the "Chapter 2" wording.
  assert.equal(uploadTitleMatchesMovie("KGF 2", "KGF Chapter 2 Full Movie"), true);
  assert.equal(uploadTitleMatchesMovie("KGF 2", "KGF Chapter 1 Full Movie"), false);
  // Multi-digit sequel numbers do not collide with single-digit chapters.
  assert.equal(uploadTitleMatchesMovie("Jannat 2", "Jannat 20 Full Movie"), false);
});

/* --------------------------- full-movie gate ------------------------------ */

test("planner movie gate accepts a verified full-movie upload", () => {
  const verdict = evaluatePlannerMovieUpload({
    candidate: {
      title: "Jannat",
      year: "2008",
      language: "Hindi",
      genre: "Romantic thriller",
      description: "Fake [review] description",
    },
    facts: JANNAT_FACTS,
    upload: upload(),
  });
  assert.equal(verdict.accepted, true, verdict.failures.join("; "));
  assert.ok(verdict.score >= 90);
  assert.equal(verdict.signals.fullMovieMarker, true);
  assert.equal(verdict.signals.titleStarts, true);
  assert.equal(verdict.signals.runtimeRatio, 1);
  assert.equal(verdict.signals.trustedChannel, true);
});

test("planner movie gate rejects the Interstellar Malayalam explanation upload", () => {
  const verdict = evaluatePlannerMovieUpload({
    candidate: { title: "Interstellar", year: "2014", language: "English" },
    facts: { ...INCEPTION_FACTS, title: "Interstellar", year: "2014", runtimeMinutes: 169 },
    upload: upload({
      title: "Interstellar (2014) Malayalam Explanation | Sci-Fi Movie Explained | CinemaStellar",
      description: "Interstellar movie explained in Malayalam.",
      channel: "CinemaStellar",
      durationSeconds: 2092,
      defaultAudioLanguage: "ml",
    }),
  });
  assert.equal(verdict.accepted, false);
  const joined = verdict.failures.join(" ");
  assert.match(joined, /Full Movie marker/);
  assert.match(joined, /explanation|explained/i);
});

test("planner movie gate rejects Jannat upload whose description admits it is a review", () => {
  const verdict = evaluatePlannerMovieUpload({
    candidate: { title: "Jannat", year: "2008", language: "Hindi" },
    facts: JANNAT_FACTS,
    upload: upload({
      title: "Jannat 2008 Full Movie HD | Emraan Hashmi | Sonal Chauhan",
      description:
        "Note:- This is not a full movie this is just a review of movie Jannat. Full movie story explained in Hindi.",
    }),
  });
  assert.equal(verdict.accepted, false);
  assert.ok(verdict.failures.some((failure) => failure.includes("not the full movie")));
});

test("planner movie gate rejects Murder 2 story-explainer with wrong runtime", () => {
  const verdict = evaluatePlannerMovieUpload({
    candidate: { title: "Murder 2", year: "2011", language: "Hindi" },
    facts: MURDER2_FACTS,
    upload: upload({
      title: "Murder 2 2011 Full Movie HD | Emraan Hashmi",
      description: "Video Highlights: Full Movie Story Explained | complete story Hindi mein explained.",
      channel: "Filmy Explainer",
      durationSeconds: 6389,
      defaultAudioLanguage: "hi",
    }),
  });
  assert.equal(verdict.accepted, false);
  const joined = verdict.failures.join(" ");
  assert.match(joined, /review\/explainer|not the full movie/i);
  assert.match(joined, /82% of the verified 130m|of the verified 130m/);
});

test("planner movie gate rejects Inception commentary upload with short runtime", () => {
  const verdict = evaluatePlannerMovieUpload({
    candidate: { title: "Inception", year: "2010", language: "English" },
    facts: INCEPTION_FACTS,
    upload: upload({
      title: "Inception 2010 Full Movie HD In Hindi Dubbed",
      description: "In this video, we have commentary on this movie before the story.",
      channel: "Movie Commentary Hub",
      durationSeconds: 7650,
      defaultAudioLanguage: "hi",
    }),
  });
  assert.equal(verdict.accepted, false);
  const joined = verdict.failures.join(" ");
  assert.match(joined, /commentary|not the full movie/);
  assert.match(joined, /86% of the verified 148m/);
});

test("planner movie gate requires Hindi availability for non-Hindi origin picks", () => {
  const englishOnly = evaluatePlannerMovieUpload({
    candidate: { title: "Inception", year: "2010", language: "English" },
    facts: INCEPTION_FACTS,
    upload: upload({
      title: "Inception 2010 Full Movie HD",
      description: "The complete film in English.",
      channel: "Warner Bros. Pictures",
      durationSeconds: 148 * 60,
      defaultAudioLanguage: "en",
    }),
  });
  assert.equal(englishOnly.accepted, false);
  assert.ok(englishOnly.failures.some((failure) => failure.includes("no Hindi")));

  const hindi = evaluatePlannerMovieUpload({
    candidate: { title: "Inception", year: "2010", language: "English" },
    facts: INCEPTION_FACTS,
    upload: upload({
      title: "Inception 2010 Full Movie HD In Hindi Dubbed",
      description: "Watch Inception full movie in Hindi.",
      channel: "Goldmines Movies",
      durationSeconds: 148 * 60,
      defaultAudioLanguage: "hi",
    }),
  });
  assert.equal(hindi.accepted, true, hindi.failures.join("; "));
});

test("planner accepts any industry/country when the full upload is in Hindi", () => {
  const chineseFacts: QualityFacts = {
    source: "wikipedia-en",
    title: "The Wandering Earth",
    year: "2019",
    runtimeMinutes: 125,
    language: "Chinese",
    overview: "The Wandering Earth is a 2019 Chinese science fiction film.",
  };
  const hindiDubbed = evaluatePlannerMovieUpload({
    candidate: { title: "The Wandering Earth", year: "2019", language: "Chinese" },
    facts: chineseFacts,
    upload: upload({
      title: "The Wandering Earth 2019 Full Movie In Hindi Dubbed",
      description: "Watch The Wandering Earth full movie in Hindi.",
      channel: "Goldmines Movies",
      durationSeconds: 125 * 60,
      defaultAudioLanguage: "hi",
    }),
  });
  assert.equal(hindiDubbed.accepted, true, hindiDubbed.failures.join("; "));

  const animeFacts: QualityFacts = {
    source: "wikipedia-en",
    title: "Your Name",
    year: "2016",
    runtimeMinutes: 106,
    language: "Japanese",
    overview: "Your Name is a 2016 Japanese animated film.",
  };
  const animeHindi = evaluatePlannerMovieUpload({
    candidate: { title: "Your Name", year: "2016", language: "Japanese" },
    facts: animeFacts,
    upload: upload({
      title: "Your Name 2016 Full Movie Hindi Dubbed | Anime Movie HD",
      description: "Your Name full movie in Hindi.",
      channel: "Goldmines Movies",
      durationSeconds: 106 * 60,
      defaultAudioLanguage: "hi",
    }),
  });
  assert.equal(animeHindi.accepted, true, animeHindi.failures.join("; "));

  const englishOnly = evaluatePlannerMovieUpload({
    candidate: { title: "The Wandering Earth", year: "2019", language: "Chinese" },
    facts: chineseFacts,
    upload: upload({
      title: "The Wandering Earth 2019 Full Movie HD",
      description: "The complete film in Chinese.",
      channel: "Warner Bros. Pictures",
      durationSeconds: 125 * 60,
      defaultAudioLanguage: "zh",
    }),
  });
  assert.equal(englishOnly.accepted, false);
  assert.ok(englishOnly.failures.some((failure) => failure.includes("no Hindi")));
});

test("planner enforces Hindi audio/dub from verified facts even if the model mislabels the language", () => {
  const facts: QualityFacts = {
    source: "wikipedia-en",
    title: "Parasite",
    year: "2019",
    runtimeMinutes: 132,
    language: "Korean",
    overview: "Parasite is a 2019 South Korean thriller film.",
  };
  assert.equal(plannerNeedsHindiSignal({ language: "Hindi", factsLanguage: "Korean" }), true);
  assert.equal(plannerNeedsHindiSignal({ language: "Hindi", factsLanguage: undefined }), false);
  assert.equal(plannerNeedsHindiSignal({ language: "Korean", factsLanguage: undefined }), true);
  assert.equal(plannerNeedsHindiSignal({ language: "Korean", factsLanguage: "Korean" }), true);
  assert.equal(plannerNeedsHindiSignal({ language: "Hindi", factsLanguage: "Hindi" }), false);
  assert.equal(plannerNeedsHindiSignal({ language: "Haryanvi", factsLanguage: "Haryanvi" }), false);

  const originalOnly = evaluatePlannerMovieUpload({
    candidate: { title: "Parasite", year: "2019", language: "Hindi" },
    facts,
    upload: upload({
      title: "Parasite 2019 Full Movie HD",
      description: "The complete Korean film with English subtitles.",
      channel: "NEON",
      durationSeconds: 132 * 60,
      defaultAudioLanguage: "ko",
    }),
  });
  assert.equal(originalOnly.accepted, false);
  assert.ok(originalOnly.failures.some((failure) => failure.includes("no Hindi")));

  const hindiDub = evaluatePlannerMovieUpload({
    candidate: { title: "Parasite", year: "2019", language: "Korean" },
    facts,
    upload: upload({
      title: "Parasite 2019 Full Movie Hindi Dubbed",
      description: "Parasite full movie in Hindi.",
      channel: "Goldmines Movies",
      durationSeconds: 132 * 60,
      defaultAudioLanguage: "hi",
    }),
  });
  assert.equal(hindiDub.accepted, true, hindiDub.failures.join("; "));
});

test("planner movie gate accepts Toy Story (title word Story is not an explainer marker)", () => {
  const verdict = evaluatePlannerMovieUpload({
    candidate: { title: "Toy Story", year: "1995", language: "English" },
    facts: {
      source: "wikipedia-en",
      title: "Toy Story",
      year: "1995",
      runtimeMinutes: 81,
      language: "English",
    },
    upload: upload({
      title: "Toy Story 1995 Full Movie In Hindi HD",
      description: "Toy Story full movie in Hindi.",
      channel: "Goldmines Movies",
      durationSeconds: 81 * 60,
      defaultAudioLanguage: "hi",
    }),
  });
  assert.equal(verdict.accepted, true, verdict.failures.join("; "));
});

test("full-movie markers accept common full upload wordings", () => {
  for (const title of [
    "Jannat 2008 Full Movie HD",
    "Jannat Full Hindi Movie",
    "Jannat Complete Movie",
    "Watch Full Movie Jannat",
    "Jannat पूरी फिल्म",
    "Jannat फुल मूवी",
    "Jannat सम्पूर्ण फिल्म",
  ]) {
    const verdict = evaluatePlannerMovieUpload({
      candidate: { title: "Jannat", year: "2008", language: "Hindi" },
      facts: JANNAT_FACTS,
      upload: upload({ title, description: "Watch the complete film in Hindi." }),
    });
    assert.equal(verdict.signals.fullMovieMarker, true, `expected marker: ${title}`);
    assert.equal(verdict.failures.includes("upload title has no explicit Full Movie marker"), false);
  }
});

test("planner movie gate rejects a too-short upload below score threshold", () => {
  const verdict = evaluatePlannerMovieUpload({
    candidate: { title: "Jannat", year: "2008", language: "Hindi" },
    facts: JANNAT_FACTS,
    upload: upload({
      title: "Jannat 2008 Full Movie HD",
      description: "Short version.",
      channel: "Random Uploads",
      durationSeconds: 46 * 60,
      defaultAudioLanguage: "hi",
    }),
  });
  assert.equal(verdict.accepted, false);
  assert.match(verdict.failures.join(" "), /quality score|verified 140m/);
});

/* -------------------------- facts matching + enrichment ------------------- */

test("matchCandidateToFacts rejects wrong title and wrong year", () => {
  assert.equal(matchCandidateToFacts({ title: "Jannat", year: "2008" }, JANNAT_FACTS).ok, true);
  assert.equal(matchCandidateToFacts({ title: "Jannat 2", year: "2008" }, JANNAT_FACTS).ok, false);
  const wrongYear = matchCandidateToFacts({ title: "Jannat", year: "2015" }, JANNAT_FACTS);
  assert.equal(wrongYear.ok, false);
  assert.match(wrongYear.failures.join(" "), /year mismatch/);
  assert.equal(matchCandidateToFacts({ title: "Jannat", year: "2009" }, JANNAT_FACTS).ok, true);
  assert.equal(matchCandidateToFacts({ title: "Jannat", year: "2008" }, null).ok, true);
});

test("enrichCandidateWithFacts replaces model hallucinations with web synopsis", () => {
  const candidate = {
    title: "Jannat",
    year: "2008",
    description: "Jannat full movie review blockbuster 500 crore.",
    language: "Hindi",
    genre: "",
    director: "",
    stars: "",
  };
  const enriched = enrichCandidateWithFacts(candidate, JANNAT_FACTS);
  assert.equal(enriched.description, JANNAT_FACTS.overview);
  assert.equal(enriched.director, "Kunal Deshmukh");
  assert.equal(enriched.year, "2008");
  assert.ok(!enriched.description!.toLowerCase().includes("500 crore"));
  assert.equal(isSuspiciousDescription("Jannat Full Movie Review"), true);
  assert.equal(isSuspiciousDescription("A romantic crime film set in the world of cricket."), false);
});

/* ----------------------------- Wikipedia parser --------------------------- */

test("Wikipedia film infobox parser extracts facts and rejects non-film pages", () => {
  const wikitext = [
    "{{Infobox film",
    "| name = Jannat",
    "| director = Kunal Deshmukh",
    "| starring = Emraan Hashmi, Sonal Chauhan",
    "| released = {{Film date|df=y|2008|05|16}}",
    "| runtime = 140 minutes",
    "| language = Hindi",
    "| genre = Romantic thriller",
    "}}",
    "'''Jannat''' is a 2008 Indian Hindi-language romantic crime film directed by Kunal Deshmukh.",
  ].join("\n");
  const facts = parseWikipediaFilmFacts({
    pageTitle: "Jannat (2008 film)",
    extract:
      "Jannat is a 2008 Indian Hindi-language romantic crime film directed by Kunal Deshmukh.",
    wikitext,
    source: "wikipedia-en",
    url: "https://en.wikipedia.org/wiki/Jannat_(2008_film)",
  });
  assert.ok(facts);
  assert.equal(facts!.title, "Jannat");
  assert.equal(facts!.year, "2008");
  assert.equal(facts!.runtimeMinutes, 140);
  assert.equal(facts!.director, "Kunal Deshmukh");
  assert.equal(facts!.language, "Hindi");
  assert.match(facts!.overview ?? "", /^Jannat is a 2008 Indian Hindi-language/);

  const album = parseWikipediaFilmFacts({
    pageTitle: "Jannat (album)",
    extract: "Jannat is a 2008 album by a band.",
    wikitext: "{{Infobox album\n| name = Jannat\n| released = 2008\n}}",
    source: "wikipedia-en",
  });
  assert.equal(album, null);
});

test("Wikipedia page ranking picks the exact title/year film", () => {
  const pages = [
    {
      title: "Jannat (soundtrack)",
      extract: "Jannat is the soundtrack album of the 2008 film.",
      wikitext: "{{Infobox album|released=2008}}",
    },
    {
      title: "Jannat (2008 film)",
      extract: "Jannat is a 2008 Indian Hindi-language film.",
      wikitext: "{{Infobox film\n| released = 2008\n| runtime = 140 minutes\n}}",
    },
    {
      title: "Jannat 2",
      extract: "Jannat 2 is a 2012 Indian Hindi-language film.",
      wikitext: "{{Infobox film\n| released = 2012\n| runtime = 150 minutes\n}}",
    },
  ];
  const ranked = rankWikipediaFilmPages(
    { title: "Jannat", year: "2008" },
    pages,
    "wikipedia-en",
  );
  assert.ok(ranked);
  assert.equal(ranked!.facts.title, "Jannat");
  assert.equal(ranked!.facts.year, "2008");
  assert.ok(ranked!.score >= 120);

  assert.equal(
    rankWikipediaFilmPages({ title: "Unrelated", year: "2008" }, pages, "wikipedia-en"),
    null,
  );
});

test("runtime + OMDb parsers handle real formats", () => {
  assert.equal(parseRuntimeMinutes("140 minutes"), 140);
  assert.equal(parseRuntimeMinutes("2 hours 28 minutes"), 148);
  assert.equal(parseRuntimeMinutes("2h 22m"), 142);
  assert.equal(parseRuntimeMinutes("1:52:00"), 112);
  assert.equal(parseRuntimeMinutes("N/A"), null);
  const omdb = parseOmdbFacts({
    title: "Jannat",
    year: "2008",
    runtime: "140 min",
    director: "Kunal Deshmukh",
    actors: "Emraan Hashmi, Sonal Chauhan",
    plot: "A gambler falls in love with a girl and gets involved in match-fixing.",
    language: "Hindi",
    genre: "Crime, Drama, Romance",
  });
  assert.ok(omdb);
  assert.equal(omdb!.runtimeMinutes, 140);
  assert.equal(omdb!.stars, "Emraan Hashmi, Sonal Chauhan");
  assert.equal(omdb!.genre, "Crime");
  assert.equal(parseOmdbFacts({ title: "N/A", plot: "N/A" }), null);
});

/* ------------------------- discovery title parsing ------------------------ */

test("discovery parses real Hindi full-movie upload titles into clean candidates", () => {
  const mainLadega = parseDiscoveryUploadTitle(
    "Main Ladega (2024) Full Movie HD | Official Hindi Movie | Akash Pratap Singh",
    2026,
  );
  assert.ok(mainLadega);
  assert.equal(mainLadega!.title, "Main Ladega");
  assert.equal(mainLadega!.year, "2024");
  assert.equal(mainLadega!.language, "Hindi");

  const doPatti = parseDiscoveryUploadTitle(
    "Do Patti (2024) Full Movie | Kajol | Kriti Sanon | Shaheer Sheikh",
    2026,
  );
  assert.ok(doPatti);
  assert.equal(doPatti!.title, "Do Patti");
  assert.equal(doPatti!.year, "2024");

  const bagheera = parseDiscoveryUploadTitle(
    "BAGHEERA Full Movie | New South Indian Hindi Dubbed Movie 2025",
    2026,
  );
  assert.ok(bagheera);
  assert.equal(bagheera!.title, "Bagheera");
  assert.equal(bagheera!.language, "Hindi");

  const haryanvi = parseDiscoveryUploadTitle(
    "Chandrawal Haryanvi Full Movie | Old Haryanvi Film",
    2026,
  );
  assert.ok(haryanvi);
  assert.equal(haryanvi!.title, "Chandrawal");
  assert.equal(haryanvi!.language, "Haryanvi");
  assert.deepEqual(haryanvi!.tags, ["Haryanvi"]);

  const chinese = parseDiscoveryUploadTitle(
    "The Wandering Earth Chinese Full Movie HD",
    2026,
  );
  assert.ok(chinese);
  assert.equal(chinese!.title, "The Wandering Earth");
  assert.equal(chinese!.language, "Chinese");

  const anime = parseDiscoveryUploadTitle(
    "Your Name Japanese Anime Full Movie Hindi Dubbed",
    2026,
  );
  assert.ok(anime);
  assert.equal(anime!.title, "Your Name");
  assert.equal(anime!.language, "Japanese");

  const korean = parseDiscoveryUploadTitle(
    "Parasite Korean Full Movie Hindi Dubbed",
    2026,
  );
  assert.ok(korean);
  assert.equal(korean!.title, "Parasite");
  assert.equal(korean!.language, "Korean");
  assert.deepEqual(korean!.tags, ["Korean"]);
});

test("discovery rejects review/explainer/clip upload titles", () => {
  for (const bad of [
    "Jannat 2008 Full Movie Review | Emraan Hashmi",
    "Murder 2 Full Movie Story Explained",
    "Inception Full Movie Reaction",
    "Chandrawal Haryanvi Full Movie Song",
    "Full Movie Hindi",
    "Movie Full Movie 2025",
    "Trailer Full Movie",
  ]) {
    assert.equal(parseDiscoveryUploadTitle(bad, 2026), null, `expected reject: ${bad}`);
  }
});

/* ---------------------------- poster assessment --------------------------- */

test("poster quality decides keep vs Qwen generate vs skip", () => {
  const landscape = evaluatePosterSource({ source: "youtube", width: 1280, height: 720, bytes: 90_000 });
  assert.equal(landscape.canKeepDirectly, false);
  assert.equal(landscape.usableAsReference, false);
  assert.equal(decidePosterAction({ assessment: landscape }), "skip");

  const youtubeVertical = evaluatePosterSource({ source: "youtube", width: 1080, height: 1920, bytes: 220_000 });
  assert.equal(youtubeVertical.canKeepDirectly, false);
  assert.equal(youtubeVertical.usableAsReference, false);
  assert.equal(decidePosterAction({ assessment: youtubeVertical }), "skip");

  const tmdb23 = evaluatePosterSource({ source: "tmdb", width: 1000, height: 1500, bytes: 180_000 });
  assert.equal(tmdb23.canKeepDirectly, false);
  assert.equal(tmdb23.usableAsReference, true);
  assert.equal(tmdb23.canFallbackToPortrait, true);
  assert.equal(decidePosterAction({ assessment: tmdb23 }), "generate");

  const imdbHighRes = evaluatePosterSource({ source: "imdb", width: 2000, height: 3000, bytes: 500_000 });
  assert.equal(imdbHighRes.usableAsReference, true);
  assert.equal(imdbHighRes.canFallbackToPortrait, true);
  assert.equal(decidePosterAction({ assessment: imdbHighRes }), "generate");

  const imdbSmallPortrait = evaluatePosterSource({ source: "imdb", width: 439, height: 600, bytes: 30_000 });
  assert.equal(imdbSmallPortrait.canFallbackToPortrait, true);

  const youtubePortrait = evaluatePosterSource({ source: "youtube", width: 1000, height: 1500, bytes: 90_000 });
  assert.equal(youtubePortrait.canFallbackToPortrait, false);

  const blurryPortrait = evaluatePosterSource({ source: "imdb", width: 200, height: 300, bytes: 5_000 });
  assert.equal(blurryPortrait.canFallbackToPortrait, false);

  const vertical = evaluatePosterSource({ source: "tmdb", width: 1080, height: 1920, bytes: 220_000 });
  assert.equal(vertical.canKeepDirectly, true);
  assert.equal(decidePosterAction({ assessment: vertical }), "keep");

  const blurryVertical = evaluatePosterSource({ source: "youtube", width: 180, height: 320, bytes: 4_000 });
  assert.equal(blurryVertical.canKeepDirectly, false);
  assert.equal(blurryVertical.usableAsReference, false);
  assert.equal(decidePosterAction({ assessment: blurryVertical }), "skip");

  const uglyKeep = decidePosterAction({
    assessment: vertical,
    vision: { ok: true, verdict: "regenerate", score: 41, reason: "cluttered collage with captions" },
  });
  assert.equal(uglyKeep, "generate");

  const goodKeep = decidePosterAction({
    assessment: vertical,
    vision: { ok: true, verdict: "keep", score: 88, reason: "cinematic poster" },
  });
  assert.equal(goodKeep, "keep");

  const unavailableVision = decidePosterAction({
    assessment: vertical,
    vision: { ok: false, verdict: "keep", score: 0, reason: "vision unavailable" },
  });
  assert.equal(unavailableVision, "keep");
});

test("generated poster dimensions are verified", () => {
  assert.equal(evaluateGeneratedPoster({ width: 864, height: 1536, bytes: 80_000 }).ok, true);
  assert.equal(evaluateGeneratedPoster({ width: 1536, height: 2752, bytes: 80_000 }).ok, true);
  assert.equal(evaluateGeneratedPoster({ width: 1280, height: 720, bytes: 80_000 }).ok, false);
  assert.equal(evaluateGeneratedPoster({ width: 300, height: 533, bytes: 80_000 }).ok, false);
  assert.equal(evaluateGeneratedPoster({ width: 864, height: 1536, bytes: 4_000 }).ok, false);
});

test("hasHindiSignal checks audio language + script/label", () => {
  assert.equal(hasHindiSignal({ defaultAudioLanguage: "hi" }), true);
  assert.equal(hasHindiSignal({ title: "Inception Full Movie In Hindi Dubbed" }), true);
  assert.equal(hasHindiSignal({ description: "पूरी फिल्म हिंदी में" }), true);
  assert.equal(hasHindiSignal({ title: "Inception Full Movie", defaultAudioLanguage: "en" }), false);
});

test("candidate title validation rejects HTML-entity upload junk but keeps real titles", () => {
  for (const bad of [
    'SPIDER-MAN &quot; New Hollywood',
    "Pawan Kalyan&#39;s RANVEERAM",
    "Bellamkonda Sreenivas&#39;s RANVEERAM",
    "Dahaad The Lion (Hindi Dubbed) Action",
    "New Released Hindi",
    "New Hindi Movie : Scam",
    "#AK65",
    "South Action",
    "Korean Thriller Movie",
    "2026 New Hindi",
    "Licence (",
  ]) {
    assert.equal(validateCandidateTitle(bad).ok, false, `expected reject: ${bad}`);
  }
  for (const good of [
    "Hindi Medium",
    "New York",
    "Action Jackson",
    "Bhaag Milkha Bhaag",
    "The One",
    "Vishwanath and Sons",
  ]) {
    assert.equal(validateCandidateTitle(good).ok, true, `expected accept: ${good}`);
  }
});

test("Wikipedia film facts carry the official Wikimedia poster URL only", () => {
  const wikitext = "{{Infobox film\n| released = 2013\n| runtime = 186 minutes\n}}";
  const facts = parseWikipediaFilmFacts({
    pageTitle: "Bhaag Milkha Bhaag",
    extract: "Bhaag Milkha Bhaag is a 2013 Indian Hindi-language film.",
    wikitext,
    source: "wikipedia-en",
    posterUrl:
      "https://upload.wikimedia.org/wikipedia/en/4/42/Bhaag_Milkha_Bhaag_poster.jpg",
  });
  assert.equal(
    facts?.posterUrl,
    "https://upload.wikimedia.org/wikipedia/en/4/42/Bhaag_Milkha_Bhaag_poster.jpg",
  );
  const untrusted = parseWikipediaFilmFacts({
    pageTitle: "Bhaag Milkha Bhaag",
    extract: "Bhaag Milkha Bhaag is a 2013 Indian Hindi-language film.",
    wikitext,
    source: "wikipedia-en",
    posterUrl: "https://evil.example/poster.jpg",
  });
  assert.equal(untrusted?.posterUrl, undefined);
  const ranked = rankWikipediaFilmPages(
    { title: "Bhaag Milkha Bhaag", year: "2013" },
    [
      {
        title: "Bhaag Milkha Bhaag",
        extract: "Bhaag Milkha Bhaag is a 2013 Indian Hindi-language film.",
        wikitext,
        posterUrl:
          "https://upload.wikimedia.org/wikipedia/en/4/42/Bhaag_Milkha_Bhaag_poster.jpg",
      },
    ],
    "wikipedia-en",
  );
  assert.match(ranked?.facts.posterUrl ?? "", /upload\.wikimedia\.org/);
});

test("Wikipedia matching never treats a title inside a longer unrelated title as the same film", () => {
  const mummyPages = [
    {
      title: "The Mummy (1999 film)",
      extract: "The Mummy is a 1999 American adventure film.",
      wikitext: "{{Infobox film\n| released = 1999\n| runtime = 125 minutes\n}}",
    },
  ];
  assert.equal(
    rankWikipediaFilmPages({ title: "American Mummy", year: "1999" }, mummyPages, "wikipedia-en"),
    null,
  );
  const wrongMatch = matchCandidateToFacts(
    { title: "American Mummy", year: "1999" },
    { source: "wikipedia-en", title: "The Mummy", year: "1999" },
  );
  assert.equal(wrongMatch.ok, false);
  assert.match(wrongMatch.failures.join(" "), /does not match/);

  const ownPage = [
    {
      title: "American Mummy (1999 film)",
      extract: "American Mummy is a 1999 horror film.",
      wikitext: "{{Infobox film\n| released = 1999\n| runtime = 90 minutes\n}}",
    },
  ];
  const ranked = rankWikipediaFilmPages(
    { title: "American Mummy", year: "1999" },
    ownPage,
    "wikipedia-en",
  );
  assert.equal(ranked?.facts.title, "American Mummy");
});

test("discovery decodes HTML entities before validating upload titles", () => {
  const decoded = parseDiscoveryUploadTitle("Jannat &amp; Jannat 2 Full Movie", 2026);
  assert.ok(decoded);
  assert.equal(decoded!.title, "Jannat & Jannat 2");
  assert.equal(
    parseDiscoveryUploadTitle("Pawan Kalyan&#39;s RANVEERAM Full Movie", 2026),
    null,
  );
});

test("Wikipedia poster source is trusted like TMDB/OMDb for poster generation", () => {
  const wikiPoster = evaluatePosterSource({
    source: "wikipedia",
    width: 800,
    height: 1200,
    bytes: 60_000,
  });
  const untrusted = evaluatePosterSource({
    source: "random",
    width: 800,
    height: 1200,
    bytes: 60_000,
  });
  assert.equal(wikiPoster.usableAsReference, true);
  assert.equal(wikiPoster.canKeepDirectly, false);
  assert.equal(decidePosterAction({ assessment: wikiPoster }), "generate");
  assert.equal(wikiPoster.score - untrusted.score, 10);

  // Small non-free Wikipedia posters (~250x375) are still usable as a
  // trusted portrait reference, unlike an equally small random thumbnail.
  const smallWiki = evaluatePosterSource({
    source: "wikipedia",
    width: 250,
    height: 375,
    bytes: 20_000,
  });
  const smallRandom = evaluatePosterSource({
    source: "random",
    width: 250,
    height: 375,
    bytes: 20_000,
  });
  assert.equal(smallWiki.usableAsReference, true);
  assert.equal(smallRandom.usableAsReference, false);
});

test("IMDb suggestion poster lookup only accepts the exact film title and year", () => {
  const payload = {
    d: [
      {
        id: "tt9999999",
        l: "Phantom",
        y: 2015,
        qid: "videoGame",
        i: { imageUrl: "https://m.media-amazon.com/images/M/wrong-game.jpg" },
      },
      {
        id: "tt3469244",
        l: "Phantom",
        y: 2015,
        qid: "movie",
        i: { imageUrl: "https://m.media-amazon.com/images/M/MV5Bphantom@._V1_.jpg" },
      },
    ],
  };
  assert.deepEqual(pickImdbSuggestionPoster(payload, { title: "Phantom", year: "2015" }), {
    id: "tt3469244",
    url: "https://m.media-amazon.com/images/M/MV5Bphantom@._V1_.jpg",
  });
  assert.equal(pickImdbSuggestionPoster(payload, { title: "Phantom", year: "2022" }), null);
  assert.equal(
    pickImdbSuggestionPoster(payload, { title: "Motu Patlu & The Madness of Multiverse", year: "2025" }),
    null,
  );
  assert.equal(
    pickImdbSuggestionPoster(
      {
        d: [
          {
            id: "tt1234567",
            l: "Example",
            y: 2025,
            qid: "movie",
            i: { imageUrl: "https://evil.example/poster.jpg" },
          },
        ],
      },
      { title: "Example", year: "2025" },
    ),
    null,
  );
});
