/**
 * MEMORI Orbital Observatory & Memory Lens
 * Persistent Multi-Route World Implementation
 *
 * Visual & Material Direction:
 * - Deep black space with optically clear smoky dark glass shell (radius ~2.3)
 * - Restrained thin champagne-metal equatorial rings tilted predominantly horizontal
 * - Dense fine particle strands along smooth elliptical orbits (thousands of tiny points)
 * - Sparse pinprick background stars (no giant blurry blobs)
 * - Dark starry core that recedes during aperture opening
 * - Small detailed procedural astronaut floating beneath the globe with umbilical tether
 *
 * Multi-Route Persistent Architecture:
 * - Persistent 3D world across all routes from body.dataset.page
 * - Desktop: Non-home routes composed in left 44% with content pane right 56%
 * - Mobile: Non-home routes composed within top 220px
 * - Dynamic route layouts:
 *   - home: Scroll-driven approach -> opening -> interior explore
 *   - memory-library: Interconnected constellation network
 *   - review-inbox: Paired focal proposal orbs
 *   - assistant-profiles: Streaming flow of authority nodes
 *   - activity-section: Outward logarithmic activity spiral
 *   - handoff-workspace: Sequential milestone path
 *   - recovery: Tightly closed protective shell
 *   - context-passport: Tight cohesive cluster
 *   - settings: Quiet concentric optical rings
 *   - signal-bridge: Gateway approach
 * - Safe explore camera distance (z ~4.8) keeping all nodes & labels in front and readable
 * - Accurate world position projection for HTML labels with screen and pane culling
 * - Reliable WebGL context loss handling, time-based damping, and clean resource disposal
 */

import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { createProceduralAstronaut } from "./orbital-astronaut.js";

interface WorkflowDestination {
  id: string;
  name: string;
  hash: string;
  color: number;
  basePos: THREE.Vector3;
}

const WORKFLOW_DESTINATIONS: WorkflowDestination[] = [
  {
    id: "dest-library",
    name: "Memory Library",
    hash: "#memory-library",
    color: 0xe2e8f0,
    basePos: new THREE.Vector3(-1.6, 0.65, 0.2),
  },
  {
    id: "dest-review",
    name: "Review Inbox",
    hash: "#review-inbox",
    color: 0xd1d5db,
    basePos: new THREE.Vector3(1.6, 0.65, 0.2),
  },
  {
    id: "dest-assistants",
    name: "Assistant Profiles",
    hash: "#assistant-profiles",
    color: 0x94a3b8,
    basePos: new THREE.Vector3(-1.2, -0.75, -0.1),
  },
  {
    id: "dest-activity",
    name: "Activity",
    hash: "#activity-section",
    color: 0xc4b5fd,
    basePos: new THREE.Vector3(1.2, -0.75, -0.1),
  },
];

interface ProjectedNode {
  element: HTMLButtonElement;
  mesh: THREE.Object3D;
  isMemoryRecord: boolean;
  memoryId?: string;
  hash?: string;
  labelWidth?: number;
  labelHeight?: number;
}

interface MemoryLensFieldSnapshot {
  mode: "owner-map" | "representative-page";
  total: number;
  loaded: number;
  knownTotal: number;
  truncated: boolean;
  clusters: Array<{ clusterId: string; label: string; count: number }>;
  byType: Record<string, number>;
}

export function initMemoryLens(): () => void {
  const stage = document.getElementById("memory-lens-stage");
  const canvas = document.getElementById(
    "memory-lens-canvas",
  ) as HTMLCanvasElement | null;
  const toggleBtn = document.getElementById(
    "lens-motion-toggle",
  ) as HTMLButtonElement | null;
  const stageStatus = document.getElementById("orbit-stage-status");
  const sceneInspectButton = document.getElementById(
    "route-scene-inspect",
  ) as HTMLButtonElement | null;
  const homeSection = document.getElementById("workspace-home");
  const homeHeadline = document.getElementById("home-headline");

  if (!stage || !canvas || !homeSection) {
    return () => {};
  }

  homeSection.dataset.journeyStage = "approach";

  let memoryFieldSnapshot: MemoryLensFieldSnapshot | null = null;

  const fallback = stage.querySelector<HTMLElement>(".lens-fallback");

  const showFallbackOnly = () => {
    canvas.style.display = "none";
    stage.dataset.webgl = "fallback";
    if (fallback) {
      fallback.style.display = "flex";
      fallback.style.opacity = "1";
    }
  };

  const showCanvas = () => {
    canvas.style.display = "block";
    stage.dataset.webgl = "ready";
    if (fallback) {
      fallback.style.display = "none";
    }
  };

  const checkReducedMotion = (): boolean => {
    return (
      document.documentElement.getAttribute("data-reduced-motion") === "true" ||
      (typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    );
  };

  const checkReducedTransparency = (): boolean => {
    return (
      document.documentElement.getAttribute("data-reduced-transparency") ===
        "true" ||
      (typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-transparency: reduce)").matches)
    );
  };

  const checkHighContrast = (): boolean => {
    return (
      document.documentElement.getAttribute("data-high-contrast") === "true" ||
      (typeof window.matchMedia === "function" &&
        window.matchMedia("(forced-colors: active)").matches)
    );
  };

  let renderer: THREE.WebGLRenderer | null = null;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    });
  } catch {
    renderer = null;
  }

  if (!renderer) {
    showFallbackOnly();
    if (toggleBtn) {
      toggleBtn.disabled = true;
      toggleBtn.setAttribute("aria-disabled", "true");
      toggleBtn.textContent = "Motion unavailable";
    }
    return () => {};
  }

  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const disposables: { dispose: () => void }[] = [];
  const trackGeom = <T extends THREE.BufferGeometry>(geom: T): T => {
    disposables.push(geom);
    return geom;
  };
  const trackMat = <T extends THREE.Material>(mat: T): T => {
    disposables.push(mat);
    return mat;
  };

  // Studio environment with low intensity to prevent white washout
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();
  const roomEnv = new RoomEnvironment();
  const envTexture = pmremGenerator.fromScene(roomEnv, 0.04).texture;
  disposables.push(roomEnv);
  disposables.push(envTexture);
  disposables.push(pmremGenerator);

  const scene = new THREE.Scene();
  scene.environment = envTexture;

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(0, 0, 10.5);

  // 1. Sparse Pinprick Starfield (240 tiny pinprick stars, no giant blurry blobs)
  const starCount = 240;
  const starPositions = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const radius = 24 + Math.random() * 32;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(Math.random() * 2 - 1);
    const idx = i * 3;
    starPositions[idx] = radius * Math.sin(phi) * Math.cos(theta);
    starPositions[idx + 1] = radius * Math.sin(phi) * Math.sin(theta);
    starPositions[idx + 2] = radius * Math.cos(phi);
  }
  const starGeom = trackGeom(new THREE.BufferGeometry());
  starGeom.setAttribute(
    "position",
    new THREE.BufferAttribute(starPositions, 3),
  );
  // Programmatic circular point sprite texture (smooth alpha, zero square pixels, no external asset)
  const circleSpriteTexture = (() => {
    const c = document.createElement("canvas");
    c.width = 32;
    c.height = 32;
    const ctx = c.getContext("2d");
    if (ctx) {
      const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
      g.addColorStop(0, "rgba(255, 255, 255, 1.0)");
      g.addColorStop(0.35, "rgba(255, 255, 255, 0.85)");
      g.addColorStop(0.7, "rgba(255, 255, 255, 0.25)");
      g.addColorStop(1, "rgba(255, 255, 255, 0.0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 32, 32);
    }
    const tex = new THREE.CanvasTexture(c);
    disposables.push(tex);
    return tex;
  })();

  const starMat = trackMat(
    new THREE.PointsMaterial({
      size: 0.038,
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.65,
      map: circleSpriteTexture,
      depthWrite: false,
    }),
  );
  const starPoints = new THREE.Points(starGeom, starMat);
  scene.add(starPoints);

  // 2. Observatory Master Group
  const observatoryGroup = new THREE.Group();
  observatoryGroup.name = "observatory-group";
  scene.add(observatoryGroup);

  // Controlled Fresnel ShaderMaterial for Optical Glass with separated thickness and luminous rim
  const smokyGlassMaterial = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uOpacity: { value: 1.0 },
      },
      vertexShader: `
        varying vec3 vWorldNormal;
        varying vec3 vWorldPosition;
        void main() {
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPos.xyz;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        varying vec3 vWorldNormal;
        varying vec3 vWorldPosition;
        void main() {
          vec3 n = normalize(vWorldNormal);
          vec3 v = normalize(cameraPosition - vWorldPosition);
          float ndotv = abs(dot(n, v));
          float rim = pow(1.0 - ndotv, 3.2);

          // Deep space base with luminous glass rim and subtle champagne warmth
          vec3 baseColor = vec3(0.02, 0.04, 0.07);
          vec3 rimColor = mix(vec3(0.85, 0.92, 0.98), vec3(0.98, 0.94, 0.88), rim * 0.42);

          // 2 narrow curved specular glints
          vec3 l1 = normalize(vec3(-0.55, 0.75, 0.45));
          vec3 h1 = normalize(l1 + v);
          float spec1 = pow(max(0.0, dot(n, h1)), 72.0) * 0.55 + pow(max(0.0, dot(n, h1)), 16.0) * 0.12;

          vec3 l2 = normalize(vec3(0.7, -0.4, 0.5));
          vec3 h2 = normalize(l2 + v);
          float spec2 = pow(max(0.0, dot(n, h2)), 48.0) * 0.3;

          vec3 highlightColor = vec3(0.99, 0.97, 0.92);
          vec3 finalColor = mix(baseColor, rimColor, rim) + highlightColor * (spec1 + spec2);

          // Clean transparent center (~0.012) and luminous edge (~0.38)
          float alpha = (mix(0.012, 0.38, rim) + (spec1 + spec2) * 0.45) * uOpacity;
          gl_FragColor = vec4(finalColor, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  // Smooth high-resolution globe (96x64)
  const globeGeom = trackGeom(new THREE.SphereGeometry(2.3, 96, 64));
  const globeMesh = new THREE.Mesh(globeGeom, smokyGlassMaterial);
  globeMesh.name = "globe-outer-mesh";
  observatoryGroup.add(globeMesh);

  // 2b. Transparent Inner Celestial Globe with Fine 3D Constellation (Replaces opaque dark core)
  const innerCelestialGroup = new THREE.Group();
  innerCelestialGroup.name = "inner-celestial-group";
  observatoryGroup.add(innerCelestialGroup);

  // Inner clear glass sphere (transparent Fresnel depth, radius 1.28)
  const innerGlassMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uOpacity: { value: 1.0 },
      },
      vertexShader: `
        varying vec3 vWorldNormal;
        varying vec3 vWorldPosition;
        void main() {
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPos.xyz;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        varying vec3 vWorldNormal;
        varying vec3 vWorldPosition;
        void main() {
          vec3 n = normalize(vWorldNormal);
          vec3 v = normalize(cameraPosition - vWorldPosition);
          float ndotv = abs(dot(n, v));
          float rim = pow(1.0 - ndotv, 3.0);

          vec3 rimColor = mix(vec3(0.75, 0.86, 0.96), vec3(0.98, 0.93, 0.84), rim * 0.4);
          vec3 l1 = normalize(vec3(-0.5, 0.8, 0.5));
          vec3 h1 = normalize(l1 + v);
          float spec = pow(max(0.0, dot(n, h1)), 56.0) * 0.35;

          vec3 col = rimColor * rim + vec3(1.0, 0.96, 0.9) * spec;
          float alpha = (mix(0.015, 0.28, rim) + spec * 0.28) * uOpacity;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const innerGlobeMesh = new THREE.Mesh(
    trackGeom(new THREE.SphereGeometry(1.28, 48, 36)),
    innerGlassMat,
  );
  innerCelestialGroup.add(innerGlobeMesh);

  // Armillary latitude and meridian coordinate rings (thin champagne-gold metal lines)
  const armillaryMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xdfcaa0,
      metalness: 0.85,
      roughness: 0.25,
      transparent: true,
      opacity: 0.35,
    }),
  );

  const equatorRing = new THREE.Mesh(
    trackGeom(new THREE.TorusGeometry(1.27, 0.007, 8, 64)),
    armillaryMat,
  );
  innerCelestialGroup.add(equatorRing);

  const meridianRing = new THREE.Mesh(
    trackGeom(new THREE.TorusGeometry(1.27, 0.007, 8, 64)),
    armillaryMat,
  );
  meridianRing.rotation.x = Math.PI * 0.5;
  innerCelestialGroup.add(meridianRing);

  const tropicRing = new THREE.Mesh(
    trackGeom(new THREE.TorusGeometry(1.18, 0.006, 8, 64)),
    armillaryMat,
  );
  tropicRing.position.y = 0.45;
  innerCelestialGroup.add(tropicRing);

  // Fine 3D Constellation: 52 star points and connecting lines inside the transparent celestial volume
  const constellationCount = 52;
  const constellPositions: THREE.Vector3[] = [];
  const constellPosArray = new Float32Array(constellationCount * 3);

  for (let i = 0; i < constellationCount; i++) {
    const yUnit = 1.0 - (2.0 * (i + 0.5)) / constellationCount;
    const radial = Math.sqrt(Math.max(0, 1.0 - yUnit * yUnit));
    const phi = i * 2.399963229728653;
    const r = 0.42 + (((i * 37) % 100) / 100) * 0.76; // bounded strictly inside 1.22
    const x = r * radial * Math.cos(phi);
    const y = r * yUnit;
    const z = r * radial * Math.sin(phi);
    constellPositions.push(new THREE.Vector3(x, y, z));
    const idx = i * 3;
    constellPosArray[idx] = x;
    constellPosArray[idx + 1] = y;
    constellPosArray[idx + 2] = z;
  }

  const constellGeom = trackGeom(new THREE.BufferGeometry());
  constellGeom.setAttribute(
    "position",
    new THREE.BufferAttribute(constellPosArray, 3),
  );
  const constellPointMat = trackMat(
    new THREE.PointsMaterial({
      size: 0.036,
      color: 0xfef9e7,
      transparent: true,
      opacity: 0.82,
      map: circleSpriteTexture,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const constellPoints = new THREE.Points(constellGeom, constellPointMat);
  innerCelestialGroup.add(constellPoints);

  // Connecting line segments between nearby constellation stars (quiet short local connections, max 2 per point)
  const constellLinePts: THREE.Vector3[] = [];
  const connectionCounts = new Uint8Array(constellationCount);
  const candidatePairs: { i: number; j: number; d: number }[] = [];

  for (let i = 0; i < constellationCount; i++) {
    for (let j = i + 1; j < constellationCount; j++) {
      const p1 = constellPositions[i];
      const p2 = constellPositions[j];
      if (!p1 || !p2) continue;
      const d = p1.distanceTo(p2);
      if (d > 0.28 && d < 0.52) {
        candidatePairs.push({ i, j, d });
      }
    }
  }

  candidatePairs.sort((a, b) => a.d - b.d);
  for (const pair of candidatePairs) {
    const c1 = connectionCounts[pair.i];
    const c2 = connectionCounts[pair.j];
    if (c1 !== undefined && c2 !== undefined && c1 < 2 && c2 < 2) {
      const p1 = constellPositions[pair.i];
      const p2 = constellPositions[pair.j];
      if (p1 && p2) {
        constellLinePts.push(p1, p2);
        connectionCounts[pair.i] = c1 + 1;
        connectionCounts[pair.j] = c2 + 1;
      }
    }
  }

  const constellLineGeom = trackGeom(
    new THREE.BufferGeometry().setFromPoints(constellLinePts),
  );
  const constellLineMat = trackMat(
    new THREE.LineBasicMaterial({
      color: 0x9ec0dc,
      transparent: true,
      opacity: 0.2,
    }),
  );
  const constellLines = new THREE.LineSegments(
    constellLineGeom,
    constellLineMat,
  );
  innerCelestialGroup.add(constellLines);

  // Small central golden focal star
  const centerStarMat = trackMat(
    new THREE.MeshBasicMaterial({ color: 0xfff6d4 }),
  );
  const centerStar = new THREE.Mesh(
    trackGeom(new THREE.SphereGeometry(0.065, 16, 12)),
    centerStarMat,
  );
  innerCelestialGroup.add(centerStar);

  // 3. SIX Solid-ish Glass Shell Petals (Inner/Outer surfaces + True Boundary Rims)
  const petalCount = 6;
  const petalPivots: THREE.Group[] = [];
  const petalPhiLength = ((Math.PI * 2) / petalCount) * 0.91;
  const petalThetaStart = 0.26;
  const petalThetaLength = Math.PI - 0.52;

  // Smooth 48x36 petals
  const petalOuterGeom = trackGeom(
    new THREE.SphereGeometry(
      2.32,
      48,
      36,
      0,
      petalPhiLength,
      petalThetaStart,
      petalThetaLength,
    ),
  );
  const petalInnerGeom = trackGeom(
    new THREE.SphereGeometry(
      2.26,
      48,
      36,
      0,
      petalPhiLength,
      petalThetaStart,
      petalThetaLength,
    ),
  );

  // True edge curves following SphereGeometry phi/theta boundaries
  const createPetalBoundaryCurve = (
    r: number,
    phiLen: number,
    thStart: number,
    thLen: number,
  ): THREE.BufferGeometry => {
    const pts: THREE.Vector3[] = [];
    const arcSteps = 24;
    const edgeSteps = 16;
    const thEnd = thStart + thLen;

    // Top arc (theta = thStart, phi: 0 -> phiLen)
    for (let i = 0; i <= arcSteps; i++) {
      const phi = (i / arcSteps) * phiLen;
      pts.push(
        new THREE.Vector3(
          -r * Math.cos(phi) * Math.sin(thStart),
          r * Math.cos(thStart),
          r * Math.sin(thStart) * Math.sin(phi),
        ),
      );
    }
    // Right edge (phi = phiLen, theta: thStart -> thEnd)
    for (let i = 1; i <= edgeSteps; i++) {
      const th = thStart + (i / edgeSteps) * (thEnd - thStart);
      pts.push(
        new THREE.Vector3(
          -r * Math.cos(phiLen) * Math.sin(th),
          r * Math.cos(th),
          r * Math.sin(th) * Math.sin(phiLen),
        ),
      );
    }
    // Bottom arc (theta = thEnd, phi: phiLen -> 0)
    for (let i = 1; i <= arcSteps; i++) {
      const phi = phiLen * (1.0 - i / arcSteps);
      pts.push(
        new THREE.Vector3(
          -r * Math.cos(phi) * Math.sin(thEnd),
          r * Math.cos(thEnd),
          r * Math.sin(thEnd) * Math.sin(phi),
        ),
      );
    }
    // Left edge (phi = 0, theta: thEnd -> thStart)
    for (let i = 1; i < edgeSteps; i++) {
      const th = thEnd - (i / edgeSteps) * (thEnd - thStart);
      pts.push(new THREE.Vector3(-r * Math.sin(th), r * Math.cos(th), 0));
    }
    return trackGeom(new THREE.BufferGeometry().setFromPoints(pts));
  };

  const petalBoundaryGeom = createPetalBoundaryCurve(
    2.32,
    petalPhiLength,
    petalThetaStart,
    petalThetaLength,
  );
  const boundaryRimMat = trackMat(
    new THREE.LineBasicMaterial({
      color: 0xc8d8e8,
      transparent: true,
      opacity: 0.65,
    }),
  );

  for (let i = 0; i < petalCount; i++) {
    const pivot = new THREE.Group();
    const baseAngle = i * ((Math.PI * 2) / petalCount);
    pivot.rotation.y = baseAngle;

    const petalMeshGroup = new THREE.Group();
    petalMeshGroup.name = `petal-mesh-${i}`;

    const outerMesh = new THREE.Mesh(petalOuterGeom, smokyGlassMaterial);
    const innerMesh = new THREE.Mesh(petalInnerGeom, smokyGlassMaterial);
    petalMeshGroup.add(outerMesh);
    petalMeshGroup.add(innerMesh);

    // Fine boundary line following actual petal contour with crisp glass definition
    const rimLine = new THREE.LineLoop(petalBoundaryGeom, boundaryRimMat);
    petalMeshGroup.add(rimLine);

    pivot.add(petalMeshGroup);
    observatoryGroup.add(pivot);
    petalPivots.push(pivot);
  }

  // 4. Thin Restrained Champagne-Metal Equatorial Rings (inclined gracefully downward towards astronaut)
  const champagneRingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xdfcaa0,
      roughness: 0.2,
      metalness: 0.9,
      envMapIntensity: 0.35,
    }),
  );

  const ringGroup = new THREE.Group();
  ringGroup.name = "equatorial-ring-group";
  // Inclined gracefully: near side dips down toward astronaut in lower-left, clear of headline
  ringGroup.rotation.set(0.96, 0.22, -0.32);

  const primaryRingGeom = trackGeom(
    new THREE.TorusGeometry(2.62, 0.018, 16, 80),
  );
  const primaryRing = new THREE.Mesh(primaryRingGeom, champagneRingMat);
  ringGroup.add(primaryRing);

  const secondaryRingGeom = trackGeom(
    new THREE.TorusGeometry(2.86, 0.01, 12, 80),
  );
  const secondaryRing = new THREE.Mesh(secondaryRingGeom, champagneRingMat);
  ringGroup.add(secondaryRing);

  observatoryGroup.add(ringGroup);

  // 5. Dense Fine POINT Strands Along Smooth Ellipse Paths (Tightened to keep clear of hero copy)
  const strandGroup = new THREE.Group();
  strandGroup.name = "orbital-particle-strands";
  ringGroup.add(strandGroup);

  const strandPointMat = trackMat(
    new THREE.PointsMaterial({
      size: 0.032,
      color: 0xe5eaf2,
      transparent: true,
      opacity: 0.68,
      map: circleSpriteTexture,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );

  // Disciplined track radii (max 2.92 instead of 3.45 to prevent crossing text on intermediate viewports)
  const ellipseTracks = [
    { a: 2.52, b: 2.32, points: 550, tilt: 0.02 },
    { a: 2.66, b: 2.44, points: 650, tilt: -0.02 },
    { a: 2.8, b: 2.56, points: 600, tilt: 0.03 },
    { a: 2.92, b: 2.68, points: 700, tilt: -0.02 },
  ];

  for (let k = 0; k < ellipseTracks.length; k++) {
    const track = ellipseTracks[k];
    if (!track) continue;
    const ptArray = new Float32Array(track.points * 3);
    for (let p = 0; p < track.points; p++) {
      const theta = (p / track.points) * Math.PI * 2;
      const jitterA = (Math.random() - 0.5) * 0.02;
      const jitterB = (Math.random() - 0.5) * 0.02;
      const idx = p * 3;
      ptArray[idx] = Math.cos(theta) * (track.a + jitterA);
      ptArray[idx + 1] = Math.sin(theta) * (track.b + jitterB);
      ptArray[idx + 2] =
        Math.sin(theta * 3) * track.tilt + (Math.random() - 0.5) * 0.012;
    }
    const tGeom = trackGeom(new THREE.BufferGeometry());
    tGeom.setAttribute("position", new THREE.BufferAttribute(ptArray, 3));
    const tPoints = new THREE.Points(tGeom, strandPointMat);
    strandGroup.add(tPoints);
  }

  // 6. Astronaut Wrap Group (coordinating astronaut helper beneath globe)
  const astronaut = createProceduralAstronaut();
  const astronautWrap = new THREE.Group();
  astronautWrap.name = "astronaut-wrap";
  astronautWrap.add(astronaut.group);
  astronautWrap.add(astronaut.tetherLine);
  scene.add(astronautWrap);
  disposables.push(astronaut);

  // 7. Interior Neutral Silver/Ivory Clear Nodes & Fine Connections
  const interiorGroup = new THREE.Group();
  interiorGroup.name = "interior-group";
  observatoryGroup.add(interiorGroup);

  // Transparent smoky glass nodes (no opaque white marbles) with tiny ivory nucleus
  const nodeOrbMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x161d25,
      transmission: 0.97,
      envMapIntensity: 0.1,
      metalness: 0.12,
      roughness: 0.03,
      opacity: 0.48,
      transparent: true,
      depthWrite: false,
    }),
  );

  const nodeNucleusMat = trackMat(
    new THREE.MeshBasicMaterial({ color: 0xfef3c7 }),
  );

  const nodeGeom = trackGeom(new THREE.SphereGeometry(0.18, 20, 16));
  const nucleusGeom = trackGeom(new THREE.SphereGeometry(0.05, 12, 12));

  // ~260 discrete tiny ivory points distributed inside volume (radius < 2.1)
  const volumePointCount = 260;
  const volPositions = new Float32Array(volumePointCount * 3);
  for (let i = 0; i < volumePointCount; i++) {
    const yUnit = 1.0 - (2.0 * (i + 0.5)) / volumePointCount;
    const radial = Math.sqrt(Math.max(0, 1.0 - yUnit * yUnit));
    const phi = i * 2.399963229728653;
    const r = 0.35 + (((i * 47) % 100) / 100) * 1.65; // radius < 2.05
    const idx = i * 3;
    volPositions[idx] = r * radial * Math.cos(phi);
    volPositions[idx + 1] = r * yUnit;
    volPositions[idx + 2] = r * radial * Math.sin(phi);
  }
  const volGeom = trackGeom(new THREE.BufferGeometry());
  volGeom.setAttribute("position", new THREE.BufferAttribute(volPositions, 3));
  const volMat = trackMat(
    new THREE.PointsMaterial({
      size: 0.028,
      color: 0xfef3c7,
      transparent: true,
      opacity: 0.42,
      map: circleSpriteTexture,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const volPoints = new THREE.Points(volGeom, volMat);
  interiorGroup.add(volPoints);

  const nodePivots: {
    mesh: THREE.Mesh;
    dest: WorkflowDestination;
    basePos: THREE.Vector3;
    targetPos: THREE.Vector3;
    currentPos: THREE.Vector3;
    velocity: THREE.Vector3;
  }[] = [];

  for (const dest of WORKFLOW_DESTINATIONS) {
    const orb = new THREE.Mesh(nodeGeom, nodeOrbMat);
    const nucleus = new THREE.Mesh(nucleusGeom, nodeNucleusMat);
    orb.add(nucleus);
    orb.position.copy(dest.basePos);
    orb.userData = { id: dest.id, name: dest.name, hash: dest.hash };
    interiorGroup.add(orb);

    nodePivots.push({
      mesh: orb,
      dest,
      basePos: dest.basePos.clone(),
      targetPos: dest.basePos.clone(),
      currentPos: dest.basePos.clone(),
      velocity: new THREE.Vector3(),
    });
  }

  // Delicate Fine Curved Connecting Threads (32-segment gentle arcs)
  const ARC_SEGMENTS = 32;
  const threadPairs: [number, number][] = [
    [0, 1],
    [1, 3],
    [3, 2],
    [2, 0],
    [0, 3],
  ];
  const threadLines: THREE.Line[] = [];
  const threadLineMat = trackMat(
    new THREE.LineBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.35,
    }),
  );

  for (const _ of threadPairs) {
    const tGeom = trackGeom(new THREE.BufferGeometry());
    tGeom.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array((ARC_SEGMENTS + 1) * 3), 3),
    );
    const line = new THREE.Line(tGeom, threadLineMat);
    line.frustumCulled = false;
    interiorGroup.add(line);
    threadLines.push(line);
  }

  // Dynamic Loaded Memory Record Spheres (read from #memory-list .memory-row ONLY)
  interface MemoryRecordNode {
    id: string;
    title: string;
    mesh: THREE.Mesh;
    basePos: THREE.Vector3;
    targetPos: THREE.Vector3;
    currentPos: THREE.Vector3;
    velocity: THREE.Vector3;
  }
  let memoryRecordNodes: MemoryRecordNode[] = [];
  const memoryOrbGeom = trackGeom(new THREE.SphereGeometry(0.13, 16, 12));
  const memoryDensityGeom = trackGeom(new THREE.BufferGeometry());
  const memoryDensityMat = trackMat(
    new THREE.PointsMaterial({
      color: 0xd9c8aa,
      size: 0.045,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    }),
  );
  let memoryDensityPoints: THREE.Points | null = null;

  const projectedNodeElements: ProjectedNode[] = [];

  const onMemoryMap = (event: Event) => {
    const detail = (event as CustomEvent<MemoryLensFieldSnapshot | null>)
      .detail;
    if (detail === null) {
      memoryFieldSnapshot = null;
      updateMemoryRecordNodes();
      return;
    }
    if (
      !detail ||
      (detail.mode !== "owner-map" && detail.mode !== "representative-page") ||
      !Number.isSafeInteger(detail.total) ||
      detail.total < 0 ||
      !Number.isSafeInteger(detail.loaded) ||
      detail.loaded < 0 ||
      !Number.isSafeInteger(detail.knownTotal) ||
      detail.knownTotal < 0 ||
      !Array.isArray(detail.clusters)
    ) {
      return;
    }
    memoryFieldSnapshot = {
      mode: detail.mode,
      total: Math.min(detail.total, 10_000_000),
      loaded: Math.min(detail.loaded, 10_000_000),
      knownTotal: Math.min(detail.knownTotal, 10_000_000),
      truncated: detail.truncated === true,
      clusters: detail.clusters
        .filter(
          (cluster) =>
            cluster &&
            typeof cluster.clusterId === "string" &&
            typeof cluster.label === "string" &&
            Number.isSafeInteger(cluster.count) &&
            cluster.count >= 0,
        )
        .slice(0, 128),
      byType: detail.byType ?? {},
    };
    updateMemoryRecordNodes();
  };
  window.addEventListener("memori-memory-map", onMemoryMap);

  const measureProjectedLabels = () => {
    const labelContainer = document.getElementById("orbit-node-labels");
    if (!labelContainer) return;
    const previousContainerDisplay = labelContainer.style.display;
    labelContainer.style.display = "block";
    for (const pNode of projectedNodeElements) {
      const previousDisplay = pNode.element.style.display;
      pNode.element.style.display = "flex";
      pNode.element.style.maxWidth = "120px";
      pNode.element.style.whiteSpace = "normal";
      pNode.element.style.lineHeight = "1.3";
      pNode.element.style.textTransform = "none";
      const rect = pNode.element.getBoundingClientRect();
      pNode.labelWidth = rect.width || 60;
      pNode.labelHeight = rect.height || 24;
      pNode.element.style.display = previousDisplay;
    }
    labelContainer.style.display = previousContainerDisplay;
  };

  const checkIsLocked = (): boolean => {
    const ownerForm = document.getElementById("owner-form");
    if (ownerForm && ownerForm.dataset.sessionState === "locked") return true;
    const memoryNav = document.getElementById("memory-nav");
    if (memoryNav && memoryNav.classList.contains("nav-locked")) return true;
    return false;
  };

  const updateMemoryRecordNodes = () => {
    const isLocked = checkIsLocked();
    const memoryList = document.getElementById("memory-list");
    homeSection.dataset.memoryFieldState = isLocked
      ? "locked"
      : memoryList === null
        ? "unavailable"
        : "available";

    // Remove old memory record meshes
    for (const rec of memoryRecordNodes) {
      interiorGroup.remove(rec.mesh);
    }
    memoryRecordNodes = [];
    if (memoryDensityPoints) {
      interiorGroup.remove(memoryDensityPoints);
      memoryDensityPoints = null;
    }

    // Rebuild label buttons
    const labelContainer = document.getElementById("orbit-node-labels");
    if (labelContainer) {
      labelContainer.replaceChildren();
    }
    projectedNodeElements.length = 0;

    // Workflow destination buttons
    if (labelContainer) {
      for (const np of nodePivots) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "orbit-node-btn orbit-dest-btn";
        btn.textContent = np.dest.name;
        btn.setAttribute("aria-label", `Go to ${np.dest.name}`);
        btn.dataset.targetHash = np.dest.hash;
        btn.addEventListener("click", () => {
          window.location.hash = np.dest.hash;
        });
        labelContainer.appendChild(btn);

        projectedNodeElements.push({
          element: btn,
          mesh: np.mesh,
          isMemoryRecord: false,
          hash: np.dest.hash,
        });
      }
    }

    if (isLocked || !memoryList) {
      const lockedStatus = document.getElementById("orbit-cluster-status");
      if (lockedStatus) {
        lockedStatus.textContent = isLocked
          ? "Memory field locked · unlock to reveal aggregate density"
          : "Memory field unavailable · reconnect to inspect aggregate density";
      }
      measureProjectedLabels();
      return;
    }

    const rows = memoryList.querySelectorAll<HTMLButtonElement>(
      ".memory-row[data-memory-id]",
    );
    const interactiveLimit = Math.min(rows.length, 24);
    const field = memoryFieldSnapshot;
    const clusters =
      field?.clusters.filter((cluster) => cluster.count > 0) ?? [];
    const clusterEntries =
      clusters.length > 0
        ? clusters
        : [
            {
              clusterId: "representative-field",
              label: "Memory field",
              count: Math.max(field?.total ?? rows.length, rows.length),
            },
          ];
    const representedTotal = Math.max(
      field?.total ?? rows.length,
      rows.length,
      1,
    );
    // Render a bounded field of aggregate particles. The count grows with the
    // vault, while interactive leaf meshes remain capped at 24 records.
    const densityCount = Math.min(
      420,
      Math.max(48, Math.round(Math.sqrt(representedTotal) * 10), rows.length),
    );
    const densityPositions = new Float32Array(densityCount * 3);
    let clusterCursor = 0;
    let clusterBudget = clusterEntries[0]?.count ?? representedTotal;
    for (let r = 0; r < densityCount; r++) {
      while (clusterCursor < clusterEntries.length - 1 && clusterBudget <= 0) {
        clusterCursor += 1;
        clusterBudget = clusterEntries[clusterCursor]?.count ?? 1;
      }
      const clusterIndex = clusterCursor;
      clusterBudget -= representedTotal / densityCount;
      const cluster = clusterEntries[clusterIndex] ?? clusterEntries[0]!;
      const clusterAngle = clusterIndex * 2.399963229728653 + 0.4;
      const clusterRadius = 0.72 + (clusterIndex % 5) * 0.16;
      const centerX = Math.cos(clusterAngle) * clusterRadius;
      const centerY = ((clusterIndex % 3) - 1) * 0.32;
      const centerZ = Math.sin(clusterAngle) * clusterRadius * 0.38;
      const localAngle = r * 2.399963229728653 + cluster.label.length * 0.03;
      const localRadius = 0.12 + ((r * 17) % 23) / 58;
      densityPositions[r * 3] = centerX + Math.cos(localAngle) * localRadius;
      densityPositions[r * 3 + 1] =
        centerY + Math.sin(localAngle * 1.7) * localRadius * 0.72;
      densityPositions[r * 3 + 2] =
        centerZ + Math.sin(localAngle) * localRadius * 0.42;
    }
    memoryDensityGeom.setAttribute(
      "position",
      new THREE.BufferAttribute(densityPositions, 3),
    );
    memoryDensityPoints = new THREE.Points(memoryDensityGeom, memoryDensityMat);
    memoryDensityPoints.name = "memory-field-density";
    memoryDensityPoints.frustumCulled = false;
    interiorGroup.add(memoryDensityPoints);

    const clusterStatus =
      document.getElementById("orbit-cluster-status") ??
      document.createElement("div");
    clusterStatus.id = "orbit-cluster-status";
    clusterStatus.className = "orbit-cluster-status";
    clusterStatus.setAttribute("role", "status");
    clusterStatus.setAttribute("aria-live", "polite");
    clusterStatus.textContent =
      field?.mode === "owner-map"
        ? `${field.total} memories · ${clusterEntries.length} memory constellations · ${interactiveLimit} detail points`
        : `${rows.length} of ${field?.knownTotal ?? rows.length} records · representative field · ${interactiveLimit} detail points`;
    if (!clusterStatus.parentElement) stage.appendChild(clusterStatus);

    for (let r = 0; r < interactiveLimit; r++) {
      const row = rows[r];
      if (!row) continue;
      const memId = row.dataset.memoryId || "";
      const titleEl = row.querySelector(".memory-row-title");
      const title = titleEl?.textContent?.trim() || "Memory Record";

      const angle = r * 2.399963229728653 + 0.35;
      const clusterIndex = r % clusterEntries.length;
      const clusterAngle = clusterIndex * 2.399963229728653 + 0.4;
      const clusterRadius = 0.72 + (clusterIndex % 5) * 0.16;
      const dist = 1.18 + ((r * 7) % 9) * 0.055;
      const pos = new THREE.Vector3(
        Math.cos(clusterAngle) * clusterRadius + Math.cos(angle) * dist * 0.12,
        (r % 2 === 0 ? 0.35 : -0.35) + Math.sin(angle * 2) * 0.18,
        Math.sin(clusterAngle) * clusterRadius * 0.38 +
          Math.sin(angle) * dist * 0.08,
      );

      const mMesh = new THREE.Mesh(memoryOrbGeom, nodeOrbMat);
      const mNucleus = new THREE.Mesh(nucleusGeom, nodeNucleusMat);
      mMesh.add(mNucleus);
      mMesh.position.copy(pos);
      mMesh.userData = { memoryId: memId, title };
      interiorGroup.add(mMesh);

      memoryRecordNodes.push({
        id: memId,
        title,
        mesh: mMesh,
        basePos: pos.clone(),
        targetPos: pos.clone(),
        currentPos: pos.clone(),
        velocity: new THREE.Vector3(),
      });

      if (labelContainer) {
        const memBtn = document.createElement("button");
        memBtn.type = "button";
        memBtn.className = "orbit-node-btn orbit-record-btn";
        memBtn.textContent = title;
        memBtn.setAttribute("aria-label", `Open record: ${title}`);
        memBtn.dataset.memoryId = memId;
        memBtn.addEventListener("click", () => {
          window.location.hash = "#memory-library";
          let targetRow: HTMLButtonElement | null = null;
          const liveRows = document.querySelectorAll<HTMLButtonElement>(
            "#memory-list .memory-row",
          );
          for (let i = 0; i < liveRows.length; i++) {
            const lr = liveRows[i];
            if (lr && lr.dataset.memoryId === memId) {
              targetRow = lr;
              break;
            }
          }
          if (!targetRow && typeof CSS !== "undefined" && CSS.escape) {
            targetRow = document.querySelector<HTMLButtonElement>(
              `#memory-list .memory-row[data-memory-id="${CSS.escape(memId)}"]`,
            );
          }
          if (targetRow) {
            targetRow.click();
          }
        });
        labelContainer.appendChild(memBtn);

        projectedNodeElements.push({
          element: memBtn,
          mesh: mMesh,
          isMemoryRecord: true,
          memoryId: memId,
        });
      }
    }
    measureProjectedLabels();
  };

  updateMemoryRecordNodes();

  const memoryListEl = document.getElementById("memory-list");
  let memoryListObserver: MutationObserver | null = null;
  if (memoryListEl) {
    memoryListObserver = new MutationObserver(() => {
      updateMemoryRecordNodes();
    });
    memoryListObserver.observe(memoryListEl, {
      childList: true,
      subtree: true,
    });
  }

  // --- Route-Specific Decorative Sculptures ---
  // Route shells are optical instruments, not dark filled bubbles. Their clear
  // body lets the filaments and facet lattice read through while the existing
  // silver rings carry the crisp edge highlight.
  const sculptureGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xaec7da,
      transmission: 0.96,
      thickness: 0.28,
      ior: 1.45,
      roughness: 0.07,
      metalness: 0,
      envMapIntensity: 0.42,
      emissive: 0x10202d,
      emissiveIntensity: 0.34,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      opacity: 0.42,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const silverRingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe4ebf2,
      metalness: 0.9,
      roughness: 0.15,
      envMapIntensity: 0.72,
      emissive: 0x152333,
      emissiveIntensity: 0.26,
      transparent: true,
      opacity: 0.88,
    }),
  );

  const pearlMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfff4dc,
      roughness: 0.24,
      metalness: 0.35,
      emissive: 0x55411f,
      emissiveIntensity: 0.52,
      transparent: true,
      opacity: 0.92,
    }),
  );
  const instrumentMetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe5bd76,
      metalness: 0.78,
      roughness: 0.19,
      emissive: 0x5c3d15,
      emissiveIntensity: 0.36,
      transparent: true,
      opacity: 0.76,
    }),
  );

  const trailLineMat = trackMat(
    new THREE.LineBasicMaterial({
      color: 0x9ddbd0,
      transparent: true,
      opacity: 0.58,
    }),
  );

  const sculptureNucleusGeom = trackGeom(
    new THREE.SphereGeometry(0.045, 12, 12),
  );
  const pearlGeom = trackGeom(new THREE.SphereGeometry(0.058, 16, 12));
  const facetGeom = trackGeom(new THREE.IcosahedronGeometry(0.22, 1));
  const facetWireGeom = trackGeom(new THREE.WireframeGeometry(facetGeom));
  const filamentMat = trackMat(
    new THREE.LineBasicMaterial({
      color: 0xf3d7a6,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    }),
  );
  const dimFilamentMat = trackMat(
    new THREE.LineBasicMaterial({
      color: 0x668394,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    }),
  );
  const facetMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x426b7d,
      transmission: 0.9,
      roughness: 0.09,
      metalness: 0.22,
      envMapIntensity: 0.38,
      emissive: 0x12333c,
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    }),
  );
  const apertureMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xd9c8aa,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  const routePointMat = trackMat(
    new THREE.PointsMaterial({
      color: 0xc9f4e8,
      size: 0.048,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.86,
      map: circleSpriteTexture,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const routeGlowMat = trackMat(
    new THREE.SpriteMaterial({
      color: 0x8fcfc1,
      map: circleSpriteTexture,
      transparent: true,
      opacity: 0.46,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const addRouteGlow = (
    parent: THREE.Object3D,
    position: THREE.Vector3,
    scale: number,
  ) => {
    const glow = new THREE.Sprite(routeGlowMat);
    glow.position.copy(position);
    glow.scale.setScalar(scale);
    parent.add(glow);
    return glow;
  };

  const routeSpins: Array<{
    object: THREE.Object3D;
    base: THREE.Euler;
    axis: "x" | "y" | "z";
    speed: number;
  }> = [];
  const routePulses: Array<{
    object: THREE.Object3D;
    phase: number;
    baseScale: THREE.Vector3;
  }> = [];
  const registerRouteSpin = (
    object: THREE.Object3D,
    axis: "x" | "y" | "z",
    speed: number,
  ) => {
    routeSpins.push({ object, base: object.rotation.clone(), axis, speed });
  };
  const registerRoutePulse = (object: THREE.Object3D, phase: number) => {
    routePulses.push({ object, phase, baseScale: object.scale.clone() });
  };
  const addCurve = (
    group: THREE.Group,
    curve: THREE.Curve<THREE.Vector3>,
    material: THREE.LineBasicMaterial,
    segments = 40,
  ) => {
    const line = new THREE.Line(
      trackGeom(
        new THREE.BufferGeometry().setFromPoints(curve.getPoints(segments)),
      ),
      material,
    );
    line.frustumCulled = false;
    group.add(line);
    return line;
  };
  const addDeterministicPoints = (
    group: THREE.Group,
    count: number,
    spread: THREE.Vector3,
    phase: number,
  ) => {
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const theta = i * 2.399963229728653 + phase;
      const band = ((i * 13) % 23) / 22 - 0.5;
      const radius = 0.62 + ((i * 7) % 17) / 28;
      positions[i * 3] = Math.cos(theta) * radius * spread.x;
      positions[i * 3 + 1] = band * spread.y + Math.sin(theta * 1.8) * 0.08;
      positions[i * 3 + 2] = Math.sin(theta) * radius * spread.z;
    }
    const points = new THREE.Points(
      trackGeom(
        new THREE.BufferGeometry().setAttribute(
          "position",
          new THREE.BufferAttribute(positions, 3),
        ),
      ),
      routePointMat,
    );
    points.frustumCulled = false;
    group.add(points);
    return points;
  };
  const addFacet = (
    group: THREE.Group,
    position: THREE.Vector3,
    scale: number,
    wire = true,
  ) => {
    const facet = new THREE.Group();
    facet.position.copy(position);
    facet.scale.setScalar(scale);
    facet.add(new THREE.Mesh(facetGeom, facetMat));
    if (wire) {
      facet.add(new THREE.LineSegments(facetWireGeom, silverRingMat));
    }
    group.add(facet);
    return facet;
  };

  const routeSculpturesGroup = new THREE.Group();
  routeSculpturesGroup.name = "route-sculptures-root";
  observatoryGroup.add(routeSculpturesGroup);

  // The Library gets a content-free atlas even before an owner session exists.
  // These strata are generic geometry, not representative records: real memory
  // nodes are still added only by updateMemoryRecordNodes after owner access.
  const libraryAtlasGroup = new THREE.Group();
  libraryAtlasGroup.name = "library-content-free-atlas";
  libraryAtlasGroup.visible = false;
  observatoryGroup.add(libraryAtlasGroup);
  const libraryStrataMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x4c7386,
      transmission: 0.92,
      thickness: 0.18,
      roughness: 0.1,
      metalness: 0.08,
      envMapIntensity: 0.34,
      emissive: 0x0c2932,
      emissiveIntensity: 0.32,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  for (let layer = 0; layer < 6; layer++) {
    const band = new THREE.Mesh(
      trackGeom(
        new THREE.SphereGeometry(
          1.62 - layer * 0.08,
          48,
          12,
          0,
          Math.PI * 2,
          0.3 + layer * 0.38,
          0.16 + (layer % 2) * 0.035,
        ),
      ),
      libraryStrataMat,
    );
    band.rotation.set(0.18 + layer * 0.07, -0.26 + layer * 0.13, layer * 0.11);
    libraryAtlasGroup.add(band);
    registerRouteSpin(band, layer % 2 === 0 ? "y" : "x", 0.008 + layer * 0.002);
  }
  const atlasPointCount = 136;
  const atlasPositions = new Float32Array(atlasPointCount * 3);
  for (let index = 0; index < atlasPointCount; index++) {
    const cluster = index % 4;
    const radius = 0.42 + (((index * 17) % 55) / 100);
    const angle = index * 2.399963229728653 + cluster * 0.42;
    const elevation = (((index * 29) % 100) / 100 - 0.5) * 1.6;
    const offsetX = [-0.6, 0.56, -0.2, 0.24][cluster] ?? 0;
    const offsetY = [-0.22, 0.18, 0.52, -0.48][cluster] ?? 0;
    const positionIndex = index * 3;
    atlasPositions[positionIndex] = offsetX + Math.cos(angle) * radius;
    atlasPositions[positionIndex + 1] = offsetY + Math.sin(angle) * radius * 0.56;
    atlasPositions[positionIndex + 2] = elevation * 0.34;
  }
  const atlasPointGeom = trackGeom(new THREE.BufferGeometry());
  atlasPointGeom.setAttribute(
    "position",
    new THREE.BufferAttribute(atlasPositions, 3),
  );
  const atlasPoints = new THREE.Points(atlasPointGeom, routePointMat);
  libraryAtlasGroup.add(atlasPoints);
  const atlasLinks: THREE.Vector3[] = [];
  for (let index = 0; index < 32; index++) {
    const from = (index * 4) % atlasPointCount;
    const to = (from + 19 + (index % 3) * 7) % atlasPointCount;
    atlasLinks.push(
      new THREE.Vector3(
        atlasPositions[from * 3] ?? 0,
        atlasPositions[from * 3 + 1] ?? 0,
        atlasPositions[from * 3 + 2] ?? 0,
      ),
      new THREE.Vector3(
        atlasPositions[to * 3] ?? 0,
        atlasPositions[to * 3 + 1] ?? 0,
        atlasPositions[to * 3 + 2] ?? 0,
      ),
    );
  }
  const atlasLinkMesh = new THREE.LineSegments(
    trackGeom(new THREE.BufferGeometry().setFromPoints(atlasLinks)),
    dimFilamentMat,
  );
  libraryAtlasGroup.add(atlasLinkMesh);
  const atlasCore = addFacet(
    libraryAtlasGroup,
    new THREE.Vector3(0, 0, 0.16),
    1.32,
  );
  atlasCore.scale.multiply(new THREE.Vector3(0.74, 0.74, 0.62));
  atlasCore.rotation.set(0.26, 0.32, 0.12);
  const atlasGlow = addRouteGlow(
    libraryAtlasGroup,
    new THREE.Vector3(0, 0, 0.42),
    0.62,
  );
  registerRouteSpin(libraryAtlasGroup, "y", 0.018);
  registerRoutePulse(atlasCore, 0.42);
  registerRoutePulse(atlasGlow, 0.92);

  // 1. Connection / signal-bridge: optical gateway hoop with small point at threshold, astronaut outside
  const connectionGroup = new THREE.Group();
  connectionGroup.name = "sculpture-signal-bridge";
  connectionGroup.visible = false;
  routeSculpturesGroup.add(connectionGroup);

  const connectionGateway = new THREE.Group();
  connectionGateway.rotation.set(0.1, 0.25, 0);
  connectionGroup.add(connectionGateway);

  const gatewayHoopGeom = trackGeom(
    new THREE.TorusGeometry(1.45, 0.02, 16, 64),
  );
  const gatewayHoopMesh = new THREE.Mesh(gatewayHoopGeom, silverRingMat);
  connectionGateway.add(gatewayHoopMesh);

  const gatewayInnerHoopGeom = trackGeom(
    new THREE.TorusGeometry(1.38, 0.008, 12, 64),
  );
  const gatewayInnerHoopMesh = new THREE.Mesh(
    gatewayInnerHoopGeom,
    silverRingMat,
  );
  connectionGateway.add(gatewayInnerHoopMesh);

  const thresholdPtMesh = new THREE.Mesh(sculptureNucleusGeom, nodeNucleusMat);
  thresholdPtMesh.position.set(-1.45, 0, 0);
  connectionGateway.add(thresholdPtMesh);
  const gatewayGlow = addRouteGlow(
    connectionGateway,
    new THREE.Vector3(0, 0, 0.34),
    0.72,
  );
  registerRoutePulse(gatewayGlow, 0.34);
  const gatewayDetail = new THREE.Group();
  gatewayDetail.position.z = -0.08;
  connectionGateway.add(gatewayDetail);
  for (let i = 0; i < 4; i++) {
    const arc = new THREE.Mesh(
      trackGeom(
        new THREE.TorusGeometry(
          0.72 + i * 0.22,
          0.008 + (i % 2) * 0.004,
          10,
          64,
          Math.PI * (1.18 + i * 0.08),
        ),
      ),
      i === 2 ? filamentMat : silverRingMat,
    );
    arc.rotation.set(0.12 * i, -0.18 + i * 0.08, i % 2 ? 0.35 : -0.24);
    arc.position.x = i % 2 ? 0.06 : -0.04;
    gatewayDetail.add(arc);
    registerRouteSpin(arc, "z", (i % 2 ? 1 : -1) * 0.035);
  }
  addCurve(
    gatewayDetail,
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1.44, 0, 0.02),
      new THREE.Vector3(-0.55, 0.22, 0.12),
      new THREE.Vector3(0.36, -0.22, 0.06),
      new THREE.Vector3(1.45, 0, 0.02),
    ]),
    filamentMat,
    72,
  );
  addCurve(
    gatewayDetail,
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1.44, 0.08, -0.04),
      new THREE.Vector3(-0.7, -0.2, -0.11),
      new THREE.Vector3(0.7, 0.2, -0.08),
      new THREE.Vector3(1.45, -0.08, -0.04),
    ]),
    dimFilamentMat,
    72,
  );
  addDeterministicPoints(
    gatewayDetail,
    42,
    new THREE.Vector3(1.5, 0.9, 0.35),
    0.18,
  );
  // A real gate needs hardware to read as a threshold, not a stack of rings.
  // These small, deterministic contacts form a readable aperture without
  // carrying memory content into the scene.
  const gatewayPrism = addFacet(
    gatewayDetail,
    new THREE.Vector3(0, 0, 0.18),
    1.18,
  );
  gatewayPrism.scale.multiply(new THREE.Vector3(0.86, 1.18, 0.86));
  gatewayPrism.rotation.set(0.2, 0.38, 0.12);
  registerRouteSpin(gatewayPrism, "y", 0.028);
  for (let i = 0; i < 6; i++) {
    const theta = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const segment = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.24, 0.035, 0.055)),
      i % 2 === 0 ? silverRingMat : instrumentMetalMat,
    );
    segment.position.set(Math.cos(theta) * 1.05, Math.sin(theta) * 1.05, 0.1);
    segment.rotation.z = theta + Math.PI / 2;
    gatewayDetail.add(segment);
    const contact = new THREE.Mesh(pearlGeom, pearlMat);
    contact.position.set(Math.cos(theta) * 0.82, Math.sin(theta) * 0.82, 0.16);
    gatewayDetail.add(contact);
    registerRoutePulse(contact, 0.4 + i * 0.28);
  }
  registerRoutePulse(thresholdPtMesh, 0.2);

  // 2. Review / review-inbox: two clearly separated larger transparent optical forms, linked by one delicate strand
  const reviewGroup = new THREE.Group();
  reviewGroup.name = "sculpture-review-inbox";
  reviewGroup.visible = false;
  routeSculpturesGroup.add(reviewGroup);

  const reviewOrbGeom = trackGeom(new THREE.SphereGeometry(0.56, 32, 24));
  const reviewRingGeom = trackGeom(
    new THREE.TorusGeometry(0.57, 0.008, 12, 48),
  );

  const reviewForm1 = new THREE.Group();
  reviewForm1.position.set(-1.15, 0, 0);
  const rGlass1 = new THREE.Mesh(reviewOrbGeom, sculptureGlassMat);
  const rNuc1 = new THREE.Mesh(sculptureNucleusGeom, nodeNucleusMat);
  const rRing1 = new THREE.Mesh(reviewRingGeom, silverRingMat);
  rRing1.rotation.set(0.35, 0.2, 0);
  reviewForm1.add(rGlass1, rNuc1, rRing1);
  reviewGroup.add(reviewForm1);

  const reviewForm2 = new THREE.Group();
  reviewForm2.position.set(1.15, 0, 0);
  const rGlass2 = new THREE.Mesh(reviewOrbGeom, sculptureGlassMat);
  const rNuc2 = new THREE.Mesh(sculptureNucleusGeom, nodeNucleusMat);
  const rRing2 = new THREE.Mesh(reviewRingGeom, silverRingMat);
  rRing2.rotation.set(-0.35, -0.2, 0);
  reviewForm2.add(rGlass2, rNuc2, rRing2);
  reviewGroup.add(reviewForm2);

  const reviewStrandPts: THREE.Vector3[] = [];
  const reviewStrandSegments = 32;
  for (let s = 0; s <= reviewStrandSegments; s++) {
    const t = s / reviewStrandSegments;
    const x = -1.15 + t * 2.3;
    const y = -0.22 * (1.0 - Math.pow(x / 1.15, 2));
    reviewStrandPts.push(new THREE.Vector3(x, y, 0));
  }
  const reviewStrandGeom = trackGeom(
    new THREE.BufferGeometry().setFromPoints(reviewStrandPts),
  );
  const reviewStrandLine = new THREE.Line(reviewStrandGeom, trailLineMat);
  reviewGroup.add(reviewStrandLine);
  const reviewLattice = new THREE.Group();
  reviewGroup.add(reviewLattice);
  for (const form of [reviewForm1, reviewForm2]) {
    const lattice = new THREE.LineSegments(
      trackGeom(
        new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(0.47, 2)),
      ),
      filamentMat,
    );
    lattice.rotation.set(0.32, -0.2, 0.12);
    form.add(lattice);
    for (let i = 0; i < 3; i++) {
      const loop = new THREE.Mesh(
        trackGeom(new THREE.TorusGeometry(0.4 - i * 0.09, 0.006, 8, 48)),
        i === 1 ? filamentMat : silverRingMat,
      );
      loop.rotation.set(0.25 + i * 0.32, 0.12 - i * 0.17, i * 0.28);
      form.add(loop);
      registerRouteSpin(loop, i % 2 ? "x" : "y", (i + 1) * 0.018);
    }
  }
  for (let i = 0; i < 3; i++) {
    addCurve(
      reviewGroup,
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.62, -0.03 + i * 0.08, -0.05 + i * 0.04),
        new THREE.Vector3(-0.2, 0.22 - i * 0.16, 0.15 - i * 0.1),
        new THREE.Vector3(0.2, -0.22 + i * 0.16, -0.15 + i * 0.1),
        new THREE.Vector3(0.62, 0.03 + i * 0.08, 0.05 - i * 0.04),
      ]),
      i === 1 ? filamentMat : trailLineMat,
      34,
    );
  }
  addDeterministicPoints(
    reviewGroup,
    34,
    new THREE.Vector3(1.55, 0.85, 0.55),
    0.6,
  );
  // The review bridge is a distinct optical instrument: evidence converges on
  // a faceted decision chamber between the two proposal forms.
  const reviewDecisionChamber = addFacet(
    reviewGroup,
    new THREE.Vector3(0, 0, 0.18),
    1.22,
  );
  const reviewGlow = addRouteGlow(
    reviewGroup,
    new THREE.Vector3(0, 0, 0.38),
    0.58,
  );
  registerRoutePulse(reviewGlow, 0.84);
  reviewDecisionChamber.scale.multiply(new THREE.Vector3(0.82, 1.12, 0.82));
  reviewDecisionChamber.rotation.set(0.26, 0.38, 0.08);
  for (let i = 0; i < 4; i++) {
    const evidencePlate = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.42 - i * 0.045, 0.028, 0.038)),
      i === 1 ? instrumentMetalMat : silverRingMat,
    );
    evidencePlate.position.set(0, -0.22 + i * 0.14, 0.23);
    evidencePlate.rotation.z = i % 2 === 0 ? 0.16 : -0.16;
    reviewDecisionChamber.add(evidencePlate);
  }
  registerRouteSpin(reviewDecisionChamber, "z", 0.022);
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    const witness = new THREE.Mesh(pearlGeom, pearlMat);
    witness.position.set(
      THREE.MathUtils.lerp(-0.73, 0.73, t),
      Math.sin(t * Math.PI) * 0.3 - 0.03,
      0.26 - Math.abs(t - 0.5) * 0.14,
    );
    reviewGroup.add(witness);
    registerRoutePulse(witness, 0.28 + i * 0.55);
  }
  registerRoutePulse(reviewForm1, 0.1);
  registerRoutePulse(reviewForm2, 1.8);

  // 3. Assistants / assistant-profiles: larger source orb and smaller recipient orb joined by 3-5 fine filaments
  const assistantsGroup = new THREE.Group();
  assistantsGroup.name = "sculpture-assistant-profiles";
  assistantsGroup.visible = false;
  routeSculpturesGroup.add(assistantsGroup);

  const assistSourceGeom = trackGeom(new THREE.SphereGeometry(0.68, 32, 24));
  const assistSourceRingGeom = trackGeom(
    new THREE.TorusGeometry(0.69, 0.008, 12, 48),
  );
  const assistRecipGeom = trackGeom(new THREE.SphereGeometry(0.42, 28, 20));
  const assistRecipRingGeom = trackGeom(
    new THREE.TorusGeometry(0.43, 0.007, 12, 48),
  );

  const assistSourceOrb = new THREE.Group();
  assistSourceOrb.position.set(-1.05, 0.1, 0);
  const asGlass = new THREE.Mesh(assistSourceGeom, sculptureGlassMat);
  const asNuc = new THREE.Mesh(sculptureNucleusGeom, nodeNucleusMat);
  const asRing = new THREE.Mesh(assistSourceRingGeom, silverRingMat);
  asRing.rotation.set(0.4, 0.25, 0);
  assistSourceOrb.add(asGlass, asNuc, asRing);
  assistantsGroup.add(assistSourceOrb);

  const assistRecipOrb = new THREE.Group();
  assistRecipOrb.position.set(1.1, -0.1, 0);
  const arGlass = new THREE.Mesh(assistRecipGeom, sculptureGlassMat);
  const arNuc = new THREE.Mesh(sculptureNucleusGeom, nodeNucleusMat);
  const arRing = new THREE.Mesh(assistRecipRingGeom, silverRingMat);
  arRing.rotation.set(-0.3, -0.35, 0);
  assistRecipOrb.add(arGlass, arNuc, arRing);
  assistantsGroup.add(assistRecipOrb);

  const pSourceEdge = new THREE.Vector3(-0.37, 0.1, 0);
  const pRecipEdge = new THREE.Vector3(0.68, -0.1, 0);
  const filamentConfigs = [
    new THREE.Vector3(0.15, 0.0, 0.08),
    new THREE.Vector3(0.15, 0.26, -0.06),
    new THREE.Vector3(0.15, -0.24, 0.05),
    new THREE.Vector3(0.15, 0.08, 0.22),
  ];

  for (const midCtrl of filamentConfigs) {
    const fCurve = new THREE.QuadraticBezierCurve3(
      pSourceEdge,
      midCtrl,
      pRecipEdge,
    );
    const fGeom = trackGeom(
      new THREE.BufferGeometry().setFromPoints(fCurve.getPoints(24)),
    );
    const fLine = new THREE.Line(fGeom, trailLineMat);
    assistantsGroup.add(fLine);
  }
  const sourceSatellitePositions = [
    new THREE.Vector3(-1.55, 0.42, 0.08),
    new THREE.Vector3(-1.6, -0.34, -0.12),
    new THREE.Vector3(-0.62, 0.56, 0.18),
  ];
  for (let i = 0; i < sourceSatellitePositions.length; i++) {
    const satellite = addFacet(
      assistantsGroup,
      sourceSatellitePositions[i] ?? new THREE.Vector3(),
      0.5 + i * 0.07,
    );
    registerRouteSpin(satellite, i % 2 ? "y" : "x", 0.035 + i * 0.01);
  }
  const policyGate = addFacet(
    assistantsGroup,
    new THREE.Vector3(0.1, 0.02, 0.08),
    1.05,
  );
  policyGate.rotation.set(0.2, 0.35, 0.18);
  registerRouteSpin(policyGate, "z", 0.026);
  for (let i = 0; i < 3; i++) {
    const gateLoop = new THREE.Mesh(
      trackGeom(new THREE.TorusGeometry(0.35 + i * 0.12, 0.008, 8, 40)),
      i === 1 ? filamentMat : silverRingMat,
    );
    gateLoop.rotation.set(i * 0.34, 0.3 - i * 0.16, 0.16);
    policyGate.add(gateLoop);
  }
  addDeterministicPoints(
    assistantsGroup,
    30,
    new THREE.Vector3(1.8, 0.9, 0.5),
    1.2,
  );
  // Policy is visualized as an inspectable stack between local assistants,
  // rather than as another anonymous floating orb.
  const policyStack = new THREE.Group();
  policyStack.position.set(0.05, 0.02, 0.3);
  assistantsGroup.add(policyStack);
  for (let i = 0; i < 4; i++) {
    const policyPlate = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.38, 0.065, 0.05)),
      i === 1 || i === 3 ? instrumentMetalMat : silverRingMat,
    );
    policyPlate.position.y = -0.25 + i * 0.17;
    policyPlate.rotation.z = i % 2 === 0 ? 0.13 : -0.13;
    policyStack.add(policyPlate);
  }
  const policyBeacon = addFacet(
    policyStack,
    new THREE.Vector3(0, 0.03, 0.12),
    0.72,
  );
  const policyGlow = addRouteGlow(
    policyStack,
    new THREE.Vector3(0, 0.03, 0.26),
    0.46,
  );
  policyBeacon.rotation.set(0.18, 0.36, 0.08);
  registerRouteSpin(policyStack, "z", 0.018);
  registerRoutePulse(policyBeacon, 1.05);
  registerRoutePulse(policyGlow, 1.42);
  registerRoutePulse(policyGate, 0.7);

  // 4. Activity / activity-section: fine two-turn chronological helix/trail with several pearl markers
  const activityGroup = new THREE.Group();
  activityGroup.name = "sculpture-activity-section";
  activityGroup.visible = false;
  routeSculpturesGroup.add(activityGroup);

  const helixSteps = 120;
  const helixPts: THREE.Vector3[] = [];
  const helixPearlIndices = [10, 30, 50, 70, 90, 110];

  for (let s = 0; s <= helixSteps; s++) {
    const frac = s / helixSteps;
    const angle = frac * Math.PI * 4;
    const x = -1.5 + frac * 3.0;
    const y = Math.sin(angle) * 0.62;
    const z = Math.cos(angle) * 0.62;
    helixPts.push(new THREE.Vector3(x, y, z));
  }

  const activityHelixGeom = trackGeom(
    new THREE.BufferGeometry().setFromPoints(helixPts),
  );
  const activityHelixLine = new THREE.Line(activityHelixGeom, trailLineMat);
  activityGroup.add(activityHelixLine);

  for (const idx of helixPearlIndices) {
    const pt = helixPts[idx];
    if (pt) {
      const pearlMesh = new THREE.Mesh(pearlGeom, pearlMat);
      pearlMesh.position.copy(pt);
      activityGroup.add(pearlMesh);
    }
  }
  for (let lane = 0; lane < 3; lane++) {
    const lanePts: THREE.Vector3[] = [];
    for (let i = 0; i <= 80; i++) {
      const u = i / 80;
      lanePts.push(
        new THREE.Vector3(
          -1.6 + u * 3.2,
          (lane - 1) * 0.38 + Math.sin(u * Math.PI * 6 + lane) * 0.035,
          (lane - 1) * 0.18,
        ),
      );
    }
    const laneLine = new THREE.Line(
      trackGeom(new THREE.BufferGeometry().setFromPoints(lanePts)),
      lane === 1 ? filamentMat : dimFilamentMat,
    );
    laneLine.frustumCulled = false;
    activityGroup.add(laneLine);
    for (let tick = 0; tick < 9; tick++) {
      const bead = new THREE.Mesh(
        pearlGeom,
        lane === 1 ? pearlMat : silverRingMat,
      );
      bead.position.set(
        -1.45 + tick * 0.36,
        (lane - 1) * 0.38,
        (lane - 1) * 0.18,
      );
      bead.scale.setScalar(lane === 1 ? 1.2 : 0.72);
      activityGroup.add(bead);
      registerRoutePulse(bead, tick * 0.46 + lane);
    }
  }
  const presentPoint = new THREE.Mesh(
    new THREE.SphereGeometry(0.095, 16, 12),
    new THREE.MeshBasicMaterial({
      color: 0xe8d7b7,
      transparent: true,
      opacity: 0.94,
    }),
  );
  presentPoint.position.set(1.42, 0, 0.02);
  activityGroup.add(presentPoint);
  registerRoutePulse(presentPoint, 2.4);
  const activityGlow = addRouteGlow(
    activityGroup,
    new THREE.Vector3(1.42, 0, 0.12),
    0.42,
  );
  registerRoutePulse(activityGlow, 2.1);
  addDeterministicPoints(
    activityGroup,
    38,
    new THREE.Vector3(1.7, 0.92, 0.65),
    2.1,
  );

  // 5. Handoffs / handoff-workspace: two small endpoint hoops and a sparse pearl cluster along a connecting path
  const handoffsGroup = new THREE.Group();
  handoffsGroup.name = "sculpture-handoff-workspace";
  handoffsGroup.visible = false;
  routeSculpturesGroup.add(handoffsGroup);

  const handoffHoopGeom = trackGeom(
    new THREE.TorusGeometry(0.3, 0.012, 12, 40),
  );
  const handoffHoop1 = new THREE.Mesh(handoffHoopGeom, silverRingMat);
  handoffHoop1.position.set(-1.35, -0.2, 0);
  handoffHoop1.rotation.set(0.2, 0.4, 0);
  handoffsGroup.add(handoffHoop1);

  const handoffHoop2 = new THREE.Mesh(handoffHoopGeom, silverRingMat);
  handoffHoop2.position.set(1.35, 0.2, 0);
  handoffHoop2.rotation.set(-0.2, -0.4, 0);
  handoffsGroup.add(handoffHoop2);

  const handoffCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-1.35, -0.2, 0),
    new THREE.Vector3(-0.55, 0.3, 0.18),
    new THREE.Vector3(0.55, -0.3, -0.18),
    new THREE.Vector3(1.35, 0.2, 0),
  ]);

  const handoffPathGeom = trackGeom(
    new THREE.BufferGeometry().setFromPoints(handoffCurve.getPoints(64)),
  );
  const handoffPathLine = new THREE.Line(handoffPathGeom, trailLineMat);
  handoffsGroup.add(handoffPathLine);
  const handoffGlow = addRouteGlow(
    handoffsGroup,
    new THREE.Vector3(0, 0, 0.24),
    0.48,
  );
  registerRoutePulse(handoffGlow, 0.56);

  const handoffPearls: THREE.Mesh[] = [];
  const handoffPearlCount = 5;
  const handoffScratchVec = new THREE.Vector3();

  for (let p = 0; p < handoffPearlCount; p++) {
    const pearl = new THREE.Mesh(pearlGeom, pearlMat);
    const u = p / handoffPearlCount;
    handoffCurve.getPointAt(u, handoffScratchVec);
    pearl.position.copy(handoffScratchVec);
    handoffsGroup.add(pearl);
    handoffPearls.push(pearl);
  }
  const handoffTunnel = new THREE.Mesh(
    trackGeom(new THREE.TubeGeometry(handoffCurve, 64, 0.045, 8, false)),
    trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x415366,
        transmission: 0.86,
        roughness: 0.12,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    ),
  );
  handoffsGroup.add(handoffTunnel);
  const handoffBundle = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const bundleCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1.3, -0.2 + i * 0.05, (i - 1.5) * 0.04),
      new THREE.Vector3(-0.45, 0.28 + i * 0.03, (i - 1.5) * 0.08),
      new THREE.Vector3(0.45, -0.28 + i * 0.03, (i - 1.5) * 0.08),
      new THREE.Vector3(1.3, 0.2 + i * 0.05, (i - 1.5) * 0.04),
    ]);
    addCurve(
      handoffBundle,
      bundleCurve,
      i === 1 ? filamentMat : dimFilamentMat,
      48,
    );
  }
  handoffsGroup.add(handoffBundle);
  registerRouteSpin(handoffBundle, "z", 0.018);
  addDeterministicPoints(
    handoffsGroup,
    32,
    new THREE.Vector3(1.8, 0.7, 0.45),
    0.9,
  );

  // 6. Context Passport / context-passport: bounded cluster of small pearls passing through an inclined optical ring
  const passportGroup = new THREE.Group();
  passportGroup.name = "sculpture-context-passport";
  passportGroup.visible = false;
  routeSculpturesGroup.add(passportGroup);

  const passportRingGroup = new THREE.Group();
  passportRingGroup.rotation.set(0.65, 0.45, -0.2);
  passportGroup.add(passportRingGroup);

  const passportRingGeom = trackGeom(
    new THREE.TorusGeometry(1.25, 0.02, 16, 64),
  );
  const passportRingMesh = new THREE.Mesh(passportRingGeom, silverRingMat);
  passportRingGroup.add(passportRingMesh);

  const passportInnerRingGeom = trackGeom(
    new THREE.TorusGeometry(1.18, 0.007, 12, 64),
  );
  const passportInnerRingMesh = new THREE.Mesh(
    passportInnerRingGeom,
    silverRingMat,
  );
  passportRingGroup.add(passportInnerRingMesh);

  const passportPearlCount = 10;
  for (let p = 0; p < passportPearlCount; p++) {
    const pearl = new THREE.Mesh(pearlGeom, pearlMat);
    const r = 0.12 + 0.22 * Math.sqrt((p + 1) / passportPearlCount);
    const phi = p * 2.399963;
    const x = r * Math.cos(phi);
    const y = r * Math.sin(phi);
    const z = -0.85 + (p / (passportPearlCount - 1)) * 1.7;
    pearl.position.set(x, y, z);
    passportRingGroup.add(pearl);
  }
  const passportMembrane = new THREE.Mesh(
    trackGeom(new THREE.SphereGeometry(0.83, 32, 20)),
    facetMat,
  );
  passportMembrane.scale.set(1.0, 0.54, 0.68);
  passportMembrane.rotation.set(0.25, 0.1, -0.2);
  passportRingGroup.add(passportMembrane);
  const passportGlow = addRouteGlow(
    passportRingGroup,
    new THREE.Vector3(0, 0, 0.48),
    0.48,
  );
  registerRoutePulse(passportGlow, 1.08);
  const selectionAperture = new THREE.Mesh(
    trackGeom(new THREE.CircleGeometry(0.4, 48)),
    apertureMat,
  );
  selectionAperture.position.z = 0.86;
  passportRingGroup.add(selectionAperture);
  registerRoutePulse(selectionAperture, 1.25);
  addDeterministicPoints(
    passportGroup,
    46,
    new THREE.Vector3(1.55, 0.74, 0.62),
    0.35,
  );
  registerRouteSpin(passportRingGroup, "y", 0.02);

  // Recovery is its own protected archive sculpture. It intentionally does not reuse
  // the home globe: a sealed capsule, shutters, core, and a quiet downlink imply
  // containment and repair without exposing record contents.
  const recoveryGroup = new THREE.Group();
  recoveryGroup.name = "sculpture-recovery-archive";
  recoveryGroup.visible = false;
  routeSculpturesGroup.add(recoveryGroup);
  const recoveryCapsule = new THREE.Group();
  recoveryCapsule.rotation.set(0.18, -0.24, 0.08);
  recoveryGroup.add(recoveryCapsule);
  const recoveryShell = new THREE.Mesh(
    trackGeom(new THREE.CapsuleGeometry(0.74, 1.05, 12, 24)),
    sculptureGlassMat,
  );
  recoveryShell.scale.set(1, 0.64, 0.72);
  recoveryCapsule.add(recoveryShell);
  const recoveryCore = new THREE.Mesh(
    trackGeom(new THREE.IcosahedronGeometry(0.29, 2)),
    trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xe0c994,
        emissive: 0x2a2112,
        emissiveIntensity: 0.4,
        roughness: 0.2,
        metalness: 0.54,
        transparent: true,
        opacity: 0.94,
      }),
    ),
  );
  recoveryCapsule.add(recoveryCore);
  registerRoutePulse(recoveryCore, 0.65);
  const recoveryGlow = addRouteGlow(
    recoveryCapsule,
    new THREE.Vector3(0, 0, 0.34),
    0.56,
  );
  registerRoutePulse(recoveryGlow, 0.98);
  for (let i = 0; i < 3; i++) {
    const shutter = new THREE.Mesh(
      trackGeom(new THREE.TorusGeometry(0.68 - i * 0.12, 0.014, 12, 56)),
      silverRingMat,
    );
    shutter.rotation.set(0.3 + i * 0.18, -0.2, 0.1 + i * 0.12);
    recoveryCapsule.add(shutter);
    registerRouteSpin(shutter, i % 2 ? "x" : "y", 0.012 + i * 0.008);
  }
  addCurve(
    recoveryGroup,
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.25, -0.68, 0),
      new THREE.Vector3(0.05, -0.93, 0.08),
      new THREE.Vector3(0.42, -1.05, 0),
      new THREE.Vector3(0.92, -1.05, -0.04),
    ]),
    filamentMat,
    36,
  );
  // Make the archive read as a protected physical object: six indexed shutter
  // plates surround the core, with a few quiet recovery fragments on the
  // outside. None of these encode record text or IDs.
  const recoveryPlateGroup = new THREE.Group();
  recoveryPlateGroup.rotation.set(0.08, -0.18, 0.12);
  recoveryCapsule.add(recoveryPlateGroup);
  for (let i = 0; i < 6; i++) {
    const theta = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const shutterPlate = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.24, 0.52, 0.045)),
      i % 3 === 0 ? instrumentMetalMat : silverRingMat,
    );
    shutterPlate.position.set(
      Math.cos(theta) * 0.78,
      Math.sin(theta) * 0.56,
      0.1,
    );
    shutterPlate.rotation.z = theta + Math.PI / 2;
    recoveryPlateGroup.add(shutterPlate);
    const plateIndex = new THREE.Mesh(pearlGeom, pearlMat);
    plateIndex.position.set(
      Math.cos(theta) * 0.98,
      Math.sin(theta) * 0.7,
      0.14,
    );
    recoveryPlateGroup.add(plateIndex);
    registerRoutePulse(plateIndex, 0.2 + i * 0.41);
  }
  const recoveryFacetPositions = [
    new THREE.Vector3(-1.12, 0.52, 0.06),
    new THREE.Vector3(0.98, 0.56, -0.04),
    new THREE.Vector3(-0.86, -0.72, 0.12),
    new THREE.Vector3(1.1, -0.62, 0.08),
  ];
  for (let i = 0; i < recoveryFacetPositions.length; i++) {
    const fragment = addFacet(
      recoveryGroup,
      recoveryFacetPositions[i] ?? new THREE.Vector3(),
      0.34 + i * 0.045,
    );
    fragment.rotation.set(i * 0.3, -i * 0.22, i * 0.18);
    registerRouteSpin(fragment, i % 2 === 0 ? "y" : "x", 0.015 + i * 0.006);
  }
  addDeterministicPoints(
    recoveryGroup,
    28,
    new THREE.Vector3(1.5, 0.82, 0.48),
    2.7,
  );
  registerRouteSpin(recoveryCapsule, "z", 0.016);

  // 7. Settings / settings: 3 quiet nested/inclined optical rings
  const settingsGroup = new THREE.Group();
  settingsGroup.name = "sculpture-settings";
  settingsGroup.visible = false;
  routeSculpturesGroup.add(settingsGroup);

  const settingsRing1Geom = trackGeom(
    new THREE.TorusGeometry(1.48, 0.016, 16, 64, Math.PI * 1.34),
  );
  const settingsRing1 = new THREE.Mesh(settingsRing1Geom, silverRingMat);
  settingsRing1.rotation.set(0.4, 0.3, 0.1);
  settingsGroup.add(settingsRing1);

  const settingsRing2Geom = trackGeom(
    new THREE.TorusGeometry(1.1, 0.014, 16, 64, Math.PI * 1.18),
  );
  const settingsRing2 = new THREE.Mesh(settingsRing2Geom, silverRingMat);
  settingsRing2.rotation.set(-0.35, 0.55, -0.2);
  settingsGroup.add(settingsRing2);

  const settingsRing3Geom = trackGeom(
    new THREE.TorusGeometry(0.72, 0.012, 16, 56, Math.PI * 1.42),
  );
  const settingsRing3 = new THREE.Mesh(settingsRing3Geom, silverRingMat);
  settingsRing3.rotation.set(0.5, -0.4, 0.35);
  settingsGroup.add(settingsRing3);

  const settingsNucleus = new THREE.Mesh(sculptureNucleusGeom, nodeNucleusMat);
  settingsNucleus.position.set(0, 0, 0);
  settingsGroup.add(settingsNucleus);
  const settingsGlow = addRouteGlow(
    settingsGroup,
    new THREE.Vector3(0, 0, 0.3),
    0.5,
  );
  registerRoutePulse(settingsGlow, 0.74);
  const settingsLens = addFacet(
    settingsGroup,
    new THREE.Vector3(0, 0, 0.04),
    0.7,
  );
  settingsLens.children[0]?.scale.setScalar(0.72);
  for (let i = 0; i < 16; i++) {
    const tick = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.055, 0.009, 0.009)),
      i % 4 === 0 ? filamentMat : silverRingMat,
    );
    const theta = (i / 16) * Math.PI * 2;
    tick.position.set(Math.cos(theta) * 1.5, Math.sin(theta) * 1.5, 0);
    tick.rotation.z = theta;
    settingsGroup.add(tick);
  }
  // Settings is a calibration instrument, not a lone dot inside decorative
  // rings. Tabs, a faceted lens, and a slow needle give it a clear purpose.
  const settingsCalibrationLens = addFacet(
    settingsGroup,
    new THREE.Vector3(0, 0, 0.16),
    1.42,
  );
  settingsCalibrationLens.scale.multiply(new THREE.Vector3(1, 1, 0.75));
  settingsCalibrationLens.rotation.set(0.2, 0.36, 0.04);
  const calibrationNeedle = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(1.16, 0.025, 0.04)),
    instrumentMetalMat,
  );
  calibrationNeedle.position.z = 0.3;
  calibrationNeedle.rotation.z = -0.28;
  settingsGroup.add(calibrationNeedle);
  for (let i = 0; i < 8; i++) {
    const theta = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const calibrationTab = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.18, 0.052, 0.05)),
      i % 2 === 0 ? instrumentMetalMat : silverRingMat,
    );
    calibrationTab.position.set(
      Math.cos(theta) * 0.92,
      Math.sin(theta) * 0.92,
      0.12,
    );
    calibrationTab.rotation.z = theta + Math.PI / 2;
    settingsGroup.add(calibrationTab);
    if (i % 2 === 0) registerRoutePulse(calibrationTab, 0.36 + i * 0.3);
  }
  const settingsReadout = new THREE.Group();
  settingsReadout.position.set(-0.58, -0.56, 0.12);
  settingsReadout.rotation.z = -0.18;
  settingsGroup.add(settingsReadout);
  for (let i = 0; i < 3; i++) {
    const line = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.32 - i * 0.055, 0.026, 0.04)),
      i === 0 ? instrumentMetalMat : silverRingMat,
    );
    line.position.y = i * 0.1;
    settingsReadout.add(line);
  }
  const calibrationFramePoints = [
    new THREE.Vector3(-1.18, 0, 0.08),
    new THREE.Vector3(-0.54, 0.54, 0.08),
    new THREE.Vector3(0, 1.18, 0.08),
    new THREE.Vector3(0.54, 0.54, 0.08),
    new THREE.Vector3(1.18, 0, 0.08),
    new THREE.Vector3(0.54, -0.54, 0.08),
    new THREE.Vector3(0, -1.18, 0.08),
    new THREE.Vector3(-0.54, -0.54, 0.08),
  ];
  const calibrationFrameSegments: THREE.Vector3[] = [];
  for (let i = 0; i < calibrationFramePoints.length; i++) {
    const from = calibrationFramePoints[i];
    const to = calibrationFramePoints[(i + 1) % calibrationFramePoints.length];
    if (from && to) calibrationFrameSegments.push(from, to);
  }
  const calibrationFrame = new THREE.LineSegments(
    trackGeom(
      new THREE.BufferGeometry().setFromPoints(calibrationFrameSegments),
    ),
    filamentMat,
  );
  settingsGroup.add(calibrationFrame);
  registerRouteSpin(settingsCalibrationLens, "y", 0.026);
  registerRouteSpin(calibrationNeedle, "z", 0.012);
  addDeterministicPoints(
    settingsGroup,
    36,
    new THREE.Vector3(1.7, 0.9, 0.58),
    1.75,
  );
  registerRouteSpin(settingsLens, "y", 0.03);
  registerRoutePulse(settingsNucleus, 1.4);

  // Group registry for route-specific sculptures
  const routeSculptures: Record<string, THREE.Group> = {
    "signal-bridge": connectionGroup,
    "review-inbox": reviewGroup,
    "assistant-profiles": assistantsGroup,
    "activity-section": activityGroup,
    "handoff-workspace": handoffsGroup,
    recovery: recoveryGroup,
    "context-passport": passportGroup,
    settings: settingsGroup,
  };

  // State Management
  let rafId = 0;
  let isRunning = false;
  let isManualPaused = false;
  let isDisposed = false;
  let isContextLost = false;
  let accumulatedTime = 0;
  let lastResumeTime = performance.now();
  let lastFrameTime = performance.now();

  let targetScrollProgress = 0;
  let currentScrollProgress = 0;
  let currentJourneyStage: "approach" | "open" | "explore" = "approach";

  let activeRoute = document.body.dataset.page || "home";

  const routeSceneCopy: Record<string, { label: string; action: string }> = {
    "memory-library": {
      label: "Archive atlas",
      action: "Inspect the memory atlas",
    },
    "review-inbox": {
      label: "Decision prism",
      action: "Inspect the decision prism",
    },
    "assistant-profiles": {
      label: "Assistant constellation",
      action: "Inspect the assistant constellation",
    },
    "activity-section": {
      label: "Receipt ribbon",
      action: "Inspect the receipt ribbon",
    },
    "handoff-workspace": {
      label: "Relay capsule",
      action: "Inspect the relay capsule",
    },
    recovery: {
      label: "Archive seal",
      action: "Inspect the archive seal",
    },
    "context-passport": {
      label: "Context beam",
      action: "Inspect the context beam",
    },
    settings: {
      label: "Calibration lens",
      action: "Inspect the calibration lens",
    },
    "signal-bridge": {
      label: "Local brain gateway",
      action: "Inspect the local brain gateway",
    },
  };

  const syncRouteSceneAffordance = (routeId: string) => {
    const scene = routeSceneCopy[routeId];
    stage.dataset.scene = routeId;
    if (!scene) {
      stage.setAttribute("aria-label", "Memory world: approach");
      if (stageStatus) stageStatus.textContent = "Approach";
      if (sceneInspectButton) sceneInspectButton.hidden = true;
      return;
    }

    stage.setAttribute("aria-label", `Memory world: ${scene.label}`);
    if (stageStatus) stageStatus.textContent = scene.label;
    if (sceneInspectButton) {
      sceneInspectButton.hidden = false;
      sceneInspectButton.textContent = scene.action;
      sceneInspectButton.setAttribute("aria-label", scene.action);
    }
  };

  // Pointer & Parallax
  let isPointerActive = false;
  const pointerPos = new THREE.Vector2(0, 0);
  const targetParallax = new THREE.Vector2(0, 0);
  const currentParallax = new THREE.Vector2(0, 0);
  const raycaster = new THREE.Raycaster();

  interface SharedViewport {
    x: number;
    y: number;
    width: number;
    height: number;
  }

  let canvasWidth = 0;
  let canvasHeight = 0;

  const getSharedViewport = (): SharedViewport => {
    const isHome = activeRoute === "home";
    const isMobile = window.innerWidth <= 1000;
    const w = canvasWidth || (canvas ? canvas.clientWidth : window.innerWidth);
    const h =
      canvasHeight || (canvas ? canvas.clientHeight : window.innerHeight);
    return {
      x: 0,
      y: 0,
      width: isHome ? w : !isMobile ? Math.round(w * 0.44) : w,
      // Keep the WebGL scissor aligned with the compact route masthead. Using
      // the full 276px gives the scene enough physical scale to read on a phone
      // rather than leaving the lower part of the masthead as dead space.
      height: isHome ? h : !isMobile ? h : Math.min(276, h),
    };
  };

  // Physics scratch objects (reused to prevent GC allocations in animation loop)
  const physicsPlaneZ = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const physicsRayHit = new THREE.Vector3();
  const physicsLocalHit = new THREE.Vector3();
  const physicsDir = new THREE.Vector3();
  const physicsForce = new THREE.Vector3();
  const physicsTarget = new THREE.Vector3();

  const resizeCanvas = () => {
    if (!canvas || !renderer || isDisposed || isContextLost) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const isMobile = window.innerWidth <= 768;
    const maxDpr = isMobile ? 1.25 : 1.5;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);

    canvasWidth = rect.width;
    canvasHeight = rect.height;

    renderer.setPixelRatio(dpr);
    renderer.setSize(rect.width, rect.height, false);
  };

  // Route Scene Layout Configurations
  const applyRouteLayout = (routeId: string) => {
    syncRouteSceneAffordance(routeId);
    // 1. Update route sculpture visibility: only the active route's sculpture is visible
    for (const [rId, group] of Object.entries(routeSculptures)) {
      group.visible = rId === routeId;
    }

    // Interactive constellation is scoped to Home and Memory Library. The library
    // additionally shows a content-free density atlas before private nodes exist.
    interiorGroup.visible = routeId === "home" || routeId === "memory-library";
    libraryAtlasGroup.visible = routeId === "memory-library";

    // 2. Configure native destination node target positions per route
    switch (routeId) {
      case "memory-library": // constellation
        nodePivots[0] && nodePivots[0].targetPos.set(-1.1, 0.4, 0.3);
        nodePivots[1] && nodePivots[1].targetPos.set(1.1, 0.5, -0.2);
        nodePivots[2] && nodePivots[2].targetPos.set(-0.6, -0.7, 0.1);
        nodePivots[3] && nodePivots[3].targetPos.set(0.7, -0.6, -0.3);
        break;
      case "review-inbox": // paired two orbs
        nodePivots[0] && nodePivots[0].targetPos.set(-0.9, 0.1, 0.4);
        nodePivots[1] && nodePivots[1].targetPos.set(0.9, 0.1, 0.4);
        nodePivots[2] && nodePivots[2].targetPos.set(-1.8, -0.8, -0.5);
        nodePivots[3] && nodePivots[3].targetPos.set(1.8, -0.8, -0.5);
        break;
      case "assistant-profiles": // stream
        for (let i = 0; i < nodePivots.length; i++) {
          const np = nodePivots[i];
          if (np)
            np.targetPos.set(-1.5 + i * 1.0, Math.sin(i * 1.2) * 0.45, 0.1);
        }
        break;
      case "activity-section": // spiral
        for (let i = 0; i < nodePivots.length; i++) {
          const np = nodePivots[i];
          if (np) {
            const rad = 0.6 + i * 0.4;
            const th = i * 1.5;
            np.targetPos.set(
              Math.cos(th) * rad,
              Math.sin(th) * rad,
              (i - 1.5) * 0.2,
            );
          }
        }
        break;
      case "handoff-workspace": // path
        for (let i = 0; i < nodePivots.length; i++) {
          const np = nodePivots[i];
          if (np) np.targetPos.set(-1.5 + i * 1.0, -0.6 + i * 0.4, 0);
        }
        break;
      case "recovery": // closed protective shell
        for (let i = 0; i < nodePivots.length; i++) {
          const np = nodePivots[i];
          if (np) np.targetPos.set(0, 0, -2.0); // tucked inside
        }
        break;
      case "context-passport": // selected cluster
        for (let i = 0; i < nodePivots.length; i++) {
          const np = nodePivots[i];
          if (np) {
            const th = (i / nodePivots.length) * Math.PI * 2;
            np.targetPos.set(Math.cos(th) * 0.55, Math.sin(th) * 0.55, 0.2);
          }
        }
        break;
      case "settings": // quiet optical rings
        for (let i = 0; i < nodePivots.length; i++) {
          const np = nodePivots[i];
          if (np) {
            const th = (i / nodePivots.length) * Math.PI * 2;
            np.targetPos.set(Math.cos(th) * 1.8, Math.sin(th) * 1.8, -0.2);
          }
        }
        break;
      case "signal-bridge": // approach
      case "home":
      default:
        for (let i = 0; i < nodePivots.length; i++) {
          const np = nodePivots[i];
          if (np) np.targetPos.copy(np.basePos);
        }
        break;
    }
  };

  // Configure initial layout for active route
  applyRouteLayout(activeRoute);

  // Scroll Progression and Multi-Route Stage Controller
  const updateScrollAndStage = (dt: number) => {
    const nextRoute = document.body.dataset.page || "home";
    const routeChanged = nextRoute !== activeRoute;
    activeRoute = nextRoute;

    if (routeChanged) {
      applyRouteLayout(activeRoute);
      for (const np of nodePivots) {
        np.mesh.position.copy(np.targetPos);
        np.currentPos.copy(np.targetPos);
        np.velocity.set(0, 0, 0);
      }
      for (const mr of memoryRecordNodes) {
        mr.mesh.position.copy(mr.targetPos);
        mr.currentPos.copy(mr.targetPos);
        mr.velocity.set(0, 0, 0);
      }
    }

    const isHome = activeRoute === "home";

    if (isHome) {
      const homeRect = homeSection.getBoundingClientRect();
      const scrollTrack = homeSection.offsetHeight - window.innerHeight;
      const scrolled = Math.max(0, -homeRect.top);
      const rawProgress =
        scrollTrack > 0 ? Math.min(Math.max(scrolled / scrollTrack, 0), 1) : 0;

      targetScrollProgress = rawProgress;
      const shouldSnap = checkReducedMotion() || isManualPaused;
      if (shouldSnap) {
        currentScrollProgress = targetScrollProgress;
      } else {
        const factor = 1.0 - Math.exp(-8.0 * dt);
        currentScrollProgress +=
          (targetScrollProgress - currentScrollProgress) * factor;
      }

      let nextStage: "approach" | "open" | "explore" = "approach";
      if (currentScrollProgress < 0.25) {
        nextStage = "approach";
      } else if (currentScrollProgress < 0.75) {
        nextStage = "open";
      } else {
        nextStage = "explore";
      }

      if (currentJourneyStage !== nextStage) {
        currentJourneyStage = nextStage;
        homeSection.dataset.journeyStage = nextStage;

        const statusLabel = document.getElementById("orbit-stage-status");
        if (statusLabel) {
          statusLabel.textContent =
            nextStage === "approach"
              ? "Approach"
              : nextStage === "open"
                ? "Opening"
                : "Explore";
        }
      }

      homeSection.style.setProperty(
        "--journey-progress",
        currentScrollProgress.toFixed(4),
      );

      // Home Viewport Composition
      const aspect = canvasWidth / Math.max(canvasHeight, 1);
      const fovRad = (camera.fov * Math.PI) / 180;
      const viewH = 2 * Math.tan(fovRad / 2) * 10.5;
      const viewW = viewH * aspect;

      const isMobile = window.innerWidth <= 768;
      const isTallDesktop = !isMobile && aspect < 1.25;

      const globeRadius = 2.3;
      let heroScale: number;
      let heroX: number;
      let heroY: number;

      if (isMobile) {
        // Mobile: keep globe below CTA (~77% height down)
        heroScale = 0.48;
        heroX = 0.0;
        heroY = -viewH * 0.27;
      } else if (isTallDesktop) {
        // Tall intermediate desktop (aspect < 1.25, width > 768):
        // Compose globe lower and smaller so headline area remains calm
        heroScale = 0.82;
        const maxHeroX = Math.max(
          0,
          viewW * 0.5 - globeRadius * heroScale - 0.25,
        );
        heroX = Math.min(viewW * 0.18, maxHeroX);
        heroY = -viewH * 0.16;
      } else {
        // Wide desktop:
        // Reserve left copy space: slightly reduce globe extent (0.92) & shift center right without clipping
        heroScale = 0.92;
        const maxHeroX = Math.max(
          0,
          viewW * 0.5 - globeRadius * heroScale - 0.35,
        );
        heroX = Math.min(viewW * 0.27, maxHeroX);
        heroY = -viewH * 0.04;
      }

      // Interpolate towards center as user explores (centers at 0, 0 in explore)
      const globeX = THREE.MathUtils.lerp(heroX, 0.0, currentScrollProgress);
      const globeY = THREE.MathUtils.lerp(heroY, 0.0, currentScrollProgress);
      observatoryGroup.position.set(globeX, globeY, 0);

      // Scale: on mobile interpolate .48 -> .65; on desktop interpolate heroScale -> 1.0 into explore
      const observatoryScale = isMobile
        ? THREE.MathUtils.lerp(heroScale, 0.65, currentScrollProgress)
        : THREE.MathUtils.lerp(heroScale, 1.0, currentScrollProgress);
      observatoryGroup.scale.setScalar(observatoryScale);

      // Camera dolly: starts at safe 10.5
      // Mobile ends at 8.5 to avoid clipping nodes in narrow aspect ratio; Desktop ends at 4.8
      let camZ = 10.5;
      if (isMobile) {
        camZ = THREE.MathUtils.lerp(10.5, 8.5, currentScrollProgress);
      } else {
        if (currentScrollProgress < 0.35) {
          const t = currentScrollProgress / 0.35;
          camZ = THREE.MathUtils.lerp(10.5, 8.5, t);
        } else if (currentScrollProgress < 0.75) {
          const t = (currentScrollProgress - 0.35) / 0.4;
          camZ = THREE.MathUtils.lerp(8.5, 6.0, t);
        } else {
          const t = (currentScrollProgress - 0.75) / 0.25;
          camZ = THREE.MathUtils.lerp(6.0, 4.8, t);
        }
      }

      camera.position.set(
        currentParallax.x * 0.35,
        currentParallax.y * 0.3,
        camZ,
      );
      camera.lookAt(globeX * 0.2, globeY * 0.2, 0);

      // Petal aperture: pre-open 0.12 on approach; fans out 0.25..0.75
      let fan = 0.12;
      if (currentScrollProgress >= 0.25 && currentScrollProgress <= 0.75) {
        fan = 0.12 + ((currentScrollProgress - 0.25) / 0.5) * 0.88;
      } else if (currentScrollProgress > 0.75) {
        fan = 1.0;
      }

      for (let i = 0; i < petalPivots.length; i++) {
        const pivot = petalPivots[i];
        if (!pivot) continue;
        const meshGroup = pivot.children[0] as THREE.Group | undefined;
        if (meshGroup) {
          meshGroup.position.set(0, fan * 0.3, fan * 1.65);
          meshGroup.rotation.x = fan * 0.45;
        }
      }

      // Core recedes and fades as aperture opens; on explore fade/recede central core completely
      const isExplore = currentScrollProgress > 0.7;
      const exploreAlpha = Math.max(
        0.0,
        Math.min(1.0, (currentScrollProgress - 0.65) / 0.35),
      );
      innerCelestialGroup.visible = !isExplore;
      const coreScale = THREE.MathUtils.lerp(1.0, 0.28, fan);
      innerCelestialGroup.scale.setScalar(coreScale);

      // Glass opacity uniform fades to ~0.2 during explore
      if (smokyGlassMaterial.uniforms.uOpacity) {
        smokyGlassMaterial.uniforms.uOpacity.value = THREE.MathUtils.lerp(
          1.0,
          0.2,
          exploreAlpha,
        );
      }

      // Keep the traveler in the foreground and terminate its live tether on the lens.
      // The tether line is a child of astronautWrap, so its target stays in wrap-local space.
      let tetherTargetX: number;
      let tetherTargetY: number;
      // The camera moves substantially closer through Opening. Lift the traveler
      // with that move so the full floating figure remains in frame instead of
      // looking clipped at the bottom edge midway through the journey.
      const openingAstronautLift = isMobile
        ? 0
        : THREE.MathUtils.smoothstep(currentScrollProgress, 0.18, 0.7) * 0.84;
      if (isMobile) {
        astronautWrap.position.set(
          globeX - 1.78 * observatoryScale,
          globeY - 0.48 * observatoryScale,
          0.2,
        );
        astronautWrap.scale.setScalar(0.54);
        tetherTargetX = globeX - 1.22 * observatoryScale;
        tetherTargetY = globeY - 0.1 * observatoryScale;
      } else {
        astronautWrap.position.set(
          globeX - 2.55 * observatoryScale,
          globeY - 0.6 * observatoryScale + openingAstronautLift,
          0.2,
        );
        astronautWrap.scale.setScalar(0.95);
        tetherTargetX = globeX - 1.55 * observatoryScale;
        tetherTargetY = globeY - 0.15 * observatoryScale;
      }
      const astronautScale = astronautWrap.scale.x || 1;
      astronaut.setAnchorTarget(
        new THREE.Vector3(
          (tetherTargetX - astronautWrap.position.x) / astronautScale,
          (tetherTargetY - astronautWrap.position.y) / astronautScale,
          0,
        ),
      );
      astronautWrap.visible = currentJourneyStage !== "explore";

      // Explicitly restore petal, ring, globe, volume points visibility on Home
      for (let i = 0; i < petalPivots.length; i++) {
        const pivot = petalPivots[i];
        if (pivot) pivot.visible = true;
      }
      ringGroup.visible = true;
      globeMesh.visible = true;
      volPoints.visible = true;

      // Hide all route sculptures on Home
      for (const group of Object.values(routeSculptures)) {
        group.visible = false;
      }
      interiorGroup.visible = true;
    } else {
      // Non-Home Routes
      observatoryGroup.position.set(0, 0, 0);
      observatoryGroup.scale.setScalar(1.0); // scale MUST reset to 1 on nonhome
      camera.position.set(
        currentParallax.x * 0.2,
        currentParallax.y * 0.2,
        7.2,
      );
      camera.lookAt(0, 0, 0);

      // Route sculptures: visible only on their corresponding route
      for (const [rId, group] of Object.entries(routeSculptures)) {
        group.visible = rId === activeRoute;
      }
      interiorGroup.visible = activeRoute === "memory-library";

      // Every non-home page gets a clean viewport for its own sculpture. Leaving
      // the home petals and globe behind made routes read as unfinished overlays.
      const hideOuterShelter = true;

      if (hideOuterShelter) {
        // Keep the route sculpture legible and isolated from the home hero.
        for (let i = 0; i < petalPivots.length; i++) {
          const pivot = petalPivots[i];
          if (pivot) pivot.visible = false;
        }
        ringGroup.visible = false;
        innerCelestialGroup.visible = false;
        globeMesh.visible = false;
        volPoints.visible = false;
        astronautWrap.visible = false;
      }

      // Astronauts belong to the narrative routes that use a tethered traveler.
      // Other pages are instrument views and should remain visually self-contained.
      const astronautRoute =
        activeRoute === "signal-bridge" ||
        activeRoute === "handoff-workspace" ||
        activeRoute === "recovery";
      astronautWrap.visible = astronautRoute;
      if (astronautRoute) {
        astronautWrap.position.set(
          activeRoute === "signal-bridge" ? -2.2 : -1.8,
          activeRoute === "recovery" ? -0.86 : -0.3,
          0,
        );
        astronautWrap.scale.setScalar(
          activeRoute === "signal-bridge" ? 0.62 : 0.48,
        );
      }

      if (smokyGlassMaterial.uniforms.uOpacity) {
        smokyGlassMaterial.uniforms.uOpacity.value = 0.85;
      }
    }

    applyRouteLayout(activeRoute);
  };

  // Node physics & Connecting Thread positions (time-based dt integration)
  const updateInteriorPhysics = (
    time: number,
    isMotionReduced: boolean,
    dt: number,
  ) => {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    const isInteractive =
      (activeRoute === "home" && currentJourneyStage === "explore") ||
      activeRoute === "memory-library";
    if (memoryDensityPoints) {
      memoryDensityPoints.visible =
        !checkIsLocked() &&
        (activeRoute === "memory-library" ||
          (activeRoute === "home" && currentJourneyStage === "explore"));
    }

    if (isMotionReduced) {
      for (const np of nodePivots) {
        np.mesh.position.copy(np.targetPos);
        np.currentPos.copy(np.targetPos);
        np.velocity.set(0, 0, 0);
      }
      for (const mr of memoryRecordNodes) {
        mr.mesh.position.copy(mr.targetPos);
        mr.currentPos.copy(mr.targetPos);
        mr.velocity.set(0, 0, 0);
      }
    } else {
      observatoryGroup.updateWorldMatrix(true, false);

      let hasRepulsion = false;
      if (isPointerActive && isInteractive) {
        raycaster.setFromCamera(pointerPos, camera);
        if (raycaster.ray.intersectPlane(physicsPlaneZ, physicsRayHit)) {
          physicsLocalHit.copy(physicsRayHit);
          observatoryGroup.worldToLocal(physicsLocalHit);
          hasRepulsion = true;
        }
      }

      for (const np of nodePivots) {
        // Tiny bob as bounded target offset (no cumulative += y drift)
        const bobY = Math.sin(time * 1.2 + np.dest.color) * 0.03;
        physicsTarget.copy(np.targetPos);
        physicsTarget.y += bobY;

        // Spring force: spring k ~ 36
        physicsForce
          .copy(physicsTarget)
          .sub(np.mesh.position)
          .multiplyScalar(36.0);

        // Repel force: repel k ~ 12 * penetration along direction
        if (hasRepulsion) {
          const d = physicsLocalHit.distanceTo(np.mesh.position);
          if (d < 1.1 && d > 0.0001) {
            const penetration = 1.1 - d;
            const repelK = 12.0 * penetration;
            physicsDir.copy(np.mesh.position).sub(physicsLocalHit).normalize();
            physicsForce.addScaledVector(physicsDir, repelK);
          }
        }

        // Acceleration and damping integration: exp(-8 * dt)
        np.velocity.addScaledVector(physicsForce, safeDt);
        np.velocity.multiplyScalar(Math.exp(-8.0 * safeDt));

        // Position integration: mesh.position.addScaledVector(velocity, dt)
        np.mesh.position.addScaledVector(np.velocity, safeDt);
        np.currentPos.copy(np.mesh.position);
      }

      for (let i = 0; i < memoryRecordNodes.length; i++) {
        const mr = memoryRecordNodes[i];
        if (!mr) continue;
        const bobY = Math.sin(time * 1.5 + (i % 5)) * 0.025;
        physicsTarget.copy(mr.targetPos);
        physicsTarget.y += bobY;

        physicsForce
          .copy(physicsTarget)
          .sub(mr.mesh.position)
          .multiplyScalar(36.0);

        if (hasRepulsion) {
          const d = physicsLocalHit.distanceTo(mr.mesh.position);
          if (d < 0.9 && d > 0.0001) {
            const penetration = 0.9 - d;
            const repelK = 12.0 * penetration;
            physicsDir.copy(mr.mesh.position).sub(physicsLocalHit).normalize();
            physicsForce.addScaledVector(physicsDir, repelK);
          }
        }

        mr.velocity.addScaledVector(physicsForce, safeDt);
        mr.velocity.multiplyScalar(Math.exp(-8.0 * safeDt));
        mr.mesh.position.addScaledVector(mr.velocity, safeDt);
        mr.currentPos.copy(mr.mesh.position);
      }
    }

    // Update connecting threads (32-segment curved quadratic bezier arcs)
    for (let t = 0; t < threadPairs.length; t++) {
      const pair = threadPairs[t];
      const line = threadLines[t];
      if (!pair || !line) continue;
      const np1 = nodePivots[pair[0]];
      const np2 = nodePivots[pair[1]];
      if (!np1 || !np2) continue;

      const posAttr = line.geometry.getAttribute(
        "position",
      ) as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;

      const p1 = np1.mesh.position;
      const p2 = np2.mesh.position;
      const midX = (p1.x + p2.x) * 0.5;
      const midY = (p1.y + p2.y) * 0.5 + 0.18;
      const midZ = (p1.z + p2.z) * 0.5 + 0.12;

      for (let s = 0; s <= ARC_SEGMENTS; s++) {
        const u = s / ARC_SEGMENTS;
        const invU = 1.0 - u;
        const w0 = invU * invU;
        const w1 = 2.0 * invU * u;
        const w2 = u * u;

        const idx = s * 3;
        arr[idx] = w0 * p1.x + w1 * midX + w2 * p2.x;
        arr[idx + 1] = w0 * p1.y + w1 * midY + w2 * p2.y;
        arr[idx + 2] = w0 * p1.z + w1 * midZ + w2 * p2.z;
      }
      posAttr.needsUpdate = true;
    }
  };

  // Projected HTML buttons in #orbit-node-labels with shared viewport & edge clamping
  const updateProjectedLabels = (viewport: SharedViewport) => {
    const isHome = activeRoute === "home";
    const isLibrary = activeRoute === "memory-library";
    const isCompact = window.innerWidth <= 1000;

    // Scope interactive constellation labels to Home Explore and Desktop Library only.
    // In compact <=1000px nonhome masthead, hide projected labels altogether.
    const showLabels = isHome
      ? currentJourneyStage === "explore"
      : isLibrary && !isCompact;

    const labelContainer = document.getElementById("orbit-node-labels");
    if (!labelContainer) return;

    if (!showLabels) {
      labelContainer.style.display = "none";
      for (const pNode of projectedNodeElements) {
        pNode.element.style.display = "none";
        pNode.element.setAttribute("tabindex", "-1");
      }
      return;
    }

    labelContainer.style.display = "block";
    const tempV = new THREE.Vector3();
    const placedBoxes: { x: number; y: number; hw: number; hh: number }[] = [];

    for (const pNode of projectedNodeElements) {
      pNode.mesh.getWorldPosition(tempV);
      tempV.project(camera);

      // Frustum clipping / behind camera
      if (tempV.z > 0.98 || tempV.z < -1.0) {
        pNode.element.style.display = "none";
        pNode.element.setAttribute("tabindex", "-1");
        continue;
      }

      // Map NDC to screen coordinates using the active shared viewport
      const rawScreenX = viewport.x + (tempV.x * 0.5 + 0.5) * viewport.width;
      const rawScreenY = viewport.y + (-tempV.y * 0.5 + 0.5) * viewport.height;

      // Keep label geometry cached outside the render loop. Measuring here would
      // force a synchronous layout read for every projected node on every frame.
      pNode.element.style.display = "flex";
      pNode.element.style.maxWidth = "120px";
      pNode.element.style.whiteSpace = "normal";
      pNode.element.style.lineHeight = "1.3";
      pNode.element.style.textTransform = "none";

      const halfLabelWidth = (pNode.labelWidth || 60) * 0.5;
      const halfLabelHeight = (pNode.labelHeight || 24) * 0.5;

      const pad = 12;
      const minX = viewport.x + halfLabelWidth + pad;
      const maxX = viewport.x + viewport.width - halfLabelWidth - pad;

      // Vertical bounds: under header and above bottom controls on home
      const minTop = (isHome ? 76 : 12) + halfLabelHeight;
      const maxBottom =
        (isHome ? viewport.height - 64 : viewport.height - pad) -
        halfLabelHeight;

      if (minX > maxX || minTop > maxBottom) {
        pNode.element.style.display = "none";
        pNode.element.setAttribute("tabindex", "-1");
        continue;
      }

      // If raw projection is significantly outside viewport, cull
      if (
        rawScreenX < viewport.x - 30 ||
        rawScreenX > viewport.x + viewport.width + 30 ||
        rawScreenY < viewport.y - 30 ||
        rawScreenY > viewport.y + viewport.height + 30
      ) {
        pNode.element.style.display = "none";
        pNode.element.setAttribute("tabindex", "-1");
        continue;
      }

      let screenX = Math.max(minX, Math.min(maxX, rawScreenX));
      let screenY = Math.max(minTop, Math.min(maxBottom, rawScreenY));

      // Deterministic overlap suppression / limited vertical offset
      const overlapsAny = (x: number, y: number, hw: number, hh: number) => {
        for (let bIdx = 0; bIdx < placedBoxes.length; bIdx++) {
          const b = placedBoxes[bIdx];
          if (!b) continue;
          if (
            Math.abs(x - b.x) < hw + b.hw + 6 &&
            Math.abs(y - b.y) < hh + b.hh + 6
          ) {
            return true;
          }
        }
        return false;
      };

      if (overlapsAny(screenX, screenY, halfLabelWidth, halfLabelHeight)) {
        // Try limited deterministic vertical offset
        let resolved = false;
        const testDeltas = [
          -(halfLabelHeight * 2 + 6),
          halfLabelHeight * 2 + 6,
          -(halfLabelHeight * 4 + 12),
          halfLabelHeight * 4 + 12,
        ];
        for (let dIdx = 0; dIdx < testDeltas.length; dIdx++) {
          const dy = testDeltas[dIdx];
          if (dy === undefined) continue;
          const testY = screenY + dy;
          if (
            testY >= minTop &&
            testY <= maxBottom &&
            !overlapsAny(screenX, testY, halfLabelWidth, halfLabelHeight)
          ) {
            screenY = testY;
            resolved = true;
            break;
          }
        }

        if (!resolved) {
          // Suppress label so hit targets do not overlap
          pNode.element.style.display = "none";
          pNode.element.setAttribute("tabindex", "-1");
          continue;
        }
      }

      placedBoxes.push({
        x: screenX,
        y: screenY,
        hw: halfLabelWidth,
        hh: halfLabelHeight,
      });

      pNode.element.setAttribute("tabindex", "0");
      pNode.element.style.transform = `translate3d(${screenX.toFixed(1)}px, ${screenY.toFixed(1)}px, 0) translate(-50%, -50%)`;
    }
  };

  // Main Render Frame with Viewport/Scissor setup for persistent multi-route composition
  const renderFrame = (elapsedTime: number, dt = 0.016) => {
    if (!renderer || !canvas || isDisposed || isContextLost) return;

    // Clear entire buffer first to prevent stale canvas bleed across route subviewports
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, canvasWidth, canvasHeight);
    renderer.clear();

    const reducedMotion = checkReducedMotion();

    if (!isManualPaused && !reducedMotion) {
      currentParallax.x += (targetParallax.x - currentParallax.x) * 0.08;
      currentParallax.y += (targetParallax.y - currentParallax.y) * 0.08;
    } else {
      currentParallax.set(0, 0);
    }

    // Update scene stage & route BEFORE activeRoute-dependent isHome / viewport / camera projection / scissor
    updateScrollAndStage(dt);

    const isHome = activeRoute === "home";
    const isMobile = window.innerWidth <= 1000;

    // Shared viewport with DOM coordinates (top-left)
    const viewport = getSharedViewport();

    // 1. Configure camera aspect and projection BEFORE label updates & rendering
    camera.aspect = viewport.width / Math.max(viewport.height, 1);
    camera.updateProjectionMatrix();

    // 2. Set WebGL scissor and viewport
    if (isHome) {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, canvasWidth, canvasHeight);
    } else {
      renderer.setScissorTest(true);
      if (!isMobile) {
        // Desktop: Left 44%
        renderer.setScissor(0, 0, viewport.width, viewport.height);
        renderer.setViewport(0, 0, viewport.width, viewport.height);
      } else {
        // Mobile: top compact route masthead (GL coordinates are bottom-up)
        const subY = canvasHeight - viewport.height;
        renderer.setScissor(0, subY, viewport.width, viewport.height);
        renderer.setViewport(0, subY, viewport.width, viewport.height);
      }
    }

    if (!reducedMotion && !isManualPaused) {
      // Subtle bounded rocking (does NOT turn equatorial ring vertical)
      observatoryGroup.rotation.y = Math.sin(elapsedTime * 0.15) * 0.06;
      strandGroup.rotation.z = elapsedTime * 0.035;
      innerCelestialGroup.rotation.y = elapsedTime * 0.05;
      starPoints.rotation.y = elapsedTime * 0.005;

      // Active route sculpture subtle animation (obeying reducedMotion, manual pause, elapsedTime)
      if (activeRoute === "activity-section") {
        activityGroup.rotation.x = elapsedTime * 0.09;
        activityGroup.rotation.y = Math.sin(elapsedTime * 0.15) * 0.05;
      } else if (activeRoute === "handoff-workspace") {
        const travel = elapsedTime * 0.06;
        for (let i = 0; i < handoffPearls.length; i++) {
          const pearl = handoffPearls[i];
          if (pearl) {
            const u = (i / handoffPearls.length + travel) % 1.0;
            handoffCurve.getPointAt(u, handoffScratchVec);
            pearl.position.copy(handoffScratchVec);
          }
        }
      } else if (activeRoute === "settings") {
        settingsRing1.rotation.y = 0.3 + elapsedTime * 0.02;
        settingsRing2.rotation.x = -0.35 + elapsedTime * 0.025;
        settingsRing3.rotation.z = 0.35 - elapsedTime * 0.03;
      } else if (activeRoute === "review-inbox") {
        reviewGroup.rotation.y = Math.sin(elapsedTime * 0.2) * 0.04;
      } else if (activeRoute === "assistant-profiles") {
        assistantsGroup.position.y = Math.sin(elapsedTime * 0.25) * 0.03;
      } else if (activeRoute === "context-passport") {
        passportRingGroup.rotation.z =
          -0.2 + Math.sin(elapsedTime * 0.2) * 0.04;
      } else if (activeRoute === "signal-bridge") {
        connectionGateway.rotation.z = Math.sin(elapsedTime * 0.18) * 0.03;
      }
    } else {
      observatoryGroup.rotation.set(0, 0, 0);
      if (activeRoute === "handoff-workspace") {
        for (let i = 0; i < handoffPearls.length; i++) {
          const pearl = handoffPearls[i];
          if (pearl) {
            const u = (i / handoffPearls.length) % 1.0;
            handoffCurve.getPointAt(u, handoffScratchVec);
            pearl.position.copy(handoffScratchVec);
          }
        }
      } else if (activeRoute === "settings") {
        settingsRing1.rotation.set(0.4, 0.3, 0.1);
        settingsRing2.rotation.set(-0.35, 0.55, -0.2);
        settingsRing3.rotation.set(0.5, -0.4, 0.35);
      } else if (activeRoute === "activity-section") {
        activityGroup.rotation.set(0, 0, 0);
      } else if (activeRoute === "review-inbox") {
        reviewGroup.rotation.set(0, 0, 0);
      } else if (activeRoute === "assistant-profiles") {
        assistantsGroup.position.set(0, 0, 0);
      } else if (activeRoute === "context-passport") {
        passportRingGroup.rotation.set(0.65, 0.45, -0.2);
      } else if (activeRoute === "signal-bridge") {
        connectionGateway.rotation.set(0.1, 0.25, 0);
      }
    }

    // Small, reversible motion gives each instrument a pulse without turning the
    // observatory into a screensaver. All route detail motion has a static base pose.
    if (!reducedMotion && !isManualPaused) {
      for (const spin of routeSpins) {
        if (!spin.object.visible && !spin.object.parent?.visible) continue;
        const value = spin.base[spin.axis] + elapsedTime * spin.speed;
        spin.object.rotation[spin.axis] = value;
      }
      for (const pulse of routePulses) {
        if (!pulse.object.visible && !pulse.object.parent?.visible) continue;
        const scale = 1 + Math.sin(elapsedTime * 0.9 + pulse.phase) * 0.06;
        pulse.object.scale.copy(pulse.baseScale).multiplyScalar(scale);
      }
    } else {
      for (const spin of routeSpins) spin.object.rotation.copy(spin.base);
      for (const pulse of routePulses) pulse.object.scale.copy(pulse.baseScale);
    }

    astronaut.update(elapsedTime, reducedMotion || isManualPaused);
    updateInteriorPhysics(elapsedTime, reducedMotion || isManualPaused, dt);

    // 4. Update world matrices BEFORE label projection and raycasting
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);

    // 5. Update projected labels with shared viewport
    updateProjectedLabels(viewport);

    // 6. Render
    renderer.render(scene, camera);
  };

  const loop = (now: number) => {
    if (!isRunning || isDisposed || isContextLost) return;
    const dt = Math.min((now - lastFrameTime) * 0.001, 0.1);
    lastFrameTime = now;
    const elapsed = accumulatedTime + (now - lastResumeTime) * 0.001;
    renderFrame(elapsed, dt);
    rafId = requestAnimationFrame(loop);
  };

  const stopAnimation = () => {
    if (!isRunning) return;
    accumulatedTime += (performance.now() - lastResumeTime) * 0.001;
    isRunning = false;
    cancelAnimationFrame(rafId);
  };

  const startAnimation = () => {
    if (isDisposed || isContextLost) return;

    if (checkReducedMotion()) {
      stopAnimation();
      renderFrame(accumulatedTime, 0.016);
      return;
    }

    if (isRunning) return;
    if (isManualPaused || document.hidden) return;

    isRunning = true;
    lastResumeTime = performance.now();
    lastFrameTime = performance.now();
    rafId = requestAnimationFrame(loop);
  };

  const updateVisibilityAndRun = () => {
    if (isDisposed || isContextLost) return;

    if (checkHighContrast() || checkReducedTransparency()) {
      stopAnimation();
      showFallbackOnly();
      return;
    }

    showCanvas();
    resizeCanvas();

    if (checkReducedMotion()) {
      stopAnimation();
      renderFrame(accumulatedTime, 0.016);
      return;
    }

    if (document.hidden || isManualPaused) {
      stopAnimation();
    } else {
      startAnimation();
    }
  };

  // Pointer Tracking & Parallax
  const onPointerMove = (e: PointerEvent) => {
    if (isDisposed || isContextLost || checkReducedMotion() || isManualPaused) {
      isPointerActive = false;
      targetParallax.set(0, 0);
      return;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      isPointerActive = false;
      targetParallax.set(0, 0);
      return;
    }

    const vp = getSharedViewport();
    const clientX = e.clientX - rect.left;
    const clientY = e.clientY - rect.top;

    // Check if pointer is inside active world viewport (e.g. reading pane or below mobile 220px)
    if (
      clientX < vp.x ||
      clientX > vp.x + vp.width ||
      clientY < vp.y ||
      clientY > vp.y + vp.height
    ) {
      isPointerActive = false;
      targetParallax.set(0, 0);
      return;
    }

    isPointerActive = true;
    // Normalize against the active shared viewport
    const normX = ((clientX - vp.x) / vp.width) * 2 - 1;
    const normY = -(((clientY - vp.y) / vp.height) * 2 - 1);

    pointerPos.set(normX, normY);
    targetParallax.set(
      Math.max(-0.55, Math.min(0.55, normX * 0.4)),
      Math.max(-0.55, Math.min(0.55, normY * 0.4)),
    );
  };

  const onPointerLeave = () => {
    isPointerActive = false;
    targetParallax.set(0, 0);
  };

  // Canvas Raycast Click Handler
  const onCanvasClick = (e: MouseEvent) => {
    if (isDisposed || isContextLost) return;
    const isHome = activeRoute === "home";
    const isLibrary = activeRoute === "memory-library";

    let ndcX = 0;
    let ndcY = 0;
    const rect = canvas.getBoundingClientRect();

    if (isHome) {
      ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    } else {
      const isMobile = window.innerWidth <= 1000;
      const clickX = e.clientX - rect.left;
      const clickY = e.clientY - rect.top;

      if (!isMobile) {
        const subW = rect.width * 0.44;
        if (clickX > subW) return; // ignore clicks inside pane
        ndcX = (clickX / subW) * 2 - 1;
        ndcY = -(clickY / rect.height) * 2 + 1;
      } else {
        const subH = Math.min(220, rect.height);
        if (clickY > subH) return; // ignore clicks below top 220px
        ndcX = (clickX / rect.width) * 2 - 1;
        ndcY = -(clickY / subH) * 2 + 1;
      }
    }

    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);

    if (
      (isHome && currentJourneyStage === "explore") ||
      (isLibrary && interiorGroup.visible)
    ) {
      const interactiveMeshes: THREE.Mesh[] = [];
      for (const np of nodePivots) interactiveMeshes.push(np.mesh);
      for (const mr of memoryRecordNodes) interactiveMeshes.push(mr.mesh);

      const hits = raycaster.intersectObjects(interactiveMeshes, false);
      if (hits.length > 0 && hits[0]) {
        const hitMesh = hits[0].object as THREE.Mesh;
        if (hitMesh.userData.hash) {
          window.location.hash = hitMesh.userData.hash;
          return;
        }
        if (hitMesh.userData.memoryId) {
          const memId = hitMesh.userData.memoryId;
          window.location.hash = "#memory-library";
          let targetRow: HTMLButtonElement | null = null;
          const liveRows = document.querySelectorAll<HTMLButtonElement>(
            "#memory-list .memory-row",
          );
          for (let i = 0; i < liveRows.length; i++) {
            const lr = liveRows[i];
            if (lr && lr.dataset.memoryId === memId) {
              targetRow = lr;
              break;
            }
          }
          if (!targetRow && typeof CSS !== "undefined" && CSS.escape) {
            targetRow = document.querySelector<HTMLButtonElement>(
              `#memory-list .memory-row[data-memory-id="${CSS.escape(memId)}"]`,
            );
          }
          if (targetRow) {
            targetRow.click();
          }
          return;
        }
      }
    }

    // On home approach/open: click globe to enter interior
    if (isHome && currentJourneyStage !== "explore") {
      const hits = raycaster.intersectObject(globeMesh, false);
      if (hits.length > 0) {
        const scrollTrack = homeSection.offsetHeight - window.innerHeight;
        const targetTop = homeSection.offsetTop + Math.max(scrollTrack, 0);
        const isAuto = checkReducedMotion() || isManualPaused;
        window.scrollTo({
          top: targetTop,
          behavior: (isAuto ? "instant" : "smooth") as ScrollBehavior,
        });
      }
    }
  };

  const onScroll = () => {
    if (isDisposed || isContextLost) return;
    if (!isRunning) {
      renderFrame(accumulatedTime, 0.016);
    }
  };

  // Orbit Navigation Buttons Setup
  const onOrbitEnterClick = () => {
    const scrollTrack = homeSection.offsetHeight - window.innerHeight;
    const targetTop = homeSection.offsetTop + Math.max(scrollTrack, 0);
    const isAuto = checkReducedMotion() || isManualPaused;
    window.scrollTo({
      top: targetTop,
      behavior: (isAuto ? "instant" : "smooth") as ScrollBehavior,
    });
  };

  const onOrbitReturnClick = () => {
    const isAuto = checkReducedMotion() || isManualPaused;
    window.scrollTo({
      top: homeSection.offsetTop,
      behavior: (isAuto ? "instant" : "smooth") as ScrollBehavior,
    });
  };

  let boundOrbitEnter: HTMLButtonElement | null = null;
  let boundOrbitReturn: HTMLButtonElement | null = null;

  const setupOrbitButtons = () => {
    const orbitEnter = document.getElementById(
      "orbit-enter",
    ) as HTMLButtonElement | null;
    const orbitReturn = document.getElementById(
      "orbit-return",
    ) as HTMLButtonElement | null;

    if (orbitEnter && orbitEnter !== boundOrbitEnter) {
      if (boundOrbitEnter) {
        boundOrbitEnter.removeEventListener("click", onOrbitEnterClick);
      }
      orbitEnter.addEventListener("click", onOrbitEnterClick);
      boundOrbitEnter = orbitEnter;
    }

    if (orbitReturn && orbitReturn !== boundOrbitReturn) {
      if (boundOrbitReturn) {
        boundOrbitReturn.removeEventListener("click", onOrbitReturnClick);
      }
      orbitReturn.addEventListener("click", onOrbitReturnClick);
      boundOrbitReturn = orbitReturn;
    }
  };

  setupOrbitButtons();

  // Motion Toggle Button
  const onToggleClick = () => {
    isManualPaused = !isManualPaused;
    const pausedStr = isManualPaused ? "true" : "false";
    toggleBtn?.setAttribute("aria-pressed", pausedStr);
    toggleBtn?.setAttribute("data-motion-paused", pausedStr);
    toggleBtn?.setAttribute("data-paused", pausedStr);
    if (toggleBtn) {
      toggleBtn.textContent = isManualPaused ? "Resume motion" : "Pause motion";
    }
    homeHeadline?.setAttribute("data-motion-paused", pausedStr);
    homeHeadline?.setAttribute("data-paused", pausedStr);
    homeSection.setAttribute("data-motion-paused", pausedStr);
    homeSection.setAttribute("data-paused", pausedStr);

    if (isManualPaused) {
      stopAnimation();
    } else {
      startAnimation();
    }
  };

  if (toggleBtn) {
    toggleBtn.setAttribute("aria-pressed", "false");
    toggleBtn.setAttribute("data-motion-paused", "false");
    toggleBtn.setAttribute("data-paused", "false");
    homeHeadline?.setAttribute("data-motion-paused", "false");
    homeHeadline?.setAttribute("data-paused", "false");
    homeSection.setAttribute("data-motion-paused", "false");
    homeSection.setAttribute("data-paused", "false");
    toggleBtn.addEventListener("click", onToggleClick);
  }

  // WebGL Context Loss Handlers
  const onContextLost = (e: Event) => {
    e.preventDefault();
    isContextLost = true;
    stopAnimation();
    showFallbackOnly();
  };

  const onContextRestored = () => {
    isContextLost = false;
    showCanvas();
    updateVisibilityAndRun();
  };

  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  // Observers
  let isVisibleInViewport = true;
  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        isVisibleInViewport = entry.isIntersecting;
        if (isVisibleInViewport) {
          updateVisibilityAndRun();
        } else {
          stopAnimation();
        }
      }
    },
    { threshold: 0.05 },
  );
  intersectionObserver.observe(stage);

  const resizeObserver = new ResizeObserver(() => {
    resizeCanvas();
    measureProjectedLabels();
    if (!isRunning && isVisibleInViewport && !isContextLost) {
      renderFrame(accumulatedTime, 0.016);
    }
  });
  resizeObserver.observe(stage);

  // Font loading can change label width without a viewport resize. Rebuild the
  // cached bounds once the document typography settles.
  const fontReady = document.fonts?.ready;
  if (fontReady) {
    void fontReady.then(() => {
      if (!isDisposed) measureProjectedLabels();
    });
  }

  const mutationObserver = new MutationObserver(() => {
    setupOrbitButtons();
    updateMemoryRecordNodes();
    updateVisibilityAndRun();
    // Render on route change even when paused
    if (!isRunning && !isContextLost) {
      renderFrame(accumulatedTime, 0.016);
    }
  });

  mutationObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [
      "data-theme",
      "data-reduced-motion",
      "data-reduced-transparency",
      "data-high-contrast",
    ],
  });

  mutationObserver.observe(document.body, {
    attributes: true,
    attributeFilter: ["data-page"],
  });

  mutationObserver.observe(homeSection, {
    attributes: true,
    attributeFilter: ["data-page-hidden"],
  });

  const onVisibilityChange = () => {
    if (document.hidden) {
      stopAnimation();
    } else {
      updateVisibilityAndRun();
    }
  };

  const motionQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  const transQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-transparency: reduce)")
      : null;
  const contrastQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(forced-colors: active)")
      : null;

  const onMediaChange = () => {
    updateVisibilityAndRun();
  };

  motionQuery?.addEventListener("change", onMediaChange);
  transQuery?.addEventListener("change", onMediaChange);
  contrastQuery?.addEventListener("change", onMediaChange);

  const onWindowResize = () => {
    resizeCanvas();
    measureProjectedLabels();
    if (!isRunning && isVisibleInViewport && !isContextLost) {
      renderFrame(accumulatedTime, 0.016);
    }
  };

 window.addEventListener("pointermove", onPointerMove, { passive: true });
  const onOwnerStateChange = () => updateMemoryRecordNodes();
  window.addEventListener("memori-owner-state", onOwnerStateChange);
  canvas.addEventListener("pointerleave", onPointerLeave, { passive: true });
  canvas.addEventListener("click", onCanvasClick);
  const onSceneInspect = () => {
    const guideRoute =
      activeRoute === "signal-bridge" ? "connection-page" : activeRoute;
    const guide = document.querySelector<HTMLElement>(
      `[data-guide-for="${guideRoute}"]`,
    );
    if (!guide) return;
    guide.scrollIntoView({ behavior: "smooth", block: "start" });
    window.requestAnimationFrame(() => {
      guide
        .querySelector<HTMLButtonElement>(
          '.atlas-workflow-stage[aria-selected="true"]',
        )
        ?.focus({ preventScroll: true });
    });
  };
  sceneInspectButton?.addEventListener("click", onSceneInspect);
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onWindowResize);
  document.addEventListener("visibilitychange", onVisibilityChange);

  const onPageHide = () => {
    stopAnimation();
  };

  const onPageShow = (e: PageTransitionEvent) => {
    if (e.persisted) {
      updateVisibilityAndRun();
    }
  };

  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);

  updateVisibilityAndRun();

  // Cleanup Function
  const cleanup = () => {
    if (isDisposed) return;
    isDisposed = true;

    stopAnimation();
    intersectionObserver.disconnect();
    resizeObserver.disconnect();
    mutationObserver.disconnect();
    if (memoryListObserver) {
      memoryListObserver.disconnect();
    }

    motionQuery?.removeEventListener("change", onMediaChange);
    transQuery?.removeEventListener("change", onMediaChange);
    contrastQuery?.removeEventListener("change", onMediaChange);

    canvas.removeEventListener("webglcontextlost", onContextLost);
    canvas.removeEventListener("webglcontextrestored", onContextRestored);
   window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("memori-owner-state", onOwnerStateChange);
   window.removeEventListener("memori-memory-map", onMemoryMap);
    canvas.removeEventListener("pointerleave", onPointerLeave);
    canvas.removeEventListener("click", onCanvasClick);
    sceneInspectButton?.removeEventListener("click", onSceneInspect);
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", onWindowResize);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("pageshow", onPageShow);

    if (toggleBtn) {
      toggleBtn.removeEventListener("click", onToggleClick);
    }
    if (boundOrbitEnter) {
      boundOrbitEnter.removeEventListener("click", onOrbitEnterClick);
    }
    if (boundOrbitReturn) {
      boundOrbitReturn.removeEventListener("click", onOrbitReturnClick);
    }

    for (const item of disposables) {
      try {
        item.dispose();
      } catch {
        // Safe ignore
      }
    }

    if (renderer) {
      renderer.dispose();
    }
  };

  return cleanup;
}
