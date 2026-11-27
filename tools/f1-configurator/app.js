import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

/* ============================================================================
 * 1. Exact Factory_Mesh_Pipeline Coordinate Math
 *    Canonical Blender frame: +X Forward, +Y Left, +Z Up (meters)
 *    glTF / Three.js frame:   +X Forward, +Y Up,   -Z Left
 *    Basis change B maps Blender (x, y, z) -> Three (x, z, -y), det(B) = +1
 *    For any 4x4 Blender matrix W:  W_three = B * W * B^T
 * ========================================================================== */
const B_MAT = new THREE.Matrix4().set(
  1,  0,  0, 0,
  0,  0,  1, 0,
  0, -1,  0, 0,
  0,  0,  0, 1
);
const B_INV = B_MAT.clone().transpose();

function eulerXYZDegToMatrix4(rotDeg = [0, 0, 0]) {
  const [dx, dy, dz] = rotDeg;
  const rx = new THREE.Matrix4().makeRotationX(THREE.MathUtils.degToRad(dx));
  const ry = new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(dy));
  const rz = new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(dz));
  // Matches Blender 'XYZ' Euler order: Rz * Ry * Rx
  return new THREE.Matrix4().multiplyMatrices(rz, ry).multiply(rx);
}

function socketMatrixBlender(sock) {
  const m = eulerXYZDegToMatrix4(sock.rotation_deg || [0, 0, 0]);
  const [x, y, z] = sock.location;
  m.setPosition(x, y, z);
  return m;
}

function blenderToThreeMatrix4(mBlender) {
  return new THREE.Matrix4().multiplyMatrices(B_MAT, mBlender).multiply(B_INV);
}

function blenderVecToThree(v) {
  return new THREE.Vector3(v[0], v[2], -v[1]);
}

function solveAssemblyWorldMatrices(asm, contracts) {
  const instMap = Object.fromEntries(asm.parts.map((p) => [p.instance, p]));
  const worldBlender = {};

  function solve(name, depth = 0) {
    if (worldBlender[name]) return worldBlender[name];
    if (depth > 20) return new THREE.Matrix4();
    const p = instMap[name];
    const c = contracts[p.part_id];
    if (!p.parent) {
      worldBlender[name] = new THREE.Matrix4();
    } else {
      const pw = solve(p.parent.instance, depth + 1);
      const pc = contracts[instMap[p.parent.instance].part_id];
      const sp = pc.sockets.find((s) => s.name === p.parent.socket);
      const csName = p.child_socket || c.attaches_to?.via_socket;
      const sc = c.sockets.find((s) => s.name === csName);
      const mSp = socketMatrixBlender(sp);
      const mScInv = socketMatrixBlender(sc).invert();
      worldBlender[name] = new THREE.Matrix4().multiplyMatrices(pw, mSp).multiply(mScInv);
    }
    return worldBlender[name];
  }

  for (const p of asm.parts) solve(p.instance);
  return worldBlender;
}

/* ============================================================================
 * 2. Livery Presets & Explode Vectors (in Blender Z-up meters)
 * ========================================================================== */
const LIVERY_PRESETS = [
  { name: "SARN Works",   primary: "#0a1a3d", accent: "#f23d08", metal: 0.35, rough: 0.20 },
  { name: "Papaya 26",    primary: "#ff6a00", accent: "#12161f", metal: 0.22, rough: 0.22 },
  { name: "Scuderia",     primary: "#c8101c", accent: "#f6c90e", metal: 0.30, rough: 0.16 },
  { name: "Silver Arrow", primary: "#a8b2be", accent: "#00d2be", metal: 0.78, rough: 0.18 },
  { name: "Stealth Carb", primary: "#161920", accent: "#39ff14", metal: 0.18, rough: 0.36 },
  { name: "British Green",primary: "#004225", accent: "#d4ff00", metal: 0.45, rough: 0.18 },
];

const EXPLODE_VECTORS_BLENDER = {
  chassis:    [0.0,   0.0,  0.0],
  front_wing: [0.95,  0.0,  0.05],
  rear_wing:  [-0.95, 0.0,  0.22],
  halo:       [0.0,   0.0,  0.65],
  wheel_fl:   [0.0,   0.70, 0.0],
  wheel_fr:   [0.0,  -0.70, 0.0],
  wheel_rl:   [0.0,   0.70, 0.0],
  wheel_rr:   [0.0,  -0.70, 0.0],
};

const CAMERA_PRESETS = {
  hero:    { pos: [4.25, 1.95, 5.15],  target: [0.55, 0.42, -0.25] },
  front:   { pos: [5.40, 1.05, 1.25],  target: [0.70, 0.38, -0.15] },
  rear:    { pos: [-4.80, 1.65, -3.65], target: [-0.35, 0.44, 0.25] },
  side:    { pos: [0.45, 0.95, 7.60],  target: [0.65, 0.45, 0.00] },
  top:     { pos: [0.55, 7.40, 0.05],  target: [0.55, 0.25, 0.00] },
  cockpit: { pos: [1.75, 1.55, 1.55],  target: [0.20, 0.68, -0.10] },
};

/* ============================================================================
 * 3. Three.js Showroom Scene Setup
 * ========================================================================== */
const container = document.getElementById("viewport");
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d1017);
scene.fog = new THREE.Fog(0x0d1017, 14, 34);

// Procedural Studio IBL Environment (zero external HDR downloads needed!)
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.05, 100);
camera.position.set(...CAMERA_PRESETS.hero.pos);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.maxPolarAngle = Math.PI * 0.492;
controls.minDistance = 1.3;
controls.maxDistance = 14.0;
controls.target.set(...CAMERA_PRESETS.hero.target);
controls.update();

// Studio Lighting Rig
const keyLight = new THREE.DirectionalLight(0xfff5e8, 2.4);
keyLight.position.set(5.5, 8.5, 5.0);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.camera.near = 1;
keyLight.shadow.camera.far = 22;
keyLight.shadow.camera.left = -4.2;
keyLight.shadow.camera.right = 4.2;
keyLight.shadow.camera.top = 4.2;
keyLight.shadow.camera.bottom = -4.2;
keyLight.shadow.bias = -0.0004;
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0x7cc4ff, 1.35);
rimLight.position.set(-6.0, 4.5, -5.0);
scene.add(rimLight);

const fillLight = new THREE.HemisphereLight(0xcfe0ff, 0x161922, 0.6);
scene.add(fillLight);

// Showroom Floor + FIA Starting Grid Box
const floorGeo = new THREE.PlaneGeometry(46, 46);
const floorMat = new THREE.MeshStandardMaterial({
  color: 0x141822,
  roughness: 0.58,
  metalness: 0.15,
});
const floorMesh = new THREE.Mesh(floorGeo, floorMat);
floorMesh.rotation.x = -Math.PI / 2;
floorMesh.receiveShadow = true;
scene.add(floorMesh);

const gridHelper = new THREE.GridHelper(18, 36, 0x263145, 0x1a202e);
gridHelper.position.y = 0.002;
scene.add(gridHelper);

// Crisp White FIA Grid Slot Lines around the 2026 envelope
const slotMat = new THREE.MeshBasicMaterial({ color: 0x3b4860 });
const frontLine = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 2.3), slotMat);
frontLine.rotation.x = -Math.PI / 2;
frontLine.position.set(2.75, 0.004, 0);
scene.add(frontLine);

for (const side of [-1, 1]) {
  const sideLine = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 0.06), slotMat);
  sideLine.rotation.x = -Math.PI / 2;
  sideLine.position.set(0.0, 0.004, side * 1.15);
  scene.add(sideLine);
}

/* ============================================================================
 * 4. Application State & Live Library Loader
 * ========================================================================== */
const state = {
  activeSpec: "concept", // "concept" (ASM_SARN_CONCEPT_2026) | "modular" (ASM_SARN_F1_2026)
  assembly: null,
  contracts: {},
  worldBlender: {},
  instances: {},         // instanceName -> { group, lod0[], lod1[], partId, isWheel, visible }
  liveryMaterials: {     // slotName -> Set<THREE.MeshStandardMaterial>
    M_Livery_Primary: new Set(),
    M_Livery_Accent: new Set(),
  },
  wrapMaterials: {       // Live 4K SARN+ wrap slots on SM_ConceptSARN
    M_SARN_SideWrap: new Set(),
    M_SARN_TopWrap: new Set(),
    M_Tire_SARN: new Set(),
  },
  allMaterials: new Set(),
  activeLod: 1,          // Default to LOD1 Browser for blazing-fast 60 FPS startup!
  explode: 0.0,
  spinWheels: false,
  wheelAngle: 0.0,
  turntable: false,
  wireframe: false,
  showSockets: false,
  selectedInstance: null,
  camTween: null,
  currentLivery: {
    primary: "#0a1a3d",
    accent: "#f23d08",
    metal: 0.35,
    rough: 0.20,
  },
};

const SPEC_URLS = {
  concept: {
    url: "/library/assemblies/ASM_SARN_CONCEPT_2026.json",
    title: "ASM_SARN_CONCEPT_2026 · SARN+ 4K Wrap",
    sub: "Class-A Sculpted Concept F1 · Bespoke 4K SARN+ Works Livery",
    env: "5.59 × 2.25 × 1.21 m",
  },
  modular: {
    url: "/library/assemblies/ASM_SARN_F1_2026.json",
    title: "ASM_SARN_F1_2026 · Modular CAD Spec",
    sub: "Factory_Mesh_Pipeline v1.0 · 8-Part Socket-Driven CAD Assembly",
    env: "5.05 × 1.88 × 1.05 m",
  },
};

const carRoot = new THREE.Group();
carRoot.name = "ASM_SARN_F1_2026";
scene.add(carRoot);

const socketGizmoGroup = new THREE.Group();
socketGizmoGroup.visible = false;
carRoot.add(socketGizmoGroup);

function buildSocketGizmos(chassisContract) {
  socketGizmoGroup.clear();
  for (const sock of chassisContract.sockets || []) {
    const g = new THREE.Group();
    const mThree = blenderToThreeMatrix4(socketMatrixBlender(sock));
    g.matrixAutoUpdate = false;
    g.matrix.copy(mThree);

    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.036, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0x2dd4bf })
    );
    const axes = new THREE.AxesHelper(0.24);
    g.add(sphere, axes);
    socketGizmoGroup.add(g);
  }
}

const WRAP_SKIN_CONFIG = {
  babyblue_copper: {
    metal: 0.42,
    rough: 0.20,
    visor: 0xde6e2c,
    primary: "#68bae8",
    accent: "#d4662a",
  },
  teal_copper: {
    metal: 0.56,
    rough: 0.21,
    visor: 0xe6722c,
    primary: "#0c8688",
    accent: "#de6c2c",
  },
  copper_cyan: {
    metal: 0.68,
    rough: 0.22,
    visor: 0x1ee2f0,
    primary: "#b85a26",
    accent: "#3ee8f2",
  },
  obsidian_chrome: {
    metal: 0.34,
    rough: 0.26,
    visor: 0xff6e18,
    primary: "#11151d",
    accent: "#eb6c1c",
  },
  glacier_works: {
    metal: 0.38,
    rough: 0.19,
    visor: 0x30e5f2,
    primary: "#e6ebf2",
    accent: "#c4581e",
  },
};

const wrapTexLoader = new THREE.TextureLoader();
const wrapTexCache = new Map();

function loadWrapTexture(url) {
  if (wrapTexCache.has(url)) return Promise.resolve(wrapTexCache.get(url));
  return new Promise((resolve, reject) => {
    wrapTexLoader.load(
      url,
      (tex) => {
        tex.flipY = false;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
        tex.needsUpdate = true;
        wrapTexCache.set(url, tex);
        resolve(tex);
      },
      undefined,
      reject
    );
  });
}

async function applyWrapSkin(skinKey, cacheBust = false) {
  const cfg = WRAP_SKIN_CONFIG[skinKey] || {
    metal: state.currentLivery.metal ?? 0.52,
    rough: state.currentLivery.rough ?? 0.21,
    visor: 0xde6e2c,
  };
  state.activeWrapSkin = skinKey;
  if (state.wrapMaterials.M_SARN_SideWrap.size === 0) return;

  const q = cacheBust ? `?v=${Date.now()}` : "?v=4";
  const [sideTex, topTex, tireTex] = await Promise.all([
    loadWrapTexture(`/wraps/${skinKey}_side.png${q}`),
    loadWrapTexture(`/wraps/${skinKey}_top.png${q}`),
    loadWrapTexture(`/wraps/${skinKey}_tire.png${q}`),
  ]);

  for (const m of state.wrapMaterials.M_SARN_SideWrap) {
    m.map = sideTex;
    m.metalness = cfg.metal;
    m.roughness = cfg.rough;
    m.needsUpdate = true;
  }
  for (const m of state.wrapMaterials.M_SARN_TopWrap) {
    m.map = topTex;
    m.metalness = cfg.metal;
    m.roughness = cfg.rough;
    m.needsUpdate = true;
  }
  for (const m of state.wrapMaterials.M_Tire_SARN) {
    m.map = tireTex;
    m.needsUpdate = true;
  }
  for (const m of state.allMaterials) {
    if (m.name === "M_Visor_Iridium") {
      m.color.setHex(cfg.visor);
      m.needsUpdate = true;
    }
  }

  state.currentLivery.metal = cfg.metal;
  state.currentLivery.rough = cfg.rough;
  document.getElementById("slider-metal").value = cfg.metal;
  document.getElementById("val-metal").textContent = cfg.metal.toFixed(2);
  document.getElementById("slider-rough").value = cfg.rough;
  document.getElementById("val-rough").textContent = cfg.rough.toFixed(2);
}

function applyLiveryToMaterials() {
  const pCol = new THREE.Color(state.currentLivery.primary);
  const aCol = new THREE.Color(state.currentLivery.accent);
  for (const m of state.liveryMaterials.M_Livery_Primary) {
    m.color.copy(pCol);
    m.metalness = state.currentLivery.metal;
    m.roughness = state.currentLivery.rough;
    m.needsUpdate = true;
  }
  for (const m of state.liveryMaterials.M_Livery_Accent) {
    m.color.copy(aCol);
    m.metalness = Math.max(0.05, state.currentLivery.metal * 0.5);
    m.roughness = state.currentLivery.rough;
    m.needsUpdate = true;
  }
  for (const m of state.wrapMaterials.M_SARN_SideWrap) {
    m.metalness = state.currentLivery.metal;
    m.roughness = state.currentLivery.rough;
    m.needsUpdate = true;
  }
  for (const m of state.wrapMaterials.M_SARN_TopWrap) {
    m.metalness = state.currentLivery.metal;
    m.roughness = state.currentLivery.rough;
    m.needsUpdate = true;
  }
}

function applyLodAndVisibility() {
  let renderedTris = 0;
  for (const rec of Object.values(state.instances)) {
    rec.group.visible = rec.visible;
    for (const m of rec.lod0) m.visible = state.activeLod === 0;
    for (const m of rec.lod1) m.visible = state.activeLod === 1;
    if (rec.visible) {
      const list = state.activeLod === 0 ? rec.lod0 : rec.lod1;
      for (const m of list) {
        const g = m.geometry;
        renderedTris += g.index ? g.index.count / 3 : g.attributes.position.count / 3;
      }
    }
  }
  document.getElementById("stat-lod").textContent =
    state.activeLod === 1 ? "LOD1 (Browser)" : "LOD0 (CAD Hero)";
  document.getElementById("stat-tris").textContent = Math.round(renderedTris).toLocaleString();
}

function updateInstanceTransforms() {
  for (const [instName, rec] of Object.entries(state.instances)) {
    const baseB = state.worldBlender[instName].clone();
    // Apply local axle spin around Blender +Y before conjugating to Three.js!
    // Left wheels (rotZ=0) spin around +Y; right wheels (rotZ=180) have local +Y pointing -Y,
    // so spinning around -angle on right side makes ALL 4 wheels roll forward cleanly!
    if (rec.isWheel && state.wheelAngle !== 0) {
      const isRight = instName.endsWith("_fr") || instName.endsWith("_rr");
      const spinMat = new THREE.Matrix4().makeRotationY(isRight ? -state.wheelAngle : state.wheelAngle);
      baseB.multiply(spinMat);
    }
    // Apply socket explode offset in Blender world space
    const exp = EXPLODE_VECTORS_BLENDER[instName] || [0, 0, 0];
    if (state.explode > 0) {
      const tMat = new THREE.Matrix4().makeTranslation(
        exp[0] * state.explode,
        exp[1] * state.explode,
        exp[2] * state.explode
      );
      baseB.premultiply(tMat);
    }
    const mThree = blenderToThreeMatrix4(baseB);
    rec.group.matrixAutoUpdate = false;
    rec.group.matrix.copy(mThree);
  }
}

async function loadAssembly(specKey = state.activeSpec) {
  state.activeSpec = specKey;
  const specMeta = SPEC_URLS[specKey] || SPEC_URLS.concept;
  const loadingEl = document.getElementById("loading");
  const detailEl = document.getElementById("loading-detail");
  loadingEl.classList.remove("hidden");
  detailEl.textContent = `Loading ${specMeta.title}…`;

  // Cleanly tear down previous assembly meshes from carRoot
  for (const child of [...carRoot.children]) {
    if (child !== socketGizmoGroup) carRoot.remove(child);
  }
  socketGizmoGroup.clear();
  state.contracts = {};
  state.worldBlender = {};
  state.instances = {};
  state.liveryMaterials.M_Livery_Primary.clear();
  state.liveryMaterials.M_Livery_Accent.clear();
  state.wrapMaterials.M_SARN_SideWrap.clear();
  state.wrapMaterials.M_SARN_TopWrap.clear();
  state.wrapMaterials.M_Tire_SARN.clear();
  state.allMaterials.clear();

  const wrapSec = document.getElementById("wrap-skin-section");
  if (wrapSec) wrapSec.style.display = specKey === "concept" ? "" : "none";

  document.getElementById("asm-title").textContent = specMeta.title;
  document.getElementById("asm-sub").textContent = specMeta.sub;
  document.getElementById("stat-env").textContent = specMeta.env;

  const asm = await fetch(specMeta.url).then((r) => r.json());
  state.assembly = asm;

  // Load initial livery values from the contract if present
  const livPrimary = asm.livery?.slots?.M_Livery_Primary;
  const livAccent = asm.livery?.slots?.M_Livery_Accent;
  if (livPrimary?.base_color) state.currentLivery.primary = livPrimary.base_color;
  if (livAccent?.base_color) state.currentLivery.accent = livAccent.base_color;
  if (typeof livPrimary?.metallic === "number") state.currentLivery.metal = livPrimary.metallic;
  if (typeof livPrimary?.roughness === "number") state.currentLivery.rough = livPrimary.roughness;

  // Unique part_id -> version map
  const uniqueParts = new Map();
  for (const p of asm.parts) uniqueParts.set(p.part_id, p.version);

  detailEl.textContent = `Fetching ${uniqueParts.size} gated part contract(s)…`;
  await Promise.all(
    [...uniqueParts.entries()].map(async ([partId, ver]) => {
      const c = await fetch(`/library/${partId}/${ver}/${partId}.part.json`).then((r) => r.json());
      state.contracts[partId] = c;
    })
  );

  // Solve exact socket transforms (same math as part_validator.py!)
  state.worldBlender = solveAssemblyWorldMatrices(asm, state.contracts);
  const rootPartId = asm.parts[0]?.part_id;
  if (state.contracts[rootPartId]) buildSocketGizmos(state.contracts[rootPartId]);

  // Load each unique GLB once, then clone cleanly per instance
  const loader = new GLTFLoader();
  const glbCache = new Map();
  let loadedCount = 0;
  await Promise.all(
    [...uniqueParts.entries()].map(async ([partId, ver]) => {
      const url = `/library/${partId}/${ver}/${partId}.glb`;
      const gltf = await loader.loadAsync(url);
      glbCache.set(partId, gltf.scene);
      loadedCount++;
      detailEl.textContent = `Loaded ${partId} v${ver} (${loadedCount}/${uniqueParts.size})`;
    })
  );

  // Instantiate all assembly parts strictly via socket transforms
  let totalMass = 0;
  for (const p of asm.parts) {
    const contract = state.contracts[p.part_id];
    totalMass += contract.mass_kg || 0;

    const clone = glbCache.get(p.part_id).clone(true);
    const lod0 = [];
    const lod1 = [];

    clone.traverse((node) => {
      if (!node.isMesh) return;
      node.castShadow = true;
      node.receiveShadow = true;

      // Classify LOD0 vs LOD1 by canonical Blender node/mesh name
      const isLod1 = node.name.includes("_LOD1") || node.parent?.name?.includes("_LOD1");
      (isLod1 ? lod1 : lod0).push(node);

      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const m of mats) {
        if (!m) continue;
        m.wireframe = state.wireframe;
        state.allMaterials.add(m);
        if (m.name === "M_Livery_Primary") state.liveryMaterials.M_Livery_Primary.add(m);
        if (m.name === "M_Livery_Accent") state.liveryMaterials.M_Livery_Accent.add(m);
        if (m.name === "M_SARN_SideWrap") state.wrapMaterials.M_SARN_SideWrap.add(m);
        if (m.name === "M_SARN_TopWrap") state.wrapMaterials.M_SARN_TopWrap.add(m);
        if (m.name === "M_Tire_SARN") state.wrapMaterials.M_Tire_SARN.add(m);
      }
    });

    const holder = new THREE.Group();
    holder.name = p.instance;
    holder.add(clone);
    carRoot.add(holder);

    state.instances[p.instance] = {
      group: holder,
      lod0,
      lod1,
      partId: p.part_id,
      version: p.version,
      isWheel: contract.category === "wheel",
      visible: true,
    };
  }

  document.getElementById("stat-mass").textContent = `${totalMass.toFixed(1)} kg`;
  if (specKey === "concept") {
    await applyWrapSkin(state.activeWrapSkin || "babyblue_copper");
  } else {
    applyLiveryToMaterials();
  }
  updateInstanceTransforms();
  applyLodAndVisibility();
  buildPartsListUI();
  if (asm.parts[0]) inspectInstance(asm.parts[0].instance);

  // Dismiss loading overlay
  loadingEl.classList.add("hidden");
}

/* ============================================================================
 * 5. UI Wiring
 * ========================================================================== */
function buildPresetsUI() {
  const grid = document.getElementById("preset-grid");
  grid.innerHTML = "";
  LIVERY_PRESETS.forEach((p, idx) => {
    const btn = document.createElement("button");
    btn.className = "preset-btn" + (idx === 0 ? " active" : "");
    btn.innerHTML = `
      <span class="swatch-pair">
        <span style="background:${p.primary}"></span>
        <span style="background:${p.accent}"></span>
      </span>
      <span>${p.name}</span>
    `;
    btn.addEventListener("click", () => {
      grid.querySelectorAll(".preset-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.currentLivery = { primary: p.primary, accent: p.accent, metal: p.metal, rough: p.rough };
      syncLiveryInputs();
      applyLiveryToMaterials();
    });
    grid.appendChild(btn);
  });
}

function syncLiveryInputs() {
  document.getElementById("color-primary").value = state.currentLivery.primary;
  document.getElementById("color-accent").value = state.currentLivery.accent;
  document.getElementById("slider-metal").value = state.currentLivery.metal;
  document.getElementById("val-metal").textContent = state.currentLivery.metal.toFixed(2);
  document.getElementById("slider-rough").value = state.currentLivery.rough;
  document.getElementById("val-rough").textContent = state.currentLivery.rough.toFixed(2);
}

function buildPartsListUI() {
  const list = document.getElementById("parts-list");
  list.innerHTML = "";
  for (const p of state.assembly.parts) {
    const c = state.contracts[p.part_id];
    const row = document.createElement("div");
    row.className = "part-item";
    row.dataset.inst = p.instance;
    row.innerHTML = `
      <div>
        <div style="font-weight:600">${p.instance}</div>
        <div class="part-meta">${p.part_id} v${p.version} · ${c.mass_kg} kg</div>
      </div>
      <button class="part-eye" title="Toggle visibility">ON</button>
    `;
    const eye = row.querySelector(".part-eye");
    eye.addEventListener("click", (e) => {
      e.stopPropagation();
      const rec = state.instances[p.instance];
      rec.visible = !rec.visible;
      eye.textContent = rec.visible ? "ON" : "OFF";
      eye.classList.toggle("off", !rec.visible);
      applyLodAndVisibility();
    });
    row.addEventListener("click", () => inspectInstance(p.instance));
    list.appendChild(row);
  }
}

function inspectInstance(instName) {
  state.selectedInstance = instName;
  document.querySelectorAll(".part-item").forEach((el) => {
    el.classList.toggle("selected", el.dataset.inst === instName);
  });
  const p = state.assembly.parts.find((x) => x.instance === instName);
  const c = state.contracts[p.part_id];
  const sz = c.bounds.max.map((v, i) => (v - c.bounds.min[i]).toFixed(3));
  const sockNames = (c.sockets || []).map((s) => s.name).join(", ");
  const paintSlots = (c.materials || []).filter((m) => m.paintable).map((m) => m.slot).join(", ") || "none";
  document.getElementById("inspector").innerHTML = `
    <div><b>${p.instance}</b> &rarr; ${c.part_id} v${c.version}</div>
    <div>category: <b>${c.category}</b> | mass: <b>${c.mass_kg} kg</b></div>
    <div>size: <b>${sz[0]} × ${sz[1]} × ${sz[2]} m</b></div>
    <div>parent: <b>${p.parent ? `${p.parent.instance}.${p.parent.socket}` : "WORLD_ORIGIN"}</b></div>
    <div>sockets: <b>${sockNames}</b></div>
    <div>paintable: <b>${paintSlots}</b></div>
    <div>spec_ref: <b>${c.source?.spec_ref || "n/a"}</b></div>
  `;
}

// Color & Finish Inputs
document.getElementById("color-primary").addEventListener("input", (e) => {
  state.currentLivery.primary = e.target.value;
  applyLiveryToMaterials();
});
document.getElementById("color-accent").addEventListener("input", (e) => {
  state.currentLivery.accent = e.target.value;
  applyLiveryToMaterials();
});
document.getElementById("slider-metal").addEventListener("input", (e) => {
  state.currentLivery.metal = parseFloat(e.target.value);
  document.getElementById("val-metal").textContent = state.currentLivery.metal.toFixed(2);
  applyLiveryToMaterials();
  sendRemotePatch({ metal: state.currentLivery.metal });
});
document.getElementById("slider-rough").addEventListener("input", (e) => {
  state.currentLivery.rough = parseFloat(e.target.value);
  document.getElementById("val-rough").textContent = state.currentLivery.rough.toFixed(2);
  applyLiveryToMaterials();
  sendRemotePatch({ rough: state.currentLivery.rough });
});

// Official 4K SARN+ Branded Wrap Skin Switcher
document.querySelectorAll("#wrap-skin-grid button").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#wrap-skin-grid button").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    applyWrapSkin(btn.dataset.skin)
      .then(() => sendRemotePatch({ spec: "concept", wrapSkin: btn.dataset.skin, metal: state.currentLivery.metal, rough: state.currentLivery.rough }))
      .catch((err) => console.error("Wrap switch failed:", err));
  });
});

// Spec Switcher Segmented Control
document.querySelectorAll("#spec-seg button").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#spec-seg button").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    sendRemotePatch({ spec: btn.dataset.spec });
    loadAssembly(btn.dataset.spec).catch((err) => {
      console.error(err);
      document.getElementById("loading-detail").textContent = `ERROR: ${err.message}`;
    });
  });
});

// LOD Segmented Control
document.querySelectorAll("#lod-seg button").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#lod-seg button").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.activeLod = Number(btn.dataset.lod);
    applyLodAndVisibility();
    sendRemotePatch({ lod: state.activeLod });
  });
});

// Explode Slider
document.getElementById("slider-explode").addEventListener("input", (e) => {
  state.explode = parseFloat(e.target.value);
  document.getElementById("val-explode").textContent = `${Math.round(state.explode * 100)}%`;
  updateInstanceTransforms();
  sendRemotePatch({ explode: state.explode });
});

// Toggles
document.getElementById("btn-sockets").addEventListener("click", (e) => {
  state.showSockets = !state.showSockets;
  socketGizmoGroup.visible = state.showSockets;
  e.currentTarget.classList.toggle("active", state.showSockets);
  sendRemotePatch({ showSockets: state.showSockets });
});
document.getElementById("btn-spin").addEventListener("click", (e) => {
  state.spinWheels = !state.spinWheels;
  e.currentTarget.classList.toggle("active", state.spinWheels);
  sendRemotePatch({ spinWheels: state.spinWheels });
});
document.getElementById("btn-turntable").addEventListener("click", (e) => {
  state.turntable = !state.turntable;
  e.currentTarget.classList.toggle("active", state.turntable);
  sendRemotePatch({ turntable: state.turntable });
});
document.getElementById("btn-wire").addEventListener("click", (e) => {
  state.wireframe = !state.wireframe;
  for (const m of state.allMaterials) m.wireframe = state.wireframe;
  e.currentTarget.classList.toggle("active", state.wireframe);
  sendRemotePatch({ wireframe: state.wireframe });
});

// Camera Presets
function goToCameraPreset(camKey) {
  const preset = CAMERA_PRESETS[camKey];
  if (!preset) return;
  // Reset turntable yaw so Side Profile / Front Aero / Hero 3/4 always frames true!
  carRoot.rotation.y = 0;
  document.querySelectorAll("#cam-bar .cam-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.cam === camKey);
  });
  state.camTween = {
    startPos: camera.position.clone(),
    endPos: new THREE.Vector3(...preset.pos),
    startTarget: controls.target.clone(),
    endTarget: new THREE.Vector3(...preset.target),
    t: 0,
  };
}

document.querySelectorAll("#cam-bar .cam-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    goToCameraPreset(btn.dataset.cam);
    sendRemotePatch({ camera: btn.dataset.cam });
  });
});

// Export Updated Assembly JSON Contract
document.getElementById("btn-export").addEventListener("click", () => {
  if (!state.assembly) return;
  const out = structuredClone(state.assembly);
  out.livery = {
    name: "SARN Custom Configurator Spec",
    slots: {
      M_Livery_Primary: {
        instance: "MI_SARN_CustomPrimary",
        base_color: state.currentLivery.primary.toUpperCase(),
        metallic: Number(state.currentLivery.metal.toFixed(2)),
        roughness: Number(state.currentLivery.rough.toFixed(2)),
      },
      M_Livery_Accent: {
        instance: "MI_SARN_CustomAccent",
        base_color: state.currentLivery.accent.toUpperCase(),
        metallic: Number(Math.max(0.05, state.currentLivery.metal * 0.5).toFixed(2)),
        roughness: Number(state.currentLivery.rough.toFixed(2)),
      },
    },
  };
  const blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "ASM_SARN_F1_2026_custom.json";
  a.click();
  URL.revokeObjectURL(a.href);
});

/* ============================================================================
 * 6. Render Loop & Resize
 * ========================================================================== */
window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

let lastTime = performance.now();
let fpsAccum = 0;
let fpsFrames = 0;

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  // Smooth camera transition
  if (state.camTween) {
    state.camTween.t = Math.min(1, state.camTween.t + dt * 2.6);
    const ease = 1 - Math.pow(1 - state.camTween.t, 3);
    camera.position.lerpVectors(state.camTween.startPos, state.camTween.endPos, ease);
    controls.target.lerpVectors(state.camTween.startTarget, state.camTween.endTarget, ease);
    if (state.camTween.t >= 1) state.camTween = null;
  }

  if (state.turntable) {
    carRoot.rotation.y += dt * 0.35;
  }

  if (state.spinWheels) {
    state.wheelAngle += dt * 7.5;
    updateInstanceTransforms();
  }

  controls.update();
  renderer.render(scene, camera);

  // Live FPS counter
  fpsAccum += dt;
  fpsFrames++;
  if (fpsAccum >= 0.4) {
    document.getElementById("stat-fps").textContent = Math.round(fpsFrames / fpsAccum);
    fpsAccum = 0;
    fpsFrames = 0;
  }
}

/* ============================================================================
 * 7. Mobile Pit-Wall Remote WebSocket Sync & QR Pairing Modal
 * ========================================================================== */
let remoteWs = null;
let remoteReconnectTimer = null;
let remoteNetInfo = null;
let remoteNetMode = "public";

function sendRemotePatch(patch) {
  if (remoteWs && remoteWs.readyState === WebSocket.OPEN) {
    remoteWs.send(JSON.stringify({ type: "patch", patch }));
  }
}

function updateRemotePeerBadge(peers) {
  const count = peers?.remotes || 0;
  const pill = document.getElementById("btn-remote");
  const label = document.getElementById("remote-label");
  const modalPeers = document.getElementById("remote-modal-peers");
  if (pill) pill.classList.toggle("linked", count > 0);
  if (label) label.textContent = count > 0 ? `${count} Remote Linked` : "Pair Phone";
  if (modalPeers) modalPeers.textContent = `${count} remote${count === 1 ? "" : "s"} connected`;
}

function applyRemoteOrbit(dx = 0, dy = 0, dz = 0) {
  state.camTween = null;
  const offset = camera.position.clone().sub(controls.target);
  const sph = new THREE.Spherical().setFromVector3(offset);
  sph.theta += dx;
  sph.phi = Math.max(0.14, Math.min(Math.PI * 0.485, sph.phi + dy));
  sph.radius = Math.max(2.1, Math.min(18.0, sph.radius + dz));
  offset.setFromSpherical(sph);
  camera.position.copy(controls.target).add(offset);
  camera.lookAt(controls.target);
  controls.update();
}

function registerCustomKitButton(kit) {
  if (!kit || !kit.key) return;
  WRAP_SKIN_CONFIG[kit.key] = {
    metal: kit.metal ?? 0.52,
    rough: kit.rough ?? 0.21,
    visor: parseInt(String(kit.highlight_hex || "#de6e2c").replace("#", ""), 16) || 0xde6e2c,
    primary: kit.body_hex || "#146c5e",
    accent: kit.highlight_hex || "#d96b2c",
  };
  const grid = document.getElementById("wrap-skin-grid");
  if (!grid || grid.querySelector(`button[data-skin="${kit.key}"]`)) return;
  const btn = document.createElement("button");
  btn.className = "preset-btn";
  btn.dataset.skin = kit.key;
  btn.innerHTML = `
    <span class="swatch-pair"><span style="background:${kit.body_hex}"></span><span style="background:${kit.highlight_hex}"></span></span>
    <span>${kit.label || kit.key} (Custom)</span>
  `;
  btn.addEventListener("click", () => {
    document.querySelectorAll("#wrap-skin-grid button").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    applyWrapSkin(kit.key, true)
      .then(() => sendRemotePatch({ spec: "concept", wrapSkin: kit.key, metal: state.currentLivery.metal, rough: state.currentLivery.rough }))
      .catch((err) => console.error("Wrap switch failed:", err));
  });
  grid.appendChild(btn);
}

async function applyRemotePatch(patch) {
  if (!patch || typeof patch !== "object") return;

  if (patch.customKit) {
    registerCustomKitButton(patch.customKit);
  }

  if ("spec" in patch && patch.spec !== state.activeSpec) {
    document.querySelectorAll("#spec-seg button").forEach((b) => {
      b.classList.toggle("active", b.dataset.spec === patch.spec);
    });
    if ("wrapSkin" in patch) state.activeWrapSkin = patch.wrapSkin;
    await loadAssembly(patch.spec);
    if (patch.customKit && state.activeSpec === "concept") {
      await applyWrapSkin(patch.customKit.key, true);
    }
  } else if ("wrapSkin" in patch && (patch.wrapSkin !== state.activeWrapSkin || patch.customKit)) {
    document.querySelectorAll("#wrap-skin-grid button").forEach((b) => {
      b.classList.toggle("active", b.dataset.skin === patch.wrapSkin);
    });
    await applyWrapSkin(patch.wrapSkin, !!patch.customKit);
  }

  if ("camera" in patch) {
    goToCameraPreset(patch.camera);
  }

  if ("lod" in patch) {
    state.activeLod = Number(patch.lod);
    document.querySelectorAll("#lod-seg button").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.lod) === state.activeLod);
    });
    applyLodAndVisibility();
  }

  if ("explode" in patch) {
    state.explode = Number(patch.explode);
    document.getElementById("slider-explode").value = state.explode;
    document.getElementById("val-explode").textContent = `${Math.round(state.explode * 100)}%`;
    updateInstanceTransforms();
  }

  let matChanged = false;
  if ("primary" in patch && typeof patch.primary === "string") {
    state.currentLivery.primary = patch.primary;
    document.getElementById("color-primary").value = patch.primary;
    matChanged = true;
  }
  if ("accent" in patch && typeof patch.accent === "string") {
    state.currentLivery.accent = patch.accent;
    document.getElementById("color-accent").value = patch.accent;
    matChanged = true;
  }
  if ("metal" in patch) {
    state.currentLivery.metal = Number(patch.metal);
    document.getElementById("slider-metal").value = state.currentLivery.metal;
    document.getElementById("val-metal").textContent = state.currentLivery.metal.toFixed(2);
    matChanged = true;
  }
  if ("rough" in patch) {
    state.currentLivery.rough = Number(patch.rough);
    document.getElementById("slider-rough").value = state.currentLivery.rough;
    document.getElementById("val-rough").textContent = state.currentLivery.rough.toFixed(2);
    matChanged = true;
  }
  if (matChanged) applyLiveryToMaterials();

  if ("showSockets" in patch) {
    state.showSockets = !!patch.showSockets;
    socketGizmoGroup.visible = state.showSockets;
    document.getElementById("btn-sockets").classList.toggle("active", state.showSockets);
  }
  if ("spinWheels" in patch) {
    state.spinWheels = !!patch.spinWheels;
    document.getElementById("btn-spin").classList.toggle("active", state.spinWheels);
  }
  if ("turntable" in patch) {
    state.turntable = !!patch.turntable;
    document.getElementById("btn-turntable").classList.toggle("active", state.turntable);
  }
  if ("wireframe" in patch) {
    state.wireframe = !!patch.wireframe;
    for (const m of state.allMaterials) m.wireframe = state.wireframe;
    document.getElementById("btn-wire").classList.toggle("active", state.wireframe);
  }
  if ("voice" in patch && patch.voice) {
    activeKokoroVoice = patch.voice;
    const sel = document.getElementById("copilot-voice-select");
    if (sel) sel.value = patch.voice;
  }
}

function connectRemoteHub() {
  if (remoteReconnectTimer) { clearTimeout(remoteReconnectTimer); remoteReconnectTimer = null; }
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${proto}//${location.host}/ws?role=viewer`);
  remoteWs = ws;
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === "hello") {
      updateRemotePeerBadge(msg.peers);
      for (const kit of (msg.customKits || [])) registerCustomKitButton(kit);
      if (msg.state?.voice) {
        activeKokoroVoice = msg.state.voice;
        const sel = document.getElementById("copilot-voice-select");
        if (sel) sel.value = msg.state.voice;
      }
    } else if (msg.type === "peers") {
      updateRemotePeerBadge(msg);
    } else if (msg.type === "orbit") {
      applyRemoteOrbit(msg.dx, msg.dy, msg.dz);
    } else if (msg.type === "patch") {
      applyRemotePatch(msg.patch).catch((e) => console.error("Remote patch error:", e));
    } else if (msg.type === "copilot_event") {
      renderCopilotEvent(msg, false);
    }
  };
  ws.onclose = () => {
    remoteReconnectTimer = setTimeout(connectRemoteHub, 1500);
  };
  ws.onerror = () => { try { ws.close(); } catch {} };
}

function refreshRemoteModalQR() {
  if (!remoteNetInfo) return;
  let url = remoteNetInfo.primaryUrl;
  if (remoteNetMode === "public" && remoteNetInfo.publicUrl) {
    url = remoteNetInfo.publicUrl;
  } else if (remoteNetMode === "tailscale" && remoteNetInfo.tailscaleUrl) {
    url = remoteNetInfo.tailscaleUrl;
  } else if (remoteNetMode === "lan" && remoteNetInfo.lanUrl) {
    url = remoteNetInfo.lanUrl;
  }
  document.getElementById("remote-url-input").value = url;
  document.getElementById("remote-open-link").href = url;
  document.getElementById("remote-qr-img").src = `/api/qr.svg?text=${encodeURIComponent(url)}`;
}

async function openRemoteModal() {
  const modal = document.getElementById("remote-modal");
  modal.classList.remove("hidden");
  remoteNetInfo = await fetch("/api/remote-info").then((r) => r.json());
  updateRemotePeerBadge(remoteNetInfo.peers);
  const pubBtn = document.querySelector('#remote-net-seg button[data-net="public"]');
  if (pubBtn) pubBtn.style.display = remoteNetInfo.publicUrl ? "" : "none";
  if (!remoteNetInfo.publicUrl && remoteNetMode === "public") remoteNetMode = "lan";
  const tsBtn = document.querySelector('#remote-net-seg button[data-net="tailscale"]');
  if (tsBtn) tsBtn.style.display = remoteNetInfo.tailscaleUrl ? "" : "none";
  document.querySelectorAll("#remote-net-seg button").forEach((b) => {
    b.classList.toggle("active", b.dataset.net === remoteNetMode);
  });
  refreshRemoteModalQR();
}

document.getElementById("btn-remote").addEventListener("click", () => {
  openRemoteModal().catch((e) => console.error("Remote modal error:", e));
});
document.getElementById("btn-remote-close").addEventListener("click", () => {
  document.getElementById("remote-modal").classList.add("hidden");
});
document.getElementById("remote-modal").addEventListener("click", (e) => {
  if (e.target.id === "remote-modal") e.currentTarget.classList.add("hidden");
});
document.querySelectorAll("#remote-net-seg button").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#remote-net-seg button").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    remoteNetMode = btn.dataset.net;
    refreshRemoteModalQR();
  });
});
document.getElementById("btn-copy-url").addEventListener("click", async () => {
  const val = document.getElementById("remote-url-input").value;
  try {
    await navigator.clipboard.writeText(val);
    document.getElementById("btn-copy-url").textContent = "Copied!";
    setTimeout(() => { document.getElementById("btn-copy-url").textContent = "Copy"; }, 1200);
  } catch {}
});

/* ============================================================================
 * 8. Apex State-Aware Voice & OTJ Co-Pilot Dock (Kokoro v1.0 Neural TTS)
 * ========================================================================== */
let copilotVoiceEnabled = true;
let activeKokoroVoice = "bm_george";
let speechRec = null;
let isListening = false;
const ttsPlayer = new Audio();
let activeAudioUrl = null;

function stopSpeaking() {
  try { ttsPlayer.pause(); ttsPlayer.currentTime = 0; } catch {}
  if (activeAudioUrl) { URL.revokeObjectURL(activeAudioUrl); activeAudioUrl = null; }
  if ("speechSynthesis" in window) try { window.speechSynthesis.cancel(); } catch {}
}

async function speakAloud(text) {
  if (!copilotVoiceEnabled || !text) return;
  stopSpeaking();
  try {
    const resp = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice: activeKokoroVoice, speed: 1.03 }),
    });
    if (resp.ok) {
      const blob = await resp.blob();
      activeAudioUrl = URL.createObjectURL(blob);
      ttsPlayer.src = activeAudioUrl;
      await ttsPlayer.play();
      return;
    }
  } catch (err) {
    console.warn("Kokoro TTS fallback:", err);
  }
  if ("speechSynthesis" in window) {
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.04;
      window.speechSynthesis.speak(u);
    } catch {}
  }
}

function renderCopilotEvent(ev, shouldSpeak = true) {
  const speechEl = document.getElementById("copilot-speech");
  const tipEl = document.getElementById("copilot-tip");
  const pillsEl = document.getElementById("copilot-pills");
  const memEl = document.getElementById("copilot-mem");

  if (speechEl && ev.speech) speechEl.textContent = ev.speech;
  if (tipEl) {
    tipEl.textContent = ev.otj_tip ? `OTJ: ${ev.otj_tip}` : "";
    tipEl.style.display = ev.otj_tip ? "" : "none";
  }
  if (pillsEl) {
    pillsEl.innerHTML = "";
    const acts = ev.actions_executed || ev.actions || [];
    for (const a of acts) {
      const span = document.createElement("span");
      span.className = "copilot-pill";
      const argStr = a.args ? Object.values(a.args).slice(0, 2).join(", ") : "";
      span.textContent = `⚡ ${a.tool}${argStr ? `(${argStr})` : ""}`;
      pillsEl.appendChild(span);
    }
  }
  if (memEl && ev.memory_stats) {
    memEl.textContent = `${ev.memory_stats.recipes_count} recipes · ${ev.memory_stats.lessons_count} lessons`;
  }
  if (shouldSpeak && ev.speech) speakAloud(ev.speech);
}

async function askCopilot(text) {
  const clean = String(text || "").trim();
  if (!clean) return;
  const speechEl = document.getElementById("copilot-speech");
  if (speechEl) speechEl.textContent = `Thinking on "${clean}"…`;
  try {
    const res = await fetch("/api/copilot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: clean, clientRole: "viewer" }),
    }).then((r) => r.json());
    if (res.ok) renderCopilotEvent(res, true);
  } catch (err) {
    if (speechEl) speechEl.textContent = `Co-pilot error: ${err.message}`;
  }
}

document.getElementById("copilot-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const inp = document.getElementById("copilot-input");
  const val = inp.value;
  inp.value = "";
  askCopilot(val);
});

document.querySelectorAll("#copilot-chips button").forEach((btn) => {
  btn.addEventListener("click", () => askCopilot(btn.dataset.prompt));
});

document.getElementById("btn-voice-out")?.addEventListener("click", (e) => {
  copilotVoiceEnabled = !copilotVoiceEnabled;
  e.currentTarget.classList.toggle("active", copilotVoiceEnabled);
  e.currentTarget.textContent = copilotVoiceEnabled ? "Kokoro ON" : "Muted";
  if (!copilotVoiceEnabled) stopSpeaking();
});

document.getElementById("copilot-voice-select")?.addEventListener("change", (e) => {
  activeKokoroVoice = e.target.value;
  sendRemotePatch({ voice: activeKokoroVoice });
});

document.getElementById("btn-test-voice")?.addEventListener("click", () => {
  const sel = document.getElementById("copilot-voice-select");
  const label = sel?.options[sel.selectedIndex]?.text || activeKokoroVoice;
  speakAloud(`Radio check loud and clear. Apex on the pit wall using ${label.split("·")[0].trim()}. Ready to build.`);
});

document.getElementById("btn-mic")?.addEventListener("click", () => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = document.getElementById("btn-mic");
  const speechEl = document.getElementById("copilot-speech");
  if (!SR) {
    if (speechEl) speechEl.textContent = "Browser SpeechRecognition unavailable here — open /remote in Chrome/Safari on your Mac or iPhone to use the mic!";
    return;
  }
  if (isListening && speechRec) {
    speechRec.stop();
    return;
  }
  speechRec = new SR();
  speechRec.lang = "en-US";
  speechRec.interimResults = false;
  speechRec.onstart = () => {
    isListening = true;
    btn.classList.add("listening");
    if (speechEl) speechEl.textContent = "Listening on mic… speak your command or OTJ question.";
  };
  speechRec.onresult = (ev) => {
    const transcript = ev.results?.[0]?.[0]?.transcript || "";
    if (transcript) askCopilot(transcript);
  };
  speechRec.onerror = (ev) => {
    if (speechEl) speechEl.textContent = `Mic note: ${ev.error}. Tip: open /remote on your Mac or iPhone for mic input.`;
  };
  speechRec.onend = () => {
    isListening = false;
    btn.classList.remove("listening");
  };
  speechRec.start();
});

// Hydrate memory badge on load
fetch("/api/copilot/memory")
  .then((r) => r.json())
  .then((m) => {
    const el = document.getElementById("copilot-mem");
    if (el && m.stats) el.textContent = `${m.stats.recipes_count} recipes · ${m.stats.lessons_count} lessons`;
  })
  .catch(() => {});

buildPresetsUI();
syncLiveryInputs();
connectRemoteHub();
loadAssembly().catch((err) => {
  console.error(err);
  document.getElementById("loading-detail").textContent = `ERROR: ${err.message}`;
});
requestAnimationFrame(animate);
