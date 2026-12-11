import { NextResponse } from "next/server";

// Server-side proxy so the browser never talks to OMDb directly and the
// API key stays out of client bundles / git history.
export async function GET(request: Request) {
  const title = new URL(request.url).searchParams.get("title");
  const apiKey = process.env.OMDB_API_KEY;

  if (!title) {
    return NextResponse.json({ error: "Missing movie title" }, { status: 400 });
  }
  if (!apiKey) {
    return NextResponse.json(
      { error: "OMDb is not configured. Set OMDB_API_KEY." },
      { status: 503 },
    );
  }

  try {
    const res = await fetch(
      `https://www.omdbapi.com/?t=${encodeURIComponent(title)}&apikey=${encodeURIComponent(apiKey)}`,
      { cache: "no-store" },
    );
    if (!res.ok) throw new Error("OMDb API failed to respond");

    const data = await res.json();
    if (data.Response === "False") {
      return NextResponse.json({ error: data.Error || "Movie not found" }, { status: 404 });
    }

    return NextResponse.json(data);
  } catch (error) {
    console.error("OMDb proxy error:", error);
    return NextResponse.json({ error: "Failed to fetch movie details" }, { status: 502 });
  }
}
