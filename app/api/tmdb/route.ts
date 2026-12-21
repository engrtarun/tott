import { NextResponse } from "next/server";

// Server-side TMDB proxy. The API key is never accepted from the request:
// doing that turned this route into an open, unauthenticated proxy.
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
  const accessToken = process.env.TMDB_READ_ACCESS_TOKEN;
  const apiKey = process.env.TMDB_API_KEY || process.env.NEXT_PUBLIC_TMDB_API_KEY;

  if (!id || !/^\d+$/.test(id)) {
    return NextResponse.json({ error: "Valid TMDB ID is required" }, { status: 400 });
  }
  if (!accessToken && !apiKey) {
    return NextResponse.json(
      { error: "TMDB is not configured. Set TMDB_READ_ACCESS_TOKEN or TMDB_API_KEY." },
      { status: 503 },
    );
  }

  const base = `https://api.themoviedb.org/3/movie/${id}?append_to_response=videos&language=en-US`;
  const url = accessToken ? base : `${base}&api_key=${encodeURIComponent(apiKey!)}`;

  try {
    const res = await fetch(url, {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`TMDB responded with ${res.status}`);

    return NextResponse.json(await res.json());
  } catch (error) {
    console.error("TMDB proxy error:", error);
    return NextResponse.json({ error: "Failed to fetch TMDB data" }, { status: 502 });
  }
}
