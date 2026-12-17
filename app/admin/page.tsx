"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { Activity, Bot, CalendarClock, HeartPulse, Lock, Plus, Trash2, Image as ImageIcon, Video, Play, Upload, Sparkles, ChevronUp, ChevronDown, Eye, EyeOff } from "lucide-react";
import { HOME_SECTIONS } from "@/lib/home-sections";

type AdminMovie = {
  _id: string;
  title?: string;
  year?: string | number;
  thumbnailUrl?: string;
  qualityBadges?: string[];
};

type PublishedMovie = {
  title: string;
  year: string;
  thumbnailUrl: string;
  qualityBadges: string[];
};

/** Budget state of the artwork rate shaper (10 images/hour, 20 renders). */
type ShaperBadge = {
  imageCap?: number;
  renderCap?: number;
  imagesInWindow?: number;
  rendersInWindow?: number;
  queued?: number;
  running?: boolean;
  nextRenderAt?: number;
  blockedUntil?: number;
  blockReason?: string;
  /** Derived when the payload arrives (render must stay pure). */
  blocked?: boolean;
  renderStats?: { lastMs?: number; avgMs?: number; samples?: number; failures?: number };
};

/** Normalise a shaper payload from the API and precompute the paused flag. */
function toShaperBadge(raw: unknown): ShaperBadge | null {
  if (!raw || typeof raw !== "object") return null;
  const shaper = raw as ShaperBadge;
  return { ...shaper, blocked: (shaper.blockedUntil ?? 0) > Date.now() };
}

const BRAND_COLOR = "#ff9800";
const AVAILABLE_BADGES = [
  { id: "4K", label: "4K", color: "bg-[#ff9800] text-black" },
  { id: "DV", label: "DV", color: "bg-black text-white border border-zinc-700" },
  { id: "HDR", label: "HDR", color: "bg-red-600 text-white" },
  { id: "1080p", label: "1080p", color: "bg-blue-600 text-white" },
  { id: "720p", label: "720p", color: "bg-zinc-600 text-white" },
  { id: "CAM", label: "CAM", color: "bg-purple-600 text-white" },
];

export default function AdminPage() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  
  // Movie Form State
  const [title, setTitle] = useState("");
  const [year, setYear] = useState("");
  const [description, setDescription] = useState("");
  const [thumbnailMode, setThumbnailMode] = useState<"link" | "upload">("link");
  const [thumbnailUrl, setThumbnailUrl] = useState("");
  const [selectedBadges, setSelectedBadges] = useState<string[]>([]);
  const [trailerUrl, setTrailerUrl] = useState("");
  const [watchUrl, setWatchUrl] = useState("");

  // AI Poster Studio (Workers AI FLUX.2, bridge only as a dev fallback)
  const [artPrompt, setArtPrompt] = useState("");
  const [artRatio, setArtRatio] = useState<"2:3" | "16:9" | "9:16">("2:3");
  const [artBusy, setArtBusy] = useState(false);
  const [artError, setArtError] = useState("");
  const [artStatus, setArtStatus] = useState<"unknown" | "online" | "offline">("unknown");
  const [artProvider, setArtProvider] = useState("");
  const [artCandidates, setArtCandidates] = useState<Array<{ dataUrl: string; style?: string }>>([]);
  const [artBridge, setArtBridge] = useState("");
  const [artReferenceUrl, setArtReferenceUrl] = useState("");
  const [artReference, setArtReference] = useState("");
  const [artSupportsImage, setArtSupportsImage] = useState(false);
  const [artShaper, setArtShaper] = useState<ShaperBadge | null>(null);
  // Qwen access-token countdown (epoch seconds from the bridge /health).
  // Remaining seconds live in state so render stays pure: only the interval
  // below is allowed to read the clock.
  const [artTokenExpiry, setArtTokenExpiry] = useState<number | null>(null);
  const [artTokenRemaining, setArtTokenRemaining] = useState<number | null>(null);
  const [artTokenAuthed, setArtTokenAuthed] = useState<boolean | null>(null);
  
  // OMDB State
  const [omdbTitle, setOmdbTitle] = useState("");
  const [isFetchingOmdb, setIsFetchingOmdb] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [movies, setMovies] = useState<AdminMovie[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Homepage Section Order State
  const [sectionOrder, setSectionOrder] = useState<string[]>(() => HOME_SECTIONS.map((s) => s.id));
  const [orderDirty, setOrderDirty] = useState(false);
  const [orderSaving, setOrderSaving] = useState(false);
  const [orderMessage, setOrderMessage] = useState("");

  // System prompt (outpaint rulebook) — the exact text the server sends to the
  // image model. Loaded from settings, editable per style, saveable/resettable.
  const PROMPT_STYLES = ["clean", "preserve", "standard"] as const;
  type PromptStyle = (typeof PROMPT_STYLES)[number];
  const [promptTemplates, setPromptTemplates] = useState<Record<PromptStyle, string>>({
    clean: "",
    preserve: "",
    standard: "",
  });
  const [promptOverrides, setPromptOverrides] = useState<PromptStyle[]>([]);
  const [promptStyle, setPromptStyle] = useState<PromptStyle>("clean");
  const [promptDirty, setPromptDirty] = useState(false);
  const [promptSaving, setPromptSaving] = useState(false);
  const [promptMessage, setPromptMessage] = useState("");
  const [promptAiBusy, setPromptAiBusy] = useState(false);
  const [artPromptAiBusy, setArtPromptAiBusy] = useState(false);

  // Login: reveal the password while typing so a typo is visible
  const [showPassword, setShowPassword] = useState(false);

  // Success Modal State
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [lastPublishedMovie, setLastPublishedMovie] = useState<PublishedMovie | null>(null);

  const fetchMovies = async () => {
    try {
      const res = await fetch("/api/movies");
      const data = await res.json();
      if (res.ok) setMovies(data);
    } catch (err) {
      console.error("Failed to fetch movies", err);
    }
  };

  useEffect(() => {
    let isMounted = true;

    fetch("/api/admin-auth")
      .then((res) => res.json())
      .then((data) => {
        if (isMounted) setIsAuthenticated(data.authenticated === true);
      })
      .catch(() => {
        if (isMounted) setIsAuthenticated(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (isAuthenticated) {
      // Load the protected list only after the session check completes.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      fetchMovies();
      // Saved homepage order (server resolves it against the registry, so
      // sections added after the save show up here automatically).
      fetch("/api/settings")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (Array.isArray(data?.sectionOrder)) {
            setSectionOrder(data.sectionOrder.filter((id: unknown): id is string => typeof id === "string"));
          }
          if (data?.promptTemplates && typeof data.promptTemplates === "object") {
            // Effective text (override, else built-in) so the admin always
            // sees exactly what the image model receives.
            setPromptTemplates({
              clean: String(data.promptTemplates.clean ?? ""),
              preserve: String(data.promptTemplates.preserve ?? ""),
              standard: String(data.promptTemplates.standard ?? ""),
            });
            setPromptDirty(false);
          }
          if (Array.isArray(data?.promptOverrides)) {
            setPromptOverrides(
              data.promptOverrides.filter(
                (style: unknown): style is PromptStyle =>
                  style === "clean" || style === "preserve" || style === "standard",
              ),
            );
          }
        })
        .catch(() => {
          /* keep the default order; saving will surface any real error */
        });
      // The image bridge is optional: "offline" only disables the generate
      // button, everything else keeps working.
      fetch("/api/thumbnail")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!data) return;
          setArtStatus(data.online ? "online" : "offline");
          setArtProvider(typeof data.provider === "string" ? data.provider : "");
          setArtBridge(typeof data.bridge === "string" ? data.bridge : "");
          setArtSupportsImage(data.supportsImage === true);
          setArtShaper(toShaperBadge(data.shaper));
          const expiry =
            typeof data.tokenExpiresAt === "number" && Number.isFinite(data.tokenExpiresAt)
              ? data.tokenExpiresAt
              : null;
          setArtTokenExpiry(expiry);
          // Seed here (a fetch callback), so the effect below only has to
          // refresh it on a timer.
          setArtTokenRemaining(
            expiry ? Math.max(0, Math.floor(expiry - Date.now() / 1000)) : null,
          );
          setArtTokenAuthed(
            typeof data.authenticated === "boolean" ? data.authenticated : null,
          );
        })
        .catch(() => setArtStatus("offline"));
    }
  }, [isAuthenticated]);

  // Refresh the Qwen token countdown on a timer; the value itself is seeded
  // by the health fetch. The clock is read inside the interval callback, never
  // during render.
  useEffect(() => {
    if (!artTokenExpiry) return;
    const timer = setInterval(() => {
      setArtTokenRemaining(Math.max(0, Math.floor(artTokenExpiry - Date.now() / 1000)));
    }, 10_000);
    return () => clearInterval(timer);
  }, [artTokenExpiry]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const response = await fetch("/api/admin-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await response.json();

      if (!response.ok) {
        setError(data.error || "Login failed.");
        return;
      }

      setIsAuthenticated(true);
      setPassword("");
      setError("");
    } catch {
      setError("Login request failed. Please try again.");
    }
  };

  const handleLogout = async () => {
    try {
      await fetch("/api/admin-auth", { method: "DELETE" });
    } finally {
      setIsAuthenticated(false);
    }
  };

  const toggleBadge = (badgeId: string) => {
    setSelectedBadges(prev => 
      prev.includes(badgeId) ? prev.filter(id => id !== badgeId) : [...prev, badgeId]
    );
  };

  const moveSection = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= sectionOrder.length) return;
    const next = [...sectionOrder];
    [next[index], next[target]] = [next[target], next[index]];
    setSectionOrder(next);
    setOrderDirty(true);
    setOrderMessage("");
  };

  const saveSectionOrder = async () => {
    setOrderSaving(true);
    setOrderMessage("");
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sectionOrder }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setSectionOrder(Array.isArray(data.sectionOrder) ? data.sectionOrder : sectionOrder);
      setOrderDirty(false);
      setOrderMessage("Saved! Homepage will show this order on the next load.");
    } catch (err) {
      setOrderMessage(`Save failed: ${(err as Error).message}`);
    } finally {
      setOrderSaving(false);
    }
  };

  /** Pull the prompt fields back out of a /api/settings response. */
  const applyPromptView = (data: Record<string, unknown>) => {
    const templates = data.promptTemplates;
    if (templates && typeof templates === "object") {
      const raw = templates as Record<string, unknown>;
      setPromptTemplates({
        clean: typeof raw.clean === "string" ? raw.clean : "",
        preserve: typeof raw.preserve === "string" ? raw.preserve : "",
        standard: typeof raw.standard === "string" ? raw.standard : "",
      });
    }
    if (Array.isArray(data.promptOverrides)) {
      setPromptOverrides(
        data.promptOverrides.filter(
          (style): style is PromptStyle =>
            style === "clean" || style === "preserve" || style === "standard",
        ),
      );
    }
    setPromptDirty(false);
  };

  const savePromptTemplates = async () => {
    setPromptSaving(true);
    setPromptMessage("");
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ promptTemplates }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      applyPromptView(data);
      setPromptMessage("Saved! Agla poster render isi prompt se banega.");
    } catch (err) {
      setPromptMessage(`Save failed: ${(err as Error).message}`);
    } finally {
      setPromptSaving(false);
    }
  };

  const resetPromptTemplate = async () => {
    setPromptSaving(true);
    setPromptMessage("");
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ promptTemplates: { [promptStyle]: "" } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      applyPromptView(data);
      setPromptMessage(`"${promptStyle}" wapas built-in default par aa gaya.`);
    } catch (err) {
      setPromptMessage(`Reset failed: ${(err as Error).message}`);
    } finally {
      setPromptSaving(false);
    }
  };

  const requestAiPrompt = async (
    body: Record<string, unknown>,
  ): Promise<{ prompt: string; source?: string; reason?: string; model?: string }> => {
    const res = await fetch("/api/thumbnail/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  };

  // Groq (ya jo bhi provider configured hai) se naya system prompt likhwana,
  // phir check karke Save karna — render tabhi badalta hai.
  const generatePromptTemplate = async () => {
    setPromptAiBusy(true);
    setPromptMessage("");
    try {
      const data = await requestAiPrompt({ mode: "template", style: promptStyle });
      const next: Record<PromptStyle, string> = { ...promptTemplates };
      next[promptStyle] = data.prompt;
      setPromptTemplates(next);
      setPromptDirty(true);
      setPromptMessage(
        data.source === "llm"
          ? `AI ne prompt likha (${data.model ?? "model"}) — check karke Save dabao.`
          : `Built-in prompt use hua: ${data.reason || "provider unavailable"}`,
      );
    } catch (err) {
      setPromptMessage(`AI se nahi likha paya: ${(err as Error).message}`);
    } finally {
      setPromptAiBusy(false);
    }
  };

  // Art prompt box ke liye film-specific prompt (title/year/ratio ke hisaab se).
  const generateArtPrompt = async () => {
    if (!title.trim()) {
      alert("Pehle movie title dalo, tabhi AI film ke hisaab se prompt likhega.");
      return;
    }
    setArtPromptAiBusy(true);
    setArtError("");
    try {
      const data = await requestAiPrompt({
        mode: "poster",
        title: title.trim(),
        year: year.trim() || undefined,
        ratio: artRatio,
        style: "clean",
      });
      setArtPrompt(data.prompt);
      if (data.source !== "llm" && data.reason) {
        setArtError(data.reason);
      }
    } catch (err) {
      setArtError((err as Error).message);
    } finally {
      setArtPromptAiBusy(false);
    }
  };

  const fetchOMDBDetails = async () => {
    if (!omdbTitle) return alert("Bhai, Movie ka naam dalo pehle!");

    setIsFetchingOmdb(true);
    try {
      // Server-side proxy se fetch hoga (Cloudflare par bhi kaam karega)
      const res = await fetch(`/api/omdb?title=${encodeURIComponent(omdbTitle)}`);
      const data = await res.json();
      
      if (!res.ok) throw new Error(data.error || "Movie not found");
      
      setTitle(data.Title || "");
      setYear(data.Year || "");
      setDescription(data.Plot || "");
      
      if (data.Poster && data.Poster !== "N/A") {
        setThumbnailUrl(data.Poster);
        setThumbnailMode("link");
      }
    } catch (err) {
      console.error(err);
      alert("OMDB data fetch failed! Naam check karo.");
    } finally {
      setIsFetchingOmdb(false);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 2 * 1024 * 1024) {
        alert("Bhai image ka size 2MB se kam rakho warna database bhar jayega jaldi!");
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        setThumbnailUrl(reader.result as string);
        setThumbnailMode("upload");
      };
      reader.readAsDataURL(file);
    }
  };

  const generatePoster = async () => {
    const reference = artReference.trim();
    // With a thumbnail there is no need to invent a prompt: the server owns the
    // tuned outpaint prompts and returns the candidates to choose from. 9:16 is
    // two passes (3:4 intermediate), so it is always server-prompted.
    const wantsCandidates = Boolean(reference) && (artRatio === "2:3" || artRatio === "9:16");
    const prompt =
      artPrompt.trim() ||
      (reference
        ? ""
        : `Cinematic movie poster for "${title || "an untitled film"}"${
            year ? ` (${year})` : ""
          }, dramatic lighting, ${
            artRatio === "16:9"
              ? "widescreen"
              : artRatio === "9:16"
                ? "9:16 vertical"
                : "2:3 vertical"
          } key art, high detail, no text, no logos, no watermarks.`);
    if (!wantsCandidates && prompt.length < 3) {
      setArtError("Movie title ya prompt likho pehle.");
      return;
    }

    setArtBusy(true);
    setArtError("");
    setArtCandidates([]);
    try {
      const res = await fetch("/api/thumbnail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(prompt ? { prompt } : {}),
          aspectRatio: artRatio,
          ...(reference ? { imageUrl: reference } : {}),
          ...(wantsCandidates ? { count: 2, title, year } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      const shaper = toShaperBadge(data.shaper);
      if (shaper) setArtShaper(shaper);
      if (!res.ok) {
        let message = data.hint ? `${data.error} — ${data.hint}` : data.error || `HTTP ${res.status}`;
        // Rate-shaper 429: say when to come back if the server did not already.
        if (
          data.busy &&
          typeof data.retryInSec === "number" &&
          data.retryInSec > 0 &&
          !/try again|until/i.test(message)
        ) {
          message += ` — ${Math.max(1, Math.ceil(data.retryInSec / 60))} min baad try karo`;
        }
        throw new Error(message);
      }
      if (!data.dataUrl) throw new Error("Generator ne koi image nahi di.");

      // A data URL needs no storage: the existing upload flow already accepts
      // it, and the live preview updates immediately.
      const list = Array.isArray(data.candidates) ? data.candidates : [];
      setArtCandidates(
        list
          .filter((c: unknown) => c && typeof (c as { dataUrl?: unknown }).dataUrl === "string")
          .map((c: { dataUrl: string; style?: unknown }) => ({
            dataUrl: c.dataUrl,
            style: typeof c.style === "string" ? c.style : undefined,
          })),
      );
      setThumbnailUrl(data.dataUrl);
      setThumbnailMode("upload");
      // Remember which thumbnail this was outpainted from: the publish step
      // uses its video id as the permanent poster filename.
      setArtReferenceUrl(reference);
      setArtStatus("online");
      if (typeof data.provider === "string") setArtProvider(data.provider);
    } catch (err) {
      setArtError((err as Error).message);
    } finally {
      setArtBusy(false);
    }
  };

  const handlePublish = async () => {
    if (!title) return alert("Movie Title is required!");
    if (!thumbnailUrl) return alert("Thumbnail Image is required!");

    setIsSubmitting(true);
    try {
      // A generated poster is a data URL in the preview. Never send that to
      // MongoDB — commit the bytes first and publish the permanent path.
      let posterUrl = thumbnailUrl;
      if (thumbnailUrl.startsWith("data:")) {
        const persisted = await fetch("/api/thumbnail/persist", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            dataUrl: thumbnailUrl,
            imageUrl: artReferenceUrl,
            title,
          }),
        });
        const saved = await persisted.json().catch(() => ({}));
        if (!persisted.ok || typeof saved.url !== "string" || !saved.url) {
          throw new Error(
            saved.hint ? `${saved.error} — ${saved.hint}` : saved.error || "Poster save failed",
          );
        }
        posterUrl = saved.url;
      }

      const response = await fetch("/api/movies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          year,
          description,
          tags: [], 
          qualityBadges: selectedBadges,
          trailerUrl,
          watchUrl,
          thumbnailType: "link",
          thumbnailUrl: posterUrl,
        }),
      });

      const data = await response.json();
      
      if (response.ok) {
        setLastPublishedMovie({ title, year, thumbnailUrl: posterUrl, qualityBadges: selectedBadges });
        setShowSuccessModal(true);
        setTitle("");
        setYear("");
        setDescription("");
        setThumbnailUrl("");
        setSelectedBadges([]);
        setTrailerUrl("");
        setWatchUrl("");
        setThumbnailMode("link");
        setArtCandidates([]);
        setArtReferenceUrl("");
        if (fileInputRef.current) fileInputRef.current.value = "";
        fetchMovies();
      } else {
        alert("Database Error: \nDetail: " + data.error);
      }
    } catch (err) {
      alert((err as Error).message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (movies.length <= 1) {
      alert("Minimum 1 movie is required in the latest release! Aap isko delete nahi kar sakte.");
      return;
    }
    if (!confirm("Are you sure you want to delete this movie?")) return;
    
    try {
      const res = await fetch(`/api/movies?id=${id}`, { method: "DELETE" });
      if (res.ok) {
        fetchMovies();
      } else {
        alert("Failed to delete movie.");
      }
    } catch (err) {
      console.error(err);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-black text-white flex items-center justify-center p-4">
        <form onSubmit={handleLogin} className="bg-zinc-900 p-8 rounded-xl border border-zinc-800 w-full max-w-md space-y-6">
          <div className="flex flex-col items-center justify-center space-y-2 mb-8">
            <div className="w-16 h-16 rounded-full flex items-center justify-center mb-2" style={{ backgroundColor: `${BRAND_COLOR}20` }}>
              <Lock className="w-8 h-8" style={{ color: BRAND_COLOR }} />
            </div>
            <h1 className="text-2xl font-bold">Admin Access</h1>
          </div>
          <div className="space-y-4">
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter Admin Password"
                className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-4 py-3 pr-12 text-white focus:outline-none"
                style={{ outlineColor: BRAND_COLOR }}
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white transition-colors"
              >
                {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </button>
            </div>
            {error && <p className="text-red-500 text-sm">{error}</p>}
            <button
              type="submit"
              className="w-full font-bold py-3 px-4 rounded-lg text-black transition-opacity hover:opacity-90"
              style={{ backgroundColor: BRAND_COLOR }}
            >
              Login
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black text-white p-4 md:p-8">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-3xl font-bold" style={{ color: BRAND_COLOR }}>TOTT Admin Studio</h1>
            <p className="text-zinc-400 mt-1">Publish and manage movies</p>
          </div>
          <div className="flex items-center gap-4">
            <Link
              href="/admin/assistant"
              className="inline-flex items-center gap-2 rounded-lg border border-[#ff9800]/40 bg-[#ff9800]/10 px-4 py-2 text-sm font-bold text-[#ff9800] hover:bg-[#ff9800]/20 transition-colors"
            >
              <Bot className="w-4 h-4" />
              Assistant
            </Link>
            <Link
              href="/admin/activity"
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-bold text-zinc-300 hover:text-white hover:border-zinc-500 transition-colors"
            >
              <Activity className="w-4 h-4" />
              Activity Log
            </Link>
            <Link
              href="/admin/health"
              className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm font-bold text-red-300 hover:bg-red-500/20 transition-colors"
            >
              <HeartPulse className="w-4 h-4" />
              Link Health
            </Link>
            <Link
              href="/admin/automation"
              className="inline-flex items-center gap-2 rounded-lg border border-[#ff9800]/40 bg-[#ff9800]/10 px-4 py-2 text-sm font-bold text-[#ff9800] hover:bg-[#ff9800]/20 transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              Trailer Automation
            </Link>
            <Link
              href="/admin/releases"
              className="inline-flex items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2 text-sm font-bold text-sky-300 hover:bg-sky-500/20 transition-colors"
            >
              <CalendarClock className="w-4 h-4" />
              Next on ToTT
            </Link>
            <button onClick={handleLogout} className="text-sm text-zinc-400 hover:text-white">
              Logout
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* LEFT: FORM SECTION */}
          <div className="lg:col-span-2 space-y-6 bg-zinc-900 p-6 rounded-xl border border-zinc-800">
            
            {/* OMDB AUTO FETCH SECTION */}
            <div className="p-4 bg-[#ff9800]/10 border border-[#ff9800]/20 rounded-lg mb-6">
              <h3 className="text-sm font-bold text-[#ff9800] mb-3 flex items-center gap-2">
                ⚡ Auto-Fetch from OMDB
              </h3>
              <div className="flex gap-3">
                <input 
                  type="text" value={omdbTitle} onChange={(e) => setOmdbTitle(e.target.value)}
                  placeholder="Movie Name (e.g. Inception)"
                  className="flex-1 bg-black/50 border border-[#ff9800]/30 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#ff9800]"
                />
                <button 
                  onClick={fetchOMDBDetails} disabled={isFetchingOmdb}
                  className={`bg-[#ff9800] text-black font-bold py-2 px-6 rounded-lg text-sm transition-all ${isFetchingOmdb ? 'opacity-50' : 'hover:scale-105'}`}
                >
                  {isFetchingOmdb ? 'Fetching...' : 'Fetch Details'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-zinc-400 mb-2">Movie Title *</label>
                <input 
                  type="text" value={title} onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Pyaar Ka Punchnama"
                  className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-4 py-3 text-white focus:outline-none"
                  style={{ outlineColor: BRAND_COLOR }}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-zinc-400 mb-2">Release Year</label>
                <input 
                  type="text" value={year} onChange={(e) => setYear(e.target.value)}
                  placeholder="e.g. 2011"
                  className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-4 py-3 text-white focus:outline-none"
                  style={{ outlineColor: BRAND_COLOR }}
                />
              </div>
            </div>

            <div className="p-4 bg-zinc-800/50 rounded-lg border border-zinc-800">
              <div className="flex items-center justify-between mb-4">
                <label className="block text-sm font-medium text-white">Poster Image *</label>
                <div className="flex bg-zinc-800 rounded-lg p-1 border border-zinc-700">
                  <button 
                    onClick={() => setThumbnailMode("upload")}
                    className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${thumbnailMode === "upload" ? "bg-[#ff9800] text-black" : "text-zinc-400 hover:text-white"}`}
                  >
                    Upload File
                  </button>
                  <button 
                    onClick={() => setThumbnailMode("link")}
                    className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${thumbnailMode === "link" ? "bg-[#ff9800] text-black" : "text-zinc-400 hover:text-white"}`}
                  >
                    Paste Link
                  </button>
                </div>
              </div>

              {thumbnailMode === "upload" ? (
                <div className="flex items-center justify-center w-full">
                  <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-zinc-700 border-dashed rounded-lg cursor-pointer bg-zinc-900/50 hover:bg-zinc-800 hover:border-[#ff9800] transition-all">
                    <div className="flex flex-col items-center justify-center pt-5 pb-6">
                      <Upload className="w-6 h-6 mb-2 text-zinc-500" />
                      <p className="mb-1 text-sm text-zinc-400"><span className="font-bold">Click to upload</span> or drag and drop</p>
                      <p className="text-xs text-zinc-500">PNG, JPG or WEBP (Max 2MB)</p>
                    </div>
                    <input ref={fileInputRef} type="file" className="hidden" accept="image/*" onChange={handleImageUpload} />
                  </label>
                </div>
              ) : (
                <input 
                  type="url" value={thumbnailUrl} onChange={(e) => setThumbnailUrl(e.target.value)}
                  placeholder="Paste direct image URL here..."
                  className="w-full bg-zinc-900 border border-zinc-700 rounded-lg px-4 py-3 text-white focus:outline-none"
                  style={{ outlineColor: BRAND_COLOR }}
                />
              )}

              {/* AI Poster Studio */}
              <div className="mt-4 rounded-lg border border-[#ff9800]/25 bg-black/40 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-xs font-bold text-[#ff9800]">
                    <Sparkles className="h-4 w-4" /> AI Poster Studio
                  </h3>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                      artStatus === "online"
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                        : artStatus === "offline"
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                          : "border-zinc-600 bg-zinc-800 text-zinc-400"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        artStatus === "online"
                          ? "bg-emerald-400"
                          : artStatus === "offline"
                            ? "bg-amber-400"
                            : "bg-zinc-500"
                      }`}
                    />
                    {artStatus === "online"
                      ? artProvider === "workers-ai"
                        ? "FLUX.2 · Workers AI"
                        : artProvider === "qwen-bridge"
                          ? "Qwen bridge online"
                          : "Generator online"
                      : artStatus === "offline"
                        ? "Generator offline"
                        : "Checking generator…"}
                  </span>
                  {artShaper && (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        artShaper.blocked
                          ? "border-red-500/40 bg-red-500/10 text-red-400"
                          : "border-zinc-600 bg-zinc-800 text-zinc-400"
                      }`}
                      title={`Artwork budget: ${
                        artShaper.imagesInWindow ?? 0
                      }/${artShaper.imageCap ?? 10} images, ${
                        artShaper.rendersInWindow ?? 0
                      }/${artShaper.renderCap ?? 20} renders${
                        artShaper.renderStats?.samples
                          ? `, avg ${Math.round((artShaper.renderStats.avgMs ?? 0) / 1000)}s over ${
                              artShaper.renderStats.samples
                            } renders`
                          : ""
                      }${
                        artShaper.renderStats?.failures
                          ? `, ${artShaper.renderStats.failures} failures`
                          : ""
                      }`}
                    >
                      {(artShaper.blocked ?? false)
                        ? `Paused${
                            artShaper.blockedUntil
                              ? ` till ${new Date(artShaper.blockedUntil).toLocaleTimeString([], {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}`
                              : ""
                          }: ${artShaper.blockReason || "rate control"}`
                        : `${artShaper.imagesInWindow ?? 0}/${artShaper.imageCap ?? 10} imgs · ${
                            artShaper.rendersInWindow ?? 0
                          }/${artShaper.renderCap ?? 20} renders${
                            artShaper.queued ? ` · ${artShaper.queued} queued` : ""
                          }${
                            artShaper.renderStats?.samples
                              ? ` · ${Math.round((artShaper.renderStats.avgMs ?? 0) / 1000)}s avg`
                              : ""
                          }${
                            artShaper.renderStats?.failures
                              ? ` · ${artShaper.renderStats.failures}✗`
                              : ""
                          }`}
                    </span>
                  )}
                  {artProvider === "qwen-bridge" &&
                    artTokenExpiry !== null &&
                    artTokenRemaining !== null && (
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        artTokenAuthed === false || artTokenRemaining < 120
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                          : "border-zinc-600 bg-zinc-800 text-zinc-400"
                      }`}
                      title="Qwen access token (~15 min); the bridge mints a fresh one automatically"
                    >
                      {artTokenAuthed === false
                        ? "token expired · bridge refresh"
                        : `token ${Math.floor(artTokenRemaining / 60)}:${String(
                            artTokenRemaining % 60,
                          ).padStart(2, "0")}`}
                    </span>
                  )}
                </div>

                <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                  Blurry thumbnail? Yahan se clean 2:3 poster banao.{" "}
                  {artProvider === "workers-ai" ? (
                    <>
                      Workers AI (FLUX.2) Worker ke andar hi chalta hai — koi bridge,
                      tunnel ya captcha nahi.
                    </>
                  ) : (
                    <>
                      {artBridge && (
                        <>
                          Bridge: <code className="text-zinc-400">{artBridge}</code>.{" "}
                        </>
                      )}
                      {artStatus === "online" && !artSupportsImage && (
                        <span className="text-amber-400">
                          Reference images need <code>QWEN_TOKEN</code>.{" "}
                        </span>
                      )}
                      Local start: <code className="text-zinc-400">npm run qwen:bridge</code>
                    </>
                  )}
                </p>

                <label className="mt-2 block text-[11px] font-semibold text-zinc-400">
                  YouTube thumbnail (9:16 / 2:3 outpaint ke liye)
                </label>
                <input
                  type="url"
                  value={artReference}
                  onChange={(e) => setArtReference(e.target.value)}
                  placeholder="https://i.ytimg.com/vi/VIDEO_ID/maxresdefault.jpg"
                  className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white focus:outline-none focus:border-[#ff9800]"
                />

                <textarea
                  rows={2}
                  value={artPrompt}
                  onChange={(e) => setArtPrompt(e.target.value)}
                  placeholder={
                    artReference.trim()
                      ? "Optional: extra instructions for the outpaint…"
                      : title
                        ? `Movie poster for "${title}"${year ? ` (${year})` : ""}, cinematic, no text…`
                        : "Movie poster for ..., cinematic, no text…"
                  }
                  className="mt-2 w-full resize-none rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-white focus:outline-none focus:border-[#ff9800]"
                />

                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <div className="flex rounded-md border border-zinc-700 bg-zinc-800 p-0.5">
                    {(["2:3", "9:16", "16:9"] as const).map((ratio) => (
                      <button
                        key={ratio}
                        type="button"
                        onClick={() => setArtRatio(ratio)}
                        className={`rounded px-2.5 py-1 text-[11px] font-bold transition-colors ${
                          artRatio === ratio
                            ? "bg-[#ff9800] text-black"
                            : "text-zinc-400 hover:text-white"
                        }`}
                      >
                        {ratio}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={generateArtPrompt}
                    disabled={artBusy || artPromptAiBusy}
                    title="AI se film-specific prompt likhwao (title/year/ratio ke hisaab se)"
                    className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 px-3 py-1.5 text-xs font-bold text-zinc-300 transition-colors hover:border-[#ff9800] hover:text-[#ff9800] disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {artPromptAiBusy ? "Likha ja raha hai…" : "AI prompt"}
                  </button>
                  <button
                    type="button"
                    onClick={generatePoster}
                    disabled={artBusy}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold text-black transition-all ${
                      artBusy ? "cursor-wait opacity-60" : "hover:scale-[1.03]"
                    }`}
                    style={{ backgroundColor: BRAND_COLOR }}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {artBusy ? "Generating…" : "Generate poster"}
                  </button>
                  {thumbnailUrl.startsWith("data:") && (
                    <a
                      href={thumbnailUrl}
                      download={`${title || "poster"}.jpg`}
                      className="text-[11px] text-zinc-400 underline hover:text-white"
                    >
                      Download
                    </a>
                  )}
                </div>

                {artCandidates.length > 1 ? (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {artCandidates.map((candidate) => {
                      const selected = thumbnailUrl === candidate.dataUrl;
                      return (
                        <button
                          key={candidate.style ?? candidate.dataUrl.slice(0, 32)}
                          type="button"
                          onClick={() => {
                            setThumbnailUrl(candidate.dataUrl);
                            setThumbnailMode("upload");
                          }}
                          className={`overflow-hidden rounded-lg border text-left transition-all ${
                            selected
                              ? "border-[#ff9800] ring-1 ring-[#ff9800]"
                              : "border-zinc-700 hover:border-zinc-500"
                          }`}
                        >
                          <span
                            role="img"
                            aria-label={`${candidate.style ?? "poster"} candidate`}
                            className="block w-full bg-zinc-900 bg-cover bg-center"
                            style={{
                              aspectRatio: artRatio === "9:16" ? "9 / 16" : "2 / 3",
                              backgroundImage: `url(${candidate.dataUrl})`,
                            }}
                          />
                          <span className="block px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-zinc-400">
                            {candidate.style === "preserve" ? "Sab elements" : "Clean"}
                            {selected ? " · selected" : ""}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  thumbnailUrl.startsWith("data:") && (
                    <div
                      role="img"
                      aria-label="Generated poster preview"
                      className="mt-2 rounded-lg border border-zinc-700 bg-zinc-900 bg-cover bg-center"
                      style={{
                        backgroundImage: `url(${thumbnailUrl})`,
                        width: artRatio === "9:16" ? "10.5rem" : "100%",
                        height: artRatio === "9:16" ? "18.667rem" : "12rem",
                      }}
                    />
                  )
                )}

                {artError && <p className="mt-2 text-[11px] text-red-400">{artError}</p>}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-zinc-400 mb-2">Quality & Format Badges</label>
              <div className="flex flex-wrap gap-2">
                {AVAILABLE_BADGES.map(badge => (
                  <button
                    key={badge.id}
                    onClick={() => toggleBadge(badge.id)}
                    className={`px-4 py-2 rounded-md text-sm font-bold transition-all ${
                      selectedBadges.includes(badge.id) 
                        ? badge.color + ' ring-2 ring-white ring-offset-2 ring-offset-zinc-900' 
                        : 'bg-zinc-800 text-zinc-500 hover:bg-zinc-700'
                    }`}
                    style={selectedBadges.includes(badge.id) && badge.id === '4K' ? { backgroundColor: BRAND_COLOR } : {}}
                  >
                    {badge.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-zinc-400 mb-2 flex items-center gap-1"><Video className="w-4 h-4 text-red-500"/> Trailer Link</label>
                <input 
                  type="url" value={trailerUrl} onChange={(e) => setTrailerUrl(e.target.value)}
                  placeholder="YouTube URL"
                  className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-4 py-3 text-white focus:outline-none"
                  style={{ outlineColor: BRAND_COLOR }}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-zinc-400 mb-2 flex items-center gap-1"><Play className="w-4 h-4 text-blue-500"/> Watch Online Link</label>
                <input 
                  type="url" value={watchUrl} onChange={(e) => setWatchUrl(e.target.value)}
                  placeholder="Streaming URL"
                  className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-4 py-3 text-white focus:outline-none"
                  style={{ outlineColor: BRAND_COLOR }}
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-zinc-400 mb-2">TMDB Description (Optional)</label>
              <textarea 
                rows={3} value={description} onChange={(e) => setDescription(e.target.value)}
                placeholder="Details..."
                className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-4 py-3 text-white focus:outline-none resize-none"
                style={{ outlineColor: BRAND_COLOR }}
              />
            </div>

            <button 
              onClick={handlePublish} disabled={isSubmitting}
              className={`w-full text-black font-bold py-4 px-4 rounded-lg flex items-center justify-center space-x-2 transition-all ${isSubmitting ? 'opacity-50 cursor-not-allowed' : 'hover:scale-[1.02]'}`}
              style={{ backgroundColor: BRAND_COLOR }}
            >
              <Plus className="w-6 h-6" />
              <span className="text-lg">{isSubmitting ? 'Publishing...' : 'Publish Movie to Site'}</span>
            </button>
          </div>

          {/* RIGHT: LIVE PREVIEW CARD */}
          <div className="space-y-4">
            <h2 className="text-sm font-bold text-zinc-400 uppercase tracking-wider flex items-center justify-between">
              Live Card Preview
              <span className="text-[10px] text-zinc-600 bg-zinc-800 px-2 py-1 rounded">Desktop View</span>
            </h2>
            
            <div className="w-[200px] flex flex-col gap-2 mx-auto lg:mx-0">
              <div className="relative w-full aspect-[2/3] bg-zinc-800 rounded shadow-lg overflow-hidden border border-zinc-800">
                {thumbnailUrl ? (
                  <img src={thumbnailUrl} alt="Preview" className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-zinc-600">
                    <ImageIcon className="w-10 h-10 mb-2 opacity-50" />
                    <span className="text-xs font-medium text-center px-4">Upload image or paste link to preview</span>
                  </div>
                )}
                
                <div className="absolute top-2 right-2 flex gap-1 z-10">
                  {AVAILABLE_BADGES.filter(b => selectedBadges.includes(b.id)).map((badge) => (
                    <span 
                      key={badge.id} 
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded-sm ${badge.color}`}
                      style={badge.id === '4K' ? { backgroundColor: BRAND_COLOR, color: 'black' } : {}}
                    >
                      {badge.label}
                    </span>
                  ))}
                </div>
              </div>
              
              <div className="px-1">
                <h3 className="font-bold text-white text-[15px] truncate leading-tight">
                  {title || "Movie Title"}
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {year || "2024"}
                </p>
              </div>
            </div>
            
            <p className="text-[11px] text-zinc-500 mt-4 leading-relaxed bg-zinc-900/50 p-3 rounded border border-zinc-800">
              <strong className="text-zinc-300">TMDB Details:</strong> Hum ye data URL me ya movie player page me pass karenge. 
              Details directly movie page par fetch hongi jaise hi user card par click karega.
            </p>
          </div>
        </div>

        {/* Homepage Section Order */}
        <div className="mt-12 bg-zinc-900 p-6 rounded-xl border border-zinc-800">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
            <h2 className="text-xl font-bold">Homepage Section Order</h2>
            <button
              onClick={saveSectionOrder}
              disabled={!orderDirty || orderSaving}
              className={`px-5 py-2 rounded-lg text-sm font-bold transition-all ${
                !orderDirty || orderSaving
                  ? "bg-zinc-800 text-zinc-500 cursor-not-allowed"
                  : "bg-[#ff9800] text-black hover:scale-105"
              }`}
            >
              {orderSaving ? "Saving..." : orderDirty ? "Save Order" : "Saved ✓"}
            </button>
          </div>
          <p className="text-zinc-400 text-sm mb-5">
            Homepage par sections isi order me dikhenge. Up/Down se badlo, phir Save dabao — naye
            sections list me apne aap aa jate hain.
          </p>
          <ol className="space-y-2">
            {sectionOrder.map((id, index) => {
              const definition = HOME_SECTIONS.find((s) => s.id === id);
              return (
                <li
                  key={id}
                  className="flex items-center gap-3 bg-zinc-800 border border-zinc-700 rounded-lg px-4 py-3"
                >
                  <span className="w-6 text-center font-bold text-[#ff9800]">{index + 1}</span>
                  <span className="flex-1 font-medium text-sm sm:text-base">
                    {definition?.label || id}
                    {!definition && (
                      <span className="ml-2 text-xs text-zinc-500">(unknown section)</span>
                    )}
                  </span>
                  <button
                    onClick={() => moveSection(index, -1)}
                    disabled={index === 0}
                    aria-label={`Move ${definition?.label || id} up`}
                    className="p-2 rounded border border-zinc-600 text-zinc-300 hover:border-[#ff9800] hover:text-[#ff9800] disabled:opacity-30 disabled:hover:border-zinc-600 disabled:hover:text-zinc-300 transition-colors"
                  >
                    <ChevronUp className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => moveSection(index, 1)}
                    disabled={index === sectionOrder.length - 1}
                    aria-label={`Move ${definition?.label || id} down`}
                    className="p-2 rounded border border-zinc-600 text-zinc-300 hover:border-[#ff9800] hover:text-[#ff9800] disabled:opacity-30 disabled:hover:border-zinc-600 disabled:hover:text-zinc-300 transition-colors"
                  >
                    <ChevronDown className="w-4 h-4" />
                  </button>
                </li>
              );
            })}
          </ol>
          {orderMessage && (
            <p
              className={`mt-3 text-sm ${
                orderMessage.startsWith("Save failed") ? "text-red-400" : "text-emerald-400"
              }`}
            >
              {orderMessage}
            </p>
          )}
        </div>

        {/* System Prompt: the exact outpaint rulebook the image model receives */}
        <div className="mt-12 bg-zinc-900 p-6 rounded-xl border border-zinc-800">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
            <h2 className="text-xl font-bold">System Prompt</h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={generatePromptTemplate}
                disabled={promptAiBusy || promptSaving}
                title="AI se naya rulebook likhwao (phir check karke Save karo)"
                className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 px-3 py-1.5 text-xs font-bold text-zinc-300 transition-colors hover:border-[#ff9800] hover:text-[#ff9800] disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {promptAiBusy ? "Likha ja raha hai…" : "AI se likhao"}
              </button>
              <button
                type="button"
                onClick={resetPromptTemplate}
                disabled={promptSaving || promptAiBusy}
                className="rounded-md border border-zinc-700 px-3 py-1.5 text-xs font-bold text-zinc-300 transition-colors hover:border-red-500 hover:text-red-400 disabled:opacity-50"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={savePromptTemplates}
                disabled={!promptDirty || promptSaving || promptAiBusy}
                className={`rounded-md px-4 py-1.5 text-xs font-bold transition-all ${
                  !promptDirty || promptSaving || promptAiBusy
                    ? "bg-zinc-800 text-zinc-500 cursor-not-allowed"
                    : "bg-[#ff9800] text-black hover:scale-105"
                }`}
              >
                {promptSaving ? "Saving..." : promptDirty ? "Save Prompt" : "Saved ✓"}
              </button>
            </div>
          </div>
          <p className="text-zinc-400 text-sm mb-4">
            Yahi text image model ko jaata hai — har 2:3 aur 9:16 poster isi rulebook se banta hai.
            Placeholders <code className="text-zinc-300">{"{title}"}</code>,{" "}
            <code className="text-zinc-300">{"{year}"}</code> aur{" "}
            <code className="text-zinc-300">{"{shape}"}</code> render time par replace hote hain.
            Edit karke Save dabao, ya Reset se built-in wapas le aao.
          </p>
          <div className="mb-3 flex gap-2">
            {PROMPT_STYLES.map((style) => (
              <button
                key={style}
                type="button"
                onClick={() => setPromptStyle(style)}
                className={`rounded-md px-3 py-1.5 text-xs font-bold transition-colors ${
                  promptStyle === style
                    ? "bg-[#ff9800] text-black"
                    : "border border-zinc-700 text-zinc-400 hover:text-white"
                }`}
              >
                {style}
                {promptOverrides.includes(style) && (
                  <span
                    className={`ml-1.5 inline-block h-1.5 w-1.5 rounded-full ${
                      promptStyle === style ? "bg-black" : "bg-emerald-400"
                    }`}
                    title="Modified (saved override)"
                  />
                )}
              </button>
            ))}
          </div>
          <textarea
            rows={8}
            value={promptTemplates[promptStyle]}
            onChange={(e) => {
              const next: Record<PromptStyle, string> = { ...promptTemplates };
              next[promptStyle] = e.target.value;
              setPromptTemplates(next);
              setPromptDirty(true);
              setPromptMessage("");
            }}
            spellCheck={false}
            className="w-full resize-y rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-xs leading-relaxed text-zinc-200 focus:outline-none focus:border-[#ff9800]"
          />
          {promptMessage && (
            <p
              className={`mt-3 text-sm ${
                /failed|nahi|unavailable|khali/i.test(promptMessage)
                  ? "text-amber-400"
                  : "text-emerald-400"
              }`}
            >
              {promptMessage}
            </p>
          )}
        </div>

        {/* Manage Movies Section */}
        <div className="mt-12 bg-zinc-900 p-6 rounded-xl border border-zinc-800">
          <h2 className="text-xl font-bold mb-6">Manage Latest Releases</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {movies.map((movie) => (
              <div key={movie._id} className="bg-zinc-800 p-2 rounded-lg border border-zinc-700 flex flex-col gap-2 group relative">
                <div className="w-full aspect-[2/3] bg-black rounded overflow-hidden relative">
                  {movie.thumbnailUrl && <img src={movie.thumbnailUrl} className="w-full h-full object-cover" />}
                  <div className="absolute top-1 right-1 flex gap-0.5">
                    {movie.qualityBadges?.slice(0,2).map((badge: string) => (
                      <span key={badge} className="text-[8px] font-bold px-1 py-[1px] rounded-sm bg-black/80 text-white">
                        {badge}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="px-1 pb-1">
                  <h3 className="font-bold text-xs text-white truncate">{movie.title}</h3>
                  <p className="text-[10px] text-zinc-400">{movie.year}</p>
                </div>
                <button 
                  onClick={() => handleDelete(movie._id)}
                  className="absolute top-1 left-1 p-1.5 bg-red-600/90 text-white hover:bg-red-500 rounded transition-all opacity-0 group-hover:opacity-100"
                  title="Delete Movie"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
            {movies.length === 0 && <p className="text-zinc-500 text-sm col-span-full">No movies found in database.</p>}
          </div>
        </div>
      </div>

      {/* SUCCESS MODAL */}
      {showSuccessModal && lastPublishedMovie && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-zinc-900 border border-[#ff9800] rounded-2xl p-8 max-w-sm w-full shadow-[0_0_50px_rgba(255,152,0,0.2)] flex flex-col items-center text-center animate-in zoom-in-95 duration-300">
            <div className="w-16 h-16 bg-[#ff9800]/20 text-[#ff9800] rounded-full flex items-center justify-center mb-6">
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7"></path></svg>
            </div>
            <h2 className="text-2xl font-bold text-white mb-2">Published Live!</h2>
            <p className="text-zinc-400 mb-6">Your movie has been added to the database and homepage.</p>
            
            <div className="relative aspect-[2/3] w-32 rounded shadow-lg overflow-hidden border border-zinc-700 mb-6">
              <img src={lastPublishedMovie.thumbnailUrl} alt="Poster" className="w-full h-full object-cover" />
            </div>
            <h3 className="font-bold text-lg">{lastPublishedMovie.title}</h3>
            
            <button 
              onClick={() => setShowSuccessModal(false)}
              className="mt-8 w-full bg-[#ff9800] text-black font-bold py-3 rounded-lg hover:bg-[#ff9800]/90 transition-colors"
            >
              Continue Publishing
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
