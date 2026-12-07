/**
 * Lazy-loaded Three.js Collada (`.dae`) & Wavefront (`.obj` + `.mtl`) -> binary
 * glTF 2.0 (`.glb`) converter + Gazebo Z-up AABB calculator.
 *
 * Bundled as a separate standalone ES module (`dist/gzweb-mesh-converter.module.js`)
 * so `dist/gzweb-remote.module.js` remains tiny and Three.js-free until a user
 * uploads a `.zip` world containing `.dae` or `.obj` meshes.
 */

import * as THREE from "three";
import { ColladaLoader } from "three/examples/jsm/loaders/ColladaLoader";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader";
import { MTLLoader } from "three/examples/jsm/loaders/MTLLoader";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter";
import { sanitizeColladaXml } from "./SdfAssetPipeline";

export { sanitizeColladaXml };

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

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  mtl: "text/plain; charset=utf-8",
};

function normalizeRelPath(p: string): string {
  const cleaned = p
    .replace(/^(?:file|model|package):\/\//i, "")
    .replace(/\\/g, "/")
    .split("?")[0]
    .split("#")[0];
  const parts = cleaned.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join("/");
}

function dirnamePosix(p: string): string {
  const idx = p.lastIndexOf("/");
  return idx >= 0 ? p.slice(0, idx) : "";
}

function guessMime(filePath: string): string {
  const ext = (filePath.split(".").pop() || "").toLowerCase();
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

function findEntryInZip(
  rawUrl: string,
  baseDir: string,
  filesByPath: Map<string, Uint8Array>,
): { path: string; bytes: Uint8Array } | null {
  if (!rawUrl || rawUrl.startsWith("blob:") || rawUrl.startsWith("data:")) {
    return null;
  }
  let decoded = rawUrl;
  try {
    decoded = decodeURIComponent(rawUrl);
  } catch {
    decoded = rawUrl;
  }

  const candidates: string[] = [];
  const norm = normalizeRelPath(decoded);
  if (norm) candidates.push(norm);
  if (baseDir && !decoded.startsWith("/") && !/^[a-z]+:\/\//i.test(decoded)) {
    const joined = normalizeRelPath(`${baseDir}/${decoded}`);
    if (joined) candidates.unshift(joined);
  }

  // 1. Exact path match
  for (const c of candidates) {
    const hit = filesByPath.get(c);
    if (hit) return { path: c, bytes: hit };
  }

  // 2. Suffix match (case-insensitive)
  const lowerCandidates = candidates.map((c) => c.toLowerCase());
  for (const [k, v] of filesByPath.entries()) {
    const lk = k.toLowerCase();
    for (const lc of lowerCandidates) {
      if (lk === lc || lk.endsWith("/" + lc)) {
        return { path: k, bytes: v };
      }
    }
  }

  // 3. Basename fallback (case-insensitive)
  const baseName = (norm.split("/").pop() || "").toLowerCase();
  if (baseName) {
    for (const [k, v] of filesByPath.entries()) {
      const kb = (k.split("/").pop() || "").toLowerCase();
      if (kb === baseName) {
        return { path: k, bytes: v };
      }
    }
  }

  return null;
}

async function waitForTexturesLoaded(root: THREE.Object3D): Promise<void> {
  const textures = new Set<THREE.Texture>();
  const matProps = [
    "map",
    "normalMap",
    "roughnessMap",
    "metalnessMap",
    "emissiveMap",
    "bumpMap",
    "aoMap",
    "alphaMap",
    "specularMap",
  ] as const;

  const inspectMat = (mat: any) => {
    if (!mat) return;
    for (const prop of matProps) {
      const tex = mat[prop];
      if (tex && tex.isTexture) {
        textures.add(tex);
      }
    }
  };

  root.traverse((obj: any) => {
    if (obj.isMesh && obj.material) {
      if (Array.isArray(obj.material)) {
        obj.material.forEach(inspectMat);
      } else {
        inspectMat(obj.material);
      }
    }
  });

  const waits: Promise<void>[] = [];
  for (const tex of textures) {
    const img: any = tex.image;
    if (!img) continue;
    if (typeof HTMLImageElement !== "undefined" && img instanceof HTMLImageElement) {
      if (img.complete) {
        if (img.naturalWidth > 0 && typeof img.decode === "function") {
          waits.push(img.decode().catch(() => {}));
        }
        // If img.complete && naturalWidth === 0, load already failed; skip waiting.
      } else {
        waits.push(
          new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 4000);
            const done = () => {
              clearTimeout(timer);
              resolve();
            };
            img.addEventListener("load", done, { once: true });
            img.addEventListener("error", done, { once: true });
          }),
        );
      }
    }
  }

  if (waits.length > 0) {
    await Promise.all(waits);
  }
}

function validTextureOrNull(tex: any): THREE.Texture | null {
  if (!tex || !tex.isTexture) return null;
  const img: any = tex.image;
  if (!img) return null;
  if (typeof HTMLImageElement !== "undefined" && img instanceof HTMLImageElement) {
    return img.complete && img.naturalWidth > 0 && img.naturalHeight > 0
      ? (tex as THREE.Texture)
      : null;
  }
  const w = Number(img.width ?? img.videoWidth ?? 0);
  const h = Number(img.height ?? img.videoHeight ?? 0);
  return w > 0 && h > 0 ? (tex as THREE.Texture) : null;
}

const STANDARD_TEX_SLOTS = [
  "map",
  "normalMap",
  "bumpMap",
  "emissiveMap",
  "roughnessMap",
  "metalnessMap",
  "aoMap",
  "alphaMap",
  "lightMap",
  "envMap",
] as const;

function upgradeMaterialsToStandard(root: THREE.Object3D): void {
  const converted = new Map<THREE.Material, THREE.Material>();

  const convertOne = (mat: THREE.Material): THREE.Material => {
    const cached = converted.get(mat);
    if (cached) return cached;

    if ((mat as any).isMeshStandardMaterial) {
      const sm = mat as THREE.MeshStandardMaterial;
      for (const slot of STANDARD_TEX_SLOTS) {
        const cur = (sm as any)[slot];
        if (cur && !validTextureOrNull(cur)) {
          (sm as any)[slot] = null;
        }
      }
      if (sm.map) sm.map.encoding = THREE.sRGBEncoding;
      if (sm.emissiveMap) sm.emissiveMap.encoding = THREE.sRGBEncoding;
      converted.set(mat, sm);
      return sm;
    }

    const src = mat as any;
    let roughness = 0.65;
    if (typeof src.shininess === "number" && Number.isFinite(src.shininess)) {
      roughness = Math.max(
        0.18,
        Math.min(0.92, 1.0 - Math.sqrt(Math.max(0, src.shininess) / 128) * 0.75),
      );
    }

    const std = new THREE.MeshStandardMaterial({
      name: src.name || "",
      color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
      map: validTextureOrNull(src.map),
      normalMap: validTextureOrNull(src.normalMap),
      bumpMap: validTextureOrNull(src.bumpMap),
      roughnessMap: validTextureOrNull(src.roughnessMap),
      metalnessMap: validTextureOrNull(src.metalnessMap),
      aoMap: validTextureOrNull(src.aoMap),
      alphaMap: validTextureOrNull(src.alphaMap),
      emissive: src.emissive ? src.emissive.clone() : new THREE.Color(0x000000),
      emissiveMap: validTextureOrNull(src.emissiveMap),
      opacity: typeof src.opacity === "number" ? src.opacity : 1.0,
      transparent: Boolean(src.transparent || (typeof src.opacity === "number" && src.opacity < 0.999)),
      alphaTest: typeof src.alphaTest === "number" ? src.alphaTest : 0,
      side: src.side ?? THREE.FrontSide,
      vertexColors: Boolean(src.vertexColors),
      metalness: 0.05,
      roughness,
    });
    if (std.map) {
      std.map.encoding = THREE.sRGBEncoding;
      std.map.needsUpdate = true;
    }
    if (std.emissiveMap) {
      std.emissiveMap.encoding = THREE.sRGBEncoding;
      std.emissiveMap.needsUpdate = true;
    }
    converted.set(mat, std);
    return std;
  };

  const toRemove: THREE.Object3D[] = [];
  root.traverse((obj: any) => {
    if (obj.isLight || obj.isCamera) {
      toRemove.push(obj);
      return;
    }
    if (obj.isMesh) {
      if (obj.geometry) {
        if (!obj.geometry.attributes?.normal) {
          obj.geometry.computeVertexNormals();
        }
        // glTF 2.0 strictly requires VEC2 for TEXCOORD_0 / TEXCOORD_1. Collada
        // meshes exported from 3ds Max (e.g. Fuel Construction Cone) often carry
        // 3-component UVW coords (`itemSize === 3`), which Bevy WebGPU rejects.
        for (const uvAttrName of ["uv", "uv2"] as const) {
          const attr = obj.geometry.attributes?.[uvAttrName];
          if (attr && attr.itemSize > 2) {
            const count = attr.count;
            const uv2 = new Float32Array(count * 2);
            for (let i = 0; i < count; i++) {
              uv2[i * 2] = attr.getX(i);
              uv2[i * 2 + 1] = attr.getY(i);
            }
            obj.geometry.setAttribute(
              uvAttrName,
              new THREE.BufferAttribute(uv2, 2),
            );
          }
        }
      }
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map(convertOne);
      } else if (obj.material) {
        obj.material = convertOne(obj.material);
      } else {
        obj.material = new THREE.MeshStandardMaterial({
          color: 0xd0d7e2,
          roughness: 0.65,
          metalness: 0.05,
        });
      }
    }
  });

  for (const obj of toRemove) {
    obj.parent?.remove(obj);
  }
}

function computeGazeboZUpAabb(rootGz: THREE.Object3D): GazeboAabb {
  rootGz.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(rootGz);
  if (box.isEmpty()) {
    return {
      min: [-0.25, -0.25, -0.25],
      max: [0.25, 0.25, 0.25],
      size: [0.5, 0.5, 0.5],
      center: [0, 0, 0],
    };
  }

  // `rootGz` is already normalized into Gazebo Z-up (matching both Bevy WebGPU
  // and Filament WebGL2, which spawn `.glb` meshes with identity rotation in
  // Gazebo Z-up space).
  const gxMin = box.min.x;
  const gxMax = box.max.x;
  const gyMin = box.min.y;
  const gyMax = box.max.y;
  const gzMin = box.min.z;
  const gzMax = box.max.z;

  const sx = Math.max(0.02, gxMax - gxMin);
  const sy = Math.max(0.02, gyMax - gyMin);
  const sz = Math.max(0.02, gzMax - gzMin);
  const cx = 0.5 * (gxMin + gxMax);
  const cy = 0.5 * (gyMin + gyMax);
  const cz = 0.5 * (gzMin + gzMax);

  return {
    min: [gxMin, gyMin, gzMin],
    max: [gxMax, gyMax, gzMax],
    size: [sx, sy, sz],
    center: [cx, cy, cz],
  };
}

/**
 * Converts a Collada `.dae` or Wavefront `.obj` (+ `.mtl`) file inside an
 * extracted ZIP archive to a self-contained binary `.glb` (`Uint8Array`) with
 * embedded PBR textures and returns its exact Gazebo Z-up AABB.
 */
export async function convertMeshToGlb(
  meshPath: string,
  filesByPath: Map<string, Uint8Array>,
): Promise<ConvertedMeshResult> {
  const rawBytes = filesByPath.get(meshPath);
  if (!rawBytes) {
    throw new Error(`Mesh file not found in zip: ${meshPath}`);
  }

  const ext = (meshPath.split(".").pop() || "").toLowerCase();
  const meshDir = dirnamePosix(meshPath);
  const text = new TextDecoder("utf-8").decode(rawBytes);

  const createdBlobUrls: string[] = [];
  const blobCache = new Map<string, string>();

  const makeBlobUrl = (entryPath: string, bytes: Uint8Array): string => {
    const cached = blobCache.get(entryPath);
    if (cached) return cached;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const url = URL.createObjectURL(
      new Blob([copy.buffer], { type: guessMime(entryPath) }),
    );
    blobCache.set(entryPath, url);
    createdBlobUrls.push(url);
    return url;
  };

  try {
    let managerStarted = false;
    let managerFinished = false;
    let resolveManagerDone: (() => void) | null = null;
    const manager = new THREE.LoadingManager();
    manager.onStart = () => {
      managerStarted = true;
      managerFinished = false;
    };
    manager.onLoad = () => {
      managerFinished = true;
      if (resolveManagerDone) {
        resolveManagerDone();
        resolveManagerDone = null;
      }
    };
    manager.setURLModifier((url: string) => {
      if (!url || url.startsWith("blob:") || url.startsWith("data:")) {
        return url;
      }
      const hit = findEntryInZip(url, meshDir, filesByPath);
      if (hit) {
        return makeBlobUrl(hit.path, hit.bytes);
      }
      // Missing optional texture referenced inside .dae/.mtl (e.g. Fuel model
      // omitting an image): fail locally with zero HTTP 404s so
      // upgradeMaterialsToStandard strips the dead texture before GLTFExporter.
      return "data:,";
    });

    let rootGz: THREE.Object3D;

    if (ext === "dae") {
      const loader = new ColladaLoader(manager);
      const sanitizedText = sanitizeColladaXml(text);
      const collada = loader.parse(sanitizedText, meshDir ? `${meshDir}/` : "");
      if (!collada || !collada.scene) {
        throw new Error(
          `ColladaLoader failed to parse "${meshPath}" (malformed or unsupported COLLADA XML).`,
        );
      }
      // Native Gazebo (gz-common ColladaLoader & AssimpLoader useIdentityRotation=true)
      // ignores COLLADA <up_axis> and keeps raw coordinates directly in Gazebo Z-up
      // while applying <unit meter="...">. Cancel THREE.ColladaLoader's automatic
      // Z_UP -> Y_UP Rx(-90°) root rotation while preserving collada.scene.scale so
      // Bevy WebGPU and Filament WebGL2 (which spawn .glb with identity in Gazebo Z-up)
      // render Z_UP/Y_UP/X_UP Fuel .dae models upright 1:1 with native Gazebo.
      collada.scene.quaternion.identity();
      rootGz = collada.scene;
    } else if (ext === "obj") {
      const objLoader = new OBJLoader(manager);
      const mtlMatch = text.match(/^\s*mtllib\s+(.+)$/im);
      if (mtlMatch && mtlMatch[1]) {
        const mtlName = mtlMatch[1].trim();
        const mtlHit = findEntryInZip(mtlName, meshDir, filesByPath);
        if (mtlHit) {
          const mtlText = new TextDecoder("utf-8").decode(mtlHit.bytes);
          const mtlLoader = new MTLLoader(manager);
          const mtlDir = dirnamePosix(mtlHit.path);
          const matCreator = mtlLoader.parse(mtlText, mtlDir ? `${mtlDir}/` : "");
          matCreator.preload();
          objLoader.setMaterials(matCreator);
        }
      }
      // Gazebo SDF OBJ meshes are authored directly in Gazebo Z-up; keep raw
      // identity orientation matching Bevy & Filament's Z-up glTF convention.
      rootGz = objLoader.parse(text);
    } else {
      throw new Error(`Unsupported mesh conversion extension: .${ext}`);
    }

    // Wait for all async LoadingManager texture fetches + HTMLImageElement decodes.
    if (managerStarted && !managerFinished) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 4000);
        resolveManagerDone = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    await waitForTexturesLoaded(rootGz);

    upgradeMaterialsToStandard(rootGz);
    const aabbGz = computeGazeboZUpAabb(rootGz);

    const exporter = new GLTFExporter();
    const glbBuffer = await exporter.parseAsync(rootGz, {
      binary: true,
      onlyVisible: true,
      truncateDrawRange: true,
    });
    if (!(glbBuffer instanceof ArrayBuffer)) {
      throw new Error(`GLTFExporter did not return binary ArrayBuffer for ${meshPath}`);
    }
    const glbBytes = new Uint8Array(glbBuffer);
    if (
      glbBytes.byteLength < 20 ||
      glbBytes[0] !== 0x67 ||
      glbBytes[1] !== 0x6c ||
      glbBytes[2] !== 0x54 ||
      glbBytes[3] !== 0x46
    ) {
      throw new Error(`Invalid GLB output generated for ${meshPath}`);
    }

    return { glbBytes, aabbGz };
  } finally {
    for (const u of createdBlobUrls) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // Ignore revoke errors.
      }
    }
  }
}
