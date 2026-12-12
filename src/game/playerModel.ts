import * as THREE from 'three';
import { ProceduralTextureSet } from './textures';

export interface PlayerJoints {
  root: THREE.Group;
  rollPivot: THREE.Group;
  pelvis: THREE.Bone;
  spine: THREE.Bone;
  chest: THREE.Bone;
  neck: THREE.Bone;
  head: THREE.Bone;
  leftShoulder: THREE.Bone;
  leftElbow: THREE.Bone;
  leftHand: THREE.Bone;
  rightShoulder: THREE.Bone;
  rightElbow: THREE.Bone;
  rightHand: THREE.Bone;
  leftHip: THREE.Bone;
  leftKnee: THREE.Bone;
  leftFoot: THREE.Bone;
  rightHip: THREE.Bone;
  rightKnee: THREE.Bone;
  rightFoot: THREE.Bone;
  contactShadow: THREE.Mesh;
}

export interface PlayerRig {
  joints: PlayerJoints;
  skeleton: THREE.Skeleton;
  skinnedMeshes: THREE.SkinnedMesh[];
  applyBodyStats: (muscle: number, fat: number) => void;
  getDuffelRestOffset: (out: THREE.Vector3) => void;
  updateDuffelPhysics: (
    pitch: number,
    roll: number,
    yaw: number,
    bounceY: number,
    swayX: number,
    swayZ: number,
    worldResolved?: boolean
  ) => void;
  dispose: () => void;
}

export interface HumanoidDummyRig {
  joints: PlayerJoints;
  skeleton: THREE.Skeleton;
  skinnedMeshes: THREE.SkinnedMesh[];
  dispose: () => void;
}

const BONE = {
  Hips: 0,
  Spine: 1,
  Chest: 2,
  Neck: 3,
  Head: 4,
  LeftUpperArm: 5,
  LeftForeArm: 6,
  LeftHand: 7,
  RightUpperArm: 8,
  RightForeArm: 9,
  RightHand: 10,
  LeftUpLeg: 11,
  LeftLeg: 12,
  LeftFoot: 13,
  RightUpLeg: 14,
  RightLeg: 15,
  RightFoot: 16,
} as const;

const SPINE_BIND_Y = 0.095;
const CHEST_BIND_Y = 0.315;
const NECK_BIND_Y = 0.579;
const SHOULDER_BIND_X = 0.205;
const SHOULDER_BIND_Y = CHEST_BIND_Y + 0.21;
const HIP_BIND_X = 0.096;
const HIP_BIND_Y = -0.055;

type ProfilePt = [number, number];
type BoneWeightPair = [number, number];
type MeshOpts = {
  name?: string;
  pos?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
  cast?: boolean;
  receive?: boolean;
};

const CHEST_PROFILE: ProfilePt[] = [
  [0.0, -0.05],
  [0.118, -0.04],
  [0.151, -0.015],
  [0.158, 0.025],
  [0.168, 0.068],
  [0.181, 0.112],
  [0.188, 0.156],
  [0.187, 0.198],
  [0.171, 0.236],
  [0.12, 0.262],
  [0.0, 0.272],
];

const HEAD_PROFILE: ProfilePt[] = [
  [0.0, -0.018],
  [0.054, -0.006],
  [0.074, 0.036],
  [0.088, 0.088],
  [0.09, 0.135],
  [0.084, 0.182],
  [0.062, 0.212],
  [0.0, 0.224],
];

const ARM_PROFILE: ProfilePt[] = [
  [0.0, -0.514],
  [0.025, -0.506],
  [0.029, -0.478],
  [0.035, -0.422],
  [0.041, -0.362],
  [0.043, -0.318],
  [0.039, -0.29],
  [0.038, -0.265],
  [0.039, -0.24],
  [0.043, -0.205],
  [0.049, -0.145],
  [0.05, -0.085],
  [0.049, -0.035],
  [0.054, -0.005],
  [0.051, 0.024],
  [0.037, 0.045],
  [0.0, 0.054],
];

function makeClosedLathe(
  points: ProfilePt[],
  segments = 12,
  phiStart = 0,
  phiLength = Math.PI * 2
): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
    phiStart,
    phiLength
  );
}

function sampleLatheProfileRadius(points: ProfilePt[], y: number): number {
  if (y <= points[0][1]) return points[0][0];
  for (let i = 1; i < points.length; i++) {
    const [r0, y0] = points[i - 1];
    const [r1, y1] = points[i];
    if (y <= y1) {
      return THREE.MathUtils.lerp(r0, r1, (y - y0) / Math.max(1e-5, y1 - y0));
    }
  }
  return points[points.length - 1][0];
}

function captureBasePositions(geo: THREE.BufferGeometry): Float32Array {
  return new Float32Array((geo.getAttribute('position') as THREE.BufferAttribute).array);
}

function weldLatheSeamNormals(
  geo: THREE.BufferGeometry,
  radialSegs: number,
  profileLen: number
): void {
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!normAttr) return;
  const arr = normAttr.array as Float32Array;
  for (let j = 0; j < profileLen; j++) {
    const i0 = j * 3;
    const i1 = (radialSegs * profileLen + j) * 3;
    if (i1 + 2 >= arr.length) break;
    const nx = arr[i0] + arr[i1];
    const ny = arr[i0 + 1] + arr[i1 + 1];
    const nz = arr[i0 + 2] + arr[i1 + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    arr[i0] = arr[i1] = nx / len;
    arr[i0 + 1] = arr[i1 + 1] = ny / len;
    arr[i0 + 2] = arr[i1 + 2] = nz / len;
  }
  normAttr.needsUpdate = true;
}

function finalizeMorphedGeometry(
  geo: THREE.BufferGeometry,
  radialSegs: number,
  profileLen: number,
  withBounds = true
): void {
  (geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  geo.computeVertexNormals();
  weldLatheSeamNormals(geo, radialSegs, profileLen);
  if (withBounds) {
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
  }
}

function offsetGeometry(geo: THREE.BufferGeometry, dx: number, dy: number, dz: number): void {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  for (let i = 0; i < arr.length; i += 3) {
    arr[i] += dx;
    arr[i + 1] += dy;
    arr[i + 2] += dz;
  }
  posAttr.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
}

function applySkinWeights(
  geo: THREE.BufferGeometry,
  getWeights: (x: number, y: number, z: number, out: BoneWeightPair[]) => void
): void {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const count = posAttr.count;
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);
  const pairs: BoneWeightPair[] = [];

  for (let v = 0; v < count; v++) {
    pairs.length = 0;
    const p = v * 3;
    getWeights(arr[p], arr[p + 1], arr[p + 2], pairs);

    let sum = 0;
    for (let k = 0; k < pairs.length; k++) {
      if (pairs[k][1] > 1e-6) sum += pairs[k][1];
    }
    if (sum <= 1e-6) {
      skinIndices[v * 4] = 0;
      skinWeights[v * 4] = 1;
      continue;
    }

    if (pairs.length > 4) {
      pairs.sort((a, b) => b[1] - a[1]);
      pairs.length = 4;
      sum = 0;
      for (let k = 0; k < pairs.length; k++) sum += Math.max(0, pairs[k][1]);
    }

    const invSum = 1 / sum;
    const base = v * 4;
    for (let k = 0; k < 4; k++) {
      if (k < pairs.length && pairs[k][1] > 1e-6) {
        skinIndices[base + k] = pairs[k][0];
        skinWeights[base + k] = pairs[k][1] * invSum;
      } else {
        skinIndices[base + k] = 0;
        skinWeights[base + k] = 0;
      }
    }
  }

  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
}

function weightAbdomen(_x: number, yRoll: number, _z: number, out: BoneWeightPair[]): void {
  if (yRoll < 0.145) {
    const w = THREE.MathUtils.lerp(0.35, 1.0, THREE.MathUtils.smoothstep(yRoll, 0.045, 0.145));
    out.push([BONE.Hips, 1 - w], [BONE.Spine, w]);
  } else if (yRoll > 0.235) {
    const w = THREE.MathUtils.smoothstep(yRoll, 0.235, 0.33) * 0.72;
    out.push([BONE.Spine, 1 - w], [BONE.Chest, w]);
  } else {
    out.push([BONE.Spine, 1]);
  }
}

function weightChest(_x: number, yRoll: number, _z: number, out: BoneWeightPair[]): void {
  if (yRoll < 0.355) {
    const w = THREE.MathUtils.lerp(0.28, 1.0, THREE.MathUtils.smoothstep(yRoll, 0.265, 0.355));
    out.push([BONE.Spine, 1 - w], [BONE.Chest, w]);
  } else {
    out.push([BONE.Chest, 1]);
  }
}

function weightNeck(_x: number, yRoll: number, _z: number, out: BoneWeightPair[]): void {
  if (yRoll < NECK_BIND_Y + 0.02) {
    const w = THREE.MathUtils.lerp(0.55, 1.0, THREE.MathUtils.smoothstep(yRoll, NECK_BIND_Y - 0.028, NECK_BIND_Y + 0.02));
    out.push([BONE.Chest, 1 - w], [BONE.Neck, w]);
  } else if (yRoll > NECK_BIND_Y + 0.06) {
    const w = THREE.MathUtils.smoothstep(yRoll, NECK_BIND_Y + 0.06, NECK_BIND_Y + 0.115) * 0.55;
    out.push([BONE.Neck, 1 - w], [BONE.Head, w]);
  } else {
    out.push([BONE.Neck, 1]);
  }
}

function weightArm(geo: THREE.BufferGeometry, sideSign: 1 | -1): void {
  const upperIdx = sideSign > 0 ? BONE.LeftUpperArm : BONE.RightUpperArm;
  const foreIdx = sideSign > 0 ? BONE.LeftForeArm : BONE.RightForeArm;
  const handIdx = sideSign > 0 ? BONE.LeftHand : BONE.RightHand;
  applySkinWeights(geo, (_x, y, _z, out) => {
    if (y > -0.215) out.push([upperIdx, 1]);
    else if (y >= -0.315) {
      const w = THREE.MathUtils.smoothstep(-y, 0.215, 0.315);
      out.push([upperIdx, 1 - w], [foreIdx, w]);
    } else if (y >= -0.478) out.push([foreIdx, 1]);
    else {
      const w = THREE.MathUtils.smoothstep(-y, 0.478, 0.514) * 0.6;
      out.push([foreIdx, 1 - w], [handIdx, w]);
    }
  });
}

function weightLeg(geo: THREE.BufferGeometry, sideSign: 1 | -1): void {
  const upLegIdx = sideSign > 0 ? BONE.LeftUpLeg : BONE.RightUpLeg;
  const kneeIdx = sideSign > 0 ? BONE.LeftLeg : BONE.RightLeg;
  const footIdx = sideSign > 0 ? BONE.LeftFoot : BONE.RightFoot;
  applySkinWeights(geo, (_x, y, _z, out) => {
    if (y > -0.355) out.push([upLegIdx, 1]);
    else if (y >= -0.475) {
      const w = THREE.MathUtils.smoothstep(-y, 0.355, 0.475);
      out.push([upLegIdx, 1 - w], [kneeIdx, w]);
    } else if (y >= -0.768) out.push([kneeIdx, 1]);
    else {
      const w = THREE.MathUtils.smoothstep(-y, 0.768, 0.808) * 0.25;
      out.push([kneeIdx, 1 - w], [footIdx, w]);
    }
  });
}

function createRigScaffold(
  textures: ProceduralTextureSet,
  rootName: string,
  shadowName: string,
  shadowOpacity: number
) {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const skinnedMeshes: THREE.SkinnedMesh[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };
  const stdMat = (params: THREE.MeshStandardMaterialParameters) =>
    trackMat(new THREE.MeshStandardMaterial(params));

  const addMesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    opts?: MeshOpts
  ): THREE.Mesh => {
    const m = new THREE.Mesh(trackGeo(geo), mat);
    if (opts?.name) m.name = opts.name;
    if (opts?.pos) m.position.set(...opts.pos);
    if (opts?.rot) m.rotation.set(...opts.rot);
    if (opts?.scale) m.scale.set(...opts.scale);
    if (opts?.cast) m.castShadow = true;
    if (opts?.receive) m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  const addSkinned = (
    name: string,
    geo: THREE.BufferGeometry,
    mat: THREE.Material
  ): THREE.SkinnedMesh => {
    const sm = new THREE.SkinnedMesh(geo, mat);
    sm.name = name;
    skinnedMeshes.push(sm);
    return sm;
  };

  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      depthWrite: false,
      opacity: shadowOpacity,
    })
  );

  const root = new THREE.Group();
  root.name = rootName;

  const contactShadow = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.04, 1.04)), shadowMat);
  contactShadow.name = shadowName;
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.015;
  root.add(contactShadow);

  const rollPivot = new THREE.Group();
  rollPivot.name = 'MotionPivot';
  rollPivot.position.y = 0.94;
  root.add(rollPivot);

  const makeBone = (name: string, x: number, y: number, z: number, parent: THREE.Object3D) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };

  const pelvis = makeBone('Hips', 0, 0, 0, rollPivot);
  const spine = makeBone('Spine', 0, SPINE_BIND_Y, 0, pelvis);
  const chest = makeBone('Chest', 0, 0.22, 0, spine);
  const neck = makeBone('Neck', 0, 0.264, 0, chest);
  const head = makeBone('Head', 0, 0.088, 0, neck);
  const leftShoulder = makeBone('LeftUpperArm', SHOULDER_BIND_X, 0.21, 0, chest);
  const leftElbow = makeBone('LeftForeArm', 0, -0.265, 0, leftShoulder);
  const leftHand = makeBone('LeftHand', 0, -0.245, 0, leftElbow);
  const rightShoulder = makeBone('RightUpperArm', -SHOULDER_BIND_X, 0.21, 0, chest);
  const rightElbow = makeBone('RightForeArm', 0, -0.265, 0, rightShoulder);
  const rightHand = makeBone('RightHand', 0, -0.245, 0, rightElbow);
  const leftHip = makeBone('LeftUpLeg', HIP_BIND_X, HIP_BIND_Y, 0, pelvis);
  const leftKnee = makeBone('LeftLeg', 0, -0.415, 0, leftHip);
  const leftFoot = makeBone('LeftFoot', 0, -0.395, 0, leftKnee);
  const rightHip = makeBone('RightUpLeg', -HIP_BIND_X, HIP_BIND_Y, 0, pelvis);
  const rightKnee = makeBone('RightLeg', 0, -0.415, 0, rightHip);
  const rightFoot = makeBone('RightFoot', 0, -0.395, 0, rightKnee);

  const bones: THREE.Bone[] = [
    pelvis, spine, chest, neck, head,
    leftShoulder, leftElbow, leftHand,
    rightShoulder, rightElbow, rightHand,
    leftHip, leftKnee, leftFoot,
    rightHip, rightKnee, rightFoot,
  ];

  const joints: PlayerJoints = {
    root, rollPivot, pelvis, spine, chest, neck, head,
    leftShoulder, leftElbow, leftHand,
    rightShoulder, rightElbow, rightHand,
    leftHip, leftKnee, leftFoot,
    rightHip, rightKnee, rightFoot,
    contactShadow,
  };

  const finalize = () => {
    root.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones);
    for (const sm of skinnedMeshes) {
      sm.castShadow = true;
      sm.receiveShadow = true;
      sm.frustumCulled = false;
      rollPivot.add(sm);
      sm.bind(skeleton);
    }
    return {
      skeleton,
      dispose: () => {
        skeleton.dispose();
        geometries.forEach((g) => g.dispose());
        materials.forEach((m) => m.dispose());
      },
    };
  };

  return { trackGeo, stdMat, addMesh, addSkinned, skinnedMeshes, joints, finalize };
}

/**
 * Builds or updates in-place a closed, flat-profile webbing strap mesh hugging a curved 3D path around the torso.
 */
const _strapTang = new THREE.Vector3();
const _strapOut = new THREE.Vector3();
const _strapBinorm = new THREE.Vector3();
const _strapCenter = new THREE.Vector3();

function updateClosedStrapGeometry(
  geo: THREE.BufferGeometry,
  curve: THREE.CatmullRomCurve3,
  halfWidth: number,
  halfThickness: number,
  segments = 56
): void {
  let posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  const expectedVerts = segments * 4;
  if (!posAttr || posAttr.count !== expectedVerts) {
    const positions = new Float32Array(expectedVerts * 3);
    const indices: number[] = [];
    for (let i = 0; i < segments; i++) {
      const next = (i + 1) % segments;
      const b0 = i * 4;
      const b1 = next * 4;
      for (let s = 0; s < 4; s++) {
        const sNext = (s + 1) % 4;
        const v0 = b0 + s, v1 = b0 + sNext, v2 = b1 + sNext, v3 = b1 + s;
        indices.push(v0, v1, v2, v0, v2, v3);
      }
    }
    posAttr = new THREE.BufferAttribute(positions, 3);
    geo.setAttribute('position', posAttr);
    geo.setIndex(indices);
  }

  const arr = posAttr.array as Float32Array;
  let ptr = 0;
  for (let i = 0; i < segments; i++) {
    curve.getPointAt(i / segments, _strapCenter);
    curve.getTangentAt(i / segments, _strapTang).normalize();
    _strapOut.set(_strapCenter.x, _strapCenter.y * 0.35, _strapCenter.z);
    if (_strapOut.lengthSq() < 1e-4) _strapOut.set(0, 1, 0);
    _strapOut.normalize().addScaledVector(_strapTang, -_strapOut.dot(_strapTang)).normalize();
    _strapBinorm.crossVectors(_strapTang, _strapOut).normalize();

    const bx = _strapBinorm.x * halfWidth;
    const by = _strapBinorm.y * halfWidth;
    const bz = _strapBinorm.z * halfWidth;
    const ox = _strapOut.x * halfThickness;
    const oy = _strapOut.y * halfThickness;
    const oz = _strapOut.z * halfThickness;
    const cx = _strapCenter.x;
    const cy = _strapCenter.y;
    const cz = _strapCenter.z;

    arr[ptr++] = cx + bx + ox;
    arr[ptr++] = cy + by + oy;
    arr[ptr++] = cz + bz + oz;

    arr[ptr++] = cx - bx + ox;
    arr[ptr++] = cy - by + oy;
    arr[ptr++] = cz - bz + oz;

    arr[ptr++] = cx - bx - ox;
    arr[ptr++] = cy - by - oy;
    arr[ptr++] = cz - bz - oz;

    arr[ptr++] = cx + bx - ox;
    arr[ptr++] = cy + by - oy;
    arr[ptr++] = cz + bz - oz;
  }

  posAttr.needsUpdate = true;
  geo.computeVertexNormals();
}

export function createPlayerRig(textures: ProceduralTextureSet): PlayerRig {
  const s = createRigScaffold(textures, 'CharacterRoot', 'ContactShadow', 0.55);
  const { trackGeo, stdMat, addMesh, addSkinned, skinnedMeshes, joints, finalize } = s;
  const { pelvis, chest, head, leftHand, rightHand, leftFoot, rightFoot, leftShoulder, rightShoulder, leftHip, rightHip } = joints;

  const skinMat = stdMat({ color: 0x865439, roughness: 0.72, metalness: 0.02 });
  const headMat = stdMat({ map: textures.head, color: 0xffffff, roughness: 0.72, metalness: 0.02 });
  const shadesMat = stdMat({ color: 0x0b0c0e, roughness: 0.16, metalness: 0.82 });
  const silverMat = stdMat({ color: 0xc2c6cc, roughness: 0.25, metalness: 0.88 });
  const goldMat = stdMat({ color: 0xd8a83a, roughness: 0.24, metalness: 0.9 });
  const armSkinMat = stdMat({ color: 0x865439, bumpMap: textures.armBump, bumpScale: 0.003, roughness: 0.72, metalness: 0.02 });
  const shirtMat = stdMat({ map: textures.blackTank, bumpMap: textures.chestBump, bumpScale: 0.004, color: 0xffffff, roughness: 0.78, metalness: 0.02 });
  const abdomenShirtMat = stdMat({ map: textures.abdomenTank, bumpMap: textures.abdomenBump, bumpScale: 0.003, color: 0xffffff, roughness: 0.78, metalness: 0.02 });
  const sleeveMat = stdMat({ map: textures.teeSleeve, bumpMap: textures.sleeveBump, bumpScale: 0.004, color: 0xffffff, roughness: 0.78, metalness: 0.02 });
  const yellowBandMat = stdMat({ color: 0xe3b124, roughness: 0.78, metalness: 0.02 });
  const pelvisJeansMat = stdMat({ map: textures.pelvisDenim, bumpMap: textures.denimBump, bumpScale: 0.0045, color: 0xffffff, roughness: 0.84, metalness: 0.02 });
  const jeansMat = stdMat({ map: textures.blackDenim, bumpMap: textures.denimBump, bumpScale: 0.0045, color: 0xffffff, roughness: 0.84, metalness: 0.02 });
  const beltMat = stdMat({ map: textures.beltTex, color: 0xffffff, roughness: 0.44, metalness: 0.1 });
  const shoeMat = stdMat({ map: textures.sneakerYellow, color: 0xffffff, roughness: 0.62, metalness: 0.04 });
  const shoeDarkMat = stdMat({ color: 0x16171c, roughness: 0.72, metalness: 0.03 });
  const shoeLaceMat = stdMat({ color: 0xe3b32c, roughness: 0.56, metalness: 0.02 });
  const soleMat = stdMat({ color: 0xeeebe3, roughness: 0.74, metalness: 0.0 });
  const capMat = stdMat({ color: 0x193d2d, roughness: 0.82, metalness: 0.02 });
  const capBrimUnderMat = stdMat({ color: 0x10271d, roughness: 0.88, metalness: 0.0 });
  const capLogoMat = stdMat({ map: textures.capBack, color: 0xffffff, roughness: 0.82, metalness: 0.02 });
  const duffelMat = stdMat({ map: textures.duffel, bumpMap: textures.duffelBump, bumpScale: 0.0075, color: 0xffffff, roughness: 0.74, metalness: 0.05 });
  const duffelLeatherMat = stdMat({ color: 0x0e1013, roughness: 0.42, metalness: 0.08 });
  const duffelWebbingMat = stdMat({ color: 0x090a0c, roughness: 0.84, metalness: 0.03 });
  const duffelRubberMat = stdMat({ color: 0x111215, roughness: 0.9, metalness: 0.02 });
  const brassMat = stdMat({ color: 0x2d323a, roughness: 0.28, metalness: 0.86 });
  const zipperPullMat = stdMat({ color: 0x626872, roughness: 0.24, metalness: 0.9 });
  const strapMat = stdMat({ color: 0x101216, roughness: 0.78, metalness: 0.04 });
  const hairMat = stdMat({ color: 0x161210, roughness: 0.92, metalness: 0.0 });

  // Pelvis / Jeans Seat / Belt / Boxer Waistband
  const pelvisProfile: ProfilePt[] = [[0.0, -0.145], [0.142, -0.115], [0.172, -0.035], [0.164, 0.045], [0.15, 0.085], [0.0, 0.095]];
  const pelvisRadialSegs = 16;
  const pelvisGeo = trackGeo(makeClosedLathe(pelvisProfile, pelvisRadialSegs, -Math.PI, Math.PI * 2));
  const pelvisBasePos = captureBasePositions(pelvisGeo);
  applySkinWeights(pelvisGeo, (_x, y, _z, out) => {
    const w = THREE.MathUtils.smoothstep(y, 0.045, 0.095) * 0.16;
    out.push([BONE.Hips, 1 - w], [BONE.Spine, w]);
  });
  addSkinned('PelvisMesh', pelvisGeo, pelvisJeansMat);

  const crotchBridge = addMesh(pelvis, new THREE.SphereGeometry(0.116, 10, 8), jeansMat, {
    name: 'CrotchBridge', scale: [1.08, 0.62, 0.78], pos: [0, -0.085, 0], cast: true,
  });

  const waistBandAnchor = new THREE.Group();
  waistBandAnchor.name = 'WaistAnchor';
  pelvis.add(waistBandAnchor);

  addMesh(waistBandAnchor, new THREE.CylinderGeometry(0.162, 0.166, 0.042, 16), beltMat, {
    name: 'Belt', scale: [1.06, 1, 0.85], pos: [0, 0.076, 0], cast: true,
  });
  const beltLoopGeo = trackGeo(new THREE.BoxGeometry(0.016, 0.048, 0.012));
  for (const ang of [-2.45, -1.18, -0.34, 0.34, 1.18, 2.45]) {
    const loop = new THREE.Mesh(beltLoopGeo, jeansMat);
    loop.position.set(Math.sin(ang) * 0.172, 0.076, Math.cos(ang) * 0.14);
    loop.rotation.y = ang;
    waistBandAnchor.add(loop);
  }

  const buckleGroup = new THREE.Group();
  buckleGroup.name = 'BeltBuckle';
  buckleGroup.position.set(0, 0.076, 0.142);
  pelvis.add(buckleGroup);
  addMesh(buckleGroup, new THREE.BoxGeometry(0.054, 0.04, 0.014), silverMat);
  addMesh(buckleGroup, new THREE.BoxGeometry(0.036, 0.024, 0.016), beltMat);
  addMesh(buckleGroup, new THREE.BoxGeometry(0.024, 0.006, 0.018), silverMat, { pos: [-0.008, 0, 0] });
  addMesh(buckleGroup, new THREE.BoxGeometry(0.014, 0.044, 0.018), duffelLeatherMat, { pos: [-0.036, 0, 0] });

  const waistbandGroup = new THREE.Group();
  waistbandGroup.name = 'WaistbandGroup';
  waistBandAnchor.add(waistbandGroup);
  addMesh(waistbandGroup, new THREE.CylinderGeometry(0.148, 0.154, 0.058, 16), yellowBandMat, {
    scale: [1.01, 1, 0.8], pos: [0, 0.124, 0],
  });
  addMesh(waistbandGroup, new THREE.CylinderGeometry(0.151, 0.152, 0.013, 16), shoeDarkMat, {
    scale: [1.02, 1, 0.81], pos: [0, 0.155, 0],
  });
  addMesh(waistbandGroup, new THREE.BoxGeometry(0.046, 0.024, 0.008), shoeDarkMat, { pos: [0, 0.132, 0.123] });

  // Abdomen & Chest
  const abdomenProfile: ProfilePt[] = [
    [0.0, -0.05], [0.141, -0.036], [0.143, -0.012], [0.144, 0.012], [0.144, 0.036],
    [0.144, 0.06], [0.143, 0.084], [0.143, 0.108], [0.144, 0.132], [0.145, 0.156],
    [0.148, 0.18], [0.153, 0.202], [0.156, 0.22], [0.0, 0.235],
  ];
  const abdomenRadialSegs = 28;
  const abdomenGeo = trackGeo(makeClosedLathe(abdomenProfile, abdomenRadialSegs, -Math.PI, Math.PI * 2));
  const abdomenBaseLocalPos = captureBasePositions(abdomenGeo);
  offsetGeometry(abdomenGeo, 0, SPINE_BIND_Y, 0);
  applySkinWeights(abdomenGeo, weightAbdomen);
  addSkinned('AbdomenMesh', abdomenGeo, abdomenShirtMat);

  const chestRadialSegs = 28;
  const chestGeo = trackGeo(makeClosedLathe(CHEST_PROFILE, chestRadialSegs, -Math.PI, Math.PI * 2));
  const chestBaseLocalPos = captureBasePositions(chestGeo);
  offsetGeometry(chestGeo, 0, CHEST_BIND_Y, 0);
  applySkinWeights(chestGeo, weightChest);
  addSkinned('ChestMesh', chestGeo, shirtMat);

  addMesh(
    chest,
    makeClosedLathe([[0.0, 0.0], [0.095, 0.004], [0.072, 0.026], [0.056, 0.045], [0.0, 0.052]], 16),
    skinMat,
    { name: 'UpperTraps', scale: [1.0, 0.88, 0.72], pos: [0, 0.248, -0.004], cast: true }
  );

  // Duffel Bag + Crossbody Strap (Realistic Matte-Black Tactical Duffel)
  const duffelGroup = new THREE.Group();
  duffelGroup.name = 'DuffelGroup';
  chest.add(duffelGroup);

  const bagPivot = new THREE.Group();
  bagPivot.name = 'DuffelPivot';
  bagPivot.position.set(-0.02, -0.05, -0.22);
  bagPivot.rotation.z = 0.24;
  duffelGroup.add(bagPivot);

  const bagBarrelProfile: ProfilePt[] = [
    [0.0, -0.232], [0.072, -0.228], [0.098, -0.214], [0.107, -0.186], [0.114, -0.115],
    [0.117, 0.0], [0.114, 0.115], [0.107, 0.186], [0.098, 0.214], [0.072, 0.228], [0.0, 0.232],
  ];
  addMesh(bagPivot, makeClosedLathe(bagBarrelProfile, 28), duffelMat, {
    name: 'DuffelBody', rot: [0, 0, Math.PI / 2], scale: [0.96, 1, 0.90], cast: true, receive: true,
  });

  // Top storm-flap welt & dual zipper sliders
  addMesh(bagPivot, new THREE.BoxGeometry(0.36, 0.012, 0.032), duffelLeatherMat, {
    pos: [0, 0.109, -0.004], cast: true,
  });
  for (const side of [-1, 1] as const) {
    // Reinforced endcap panels & double piping rings
    addMesh(bagPivot, new THREE.CylinderGeometry(0.102, 0.094, 0.026, 22), duffelLeatherMat, {
      rot: [0, 0, Math.PI / 2], scale: [0.96, 1, 0.90], pos: [side * 0.224, 0, 0], cast: true,
    });
    addMesh(bagPivot, new THREE.CylinderGeometry(0.068, 0.068, 0.014, 18), duffelWebbingMat, {
      rot: [0, 0, Math.PI / 2], scale: [0.96, 1, 0.90], pos: [side * 0.234, 0, 0], cast: true,
    });
    addMesh(bagPivot, new THREE.TorusGeometry(0.106, 0.0065, 8, 24), duffelLeatherMat, {
      rot: [0, Math.PI / 2, 0], scale: [0.90, 0.96, 1], pos: [side * 0.208, 0, 0],
    });
    // Cinch webbing wrap bands + side-release buckles
    addMesh(bagPivot, new THREE.TorusGeometry(0.114, 0.0086, 6, 24), duffelWebbingMat, {
      rot: [0, Math.PI / 2, 0], scale: [0.90, 0.96, 0.56], pos: [side * 0.104, 0, 0], cast: true,
    });
    addMesh(bagPivot, new THREE.BoxGeometry(0.024, 0.020, 0.014), brassMat, {
      pos: [side * 0.104, 0.028, -0.103], rot: [-0.22, 0, 0],
    });
    // Leather D-ring anchor tabs + gunmetal D-rings + swivel snap hooks
    addMesh(bagPivot, new THREE.BoxGeometry(0.028, 0.028, 0.013), duffelLeatherMat, {
      pos: [side * 0.195, 0.044, 0.078], rot: [0, side * 0.45, 0],
    });
    addMesh(bagPivot, new THREE.TorusGeometry(0.016, 0.0044, 8, 14), brassMat, {
      pos: [side * 0.195, 0.056, 0.080], rot: [0, side * 0.45, 0],
    });
    addMesh(bagPivot, new THREE.BoxGeometry(0.016, 0.025, 0.012), brassMat, {
      pos: [side * 0.188, 0.068, 0.086], rot: [0, 0, -side * 0.35],
    });
    // Top zipper pull tabs
    addMesh(bagPivot, new THREE.BoxGeometry(0.011, 0.007, 0.026), zipperPullMat, {
      pos: [side * 0.022, 0.114, -0.005], rot: [0.18, side * 0.36, 0],
    });
    // Bottom protective rubber scuff skids
    addMesh(bagPivot, new THREE.BoxGeometry(0.28, 0.012, 0.024), duffelRubberMat, {
      pos: [0, -0.107, side * 0.042], cast: true,
    });
  }

  // Contoured rear cargo pocket with leather storm-flap & twin compression buckles
  addMesh(bagPivot, new THREE.BoxGeometry(0.196, 0.108, 0.026), duffelMat, { pos: [0, -0.010, -0.096], cast: true });
  addMesh(bagPivot, new THREE.BoxGeometry(0.202, 0.022, 0.030), duffelLeatherMat, { pos: [0, 0.040, -0.097], rot: [-0.12, 0, 0], cast: true });
  addMesh(bagPivot, new THREE.BoxGeometry(0.030, 0.013, 0.007), zipperPullMat, { pos: [0, 0.014, -0.111] });
  for (const px of [-0.062, 0.062]) {
    addMesh(bagPivot, new THREE.BoxGeometry(0.016, 0.056, 0.008), duffelWebbingMat, { pos: [px, 0.006, -0.110] });
    addMesh(bagPivot, new THREE.BoxGeometry(0.020, 0.016, 0.010), brassMat, { pos: [px, -0.014, -0.111] });
  }
  // Dual stitched carry handles & padded leather grip clasp
  for (const hz of [-0.044, 0.044]) {
    addMesh(bagPivot, new THREE.TorusGeometry(0.052, 0.0082, 8, 16, Math.PI), duffelWebbingMat, {
      pos: [0, 0.094, hz], rot: [hz > 0 ? 0.18 : -0.18, 0, 0], cast: true,
    });
  }
  addMesh(bagPivot, new THREE.CylinderGeometry(0.0155, 0.0155, 0.078, 12), duffelLeatherMat, {
    rot: [0, 0, Math.PI / 2], pos: [0, 0.144, 0], cast: true,
  });

  const crossbodyStrap = addMesh(duffelGroup, new THREE.BufferGeometry(), strapMat, { name: 'CrossbodyStrap', cast: true });
  const strapBuckle = addMesh(duffelGroup, new THREE.BoxGeometry(0.050, 0.030, 0.020), brassMat, { name: 'StrapBuckle' });
  const strapShoulderPad = addMesh(duffelGroup, new THREE.BoxGeometry(0.054, 0.155, 0.018), duffelLeatherMat, { name: 'StrapShoulderPad', cast: true });

  let baseBagZ = -0.22;
  const strapCtrlPts: THREE.Vector3[] = Array.from({ length: 12 }, () => new THREE.Vector3());
  const strapCurve = new THREE.CatmullRomCurve3(strapCtrlPts, true, 'centripetal', 0.4);
  const bucklePosTmp = new THREE.Vector3();
  const buckleTangTmp = new THREE.Vector3();
  const buckleOutTmp = new THREE.Vector3();
  const buckleSideTmp = new THREE.Vector3();
  const buckleRotMat = new THREE.Matrix4();

  interface TorsoMorphParams {
    chestW: number; chestD: number; bellyW: number; bellyD: number;
    skinny: number; fitTone: number; fitPeak: number; heavy: number; obese: number;
  }

  let cachedMorph: TorsoMorphParams = {
    chestW: 1.04, chestD: 0.74, bellyW: 0.95, bellyD: 0.72,
    skinny: 0, fitTone: 0.2, fitPeak: 0.22, heavy: 0, obese: 0,
  };

  const evaluateTorsoVertex = (
    bx: number, byInChest: number, bz: number, mp: TorsoMorphParams, out: THREE.Vector3
  ): THREE.Vector3 => {
    const r = Math.hypot(bx, bz);
    if (r < 1e-5) return out.set(bx, byInChest, bz);
    const nx = bx / r, nz = bz / r, absNx = Math.abs(nx);
    const cWeight = THREE.MathUtils.smoothstep(byInChest, -0.045, 0.065);
    let x = bx * THREE.MathUtils.lerp(mp.bellyW, mp.chestW, cWeight);
    let y = byInChest;
    let z = bz * THREE.MathUtils.lerp(mp.bellyD, mp.chestD, cWeight);

    const defStrength = mp.fitTone * (1 - THREE.MathUtils.smoothstep(mp.heavy, 0.14, 0.58));
    const pecBand = THREE.MathUtils.smoothstep(byInChest, 0.072, 0.108) * (1 - THREE.MathUtils.smoothstep(byInChest, 0.205, 0.252));
    const frontPow = Math.pow(Math.max(0, nz), 1.3);
    const sternalCut = 1 - THREE.MathUtils.smoothstep(absNx, 0.0, 0.07);
    const pecLobe = THREE.MathUtils.smoothstep(absNx, 0.05, 0.24) * (1 - THREE.MathUtils.smoothstep(absNx, 0.48, 0.72));
    z += defStrength * pecBand * frontPow * (0.02 * pecLobe - 0.0055 * sternalCut) + mp.heavy * 0.012 * pecBand * frontPow;

    const latBand = THREE.MathUtils.smoothstep(byInChest, -0.01, 0.11) * (1 - THREE.MathUtils.smoothstep(byInChest, 0.205, 0.265));
    const latSide = Math.pow(absNx, 1.25) * THREE.MathUtils.smoothstep(-nz, -0.45, 0.35);
    x += Math.sign(bx) * (mp.fitPeak * 0.022 * latBand * latSide);
    z -= (mp.fitPeak * 0.014 + mp.heavy * 0.018) * latBand * Math.pow(Math.max(0, -nz), 1.35);

    const abBand = THREE.MathUtils.smoothstep(byInChest, -0.235, -0.185) * (1 - THREE.MathUtils.smoothstep(byInChest, -0.01, 0.052));
    const lineaAlba = 1 - THREE.MathUtils.smoothstep(absNx, 0.0, 0.068);
    const rectusCol = THREE.MathUtils.smoothstep(absNx, 0.042, 0.125) * (1 - THREE.MathUtils.smoothstep(absNx, 0.23, 0.36));
    const abBlock = Math.pow(Math.abs(Math.sin(THREE.MathUtils.clamp((byInChest + 0.21) / 0.195, 0, 1) * Math.PI * 3)), 0.75);
    z += defStrength * abBand * frontPow * (rectusCol * (0.012 * abBlock - 0.0022 * (1 - abBlock)) - lineaAlba * 0.0065);

    const obliqueBand = THREE.MathUtils.smoothstep(byInChest, -0.24, -0.17) * (1 - THREE.MathUtils.smoothstep(byInChest, -0.04, 0.04));
    const obliqueZone = THREE.MathUtils.smoothstep(absNx, 0.31, 0.48) * (1 - THREE.MathUtils.smoothstep(absNx, 0.62, 0.82));
    z += defStrength * obliqueBand * Math.pow(Math.max(0, nz), 0.9) * obliqueZone * 0.0085;
    x += Math.sign(bx) * (defStrength * obliqueBand * obliqueZone * 0.0055);

    const gutBand = THREE.MathUtils.smoothstep(byInChest, -0.262, -0.175) * (1 - THREE.MathUtils.smoothstep(byInChest, -0.045, 0.075));
    const bellyFront = Math.pow(Math.max(0, nz), 1.12);
    z += (mp.heavy * 0.054 + mp.obese * 0.038) * gutBand * bellyFront;
    const lowerHang = 1 - THREE.MathUtils.smoothstep(byInChest, -0.19, -0.075);
    y -= (mp.heavy * 0.015 + mp.obese * 0.012) * gutBand * bellyFront * lowerHang;
    x += Math.sign(bx) * ((mp.heavy * 0.026 + mp.obese * 0.018) * gutBand * Math.pow(absNx, 1.4) * (1 - Math.max(0, -nz) * 0.42));

    return out.set(x, y, z);
  };

  const strapSampleTmp = new THREE.Vector3();
  const torsoPointInto = (out: THREE.Vector3, y: number, theta: number, pad: number): THREE.Vector3 => {
    const cRad = sampleLatheProfileRadius(CHEST_PROFILE, y);
    const aRad = sampleLatheProfileRadius(abdomenProfile, y + 0.22);
    const baseR = THREE.MathUtils.lerp(aRad, cRad, THREE.MathUtils.smoothstep(y, -0.04, 0.05));
    evaluateTorsoVertex(baseR * Math.sin(theta), y, baseR * Math.cos(theta), cachedMorph, strapSampleTmp);
    const radLen = Math.hypot(strapSampleTmp.x, strapSampleTmp.z) || 1;
    return out.set(
      strapSampleTmp.x + (strapSampleTmp.x / radLen) * pad,
      y,
      strapSampleTmp.z + (strapSampleTmp.z / radLen) * pad
    );
  };

  const placeStrapAttach = (mesh: THREE.Mesh, u: number, outOffset: number) => {
    strapCurve.getPointAt(u, bucklePosTmp);
    strapCurve.getTangentAt(u, buckleTangTmp).normalize();
    buckleOutTmp.set(bucklePosTmp.x, 0.05, bucklePosTmp.z).normalize();
    buckleSideTmp.crossVectors(buckleTangTmp, buckleOutTmp).normalize();
    buckleRotMat.makeBasis(buckleSideTmp, buckleTangTmp, buckleOutTmp);
    mesh.position.copy(bucklePosTmp).addScaledVector(buckleOutTmp, outOffset);
    mesh.quaternion.setFromRotationMatrix(buckleRotMat);
  };

  const syncStrapToBag = (bagShiftX = 0, bagShiftY = 0, bagShiftZ = 0, bagRollDyn = 0) => {
    bagPivot.updateMatrix();
    strapCtrlPts[7].set(-0.195, 0.056, 0.078).applyMatrix4(bagPivot.matrix);
    strapCtrlPts[8].set(0, 0.04, 0.104).applyMatrix4(bagPivot.matrix);
    strapCtrlPts[9].set(0.195, 0.056, 0.078).applyMatrix4(bagPivot.matrix);

    const strapPullX = bagShiftX * 0.34 - bagRollDyn * 0.022;
    const strapPullY = bagShiftY * 0.38;
    const strapPullZ = Math.min(0.02, bagShiftZ) * 0.32;
    torsoPointInto(strapCtrlPts[0], 0.256 + strapPullY * 0.35, 0.56 * Math.PI, 0.014);
    torsoPointInto(strapCtrlPts[1], 0.215 + strapPullY * 0.3, 0.26 * Math.PI, 0.009);
    strapCtrlPts[1].x += strapPullX * 0.38;
    torsoPointInto(strapCtrlPts[2], 0.145 + strapPullY * 0.28, 0.08 * Math.PI, 0.009);
    strapCtrlPts[2].x += strapPullX * 0.62;
    torsoPointInto(strapCtrlPts[3], 0.065 + strapPullY * 0.28, -0.14 * Math.PI, 0.009);
    strapCtrlPts[3].x += strapPullX * 0.68;
    torsoPointInto(strapCtrlPts[4], -0.015 + strapPullY * 0.38, -0.36 * Math.PI, 0.01);
    torsoPointInto(strapCtrlPts[5], -0.075 + strapPullY * 0.58, -0.56 * Math.PI, 0.011);
    torsoPointInto(strapCtrlPts[6], -0.095 + strapPullY * 0.78, -0.78 * Math.PI, 0.013);
    strapCtrlPts[6].z += strapPullZ * 0.65;
    torsoPointInto(strapCtrlPts[10], 0.165 + strapPullY * 0.58, 0.78 * Math.PI, 0.011);
    strapCtrlPts[10].z += strapPullZ * 0.55;
    torsoPointInto(strapCtrlPts[11], 0.238 + strapPullY * 0.35, 0.68 * Math.PI, 0.013);

    updateClosedStrapGeometry(crossbodyStrap.geometry, strapCurve, 0.019, 0.0065, 56);
    placeStrapAttach(strapBuckle, 0.125, 0.004);
    placeStrapAttach(strapShoulderPad, 0.955, 0.001);
  };

  const getDuffelRestOffset = (out: THREE.Vector3) => {
    out.set(-0.02, -0.05, baseBagZ);
  };

  const updateDuffelPhysics = (
    pitch: number,
    roll: number,
    yaw: number,
    bounceY: number,
    swayX: number,
    swayZ: number,
    worldResolved = false
  ) => {
    const safeSwayZ = worldResolved
      ? swayZ
      : Math.min(0.008, swayZ) - (Math.abs(pitch) * 0.045 + Math.abs(yaw) * 0.038);
    bagPivot.position.set(-0.02 + swayX, -0.05 + bounceY, baseBagZ + safeSwayZ);
    bagPivot.rotation.set(pitch, yaw, 0.14 + roll, 'YXZ');
    syncStrapToBag(swayX, bounceY, safeSwayZ, roll);
  };

  const rebuildDuffelStrap = (morph: TorsoMorphParams, bagZ: number) => {
    cachedMorph = morph;
    baseBagZ = bagZ;
    bagPivot.position.set(-0.02, -0.05, baseBagZ);
    bagPivot.rotation.set(0, 0, 0.14, 'YXZ');
    syncStrapToBag(0, 0, 0, 0);
  };

  // Neck & Head + Shades + Cornrows + Cap
  const neckProfile: ProfilePt[] = [[0.0, -0.028], [0.056, -0.01], [0.049, 0.045], [0.046, 0.095], [0.0, 0.115]];
  const neckRadialSegs = 16;
  const neckGeo = trackGeo(makeClosedLathe(neckProfile, neckRadialSegs));
  const neckBaseLocalPos = captureBasePositions(neckGeo);
  offsetGeometry(neckGeo, 0, NECK_BIND_Y, 0);
  applySkinWeights(neckGeo, weightNeck);
  addSkinned('NeckMesh', neckGeo, skinMat);

  const headRadialSegs = 20;
  const headGeo = makeClosedLathe(HEAD_PROFILE, headRadialSegs, -Math.PI, Math.PI * 2);
  const headBasePos = captureBasePositions(headGeo);
  const headMesh = addMesh(head, headGeo, headMat, { name: 'HeadMesh', cast: true });
  addMesh(head, new THREE.BoxGeometry(0.022, 0.034, 0.024), skinMat, { name: 'NoseMesh', pos: [0, 0.096, 0.092], rot: [-0.22, 0, 0] });
  const earMeshes = ([-0.082, 0.082] as const).map((ex) =>
    addMesh(head, new THREE.CylinderGeometry(0.017, 0.014, 0.046, 6), skinMat, {
      name: ex < 0 ? 'RightEar' : 'LeftEar', scale: [0.55, 1, 0.85], pos: [ex, 0.11, -0.008],
    })
  );

  const hairGroup = new THREE.Group();
  hairGroup.name = 'HairGroup';
  head.add(hairGroup);
  addMesh(hairGroup, new THREE.BoxGeometry(0.112, 0.024, 0.036), hairMat, { pos: [0, 0.172, 0.068], rot: [-0.2, 0, 0] });
  for (let i = -3; i <= 3; i++) {
    addMesh(hairGroup, new THREE.CylinderGeometry(0.0082, 0.0062, 0.072, 6), hairMat, {
      pos: [i * 0.019 * 0.92, 0.132, -0.086 + Math.abs(i) * 0.004], rot: [-0.14, 0, 0],
    });
  }

  const accessoryGroup = new THREE.Group();
  accessoryGroup.name = 'HeadAccessories';
  head.add(accessoryGroup);
  addMesh(accessoryGroup, new THREE.BoxGeometry(0.172, 0.01, 0.018), shadesMat, { pos: [0, 0.13, 0.095] });
  addMesh(accessoryGroup, new THREE.BoxGeometry(0.026, 0.012, 0.018), shadesMat, { pos: [0, 0.123, 0.096] });
  for (const side of [-1, 1] as const) {
    addMesh(accessoryGroup, new THREE.BoxGeometry(0.068, 0.03, 0.016), shadesMat, { pos: [side * 0.041, 0.117, 0.092], rot: [0, side * 0.12, 0] });
    addMesh(accessoryGroup, new THREE.BoxGeometry(0.024, 0.014, 0.018), shadesMat, { pos: [side * 0.075, 0.124, 0.091] });
    addMesh(accessoryGroup, new THREE.BoxGeometry(0.009, 0.011, 0.118), shadesMat, { pos: [side * 0.085, 0.125, 0.038] });
  }
  addMesh(
    accessoryGroup,
    makeClosedLathe([[0.0, 0.164], [0.095, 0.166], [0.096, 0.188], [0.086, 0.214], [0.06, 0.232], [0.0, 0.24]], 20),
    capMat,
    { scale: [0.94, 1.0, 1.11], rot: [0.06, 0, 0], cast: true }
  );
  addMesh(accessoryGroup, new THREE.CylinderGeometry(0.011, 0.012, 0.007, 10), capMat, { pos: [0, 0.241, 0.012], rot: [0.06, 0, 0] });
  addMesh(accessoryGroup, new THREE.BoxGeometry(0.132, 0.011, 0.096), capMat, { pos: [0, 0.167, -0.114], rot: [0.14, 0, 0], cast: true });
  addMesh(accessoryGroup, new THREE.BoxGeometry(0.128, 0.005, 0.092), capBrimUnderMat, { pos: [0, 0.161, -0.113], rot: [0.14, 0, 0] });
  addMesh(accessoryGroup, new THREE.PlaneGeometry(0.038, 0.038), capLogoMat, { pos: [0, 0.197, -0.106], rot: [0, Math.PI, 0] });
  addMesh(accessoryGroup, new THREE.BoxGeometry(0.028, 0.012, 0.014), goldMat, { pos: [0, 0.171, 0.104] });

  // Arms & Sleeves
  const armRadialSegs = 20;
  const sleeveProfile: ProfilePt[] = [
    [0.0, -0.138], [0.051, -0.142], [0.06, -0.145], [0.059, -0.125], [0.059, -0.085],
    [0.058, -0.035], [0.062, -0.005], [0.058, 0.025], [0.042, 0.047], [0.0, 0.058],
  ];

  const buildSkinnedArm = (sideSign: 1 | -1, handBone: THREE.Bone) => {
    const pfx = sideSign > 0 ? 'Left' : 'Right';
    const geo = trackGeo(makeClosedLathe(ARM_PROFILE, armRadialSegs));
    const baseLocalPos = captureBasePositions(geo);
    const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute;
    const uvArr = uvAttr.array as Float32Array;
    for (let v = 0; v < uvAttr.count; v++) {
      uvArr[v * 2 + 1] = THREE.MathUtils.clamp((baseLocalPos[v * 3 + 1] + 0.3) / 0.34, 0.05, 0.95);
    }
    uvAttr.needsUpdate = true;
    weightArm(geo, sideSign);
    offsetGeometry(geo, sideSign * SHOULDER_BIND_X, SHOULDER_BIND_Y, 0);
    const armMesh = addSkinned(`${pfx}ArmMesh`, geo, armSkinMat);

    const sleeveGeo = trackGeo(makeClosedLathe(sleeveProfile, armRadialSegs));
    const sleeveBaseLocalPos = captureBasePositions(sleeveGeo);
    const upperIdx = sideSign > 0 ? BONE.LeftUpperArm : BONE.RightUpperArm;
    applySkinWeights(sleeveGeo, (_x, _y, _z, out) => out.push([upperIdx, 1]));
    offsetGeometry(sleeveGeo, sideSign * SHOULDER_BIND_X, SHOULDER_BIND_Y, 0);
    const sleeveMesh = addSkinned(`${pfx}SleeveMesh`, sleeveGeo, sleeveMat);

    addMesh(handBone, new THREE.BoxGeometry(0.038, 0.064, 0.056), skinMat, { name: `${pfx}Palm`, pos: [0, -0.03, 0.004], cast: true });
    addMesh(handBone, new THREE.BoxGeometry(0.034, 0.04, 0.044), skinMat, {
      name: `${pfx}Fingers`, pos: [-sideSign * 0.006, -0.068, 0.011], rot: [0, 0, sideSign * 0.22], cast: true,
    });
    addMesh(handBone, new THREE.BoxGeometry(0.02, 0.038, 0.024), skinMat, {
      name: `${pfx}Thumb`, pos: [-sideSign * 0.018, -0.026, 0.031], rot: [0.25, 0, 0],
    });
    return { geo, baseLocalPos, armMesh, sleeveGeo, sleeveBaseLocalPos, sleeveMesh };
  };

  const leftArmRig = buildSkinnedArm(1, leftHand);
  const rightArmRig = buildSkinnedArm(-1, rightHand);

  // Legs & Sneakers
  const legProfile: ProfilePt[] = [
    [0.0, -0.808], [0.068, -0.802], [0.094, -0.778], [0.092, -0.68], [0.089, -0.575],
    [0.084, -0.495], [0.081, -0.45], [0.081, -0.415], [0.083, -0.38], [0.087, -0.335],
    [0.094, -0.245], [0.102, -0.145], [0.104, -0.055], [0.096, 0.0], [0.062, 0.028], [0.0, 0.038],
  ];
  const legRadialSegs = 20;

  const buildSkinnedLeg = (sideSign: 1 | -1, footBone: THREE.Bone) => {
    const pfx = sideSign > 0 ? 'Left' : 'Right';
    const geo = trackGeo(makeClosedLathe(legProfile, legRadialSegs, -Math.PI, Math.PI * 2));
    const baseLocalPos = captureBasePositions(geo);
    weightLeg(geo, sideSign);
    offsetGeometry(geo, sideSign * HIP_BIND_X, HIP_BIND_Y, 0);
    const legMesh = addSkinned(`${pfx}LegMesh`, geo, jeansMat);

    addMesh(footBone, new THREE.SphereGeometry(0.048, 8, 6), skinMat, { name: `${pfx}Ankle`, pos: [0, -0.003, 0] });
    addMesh(footBone, new THREE.BoxGeometry(0.102, 0.056, 0.205), shoeMat, { name: `${pfx}ShoeUpper`, pos: [0, -0.028, 0.042], cast: true });
    addMesh(footBone, new THREE.CylinderGeometry(0.056, 0.059, 0.026, 12), shoeDarkMat, { scale: [0.95, 1, 1.18], pos: [0, -0.004, -0.004], cast: true });
    addMesh(footBone, new THREE.BoxGeometry(0.106, 0.046, 0.054), shoeDarkMat, { pos: [0, -0.032, -0.036] });
    addMesh(footBone, new THREE.BoxGeometry(0.068, 0.034, 0.064), shoeLaceMat, { pos: [0, -0.004, 0.062], rot: [-0.58, 0, 0] });
    for (let li = 0; li < 3; li++) {
      addMesh(footBone, new THREE.BoxGeometry(0.074, 0.007, 0.011), shoeLaceMat, {
        pos: [0, -0.004 - li * 0.008, 0.072 + li * 0.024], rot: [0, li % 2 === 0 ? 0.16 : -0.16, 0],
      });
    }
    addMesh(footBone, new THREE.BoxGeometry(0.095, 0.038, 0.068), shoeMat, { name: `${pfx}ShoeToe`, pos: [0, -0.038, 0.158], rot: [0.22, 0, 0] });
    addMesh(footBone, new THREE.BoxGeometry(0.108, 0.024, 0.264), soleMat, { name: `${pfx}ShoeMidsole`, pos: [0, -0.066, 0.068], cast: true });
    addMesh(footBone, new THREE.BoxGeometry(0.102, 0.02, 0.022), soleMat, { pos: [0, -0.062, 0.194] });
    return { geo, baseLocalPos, legMesh };
  };

  const leftLegRig = buildSkinnedLeg(1, leftFoot);
  const rightLegRig = buildSkinnedLeg(-1, rightFoot);
  const { skeleton, dispose } = finalize();
  const morphTmp = new THREE.Vector3();

  const applyBodyStats = (muscle: number, fat: number) => {
    const m = THREE.MathUtils.clamp(muscle / 100, 0, 1);
    const f = THREE.MathUtils.clamp(fat / 100, 0, 1);
    const skinny = THREE.MathUtils.clamp((22 - fat) / 22, 0, 1) * (1 - m * 0.65);
    const fitTone = THREE.MathUtils.smoothstep(m, 0.14, 1.0);
    const fitPeak = Math.pow(m, 1.2);
    const heavy = THREE.MathUtils.smoothstep(f, 0.22, 1.0);
    const obese = THREE.MathUtils.smoothstep(f, 0.54, 1.0);

    const morphParams: TorsoMorphParams = {
      chestW: 1.01 * (1 - skinny * 0.085 + fitPeak * 0.14 + heavy * 0.2),
      chestD: 0.74 * (1 - skinny * 0.095 + fitPeak * 0.08 + heavy * 0.32),
      bellyW: 0.95 * (1 - skinny * 0.11 - fitPeak * 0.075 * (1 - heavy) + heavy * 0.42 + obese * 0.1),
      bellyD: 0.72 * (1 - skinny * 0.12 - fitPeak * 0.03 * (1 - heavy) + heavy * 0.48 + obese * 0.11),
      skinny, fitTone, fitPeak, heavy, obese,
    };

    const defDetail = fitTone * (1 - THREE.MathUtils.smoothstep(heavy, 0.15, 0.65));
    const skinRough = THREE.MathUtils.clamp(0.72 - fitPeak * 0.14 + obese * 0.05, 0.56, 0.78);
    skinMat.roughness = skinRough;
    armSkinMat.roughness = skinRough;
    armSkinMat.bumpScale = 0.001 + defDetail * 0.013;
    shirtMat.bumpScale = 0.002 + defDetail * 0.015;
    shirtMat.roughness = THREE.MathUtils.clamp(0.78 - fitPeak * 0.08, 0.68, 0.8);
    abdomenShirtMat.bumpScale = 0.002 + defDetail * 0.017;
    abdomenShirtMat.roughness = shirtMat.roughness;
    sleeveMat.roughness = THREE.MathUtils.clamp(0.79 - fitPeak * 0.07, 0.7, 0.82);

    const morphTorsoPart = (geo: THREE.BufferGeometry, base: Float32Array, yShift: number, segs: number, profLen: number) => {
      const arr = (geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      for (let i = 0; i < arr.length; i += 3) {
        evaluateTorsoVertex(base[i], base[i + 1] + yShift, base[i + 2], morphParams, morphTmp);
        arr[i] = morphTmp.x;
        arr[i + 1] = morphTmp.y + CHEST_BIND_Y;
        arr[i + 2] = morphTmp.z;
      }
      finalizeMorphedGeometry(geo, segs, profLen);
    };
    morphTorsoPart(chestGeo, chestBaseLocalPos, 0, chestRadialSegs, CHEST_PROFILE.length);
    morphTorsoPart(abdomenGeo, abdomenBaseLocalPos, -0.22, abdomenRadialSegs, abdomenProfile.length);

    torsoPointInto(morphTmp, -0.05, Math.PI, 0);
    const backLowerZ = morphTmp.z;
    torsoPointInto(morphTmp, 0.15, Math.PI, 0);
    rebuildDuffelStrap(morphParams, Math.min(backLowerZ, morphTmp.z) - 0.096);

    const hipWScale = 1 - skinny * 0.1 + heavy * 0.36 + obese * 0.08 + fitPeak * 0.03;
    const hipDScale = 1 - skinny * 0.11 + heavy * 0.42 + obese * 0.12;
    const waistZShift = heavy * 0.016 + obese * 0.008;
    const pelvisArr = (pelvisGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    for (let i = 0; i < pelvisArr.length; i += 3) {
      pelvisArr[i] = pelvisBasePos[i] * 1.02 * hipWScale;
      pelvisArr[i + 1] = pelvisBasePos[i + 1];
      pelvisArr[i + 2] = pelvisBasePos[i + 2] * 0.8 * hipDScale;
    }
    finalizeMorphedGeometry(pelvisGeo, pelvisRadialSegs, pelvisProfile.length);

    crotchBridge.scale.set(1.08 * hipWScale, 0.62 + heavy * 0.06, 0.78 * hipDScale);
    waistBandAnchor.scale.set(hipWScale, 1, hipDScale);
    waistBandAnchor.position.z = waistZShift;
    buckleGroup.position.z = 0.142 * hipDScale + waistZShift;

    const neckW = 1 - skinny * 0.09 + heavy * 0.05;
    const neckD = 1 - skinny * 0.08 + heavy * 0.06;
    const neckArr = (neckGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    for (let i = 0; i < neckArr.length; i += 3) {
      neckArr[i] = neckBaseLocalPos[i] * neckW;
      neckArr[i + 1] = neckBaseLocalPos[i + 1] + NECK_BIND_Y;
      neckArr[i + 2] = neckBaseLocalPos[i + 2] * neckD;
    }
    finalizeMorphedGeometry(neckGeo, neckRadialSegs, neckProfile.length);

    const headW = 0.9 * (1 - skinny * 0.055 + heavy * 0.07);
    const headD = 1.06 * (1 - skinny * 0.04 + heavy * 0.085);
    const headArr = (headGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    for (let i = 0; i < headArr.length; i += 3) {
      const bx = headBasePos[i], by = headBasePos[i + 1], bz = headBasePos[i + 2];
      const jawBand = 1 - THREE.MathUtils.smoothstep(by, 0.025, 0.088);
      const r = Math.hypot(bx, bz);
      const cheekSide = r > 1e-4 ? Math.abs(bx / r) : 0;
      const chinFront = r > 1e-4 ? Math.max(0, bz / r) : 0;
      const jowlExpand = 1 + jawBand * (heavy * 0.18 + obese * 0.09) * (0.55 + 0.45 * cheekSide);
      headArr[i] = bx * jowlExpand;
      headArr[i + 1] = by - jawBand * chinFront * (heavy * 0.008 + obese * 0.006);
      headArr[i + 2] = bz * jowlExpand + jawBand * chinFront * (heavy * 0.012 + obese * 0.008);
    }
    finalizeMorphedGeometry(headGeo, headRadialSegs, HEAD_PROFILE.length);

    headMesh.scale.set(headW, 1.0, headD);
    const accScaleX = 1 + Math.max(0, headW - 0.9) * 0.85 - skinny * 0.025;
    const accScaleZ = 1 + Math.max(0, headD - 1.06) * 0.7 - skinny * 0.015;
    accessoryGroup.scale.set(accScaleX, 1, accScaleZ);
    hairGroup.scale.set(accScaleX, 1, accScaleZ);
    earMeshes[0].position.x = -0.082 * (headW / 0.9);
    earMeshes[1].position.x = 0.082 * (headW / 0.9);

    const shoulderOffset = 0.2 * (1 - skinny * 0.08 + fitPeak * 0.15 + heavy * 0.19);
    leftShoulder.position.x = shoulderOffset;
    rightShoulder.position.x = -shoulderOffset;
    leftShoulder.position.y = rightShoulder.position.y = 0.21 - heavy * 0.008 + fitPeak * 0.004;

    const armBulk = 1 - skinny * 0.15 + fitPeak * 0.24 + heavy * 0.25;
    const deltScaleW = 0.94 * (1 - skinny * 0.14 + fitPeak * 0.22 + heavy * 0.22);
    const deltScaleD = 0.93 * (1 - skinny * 0.14 + fitPeak * 0.2 + heavy * 0.22);
    const elbowBulk = 1 - skinny * 0.12 + fitPeak * 0.14 + heavy * 0.18;
    const wristScale = 1 - skinny * 0.1 + fitPeak * 0.05 + heavy * 0.11;
    const upperForeScale = 1 - skinny * 0.13 + fitPeak * 0.22 + heavy * 0.18;

    const morphArm = (
      rig: { geo: THREE.BufferGeometry; baseLocalPos: Float32Array; sleeveGeo: THREE.BufferGeometry; sleeveBaseLocalPos: Float32Array },
      sideSign: 1 | -1
    ) => {
      const restX = sideSign * SHOULDER_BIND_X;
      const morphUpper = (by: number, nz: number, tiePinchScale: number) => {
        const midUpper = THREE.MathUtils.smoothstep(by, -0.24, -0.15) * (1 - THREE.MathUtils.smoothstep(by, -0.068, -0.01));
        const deltTiePinch = 1 - fitPeak * tiePinchScale * THREE.MathUtils.smoothstep(by, -0.08, -0.045) * (1 - THREE.MathUtils.smoothstep(by, -0.025, 0.0));
        const upperArmScale = THREE.MathUtils.lerp(elbowBulk, armBulk, THREE.MathUtils.smoothstep(by, -0.265, -0.205)) * deltTiePinch;
        return { midUpper, upperArmScale, deltCapWeight: THREE.MathUtils.smoothstep(by, -0.04, 0.01) };
      };

      const arr = (rig.geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      for (let i = 0; i < arr.length; i += 3) {
        const bx = rig.baseLocalPos[i], by = rig.baseLocalPos[i + 1], bz = rig.baseLocalPos[i + 2];
        const r = Math.hypot(bx, bz);
        const nz = r > 1e-4 ? bz / r : 0;
        const { midUpper, upperArmScale, deltCapWeight } = morphUpper(by, nz, 0.08);
        const forearmScale = THREE.MathUtils.lerp(wristScale, upperForeScale, THREE.MathUtils.smoothstep(by, -0.505, -0.32));
        const sxBase = THREE.MathUtils.lerp(forearmScale, upperArmScale, THREE.MathUtils.smoothstep(by, -0.29, -0.24));
        arr[i] = restX + bx * THREE.MathUtils.lerp(sxBase, deltScaleW, deltCapWeight);
        arr[i + 1] = SHOULDER_BIND_Y + by;
        arr[i + 2] =
          bz * THREE.MathUtils.lerp(sxBase, deltScaleD, deltCapWeight) +
          Math.max(0, nz) * fitTone * (1 - obese * 0.4) * 0.017 * midUpper -
          Math.max(0, -nz) * (fitPeak * 0.012 + heavy * 0.012) * midUpper;
      }
      finalizeMorphedGeometry(rig.geo, armRadialSegs, ARM_PROFILE.length);

      const sArr = (rig.sleeveGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      for (let i = 0; i < sArr.length; i += 3) {
        const bx = rig.sleeveBaseLocalPos[i], by = rig.sleeveBaseLocalPos[i + 1], bz = rig.sleeveBaseLocalPos[i + 2];
        const r = Math.hypot(bx, bz);
        const nz = r > 1e-4 ? bz / r : 0;
        const { midUpper, upperArmScale, deltCapWeight } = morphUpper(by, nz, 0.055);
        sArr[i] = restX + bx * THREE.MathUtils.lerp(upperArmScale, deltScaleW, deltCapWeight);
        sArr[i + 1] = SHOULDER_BIND_Y + by;
        sArr[i + 2] =
          bz * THREE.MathUtils.lerp(upperArmScale, deltScaleD, deltCapWeight) +
          Math.max(0, nz) * fitTone * (1 - obese * 0.4) * 0.018 * midUpper -
          Math.max(0, -nz) * (fitPeak * 0.013 + heavy * 0.013) * midUpper;
      }
      finalizeMorphedGeometry(rig.sleeveGeo, armRadialSegs, sleeveProfile.length);
    };
    morphArm(leftArmRig, 1);
    morphArm(rightArmRig, -1);

    const hipOffset = 0.096 * (1 - skinny * 0.04 + fitPeak * 0.08 + heavy * 0.27 + obese * 0.08);
    leftHip.position.x = hipOffset;
    rightHip.position.x = -hipOffset;
    const legBulk = 1 - skinny * 0.13 + fitPeak * 0.19 + heavy * 0.33;
    const shinBulk = 1 - skinny * 0.11 + fitPeak * 0.12 + heavy * 0.22;

    const morphLeg = (rig: { geo: THREE.BufferGeometry; baseLocalPos: Float32Array }, sideSign: 1 | -1) => {
      const arr = (rig.geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
      const restX = sideSign * HIP_BIND_X;
      for (let i = 0; i < arr.length; i += 3) {
        const bx = rig.baseLocalPos[i], by = rig.baseLocalPos[i + 1], bz = rig.baseLocalPos[i + 2];
        const r = Math.hypot(bx, bz);
        const nz = r > 1e-4 ? bz / r : 0;
        const nOuter = r > 1e-4 ? (bx * sideSign) / r : 0;
        const nInner = Math.max(0, -nOuter);
        const localBulk = THREE.MathUtils.lerp(shinBulk, legBulk, THREE.MathUtils.smoothstep(by, -0.46, -0.37));
        const quadBand = THREE.MathUtils.smoothstep(by, -0.37, -0.22) * (1 - THREE.MathUtils.smoothstep(by, -0.06, 0.02));
        const innerRelief = THREE.MathUtils.lerp(
          1,
          nInner * (1 - (heavy * 0.14 + fitPeak * 0.08)) + (1 - nInner),
          THREE.MathUtils.smoothstep(by, -0.415, -0.28)
        );
        const kneeBump =
          Math.max(0, nz) * 0.0045 *
          THREE.MathUtils.smoothstep(by, -0.455, -0.422) *
          (1 - THREE.MathUtils.smoothstep(by, -0.408, -0.375));
        const calfBand =
          THREE.MathUtils.smoothstep(by, -0.695, -0.585) *
          (1 - THREE.MathUtils.smoothstep(by, -0.495, -0.425));

        arr[i] = restX + bx * localBulk * innerRelief + sideSign * Math.max(0, nOuter) * (fitPeak * 0.014 + heavy * 0.012) * quadBand;
        arr[i + 1] = HIP_BIND_Y + by;
        arr[i + 2] = bz * localBulk * 1.04 + Math.max(0, nz) * fitPeak * 0.018 * quadBand + kneeBump - Math.max(0, -nz) * fitPeak * 0.014 * calfBand;
      }
      finalizeMorphedGeometry(rig.geo, legRadialSegs, legProfile.length);
    };
    morphLeg(leftLegRig, 1);
    morphLeg(rightLegRig, -1);
  };

  applyBodyStats(28, 22);
  return {
    joints,
    skeleton,
    skinnedMeshes,
    applyBodyStats,
    getDuffelRestOffset,
    updateDuffelPhysics,
    dispose,
  };
}

export function createHumanDummyRig(textures: ProceduralTextureSet): HumanoidDummyRig {
  const s = createRigScaffold(textures, 'HumanDummyRoot', 'HumanDummyShadow', 0.52);
  const { trackGeo, stdMat, addMesh, addSkinned, skinnedMeshes, joints, finalize } = s;
  const { pelvis, spine, chest, neck, head, leftShoulder, leftElbow, leftHand, rightShoulder, rightElbow, rightHand, leftHip, leftKnee, leftFoot, rightHip, rightKnee, rightFoot } = joints;

  const shellMat = stdMat({ color: 0xd9a684, roughness: 0.72, metalness: 0.02 });
  const jointLigamentMat = stdMat({ color: 0x252a32, roughness: 0.82, metalness: 0.08 });
  const steelPinMat = stdMat({ color: 0x737b86, roughness: 0.34, metalness: 0.74 });
  const targetMat = stdMat({ color: 0x9e3030, roughness: 0.56, metalness: 0.04 });

  const pelvisProfile: ProfilePt[] = [[0.0, -0.115], [0.116, -0.092], [0.148, -0.025], [0.144, 0.045], [0.138, 0.082], [0.0, 0.092]];
  const pelvisGeo = trackGeo(makeClosedLathe(pelvisProfile, 16, -Math.PI, Math.PI * 2));
  const pelvisArr = (pelvisGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  for (let i = 0; i < pelvisArr.length; i += 3) {
    pelvisArr[i] *= 1.04;
    pelvisArr[i + 2] *= 0.78;
  }
  finalizeMorphedGeometry(pelvisGeo, 16, pelvisProfile.length, false);
  applySkinWeights(pelvisGeo, (_x, y, _z, out) => {
    const w = THREE.MathUtils.smoothstep(y, 0.045, 0.092) * 0.16;
    out.push([BONE.Hips, 1 - w], [BONE.Spine, w]);
  });
  addSkinned('DummyPelvisMesh', pelvisGeo, shellMat);

  addMesh(pelvis, new THREE.SphereGeometry(0.102, 10, 8), jointLigamentMat, { scale: [1.02, 0.62, 0.74], pos: [0, -0.068, 0], cast: true });
  addMesh(pelvis, new THREE.CylinderGeometry(0.148, 0.151, 0.03, 18), jointLigamentMat, { scale: [1.03, 1, 0.78], pos: [0, 0.068, 0] });

  const abdomenProfile: ProfilePt[] = [
    [0.0, -0.05], [0.138, -0.036], [0.14, -0.012], [0.141, 0.012], [0.141, 0.036],
    [0.141, 0.06], [0.14, 0.084], [0.141, 0.108], [0.142, 0.132], [0.144, 0.156],
    [0.147, 0.18], [0.152, 0.202], [0.155, 0.22], [0.0, 0.235],
  ];
  const abdomenGeo = trackGeo(makeClosedLathe(abdomenProfile, 28, -Math.PI, Math.PI * 2));
  const chestGeo = trackGeo(makeClosedLathe(CHEST_PROFILE, 28, -Math.PI, Math.PI * 2));

  const shapeTorsoGeo = (geo: THREE.BufferGeometry, yOffsetToChest: number, segs: number, profLen: number) => {
    const arr = (geo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const bx = arr[i], byInChest = arr[i + 1] + yOffsetToChest, bz = arr[i + 2];
      const r = Math.hypot(bx, bz);
      if (r < 1e-5) {
        arr[i + 1] = byInChest + CHEST_BIND_Y;
        continue;
      }
      const nx = bx / r, nz = bz / r, absNx = Math.abs(nx);
      const cWeight = THREE.MathUtils.smoothstep(byInChest, -0.045, 0.065);
      const pecBand = THREE.MathUtils.smoothstep(byInChest, 0.072, 0.108) * (1 - THREE.MathUtils.smoothstep(byInChest, 0.205, 0.252));
      const pecLobe = THREE.MathUtils.smoothstep(absNx, 0.05, 0.24) * (1 - THREE.MathUtils.smoothstep(absNx, 0.48, 0.72));
      const sternalCut = 1 - THREE.MathUtils.smoothstep(absNx, 0.0, 0.07);
      const latBand = THREE.MathUtils.smoothstep(byInChest, -0.01, 0.11) * (1 - THREE.MathUtils.smoothstep(byInChest, 0.205, 0.265));
      const latSide = Math.pow(absNx, 1.25) * THREE.MathUtils.smoothstep(-nz, -0.45, 0.35);
      arr[i] = bx * THREE.MathUtils.lerp(0.93, 1.05, cWeight) + Math.sign(bx) * (0.008 * latBand * latSide);
      arr[i + 1] = byInChest + CHEST_BIND_Y;
      arr[i + 2] = bz * THREE.MathUtils.lerp(0.71, 0.76, cWeight) + 0.35 * pecBand * Math.pow(Math.max(0, nz), 1.3) * (0.014 * pecLobe - 0.004 * sternalCut);
    }
    finalizeMorphedGeometry(geo, segs, profLen, false);
  };

  shapeTorsoGeo(abdomenGeo, -0.22, 28, abdomenProfile.length);
  applySkinWeights(abdomenGeo, weightAbdomen);
  addSkinned('DummyAbdomenMesh', abdomenGeo, shellMat);

  shapeTorsoGeo(chestGeo, 0, 28, CHEST_PROFILE.length);
  applySkinWeights(chestGeo, weightChest);
  addSkinned('DummyChestMesh', chestGeo, shellMat);

  addMesh(spine, new THREE.CylinderGeometry(0.136, 0.138, 0.026, 20), jointLigamentMat, { scale: [0.96, 1, 0.73], pos: [0, 0.055, 0] });
  for (let vi = 0; vi < 4; vi++) {
    addMesh(spine, new THREE.BoxGeometry(0.028, 0.026, 0.022), steelPinMat, { pos: [0, 0.03 + vi * 0.048, -0.104] });
    addMesh(chest, new THREE.BoxGeometry(0.026, 0.028, 0.022), steelPinMat, { pos: [0, 0.045 + vi * 0.054, -0.128 - vi * 0.004] });
  }
  addMesh(chest, new THREE.BoxGeometry(0.088, 0.115, 0.016), targetMat, { pos: [0, 0.125, 0.139] });
  addMesh(chest, new THREE.CylinderGeometry(0.013, 0.013, 0.018, 12), steelPinMat, { rot: [Math.PI / 2, 0, 0], pos: [0, 0.125, 0.143] });
  for (const side of [-1, 1] as const) {
    addMesh(chest, new THREE.BoxGeometry(0.135, 0.02, 0.03), jointLigamentMat, {
      pos: [side * 0.105, 0.225, 0.075], rot: [0, -side * 0.26, -side * 0.14],
    });
  }
  addMesh(
    chest,
    makeClosedLathe([[0.0, 0.0], [0.094, 0.004], [0.07, 0.026], [0.055, 0.045], [0.0, 0.052]], 16),
    shellMat,
    { scale: [1.0, 0.88, 0.72], pos: [0, 0.248, -0.004], cast: true }
  );

  // Neck & Head
  const neckGeo = trackGeo(makeClosedLathe([[0.0, -0.028], [0.055, -0.01], [0.048, 0.045], [0.045, 0.095], [0.0, 0.115]], 16));
  offsetGeometry(neckGeo, 0, NECK_BIND_Y, 0);
  applySkinWeights(neckGeo, weightNeck);
  addSkinned('DummyNeckMesh', neckGeo, shellMat);
  addMesh(neck, new THREE.CylinderGeometry(0.052, 0.055, 0.024, 16), jointLigamentMat, { pos: [0, 0.045, 0] });

  addMesh(head, makeClosedLathe(HEAD_PROFILE, 20, -Math.PI, Math.PI * 2), shellMat, {
    name: 'DummyHeadMesh', scale: [0.9, 1.0, 1.06], cast: true,
  });
  addMesh(head, new THREE.BoxGeometry(0.02, 0.038, 0.022), shellMat, { pos: [0, 0.098, 0.091], rot: [-0.2, 0, 0] });
  addMesh(head, new THREE.BoxGeometry(0.128, 0.024, 0.024), jointLigamentMat, { pos: [0, 0.122, 0.088] });
  addMesh(head, new THREE.BoxGeometry(0.014, 0.14, 0.016), targetMat, { pos: [0, 0.125, 0.089] });
  addMesh(head, new THREE.TorusGeometry(0.086, 0.0055, 6, 22), jointLigamentMat, {
    rot: [Math.PI / 2, 0, 0], scale: [0.92, 1.06, 1], pos: [0, 0.145, 0],
  });
  for (const ex of [-0.082, 0.082]) {
    addMesh(head, new THREE.CylinderGeometry(0.015, 0.015, 0.018, 10), steelPinMat, { rot: [0, 0, Math.PI / 2], pos: [ex, 0.092, -0.004] });
  }

  // Arms
  const buildDummyArm = (sideSign: 1 | -1, shoulderBone: THREE.Bone, elbowBone: THREE.Bone, handBone: THREE.Bone) => {
    const geo = trackGeo(makeClosedLathe(ARM_PROFILE, 20));
    weightArm(geo, sideSign);
    offsetGeometry(geo, sideSign * SHOULDER_BIND_X, SHOULDER_BIND_Y, 0);
    addSkinned(sideSign > 0 ? 'DummyLeftArmMesh' : 'DummyRightArmMesh', geo, shellMat);

    addMesh(shoulderBone, new THREE.SphereGeometry(0.053, 12, 10), jointLigamentMat, { scale: [0.92, 0.96, 0.92], pos: [-sideSign * 0.006, 0, 0] });
    addMesh(shoulderBone, new THREE.CylinderGeometry(0.012, 0.012, 0.02, 10), steelPinMat, { rot: [0, 0, Math.PI / 2], pos: [sideSign * 0.045, 0, 0] });
    addMesh(elbowBone, new THREE.CylinderGeometry(0.041, 0.041, 0.042, 14), jointLigamentMat);
    addMesh(elbowBone, new THREE.CylinderGeometry(0.011, 0.011, 0.088, 10), steelPinMat, { rot: [0, 0, Math.PI / 2] });
    addMesh(handBone, new THREE.CylinderGeometry(0.029, 0.029, 0.024, 12), jointLigamentMat, { pos: [0, 0.002, 0] });
    addMesh(handBone, new THREE.BoxGeometry(0.036, 0.062, 0.054), shellMat, { pos: [0, -0.03, 0.004], cast: true });
    addMesh(handBone, new THREE.BoxGeometry(0.032, 0.038, 0.042), jointLigamentMat, {
      pos: [-sideSign * 0.006, -0.066, 0.011], rot: [0, 0, sideSign * 0.22], cast: true,
    });
    addMesh(handBone, new THREE.BoxGeometry(0.019, 0.036, 0.022), shellMat, { pos: [-sideSign * 0.018, -0.026, 0.03], rot: [0.25, 0, 0] });
  };
  buildDummyArm(1, leftShoulder, leftElbow, leftHand);
  buildDummyArm(-1, rightShoulder, rightElbow, rightHand);

  // Legs
  const dummyLegProfile: ProfilePt[] = [
    [0.0, -0.808], [0.041, -0.798], [0.044, -0.768], [0.05, -0.685], [0.064, -0.59],
    [0.063, -0.505], [0.056, -0.45], [0.054, -0.415], [0.057, -0.375], [0.068, -0.315],
    [0.08, -0.225], [0.089, -0.13], [0.092, -0.055], [0.084, 0.0], [0.056, 0.028], [0.0, 0.038],
  ];
  const buildDummyLeg = (sideSign: 1 | -1, hipBone: THREE.Bone, kneeBone: THREE.Bone, footBone: THREE.Bone) => {
    const geo = trackGeo(makeClosedLathe(dummyLegProfile, 20, -Math.PI, Math.PI * 2));
    weightLeg(geo, sideSign);
    offsetGeometry(geo, sideSign * HIP_BIND_X, HIP_BIND_Y, 0);
    addSkinned(sideSign > 0 ? 'DummyLeftLegMesh' : 'DummyRightLegMesh', geo, shellMat);

    addMesh(hipBone, new THREE.CylinderGeometry(0.088, 0.092, 0.036, 16), jointLigamentMat, { pos: [0, -0.015, 0] });
    addMesh(kneeBone, new THREE.CylinderGeometry(0.056, 0.056, 0.052, 16), jointLigamentMat);
    addMesh(kneeBone, new THREE.BoxGeometry(0.056, 0.058, 0.022), shellMat, { pos: [0, 0.005, 0.052], cast: true });
    addMesh(kneeBone, new THREE.CylinderGeometry(0.013, 0.013, 0.118, 10), steelPinMat, { rot: [0, 0, Math.PI / 2] });
    addMesh(footBone, new THREE.SphereGeometry(0.045, 10, 8), jointLigamentMat, { pos: [0, -0.003, 0] });
    addMesh(footBone, new THREE.BoxGeometry(0.022, 0.072, 0.016), jointLigamentMat, { pos: [0, 0.032, -0.042] });
    addMesh(footBone, new THREE.BoxGeometry(0.086, 0.044, 0.185), shellMat, { pos: [0, -0.036, 0.045], cast: true });
    addMesh(footBone, new THREE.BoxGeometry(0.082, 0.032, 0.062), shellMat, { pos: [0, -0.044, 0.152], rot: [0.18, 0, 0] });
    addMesh(footBone, new THREE.BoxGeometry(0.092, 0.022, 0.244), jointLigamentMat, { pos: [0, -0.064, 0.064], cast: true });
  };
  buildDummyLeg(1, leftHip, leftKnee, leftFoot);
  buildDummyLeg(-1, rightHip, rightKnee, rightFoot);

  const { skeleton, dispose } = finalize();
  return { joints, skeleton, skinnedMeshes, dispose };
}
