import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export interface AstronautController {
  group: THREE.Group;
  tetherLine: THREE.Line;
  update: (time: number, isReducedMotion: boolean) => void;
  setAnchorTarget: (target: THREE.Vector3) => void;
  setPose: (pos: THREE.Vector3, rot?: THREE.Euler, scale?: number) => void;
  dispose: () => void;
}

function disposeHierarchy(object: THREE.Object3D): void {
  object.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      if (mesh.geometry) {
        mesh.geometry.dispose();
      }
      if (mesh.material) {
        if (Array.isArray(mesh.material)) {
          for (const mat of mesh.material) {
            disposeMaterial(mat);
          }
        } else {
          disposeMaterial(mesh.material);
        }
      }
    }
  });
}

function disposeMaterial(material: THREE.Material): void {
  const matObj = material as unknown as Record<string, unknown>;
  for (const key of Object.keys(matObj)) {
    const value = matObj[key];
    if (
      value &&
      typeof value === "object" &&
      "isTexture" in value &&
      (value as { isTexture: boolean }).isTexture &&
      "dispose" in value &&
      typeof (value as { dispose: unknown }).dispose === "function"
    ) {
      (value as { dispose: () => void }).dispose();
    }
  }
  material.dispose();
}

export function createProceduralAstronaut(): AstronautController {
  const group = new THREE.Group();
  group.name = "orbital-astronaut";

  // Natural EVA drift base pose: angled diagonally toward observatory with gentle pitch & roll
  const basePosition = new THREE.Vector3(0, -1.5, 0.8);
  const baseRotation = new THREE.Euler(0.28, 0.42, -0.22);
  const targetPosition = basePosition.clone();
  const targetRotation = baseRotation.clone();
  let currentScale = 1.0;

  group.position.copy(basePosition);
  group.rotation.copy(baseRotation);
  group.updateMatrix();

  let isDisposed = false;
  const disposables: { dispose: () => void }[] = [];

  const trackGeom = <T extends THREE.BufferGeometry>(geom: T): T => {
    disposables.push(geom);
    return geom;
  };

  const trackMat = <T extends THREE.Material>(mat: T): T => {
    disposables.push(mat);
    return mat;
  };

  // 1. Procedural Fallback in zero-gravity Neutral Body Posture (NBP)
  let fallbackGroup: THREE.Group | null = new THREE.Group();
  fallbackGroup.name = "astronaut-procedural-fallback";

  const fallbackSuitMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xeeece6,
      roughness: 0.42,
      metalness: 0.12,
    }),
  );

  const fallbackVisorMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x12141a,
      roughness: 0.04,
      metalness: 0.92,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    }),
  );

  const fallbackAccentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x3a424e,
      roughness: 0.5,
      metalness: 0.35,
    }),
  );

  // Helmet & reflective visor
  const fbHelmet = new THREE.Mesh(
    trackGeom(new THREE.SphereGeometry(0.22, 18, 16)),
    fallbackSuitMat,
  );
  fbHelmet.position.set(0, 0.46, 0.02);
  fallbackGroup.add(fbHelmet);

  const fbVisor = new THREE.Mesh(
    trackGeom(
      new THREE.SphereGeometry(0.18, 16, 14, 0, Math.PI * 2, 0, Math.PI * 0.5),
    ),
    fallbackVisorMat,
  );
  fbVisor.position.set(0, 0.48, 0.08);
  fbVisor.rotation.x = Math.PI * 0.46;
  fallbackGroup.add(fbVisor);

  // Torso angled slightly forward
  const fbTorso = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.42, 0.48, 0.3)),
    fallbackSuitMat,
  );
  fbTorso.position.set(0, 0.06, 0);
  fbTorso.rotation.x = 0.08;
  fallbackGroup.add(fbTorso);

  // Life support backpack
  const fbPack = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.38, 0.46, 0.22)),
    fallbackAccentMat,
  );
  fbPack.position.set(0, 0.09, -0.23);
  fbPack.rotation.x = 0.08;
  fallbackGroup.add(fbPack);

  // Limbs in zero-g natural flex (elbows bent, knees trailing)
  const fbLeftArm = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.06, 0.055, 0.38, 10)),
    fallbackSuitMat,
  );
  fbLeftArm.position.set(-0.28, 0.1, 0.06);
  fbLeftArm.rotation.set(0.45, 0.15, 0.4);
  fallbackGroup.add(fbLeftArm);

  const fbRightArm = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.06, 0.055, 0.38, 10)),
    fallbackSuitMat,
  );
  fbRightArm.position.set(0.28, 0.08, -0.02);
  fbRightArm.rotation.set(-0.25, -0.2, -0.38);
  fallbackGroup.add(fbRightArm);

  // Legs trailing in zero-g
  const fbLeftLeg = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.08, 0.07, 0.48, 10)),
    fallbackSuitMat,
  );
  fbLeftLeg.position.set(-0.14, -0.42, -0.06);
  fbLeftLeg.rotation.set(-0.35, 0.08, 0.12);
  fallbackGroup.add(fbLeftLeg);

  const fbRightLeg = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.08, 0.07, 0.48, 10)),
    fallbackSuitMat,
  );
  fbRightLeg.position.set(0.14, -0.44, 0.04);
  fbRightLeg.rotation.set(0.18, -0.06, -0.1);
  fallbackGroup.add(fbRightLeg);

  group.add(fallbackGroup);
  group.userData.assetState = "loading";

  // 2. Umbilical Tether Line setup (catenary curve in shared coordinate space)
  const tetherSegments = 36;
  const tetherPositions = new Float32Array((tetherSegments + 1) * 3);
  const tetherGeom = trackGeom(new THREE.BufferGeometry());
  tetherGeom.setAttribute(
    "position",
    new THREE.BufferAttribute(tetherPositions, 3),
  );

  const tetherMaterial = trackMat(
    new THREE.LineBasicMaterial({
      color: 0xf5dba8,
      transparent: true,
      opacity: 0.96,
      depthTest: false,
    }),
  );

  const tetherLine = new THREE.Line(tetherGeom, tetherMaterial);
  tetherLine.frustumCulled = false;
  tetherLine.renderOrder = 3;

  // Local backpack socket on astronaut
  const tetherSocketLocal = new THREE.Vector3(0, 0.16, -0.28);
  const tetherAnchorTarget = new THREE.Vector3(1.2, 0.2, 0);

  // 3. Load same-origin GLB model
  let loadedModelGroup: THREE.Group | null = null;
  const loadingManager = new THREE.LoadingManager();
  loadingManager.addHandler(
    /^data:image\//,
    new THREE.TextureLoader(loadingManager),
  );
  const gltfLoader = new GLTFLoader(loadingManager);

  gltfLoader.load(
    "/assets/astronaut.glb",
    (gltf) => {
      if (isDisposed) {
        disposeHierarchy(gltf.scene);
        return;
      }

      if (fallbackGroup) {
        group.remove(fallbackGroup);
        disposeHierarchy(fallbackGroup);
        fallbackGroup = null;
      }

      const model = gltf.scene;
      model.name = "gltf-astronaut-scene";

      // Normalize loaded scene height to 1.35 world units via Box3 and center
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      box.getSize(size);
      const center = new THREE.Vector3();
      box.getCenter(center);

      const height = size.y || 1;
      const targetHeight = 1.35;
      const scale = targetHeight / height;

      const modelPivot = new THREE.Group();
      modelPivot.name = "astronaut-model-pivot";
      model.position.set(
        -center.x * scale,
        -center.y * scale,
        -center.z * scale,
      );
      model.scale.setScalar(scale);

      // Apply expressive zero-g drift orientation inside pivot:
      // Body angled diagonally toward the observatory, trailing legs slightly back
      model.rotation.set(0.24, 0.38, -0.2);

      modelPivot.add(model);

      loadedModelGroup = modelPivot;
      group.add(modelPivot);
      group.userData.assetState = "loaded";

      // Trigger one-frame redraw if renderer was paused
      try {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("resize"));
        }
      } catch {
        // noop
      }
    },
    undefined,
    () => {
      if (!isDisposed) {
        group.userData.assetState = "fallback";
      }
    },
  );

  const setAnchorTarget = (target: THREE.Vector3): void => {
    tetherAnchorTarget.copy(target);
  };

  const setPose = (
    pos: THREE.Vector3,
    rot?: THREE.Euler,
    scale = 1.0,
  ): void => {
    targetPosition.copy(pos);
    if (rot) {
      targetRotation.copy(rot);
    }
    currentScale = scale;
    group.scale.setScalar(currentScale);
  };

  const update = (time: number, isReducedMotion: boolean): void => {
    if (!isReducedMotion) {
      // Natural, multi-frequency microgravity drift
      const bobY = Math.sin(time * 0.38) * 0.045 + Math.cos(time * 0.18) * 0.02;
      const bobX =
        Math.cos(time * 0.28) * 0.035 + Math.sin(time * 0.12) * 0.015;
      const bobZ = Math.sin(time * 0.22) * 0.03;

      // Smoothly approach target position
      basePosition.lerp(targetPosition, 0.08);

      group.position.set(
        basePosition.x + bobX,
        basePosition.y + bobY,
        basePosition.z + bobZ,
      );

      // Subtle rotational rocking (pitch, yaw, roll)
      const pitch =
        Math.sin(time * 0.25) * 0.035 + Math.cos(time * 0.14) * 0.02;
      const yaw = Math.sin(time * 0.19) * 0.04;
      const roll = Math.cos(time * 0.22) * 0.03;

      group.rotation.set(
        targetRotation.x + pitch,
        targetRotation.y + yaw,
        targetRotation.z + roll,
      );
    } else {
      basePosition.copy(targetPosition);
      group.position.copy(targetPosition);
      group.rotation.copy(targetRotation);
    }

    // Shared parent coordinate system calculation for umbilical tether
    group.updateMatrix();
    const start = tetherSocketLocal.clone().applyMatrix4(group.matrix);
    const end = tetherAnchorTarget;

    const posAttr = tetherGeom.getAttribute(
      "position",
    ) as THREE.BufferAttribute;
    const array = posAttr.array as Float32Array;

    // Graceful gravitational/catenary curve with subtle harmonic ripple
    for (let i = 0; i <= tetherSegments; i++) {
      const alpha = i / tetherSegments;
      // Catenary sag peaking near 40% along line
      const sag =
        Math.sin(Math.PI * Math.pow(alpha, 0.85)) *
        -0.38 *
        Math.min(1.5, start.distanceTo(end) * 0.4);
      const wave = isReducedMotion
        ? 0
        : Math.sin(alpha * 6.0 - time * 0.9) * 0.03 * Math.sin(alpha * Math.PI);

      const x = THREE.MathUtils.lerp(start.x, end.x, alpha) + wave * 0.35;
      const y = THREE.MathUtils.lerp(start.y, end.y, alpha) + sag + wave;
      const z = THREE.MathUtils.lerp(start.z, end.z, alpha) + wave * 0.25;

      const idx = i * 3;
      array[idx] = x;
      array[idx + 1] = y;
      array[idx + 2] = z;
    }
    posAttr.needsUpdate = true;
  };

  const dispose = (): void => {
    if (isDisposed) return;
    isDisposed = true;

    if (fallbackGroup) {
      group.remove(fallbackGroup);
      disposeHierarchy(fallbackGroup);
      fallbackGroup = null;
    }

    if (loadedModelGroup) {
      group.remove(loadedModelGroup);
      disposeHierarchy(loadedModelGroup);
      loadedModelGroup = null;
    }

    for (const item of disposables) {
      item.dispose();
    }
    disposables.length = 0;
  };

  // Initialize tether line with initial pose to prevent stale start
  update(0, true);

  return {
    group,
    tetherLine,
    update,
    setAnchorTarget,
    setPose,
    dispose,
  };
}
