import * as THREE from 'three';
import { sampleWorldGroundHeight } from './physics';
import { ActiveHumanoidRagdoll, RagdollEngine } from './ragdoll';
import { HumanDummyBoxingStance } from './locomotion/dummyStance';
import { createHumanDummyRig } from './playerModel';
import { ProceduralTextureSet } from './textures';
import {
  FightingDummy,
  HitBodyPart,
  HitBodyPartPoints,
  LadderVolume,
  SurfaceType,
  SwingingDoor,
  WorldBoxCollider,
  WorldSweeper,
} from './types';

export interface WorldEnvironment {
  group: THREE.Group;
  colliders: WorldBoxCollider[];
  ladders: LadderVolume[];
  doors: SwingingDoor[];
  dummies: FightingDummy[];
  sweepers: WorldSweeper[];
  getBaseSurfaceAt: (x: number, z: number) => SurfaceType;
  dispose: () => void;
}

export function createSanAndreasWorld(
  textures: ProceduralTextureSet,
  ragdollEngine?: RagdollEngine
): WorldEnvironment {
  const group = new THREE.Group();
  const colliders: WorldBoxCollider[] = [];
  const ladders: LadderVolume[] = [];
  const doors: SwingingDoor[] = [];
  const dummies: FightingDummy[] = [];
  const sweepers: WorldSweeper[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const geometrySet = new Set<THREE.BufferGeometry>();
  const sharedGeos = new Map<string, THREE.BufferGeometry>();
  const materials: THREE.Material[] = [];
  const extraTextures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    if (!geometrySet.has(g)) {
      geometrySet.add(g);
      geometries.push(g);
    }
    return g;
  };
  const sharedGeo = <T extends THREE.BufferGeometry>(key: string, create: () => T): T => {
    let g = sharedGeos.get(key) as T | undefined;
    if (!g) {
      g = trackGeo(create());
      sharedGeos.set(key, g);
    }
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => (materials.push(m), m);
  const trackTex = <T extends THREE.Texture>(t: T): T => (extraTextures.push(t), t);
  const mat = (opts: THREE.MeshStandardMaterialParameters) => trackMat(new THREE.MeshStandardMaterial(opts));
  const addMesh = (
    geo: THREE.BufferGeometry,
    material: THREE.Material,
    parent: THREE.Object3D = group,
    x = 0,
    y = 0,
    z = 0,
    cast = true,
    receive = true,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(trackGeo(geo), material);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    m.castShadow = cast;
    m.receiveShadow = receive;
    parent.add(m);
    return m;
  };
  const addCol = (
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number,
    climbable = false,
    surface: SurfaceType = 'concrete'
  ) => colliders.push({ minX, maxX, minY, maxY, minZ, maxZ, climbable, surface });

  // Materials
  const polyOffset = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 };
  const grassMat = mat({ map: textures.grass, roughness: 0.94, metalness: 0.0 });
  const asphaltMat = mat({ map: textures.asphalt, roughness: 0.88, metalness: 0.04 });
  const culDeSacMat = mat({ map: textures.asphalt, roughness: 0.88, metalness: 0.04, ...polyOffset });
  const concreteMat = mat({ map: textures.concrete, roughness: 0.84, metalness: 0.02 });
  const woodMat = mat({ map: textures.wood, roughness: 0.86, metalness: 0.0 });
  const brownTileMat = mat({ map: textures.brownTile, roughness: 0.84, metalness: 0.02 });
  const crateMat = mat({ map: textures.crate, roughness: 0.78, metalness: 0.04 });
  const brickMat = mat({ color: 0x8f4938, roughness: 0.88, metalness: 0.02 });
  const steelMat = mat({ color: 0x3b4248, roughness: 0.44, metalness: 0.68 });
  const ladderRungMat = mat({ color: 0xd0a236, roughness: 0.42, metalness: 0.45 });
  const paintYellowMat = mat({ color: 0xdeb13c, roughness: 0.78, ...polyOffset });
  const paintWhiteMat = mat({ color: 0xe9e6dc, roughness: 0.78, ...polyOffset });
  const palmTrunkMat = mat({ color: 0x6f5741, roughness: 0.92, flatShading: true });
  const palmFrondMat = mat({ color: 0x3b6c30, roughness: 0.76, side: THREE.DoubleSide, flatShading: true });
  const hillMat = mat({ color: 0x766c55, roughness: 0.96, flatShading: true });

  // Helper to add a visual box + exact 1:1 physics AABB collider
  const addBoxCollider = (
    cx: number,
    baseY: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    m: THREE.Material,
    climbable = true,
    surface: SurfaceType = 'concrete'
  ): THREE.Mesh => {
    const mesh = addMesh(new THREE.BoxGeometry(w, h, d), m, group, cx, baseY + h / 2, cz, true, true);
    addCol(cx - w / 2, cx + w / 2, baseY, baseY + h, cz - d / 2, cz + d / 2, climbable, surface);
    return mesh;
  };

  // 1. Extended Ground Terrain + Hills
  addMesh(new THREE.PlaneGeometry(340, 340), grassMat, group, 0, 0, 0, false, true, -Math.PI / 2);
  for (const [hx, hz, hw, hh, hd] of [
    [-95, -90, 55, 22, 42],
    [-25, -110, 80, 28, 45],
    [65, -102, 75, 24, 48],
    [110, -20, 48, 19, 85],
    [-115, 25, 46, 17, 92],
    [15, 115, 95, 21, 44],
  ]) {
    addMesh(
      new THREE.ConeGeometry(Math.max(hw, hd) * 0.68, hh, 7),
      hillMat,
      group,
      hx,
      hh * 0.42,
      hz,
      false,
      false
    ).scale.set(1.2, 1, 0.9);
  }

  // 2. Ganton Cul-de-Sac Asphalt Road + 50m Sprint Straightaway
  addMesh(new THREE.PlaneGeometry(66, 11), asphaltMat, group, -19, 0.02, 0, false, true, -Math.PI / 2);
  addMesh(new THREE.CircleGeometry(14.5, 28), culDeSacMat, group, 22, 0.022, 0, false, true, -Math.PI / 2);
  const yellowStripeGeo = new THREE.PlaneGeometry(2.4, 0.22);
  for (let x = -46; x <= 12; x += 5) {
    addMesh(yellowStripeGeo, paintYellowMat, group, x, 0.044, 0, false, false, -Math.PI / 2);
  }
  const whiteMarkerGeo = new THREE.PlaneGeometry(0.28, 3.2);
  for (let i = 0; i <= 4; i++) {
    addMesh(whiteMarkerGeo, paintWhiteMat, group, -40 + i * 10, 0.046, -3.2, false, false, -Math.PI / 2);
  }

  // 3-6. Sidewalks, Backyard Fences & Low Brick Walls, and Stepped Parkour Crates
  const staticBoxes: [number, number, number, number, number, number, THREE.Material, boolean, SurfaceType][] = [
    [-14, 0, -8.5, 72, 0.14, 6.0, concreteMat, false, 'concrete'],
    [-14, 0, 8.5, 72, 0.14, 6.0, concreteMat, false, 'concrete'],
    [-26, 0.14, -13.5, 8.5, 1.35, 0.28, woodMat, true, 'wood'],
    [-4, 0.14, -13.5, 5.2, 1.35, 0.28, woodMat, true, 'wood'],
    [18, 0.14, -13.5, 6.5, 0.85, 0.36, brickMat, true, 'concrete'],
    [10, 0.14, 12.2, 11.0, 1.15, 0.36, brickMat, true, 'concrete'],
    [-34, 0.14, -11.5, 2.4, 0.6, 2.4, crateMat, true, 'wood'],
    [-34, 0.14, -14.2, 2.4, 1.35, 2.4, crateMat, true, 'wood'],
    [-34, 0.14, -17.0, 2.6, 2.1, 2.6, crateMat, true, 'wood'],
    [-34, 0.14, -20.2, 3.2, 3.1, 3.2, concreteMat, true, 'concrete'],
    [16.0, 0.02, 5.2, 1.8, 0.78, 1.8, crateMat, true, 'wood'],
    [19.3, 0.02, 5.2, 1.8, 1.44, 1.8, crateMat, true, 'wood'],
    [23.2, 0.02, 5.2, 2.0, 2.02, 2.0, crateMat, true, 'wood'],
  ];
  for (const b of staticBoxes) addBoxCollider(...b);

  // 6b. Multi-Directional Locomotion & Ragdoll Test Staircases
  const buildStaircase = (
    centerX: number,
    startZ: number,
    baseY: number,
    width: number,
    stepCount: number,
    rise: number,
    run: number,
    treadMat: THREE.Material,
    dirZ: -1 | 1 = -1,
    landingDepth = 2.0,
    openLandingBack = false
  ) => {
    const topH = stepCount * rise;
    const endZ = startZ + dirZ * stepCount * run;
    const stairMinZ = Math.min(startZ, endZ);
    const stairMaxZ = Math.max(startZ, endZ);
    const rampMeta = {
      minX: centerX - width * 0.5,
      maxX: centerX + width * 0.5,
      minZ: stairMinZ,
      maxZ: stairMaxZ,
      startY: baseY + Math.min(0.035, rise * 0.15),
      endY: baseY + topH,
    };
    for (let i = 0; i < stepCount; i++) {
      const h = (i + 1) * rise;
      const cz = startZ + dirZ * (i + 0.5) * run;
      addBoxCollider(centerX, baseY, cz, width, h, run, treadMat, true, 'concrete');
      const stepCollider = colliders[colliders.length - 1];
      stepCollider.isStairStep = true;
      if (i === 0) {
        stepCollider.stairRamp = rampMeta;
      }
    }
    const landingZ = endZ + dirZ * landingDepth * 0.5;
    addBoxCollider(centerX, baseY, landingZ, width, topH, landingDepth, treadMat, true, 'concrete');

    const totalRun = stepCount * run + landingDepth;
    const curbCenterZ = startZ + dirZ * totalRun * 0.5;
    const curbMinZ = Math.min(startZ, startZ + dirZ * totalRun);
    const curbMaxZ = Math.max(startZ, startZ + dirZ * totalRun);
    for (const side of [-1, 1]) {
      const curbX = centerX + side * (width * 0.5 + 0.09);
      addMesh(new THREE.BoxGeometry(0.16, topH + 0.14, totalRun), concreteMat, group, curbX, baseY + (topH + 0.14) * 0.5, curbCenterZ);
      addCol(curbX - 0.08, curbX + 0.08, baseY, baseY + topH + 0.14, curbMinZ, curbMaxZ, true, 'concrete');
    }
    if (!openLandingBack) {
      // Optional visual stop-curb only omitted when open plunge balcony is requested
    }
  };

  // Staircase 1: Normal steps (11 x 0.14m rise, 0.34m run -> 1.68m height)
  buildStaircase(4.2, -11.5, 0.14, 2.6, 11, 0.14, 0.34, concreteMat, -1);
  // Staircase 2: Bigger steps (6 x 0.28m rise, 0.56m run -> 1.82m height)
  buildStaircase(9.4, -11.5, 0.14, 2.8, 6, 0.28, 0.56, woodMat, -1);

  // 6c. Ragdoll Stunt & Physics Test Park
  // (A) 22-Step Grand Concrete Ragdoll Staircase + Open 4.1m Plunge Balcony & Lower Crash Crates (South Yard)
  buildStaircase(-6.0, 11.5, 0.14, 3.8, 22, 0.18, 0.36, concreteMat, 1, 3.0, true);
  // Side concrete step-up / lower crash rails & landing crates behind the Grand Staircase plunge
  addBoxCollider(-6.0, 0.0, 25.0, 4.4, 0.85, 0.36, brickMat, true, 'concrete');
  addBoxCollider(-6.0, 0.0, 28.2, 2.8, 1.45, 2.4, crateMat, true, 'wood');
  // Tiered Drop-Off Ledge Stack (1.6m / 3.0m / 4.6m) next to the Grand Staircase
  addBoxCollider(-13.5, 0.0, 14.5, 3.2, 1.55, 3.2, crateMat, true, 'wood');
  addBoxCollider(-13.5, 0.0, 18.2, 3.4, 3.0, 3.4, concreteMat, true, 'concrete');
  addBoxCollider(-13.5, 0.0, 22.4, 3.8, 4.6, 3.8, concreteMat, true, 'concrete');
  addBoxCollider(-13.5, 0.0, 27.6, 3.6, 0.65, 0.32, woodMat, true, 'wood');

  // (B) North-West Ragdoll Stunt Pad: Low-Trip Hurdle Lane (LOW_TRIP) & Overhead Clotheline Beams (UPPER_BONK)
  addBoxCollider(-14.0, 0, -18.5, 21.0, 0.14, 9.0, concreteMat, false, 'concrete');
  for (const [hx, hHeight, hMat] of [
    [-20.0, 0.38, woodMat],
    [-16.0, 0.58, brickMat],
    [-12.0, 0.78, woodMat],
    [-8.0, 0.98, brickMat],
  ] as const) {
    addBoxCollider(hx, 0.14, -15.5, 0.24, hHeight, 3.4, hMat, true, 'concrete');
  }
  for (const [bx, clearY] of [
    [-19.0, 1.32],
    [-14.5, 1.48],
    [-10.0, 1.64],
  ] as const) {
    const beamH = 0.34;
    const totalColH = clearY + beamH;
    addBoxCollider(bx, 0.14, -22.3, 0.32, totalColH, 0.32, steelMat, false, 'concrete');
    addBoxCollider(bx, 0.14, -18.7, 0.32, totalColH, 0.32, steelMat, false, 'concrete');
    addBoxCollider(bx, 0.14 + clearY, -20.5, 0.38, beamH, 3.92, ladderRungMat, true, 'concrete');
  }

  // (C) South-East Sweeper Gauntlet Concrete Pad (hosts Ankle & Chest/Head Sweepers)
  addBoxCollider(19.5, 0, 17.5, 16.5, 0.022, 9.5, concreteMat, false, 'concrete');

  // 7. Crouch-Only Low-Clearance Underpass Tunnel
  const tunnelX = -24;
  const tunnelZ = 14.5;
  addBoxCollider(tunnelX - 2.2, 0.14, tunnelZ, 0.7, 1.32, 5.0, brickMat, false, 'concrete');
  addBoxCollider(tunnelX + 2.2, 0.14, tunnelZ, 0.7, 1.32, 5.0, brickMat, false, 'concrete');
  addBoxCollider(tunnelX, 1.46, tunnelZ, 5.26, 0.55, 5.14, concreteMat, true, 'concrete');

  // 8. Twin 3x-Height Ganton Lookout Watchtowers with Precision Steel/Wood Ladders
  const towerPadY = 0.14;
  const deckBaseY = 13.96; // 3x original height (4.74m -> 14.22m deck top)
  const deckThick = 0.26;
  const deckTopY = deckBaseY + deckThick; // 14.22m

  const buildWatchtower = (towerX: number, towerZ: number, eastJumpGap: boolean) => {
    addBoxCollider(towerX, 0, towerZ, 4.2, towerPadY, 4.2, concreteMat, false, 'concrete');
    for (const sx of [-1.68, 1.68]) {
      for (const sz of [-1.68, 1.68]) {
        addBoxCollider(towerX + sx, towerPadY, towerZ + sz, 0.3, deckBaseY - towerPadY, 0.3, steelMat, false, 'concrete');
      }
    }

    const span = deckBaseY - towerPadY;
    const braceGeo = sharedGeo('wt_brace', () => new THREE.BoxGeometry(5.15, 0.11, 0.11));
    const tieZGeo = sharedGeo('wt_tie_z', () => new THREE.BoxGeometry(0.14, 0.16, 3.36));
    const tieXGeo = sharedGeo('wt_tie_x', () => new THREE.BoxGeometry(3.36, 0.16, 0.14));
    for (let t = 0; t < 3; t++) {
      const cy = towerPadY + span * ((t * 2 + 1) / 6);
      const flip = t % 2 === 0 ? 1 : -1;
      addMesh(braceGeo, steelMat, group, towerX + 1.68, cy, towerZ, true, false, 0, Math.PI / 2, 0.84 * flip);
      addMesh(braceGeo, steelMat, group, towerX, cy, towerZ - 1.68, true, false, 0, 0, 0.84 * flip);
      addMesh(braceGeo, steelMat, group, towerX, cy, towerZ + 1.68, true, false, 0, 0, -0.84 * flip);
      if (t < 2) {
        const tieY = towerPadY + span * ((t + 1) / 3);
        addMesh(tieZGeo, steelMat, group, towerX + 1.68, tieY, towerZ);
        addMesh(tieXGeo, steelMat, group, towerX, tieY, towerZ - 1.68);
        addMesh(tieXGeo, steelMat, group, towerX, tieY, towerZ + 1.68);
      }
    }

    addBoxCollider(towerX, deckBaseY, towerZ, 3.9, deckThick, 3.9, woodMat, true, 'wood');
    addBoxCollider(towerX, deckTopY, towerZ - 1.85, 3.9, 1.08, 0.2, steelMat, false, 'concrete');
    addBoxCollider(towerX - 1.85, deckTopY, towerZ - 1.43, 0.2, 1.08, 1.04, steelMat, false, 'concrete');
    addBoxCollider(towerX - 1.85, deckTopY, towerZ + 1.43, 0.2, 1.08, 1.04, steelMat, false, 'concrete');
    if (eastJumpGap) {
      addBoxCollider(towerX + 1.85, deckTopY, towerZ - 1.43, 0.2, 1.08, 1.04, steelMat, false, 'concrete');
      addBoxCollider(towerX + 1.85, deckTopY, towerZ + 1.43, 0.2, 1.08, 1.04, steelMat, false, 'concrete');
    } else {
      addBoxCollider(towerX + 1.85, deckTopY, towerZ, 0.2, 1.08, 3.9, steelMat, false, 'concrete');
    }

    const rungX = towerX - 2.08;
    const rungZ = towerZ;
    const railHalfWidth = 0.24;
    const railHeight = deckTopY - towerPadY + 0.76;
    const rungYs: number[] = [];
    for (let ry = 0.34; ry <= deckTopY + 0.04; ry += 0.34) rungYs.push(Number(ry.toFixed(3)));

    const railGeo = sharedGeo('wt_rail', () => new THREE.CylinderGeometry(0.028, 0.028, railHeight, 8));
    const bracketGeo = sharedGeo('wt_bracket', () => new THREE.BoxGeometry(0.18, 0.06, 0.06));
    const rungGeo = sharedGeo('wt_rung', () => new THREE.CylinderGeometry(0.019, 0.019, railHalfWidth * 2, 8));
    for (const side of [-1, 1]) {
      const rz = rungZ + side * railHalfWidth;
      addMesh(railGeo, steelMat, group, rungX, towerPadY + railHeight / 2, rz, true, false);
      for (let by = 2.4; by <= deckTopY - 0.1; by += 2.35) {
        addMesh(bracketGeo, steelMat, group, rungX + 0.08, by, rz, false, false);
      }
      addMesh(bracketGeo, steelMat, group, rungX + 0.08, deckTopY - 0.12, rz, false, false);
      addCol(rungX - 0.032, rungX + 0.032, deckTopY, towerPadY + railHeight, rz - 0.032, rz + 0.032);
    }
    for (const ry of rungYs) {
      addMesh(rungGeo, ladderRungMat, group, rungX, ry, rungZ, true, false, Math.PI / 2);
    }
    addCol(rungX - 0.042, rungX + 0.042, towerPadY, deckTopY, rungZ - railHalfWidth - 0.032, rungZ + railHalfWidth + 0.032);

    ladders.push({ rungX, rungZ, outX: -1, outZ: 0, facingYaw: Math.PI / 2, railHalfWidth, baseY: towerPadY, topY: deckTopY, rungYs });
  };

  buildWatchtower(29.5, 2.5, true);
  buildWatchtower(37.4, 2.5, false);

  // 8b. Set-Distance Parkour & Roll Course (z = -31.0, exact 2.0m / 3.5m / 5.0m / 6.0m gaps + 1.15m Roll Gate)
  {
    const cz = -31.0;
    const deckH = 0.62;
    const deckW = 4.0;

    const addDistanceMarker = (x: number, y: number, z: number, title: string, sub: string) => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 96;
      const ctx2d = c.getContext('2d');
      if (ctx2d) {
        ctx2d.fillStyle = '#181a1f';
        ctx2d.fillRect(0, 0, 256, 96);
        ctx2d.strokeStyle = '#deb13c';
        ctx2d.lineWidth = 4;
        ctx2d.strokeRect(4, 4, 248, 88);
        ctx2d.fillStyle = '#f5f5f4';
        ctx2d.font = '700 30px "Oswald", sans-serif';
        ctx2d.textAlign = 'center';
        ctx2d.fillText(title, 128, 44);
        ctx2d.fillStyle = '#7ce07d';
        ctx2d.font = '600 18px "JetBrains Mono", monospace';
        ctx2d.fillText(sub, 128, 74);
      }
      const tex = trackTex(new THREE.CanvasTexture(c));
      tex.colorSpace = THREE.SRGBColorSpace;
      const signMat = mat({ map: tex, roughness: 0.6, metalness: 0.05 });
      addMesh(sharedGeo('marker_post', () => new THREE.BoxGeometry(0.12, 1.15, 0.12)), steelMat, group, x, y + 0.575, z);
      addMesh(sharedGeo('marker_board', () => new THREE.BoxGeometry(1.5, 0.56, 0.06)), signMat, group, x, y + 1.38, z);
    };

    const courseStripeGeo = new THREE.PlaneGeometry(0.24, deckW - 0.2);

    // Entry step-up + Approach Runway (x: -26.0 .. -20.0)
    addBoxCollider(-26.9, 0, cz, 1.8, 0.30, 2.6, woodMat, true, 'wood');
    addBoxCollider(-23.0, 0, cz, 6.0, deckH, deckW, concreteMat, true, 'concrete');
    addMesh(courseStripeGeo, paintWhiteMat, group, -20.15, deckH + 0.008, cz, false, false, -Math.PI / 2);

    // Gap 1: 2.00m Walk Jump (-20.0 .. -18.0) -> Platform 2 (-18.0 .. -13.0)
    addBoxCollider(-15.5, 0, cz, 5.0, deckH, deckW, concreteMat, true, 'concrete');
    addMesh(courseStripeGeo, paintYellowMat, group, -17.85, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addMesh(courseStripeGeo, paintWhiteMat, group, -13.15, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addDistanceMarker(-19.0, 0, cz - 2.9, '2.0m GAP', 'WALK JUMP');

    // Gap 2: 3.50m Run Jump (-13.0 .. -9.5) -> Platform 3 (-9.5 .. -3.5)
    addBoxCollider(-6.5, 0, cz, 6.0, deckH, deckW, concreteMat, true, 'concrete');
    addMesh(courseStripeGeo, paintYellowMat, group, -9.35, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addMesh(courseStripeGeo, paintWhiteMat, group, -3.65, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addDistanceMarker(-11.25, 0, cz - 2.9, '3.5m GAP', 'RUN JUMP');

    // Gap 3: 5.00m Sprint Jump (-3.5 .. +1.5) -> Platform 4 (+1.5 .. +8.5)
    addBoxCollider(5.0, 0, cz, 7.0, deckH, deckW, concreteMat, true, 'concrete');
    addMesh(courseStripeGeo, paintYellowMat, group, 1.65, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addMesh(courseStripeGeo, paintWhiteMat, group, 8.35, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addDistanceMarker(-1.0, 0, cz - 2.9, '5.0m GAP', 'SPRINT JUMP');

    // 1.15m Roll-Under Gate mounted on Platform 4 (x = 5.0)
    const gateClear = 1.15;
    const beamThick = 0.34;
    addBoxCollider(5.0, deckH, cz - 1.75, 0.32, gateClear + beamThick, 0.32, steelMat, false, 'concrete');
    addBoxCollider(5.0, deckH, cz + 1.75, 0.32, gateClear + beamThick, 0.32, steelMat, false, 'concrete');
    addBoxCollider(5.0, deckH + gateClear, cz, 0.38, beamThick, 3.82, ladderRungMat, true, 'concrete');
    addDistanceMarker(5.0, deckH, cz - 2.75, '1.15m GATE', 'ROLL UNDER (C)');

    // Gap 4: 6.00m Hyper Tap-Sprint / Dive-Roll (+8.5 .. +14.5) -> Platform 5 (+14.5 .. +20.5)
    addBoxCollider(17.5, 0, cz, 6.0, deckH, deckW, concreteMat, true, 'concrete');
    addMesh(courseStripeGeo, paintYellowMat, group, 14.65, deckH + 0.008, cz, false, false, -Math.PI / 2);
    addDistanceMarker(11.5, 0, cz - 2.9, '6.0m GAP', 'TAP-SPRINT / DIVE');

    // Tiered Roll-Drop Ledges east of Platform 5 (1.6m / 2.6m / 3.6m)
    addBoxCollider(22.0, 0, cz, 1.8, 0.85, 2.8, crateMat, true, 'wood');
    addBoxCollider(24.5, 0, cz, 2.8, 1.60, 4.0, crateMat, true, 'wood');
    addBoxCollider(27.6, 0, cz, 2.8, 2.60, 4.0, concreteMat, true, 'concrete');
    addBoxCollider(30.8, 0, cz, 3.0, 3.60, 4.0, concreteMat, true, 'concrete');
    addDistanceMarker(27.6, 0, cz - 2.9, 'ROLL DROPS', '1.6 / 2.6 / 3.6m');
  }

  // 9. Multi-Part Los Santos Palm Trees
  for (const [tx, tz, height, leanAngle, rotY] of [
    [-22, -6.5, 8.2, 0.18, 0.4],
    [-2, -6.5, 8.8, 0.14, 1.9],
    [16, -9.8, 9.2, 0.22, 2.7],
    [31, 9.5, 8.5, 0.16, -0.8],
    [-36, 7.0, 9.0, 0.19, 0.9],
    [-8, 6.8, 8.4, 0.15, -2.1],
  ]) {
    const palm = new THREE.Group();
    palm.position.set(tx, 0.14, tz);
    palm.rotation.y = rotY;
    group.add(palm);

    const sinY = Math.sin(rotY);
    const cosY = Math.cos(rotY);
    const segs = 6;
    const segH = height / segs;
    let curY = 0;
    let curZ = 0;
    for (let i = 0; i < segs; i++) {
      const rBot = 0.24 - i * 0.022;
      const rTop = 0.215 - i * 0.022;
      const tilt = leanAngle * ((i + 0.5) / segs);
      curZ += Math.sin(tilt) * segH * 0.45;
      addMesh(new THREE.CylinderGeometry(rTop, rBot, segH + 0.08, 7), palmTrunkMat, palm, 0, curY + segH * 0.5, curZ, true, false, tilt);
      const wx = tx + sinY * curZ;
      const wz = tz + cosY * curZ;
      const rMid = (rBot + rTop) * 0.5;
      addCol(wx - rMid, wx + rMid, i === 0 ? 0 : 0.14 + curY, 0.14 + curY + segH, wz - rMid, wz + rMid, false, 'wood');
      curY += segH;
    }

    const crown = new THREE.Group();
    crown.position.set(0, curY, curZ);
    palm.add(crown);
    const frondGeo = sharedGeo('palm_frond', () => new THREE.ConeGeometry(0.55, 3.2, 4));
    for (let f = 0; f < 7; f++) {
      const frondPivot = new THREE.Group();
      frondPivot.rotation.y = (f / 7) * Math.PI * 2;
      frondPivot.rotation.x = 0.42 + (f % 2) * 0.18;
      addMesh(frondGeo, palmFrondMat, frondPivot, 0, 0, 1.65, true, false, Math.PI / 2).scale.set(0.9, 1, 0.16);
      crown.add(frondPivot);
    }

    const crownWX = tx + sinY * curZ;
    const crownWY = 0.14 + curY;
    const crownWZ = tz + cosY * curZ;
    addCol(crownWX - 1.35, crownWX + 1.35, crownWY - 0.34, crownWY + 0.14, crownWZ - 1.35, crownWZ + 1.35, false, 'wood');
    addCol(crownWX - 0.55, crownWX + 0.55, crownWY + 0.14, crownWY + 0.38, crownWZ - 0.55, crownWZ + 0.55, false, 'wood');
  }

  // 10. Perimeter Boundary Walls
  const bound = 48;
  const wallH = 1.4;
  addBoxCollider(0, 0, -bound, bound * 2, wallH, 1.2, brickMat, false, 'concrete');
  addBoxCollider(0, 0, bound, bound * 2, wallH, 1.2, brickMat, false, 'concrete');
  addBoxCollider(-bound, 0, 0, 1.2, wallH, bound * 2, brickMat, false, 'concrete');
  addBoxCollider(bound, 0, 0, 1.2, wallH, bound * 2, brickMat, false, 'concrete');

  // 11. Simple Brown Tile Swinging Test Door on North Sidewalk (near spawn)
  {
    const doorX = 2.5;
    const doorCenterZ = -8.2;
    const baseY = 0.14;
    const doorWidth = 1.20;
    const doorHeight = 2.16;
    const doorThick = 0.08;

    // Minimal concrete posts & header to anchor the test doorway
    addBoxCollider(doorX, baseY, doorCenterZ - 0.78, 0.24, 2.36, 0.36, concreteMat, false, 'concrete');
    addBoxCollider(doorX, baseY, doorCenterZ + 0.78, 0.24, 2.36, 0.36, concreteMat, false, 'concrete');
    addBoxCollider(doorX, baseY + 2.18, doorCenterZ, 0.28, 0.20, 1.92, concreteMat, false, 'concrete');

    const hingeX = doorX;
    const hingeZ = doorCenterZ - 0.60;
    const doorPivot = new THREE.Group();
    doorPivot.position.set(hingeX, baseY, hingeZ);
    group.add(doorPivot);

    // Plain brown tile door slab extending along +Z from hinge (0 .. doorWidth)
    const leafGeo = trackGeo(new THREE.BoxGeometry(doorThick, doorHeight - 0.02, doorWidth));
    const leafMesh = new THREE.Mesh(leafGeo, brownTileMat);
    leafMesh.position.set(0, doorHeight * 0.5 + 0.01, doorWidth * 0.5);
    leafMesh.castShadow = true;
    leafMesh.receiveShadow = true;
    doorPivot.add(leafMesh);

    doors.push({
      pivot: doorPivot,
      hingeX,
      hingeZ,
      baseY,
      width: doorWidth,
      height: doorHeight,
      thickness: doorThick,
      closedDirX: 0,
      closedDirZ: 1,
      angle: 0,
      angularVel: 0,
      minAngle: -Math.PI * 0.68,
      maxAngle: Math.PI * 0.68,
    });
  }

  const createHudSprite = (parent: THREE.Object3D, w: number, h: number, x: number, y: number, z: number, sx: number, sy: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const spriteMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true, depthWrite: false });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.position.set(x, y, z);
    sprite.scale.set(sx, sy, 1);
    parent.add(sprite);
    return {
      canvas,
      ctx,
      tex,
      sprite,
      dispose: () => {
        tex.dispose();
        spriteMat.dispose();
      },
    };
  };

  // 12. Fighting Dummy (health-only sparring dummy near spawn)
  {
    const dummyX = 5.5;
    const dummyZ = 2.6;
    const baseY = 0.02;
    const maxHealth = 100;
    const dummyRoot = new THREE.Group();
    dummyRoot.position.set(dummyX, baseY, dummyZ);
    group.add(dummyRoot);

    const rubberMat = mat({ color: 0x1c1f24, roughness: 0.9, metalness: 0.05 });
    const dummyPadRedMat = mat({ color: 0xa62626, roughness: 0.46, metalness: 0.08 });
    const dummyWrapMat = mat({ color: 0x262930, roughness: 0.72, metalness: 0.04 });
    const dummyBandMat = mat({ color: 0xe6dfd0, roughness: 0.65, metalness: 0.02 });

    addMesh(new THREE.CylinderGeometry(0.4, 0.44, 0.11, 14), rubberMat, dummyRoot, 0, 0.055, 0);
    addMesh(new THREE.CylinderGeometry(0.13, 0.17, 0.08, 12), steelMat, dummyRoot, 0, 0.15, 0);

    const bodyPivot = new THREE.Group();
    bodyPivot.position.y = 0.19;
    dummyRoot.add(bodyPivot);
    const visualBody = new THREE.Group();
    visualBody.rotation.y = Math.PI / 2;
    bodyPivot.add(visualBody);

    addMesh(new THREE.CylinderGeometry(0.058, 0.068, 0.56, 10), steelMat, visualBody, 0, 0.28, 0, true, false);
    const collarGeo = new THREE.TorusGeometry(0.078, 0.017, 8, 16);
    for (const cy of [0.12, 0.18]) {
      addMesh(collarGeo, steelMat, visualBody, 0, cy, 0, true, false, Math.PI / 2);
    }
    addMesh(new THREE.CylinderGeometry(0.19, 0.16, 0.34, 14), dummyWrapMat, visualBody, 0, 0.69, 0);
    addMesh(new THREE.CylinderGeometry(0.24, 0.2, 0.46, 14), dummyPadRedMat, visualBody, 0, 1.07, 0);
    addMesh(new THREE.CylinderGeometry(0.246, 0.232, 0.12, 14), dummyBandMat, visualBody, 0, 1.09, 0, true, false);
    const armPadGeo = new THREE.CapsuleGeometry(0.075, 0.15, 5, 10);
    for (const side of [-1, 1]) {
      addMesh(armPadGeo, dummyWrapMat, visualBody, side * 0.255, 1.13, 0.02, true, true, 0.14, 0, side * 0.26);
    }
    addMesh(new THREE.CylinderGeometry(0.072, 0.085, 0.12, 10), rubberMat, visualBody, 0, 1.35, 0, true, false);
    addMesh(new THREE.CapsuleGeometry(0.118, 0.12, 6, 12), dummyPadRedMat, visualBody, 0, 1.54, 0);
    addMesh(new THREE.BoxGeometry(0.15, 0.045, 0.06), dummyWrapMat, visualBody, 0, 1.57, 0.105, true, false);

    const hpHud = createHudSprite(dummyRoot, 256, 64, 0, 2.08, 0, 1.12, 0.28);
    const { canvas: hpCanvas, ctx: hpCtx, tex: hpTex } = hpHud;

    const dummyObj: FightingDummy = {
      id: 'training_dummy_1',
      kind: 'post',
      root: dummyRoot,
      bodyPivot,
      x: dummyX,
      z: dummyZ,
      baseY,
      radius: 0.34,
      height: 1.88,
      health: maxHealth,
      maxHealth,
      infiniteHealth: true,
      tiltX: 0,
      tiltZ: 0,
      tiltVelX: 0,
      tiltVelZ: 0,
      getCombatBodyPartPoints: (out: HitBodyPartPoints) => {
        const cx = dummyObj.x;
        const cz = dummyObj.z;
        const by = dummyObj.baseY;
        const tx = dummyObj.tiltX;
        const tz = dummyObj.tiltZ;
        out.HEAD.set(cx + tx * 1.15, by + 1.54, cz + tz * 1.15);
        out.CHEST.set(cx + tx * 0.85, by + 1.18, cz + tz * 0.85);
        out.STOMACH.set(cx + tx * 0.62, by + 0.90, cz + tz * 0.62);
        out.L_ARM.set(cx + tx * 0.80, by + 1.14, cz + tz * 0.80 + 0.22);
        out.R_ARM.set(cx + tx * 0.80, by + 1.14, cz + tz * 0.80 - 0.22);
        out.L_LEG.set(cx + tx * 0.30, by + 0.46, cz + tz * 0.30 + 0.12);
        out.R_LEG.set(cx + tx * 0.30, by + 0.46, cz + tz * 0.30 - 0.12);
      },
      updateHealthBar: () => {
        if (!hpCtx) return;

        hpCtx.clearRect(0, 0, hpCanvas.width, hpCanvas.height);

        // Dark frame panel (post dummy stays standard bar without damage-dealt readout)
        hpCtx.fillStyle = 'rgba(20, 23, 28, 0.92)';
        hpCtx.fillRect(8, 8, 240, 48);
        hpCtx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
        hpCtx.lineWidth = 2;
        hpCtx.strokeRect(8, 8, 240, 48);

        hpCtx.font = '600 16px "Plus Jakarta Sans", sans-serif';
        hpCtx.fillStyle = '#f5f5f4';
        hpCtx.textAlign = 'left';
        hpCtx.fillText('DUMMY', 18, 28);

        hpCtx.font = '600 16px "JetBrains Mono", monospace';
        hpCtx.textAlign = 'right';
        hpCtx.fillStyle = '#e7e5e4';
        hpCtx.fillText('INF', 238, 28);

        hpCtx.fillStyle = 'rgba(0, 0, 0, 0.8)';
        hpCtx.fillRect(18, 36, 220, 12);

        hpCtx.fillStyle = '#c93434';
        hpCtx.fillRect(18, 36, 220, 12);

        hpTex.needsUpdate = true;
      },
      dispose: hpHud.dispose,
    };
    dummyObj.updateHealthBar();
    dummies.push(dummyObj);
  }

  const getBaseSurfaceAt = (x: number, z: number): SurfaceType => {
    const distCul = Math.hypot(x - 22, z);
    if (distCul <= 14.5 || (x >= -52 && x <= 24 && Math.abs(z) <= 5.5)) {
      return 'asphalt';
    }
    if (x >= -50 && x <= 22 && (Math.abs(z + 8.5) <= 3.0 || Math.abs(z - 8.5) <= 3.0)) {
      return 'concrete';
    }
    return 'grass';
  };

  const sampleWorldGround = (x: number, z: number, refY: number): number =>
    sampleWorldGroundHeight(colliders, getBaseSurfaceAt, x, z, refY);

  const resolveStandClearance = (
    x: number,
    z: number,
    floorY: number,
    radius: number
  ): { x: number; z: number } => {
    let rx = THREE.MathUtils.clamp(x, -44, 44);
    let rz = THREE.MathUtils.clamp(z, -44, 44);
    for (let pass = 0; pass < 4; pass++) {
      for (const box of colliders) {
        if (box.maxY <= floorY + 0.28 || box.minY >= floorY + 1.78) continue;
        const cx = THREE.MathUtils.clamp(rx, box.minX, box.maxX);
        const cz = THREE.MathUtils.clamp(rz, box.minZ, box.maxZ);
        const dx = rx - cx;
        const dz = rz - cz;
        const distSq = dx * dx + dz * dz;
        if (distSq < radius * radius) {
          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const pen = radius - dist;
            rx += (dx / dist) * pen;
            rz += (dz / dist) * pen;
          } else {
            const penLeft = Math.abs(rx - box.minX);
            const penRight = Math.abs(box.maxX - rx);
            const penFront = Math.abs(rz - box.minZ);
            const penBack = Math.abs(box.maxZ - rz);
            const m = Math.min(penLeft, penRight, penFront, penBack);
            if (m === penLeft) rx = box.minX - radius;
            else if (m === penRight) rx = box.maxX + radius;
            else if (m === penFront) rz = box.minZ - radius;
            else rz = box.maxZ + radius;
          }
        }
      }
      for (const door of doors) {
        if (floorY + 1.75 <= door.baseY || floorY >= door.baseY + door.height) continue;
        const c = Math.cos(door.angle);
        const s = Math.sin(door.angle);
        const leafX = door.closedDirX * c + door.closedDirZ * s;
        const leafZ = -door.closedDirX * s + door.closedDirZ * c;
        const normX = leafZ;
        const normZ = -leafX;
        const relX = rx - door.hingeX;
        const relZ = rz - door.hingeZ;
        const r = THREE.MathUtils.clamp(relX * leafX + relZ * leafZ, 0, door.width);
        const cx = door.hingeX + leafX * r;
        const cz = door.hingeZ + leafZ * r;
        const dx = rx - cx;
        const dz = rz - cz;
        const dist = Math.hypot(dx, dz);
        const minDist = radius + door.thickness * 0.5 + 0.04;
        if (dist < minDist) {
          const sideSign = relX * normX + relZ * normZ >= 0 ? 1 : -1;
          const nx = dist > 1e-5 ? dx / dist : normX * sideSign;
          const nz = dist > 1e-5 ? dz / dist : normZ * sideSign;
          const pen = minDist - dist;
          rx += nx * pen;
          rz += nz * pen;
        }
      }
    }
    return { x: rx, z: rz };
  };

  const HIT_PART_TAGS: Record<HitBodyPart, string> = {
    HEAD: 'HEAD',
    CHEST: 'CHEST',
    STOMACH: 'GUT',
    L_ARM: 'L.ARM',
    R_ARM: 'R.ARM',
    L_LEG: 'L.LEG',
    R_LEG: 'R.LEG',
  };
  const formatHitPartTag = (part?: HitBodyPart): string => (part ? HIT_PART_TAGS[part] ?? '' : '');
  const stepFlash = (d: FightingDummy, dt: number) => {
    if ((d.damageFlashTimer ?? 0) > 0) {
      d.damageFlashTimer = Math.max(0, (d.damageFlashTimer ?? 0) - dt);
      if (d.damageFlashTimer === 0) d.updateHealthBar();
    }
  };
  const createRagdoll = (
    joints: ReturnType<typeof createHumanDummyRig>['joints'],
    x: number,
    z: number,
    yaw: number,
    opts: ConstructorParameters<typeof ActiveHumanoidRagdoll>[6]
  ) =>
    ragdollEngine
      ? ragdollEngine.createHumanoidRagdoll(joints, x, z, yaw, sampleWorldGround, colliders, opts)
      : new ActiveHumanoidRagdoll(joints, x, z, yaw, sampleWorldGround, colliders, opts);

  // 13. Articulated Human Sparring Dummy (Procedural boxing recoil while alive, 200 HP -> Edge-Slip Ragdoll collapse on KO)
  {
    const dummyX = 5.5;
    const dummyZ = -2.0;
    const baseY = 0.022;
    const initYaw = Math.PI / 2; // Faces +X toward spawn
    const maxHealth = 200;
    const dummyRadius = 0.31;

    const dummyRoot = new THREE.Group();
    group.add(dummyRoot);
    const humanRig = createHumanDummyRig(textures);
    dummyRoot.add(humanRig.joints.root);

    const hpHud = createHudSprite(dummyRoot, 288, 104, dummyX, baseY + 2.12, dummyZ, 1.32, 0.476);
    const { canvas: hpCanvas, ctx: hpCtx, tex: hpTex, sprite: hpSprite } = hpHud;

    const stance = new HumanDummyBoxingStance(humanRig.joints, dummyX, baseY, dummyZ, initYaw, colliders, doors, sampleWorldGround);
    const deathRagdoll = createRagdoll(humanRig.joints, dummyX, dummyZ, initYaw, {
      startCalm: true,
      autoCalmWhenSettled: false,
      autoGetUp: false,
      syncRootToWorldZero: false,
      baseGroundSampler: (x, z) => (getBaseSurfaceAt(x, z) === 'asphalt' ? 0.022 : 0.0),
      doors,
      sweepers,
    });

    let isDeadRagdoll = false;
    let isTrippedRagdoll = false;
    let koFloorTimer = 0;
    let stanceVelY = 0;
    let lastDummyMode = deathRagdoll.mode;
    let meterHudTimer = 0;
    const _headTmp = new THREE.Vector3();
    const _chestTmp = new THREE.Vector3();
    const _posTmp = new THREE.Vector3();
    const _pelTmp = new THREE.Vector3();
    const _velTmp = new THREE.Vector3();
    const _leanTmp = new THREE.Vector3();

    const triggerDummyRagdoll = (
      impWorldX: number,
      impWorldY: number,
      impWorldZ: number,
      strength: number,
      isHigh: boolean,
      strikeType: Parameters<typeof deathRagdoll.enterKnockoutFromLiveRig>[5],
      hitBodyPart: Parameters<typeof deathRagdoll.enterKnockoutFromLiveRig>[7],
      trippedWhileAlive: boolean
    ) => {
      if (isDeadRagdoll) return;
      isDeadRagdoll = true;
      isTrippedRagdoll = trippedWhileAlive && dummyObj.health > 0;
      koFloorTimer = 0;
      stanceVelY = 0;
      deathRagdoll.allowAutoGetUp = false;
      dummyObj.height = 0.36;
      stance.getStumbleVelocity(_velTmp);
      deathRagdoll.enterKnockoutFromLiveRig(
        impWorldX,
        impWorldY,
        impWorldZ,
        strength,
        isHigh,
        strikeType,
        stance.getYaw(),
        hitBodyPart,
        _velTmp.x,
        _velTmp.z,
        isTrippedRagdoll
      );
      deathRagdoll.getPelvisPosition(_pelTmp);
      dummyObj.x = _pelTmp.x;
      dummyObj.z = _pelTmp.z;
      dummyObj.updateHealthBar();
    };

    const dummyObj: FightingDummy = {
      id: 'human_dummy_1',
      kind: 'human',
      root: dummyRoot,
      bodyPivot: humanRig.joints.rollPivot,
      x: dummyX,
      z: dummyZ,
      baseY,
      radius: dummyRadius,
      height: 1.82,
      health: maxHealth,
      maxHealth,
      infiniteHealth: false,
      lastDamageDealt: 0,
      totalDamageDealt: 0,
      damageFlashTimer: 0,
      tiltX: 0,
      tiltZ: 0,
      tiltVelX: 0,
      tiltVelZ: 0,
      getActiveRagdoll: () => (isDeadRagdoll ? deathRagdoll : null),
      applyExternalNudge: (dx, dz, velX = 0, velZ = 0) => {
        if (!isDeadRagdoll) {
          stance.applyExternalPush(dx, dz, velX, velZ);
        }
      },
      getCombatTargetPoints: (outHead, outChest) => {
        if (isDeadRagdoll) {
          deathRagdoll.getCombatTargetPoints(outHead, outChest);
        } else {
          stance.getCombatTargetPoints(outHead, outChest);
        }
      },
      getCombatBodyPartPoints: (out) => {
        if (isDeadRagdoll) {
          deathRagdoll.getCombatBodyPartPoints(out);
        } else {
          stance.getCombatBodyPartPoints(out);
        }
      },
      updateHealthBar: () => {
        if (!hpCtx) return;
        const hpCur = Math.max(0, Math.ceil(dummyObj.health));
        const hpRatio = THREE.MathUtils.clamp(dummyObj.health / Math.max(1, dummyObj.maxHealth), 0, 1);
        const lastDmg = Math.max(0, Math.round(dummyObj.lastDamageDealt ?? 0));
        const totalDmg = Math.max(0, Math.round(dummyObj.totalDamageDealt ?? 0));
        const flash = THREE.MathUtils.clamp((dummyObj.damageFlashTimer ?? 0) / 1.4, 0, 1);
        const isKO = dummyObj.health <= 0;
        const isGettingUp = isDeadRagdoll && deathRagdoll.mode === 'GET_UP';
        const isTripped = isDeadRagdoll && !isKO && !isGettingUp;
        const partTag = formatHitPartTag(dummyObj.lastHitBodyPart);
        const vuln = isGettingUp ? deathRagdoll.getGetUpVulnerability() : 0;
        const vulnPct = Math.round(vuln * 100);

        hpCtx.clearRect(0, 0, hpCanvas.width, hpCanvas.height);

        hpCtx.fillStyle = 'rgba(18, 21, 26, 0.94)';
        hpCtx.fillRect(8, 6, 272, 92);
        hpCtx.strokeStyle = isGettingUp
          ? 'rgba(78, 168, 79, 0.85)'
          : isTripped
          ? 'rgba(251, 191, 36, 0.85)'
          : isKO || flash > 0.1
          ? 'rgba(248, 113, 113, 0.85)'
          : 'rgba(255, 255, 255, 0.24)';
        hpCtx.lineWidth = 2;
        hpCtx.strokeRect(8, 6, 272, 92);

        hpCtx.font = '600 15px "Plus Jakarta Sans", sans-serif';
        hpCtx.fillStyle = '#f5f5f4';
        hpCtx.textAlign = 'left';
        hpCtx.fillText('HUMAN DUMMY', 18, 25);

        hpCtx.font = '600 15px "JetBrains Mono", monospace';
        hpCtx.textAlign = 'right';
        hpCtx.fillStyle = isGettingUp
          ? '#86efac'
          : isTripped
          ? '#fbbf24'
          : isKO
          ? '#f87171'
          : hpRatio <= 0.25
          ? '#fca5a5'
          : '#e7e5e4';
        hpCtx.fillText(
          isGettingUp ? 'GETTING UP' : isTripped ? 'LOST BALANCE' : isKO ? 'KO' : `${hpCur} / ${dummyObj.maxHealth}`,
          270,
          25
        );

        // HP bar
        hpCtx.fillStyle = 'rgba(0, 0, 0, 0.84)';
        hpCtx.fillRect(18, 32, 252, 9);
        if (hpRatio > 0) {
          hpCtx.fillStyle = flash > 0.45 ? '#ef4444' : hpRatio <= 0.28 ? '#dc2626' : '#c93434';
          hpCtx.fillRect(18, 32, Math.max(2, Math.round(252 * hpRatio)), 9);
        }

        // Get-Up Ragdoll Meter (decreases from 100% -> 0% as dummy approaches full stand up)
        hpCtx.font = '600 11px "JetBrains Mono", monospace';
        hpCtx.textAlign = 'left';
        hpCtx.fillStyle = isGettingUp ? '#e7e5e4' : isDeadRagdoll ? '#fbbf24' : '#78716c';
        hpCtx.fillText(
          isGettingUp ? 'RAGDOLL METER' : isDeadRagdoll ? 'RAGDOLL METER' : 'STANDING',
          18,
          55
        );
        hpCtx.textAlign = 'right';
        hpCtx.fillStyle = isGettingUp
          ? vuln > 0.6
            ? '#fca5a5'
            : vuln > 0.25
            ? '#fde68a'
            : '#86efac'
          : isDeadRagdoll
          ? '#fbbf24'
          : '#78716c';
        hpCtx.fillText(
          isGettingUp ? `${vulnPct}%` : isDeadRagdoll ? '100%' : '0%',
          270,
          55
        );

        hpCtx.fillStyle = 'rgba(0, 0, 0, 0.84)';
        hpCtx.fillRect(18, 59, 252, 7);
        const meterFill = isGettingUp ? vuln : isDeadRagdoll ? 1 : 0;
        if (meterFill > 0.005) {
          hpCtx.fillStyle = isGettingUp
            ? vuln > 0.6
              ? '#ef4444'
              : vuln > 0.25
              ? '#f59e0b'
              : '#4ea84f'
            : '#f59e0b';
          hpCtx.fillRect(18, 59, Math.max(2, Math.round(252 * meterFill)), 7);
        }

        hpCtx.font = '700 14px "JetBrains Mono", monospace';
        hpCtx.textAlign = 'left';
        hpCtx.fillStyle = flash > 0.05 ? '#fca5a5' : '#e7e5e4';
        const lastLabel =
          lastDmg > 0 ? (partTag ? `-${lastDmg} ${partTag}` : `-${lastDmg} DMG`) : '0 DMG';
        hpCtx.fillText(lastLabel, 18, 87);

        hpCtx.font = '600 14px "JetBrains Mono", monospace';
        hpCtx.textAlign = 'right';
        hpCtx.fillStyle = '#d6d3d1';
        hpCtx.fillText(`TOTAL ${totalDmg}`, 270, 87);

        hpTex.needsUpdate = true;
      },
      applySweeperHit: (dirX, dirZ, sweepVelX, sweepVelY, sweepVelZ, hitHeight) => {
        if (isDeadRagdoll) {
          if (deathRagdoll.mode === 'LIMP') return;
          koFloorTimer = 0;
          deathRagdoll.allowAutoGetUp = false;
          deathRagdoll.getCenterOfMassVelocity(_velTmp);
          deathRagdoll.enterLimpFromLiveRig(
            _velTmp.x,
            _velTmp.y,
            _velTmp.z,
            dirX,
            dirZ,
            deathRagdoll.getCurrentYaw(),
            false,
            false,
            false,
            'SWEEPER_HIT',
            hitHeight,
            { x: sweepVelX, y: sweepVelY, z: sweepVelZ }
          );
          deathRagdoll.getPelvisPosition(_pelTmp);
          dummyObj.x = _pelTmp.x;
          dummyObj.z = _pelTmp.z;
          lastDummyMode = deathRagdoll.mode;
          dummyObj.updateHealthBar();
          return;
        }
        isDeadRagdoll = true;
        isTrippedRagdoll = dummyObj.health > 0;
        koFloorTimer = 0;
        stanceVelY = 0;
        deathRagdoll.allowAutoGetUp = false;
        dummyObj.height = 0.36;
        stance.getStumbleVelocity(_velTmp);
        deathRagdoll.enterLimpFromLiveRig(
          _velTmp.x,
          0,
          _velTmp.z,
          dirX,
          dirZ,
          stance.getYaw(),
          false,
          false,
          false,
          'SWEEPER_HIT',
          hitHeight,
          { x: sweepVelX, y: sweepVelY, z: sweepVelZ }
        );
        deathRagdoll.getPelvisPosition(_pelTmp);
        dummyObj.x = _pelTmp.x;
        dummyObj.z = _pelTmp.z;
        lastDummyMode = deathRagdoll.mode;
        dummyObj.updateHealthBar();
      },
      applyHitImpulse: (impWorldX, impWorldZ, strength, isHigh, impWorldY = 0, strikeType, hitBodyPart, isAirborneStrike = false) => {
        if (isDeadRagdoll) {
          if (dummyObj.health <= 0) isTrippedRagdoll = false;
          deathRagdoll.applyStandingImpulse(impWorldX, impWorldY, impWorldZ, strength, isHigh, strikeType, hitBodyPart, isAirborneStrike);
          if (deathRagdoll.mode === 'LIMP') {
            koFloorTimer = 0;
            deathRagdoll.allowAutoGetUp = false;
          }
          dummyObj.updateHealthBar();
          return;
        }
        if (dummyObj.health <= 0) {
          triggerDummyRagdoll(impWorldX, impWorldY, impWorldZ, strength, isHigh, strikeType, hitBodyPart, false);
          return;
        }
        if (stance.applyHitImpulse(impWorldX, impWorldZ, strength, isHigh, impWorldY, strikeType, hitBodyPart, isAirborneStrike)) {
          triggerDummyRagdoll(impWorldX, impWorldY, impWorldZ, strength, isHigh, strikeType, hitBodyPart ?? (strikeType ? undefined : 'L_LEG'), true);
        }
      },
      stepArticulation: (dt) => {
        stepFlash(dummyObj, dt);

        if (isDeadRagdoll) {
          if (deathRagdoll.mode === 'LIMP') {
            koFloorTimer += dt;
            if (koFloorTimer >= (isTrippedRagdoll ? 1.05 : 1.45)) {
              deathRagdoll.allowAutoGetUp = true;
            }
          }
          deathRagdoll.step(dt);
          if (deathRagdoll.mode !== lastDummyMode) {
            if (lastDummyMode === 'GET_UP' && deathRagdoll.mode === 'LIMP') {
              koFloorTimer = 0;
              deathRagdoll.allowAutoGetUp = false;
            }
            lastDummyMode = deathRagdoll.mode;
            meterHudTimer = 0;
            dummyObj.updateHealthBar();
          } else if (deathRagdoll.mode === 'GET_UP') {
            meterHudTimer += dt;
            if (meterHudTimer >= 0.04) {
              meterHudTimer = 0;
              dummyObj.updateHealthBar();
            }
          }
          deathRagdoll.getPelvisPosition(_pelTmp);

          if (deathRagdoll.hasFinishedRecovery()) {
            const recoveredYaw = deathRagdoll.getCurrentYaw();
            const preStandY = sampleWorldGround(_pelTmp.x, _pelTmp.z, _pelTmp.y + 0.5);
            const cleared = resolveStandClearance(_pelTmp.x, _pelTmp.z, preStandY, dummyRadius + 0.02);
            const standX = cleared.x;
            const standZ = cleared.z;
            const standY = sampleWorldGround(standX, standZ, _pelTmp.y + 0.5);
            const wasTripped = isTrippedRagdoll && dummyObj.health > 0;
            isDeadRagdoll = false;
            isTrippedRagdoll = false;
            koFloorTimer = 0;
            stanceVelY = 0;
            deathRagdoll.allowAutoGetUp = false;
            deathRagdoll.reset();
            deathRagdoll.restoreProceduralRigFrame();
            lastDummyMode = deathRagdoll.mode;
            stance.reset();
            stance.setHomePosition(standX, standY, standZ, recoveredYaw, true);
            dummyObj.x = standX;
            dummyObj.z = standZ;
            dummyObj.baseY = standY;
            dummyObj.height = 1.82;
            if (!wasTripped) {
              dummyObj.health = maxHealth;
            }
            dummyObj.lastDamageDealt = 0;
            dummyObj.lastHitBodyPart = undefined;
            dummyObj.updateHealthBar();
            hpSprite.position.set(standX, standY + 2.12, standZ);
            return;
          }

          deathRagdoll.getCombatTargetPoints(_headTmp, _chestTmp);
          dummyObj.x = _pelTmp.x;
          dummyObj.z = _pelTmp.z;
          dummyObj.baseY = Math.max(0, deathRagdoll.getGroundBaseY());
          dummyObj.height = deathRagdoll.mode === 'GET_UP' ? 1.45 : 0.45;

          const targetBadgeY = Math.max(_headTmp.y, _chestTmp.y, _pelTmp.y) + 0.56;
          hpSprite.position.x = THREE.MathUtils.damp(hpSprite.position.x, _chestTmp.x, 12, dt);
          hpSprite.position.z = THREE.MathUtils.damp(hpSprite.position.z, _chestTmp.z, 12, dt);
          hpSprite.position.y = THREE.MathUtils.damp(hpSprite.position.y, targetBadgeY, 12, dt);
          return;
        }

        const trippedMidStumble = stance.step(dt);
        stance.getWorldPosition(_posTmp);
        const targetGroundY = sampleWorldGround(_posTmp.x, _posTmp.z, dummyObj.baseY);
        const heightDiff = targetGroundY - dummyObj.baseY;
        if (heightDiff >= -0.36) {
          dummyObj.baseY = THREE.MathUtils.damp(dummyObj.baseY, targetGroundY, 18, dt);
          stanceVelY = 0;
        } else {
          stanceVelY = Math.max(-28, stanceVelY - 20.0 * dt);
          dummyObj.baseY += stanceVelY * dt;
          if (dummyObj.baseY <= targetGroundY) {
            const impactFallSpd = -stanceVelY;
            dummyObj.baseY = targetGroundY;
            stanceVelY = 0;
            if (impactFallSpd > 3.6 && dummyObj.health > 0) {
              stance.getStumbleVelocity(_velTmp);
              triggerDummyRagdoll(
                _velTmp.x,
                -impactFallSpd * 0.4,
                _velTmp.z,
                THREE.MathUtils.clamp(impactFallSpd * 0.6, 2.0, 4.5),
                false,
                undefined,
                'L_LEG',
                true
              );
              return;
            }
          }
        }
        stance.setBaseY(dummyObj.baseY);
        humanRig.joints.root.position.y = dummyObj.baseY;
        dummyObj.x = _posTmp.x;
        dummyObj.z = _posTmp.z;

        if (trippedMidStumble && dummyObj.health > 0) {
          stance.getStumbleLeanDirection(_leanTmp);
          stance.getStumbleVelocity(_velTmp);
          const tripSpd = THREE.MathUtils.clamp(_velTmp.length() * 1.45, 2.2, 4.4);
          triggerDummyRagdoll(
            _leanTmp.x * tripSpd,
            0,
            _leanTmp.z * tripSpd,
            tripSpd,
            false,
            undefined,
            'L_LEG',
            true
          );
          return;
        }

        stance.getCombatTargetPoints(_headTmp, _chestTmp);

        const targetBadgeY = Math.max(_headTmp.y, _chestTmp.y) + 0.44;
        hpSprite.position.x = THREE.MathUtils.damp(hpSprite.position.x, _posTmp.x, 14, dt);
        hpSprite.position.z = THREE.MathUtils.damp(hpSprite.position.z, _posTmp.z, 14, dt);
        hpSprite.position.y = THREE.MathUtils.damp(hpSprite.position.y, targetBadgeY, 14, dt);
      },
      resetArticulation: () => {
        isDeadRagdoll = false;
        isTrippedRagdoll = false;
        koFloorTimer = 0;
        stanceVelY = 0;
        deathRagdoll.allowAutoGetUp = false;
        deathRagdoll.reset();
        deathRagdoll.restoreProceduralRigFrame();
        lastDummyMode = deathRagdoll.mode;
        stance.reset();
        stance.setHomePosition(dummyX, baseY, dummyZ, initYaw);
        dummyObj.x = dummyX;
        dummyObj.z = dummyZ;
        dummyObj.baseY = baseY;
        dummyObj.height = 1.82;
        dummyObj.health = maxHealth;
        hpSprite.position.set(dummyX, baseY + 2.12, dummyZ);
        dummyObj.lastDamageDealt = 0;
        dummyObj.totalDamageDealt = 0;
        dummyObj.damageFlashTimer = 0;
        dummyObj.updateHealthBar();
      },
      dispose: () => {
        ragdollEngine?.unregisterHumanoidRagdoll(deathRagdoll);
        humanRig.dispose();
        hpHud.dispose();
      },
    };

    dummyObj.updateHealthBar();
    dummies.push(dummyObj);
  }

  // 14. Active-Balance Standing Ragdolls (spawn + Grand Staircase stunt NPC)
  const spawnStandingRagdoll = (
    id: string,
    title: string,
    ragX: number,
    ragZ: number,
    baseY: number,
    initYaw: number
  ) => {
    const dummyRadius = 0.31;

    const ragRoot = new THREE.Group();
    group.add(ragRoot);
    const ragRig = createHumanDummyRig(textures);
    ragRoot.add(ragRig.joints.root);

    const statusHud = createHudSprite(ragRoot, 288, 84, ragX, baseY + 2.12, ragZ, 1.36, 0.39);
    const { canvas: statusCanvas, ctx: statusCtx, tex: statusTex, sprite: statusSprite } = statusHud;

    const standingRagdoll = createRagdoll(ragRig.joints, ragX, ragZ, initYaw, {
      startMode: 'ACTIVE_STAND',
      autoGetUp: true,
      returnToActiveStandAfterGetUp: true,
      baseGroundSampler: (x, z) => (getBaseSurfaceAt(x, z) === 'asphalt' ? 0.022 : 0.0),
      doors,
      sweepers,
    });

    const _headTmp = new THREE.Vector3();
    const _chestTmp = new THREE.Vector3();
    const _pelTmp = new THREE.Vector3();
    const _velTmp = new THREE.Vector3();
    let knockdowns = 0;
    let lastMode = standingRagdoll.mode;
    let ragMeterHudTimer = 0;

    const ragDummyObj: FightingDummy = {
      id,
      kind: 'human',
      root: ragRoot,
      bodyPivot: ragRig.joints.rollPivot,
      x: ragX,
      z: ragZ,
      baseY,
      radius: dummyRadius,
      height: 1.82,
      health: 100,
      maxHealth: 100,
      infiniteHealth: true,
      lastDamageDealt: 0,
      totalDamageDealt: 0,
      damageFlashTimer: 0,
      tiltX: 0,
      tiltZ: 0,
      tiltVelX: 0,
      tiltVelZ: 0,
      getActiveRagdoll: () => standingRagdoll,
      getCombatTargetPoints: (outHead, outChest) => {
        standingRagdoll.getCombatTargetPoints(outHead, outChest);
      },
      getCombatBodyPartPoints: (out) => {
        standingRagdoll.getCombatBodyPartPoints(out);
      },
      updateHealthBar: () => {
        if (!statusCtx) return;
        const mode = standingRagdoll.mode;
        const flash = THREE.MathUtils.clamp((ragDummyObj.damageFlashTimer ?? 0) / 1.4, 0, 1);
        const lastDmg = Math.max(0, Math.round(ragDummyObj.lastDamageDealt ?? 0));
        const partTag = formatHitPartTag(ragDummyObj.lastHitBodyPart);
        const vuln = mode === 'GET_UP' ? standingRagdoll.getGetUpVulnerability() : mode === 'LIMP' ? 1 : 0;
        const vulnPct = Math.round(vuln * 100);

        const stateLabel =
          mode === 'GET_UP' ? `UP · ${vulnPct}%` : mode === 'LIMP' ? 'FALLEN' : 'BALANCING';
        const stateColor =
          mode === 'GET_UP' ? '#86efac' : mode === 'LIMP' ? '#fbbf24' : '#7ce07d';

        statusCtx.clearRect(0, 0, statusCanvas.width, statusCanvas.height);
        statusCtx.fillStyle = 'rgba(18, 21, 26, 0.94)';
        statusCtx.fillRect(8, 6, 272, 72);
        statusCtx.strokeStyle =
          mode === 'LIMP'
            ? 'rgba(251, 191, 36, 0.8)'
            : mode === 'GET_UP'
            ? 'rgba(134, 239, 172, 0.85)'
            : 'rgba(124, 224, 125, 0.5)';
        statusCtx.lineWidth = 2;
        statusCtx.strokeRect(8, 6, 272, 72);

        statusCtx.font = '600 14px "Plus Jakarta Sans", sans-serif';
        statusCtx.fillStyle = '#f5f5f4';
        statusCtx.textAlign = 'left';
        statusCtx.fillText(title, 18, 26);

        statusCtx.font = '600 13px "JetBrains Mono", monospace';
        statusCtx.textAlign = 'right';
        statusCtx.fillStyle = stateColor;
        statusCtx.fillText(stateLabel, 270, 26);

        statusCtx.fillStyle = 'rgba(0, 0, 0, 0.84)';
        statusCtx.fillRect(18, 34, 252, 8);
        if (mode === 'GET_UP') {
          if (vuln > 0.005) {
            statusCtx.fillStyle = vuln > 0.6 ? '#ef4444' : vuln > 0.25 ? '#f59e0b' : '#4ea84f';
            statusCtx.fillRect(18, 34, Math.max(2, Math.round(252 * vuln)), 8);
          }
        } else {
          statusCtx.fillStyle = mode === 'LIMP' ? '#f59e0b' : '#3b82f6';
          statusCtx.fillRect(18, 34, 252, 8);
        }

        statusCtx.font = '600 14px "JetBrains Mono", monospace';
        statusCtx.textAlign = 'left';
        statusCtx.fillStyle = flash > 0.05 ? '#fca5a5' : '#e7e5e4';
        const hitLabel =
          mode === 'GET_UP'
            ? `RAGDOLL METER`
            : lastDmg > 0
            ? partTag
              ? `HIT ${lastDmg} ${partTag}`
              : `HIT ${lastDmg}`
            : 'SHOVE / PUNCH';
        statusCtx.fillText(hitLabel, 18, 64);

        statusCtx.textAlign = 'right';
        statusCtx.fillStyle = '#d6d3d1';
        statusCtx.fillText(`FALLS ${knockdowns}`, 270, 64);

        statusTex.needsUpdate = true;
      },
      applySweeperHit: (dirX, dirZ, sweepVelX, sweepVelY, sweepVelZ, hitHeight) => {
        if (standingRagdoll.mode === 'LIMP') return;
        const prevMode = standingRagdoll.mode;
        standingRagdoll.getCenterOfMassVelocity(_velTmp);
        standingRagdoll.enterLimpFromLiveRig(
          _velTmp.x,
          _velTmp.y,
          _velTmp.z,
          dirX,
          dirZ,
          standingRagdoll.getCurrentYaw(),
          true,
          false,
          false,
          'SWEEPER_HIT',
          hitHeight,
          { x: sweepVelX, y: sweepVelY, z: sweepVelZ }
        );
        if ((prevMode === 'ACTIVE_STAND' || prevMode === 'GET_UP') && (standingRagdoll.mode as string) === 'LIMP') {
          knockdowns += 1;
        }
        standingRagdoll.getPelvisPosition(_pelTmp);
        ragDummyObj.x = _pelTmp.x;
        ragDummyObj.z = _pelTmp.z;
        ragDummyObj.height = 0.55;
        lastMode = standingRagdoll.mode;
        ragDummyObj.updateHealthBar();
      },
      applyHitImpulse: (impWorldX, impWorldZ, strength, isHigh, impWorldY = 0, strikeType, hitBodyPart, isAirborneStrike = false) => {
        const prevMode = standingRagdoll.mode;
        standingRagdoll.applyStandingImpulse(
          impWorldX,
          impWorldY,
          impWorldZ,
          strength,
          isHigh,
          strikeType,
          hitBodyPart,
          isAirborneStrike
        );
        if ((prevMode === 'ACTIVE_STAND' || prevMode === 'GET_UP') && standingRagdoll.mode === 'LIMP') {
          knockdowns += 1;
        }
        lastMode = standingRagdoll.mode;
        ragDummyObj.updateHealthBar();
      },
      stepArticulation: (dt) => {
        stepFlash(ragDummyObj, dt);

        const prevMode = standingRagdoll.mode;
        standingRagdoll.step(dt);
        if (standingRagdoll.mode !== prevMode) {
          if ((prevMode === 'ACTIVE_STAND' || prevMode === 'GET_UP') && standingRagdoll.mode === 'LIMP') {
            knockdowns += 1;
          }
          lastMode = standingRagdoll.mode;
          ragMeterHudTimer = 0;
          ragDummyObj.updateHealthBar();
        } else if (standingRagdoll.mode !== lastMode) {
          lastMode = standingRagdoll.mode;
          ragMeterHudTimer = 0;
          ragDummyObj.updateHealthBar();
        } else if (standingRagdoll.mode === 'GET_UP') {
          ragMeterHudTimer += dt;
          if (ragMeterHudTimer >= 0.04) {
            ragMeterHudTimer = 0;
            ragDummyObj.updateHealthBar();
          }
        }

        standingRagdoll.getPelvisPosition(_pelTmp);
        standingRagdoll.getCombatTargetPoints(_headTmp, _chestTmp);
        ragDummyObj.x = _pelTmp.x;
        ragDummyObj.z = _pelTmp.z;
        ragDummyObj.baseY = Math.max(0, standingRagdoll.getGroundBaseY());
        ragDummyObj.height = standingRagdoll.mode === 'LIMP' ? 0.55 : 1.82;

        const targetBadgeY = Math.max(_headTmp.y, _chestTmp.y, _pelTmp.y) + 0.56;
        statusSprite.position.x = THREE.MathUtils.damp(statusSprite.position.x, _chestTmp.x, 12, dt);
        statusSprite.position.z = THREE.MathUtils.damp(statusSprite.position.z, _chestTmp.z, 12, dt);
        statusSprite.position.y = THREE.MathUtils.damp(statusSprite.position.y, targetBadgeY, 12, dt);
      },
      resetArticulation: () => {
        knockdowns = 0;
        standingRagdoll.reset();
        lastMode = standingRagdoll.mode;
        ragDummyObj.x = ragX;
        ragDummyObj.z = ragZ;
        ragDummyObj.baseY = baseY;
        ragDummyObj.height = 1.82;
        ragDummyObj.health = 100;
        ragDummyObj.lastDamageDealt = 0;
        ragDummyObj.totalDamageDealt = 0;
        ragDummyObj.damageFlashTimer = 0;
        statusSprite.position.set(ragX, baseY + 2.12, ragZ);
        ragDummyObj.updateHealthBar();
      },
      dispose: () => {
        ragdollEngine?.unregisterHumanoidRagdoll(standingRagdoll);
        ragRig.dispose();
        statusHud.dispose();
      },
    };

    ragDummyObj.updateHealthBar();
    dummies.push(ragDummyObj);
  };

  spawnStandingRagdoll('ragdoll_dummy_1', 'STANDING RAGDOLL', 8.6, -0.2, 0.022, -Math.PI / 2);
  spawnStandingRagdoll('ragdoll_dummy_2', 'STAIRCASE RAGDOLL', -6.0, 10.6, 0.14, 0);

  // 15. Multi-Height Motorized Ragdoll Sweeper Gauntlet (Ankle, Waist, and Chest/Head Heights)
  const padRedMat = mat({ color: 0xc22b2b, roughness: 0.45, metalness: 0.08 });
  const hazardRingMat = mat({ color: 0xd9a82b, roughness: 0.85, ...polyOffset });
  const buildSweeperMachine = (
    id: string,
    swX: number,
    swZ: number,
    swBaseY: number,
    armLength: number,
    armHeight: number,
    angularSpeed: number
  ) => {
    const postRadius = 0.38;
    const armRadius = 0.11;
    const postHeight = Math.max(0.96, armHeight + 0.24);

    const sweeperGroup = new THREE.Group();
    sweeperGroup.position.set(swX, swBaseY, swZ);
    group.add(sweeperGroup);

    addMesh(new THREE.RingGeometry(armLength - 0.14, armLength + 0.06, 40), hazardRingMat, sweeperGroup, 0, 0.008, 0, false, true, -Math.PI / 2);
    addMesh(new THREE.CylinderGeometry(0.56, 0.64, 0.14, 16), steelMat, sweeperGroup, 0, 0.07, 0);
    addMesh(new THREE.CylinderGeometry(postRadius, postRadius + 0.06, postHeight, 16), steelMat, sweeperGroup, 0, postHeight * 0.5 + 0.08, 0);
    addMesh(new THREE.CylinderGeometry(postRadius + 0.02, postRadius + 0.02, 0.14, 16), ladderRungMat, sweeperGroup, 0, 0.34, 0, false, false);
    addCol(swX - postRadius, swX + postRadius, swBaseY, swBaseY + postHeight + 0.16, swZ - postRadius, swZ + postRadius);

    const armPivot = new THREE.Group();
    armPivot.position.y = armHeight;
    sweeperGroup.add(armPivot);
    addMesh(new THREE.CylinderGeometry(postRadius + 0.05, postRadius + 0.05, 0.24, 16), ladderRungMat, armPivot, 0, 0, 0, true, false);

    const coreLength = armLength - 0.15;
    addMesh(new THREE.CylinderGeometry(0.045, 0.045, coreLength, 10), steelMat, armPivot, coreLength * 0.5, 0, 0, true, false, 0, 0, -Math.PI / 2);
    const padLen = armLength - postRadius - 0.22;
    addMesh(new THREE.CapsuleGeometry(armRadius, padLen, 6, 12), padRedMat, armPivot, postRadius + 0.16 + padLen * 0.5, 0, 0, true, true, 0, 0, -Math.PI / 2);
    addMesh(new THREE.BoxGeometry(0.46, 0.24, 0.28), steelMat, armPivot, -(postRadius + 0.25), 0, 0, true, false);

    sweepers.push({
      id,
      x: swX,
      baseY: swBaseY,
      z: swZ,
      postRadius,
      armLength,
      armHeight,
      armRadius,
      angle: 0,
      angularSpeed,
      pivot: armPivot,
      cooldown: 0,
    });
  };

  buildSweeperMachine('sweeper_machine_1', 13.5, 0.0, 0.022, 2.85, 0.72, 1.95);
  buildSweeperMachine('sweeper_ankle_2', 15.8, 17.5, 0.022, 2.65, 0.34, -2.35);
  buildSweeperMachine('sweeper_high_3', 23.0, 17.5, 0.022, 2.65, 1.24, 2.45);

  return {
    group,
    colliders,
    ladders,
    doors,
    dummies,
    sweepers,
    getBaseSurfaceAt,
    dispose: () => {
      dummies.forEach((d) => d.dispose());
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      extraTextures.forEach((t) => t.dispose());
    },
  };
}
