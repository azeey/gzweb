/**
 * Client-side zipped SDF + assets loader for Serverless Gazebo.
 *
 * Supports:
 *  - Zero-dependency ZIP extraction (Store method 0 + Deflate method 8 via
 *    browser native `DecompressionStream("deflate-raw")`, with Node `zlib`
 *    fallback in Jest/Node environments).
 *  - World `.sdf` discovery OR auto-wrapping standalone `model.sdf` zips into
 *    a studio `<world>` with ground plane + sun light.
 *  - Recursive `<include><uri>model://...</uri></include>` expansion against
 *    nested `model.sdf` / `model.config` directories inside the zip.
 *  - Lazy-loaded Three.js Collada (`.dae`) & Wavefront (`.obj` + `.mtl`) ->
 *    `.glb` conversion with exact Gazebo Z-up AABB `<box>` collision fallback.
 *  - Multi-file `.gltf` `.bin`/texture URI rewriting and in-memory virtual
 *    asset registration (`/__gz_virtual/<id>/...`) working seamlessly in both
 *    Bevy WebGPU and Filament WebGL2 with zero backend uploads.
 */

import {
  clearVirtualAssets,
  registerVirtualAssets,
  VIRTUAL_ASSET_PREFIX,
  VirtualAssetEntry,
} from "./AssetResolver";
import { VirtualFileEntry } from "./ServerlessGazebo";

export interface GazeboAabb {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  center: [number, number, number];
}

export interface ConvertedMeshResult {
  glbBytes: Uint8Array;
  aabbGz: GazeboAabb;
}

export type MeshConverterFn = (
  meshPath: string,
  filesByPath: Map<string, Uint8Array>,
) => Promise<ConvertedMeshResult>;

export interface ZipWorldLoadOptions {
  /** Override URL for the lazy-loaded Three.js converter ES module. */
  converterModuleUrl?: string;
  /** Optional injected mesh converter (primarily for unit tests). */
  meshConverter?: MeshConverterFn;
  /** Progress callback while extracting/converting meshes. */
  onProgress?: (stage: string, detail?: string) => void;
  /** Original archive filename (used for fallback world naming). */
  fileName?: string;
}

export interface LoadedZipWorld {
  worldName: string;
  sdfXml: string;
  envMapUrl: string;
  cameraPose: string | null;
  virtualFiles: VirtualFileEntry[];
  warnings: string[];
  convertedMeshes: string[];
  assetCount: number;
  uploadId: number;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
  bin: "application/octet-stream",
  stl: "model/stl",
  obj: "text/plain; charset=utf-8",
  mtl: "text/plain; charset=utf-8",
  dae: "model/vnd.collada+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  hdr: "image/vnd.radiance",
  exr: "image/x-exr",
  sdf: "application/xml; charset=utf-8",
  xml: "application/xml; charset=utf-8",
};

const REGISTERED_ASSET_EXTS = new Set([
  "glb",
  "gltf",
  "bin",
  "stl",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "hdr",
  "exr",
]);

let nextUploadSeq = 1;
let cachedConverterPromise: Promise<MeshConverterFn> | null = null;

function extOf(p: string): string {
  const base = p.split("/").pop() || "";
  const idx = base.lastIndexOf(".");
  return idx >= 0 ? base.slice(idx + 1).toLowerCase() : "";
}

function dirnamePosix(p: string): string {
  const idx = p.lastIndexOf("/");
  return idx >= 0 ? p.slice(0, idx) : "";
}

function normalizePosixPath(raw: string): string | null {
  const cleaned = raw
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .split("?")[0]
    .split("#")[0];
  if (!cleaned || cleaned.includes("\0")) return null;
  const parts = cleaned.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") return null;
    stack.push(part);
  }
  return stack.length > 0 ? stack.join("/") : null;
}

function joinRelativePosix(baseDir: string, rel: string): string | null {
  const cleaned = rel
    .replace(/\\/g, "/")
    .split("?")[0]
    .split("#")[0];
  if (!cleaned || cleaned.includes("\0")) return null;
  const combined =
    baseDir && !cleaned.startsWith("/") ? `${baseDir}/${cleaned}` : cleaned;
  const stack: string[] = [];
  for (const part of combined.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.length > 0 ? stack.join("/") : null;
}

function sanitizeWorldName(raw: string): string {
  const cleaned = raw
    .replace(/\.zip$/i, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "uploaded_world";
}

function guessMime(p: string): string {
  return MIME_BY_EXT[extOf(p)] || "application/octet-stream";
}

// ---------------------------------------------------------------------------
// 1. Zero-Dependency ZIP Reader (Method 0 Store + Method 8 Deflate)
// ---------------------------------------------------------------------------

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== "undefined") {
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    const ds = new DecompressionStream("deflate-raw");
    const stream = new Blob([copy.buffer]).stream().pipeThrough(ds);
    const outAb = await new Response(stream).arrayBuffer();
    return new Uint8Array(outAb);
  }

  // Fallback for Node/Jest runtimes where global DecompressionStream may be absent.
  const g = globalThis as Record<string, any>;
  if (typeof g.process !== "undefined" && g.process?.versions?.node) {
    // Use indirect require so browser bundlers never pull Node builtins.
    const req = Function("return typeof require === 'function' ? require : null")();
    if (req) {
      const zlib = req("zlib");
      const out = zlib.inflateRawSync(Buffer.from(compressed));
      return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
    }
  }

  throw new Error(
    "This browser does not support DecompressionStream('deflate-raw') required to extract compressed .zip files.",
  );
}

/**
 * Extracts all regular files from a standard ZIP archive into a Map keyed by
 * clean POSIX paths (skipping `__MACOSX/`, `.DS_Store`, and rejecting `..`).
 */
export async function extractZipEntries(
  input: ArrayBuffer | Uint8Array,
): Promise<Map<string, Uint8Array>> {
  const bytes =
    input instanceof Uint8Array
      ? input
      : new Uint8Array(input);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (bytes.byteLength < 22) {
    throw new Error("Invalid .zip archive: file is too small.");
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const minEocd = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minEocd; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid .zip archive: End of Central Directory not found.");
  }

  const totalEntries = dv.getUint16(eocdOffset + 10, true);
  const cdSize = dv.getUint32(eocdOffset + 12, true);
  const cdOffset = dv.getUint32(eocdOffset + 16, true);
  if (cdOffset + cdSize > bytes.byteLength) {
    throw new Error("Invalid .zip archive: Central Directory is out of bounds.");
  }

  const decoder = new TextDecoder("utf-8");
  const files = new Map<string, Uint8Array>();
  let pos = cdOffset;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (pos + 46 > bytes.byteLength || dv.getUint32(pos, true) !== 0x02014b50) {
      throw new Error(`Invalid .zip archive: bad Central Directory entry #${idx}.`);
    }
    const method = dv.getUint16(pos + 10, true);
    const compressedSize = dv.getUint32(pos + 20, true);
    const nameLen = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const commentLen = dv.getUint16(pos + 32, true);
    const localHdrOff = dv.getUint32(pos + 42, true);

    const rawName = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    // Skip directories and macOS resource forks.
    if (rawName.endsWith("/") || rawName.endsWith("\\")) continue;
    const normName = normalizePosixPath(rawName);
    if (!normName) continue;
    if (
      normName.startsWith("__MACOSX/") ||
      normName.includes("/__MACOSX/") ||
      normName.endsWith("/.DS_Store") ||
      normName === ".DS_Store" ||
      (normName.split("/").pop() || "").startsWith("._")
    ) {
      continue;
    }

    if (
      localHdrOff + 30 > bytes.byteLength ||
      dv.getUint32(localHdrOff, true) !== 0x04034b50
    ) {
      throw new Error(`Invalid .zip archive: bad local header for ${normName}.`);
    }
    const lfhNameLen = dv.getUint16(localHdrOff + 26, true);
    const lfhExtraLen = dv.getUint16(localHdrOff + 28, true);
    const dataStart = localHdrOff + 30 + lfhNameLen + lfhExtraLen;
    if (dataStart + compressedSize > bytes.byteLength) {
      throw new Error(`Invalid .zip archive: truncated data for ${normName}.`);
    }

    const compressedSlice = bytes.subarray(dataStart, dataStart + compressedSize);
    let data: Uint8Array;
    if (method === 0) {
      data = new Uint8Array(compressedSlice.byteLength);
      data.set(compressedSlice);
    } else if (method === 8) {
      data = await inflateRawBytes(compressedSlice);
    } else {
      throw new Error(
        `Unsupported ZIP compression method (${method}) for ${normName}. Use standard Deflate or Store.`,
      );
    }
    files.set(normName, data);
  }

  return files;
}

// ---------------------------------------------------------------------------
// 2. Zip Path Resolution & SDF Discovery / Wrapping / <include> Expansion
// ---------------------------------------------------------------------------

function resolveZipPath(
  rawUri: string,
  baseDir: string,
  files: Map<string, Uint8Array>,
): string | null {
  const trimmed = (rawUri || "").trim();
  if (!trimmed || /^https?:\/\//i.test(trimmed) || trimmed.startsWith("data:")) {
    return null;
  }

  const stripped = trimmed
    .replace(/^(?:file|model|package):\/\//i, "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  if (!stripped) return null;

  const candidates: string[] = [];
  if (baseDir && !/^(?:file|model|package):\/\//i.test(trimmed)) {
    const joined = joinRelativePosix(baseDir, stripped);
    if (joined) candidates.push(joined);
  }
  const norm = normalizePosixPath(stripped);
  if (norm) candidates.push(norm);

  // 1. Exact path match
  for (const c of candidates) {
    if (files.has(c)) return c;
  }

  // 2. Suffix match (handles zips wrapped in a top-level folder like `my_zip/my_model/meshes/a.dae`)
  const lowerCandidates = candidates.map((c) => c.toLowerCase());
  const suffixHits: string[] = [];
  for (const k of files.keys()) {
    const lk = k.toLowerCase();
    for (const lc of lowerCandidates) {
      if (lk === lc || lk.endsWith("/" + lc)) {
        suffixHits.push(k);
        break;
      }
    }
  }
  if (suffixHits.length > 0) {
    suffixHits.sort((a, b) => a.length - b.length);
    return suffixHits[0];
  }

  // 3. Unique basename fallback
  const baseName = (stripped.split("/").pop() || "").toLowerCase();
  if (baseName) {
    const baseHits: string[] = [];
    for (const k of files.keys()) {
      if ((k.split("/").pop() || "").toLowerCase() === baseName) {
        baseHits.push(k);
      }
    }
    if (baseHits.length === 1) {
      return baseHits[0];
    }
  }

  return null;
}

function findModelSdfInZip(
  includeUri: string,
  baseDir: string,
  files: Map<string, Uint8Array>,
): string | null {
  const stripped = includeUri
    .trim()
    .replace(/^(?:file|model|package):\/\//i, "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
  if (!stripped) return null;

  // Direct .sdf reference
  if (stripped.toLowerCase().endsWith(".sdf")) {
    return resolveZipPath(stripped, baseDir, files);
  }

  // Check for `<dir>/model.config` first to respect its `<sdf>` entry.
  const configPath = resolveZipPath(`${stripped}/model.config`, baseDir, files);
  if (configPath) {
    const cfgDir = dirnamePosix(configPath);
    const cfgXml = new TextDecoder("utf-8").decode(files.get(configPath)!);
    const sdfMatches = Array.from(cfgXml.matchAll(/<sdf[^>]*>([^<]+)<\/sdf>/gi));
    if (sdfMatches.length > 0) {
      // Prefer the last/newest <sdf> tag in model.config
      const targetSdf = sdfMatches[sdfMatches.length - 1][1].trim();
      const hit = resolveZipPath(targetSdf, cfgDir, files);
      if (hit) return hit;
    }
  }

  // Direct `model.sdf` under `<stripped>/`
  const directModelSdf = resolveZipPath(`${stripped}/model.sdf`, baseDir, files);
  if (directModelSdf) return directModelSdf;

  // Any `.sdf` directly inside a directory matching `<stripped>`
  const lowerSuffix = `/${stripped.toLowerCase()}/`;
  const lowerPrefix = `${stripped.toLowerCase()}/`;
  for (const k of files.keys()) {
    const lk = k.toLowerCase();
    if (!lk.endsWith(".sdf")) continue;
    if (lk.startsWith(lowerPrefix) || lk.includes(lowerSuffix)) {
      return k;
    }
  }

  return null;
}

function extractFirstModelBlock(sdfXml: string): string | null {
  const m = sdfXml.match(/<model\b[^>]*>[\s\S]*?<\/model>/i);
  return m ? m[0] : null;
}

function wrapStandaloneModelInWorld(
  modelSdfXml: string,
  fallbackName: string,
): { worldName: string; worldXml: string } {
  const modelBlock = extractFirstModelBlock(modelSdfXml);
  if (!modelBlock) {
    throw new Error("SDF file does not contain a <world> or <model> element.");
  }
  const nameMatch = modelBlock.match(/<model\b[^>]*\bname\s*=\s*["']([^"']+)["']/i);
  const worldName = sanitizeWorldName(
    nameMatch ? `${nameMatch[1]}_world` : fallbackName,
  );
  const worldXml = `<?xml version="1.0" ?>
<sdf version="1.9">
  <world name="${worldName}">
    <physics name="default" type="mujoco">
      <max_step_size>0.004</max_step_size>
      <real_time_factor>1.0</real_time_factor>
    </physics>
    <gui fullscreen="0">
      <camera name="user_camera">
        <pose>3.6 -3.6 2.5 0 0.44 2.356</pose>
      </camera>
    </gui>
    <light type="directional" name="sun">
      <cast_shadows>true</cast_shadows>
      <pose>0 0 10 0 0 0</pose>
      <diffuse>0.9 0.9 0.88 1</diffuse>
      <specular>0.3 0.3 0.3 1</specular>
      <direction>-0.45 0.35 -0.82</direction>
    </light>
    <model name="ground_plane">
      <static>true</static>
      <link name="link">
        <collision name="collision">
          <geometry>
            <plane>
              <normal>0 0 1</normal>
              <size>24 24</size>
            </plane>
          </geometry>
        </collision>
        <visual name="visual">
          <geometry>
            <plane>
              <normal>0 0 1</normal>
              <size>24 24</size>
            </plane>
          </geometry>
          <material>
            <ambient>0.35 0.38 0.42 1</ambient>
            <diffuse>0.48 0.52 0.58 1</diffuse>
            <specular>0.08 0.08 0.08 1</specular>
          </material>
        </visual>
      </link>
    </model>
    ${modelBlock}
  </world>
</sdf>`;
  return { worldName, worldXml };
}

function rewriteRelativeUrisInXml(
  xml: string,
  baseDir: string,
  files: Map<string, Uint8Array>,
): string {
  if (!baseDir) return xml;
  return xml.replace(
    /(<(?:uri|albedo_map|normal_map|roughness_map|metalness_map|emissive_map|environment_map|diffuse_map|specular_map)\b[^>]*>)([^<]+)(<\/(?:uri|albedo_map|normal_map|roughness_map|metalness_map|emissive_map|environment_map|diffuse_map|specular_map)>)/gi,
    (full, openTag, rawVal, closeTag) => {
      const trimmed = rawVal.trim();
      if (
        !trimmed ||
        /^(?:model|file|package|https?):\/\//i.test(trimmed) ||
        trimmed.startsWith("/")
      ) {
        return full;
      }
      const resolved = resolveZipPath(trimmed, baseDir, files);
      return resolved ? `${openTag}${resolved}${closeTag}` : full;
    },
  );
}

function applyIncludeOverridesToModel(
  modelXml: string,
  overrideName: string | null,
  overridePose: string | null,
  overrideStatic: string | null,
): string {
  let out = modelXml;
  if (overrideName) {
    if (/\bname\s*=\s*["'][^"']*["']/i.test(out.slice(0, out.indexOf(">") + 1))) {
      out = out.replace(
        /(<model\b[^>]*\bname\s*=\s*)(["'])[^"']*\2/i,
        `$1"${overrideName.replace(/"/g, "&quot;")}"`,
      );
    } else {
      out = out.replace(
        /<model\b/i,
        `<model name="${overrideName.replace(/"/g, "&quot;")}"`,
      );
    }
  }

  const openEnd = out.indexOf(">");
  if (openEnd < 0) return out;
  const header = out.slice(0, openEnd + 1);
  let body = out.slice(openEnd + 1);

  if (overridePose) {
    // Only replace a direct top-level <pose> before the first <link>/<joint>/<model>
    const firstChildIdx = body.search(/<(?:link|joint|model|plugin)\b/i);
    const preamble = firstChildIdx >= 0 ? body.slice(0, firstChildIdx) : body;
    const rest = firstChildIdx >= 0 ? body.slice(firstChildIdx) : "";
    if (/<pose\b[^>]*>[\s\S]*?<\/pose>/i.test(preamble)) {
      body =
        preamble.replace(
          /<pose\b[^>]*>[\s\S]*?<\/pose>/i,
          `<pose>${overridePose}</pose>`,
        ) + rest;
    } else {
      body = `\n      <pose>${overridePose}</pose>${body}`;
    }
  }

  if (overrideStatic) {
    const firstChildIdx = body.search(/<(?:link|joint|model|plugin)\b/i);
    const preamble = firstChildIdx >= 0 ? body.slice(0, firstChildIdx) : body;
    const rest = firstChildIdx >= 0 ? body.slice(firstChildIdx) : "";
    if (/<static\b[^>]*>[\s\S]*?<\/static>/i.test(preamble)) {
      body =
        preamble.replace(
          /<static\b[^>]*>[\s\S]*?<\/static>/i,
          `<static>${overrideStatic}</static>`,
        ) + rest;
    } else {
      body = `\n      <static>${overrideStatic}</static>${body}`;
    }
  }

  return header + body;
}

/**
 * Recursively expands `<include><uri>model://...</uri></include>` tags against
 * nested `model.sdf` files in the archive, preserving `<name>`, `<pose>`, and
 * `<static>` overrides.
 */
export function expandSdfIncludes(
  sdfXml: string,
  baseDir: string,
  files: Map<string, Uint8Array>,
  warnings: string[],
  depth: number = 0,
): string {
  if (depth > 4) {
    warnings.push("Stopped recursive <include> expansion at max depth 4.");
    return sdfXml;
  }

  const decoder = new TextDecoder("utf-8");
  return sdfXml.replace(/<include\b[^>]*>[\s\S]*?<\/include>/gi, (block) => {
    const uriMatch = block.match(/<uri\b[^>]*>([^<]+)<\/uri>/i);
    if (!uriMatch) {
      warnings.push("Skipped <include> block missing <uri>.");
      return "";
    }
    const uri = uriMatch[1].trim();
    const nameMatch = block.match(/<name\b[^>]*>([^<]+)<\/name>/i);
    const poseMatch = block.match(/<pose\b[^>]*>([^<]+)<\/pose>/i);
    const staticMatch = block.match(/<static\b[^>]*>([^<]+)<\/static>/i);

    const modelSdfPath = findModelSdfInZip(uri, baseDir, files);
    if (!modelSdfPath) {
      warnings.push(`Unresolved <include> URI skipped: ${uri}`);
      return "";
    }

    const nestedDir = dirnamePosix(modelSdfPath);
    const nestedXml = decoder.decode(files.get(modelSdfPath)!);
    let modelBlock = extractFirstModelBlock(nestedXml);
    if (!modelBlock) {
      warnings.push(`Included SDF "${modelSdfPath}" contains no <model> tag.`);
      return "";
    }

    modelBlock = rewriteRelativeUrisInXml(modelBlock, nestedDir, files);
    modelBlock = applyIncludeOverridesToModel(
      modelBlock,
      nameMatch ? nameMatch[1].trim() : null,
      poseMatch ? poseMatch[1].trim() : null,
      staticMatch ? staticMatch[1].trim() : null,
    );

    return expandSdfIncludes(modelBlock, nestedDir, files, warnings, depth + 1);
  });
}

// ---------------------------------------------------------------------------
// 3. GLB JSON AABB Extractor (pure JS, no Three.js needed for .glb colliders)
// ---------------------------------------------------------------------------

function extractGlbGazeboAabb(glbBytes: Uint8Array): GazeboAabb | null {
  try {
    if (glbBytes.byteLength < 28) return null;
    const dv = new DataView(
      glbBytes.buffer,
      glbBytes.byteOffset,
      glbBytes.byteLength,
    );
    if (dv.getUint32(0, true) !== 0x46546c67) return null; // "glTF"
    const jsonLen = dv.getUint32(12, true);
    if (20 + jsonLen > glbBytes.byteLength) return null;
    const json = JSON.parse(
      new TextDecoder("utf-8").decode(glbBytes.subarray(20, 20 + jsonLen)),
    );
    const accessors = Array.isArray(json.accessors) ? json.accessors : [];
    const meshes = Array.isArray(json.meshes) ? json.meshes : [];

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (const mesh of meshes) {
      for (const prim of mesh.primitives || []) {
        const posIdx = prim.attributes?.POSITION;
        if (typeof posIdx !== "number") continue;
        const acc = accessors[posIdx];
        if (!acc || !Array.isArray(acc.min) || !Array.isArray(acc.max)) continue;
        minX = Math.min(minX, Number(acc.min[0]));
        minY = Math.min(minY, Number(acc.min[1]));
        minZ = Math.min(minZ, Number(acc.min[2]));
        maxX = Math.max(maxX, Number(acc.max[0]));
        maxY = Math.max(maxY, Number(acc.max[1]));
        maxZ = Math.max(maxZ, Number(acc.max[2]));
      }
    }

    if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;
    // Y-up glTF -> Gazebo Z-up via rotX(+90°): gx = x, gy = -z, gz = y
    const gxMin = minX;
    const gxMax = maxX;
    const gyMin = -maxZ;
    const gyMax = -minZ;
    const gzMin = minY;
    const gzMax = maxY;
    return {
      min: [gxMin, gyMin, gzMin],
      max: [gxMax, gyMax, gzMax],
      size: [
        Math.max(0.02, gxMax - gxMin),
        Math.max(0.02, gyMax - gyMin),
        Math.max(0.02, gzMax - gzMin),
      ],
      center: [
        0.5 * (gxMin + gxMax),
        0.5 * (gyMin + gyMax),
        0.5 * (gzMin + gzMax),
      ],
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 4. Multi-file .gltf Rewriter & <collision> AABB Box Replacement
// ---------------------------------------------------------------------------

function rewriteGltfRelativeUris(
  gltfBytes: Uint8Array,
  gltfPath: string,
  uploadPrefix: string,
  files: Map<string, Uint8Array>,
): Uint8Array {
  try {
    const json = JSON.parse(new TextDecoder("utf-8").decode(gltfBytes));
    const dir = dirnamePosix(gltfPath);
    let mutated = false;

    const rewriteUri = (u: string): string => {
      if (!u || u.startsWith("data:") || /^https?:\/\//i.test(u)) return u;
      const resolved = resolveZipPath(u, dir, files);
      if (resolved) {
        mutated = true;
        return `${uploadPrefix}${resolved}`;
      }
      return u;
    };

    if (Array.isArray(json.buffers)) {
      for (const b of json.buffers) {
        if (typeof b.uri === "string") b.uri = rewriteUri(b.uri);
      }
    }
    if (Array.isArray(json.images)) {
      for (const img of json.images) {
        if (typeof img.uri === "string") img.uri = rewriteUri(img.uri);
      }
    }
    if (!mutated) return gltfBytes;
    return new TextEncoder().encode(JSON.stringify(json));
  } catch {
    return gltfBytes;
  }
}

function parseScaleTuple(meshBlock: string): [number, number, number] {
  const m = meshBlock.match(/<scale\b[^>]*>([^<]+)<\/scale>/i);
  if (!m) return [1, 1, 1];
  const nums = m[1].trim().split(/\s+/).map(Number);
  if (nums.length >= 3 && nums.every((n) => Number.isFinite(n) && n !== 0)) {
    return [Math.abs(nums[0]), Math.abs(nums[1]), Math.abs(nums[2])];
  }
  return [1, 1, 1];
}

function offsetCollisionPose(
  collisionXml: string,
  dx: number,
  dy: number,
  dz: number,
): string {
  if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) < 1e-4) {
    return collisionXml;
  }
  const openEnd = collisionXml.indexOf(">");
  if (openEnd < 0) return collisionXml;
  const header = collisionXml.slice(0, openEnd + 1);
  const body = collisionXml.slice(openEnd + 1);

  const poseMatch = body.match(/<pose\b([^>]*)>([^<]+)<\/pose>/i);
  if (poseMatch) {
    const nums = poseMatch[2].trim().split(/\s+/).map(Number);
    if (nums.length >= 3 && nums.every(Number.isFinite)) {
      const rx = nums[3] ?? 0;
      const ry = nums[4] ?? 0;
      const rz = nums[5] ?? 0;
      const nextPose = `<pose${poseMatch[1]}>${(nums[0] + dx).toFixed(5)} ${(nums[1] + dy).toFixed(5)} ${(nums[2] + dz).toFixed(5)} ${rx} ${ry} ${rz}</pose>`;
      return header + body.replace(poseMatch[0], nextPose);
    }
  }
  return `${header}\n          <pose>${dx.toFixed(5)} ${dy.toFixed(5)} ${dz.toFixed(5)} 0 0 0</pose>${body}`;
}

async function loadLazyMeshConverter(
  moduleUrl: string,
): Promise<MeshConverterFn> {
  if (!cachedConverterPromise) {
    const resolvedUrl =
      typeof window !== "undefined" &&
      window.location &&
      moduleUrl.startsWith("/")
        ? new URL(moduleUrl, window.location.origin).href
        : moduleUrl;
    // Prevent Rollup/TS static bundler from trying to inline the lazy module.
    const dynamicImport = Function("u", "return import(u)") as (
      u: string,
    ) => Promise<any>;
    cachedConverterPromise = dynamicImport(resolvedUrl).then((mod) => {
      if (!mod || typeof mod.convertMeshToGlb !== "function") {
        throw new Error(
          `Mesh converter module at ${resolvedUrl} does not export convertMeshToGlb.`,
        );
      }
      return mod.convertMeshToGlb as MeshConverterFn;
    });
  }
  return cachedConverterPromise;
}

// ---------------------------------------------------------------------------
// 5. Public Main Entry: `loadZippedWorld(buffer, options)`
// ---------------------------------------------------------------------------

/**
 * Extracts a client-side `.zip` containing an SDF world (or standalone
 * `model.sdf`) + meshes/textures, converts `.dae`/`.obj` visual meshes to
 * binary `.glb`, replaces non-MuJoCo `.dae`/`.glb` collision meshes with exact
 * AABB `<box>` colliders, registers all virtual assets under `/__gz_virtual/`,
 * and returns a `LoadedZipWorld` ready for `ServerlessGazebo.loadCustomWorld`.
 */
export async function loadZippedWorld(
  zipBuffer: ArrayBuffer | Uint8Array,
  options: ZipWorldLoadOptions = {},
): Promise<LoadedZipWorld> {
  const warnings: string[] = [];
  options.onProgress?.("Extracting .zip archive…");

  const files = await extractZipEntries(zipBuffer);
  if (files.size === 0) {
    throw new Error("The uploaded .zip archive is empty.");
  }

  // 1. Locate root world .sdf (or auto-wrap standalone model.sdf).
  const sdfPaths = Array.from(files.keys())
    .filter((p) => extOf(p) === "sdf")
    .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  if (sdfPaths.length === 0) {
    throw new Error(
      "No .sdf file found inside the uploaded .zip archive. Include a world .sdf or model.sdf.",
    );
  }

  const decoder = new TextDecoder("utf-8");
  let rootSdfPath = "";
  let rootSdfXml = "";
  let worldName = sanitizeWorldName(options.fileName || "uploaded_world");

  for (const p of sdfPaths) {
    const txt = decoder.decode(files.get(p)!);
    if (/<world\b/i.test(txt)) {
      rootSdfPath = p;
      rootSdfXml = txt;
      const wm = txt.match(/<world\b[^>]*\bname\s*=\s*["']([^"']+)["']/i);
      if (wm && wm[1]) worldName = wm[1].trim();
      break;
    }
  }

  if (!rootSdfPath) {
    // Auto-wrap standalone model.sdf in a studio world
    for (const p of sdfPaths) {
      const txt = decoder.decode(files.get(p)!);
      if (/<model\b/i.test(txt)) {
        rootSdfPath = p;
        const wrapped = wrapStandaloneModelInWorld(txt, worldName);
        worldName = wrapped.worldName;
        rootSdfXml = wrapped.worldXml;
        warnings.push(
          `Auto-wrapped standalone "${p}" into studio world "${worldName}".`,
        );
        break;
      }
    }
  }

  if (!rootSdfPath) {
    throw new Error(
      "No <world> or <model> element found in any .sdf file inside the .zip archive.",
    );
  }

  const rootDir = dirnamePosix(rootSdfPath);
  options.onProgress?.("Expanding SDF <include> models…", rootSdfPath);

  // 2. Expand nested <include> tags against models inside the zip.
  let expandedXml = expandSdfIncludes(rootSdfXml, rootDir, files, warnings);

  // 3. Discover all referenced .dae / .obj meshes in the expanded SDF.
  const uploadId = nextUploadSeq++;
  const uploadPrefix = `${VIRTUAL_ASSET_PREFIX}${uploadId}/`;
  const referencedConvertible = new Set<string>();
  const uriTagRe =
    /<(?:uri|albedo_map|normal_map|roughness_map|metalness_map|emissive_map|environment_map|diffuse_map|specular_map)\b[^>]*>([^<]+)<\//gi;

  let m: RegExpExecArray | null;
  while ((m = uriTagRe.exec(expandedXml)) !== null) {
    const resolved = resolveZipPath(m[1].trim(), rootDir, files);
    if (!resolved) continue;
    const ext = extOf(resolved);
    if (ext === "dae" || ext === "obj") {
      referencedConvertible.add(resolved);
    }
  }

  // 4. Convert referenced .dae / .obj meshes to binary .glb via lazy Three.js module.
  const convertedByZipPath = new Map<
    string,
    { virtualGlbPath: string; glbBytes: Uint8Array; aabbGz: GazeboAabb }
  >();
  const convertedMeshes: string[] = [];

  if (referencedConvertible.size > 0) {
    const converterUrl =
      options.converterModuleUrl ?? "/dist/gzweb-mesh-converter.module.js";
    options.onProgress?.(
      `Loading Collada/OBJ converter (${referencedConvertible.size} mesh(es))…`,
    );
    const convertFn =
      options.meshConverter ?? (await loadLazyMeshConverter(converterUrl));

    let doneCount = 0;
    for (const meshZipPath of referencedConvertible) {
      doneCount++;
      options.onProgress?.(
        `Converting ${meshZipPath.split("/").pop()} -> .glb (${doneCount}/${referencedConvertible.size})…`,
      );
      const res = await convertFn(meshZipPath, files);
      const stem = meshZipPath.replace(/\.(?:dae|obj)$/i, "");
      const virtualGlbPath = `${uploadPrefix}${stem}.glb`;
      convertedByZipPath.set(meshZipPath, {
        virtualGlbPath,
        glbBytes: res.glbBytes,
        aabbGz: res.aabbGz,
      });
      convertedMeshes.push(meshZipPath);
    }
  }

  // 5. Build in-memory virtual asset store & alias table.
  const virtualStore = new Map<string, VirtualAssetEntry>();
  const aliasMap: Record<string, string> = {};
  const basenameCounts = new Map<string, string[]>();
  const virtualFiles: VirtualFileEntry[] = [];
  let detectedEnvMapUrl = "";

  const registerAlias = (zipPath: string, virtualUrl: string) => {
    aliasMap[virtualUrl] = virtualUrl;
    aliasMap[zipPath] = virtualUrl;
    aliasMap[`model://${zipPath}`] = virtualUrl;
    // Strip single top-level wrapper folder alias if present
    const slashIdx = zipPath.indexOf("/");
    if (slashIdx > 0) {
      const sub = zipPath.slice(slashIdx + 1);
      if (sub && !aliasMap[sub]) {
        aliasMap[sub] = virtualUrl;
        aliasMap[`model://${sub}`] = virtualUrl;
      }
    }
    const base = zipPath.split("/").pop() || "";
    if (base) {
      const list = basenameCounts.get(base) || [];
      list.push(virtualUrl);
      basenameCounts.set(base, list);
    }
  };

  for (const [zipPath, conv] of convertedByZipPath.entries()) {
    virtualStore.set(conv.virtualGlbPath, {
      bytes: conv.glbBytes,
      mime: "model/gltf-binary",
    });
    registerAlias(zipPath, conv.virtualGlbPath);
    const glbZipPath = zipPath.replace(/\.(?:dae|obj)$/i, ".glb");
    registerAlias(glbZipPath, conv.virtualGlbPath);
  }

  for (const [zipPath, rawBytes] of files.entries()) {
    const ext = extOf(zipPath);
    if (ext === "stl" || ext === "obj") {
      virtualFiles.push({ path: zipPath, bytes: rawBytes });
    }
    if (!REGISTERED_ASSET_EXTS.has(ext)) continue;

    const virtualUrl = `${uploadPrefix}${zipPath}`;
    const finalBytes =
      ext === "gltf"
        ? rewriteGltfRelativeUris(rawBytes, zipPath, uploadPrefix, files)
        : rawBytes;
    virtualStore.set(virtualUrl, {
      bytes: finalBytes,
      mime: guessMime(zipPath),
    });
    registerAlias(zipPath, virtualUrl);

    if ((ext === "hdr" || ext === "exr") && !detectedEnvMapUrl) {
      detectedEnvMapUrl = virtualUrl;
    }
  }

  for (const [base, urls] of basenameCounts.entries()) {
    const uniq = Array.from(new Set(urls));
    if (uniq.length === 1 && !aliasMap[base]) {
      aliasMap[base] = uniq[0];
    }
  }

  // 6. Rewrite <collision> mesh colliders (.dae/.glb/.gltf -> exact AABB <box>)
  //    while preserving .stl/.obj collision meshes for MuJoCo MEMFS, and stash
  //    finalized <collision> blocks so Step 7 only rewrites visual/material URIs.
  const stashedCollisions: string[] = [];
  expandedXml = expandedXml.replace(
    /<collision\b[^>]*>[\s\S]*?<\/collision>/gi,
    (collisionBlock) => {
      let processed = collisionBlock;
      const geomMatch = collisionBlock.match(
        /<geometry\b[^>]*>[\s\S]*?<mesh\b[^>]*>[\s\S]*?<\/mesh>[\s\S]*?<\/geometry>/i,
      );
      if (geomMatch) {
        const meshBlock = geomMatch[0];
        const uriMatch = meshBlock.match(/<uri\b[^>]*>([^<]+)<\/uri>/i);
        if (uriMatch) {
          const rawUri = uriMatch[1].trim();
          const zipPath = resolveZipPath(rawUri, rootDir, files);
          if (zipPath) {
            const ext = extOf(zipPath);
            if (ext === "stl" || ext === "obj") {
              // MuJoCo loads .stl/.obj directly from MEMFS virtualFiles.
              processed = collisionBlock.replace(
                uriMatch[0],
                `<uri>${zipPath}</uri>`,
              );
            } else {
              // Compute exact Gazebo Z-up AABB box for .dae / .glb collision mesh.
              let aabb: GazeboAabb | null =
                convertedByZipPath.get(zipPath)?.aabbGz ?? null;
              if (!aabb && ext === "glb") {
                aabb = extractGlbGazeboAabb(files.get(zipPath)!);
              }
              if (aabb) {
                const scale = parseScaleTuple(meshBlock);
                const sx = Math.max(0.02, aabb.size[0] * scale[0]);
                const sy = Math.max(0.02, aabb.size[1] * scale[1]);
                const sz = Math.max(0.02, aabb.size[2] * scale[2]);
                const cx = aabb.center[0] * scale[0];
                const cy = aabb.center[1] * scale[1];
                const cz = aabb.center[2] * scale[2];

                const boxGeom = `<geometry><box><size>${sx.toFixed(5)} ${sy.toFixed(5)} ${sz.toFixed(5)}</size></box></geometry>`;
                let updated = collisionBlock.replace(geomMatch[0], boxGeom);
                updated = offsetCollisionPose(updated, cx, cy, cz);
                processed = updated;
              }
            }
          }
        }
      }
      const token = `__GZ_STASHED_COLLISION_${stashedCollisions.length}__`;
      stashedCollisions.push(processed);
      return token;
    },
  );

  // 7. Rewrite visual mesh & texture URIs in SDF to direct `/__gz_virtual/<id>/...` URLs
  //    (with `.glb` extension for converted `.dae`/`.obj` so BOTH Bevy & Filament load them natively!).
  expandedXml = expandedXml.replace(
    /(<(?:uri|albedo_map|normal_map|roughness_map|metalness_map|emissive_map|environment_map|diffuse_map|specular_map)\b[^>]*>)([^<]+)(<\/(?:uri|albedo_map|normal_map|roughness_map|metalness_map|emissive_map|environment_map|diffuse_map|specular_map)>)/gi,
    (full, openTag, rawVal, closeTag) => {
      const trimmed = rawVal.trim();
      const zipPath = resolveZipPath(trimmed, rootDir, files);
      if (!zipPath) return full;

      const conv = convertedByZipPath.get(zipPath);
      if (conv) {
        return `${openTag}${conv.virtualGlbPath}${closeTag}`;
      }
      const virtualUrl = `${uploadPrefix}${zipPath}`;
      if (virtualStore.has(virtualUrl)) {
        return `${openTag}${virtualUrl}${closeTag}`;
      }
      return full;
    },
  );

  // Restore finalized <collision> blocks untouched.
  for (let i = 0; i < stashedCollisions.length; i++) {
    expandedXml = expandedXml.replace(
      `__GZ_STASHED_COLLISION_${i}__`,
      () => stashedCollisions[i],
    );
  }

  // 8. Extract optional <gui><camera><pose> for initial framing.
  let cameraPose: string | null = null;
  const guiCamMatch = expandedXml.match(
    /<gui\b[^>]*>[\s\S]*?<camera\b[^>]*>[\s\S]*?<pose\b[^>]*>([^<]+)<\/pose>[\s\S]*?<\/camera>[\s\S]*?<\/gui>/i,
  );
  if (guiCamMatch && guiCamMatch[1]) {
    cameraPose = guiCamMatch[1].trim();
  }

  // 9. Replace prior virtual assets cleanly & register new virtual assets.
  clearVirtualAssets();
  registerVirtualAssets(virtualStore, aliasMap);

  return {
    worldName,
    sdfXml: expandedXml,
    envMapUrl: detectedEnvMapUrl,
    cameraPose,
    virtualFiles,
    warnings,
    convertedMeshes,
    assetCount: virtualStore.size,
    uploadId,
  };
}
