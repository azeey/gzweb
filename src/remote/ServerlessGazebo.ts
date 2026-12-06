import {
  BevyWasmScene,
  parseCameraPoseParam,
} from "./BevyWasmScene";
import {
  MessagePortLike,
  MessagePortTransport,
  TopicInfo,
} from "./MessagePortTransport";
import {
  createSabControl,
  createSabSensorPool,
  isSharedArrayBufferAvailable,
  readSabControlHeader,
  SAB_CONTROL_DEFAULT_BYTES,
  SAB_SENSOR_POOL_DEFAULT_BYTES,
  SabControlHeaderInfo,
} from "./SabRing";
import {
  BevyWasmExports,
  PoseTuple,
  QualityTier,
  RayPickResult,
  RemoteRendererKind,
  Vec3Tuple,
} from "./types";

export interface WorkerLike {
  postMessage(message: any, transfer?: any[]): void;
  terminate(): void;
  onmessage: ((ev: any) => void) | null;
  onerror: ((ev: any) => void) | null;
}

export interface ServerlessWorldPreset {
  id: string;
  label: string;
  worldName: string;
  sdfUrl: string;
  envMapUrl?: string;
  cameraPose?: string;
  iblIntensity?: number;
  exposureEv?: number;
  hasSensors?: boolean;
  hasDiffDrive?: boolean;
}

export const SERVERLESS_WORLD_PRESETS: Record<string, ServerlessWorldPreset> = {
  shapes: {
    id: "shapes",
    label: "Shapes (MuJoCo Physics)",
    worldName: "shapes",
    sdfUrl: "/worlds/shapes.sdf",
    cameraPose: "5.0 -5.0 3.0 0.0 0.42 2.356",
    iblIntensity: 450,
    exposureEv: 9.7,
    hasSensors: false,
    hasDiffDrive: false,
  },
  damaged_helmet: {
    id: "damaged_helmet",
    label: "Damaged Helmet (PBR + HDRI)",
    worldName: "damaged_helmet",
    sdfUrl: "/worlds/damaged_helmet.sdf",
    envMapUrl: "/assets/resolve?uri=brown_photostudio_02_2k.hdr",
    cameraPose: "0 -3.2 0.15 0 0.05 1.5708",
    iblIntensity: 1000,
    exposureEv: 9.7,
    hasSensors: false,
    hasDiffDrive: false,
  },
  mobile_robot: {
    id: "mobile_robot",
    label: "Mobile Robot (RGB-D + 3D Lidar)",
    worldName: "mobile_robot_sensors",
    sdfUrl: "/worlds/mobile_robot_sensors.sdf",
    cameraPose: "5.5 -5.5 3.8 0.0 0.48 2.356",
    iblIntensity: 450,
    exposureEv: 9.7,
    hasSensors: true,
    hasDiffDrive: true,
  },
  warehouse: {
    id: "warehouse",
    label: "Warehouse Intralogistics (487k tris)",
    worldName: "warehouse_intralogistics",
    sdfUrl: "/worlds/warehouse_intralogistics.sdf",
    envMapUrl: "/assets/resolve?uri=warehouse_probe.hdr",
    cameraPose: "7.4 -9.2 4.55 0.0 0.21 2.22",
    iblIntensity: 450,
    exposureEv: 9.7,
    hasSensors: true,
    hasDiffDrive: true,
  },
};

export interface WorldStats {
  simTime: number;
  realTime: number;
  iterations: number;
  paused: boolean;
  rtf: number;
  stepSize: number;
}

export interface SensorImageFrame {
  topic: string;
  width: number;
  height: number;
  pixelFormat: string;
  data: Uint8Array;
  timestampMs: number;
}

export interface SensorDepthFrame {
  topic: string;
  width: number;
  height: number;
  minDepth: number;
  maxDepth: number;
  data: Float32Array;
  timestampMs: number;
}

export interface SensorLidarFrame {
  topic: string;
  width: number;
  height: number;
  hMin: number;
  hMax: number;
  vMin: number;
  vMax: number;
  rangeMin: number;
  rangeMax: number;
  ranges?: Float32Array;
  points?: Float32Array;
  hitCount: number;
  timestampMs: number;
}

export interface ServerlessGazeboConfig {
  /** Rendering engine to mount ("bevy" WebGPU or "filament" WebGL2). Defaults to "bevy". */
  renderer?: RemoteRendererKind;
  elementId?: string;
  container?: HTMLElement;
  /** URL of the Emscripten gz-sim + MuJoCo Worker entry script. Defaults to `/wasm_sim/gz_sim_worker.js`. */
  workerUrl?: string;
  /** URL directory of the Bevy WebGPU Wasm pkg (or override for selected renderer). Defaults to `/pkg`. */
  wasmPkgUrl?: string;
  /** URL directory of the Filament WebGL2 Wasm pkg. Defaults to `/filament_pkg`. */
  filamentPkgUrl?: string;
  /** HTTP origin/base for static assets. Defaults to `window.location.origin`. */
  assetBaseUrl?: string;
  /** Optional HDR environment map URL. */
  envMapUrl?: string;
  /** Initial rendering quality tier. Defaults to `"medium"`. */
  quality?: QualityTier;
  /** Initial world name. Defaults to `"shapes"`. */
  worldName?: string;
  /** Optional static SDF URL to fetch and pass to the Worker. */
  sdfUrl?: string;
  /** Optional raw SDF XML string (skips fetching `sdfUrl`). */
  sdfXml?: string;
  /** Start simulation paused. Defaults to `false`. */
  paused?: boolean;
  /** Byte size of `sab_control` (default 16 MiB). */
  sabControlBytes?: number;
  /** Byte size of `sab_sensor_pool` (default 64 MiB). */
  sabSensorPoolBytes?: number;
  /** Optional initial camera pose `[px, py, pz, qx, qy, qz, qw]`. */
  cameraPose?: PoseTuple | null;
  /** Optional initial IBL intensity (lux). */
  iblIntensity?: number | null;
  /** Optional initial exposure (EV100). */
  exposureEv?: number | null;
  /** Optional gzweb `Transport` instance (if omitted, uses zero-dep `MessagePortTransport`). */
  transport?: any;
  /** Optional Worker constructor override (for tests). */
  workerFactory?: (url: string) => WorkerLike;
  /** Optional MessageChannel factory override (for tests). */
  channelFactory?: () => { port1: MessagePortLike; port2: MessagePortLike };
  /** Optional Bevy Wasm module loader override (for tests). */
  wasmModuleLoader?: (moduleUrl: string) => Promise<BevyWasmExports>;
  /** Optional fetch override (for tests). */
  fetchFn?: typeof fetch;
  onStatusChange?: (status: string) => void;
  onError?: (error: Error) => void;
  onSelect?: (pick: RayPickResult | null) => void;
  onDragUpdate?: (state: {
    active: boolean;
    entityId?: number;
    entityName?: string;
    anchor?: Vec3Tuple;
    target?: Vec3Tuple;
    force?: Vec3Tuple;
  }) => void;
  onStats?: (stats: WorldStats) => void;
  onRgbFrame?: (frame: SensorImageFrame) => void;
  onDepthFrame?: (frame: SensorDepthFrame) => void;
  onLidarFrame?: (frame: SensorLidarFrame) => void;
  onTopics?: (topics: TopicInfo[]) => void;
}

function defaultAssetBaseUrl(): string {
  if (typeof window !== "undefined" && window.location) {
    return window.location.origin;
  }
  return "http://127.0.0.1:8080";
}

function toUint8Array(raw: any): Uint8Array | null {
  if (!raw) return null;
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof Uint8ClampedArray) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  if (Array.isArray(raw)) return new Uint8Array(raw);
  return null;
}

function toFloat32Array(raw: any): Float32Array | null {
  if (!raw) return null;
  if (raw instanceof Float32Array) return raw;
  if (raw instanceof ArrayBuffer) return new Float32Array(raw);
  if (ArrayBuffer.isView(raw)) {
    return new Float32Array(
      raw.buffer,
      raw.byteOffset,
      Math.floor(raw.byteLength / 4),
    );
  }
  if (Array.isArray(raw)) return new Float32Array(raw);
  return null;
}

/**
 * 100% Serverless In-Browser Gazebo orchestrator (Phase W3).
 *
 * Allocates standalone `sab_control` (16 MiB) + `sab_sensor_pool` (64 MiB),
 * mounts Bevy 0.20 WebGPU Wasm in zero-copy SAB mode (`start_bevy_v2_sab`),
 * boots the Emscripten `gz-sim` + MuJoCo Web Worker, and routes topics,
 * `MouseDrag` wrenches, simulation controls, and live RGB-D + 3D Lidar frames
 * over `MessagePort` — zero native backend server required.
 */
export class ServerlessGazebo {
  private readonly config: ServerlessGazeboConfig;
  private readonly rendererKind: RemoteRendererKind;
  private readonly workerUrl: string;
  private readonly assetBaseUrl: string;

  private sabControl: SharedArrayBuffer | null = null;
  private sabSensorPool: SharedArrayBuffer | null = null;
  private portTransport: MessagePortTransport;
  private externalTransport: any = null;
  private scene: BevyWasmScene | null = null;
  private worker: WorkerLike | null = null;

  private worldName: string;
  private status: string = "disconnected";
  private booted: boolean = false;
  private destroyed: boolean = false;
  private latestStats: WorldStats | null = null;
  private latestRgb: SensorImageFrame | null = null;
  private latestDepth: SensorDepthFrame | null = null;
  private latestLidar: SensorLidarFrame | null = null;
  private topicUnsubs: Array<() => void> = [];
  private subscribedTopics = new Set<string>();

  constructor(config: ServerlessGazeboConfig = {}) {
    this.config = config;
    this.rendererKind = config.renderer === "filament" ? "filament" : "bevy";
    this.workerUrl = config.workerUrl ?? "/wasm_sim/gz_sim_worker.js";
    this.assetBaseUrl = (config.assetBaseUrl ?? defaultAssetBaseUrl()).replace(
      /\/$/,
      "",
    );
    this.worldName = config.worldName ?? "shapes";
    this.portTransport = new MessagePortTransport();
    this.externalTransport = config.transport ?? null;
  }

  public getRendererKind(): RemoteRendererKind {
    return this.rendererKind;
  }

  public getSensorStats(): Record<string, any> | null {
    return this.scene?.getSensorStats() ?? null;
  }

  public getStatus(): string {
    return this.status;
  }

  public isBooted(): boolean {
    return this.booted;
  }

  public getWorldName(): string {
    return this.worldName;
  }

  public getScene(): BevyWasmScene | null {
    return this.scene;
  }

  public getTransport(): MessagePortTransport {
    return this.portTransport;
  }

  public getSabControl(): SharedArrayBuffer | null {
    return this.sabControl;
  }

  public getSabSensorPool(): SharedArrayBuffer | null {
    return this.sabSensorPool;
  }

  public getSabHeader(): SabControlHeaderInfo | null {
    return this.sabControl ? readSabControlHeader(this.sabControl) : null;
  }

  public getLatestStats(): WorldStats | null {
    return this.latestStats;
  }

  public getLatestRgbFrame(): SensorImageFrame | null {
    return this.latestRgb;
  }

  public getLatestDepthFrame(): SensorDepthFrame | null {
    return this.latestDepth;
  }

  public getLatestLidarFrame(): SensorLidarFrame | null {
    return this.latestLidar;
  }

  /**
   * Allocates SAB rings, mounts Bevy WebGPU in SAB mode, spawns the MuJoCo
   * `gz-sim` Web Worker, and wires `MessagePort` topics.
   */
  public async boot(): Promise<void> {
    if (this.booted) {
      return;
    }
    this.destroyed = false;
    this.setStatus("initializing");

    if (!isSharedArrayBufferAvailable()) {
      const err = new Error(
        "SharedArrayBuffer is unavailable. Ensure COOP (same-origin) and COEP (require-corp) headers are active.",
      );
      this.setStatus("error");
      this.config.onError?.(err);
      throw err;
    }

    try {
      this.sabControl = createSabControl(
        this.config.sabControlBytes ?? SAB_CONTROL_DEFAULT_BYTES,
      );
      this.sabSensorPool = createSabSensorPool(
        this.config.sabSensorPoolBytes ?? SAB_SENSOR_POOL_DEFAULT_BYTES,
      );

      // 1. Mount Wasm renderer (Bevy WebGPU or Filament WebGL2) in SAB mode
      //    FIRST so it is ready to consume sim_to_ren deltas & answer Handshake.
      const pkgUrl =
        this.rendererKind === "filament"
          ? this.config.filamentPkgUrl ??
            this.config.wasmPkgUrl ??
            "/filament_pkg"
          : this.config.wasmPkgUrl ?? "/pkg";

      this.scene = new BevyWasmScene({
        renderer: this.rendererKind,
        elementId: this.config.elementId ?? "gz-scene",
        container: this.config.container,
        sabControl: this.sabControl,
        sabSensorPool: this.sabSensorPool,
        assetBaseUrl: this.assetBaseUrl,
        envMapUrl: this.config.envMapUrl ?? "",
        wasmPkgUrl: pkgUrl,
        quality: this.config.quality ?? "medium",
        worldName: this.worldName,
        transport: this.portTransport,
        wasmModuleLoader: this.config.wasmModuleLoader,
        fetchFn: this.config.fetchFn,
        onSelect: this.config.onSelect,
        onDragUpdate: this.config.onDragUpdate,
        onError: this.config.onError,
      });

      await this.scene.mount();
      if (this.destroyed) {
        return;
      }

      this.applyViewOverrides(
        this.config.cameraPose,
        this.config.iblIntensity,
        this.config.exposureEv,
      );

      // 2. Fetch SDF XML (optional; falls back gracefully to sdfUrl if unavailable).
      const sdfXml =
        this.config.sdfXml ?? (await this.fetchSdfXml(this.config.sdfUrl));

      // 3. Create MessageChannel and connect MessagePortTransport (and optional Transport.ts).
      const channel = this.createChannel();
      this.portTransport.connect(channel.port1);
      if (
        this.externalTransport &&
        typeof this.externalTransport.connectMessagePort === "function"
      ) {
        // Optional secondary listener mirror when caller also passes Transport.ts.
        // Primary port1 stays owned by portTransport.
      }

      this.portTransport.onStatus((st) => {
        if (st === "ready") {
          const w = this.portTransport.getWorld();
          if (w) {
            this.worldName = w;
            this.scene?.setWorldName(w);
          }
          const topics = this.portTransport.getAvailableTopics();
          this.config.onTopics?.(topics);
          this.subscribeDiscoveredTopics(topics);
          this.setStatus("ready");
        } else if (st === "error") {
          this.setStatus("error");
        }
      });

      this.portTransport.onError((msg) => {
        this.config.onError?.(new Error(msg));
      });

      this.subscribeDefaultWorldTopics(this.worldName);

      // 4. Boot the Emscripten gz-sim + MuJoCo Web Worker.
      const worker = this.spawnWorker(this.workerUrl);
      this.worker = worker;
      worker.onerror = (ev: any) => {
        const msg = ev?.message || "gz-sim Wasm Worker error";
        this.setStatus("error");
        this.config.onError?.(new Error(msg));
      };

      const transfer: any[] = [];
      if (
        typeof MessagePort !== "undefined" &&
        channel.port2 instanceof MessagePort
      ) {
        transfer.push(channel.port2);
      }

      worker.postMessage(
        {
          type: "init",
          sabControl: this.sabControl,
          sabSensorPool: this.sabSensorPool,
          port: channel.port2,
          worldName: this.worldName,
          sdfXml: sdfXml ?? undefined,
          sdfUrl: this.config.sdfUrl,
          assetBaseUrl: this.assetBaseUrl,
          paused: this.config.paused ?? false,
        },
        transfer,
      );

      this.booted = true;
      if (this.status === "initializing") {
        this.setStatus("running");
      }
    } catch (rawErr) {
      const err = rawErr instanceof Error ? rawErr : new Error(String(rawErr));
      this.setStatus("error");
      this.config.onError?.(err);
      throw err;
    }
  }

  /**
   * Switches worlds live inside the running MuJoCo Wasm Worker without
   * tearing down the Bevy WebGPU canvas context.
   */
  public async loadWorld(
    presetOrSpec:
      | string
      | (Partial<ServerlessWorldPreset> & { worldName: string }),
  ): Promise<void> {
    const spec: ServerlessWorldPreset =
      typeof presetOrSpec === "string"
        ? SERVERLESS_WORLD_PRESETS[presetOrSpec] ?? {
            id: presetOrSpec,
            label: presetOrSpec,
            worldName: presetOrSpec,
            sdfUrl: `/worlds/${presetOrSpec}.sdf`,
          }
        : {
            id: presetOrSpec.id ?? presetOrSpec.worldName,
            label: presetOrSpec.label ?? presetOrSpec.worldName,
            worldName: presetOrSpec.worldName,
            sdfUrl: presetOrSpec.sdfUrl ?? `/worlds/${presetOrSpec.worldName}.sdf`,
            envMapUrl: presetOrSpec.envMapUrl,
            cameraPose: presetOrSpec.cameraPose,
            iblIntensity: presetOrSpec.iblIntensity,
            exposureEv: presetOrSpec.exposureEv,
            hasSensors: presetOrSpec.hasSensors,
            hasDiffDrive: presetOrSpec.hasDiffDrive,
          };

    this.worldName = spec.worldName;
    this.scene?.setWorldName(spec.worldName);
    this.scene?.clearSelection();
    this.latestStats = null;
    this.latestRgb = null;
    this.latestDepth = null;
    this.latestLidar = null;

    this.clearTopicSubscriptions();
    this.subscribeDefaultWorldTopics(spec.worldName);

    const sdfXml = await this.fetchSdfXml(spec.sdfUrl);
    this.portTransport.postRaw({
      type: "load_world",
      worldName: spec.worldName,
      sdfXml: sdfXml ?? undefined,
      sdfUrl: spec.sdfUrl,
      assetBaseUrl: this.assetBaseUrl,
      paused: false,
    });

    const parsedPose = parseCameraPoseParam(spec.cameraPose);
    this.scene?.setEnvMap(spec.envMapUrl ?? "");
    this.applyViewOverrides(
      parsedPose,
      spec.iblIntensity ?? null,
      spec.exposureEv ?? null,
    );
  }

  public play(): void {
    void this.scene?.sendWorldControl({
      world: this.worldName,
      pause: false,
    });
  }

  public pause(): void {
    void this.scene?.sendWorldControl({
      world: this.worldName,
      pause: true,
    });
  }

  public step(count: number = 1): void {
    void this.scene?.sendWorldControl({
      world: this.worldName,
      step: count === 1,
      multiStep: count > 1 ? count : undefined,
    });
  }

  public resetWorld(): void {
    void this.scene?.sendWorldControl({
      world: this.worldName,
      resetAll: true,
    });
  }

  /**
   * Publishes a velocity command (`gz.msgs.Twist`) to `/cmd_vel` for
   * driving the mobile robot in-browser.
   */
  public sendCmdVel(
    linearX: number,
    angularZ: number,
    topic: string = "/cmd_vel",
  ): void {
    this.portTransport.publishObject(topic, "gz.msgs.Twist", {
      linear: { x: linearX, y: 0, z: 0 },
      angular: { x: 0, y: 0, z: angularZ },
    });
  }

  /**
   * Terminates the Worker, disconnects MessagePort transport, and unmounts Bevy.
   */
  public destroy(): void {
    this.destroyed = true;
    this.booted = false;
    this.clearTopicSubscriptions();
    if (this.worker) {
      this.worker.onerror = null;
      this.worker.onmessage = null;
      this.worker.terminate();
      this.worker = null;
    }
    this.portTransport.disconnect();
    if (this.scene) {
      this.scene.destroy();
      this.scene = null;
    }
    this.sabControl = null;
    this.sabSensorPool = null;
    this.setStatus("disconnected");
  }

  // -------------------------------------------------------------------------
  // Internal Helpers
  // -------------------------------------------------------------------------

  private setStatus(next: string): void {
    if (this.status !== next) {
      this.status = next;
      this.config.onStatusChange?.(next);
    }
  }

  private applyViewOverrides(
    cameraPose?: PoseTuple | null,
    iblIntensity?: number | null,
    exposureEv?: number | null,
  ): void {
    if (!this.scene) return;
    if (cameraPose) {
      const [px, py, pz, qx, qy, qz, qw] = cameraPose;
      this.scene.setCameraPose(px, py, pz, qx, qy, qz, qw);
    }
    if (iblIntensity !== undefined && iblIntensity !== null) {
      this.scene.setIblIntensity(iblIntensity);
    }
    if (exposureEv !== undefined && exposureEv !== null) {
      this.scene.setExposureEv(exposureEv);
    }
  }

  private createChannel(): { port1: MessagePortLike; port2: MessagePortLike } {
    if (this.config.channelFactory) {
      return this.config.channelFactory();
    }
    if (typeof MessageChannel === "undefined") {
      throw new Error("MessageChannel is not available in this environment.");
    }
    const ch = new MessageChannel();
    return { port1: ch.port1, port2: ch.port2 };
  }

  private spawnWorker(url: string): WorkerLike {
    if (this.config.workerFactory) {
      return this.config.workerFactory(url);
    }
    if (typeof Worker === "undefined") {
      throw new Error("Web Workers are not available in this environment.");
    }
    return new Worker(url);
  }

  private async fetchSdfXml(url?: string): Promise<string | null> {
    if (!url) {
      return null;
    }
    const fetchImpl =
      this.config.fetchFn ?? (typeof fetch === "function" ? fetch : null);
    if (!fetchImpl) {
      return null;
    }
    try {
      const resp = await fetchImpl(url);
      if (!resp.ok) {
        return null;
      }
      return await resp.text();
    } catch {
      return null;
    }
  }

  private clearTopicSubscriptions(): void {
    for (const unsub of this.topicUnsubs) {
      unsub();
    }
    this.topicUnsubs = [];
    this.subscribedTopics.clear();
  }

  private subscribeOnce(topic: string, cb: (data: any) => void): void {
    if (this.subscribedTopics.has(topic)) {
      return;
    }
    this.subscribedTopics.add(topic);
    const unsub = this.portTransport.subscribe(topic, cb);
    this.topicUnsubs.push(unsub);
  }

  private subscribeDefaultWorldTopics(world: string): void {
    const w = world || "default";
    this.subscribeOnce(`/world/${w}/stats`, (data) => this.handleStats(data));
    this.subscribeOnce("/camera", (data) => this.handleRgb("/camera", data));
    this.subscribeOnce("/rgbd_camera/image", (data) =>
      this.handleRgb("/rgbd_camera/image", data),
    );
    this.subscribeOnce("/rgbd_camera/depth_image", (data) =>
      this.handleDepth("/rgbd_camera/depth_image", data),
    );
    this.subscribeOnce("/lidar", (data) => this.handleLidar("/lidar", data));
    this.subscribeOnce("/lidar/points", (data) =>
      this.handleLidar("/lidar/points", data),
    );
    this.subscribeOnce("/scan", (data) => this.handleLidar("/scan", data));
  }

  private subscribeDiscoveredTopics(topics: TopicInfo[]): void {
    for (const entry of topics) {
      const t = entry.topic;
      const mt = (entry.msg_type || "").toLowerCase();
      if (!t || this.subscribedTopics.has(t)) continue;
      if (t.endsWith("/stats") || mt.includes("worldstatistics")) {
        this.subscribeOnce(t, (d) => this.handleStats(d));
      } else if (t.includes("depth")) {
        this.subscribeOnce(t, (d) => this.handleDepth(t, d));
      } else if (
        t.includes("camera") ||
        t.includes("image") ||
        mt.includes("image")
      ) {
        this.subscribeOnce(t, (d) => this.handleRgb(t, d));
      } else if (
        t.includes("lidar") ||
        t.includes("scan") ||
        t.includes("points") ||
        mt.includes("laserscan") ||
        mt.includes("pointcloud")
      ) {
        this.subscribeOnce(t, (d) => this.handleLidar(t, d));
      }
    }
  }

  private handleStats(data: any): void {
    if (!data || typeof data !== "object") return;
    const stats: WorldStats = {
      simTime: Number(data.sim_time ?? data.simTime ?? 0),
      realTime: Number(data.real_time ?? data.realTime ?? 0),
      iterations: Number(data.iterations ?? 0),
      paused: Boolean(data.paused ?? false),
      rtf: Number(data.real_time_factor ?? data.rtf ?? 0),
      stepSize: Number(data.step_size ?? data.stepSize ?? 0.004),
    };
    this.latestStats = stats;
    this.config.onStats?.(stats);
  }

  private handleRgb(topic: string, data: any): void {
    if (!data || typeof data !== "object") return;
    const bytes = toUint8Array(data.data);
    const width = Number(data.width ?? 0);
    const height = Number(data.height ?? 0);
    if (!bytes || width <= 0 || height <= 0) return;
    const frame: SensorImageFrame = {
      topic,
      width,
      height,
      pixelFormat: String(
        data.pixel_format ?? data.pixelFormat ?? "R8G8B8A8",
      ),
      data: bytes,
      timestampMs: Date.now(),
    };
    this.latestRgb = frame;
    this.config.onRgbFrame?.(frame);
  }

  private handleDepth(topic: string, data: any): void {
    if (!data || typeof data !== "object") return;
    const floats = toFloat32Array(data.data);
    const width = Number(data.width ?? 0);
    const height = Number(data.height ?? 0);
    if (!floats || width <= 0 || height <= 0) return;
    const frame: SensorDepthFrame = {
      topic,
      width,
      height,
      minDepth: Number(data.min_depth ?? data.minDepth ?? 0.1),
      maxDepth: Number(data.max_depth ?? data.maxDepth ?? 10.0),
      data: floats,
      timestampMs: Date.now(),
    };
    this.latestDepth = frame;
    this.config.onDepthFrame?.(frame);
  }

  private handleLidar(topic: string, data: any): void {
    if (!data || typeof data !== "object") return;
    const points = toFloat32Array(data.points);
    const ranges = toFloat32Array(data.ranges);
    if (!points && !ranges) return;
    const rangeMin = Number(data.range_min ?? data.rangeMin ?? 0.1);
    const rangeMax = Number(data.range_max ?? data.rangeMax ?? 30.0);

    let hitCount = 0;
    if (points) {
      for (let i = 0; i + 2 < points.length; i += 3) {
        const x = points[i];
        const y = points[i + 1];
        const z = points[i + 2];
        if (
          Number.isFinite(x) &&
          Number.isFinite(y) &&
          Number.isFinite(z) &&
          (x !== 0 || y !== 0 || z !== 0)
        ) {
          hitCount++;
        }
      }
    } else if (ranges) {
      for (let i = 0; i < ranges.length; i++) {
        const r = ranges[i];
        if (Number.isFinite(r) && r >= rangeMin && r <= rangeMax) {
          hitCount++;
        }
      }
    }

    const frame: SensorLidarFrame = {
      topic,
      width: Number(data.width ?? (ranges ? ranges.length : hitCount)),
      height: Number(data.height ?? 1),
      hMin: Number(data.h_min ?? data.hMin ?? -Math.PI),
      hMax: Number(data.h_max ?? data.hMax ?? Math.PI),
      vMin: Number(data.v_min ?? data.vMin ?? -0.26),
      vMax: Number(data.v_max ?? data.vMax ?? 0.26),
      rangeMin,
      rangeMax,
      ranges: ranges ?? undefined,
      points: points ?? undefined,
      hitCount,
      timestampMs: Date.now(),
    };
    this.latestLidar = frame;
    this.config.onLidarFrame?.(frame);
  }
}
