/**
 * Zero-Edge-Function static asset URL resolver (`asset-map.json`).
 *
 * Loads `/assets/asset-map.json` at page boot and installs
 * `globalThis.__gzResolveAssetUrl(rawUri)` so Filament WebGL2 Wasm, Bevy
 * WebGPU Wasm, and `ServerlessGazebo` resolve `model://`, `file://`,
 * `package://`, relative path, basename, and legacy `/assets/resolve?uri=...`
 * URLs directly to immutable `/assets/...` static files with zero server
 * round-trips or Netlify Edge Function dependency.
 */

export type StaticAssetMap = Readonly<Record<string, string>>;

function hasPathTraversal(raw: string): boolean {
  if (raw.includes("\0")) return true;
  if (/(^|\/|\\)(?:\.\.|%2e%2e)(\/|\\|$)/i.test(raw)) return true;
  try {
    const decoded = decodeURIComponent(raw);
    if (decoded.includes("\0")) return true;
    if (/(^|\/|\\)(?:\.\.|%2e%2e)(\/|\\|$)/i.test(decoded)) return true;
  } catch {
    return true;
  }
  return false;
}

/**
 * Unwraps `/assets/resolve?uri=<encoded>` (or full `http(s)://.../assets/resolve?uri=...`)
 * back to the raw asset URI so legacy preset strings resolve directly via the
 * static asset map with zero `/assets/resolve` HTTP requests.
 */
export function unwrapResolveApiUri(rawUri: string): string {
  const trimmed = (rawUri || "").trim();
  if (!trimmed) return "";
  if (trimmed.includes("/assets/resolve")) {
    try {
      const parsed = new URL(trimmed, "http://localhost");
      if (parsed.pathname.endsWith("/assets/resolve")) {
        const inner = parsed.searchParams.get("uri");
        if (inner && inner.trim()) {
          return inner.trim();
        }
      }
    } catch {
      // Fall through to raw handling.
    }
  }
  return trimmed;
}

function normalizeAssetKey(rawUri: string): string | null {
  const unwrapped = unwrapResolveApiUri(rawUri);
  if (!unwrapped || hasPathTraversal(unwrapped)) {
    return null;
  }

  let decoded = unwrapped;
  try {
    decoded = decodeURIComponent(unwrapped);
  } catch {
    decoded = unwrapped;
  }
  if (decoded.includes("\0")) {
    return null;
  }

  const stripped = decoded
    .replace(/^(file|model|package):\/\//i, "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");

  const segments = stripped.split("/").filter((s) => s.length > 0);
  if (segments.length === 0 || segments.some((s) => s === "..")) {
    return null;
  }

  return segments.join("/");
}

/**
 * Pure synchronous lookup against a loaded `asset-map.json` table.
 * Returns a direct `/assets/...` URL or `null` if not found / invalid.
 */
export function resolveAssetFromMap(
  rawUri: string,
  assetMap: StaticAssetMap | null | undefined,
): string | null {
  if (!assetMap || typeof rawUri !== "string") {
    return null;
  }
  const unwrapped = unwrapResolveApiUri(rawUri);
  if (!unwrapped || hasPathTraversal(unwrapped)) {
    return null;
  }

  // Already a direct static /assets/... URL (not /assets/resolve).
  if (
    unwrapped.startsWith("/assets/") &&
    !unwrapped.startsWith("/assets/resolve")
  ) {
    return unwrapped;
  }

  const normalized = normalizeAssetKey(unwrapped);
  if (!normalized) {
    return null;
  }

  // 1. Exact key match (raw `model://...`, normalized relative path, or exact basename).
  const direct = assetMap[unwrapped] ?? assetMap[normalized];
  if (typeof direct === "string" && direct.length > 0) {
    return direct;
  }

  // 2. Suffix match for deeper workspace / absolute paths ending in a known relative path.
  for (const [key, url] of Object.entries(assetMap)) {
    if (
      key.includes("/") &&
      !key.includes("://") &&
      normalized.endsWith("/" + key)
    ) {
      return url;
    }
  }

  // 3. Unique basename fallback.
  const base = normalized.split("/").pop() || "";
  if (base && typeof assetMap[base] === "string" && assetMap[base].length > 0) {
    return assetMap[base];
  }

  return null;
}

/**
 * Fetches `/assets/asset-map.json` cleanly; returns `null` (never throws) if
 * absent (e.g. in live dev-server mode where `/assets/resolve` handles lookup).
 */
export async function loadStaticAssetMap(
  mapUrl: string = "/assets/asset-map.json",
  fetchFn?: typeof fetch,
): Promise<StaticAssetMap | null> {
  const fn = fetchFn ?? (typeof fetch === "function" ? fetch : null);
  if (!fn) {
    return null;
  }
  try {
    const resp = await fn(mapUrl, { cache: "no-cache" });
    if (!resp || !resp.ok || typeof resp.json !== "function") {
      return null;
    }
    const parsed = await resp.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string" && v.length > 0) {
        clean[k] = v;
      }
    }
    return Object.keys(clean).length > 0 ? clean : null;
  } catch {
    return null;
  }
}

/**
 * Installs `globalThis.__gzResolveAssetUrl(rawUri)` (and `__gzAssetMap`) so
 * both Filament Wasm and Bevy Wasm resolve static assets with zero
 * `/assets/resolve` calls on static hosts like Netlify (`--no-build`).
 */
export function installGlobalAssetResolver(
  assetMap: StaticAssetMap | null,
): (rawUri: string) => string | null {
  const g = globalThis as Record<string, any>;
  g.__gzAssetMap = assetMap;
  const resolver = (rawUri: string): string | null =>
    resolveAssetFromMap(rawUri, assetMap);
  g.__gzResolveAssetUrl = resolver;
  return resolver;
}

/**
 * Resolves an environment map or asset URL using the installed static asset
 * map first, falling back gracefully to the original URL when absent.
 */
export function resolveEnvMapUrl(
  rawUrl: string | undefined,
  assetMap?: StaticAssetMap | null,
): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) {
    return "";
  }
  const effectiveMap =
    assetMap !== undefined
      ? assetMap
      : ((globalThis as Record<string, any>).__gzAssetMap as StaticAssetMap | null | undefined);
  const direct = resolveAssetFromMap(trimmed, effectiveMap);
  if (direct) {
    return direct;
  }
  return trimmed;
}
