import { NextResponse } from "next/server";
import { getMongoClient } from "@/lib/mongodb";
import { isAdminRequest } from "@/lib/admin-auth";
import { runMovieAudit } from "@/lib/movie-audit-run";
import { ObjectId } from "mongodb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

async function getDb() {
  if (!process.env.MONGODB_URI) return null;
  const client = await getMongoClient();
  return client.db("tott_movies");
}

function databaseNotConfigured() {
  return NextResponse.json(
    { error: "Database is not configured. Set MONGODB_URI." },
    { status: 503 },
  );
}

// Admin form submit (POST request)
export async function POST(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = await getDb();
  if (!db) return databaseNotConfigured();

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const { title } = body;
  if (typeof title !== "string" || !title.trim()) {
    return NextResponse.json({ error: "Title is required" }, { status: 400 });
  }

  try {
    const tags = Array.isArray(body.tags)
      ? body.tags.filter((tag): tag is string => typeof tag === "string")
      : typeof body.tags === "string"
        ? body.tags.split(",").map((tag) => tag.trim()).filter(Boolean)
        : [];
    const qualityBadges = Array.isArray(body.qualityBadges)
      ? body.qualityBadges.filter((badge): badge is string => typeof badge === "string")
      : [];

    const movieData = {
      title: title.trim(),
      year: typeof body.year === "string" ? body.year : "",
      description: typeof body.description === "string" ? body.description : "",
      tags,
      qualityBadges,
      trailerUrl: typeof body.trailerUrl === "string" ? body.trailerUrl : "",
      watchUrl: typeof body.watchUrl === "string" ? body.watchUrl : "",
      thumbnailType: body.thumbnailType === "upload" ? "upload" : "link",
      thumbnailUrl: typeof body.thumbnailUrl === "string" ? body.thumbnailUrl : "",
      createdAt: new Date(),
    };

    const result = await db.collection("movies").insertOne(movieData);

    // Auto-test the new title before it settles: no watch link / English-only
    // / misleading video unlists it immediately and files the finding for
    // admin review. Audit trouble must never fail the admin's save.
    let audit: unknown;
    try {
      audit = await runMovieAudit({ ids: [result.insertedId.toString()], trigger: "publish" });
    } catch (error) {
      audit = { error: (error as Error).message };
      console.warn("Movie audit after add failed:", (error as Error).message);
    }

    return NextResponse.json(
      { message: "Movie added successfully!", movieId: result.insertedId, audit },
      { status: 201 },
    );
  } catch (error) {
    console.error("Movies POST error:", error);
    return NextResponse.json({ error: "Failed to add movie" }, { status: 500 });
  }
}

// Latest movies for the homepage
export async function GET() {
  const db = await getDb();
  if (!db) return databaseNotConfigured();

  try {
    const movies = await db
      .collection("movies")
      .find({})
      .sort({ createdAt: -1 })
      .limit(10)
      .toArray();

    return NextResponse.json(movies, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Movies GET error:", error);
    return NextResponse.json({ error: "Failed to fetch movies" }, { status: 500 });
  }
}

// Remove a movie from the database
export async function DELETE(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = await getDb();
  if (!db) return databaseNotConfigured();

  const id = new URL(request.url).searchParams.get("id");
  if (!id || !ObjectId.isValid(id)) {
    return NextResponse.json({ error: "Valid movie ID is required" }, { status: 400 });
  }

  try {
    const result = await db.collection("movies").deleteOne({ _id: new ObjectId(id) });
    if (result.deletedCount === 1) {
      return NextResponse.json({ message: "Movie deleted successfully" }, { status: 200 });
    }
    return NextResponse.json({ error: "Movie not found" }, { status: 404 });
  } catch (error) {
    console.error("Movies DELETE error:", error);
    return NextResponse.json({ error: "Failed to delete movie" }, { status: 500 });
  }
}
