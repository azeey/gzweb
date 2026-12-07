import {
  parseCameraPoseParam,
  RENDERER_FEATURE,
  SERVERLESS_WORLD_PRESETS,
  ServerlessGazebo,
} from "../dist/gzweb-remote.module.js";

function parseFiniteFloat(raw) {
  if (raw === null || raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parseQueryConfig() {
  const params = new URLSearchParams(window.location.search);
  const rawRenderer = (params.get("renderer") || "bevy").toLowerCase();
  const renderer =
    rawRenderer === "filament" || rawRenderer === "filament-wasm"
      ? "filament"
      : "bevy";

  const rawWorld = (params.get("world") || "shapes").toLowerCase();
  const presetKey =
    rawWorld in SERVERLESS_WORLD_PRESETS
      ? rawWorld
      : rawWorld === "mobile_robot_sensors"
        ? "mobile_robot"
        : rawWorld === "warehouse_intralogistics" ||
            rawWorld === "01_warehouse_intralogistics"
          ? "warehouse"
          : "shapes";
  const preset = SERVERLESS_WORLD_PRESETS[presetKey];

  const rawQuality = (params.get("quality") || "medium").toLowerCase();
  const quality = ["low", "medium", "high", "ultra"].includes(rawQuality)
    ? rawQuality
    : "medium";

  return {
    renderer,
    presetKey,
    preset,
    quality,
    workerUrl: params.get("worker") || "/wasm_sim/gz_sim_worker.js",
    wasmPkgUrl: params.get("pkg") || "/pkg",
    filamentPkgUrl: params.get("filament_pkg") || "/filament_pkg",
    assetBaseUrl: params.get("assets") || window.location.origin,
    envMapUrl: params.get("env") ?? preset.envMapUrl ?? "",
    sdfUrl: params.get("sdf") || preset.sdfUrl,
    paused: params.get("paused") === "1" || params.get("paused") === "true",
    camPose:
      parseCameraPoseParam(params.get("cam")) ??
      parseCameraPoseParam(preset.cameraPose),
    iblIntensity:
      parseFiniteFloat(params.get("ibl")) ?? preset.iblIntensity ?? null,
    exposureEv:
      parseFiniteFloat(params.get("ev")) ?? preset.exposureEv ?? null,
  };
}

const el = {
  statusOverlay: document.getElementById("status-overlay"),
  statusCard: document.querySelector(".status-card"),
  statusSpinner: document.getElementById("status-spinner"),
  statusTitle: document.getElementById("status-title"),
  statusDetail: document.getElementById("status-detail"),
  brandDot: document.getElementById("brand-dot"),
  brandTag: document.getElementById("brand-tag"),
  lidarTitle: document.getElementById("lidar-title"),
  hintEngine: document.getElementById("hint-engine"),
  assetLoadingPill: document.getElementById("asset-loading-pill"),
  assetLoadingText: document.getElementById("asset-loading-text"),
  driveHintPill: document.getElementById("drive-hint-pill"),
  driveHintText: document.getElementById("drive-hint-text"),
  btnDemoGoal: document.getElementById("btn-demo-goal"),
  btnDemoGoalBanner: document.getElementById("btn-demo-goal-banner"),
  pluginsSection: document.getElementById("plugins-section"),
  pluginBadges: document.getElementById("plugin-badges"),
  pluginCmdPose: document.getElementById("plugin-cmd-pose"),
  pluginCmdVel: document.getElementById("plugin-cmd-vel"),
  pluginOdom: document.getElementById("plugin-odom"),
  rendererButtons: Array.from(
    document.querySelectorAll("#renderer-switcher .seg-btn"),
  ),
  worldSelect: document.getElementById("world-select"),
  valRtf: document.getElementById("val-rtf"),
  valSimTime: document.getElementById("val-sim-time"),
  connPill: document.getElementById("conn-pill"),
  connText: document.getElementById("conn-text"),
  entityPanel: document.getElementById("entity-panel"),
  hudPanel: document.getElementById("hud-panel"),
  sensorDock: document.getElementById("sensor-dock"),
  teleopSection: document.getElementById("teleop-section"),
  teleopVel: document.getElementById("teleop-vel"),
  btnToggleTree: document.getElementById("btn-toggle-tree"),
  btnToggleSensors: document.getElementById("btn-toggle-sensors"),
  btnToggleHud: document.getElementById("btn-toggle-hud"),
  entityCount: document.getElementById("entity-count"),
  entitySearch: document.getElementById("entity-search"),
  entityList: document.getElementById("entity-list"),
  selectionInfo: document.getElementById("selection-info"),
  btnFocusSel: document.getElementById("btn-focus-sel"),
  btnUnselect: document.getElementById("btn-unselect"),
  dragReadout: document.getElementById("drag-readout"),
  dragForceVal: document.getElementById("drag-force-val"),
  tierButtons: Array.from(document.querySelectorAll(".tier-btn")),
  modeButtons: Array.from(
    document.querySelectorAll(".topbar-center .seg-btn[data-mode]"),
  ),
  teleopButtons: Array.from(document.querySelectorAll(".teleop-btn")),
  featIbl: document.getElementById("feat-ibl"),
  featShadows: document.getElementById("feat-shadows"),
  featBloom: document.getElementById("feat-bloom"),
  featAgx: document.getElementById("feat-agx"),
  featSsao: document.getElementById("feat-ssao"),
  featMsaa: document.getElementById("feat-msaa"),
  featGi: document.getElementById("feat-gi"),
  sliderExposure: document.getElementById("slider-exposure"),
  valExposure: document.getElementById("val-exposure"),
  sliderIbl: document.getElementById("slider-ibl"),
  valIbl: document.getElementById("val-ibl"),
  btnResetDefaults: document.getElementById("btn-reset-defaults"),
  btnPlay: document.getElementById("btn-play"),
  btnPause: document.getElementById("btn-pause"),
  btnStep: document.getElementById("btn-step"),
  btnResetWorld: document.getElementById("btn-reset-world"),
  btnResetCam: document.getElementById("btn-reset-cam"),
  btnScreenshot: document.getElementById("btn-screenshot"),
  statFps: document.getElementById("stat-fps"),
  statMs: document.getElementById("stat-ms"),
  statRtf: document.getElementById("stat-rtf"),
  statVisuals: document.getElementById("stat-visuals"),
  statMeshes: document.getElementById("stat-meshes"),
  statLights: document.getElementById("stat-lights"),
  statSab: document.getElementById("stat-sab"),
  statRes: document.getElementById("stat-res"),
  rgbCanvas: document.getElementById("sensor-rgb-canvas"),
  rgbMeta: document.getElementById("rgb-meta"),
  depthCanvas: document.getElementById("sensor-depth-canvas"),
  depthMeta: document.getElementById("depth-meta"),
  lidarCanvas: document.getElementById("sensor-lidar-canvas"),
  lidarMeta: document.getElementById("lidar-meta"),
};

const cfg = parseQueryConfig();
el.worldSelect.value = cfg.presetKey;
el.tierButtons.forEach((btn) => {
  btn.classList.toggle("active", btn.dataset.tier === cfg.quality);
});
el.rendererButtons.forEach((btn) => {
  btn.classList.toggle("active", btn.dataset.renderer === cfg.renderer);
});

const isFilament = cfg.renderer === "filament";
document.title = isFilament
  ? "Serverless In-Browser Gazebo (MuJoCo + Filament WebGL2 Wasm)"
  : "Serverless In-Browser Gazebo (MuJoCo + Bevy 0.20 WebGPU Wasm)";
if (el.brandDot) el.brandDot.classList.toggle("filament-mode", isFilament);
if (el.brandTag) {
  el.brandTag.classList.toggle("filament-mode", isFilament);
  el.brandTag.textContent = "Serverless MuJoCo";
}
if (el.lidarTitle) {
  el.lidarTitle.textContent = isFilament
    ? "Filament BVH 3D Lidar (BEV)"
    : "WebGPU BVH 3D Lidar (BEV)";
}
if (el.hintEngine) {
  el.hintEngine.innerHTML = isFilament
    ? "<strong>Zero Server</strong> 100% In-Browser MuJoCo + Filament WebGL2"
    : "<strong>Zero Server</strong> 100% In-Browser MuJoCo + Bevy WebGPU";
}
if (el.statusTitle && isFilament) {
  el.statusTitle.textContent =
    "Booting Serverless Gazebo (MuJoCo + Filament WebGL2)…";
}

let cachedEntities = [];
let lastEntityDigest = "";
let selectedEntityId = null;
let isSliderDragging = false;
let activeWorldKey = cfg.presetKey;
let streamingSinceMs = 0;
let lastObservedMeshes = 0;
let lastMeshChangeMs = 0;
const sensorCounts = { rgb: 0, depth: 0, lidar: 0 };

function beginAssetStreamingBanner(worldKey) {
  activeWorldKey = worldKey;
  lastObservedMeshes = 0;
  streamingSinceMs = Date.now();
  lastMeshChangeMs = streamingSinceMs;
  if (el.assetLoadingPill && el.assetLoadingText) {
    const isHeavy = worldKey === "warehouse" || worldKey === "damaged_helmet";
    if (isHeavy) {
      const label =
        worldKey === "warehouse"
          ? "Streaming Warehouse PBR meshes & HDRI…"
          : "Streaming DamagedHelmet PBR glTF & HDRI…";
      el.assetLoadingText.textContent = label;
      el.assetLoadingPill.classList.remove("hidden");
    } else {
      el.assetLoadingPill.classList.add("hidden");
    }
  }
}

function updateAssetStreamingBanner(stats) {
  if (!el.assetLoadingPill || el.assetLoadingPill.classList.contains("hidden")) {
    return;
  }
  const now = Date.now();
  const meshes = stats ? stats.meshCount || 0 : 0;
  const visuals = stats ? stats.visualCount || 0 : 0;
  if (meshes !== lastObservedMeshes) {
    lastObservedMeshes = meshes;
    lastMeshChangeMs = now;
  }
  if (meshes > 0 && el.assetLoadingText) {
    el.assetLoadingText.textContent = `Loading ${activeWorldKey} assets… (${visuals} visuals, ${meshes} meshes)`;
  }
  const stableMs = now - lastMeshChangeMs;
  const elapsedMs = now - streamingSinceMs;
  const minMeshes = activeWorldKey === "warehouse" ? 20 : 1;
  if ((meshes >= minMeshes && stableMs >= 1500) || elapsedMs >= 20000) {
    el.assetLoadingPill.classList.add("hidden");
  }
}

function setConnPill(state, label) {
  el.connPill.classList.remove("connected", "error");
  if (state === "connected") el.connPill.classList.add("connected");
  else if (state === "error") el.connPill.classList.add("error");
  el.connText.textContent = label;
}

function showOverlay(title, detail, isError = false) {
  el.statusOverlay.classList.remove("hidden");
  el.statusTitle.textContent = title;
  el.statusDetail.textContent = detail;
  el.statusCard.classList.toggle("error", isError);
  el.statusSpinner.classList.toggle("hidden", isError);
}

function hideOverlay() {
  el.statusOverlay.classList.add("hidden");
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatVec3(v) {
  if (!Array.isArray(v) || v.length < 3) return "—";
  return `${v[0].toFixed(2)}, ${v[1].toFixed(2)}, ${v[2].toFixed(2)}`;
}

function setSensorsVisible(visible) {
  el.sensorDock.classList.toggle("hidden", !visible);
  el.btnToggleSensors.classList.toggle("active", visible);
}

function updateWorldUi(presetKey) {
  const preset = SERVERLESS_WORLD_PRESETS[presetKey];
  const hasSensors = Boolean(preset && preset.hasSensors);
  const hasDiffDrive = Boolean(preset && preset.hasDiffDrive);
  el.teleopSection.classList.toggle("hidden", !hasDiffDrive);
  if (el.pluginsSection) {
    el.pluginsSection.classList.toggle("hidden", !hasDiffDrive);
  }
  setSensorsVisible(hasSensors);
}

function renderPluginsCard(plugins) {
  if (!el.pluginsSection || !el.pluginBadges) return;
  if (!plugins || plugins.length === 0) {
    const preset = SERVERLESS_WORLD_PRESETS[activeWorldKey];
    el.pluginsSection.classList.toggle("hidden", !(preset && preset.hasDiffDrive));
    el.pluginBadges.innerHTML = "";
    return;
  }
  el.pluginsSection.classList.remove("hidden");
  el.pluginBadges.innerHTML = plugins
    .map((p) => {
      const shortName = String(p.name || p.filename || "plugin").replace(
        /^gz::sim::systems::/,
        "",
      );
      return `<div class="plugin-pill" title="${escapeHtml(p.name)} (${escapeHtml(p.filename)}) on ${escapeHtml(p.model)}">
        <span class="plugin-pill-name">${escapeHtml(shortName)}</span>
        <span class="plugin-pill-tag mono">C++ Wasm</span>
      </div>`;
    })
    .join("");
}

function renderNavGoal(goal) {
  if (!el.pluginCmdPose) return;
  if (!goal) {
    el.pluginCmdPose.textContent = "—";
    return;
  }
  const counts = app.getTopicCounts();
  const reachedHtml = goal.reached
    ? '<span class="goal-reached-tag">Reached</span>'
    : "";
  el.pluginCmdPose.innerHTML = `${goal.x.toFixed(2)}, ${goal.y.toFixed(2)} (#${counts.cmdPose})${reachedHtml}`;
}

function renderOdom(odom) {
  if (!el.pluginOdom) return;
  if (!odom) {
    el.pluginOdom.textContent = "—";
    return;
  }
  const deg = ((odom.yaw * 180) / Math.PI).toFixed(0);
  el.pluginOdom.textContent = `${odom.x.toFixed(2)}, ${odom.y.toFixed(2)} · ${deg}° · ${odom.linearVel.toFixed(2)} m/s`;
}

function renderCmdVel(cmd) {
  if (!el.pluginCmdVel) return;
  if (!cmd) {
    el.pluginCmdVel.textContent = "0.00 m/s, 0.00 r/s";
    return;
  }
  el.pluginCmdVel.textContent = `${cmd.linearX.toFixed(2)} m/s, ${cmd.angularZ.toFixed(2)} r/s`;
}

function triggerDemoGoal() {
  const preset = SERVERLESS_WORLD_PRESETS[activeWorldKey];
  const g = (preset && preset.demoGoal) || [-0.6, -3.6, 0.0];
  app.sendDriveGoal(g[0], g[1], g[2]);
}

updateWorldUi(cfg.presetKey);

// ---------------------------------------------------------------------------
// Sensor Canvas Renderers (RGB, Depth Turbo Colormap, 3D Lidar BEV Radar)
// ---------------------------------------------------------------------------

function turboColor(t) {
  const x = Math.max(0, Math.min(1, t));
  const r = Math.round(
    255 * Math.max(0, Math.min(1, 0.1357 + x * (4.6154 + x * (-42.6603 + x * (132.131 + x * (-152.9424 + x * 59.2864)))))),
  );
  const g = Math.round(
    255 * Math.max(0, Math.min(1, 0.0914 + x * (2.1942 + x * (4.843 + x * (-14.185 + x * (4.2773 + x * 2.8296)))))),
  );
  const b = Math.round(
    255 * Math.max(0, Math.min(1, 0.1067 + x * (12.6419 + x * (-60.582 + x * (110.3628 + x * (-89.9031 + x * 27.3482)))))),
  );
  return [r, g, b];
}

function drawRgbFrame(frame) {
  sensorCounts.rgb++;
  const canvas = el.rgbCanvas;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  if (canvas.width !== frame.width || canvas.height !== frame.height) {
    canvas.width = frame.width;
    canvas.height = frame.height;
  }
  const img = ctx.createImageData(frame.width, frame.height);
  const dst = img.data;
  const src = frame.data;
  const pixelCount = frame.width * frame.height;

  if (src.length >= pixelCount * 4) {
    dst.set(src.subarray(0, pixelCount * 4));
  } else if (src.length >= pixelCount * 3) {
    for (let i = 0, j = 0; i < pixelCount * 3; i += 3, j += 4) {
      dst[j] = src[i];
      dst[j + 1] = src[i + 1];
      dst[j + 2] = src[i + 2];
      dst[j + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  el.rgbMeta.textContent = `${frame.width}×${frame.height} #${sensorCounts.rgb}`;
}

function drawDepthFrame(frame) {
  sensorCounts.depth++;
  const canvas = el.depthCanvas;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  if (canvas.width !== frame.width || canvas.height !== frame.height) {
    canvas.width = frame.width;
    canvas.height = frame.height;
  }
  const img = ctx.createImageData(frame.width, frame.height);
  const dst = img.data;
  const src = frame.data;
  const minD = frame.minDepth || 0.1;
  const maxD = Math.max(minD + 0.1, frame.maxDepth || 10.0);
  const invSpan = 1.0 / (maxD - minD);
  let valid = 0;

  const n = Math.min(frame.width * frame.height, src.length);
  for (let i = 0; i < n; i++) {
    const d = src[i];
    const j = i * 4;
    if (Number.isFinite(d) && d >= minD && d <= maxD) {
      valid++;
      const t = 1.0 - (d - minD) * invSpan; // near=warm, far=cool
      const [r, g, b] = turboColor(t);
      dst[j] = r;
      dst[j + 1] = g;
      dst[j + 2] = b;
      dst[j + 3] = 255;
    } else {
      dst[j] = 10;
      dst[j + 1] = 16;
      dst[j + 2] = 26;
      dst[j + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  el.depthMeta.textContent = `${frame.width}×${frame.height} (${valid} px)`;
}

function drawLidarFrame(frame) {
  sensorCounts.lidar++;
  const canvas = el.lidarCanvas;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  const cx = w * 0.5;
  const cy = h * 0.5;
  const maxPlotRange = Math.min(frame.rangeMax || 12, 12);
  const scale = (Math.min(w, h) * 0.45) / maxPlotRange;

  ctx.fillStyle = "#060a10";
  ctx.fillRect(0, 0, w, h);

  // Concentric radar rings
  ctx.strokeStyle = "rgba(148, 163, 184, 0.18)";
  ctx.lineWidth = 1;
  for (let r = 2; r <= maxPlotRange; r += 2) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * scale, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Forward axis (+X up on BEV radar)
  ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx, cy - maxPlotRange * scale);
  ctx.stroke();

  // Plot XYZ points or polar ranges
  if (frame.points && frame.points.length >= 3) {
    const pts = frame.points;
    for (let i = 0; i + 2 < pts.length; i += 3) {
      const x = pts[i];
      const y = pts[i + 1];
      const z = pts[i + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0 && z === 0)) {
        continue;
      }
      // Gazebo sensor frame: +X forward (up), +Y left (left)
      const px = cx - y * scale;
      const py = cy - x * scale;
      if (px < 0 || px >= w || py < 0 || py >= h) continue;
      const [r, g, b] = turboColor((z + 0.5) / 2.5);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(px - 1, py - 1, 2, 2);
    }
  } else if (frame.ranges && frame.ranges.length > 0) {
    const ranges = frame.ranges;
    const cols = Math.max(1, frame.width || ranges.length);
    const step = cols > 1 ? (frame.hMax - frame.hMin) / (cols - 1) : 0;
    ctx.fillStyle = "#34d399";
    for (let i = 0; i < ranges.length; i++) {
      const r = ranges[i];
      if (!Number.isFinite(r) || r < frame.rangeMin || r > frame.rangeMax) continue;
      const col = i % cols;
      const angle = frame.hMin + col * step;
      const x = r * Math.cos(angle);
      const y = r * Math.sin(angle);
      const px = cx - y * scale;
      const py = cy - x * scale;
      ctx.fillRect(px - 1, py - 1, 2, 2);
    }
  }

  // Robot center dot
  ctx.fillStyle = "#38bdf8";
  ctx.beginPath();
  ctx.arc(cx, cy, 3, 0, Math.PI * 2);
  ctx.fill();

  el.lidarMeta.textContent = `${frame.hitCount} hits #${sensorCounts.lidar}`;
}

// ---------------------------------------------------------------------------
// Selection & Entity Tree
// ---------------------------------------------------------------------------

function renderSelection(pick) {
  selectedEntityId = pick && pick.hit ? pick.entityId || pick.visualId : null;
  el.btnFocusSel.disabled = selectedEntityId === null;
  el.btnUnselect.disabled = selectedEntityId === null;

  if (!pick || !pick.hit) {
    el.selectionInfo.innerHTML =
      '<div class="empty-hint" style="grid-column:1/-1">Click an object or Alt+Drag to apply force</div>';
  } else {
    el.selectionInfo.innerHTML = `
      <span class="kv-key">Name</span>
      <span class="kv-val" title="${escapeHtml(pick.name)}">${escapeHtml(pick.name || "(unnamed)")}</span>
      <span class="kv-key">Entity ID</span>
      <span class="kv-val mono">${pick.entityId}</span>
      <span class="kv-key">Hit Pos</span>
      <span class="kv-val mono">${formatVec3(pick.hitPos)}</span>
      <span class="kv-key">Distance</span>
      <span class="kv-val mono">${pick.distance > 0 ? pick.distance.toFixed(2) + " m" : "—"}</span>
    `;
  }
  const rows = el.entityList.querySelectorAll(".entity-row");
  rows.forEach((row) => {
    const id = Number(row.dataset.entityId);
    row.classList.toggle("selected", selectedEntityId !== null && id === selectedEntityId);
  });
}

function renderEntityTree(entities, force = false) {
  const filter = (el.entitySearch.value || "").trim().toLowerCase();
  const byId = new Map();
  for (const item of entities) {
    if (!item.name && !item.entityId) continue;
    if (
      filter &&
      !item.name.toLowerCase().includes(filter) &&
      !String(item.entityId).includes(filter)
    ) {
      continue;
    }
    const key = item.entityId || item.visualId || item.nodeId;
    const prev = byId.get(key);
    if (!prev || (!prev.isVisual && item.isVisual)) {
      byId.set(key, item);
    }
  }
  const deduped = Array.from(byId.values()).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  el.entityCount.textContent = String(deduped.length);
  const digest = deduped.map((e) => `${e.entityId}:${e.name}`).join("|");
  if (!force && digest === lastEntityDigest) return;
  lastEntityDigest = digest;

  if (deduped.length === 0) {
    el.entityList.innerHTML =
      '<div class="empty-hint">Waiting for MuJoCo scene deltas…</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  for (const item of deduped) {
    const id = item.entityId || item.visualId;
    const row = document.createElement("div");
    row.className = "entity-row";
    if (selectedEntityId !== null && id === selectedEntityId) {
      row.classList.add("selected");
    }
    row.dataset.entityId = String(id);
    row.innerHTML = `
      <span class="entity-name">${escapeHtml(item.name || `entity_${id}`)}</span>
      <span class="entity-id mono">#${id}</span>
    `;
    row.addEventListener("click", () => {
      app.getScene()?.setSelectedEntity(id);
      renderSelection({
        hit: true,
        entityId: item.entityId,
        visualId: item.visualId,
        name: item.name,
        hitPos: [item.worldPose[0], item.worldPose[1], item.worldPose[2]],
        hitNormal: [0, 0, 1],
        distance: 0,
      });
    });
    row.addEventListener("dblclick", () => {
      app.getScene()?.focusEntity(id);
    });
    frag.appendChild(row);
  }
  el.entityList.innerHTML = "";
  el.entityList.appendChild(frag);
}

// ---------------------------------------------------------------------------
// Instantiate ServerlessGazebo
// ---------------------------------------------------------------------------

const app = new ServerlessGazebo({
  renderer: cfg.renderer,
  elementId: "gz-scene",
  workerUrl: cfg.workerUrl,
  wasmPkgUrl: cfg.wasmPkgUrl,
  filamentPkgUrl: cfg.filamentPkgUrl,
  assetBaseUrl: cfg.assetBaseUrl,
  envMapUrl: cfg.envMapUrl,
  quality: cfg.quality,
  worldName: cfg.preset.worldName,
  sdfUrl: cfg.sdfUrl,
  paused: cfg.paused,
  cameraPose: cfg.camPose,
  iblIntensity: cfg.iblIntensity,
  exposureEv: cfg.exposureEv,
  onStatusChange: (status) => {
    if (status === "ready" || status === "running") {
      hideOverlay();
      setConnPill("connected", status === "ready" ? "mujoco live" : "sab ready");
    } else if (status === "error") {
      setConnPill("error", "error");
    } else {
      setConnPill("connecting", status);
    }
  },
  onError: (err) => {
    showOverlay("Serverless Gazebo Error", err.message, true);
  },
  onSelect: (pick) => renderSelection(pick),
  onDragUpdate: (state) => {
    if (!state.active || !state.force) {
      el.dragReadout.classList.add("hidden");
      return;
    }
    const mag = Math.hypot(state.force[0], state.force[1], state.force[2]);
    el.dragForceVal.textContent = `${mag.toFixed(1)} N [${formatVec3(state.force)}]`;
    el.dragReadout.classList.remove("hidden");
  },
  onTopics: (topics) => {
    const hasCmdVel = topics.some((t) => t.topic && t.topic.includes("cmd_vel"));
    if (hasCmdVel) {
      el.teleopSection.classList.remove("hidden");
    }
  },
  onPlugins: (plugins) => renderPluginsCard(plugins),
  onOdom: (odom) => renderOdom(odom),
  onCmdVel: (cmd) => renderCmdVel(cmd),
  onDriveGoal: (goal) => renderNavGoal(goal),
  onStats: (st) => {
    const rtfPct = `${(st.rtf * 100).toFixed(1)}%`;
    el.valRtf.textContent = rtfPct;
    el.valSimTime.textContent = `${st.simTime.toFixed(2)}s`;
    el.statRtf.textContent = rtfPct;
  },
  onRgbFrame: (frame) => {
    if (el.sensorDock.classList.contains("hidden")) {
      setSensorsVisible(true);
    }
    drawRgbFrame(frame);
  },
  onDepthFrame: (frame) => {
    if (el.sensorDock.classList.contains("hidden")) {
      setSensorsVisible(true);
    }
    drawDepthFrame(frame);
  },
  onLidarFrame: (frame) => {
    if (el.sensorDock.classList.contains("hidden")) {
      setSensorsVisible(true);
    }
    drawLidarFrame(frame);
  },
});

// ---------------------------------------------------------------------------
// HUD Sync & Event Wiring
// ---------------------------------------------------------------------------

function syncSettingsHud() {
  const scene = app.getScene();
  if (!scene) return;
  const s = scene.getRendererSettings();
  if (!s) return;

  el.tierButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tier === s.tier);
  });

  el.featIbl.checked = s.ibl;
  el.featShadows.checked = s.shadows;
  el.featBloom.checked = s.bloom;
  el.featAgx.checked = s.agx;
  el.featSsao.checked = s.ssao;
  el.featMsaa.checked = s.msaa;
  el.featGi.checked = s.gi;

  const toggleSupport = [
    [el.featIbl, "wrap-ibl", RENDERER_FEATURE.IBL],
    [el.featShadows, "wrap-shadows", RENDERER_FEATURE.SHADOWS],
    [el.featBloom, "wrap-bloom", RENDERER_FEATURE.BLOOM],
    [el.featAgx, "wrap-agx", RENDERER_FEATURE.AGX],
    [el.featSsao, "wrap-ssao", RENDERER_FEATURE.SSAO],
    [el.featMsaa, "wrap-msaa", RENDERER_FEATURE.MSAA],
    [el.featGi, "wrap-gi", RENDERER_FEATURE.GI],
  ];
  for (const [checkbox, wrapId, bit] of toggleSupport) {
    const supported =
      s.supportedFeatures === 0 || (s.supportedFeatures & bit) !== 0;
    checkbox.disabled = !supported;
    const wrap = document.getElementById(wrapId);
    if (wrap) {
      wrap.classList.toggle("disabled", !supported);
    }
  }

  if (!isSliderDragging) {
    el.sliderExposure.value = s.exposureEv.toFixed(1);
    el.valExposure.textContent = s.exposureEv.toFixed(1);
    el.sliderIbl.value = String(Math.round(s.iblIntensity));
    el.valIbl.textContent = String(Math.round(s.iblIntensity));
  }
}

function syncStatsHud() {
  const scene = app.getScene();
  if (!scene) return;
  const st = scene.getLiveStats();
  if (st) {
    el.statFps.textContent = st.fps > 0 ? st.fps.toFixed(1) : "—";
    el.statMs.textContent = st.frameMs > 0 ? `${st.frameMs.toFixed(1)} ms` : "—";
    el.statVisuals.textContent = String(st.visualCount);
    el.statMeshes.textContent = String(st.meshCount);
    el.statLights.textContent = String(st.lightCount);
    if (st.width > 0 && st.height > 0) {
      el.statRes.textContent = `${st.width}×${st.height}`;
    }
    updateAssetStreamingBanner(st);
  }
  const hdr = app.getSabHeader();
  if (hdr) {
    el.statSab.textContent = `SAB tx:${hdr.simToRenNotifySeq} rx:${hdr.renToSimNotifySeq}`;
  }
}

function setActiveMode(mode) {
  app.getScene()?.setInteractionMode(mode);
  el.modeButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });
  if (el.driveHintPill) {
    el.driveHintPill.classList.toggle("hidden", mode !== "drive");
  }
}

el.modeButtons.forEach((btn) => {
  btn.addEventListener("click", () => setActiveMode(btn.dataset.mode));
});

if (el.btnDemoGoal) {
  el.btnDemoGoal.addEventListener("click", () => triggerDemoGoal());
}
if (el.btnDemoGoalBanner) {
  el.btnDemoGoalBanner.addEventListener("click", () => triggerDemoGoal());
}

function switchRenderer(nextRenderer) {
  const target = nextRenderer === "filament" ? "filament" : "bevy";
  if (target === cfg.renderer) return;
  app.destroy();
  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set("renderer", target);
  nextUrl.searchParams.set("world", el.worldSelect.value || cfg.presetKey);
  const activeTier = el.tierButtons.find((b) => b.classList.contains("active"));
  if (activeTier && activeTier.dataset.tier) {
    nextUrl.searchParams.set("quality", activeTier.dataset.tier);
  }
  window.location.assign(nextUrl.toString());
}

el.rendererButtons.forEach((btn) => {
  btn.addEventListener("click", () => switchRenderer(btn.dataset.renderer));
});

el.worldSelect.addEventListener("change", () => {
  const key = el.worldSelect.value;
  updateWorldUi(key);
  beginAssetStreamingBanner(key);
  renderPluginsCard([]);
  renderNavGoal(null);
  renderOdom(null);
  renderCmdVel(null);
  lastEntityDigest = "";
  void app.loadWorld(key);
});

el.tierButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    app.getScene()?.setQualityTier(btn.dataset.tier);
    el.tierButtons.forEach((b) => b.classList.toggle("active", b === btn));
    setTimeout(syncSettingsHud, 60);
  });
});

for (const [checkbox, bit] of [
  [el.featIbl, RENDERER_FEATURE.IBL],
  [el.featShadows, RENDERER_FEATURE.SHADOWS],
  [el.featBloom, RENDERER_FEATURE.BLOOM],
  [el.featAgx, RENDERER_FEATURE.AGX],
  [el.featSsao, RENDERER_FEATURE.SSAO],
  [el.featMsaa, RENDERER_FEATURE.MSAA],
  [el.featGi, RENDERER_FEATURE.GI],
]) {
  checkbox.addEventListener("change", () => {
    app.getScene()?.setFeatureEnabled(bit, checkbox.checked);
    setTimeout(syncSettingsHud, 60);
  });
}

el.sliderExposure.addEventListener("pointerdown", () => {
  isSliderDragging = true;
});
el.sliderExposure.addEventListener("input", () => {
  const v = parseFloat(el.sliderExposure.value);
  el.valExposure.textContent = v.toFixed(1);
  app.getScene()?.setExposureEv(v);
});

el.sliderIbl.addEventListener("pointerdown", () => {
  isSliderDragging = true;
});
el.sliderIbl.addEventListener("input", () => {
  const v = parseFloat(el.sliderIbl.value);
  el.valIbl.textContent = String(Math.round(v));
  app.getScene()?.setIblIntensity(v);
});

window.addEventListener("pointerup", () => {
  isSliderDragging = false;
});
window.addEventListener("pointercancel", () => {
  isSliderDragging = false;
});

el.btnResetDefaults.addEventListener("click", () => {
  app.getScene()?.resetDefaults();
  setTimeout(syncSettingsHud, 60);
});

el.btnPlay.addEventListener("click", () => app.play());
el.btnPause.addEventListener("click", () => app.pause());
el.btnStep.addEventListener("click", () => app.step(1));
el.btnResetWorld.addEventListener("click", () => app.resetWorld());
el.btnResetCam.addEventListener("click", () => app.getScene()?.resetCamera());
el.btnScreenshot.addEventListener("click", () => app.getScene()?.saveScreenshot());
el.btnUnselect.addEventListener("click", () => app.getScene()?.clearSelection());
el.btnFocusSel.addEventListener("click", () => {
  if (selectedEntityId !== null) app.getScene()?.focusEntity(selectedEntityId);
});

el.btnToggleTree.addEventListener("click", () => {
  const hidden = el.entityPanel.classList.toggle("hidden");
  el.btnToggleTree.classList.toggle("active", !hidden);
});
el.btnToggleSensors.addEventListener("click", () => {
  const isHidden = el.sensorDock.classList.contains("hidden");
  setSensorsVisible(isHidden);
});
el.btnToggleHud.addEventListener("click", () => {
  const hidden = el.hudPanel.classList.toggle("hidden");
  el.btnToggleHud.classList.toggle("active", !hidden);
});
el.entitySearch.addEventListener("input", () => {
  renderEntityTree(cachedEntities, true);
});

// Teleop buttons & WASD keys
function publishTeleop(lin, ang) {
  app.sendCmdVel(lin, ang);
  el.teleopVel.textContent = `${lin.toFixed(1)} m/s, ${ang.toFixed(1)} r/s`;
}

el.teleopButtons.forEach((btn) => {
  const lin = Number(btn.dataset.lin || 0);
  const ang = Number(btn.dataset.ang || 0);
  btn.addEventListener("pointerdown", () => publishTeleop(lin, ang));
  if (lin !== 0 || ang !== 0) {
    btn.addEventListener("pointerup", () => publishTeleop(0, 0));
    btn.addEventListener("pointerleave", () => publishTeleop(0, 0));
  }
});

window.addEventListener("keydown", (ev) => {
  if (document.activeElement && document.activeElement.tagName === "INPUT") return;
  if (el.teleopSection.classList.contains("hidden")) return;
  const k = ev.key.toLowerCase();
  if (k === "w") publishTeleop(0.8, 0);
  else if (k === "s") publishTeleop(-0.6, 0);
  else if (k === "a") publishTeleop(0, 1.2);
  else if (k === "d") publishTeleop(0, -1.2);
  else if (k === " ") publishTeleop(0, 0);
});

window.addEventListener("keyup", (ev) => {
  if (el.teleopSection.classList.contains("hidden")) return;
  const k = ev.key.toLowerCase();
  if (k === "w" || k === "s" || k === "a" || k === "d") {
    publishTeleop(0, 0);
  }
});

async function boot() {
  if (!window.crossOriginIsolated || typeof SharedArrayBuffer === "undefined") {
    showOverlay(
      "Cross-Origin Isolation Required",
      "SharedArrayBuffer requires COOP (same-origin) and COEP (require-corp). Serve with: npm run serve:serverless",
      true,
    );
    return;
  }

  try {
    beginAssetStreamingBanner(cfg.presetKey);
    await app.boot();
    syncSettingsHud();
    syncStatsHud();
  } catch (err) {
    console.error("ServerlessGazebo boot failed:", err);
  }

  setInterval(() => {
    if (!app.isBooted()) return;
    syncStatsHud();
    syncSettingsHud();
  }, 250);

  setInterval(() => {
    const scene = app.getScene();
    if (!scene || !scene.isMounted()) return;
    cachedEntities = scene.getSceneEntities();
    renderEntityTree(cachedEntities);
  }, 1000);
}

window.__gzServerlessDemo = {
  renderer: cfg.renderer,
  config: cfg,
  app,
  switchRenderer,
  getScene: () => app.getScene(),
  getTransport: () => app.getTransport(),
  loadWorld: (w) => {
    if (w in SERVERLESS_WORLD_PRESETS) {
      el.worldSelect.value = w;
      updateWorldUi(w);
      beginAssetStreamingBanner(w);
    }
    return app.loadWorld(w);
  },
  setMode: setActiveMode,
  getStats: () => app.getScene()?.getLiveStats() ?? null,
  getSensorStats: () => app.getSensorStats(),
  getWorldStats: () => app.getLatestStats(),
  getSettings: () => app.getScene()?.getRendererSettings() ?? null,
  getEntities: () => app.getScene()?.getSceneEntities() ?? [],
  getSabHeader: () => app.getSabHeader(),
  getSensorCounts: () => ({ ...sensorCounts }),
  getLatestRgb: () => app.getLatestRgbFrame(),
  getLatestDepth: () => app.getLatestDepthFrame(),
  getLatestLidar: () => app.getLatestLidarFrame(),
  sendCmdVel: (lin, ang) => publishTeleop(lin, ang),
  sendDriveGoal: (x, y, z = 0, yaw) => app.sendDriveGoal(x, y, z, yaw),
  triggerDemoGoal,
  getLoadedPlugins: () => app.getLoadedPlugins(),
  getLatestOdom: () => app.getLatestOdom(),
  getLatestCmdVel: () => app.getLatestCmdVel(),
  getActiveGoal: () => app.getActiveGoal(),
  getTopicCounts: () => app.getTopicCounts(),
  getNavTopics: () => app.getNavTopics(),
};

void boot();
