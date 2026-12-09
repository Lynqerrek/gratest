import * as THREE from 'three';
import {
  computeTwoBoneLegLocalIK,
  getRequiredAnkleClearance,
  sampleStairAwareFootprint,
} from '../playerAnims';
import { applyForcesAndDamping } from './euphoriaBehavior';
import {
  BONE_DIM,
  RagdollInternalContext,
  SEG,
  SEG_COUNT,
} from './types';
import {
  applySweeperImpulses,
  resolveHorizontalStandClearance,
  sampleLocalCeilingHeight,
  sampleLocalGround,
  solveAllWorldContacts,
} from './worldContacts';
import {
  commitVelocities,
  computeCenterOfMass,
  integratePredict,
  solveAllBallJoints,
  solveXPBDConstraints,
} from './xpbdSolver';

export function extractSettledYaw(
  ctx: RagdollInternalContext,
  fallbackYaw: number,
  isSupine = true
): number {
  const ch = ctx.bodies[SEG.CHEST];
  // When lying flat, spine axis (+Y) defines ground orientation cleanly:
  // Supine stands up facing toward feet (-chestUp); Prone pushes up facing toward head (+chestUp).
  ctx._v1.set(0, 1, 0).applyQuaternion(ch.quat);
  const upHorizSq = ctx._v1.x * ctx._v1.x + ctx._v1.z * ctx._v1.z;
  if (upHorizSq > 0.16) {
    const sign = isSupine ? -1 : 1;
    return Math.atan2(ctx._v1.x * sign, ctx._v1.z * sign);
  }
  ctx._v1.set(0, 0, 1).applyQuaternion(ch.quat);
  ctx._v1.y = 0;
  if (ctx._v1.lengthSq() > 0.08) {
    return Math.atan2(ctx._v1.x, ctx._v1.z);
  }
  return fallbackYaw;
}

export function sampleGetUpHeadroom(
  ctx: RagdollInternalContext,
  pelX: number,
  pelZ: number,
  floorY: number
): number {
  const sinY = Math.sin(ctx.currentYaw);
  const cosY = Math.cos(ctx.currentYaw);
  const ch = ctx.bodies[SEG.CHEST].pos;
  const hd = ctx.bodies[SEG.HEAD].pos;
  return Math.min(
    sampleLocalCeilingHeight(ctx, pelX, pelZ, floorY, 0.34),
    sampleLocalCeilingHeight(
      ctx,
      THREE.MathUtils.clamp(pelX + sinY * 0.24, -44, 44),
      THREE.MathUtils.clamp(pelZ + cosY * 0.24, -44, 44),
      floorY,
      0.30
    ),
    sampleLocalCeilingHeight(ctx, ch.x, ch.z, floorY, 0.28),
    sampleLocalCeilingHeight(ctx, hd.x, hd.z, floorY, 0.24)
  );
}

export function beginGetUp(ctx: RagdollInternalContext): void {
  const pel = ctx.bodies[SEG.PELVIS];
  const ch = ctx.bodies[SEG.CHEST];

  // Evaluate prone vs. supine (including side-lying tie-break via pelvis) and which shoulder is raised
  ctx._v1.set(0, 0, 1).applyQuaternion(ch.quat); // chest forward normal
  if (Math.abs(ctx._v1.y) > 0.18) {
    ctx.getUpSupine = ctx._v1.y > 0;
  } else {
    ctx._vWorkA.set(0, 0, 1).applyQuaternion(pel.quat);
    ctx.getUpSupine = ctx._v1.y + ctx._vWorkA.y * 0.65 >= 0;
  }

  ctx._v2.set(1, 0, 0).applyQuaternion(ch.quat); // chest left vector
  ctx.getUpRollSide = ctx._v2.y >= 0 ? 1 : -1;

  ctx.currentYaw = extractSettledYaw(ctx, ctx.currentYaw, ctx.getUpSupine);
  const rawFloorY = sampleLocalGround(ctx, pel.pos.x, pel.pos.z, pel.pos.y + 0.35, 0.35, 0.12);
  const standCheckH = ctx.returnToActiveStand ? 1.82 : 0.95;
  const [safeAnchorX, safeAnchorZ] = resolveHorizontalStandClearance(
    ctx,
    pel.pos.x,
    pel.pos.z,
    rawFloorY,
    0.34,
    standCheckH
  );
  ctx.getUpAnchorX = safeAnchorX;
  ctx.getUpAnchorZ = safeAnchorZ;
  ctx.getUpFloorY = sampleLocalGround(
    ctx,
    ctx.getUpAnchorX,
    ctx.getUpAnchorZ,
    pel.pos.y + 0.35,
    0.35,
    0.12
  );

  const headroom = ctx.returnToActiveStand
    ? Infinity
    : sampleGetUpHeadroom(ctx, ctx.getUpAnchorX, ctx.getUpAnchorZ, ctx.getUpFloorY);
  ctx.getUpHeadroom = headroom;
  ctx.getUpLowRoof = !ctx.returnToActiveStand && headroom < 1.80;

  for (let i = 0; i < SEG_COUNT; i++) {
    ctx.getUpStartPos[i].copy(ctx.bodies[i].pos);
    ctx.getUpStartQuat[i].copy(ctx.bodies[i].quat);
  }

  ctx.mode = 'GET_UP';
  ctx.getUpTimer = 0;
  ctx.getUpFinishedFlag = false;
  ctx.getUpIkInitialized = false;
  ctx.getUpPelFloorY = ctx.getUpFloorY;
  ctx.getUpPelvisIkDrop = 0;
  ctx.getUpBasePelvisY = 0;
  ctx.getUpLFootSurfaceY = ctx.getUpFloorY;
  ctx.getUpRFootSurfaceY = ctx.getUpFloorY;
  ctx.getUpLFootTargetY = ctx.getUpFloorY + BONE_DIM.SOLE_HEIGHT + 0.004;
  ctx.getUpRFootTargetY = ctx.getUpFloorY + BONE_DIM.SOLE_HEIGHT + 0.004;
  ctx.getUpLFootIkBlend = 0;
  ctx.getUpRFootIkBlend = 0;
  ctx.impactPeakSpeed = 0;
  ctx.airbornePeakSpeed = 0;
  ctx.standStaggerTimer = 0;
  ctx.standBalanceDeficit = 0;
  ctx.pinCollapseCooldown = 0.18;
  ctx.getUpBumpCooldown = 0;
}

/**
 * Get-Up Vulnerability Meter (1.0 -> 0.0):
 * Starts at 1.0 when beginning to get up from the floor and decreases smoothly
 * toward 0.0 as the character approaches full upright stance.
 */
export function getGetUpVulnerability(ctx: RagdollInternalContext): number {
  if (ctx.mode !== 'GET_UP') return 0;
  const p = THREE.MathUtils.clamp(ctx.getUpTimer / Math.max(0.05, ctx.getUpDuration), 0, 1);
  return Math.pow(1 - p, 1.35);
}

export function evaluateGetUpTargetPose(
  ctx: RagdollInternalContext,
  p: number,
  dt = 1 / 60
): void {
  const s = ctx.getUpRollSide;
  type KeyPose = [
    number, number, number,
    number, number, number,
    number, number,
    number, number, number,
    number, number, number,
    number, number, number,
    number, number, number,
    number
  ];

  const latFlare = THREE.MathUtils.clamp(0.048 + (ctx.lShOffX - 0.184) * 4.3, 0.05, 0.41);

  // Clean premade Supine Get-Up (roll onto hip & support arm -> plant lead foot -> rise cleanly into IDLE)
  const supineFrames: Array<{ t: number; v: KeyPose }> = [
    {
      t: 0.0,
      v: [
        -1.42, s * 0.10, 0,
        0.14, -s * 0.06, 0,
        0.22, 0,
        -0.24, latFlare + 0.12, -0.45,
        -0.24, -(latFlare + 0.12), -0.45,
        -0.18, 0.08, 0.34,
        -0.16, -0.08, 0.30,
        0.0,
      ],
    },
    {
      t: 0.22,
      v: [
        -0.78, s * 0.24, -s * 0.18,
        0.48, -s * 0.12, 0,
        0.24, s * 0.10,
        s > 0 ? -0.92 : -0.18, s > 0 ? latFlare + 0.06 : latFlare + 0.22, s > 0 ? -0.95 : -0.82,
        s > 0 ? -0.18 : -0.92, s > 0 ? -(latFlare + 0.22) : -(latFlare + 0.06), s > 0 ? -0.82 : -0.95,
        s > 0 ? -1.42 : -0.86, 0.10, s > 0 ? 1.98 : 1.72,
        s > 0 ? -0.86 : -1.42, -0.10, s > 0 ? 1.72 : 1.98,
        0.05,
      ],
    },
    {
      t: 0.48,
      v: [
        0.24, s * 0.08, -s * 0.12,
        0.48, s * 0.08, 0,
        -0.34, 0,
        s > 0 ? -0.78 : -0.34, s > 0 ? latFlare + 0.08 : latFlare + 0.18, s > 0 ? -0.46 : -0.92,
        s > 0 ? -0.34 : -0.78, s > 0 ? -(latFlare + 0.18) : -(latFlare + 0.08), s > 0 ? -0.92 : -0.46,
        s > 0 ? -1.34 : -0.54, 0.08, s > 0 ? 1.88 : 1.56,
        s > 0 ? -0.54 : -1.34, -0.08, s > 0 ? 1.56 : 1.88,
        0.18,
      ],
    },
    {
      t: 0.74,
      v: [
        0.16, 0, -0.08,
        0.30, 0.08, 0,
        -0.20, 0,
        -0.26, latFlare + 0.04, -0.60,
        -0.22, -(latFlare + 0.04), -0.56,
        s > 0 ? -0.70 : -0.40, 0.04, s > 0 ? 1.08 : 0.76,
        s > 0 ? -0.40 : -0.70, -0.04, s > 0 ? 0.76 : 1.08,
        0.26,
      ],
    },
    {
      t: 1.0,
      v: [
        0, -0.014, -0.11,
        0.034, 0.11, 0.01,
        0, 0.03,
        0.025, latFlare, -0.26,
        -0.035, -latFlare, -0.22,
        -0.055, 0.024, 0.10,
        0.055, -0.024, 0.07,
        0.28,
      ],
    },
  ];

  // Clean premade Prone Get-Up (tuck hands under chest -> push up & step lead foot -> rise cleanly into IDLE)
  const proneFrames: Array<{ t: number; v: KeyPose }> = [
    {
      t: 0.0,
      v: [
        1.42, s * 0.10, 0,
        -0.14, 0, 0,
        -0.34, -s * 0.12,
        -1.08, latFlare + 0.24, -1.52,
        -1.08, -(latFlare + 0.24), -1.52,
        0.06, 0.06, 0.22,
        0.08, -0.06, 0.26,
        0.0,
      ],
    },
    {
      t: 0.22,
      v: [
        0.96, s * 0.08, s * 0.06,
        -0.20, -s * 0.08, 0,
        -0.38, 0,
        -1.02, latFlare + 0.14, -1.16,
        -1.02, -(latFlare + 0.14), -1.16,
        s > 0 ? -0.88 : -0.18, 0.10, s > 0 ? 1.56 : 0.88,
        s > 0 ? -0.18 : -0.88, -0.10, s > 0 ? 0.88 : 1.56,
        0.04,
      ],
    },
    {
      t: 0.48,
      v: [
        0.42, 0, -s * 0.08,
        0.38, s * 0.08, 0,
        -0.36, 0,
        -0.74, latFlare + 0.10, -0.44,
        -0.70, -(latFlare + 0.10), -0.44,
        s > 0 ? -1.32 : -0.22, 0.08, s > 0 ? 1.84 : 0.86,
        s > 0 ? -0.22 : -1.32, -0.08, s > 0 ? 0.86 : 1.84,
        0.14,
      ],
    },
    {
      t: 0.74,
      v: [
        0.16, 0, -0.08,
        0.30, 0.08, 0,
        -0.20, 0,
        -0.24, latFlare + 0.04, -0.58,
        -0.20, -(latFlare + 0.04), -0.54,
        s > 0 ? -0.68 : -0.38, 0.04, s > 0 ? 1.04 : 0.72,
        s > 0 ? -0.38 : -0.68, -0.04, s > 0 ? 0.72 : 1.04,
        0.20,
      ],
    },
    {
      t: 1.0,
      v: [
        0, -0.014, -0.11,
        0.034, 0.11, 0.01,
        0, 0.03,
        0.025, latFlare, -0.26,
        -0.035, -latFlare, -0.22,
        -0.055, 0.024, 0.10,
        0.055, -0.024, 0.07,
        0.22,
      ],
    },
  ];

  // Clean premade Low-Roof Crouch Get-Up (stays low under tunnels/beams and phases straight into CROUCH_IDLE)
  const supineLowFrames: Array<{ t: number; v: KeyPose }> = [
    supineFrames[0],
    {
      t: 0.24,
      v: [
        -0.76, s * 0.28, -s * 0.20,
        0.62, -s * 0.10, 0,
        -0.18, s * 0.10,
        s > 0 ? -0.96 : -0.22, s > 0 ? latFlare + 0.04 : latFlare + 0.20, -0.88,
        s > 0 ? -0.22 : -0.96, s > 0 ? -(latFlare + 0.20) : -(latFlare + 0.04), -0.88,
        s > 0 ? -1.46 : -1.22, 0.12, 2.08,
        s > 0 ? -1.22 : -1.46, -0.12, 2.12,
        0.04,
      ],
    },
    {
      t: 0.52,
      v: [
        0.16, s * 0.06, -s * 0.16,
        0.82, s * 0.12, 0,
        -0.52, 0,
        -0.66, latFlare + 0.06, -0.82,
        -0.60, -(latFlare + 0.06), -0.82,
        -1.36, 0.11, 2.22,
        -1.20, -0.11, 2.12,
        0.10,
      ],
    },
    {
      t: 0.78,
      v: [
        0.04, 0, -0.22,
        0.80, 0.20, 0,
        -0.58, -0.05,
        -0.34, latFlare + 0.02, -0.90,
        -0.32, -(latFlare + 0.02), -0.90,
        -1.28, 0.10, 2.20,
        -1.10, -0.10, 2.04,
        0.13,
      ],
    },
    {
      t: 1.0,
      v: [
        0, 0, -0.24,
        0.80, 0.24, 0,
        -0.62, -0.08,
        -0.28, latFlare, -0.92,
        -0.28, -latFlare, -0.92,
        -1.26, 0.10, 2.18,
        -1.08, -0.10, 2.02,
        0.14,
      ],
    },
  ];

  const proneLowFrames: Array<{ t: number; v: KeyPose }> = [
    proneFrames[0],
    {
      t: 0.24,
      v: [
        0.84, s * 0.08, s * 0.06,
        0.18, -s * 0.06, 0,
        -0.36, 0,
        -0.96, latFlare + 0.08, -1.04,
        -0.96, -(latFlare + 0.08), -1.04,
        s > 0 ? -1.24 : -0.86, 0.12, 1.98,
        s > 0 ? -0.86 : -1.24, -0.12, 1.92,
        0.04,
      ],
    },
    {
      t: 0.52,
      v: [
        0.20, 0, -s * 0.12,
        0.82, s * 0.12, 0,
        -0.50, 0,
        -0.64, latFlare + 0.06, -0.84,
        -0.60, -(latFlare + 0.06), -0.84,
        -1.36, 0.11, 2.22,
        -1.18, -0.11, 2.08,
        0.09,
      ],
    },
    {
      t: 0.78,
      v: [
        0.04, 0, -0.22,
        0.80, 0.20, 0,
        -0.58, -0.05,
        -0.34, latFlare + 0.02, -0.90,
        -0.32, -(latFlare + 0.02), -0.90,
        -1.28, 0.10, 2.20,
        -1.10, -0.10, 2.04,
        0.12,
      ],
    },
    {
      t: 1.0,
      v: [
        0, 0, -0.24,
        0.80, 0.24, 0,
        -0.62, -0.08,
        -0.28, latFlare, -0.92,
        -0.28, -latFlare, -0.92,
        -1.26, 0.10, 2.18,
        -1.08, -0.10, 2.02,
        0.13,
      ],
    },
  ];

  const clampedP = THREE.MathUtils.clamp(p, 0, 1);
  const prePelX = THREE.MathUtils.clamp(ctx.getUpAnchorX, -44, 44);
  const prePelZ = THREE.MathUtils.clamp(ctx.getUpAnchorZ, -44, 44);
  if (!ctx.returnToActiveStand) {
    const liveHeadroom = sampleGetUpHeadroom(ctx, prePelX, prePelZ, ctx.getUpFloorY);
    if (liveHeadroom < 1.80) {
      ctx.getUpLowRoof = true;
      ctx.getUpHeadroom = Math.min(ctx.getUpHeadroom, liveHeadroom);
    } else if (!ctx.getUpLowRoof) {
      ctx.getUpHeadroom = liveHeadroom;
    }
  }

  const lowRoof = !ctx.returnToActiveStand && ctx.getUpLowRoof;
  const headroom = ctx.getUpHeadroom;
  const frames = lowRoof
    ? ctx.getUpSupine
      ? supineLowFrames
      : proneLowFrames
    : ctx.getUpSupine
    ? supineFrames
    : proneFrames;

  let f0 = frames[0];
  let f1 = frames[frames.length - 1];
  let localU = 1;
  for (let i = 0; i < frames.length - 1; i++) {
    if (clampedP >= frames[i].t && clampedP <= frames[i + 1].t) {
      f0 = frames[i];
      f1 = frames[i + 1];
      const span = Math.max(1e-4, f1.t - f0.t);
      const rawU = (clampedP - f0.t) / span;
      localU = rawU * rawU * (3 - 2 * rawU);
      break;
    }
  }

  const lerpK = (idx: number) => THREE.MathUtils.lerp(f0.v[idx], f1.v[idx], localU);
  const pelPitch = lerpK(0);
  const pelRoll = lerpK(1);
  const pelYaw = lerpK(2);
  const torsoPitch = lerpK(3);
  const torsoYaw = lerpK(4);
  const torsoRoll = lerpK(5);
  let headPitch = lerpK(6);
  const headYaw = lerpK(7);
  const lShX = lerpK(8);
  const lShZ = lerpK(9);
  const lElbX = lerpK(10);
  const rShX = lerpK(11);
  const rShZ = lerpK(12);
  const rElbX = lerpK(13);
  let lHipX = lerpK(14);
  const lHipZ = lerpK(15);
  let lKneeX = lerpK(16);
  let rHipX = lerpK(17);
  const rHipZ = lerpK(18);
  let rKneeX = lerpK(19);
  const stepFwd = lerpK(20);

  const extraDuck = lowRoof ? THREE.MathUtils.clamp((1.24 - headroom) / 0.28, 0, 1) : 0;
  const duckBlend = lowRoof ? THREE.MathUtils.smoothstep(clampedP, 0.25, 0.85) : 0;

  // Phase smoothly into exact procedural IDLE / CROUCH_IDLE bone split (zero spine roll / zero neck offset)
  const endMatch = THREE.MathUtils.smoothstep(clampedP, 0.65, 1.0);
  const spinePitch = lowRoof
    ? THREE.MathUtils.lerp(torsoPitch * 0.62, 0.56, endMatch) + extraDuck * 0.14 * duckBlend
    : THREE.MathUtils.lerp(torsoPitch * 0.52, 0.018, endMatch);
  const chestPitch = lowRoof
    ? THREE.MathUtils.lerp(torsoPitch * 0.38, 0.24, endMatch) + extraDuck * 0.10 * duckBlend
    : THREE.MathUtils.lerp(torsoPitch * 0.48, 0.016, endMatch);
  const spineYaw = lowRoof
    ? THREE.MathUtils.lerp(torsoYaw * 0.40, 0.08, endMatch)
    : THREE.MathUtils.lerp(torsoYaw * 0.55, 0.065, endMatch);
  const chestYaw = lowRoof
    ? THREE.MathUtils.lerp(torsoYaw * 0.60, 0.16, endMatch)
    : THREE.MathUtils.lerp(torsoYaw * 0.45, 0.045, endMatch);
  const chestRoll = lowRoof ? 0 : THREE.MathUtils.lerp(torsoRoll, 0.01, endMatch);

  if (lowRoof && extraDuck > 0) {
    headPitch -= extraDuck * 0.10 * duckBlend;
    lHipX -= extraDuck * 0.12 * duckBlend;
    rHipX -= extraDuck * 0.12 * duckBlend;
    lKneeX += extraDuck * 0.16 * duckBlend;
    rKneeX += extraDuck * 0.16 * duckBlend;
  }

  const lHipY = lowRoof ? 0 : 0.04 * endMatch;
  const rHipY = lowRoof ? 0 : -0.04 * endMatch;
  const lHandX = lowRoof ? 0 : 0.08 * endMatch;
  const rHandX = lowRoof ? 0 : 0.06 * endMatch;

  const standCheckH = ctx.returnToActiveStand ? 1.82 : 0.95;
  const rawPelX = THREE.MathUtils.clamp(ctx.getUpAnchorX + Math.sin(ctx.currentYaw) * stepFwd, -44, 44);
  const rawPelZ = THREE.MathUtils.clamp(ctx.getUpAnchorZ + Math.cos(ctx.currentYaw) * stepFwd, -44, 44);
  const [pelX, pelZ] = resolveHorizontalStandClearance(
    ctx,
    rawPelX,
    rawPelZ,
    ctx.getUpFloorY,
    0.34,
    standCheckH
  );

  const placeChild = (
    parentIdx: number,
    childIdx: number,
    localPivotParent: THREE.Vector3,
    localPivotChild: THREE.Vector3,
    rx: number,
    ry: number,
    rz: number,
    order: THREE.EulerOrder = 'XYZ'
  ) => {
    ctx._euler.set(rx, ry, rz, order);
    ctx._qWorkB.setFromEuler(ctx._euler);
    ctx.getUpTargetQuat[childIdx].multiplyQuaternions(ctx.getUpTargetQuat[parentIdx], ctx._qWorkB);
    ctx._vWorkA.copy(localPivotParent).applyQuaternion(ctx.getUpTargetQuat[parentIdx]);
    ctx._vWorkB.copy(localPivotChild).applyQuaternion(ctx.getUpTargetQuat[childIdx]);
    ctx.getUpTargetPos[childIdx]
      .copy(ctx.getUpTargetPos[parentIdx])
      .add(ctx._vWorkA)
      .sub(ctx._vWorkB);
  };

  // 1. Pelvis world transform (origin Y=0 before floor-grounding shift, matching procedural XYZ Euler order)
  ctx._qWorkA.setFromAxisAngle(ctx._axisUp, ctx.currentYaw);
  ctx._euler.set(pelPitch, pelYaw, pelRoll, 'XYZ');
  ctx._qWorkB.setFromEuler(ctx._euler);
  ctx.getUpTargetPos[SEG.PELVIS].set(pelX, 0, pelZ);
  ctx.getUpTargetQuat[SEG.PELVIS].multiplyQuaternions(ctx._qWorkA, ctx._qWorkB);

  // 2. Spine -> Chest -> Neck -> Head (zero spine roll so torso stays straight; neck folds cleanly to 0)
  placeChild(
    SEG.PELVIS,
    SEG.SPINE,
    ctx._vecPelvisToLumbar,
    ctx._vecSpineToLumbar,
    spinePitch,
    spineYaw,
    0
  );
  placeChild(
    SEG.SPINE,
    SEG.CHEST,
    ctx._vecSpineToThorax,
    ctx._vecChestToThorax,
    chestPitch,
    chestYaw,
    chestRoll
  );
  const neckShare = 0.35 * (1 - THREE.MathUtils.smoothstep(clampedP, 0.36, 0.78));
  placeChild(
    SEG.CHEST,
    SEG.NECK,
    ctx._vecChestToLowerNeck,
    ctx._vecNeckToLowerNeck,
    headPitch * neckShare,
    headYaw * neckShare,
    0
  );
  placeChild(
    SEG.NECK,
    SEG.HEAD,
    ctx._vecNeckToUpperNeck,
    ctx._vecHeadToUpperNeck,
    headPitch * (1 - neckShare),
    headYaw * (1 - neckShare),
    0
  );

  // 3. Arms & Hands
  const wristAngle = clampedP < 0.62 ? -0.22 : 0;
  placeChild(SEG.CHEST, SEG.L_UPPER_ARM, ctx._vecChestToLSh, ctx._vecUpperArmTop, lShX, 0, lShZ);
  placeChild(SEG.L_UPPER_ARM, SEG.L_FORE_ARM, ctx._vecUpperArmBot, ctx._vecForeArmTop, lElbX, 0, 0);
  placeChild(
    SEG.L_FORE_ARM,
    SEG.L_HAND,
    ctx._vecForeArmBot,
    ctx._vecHandTop,
    THREE.MathUtils.lerp(wristAngle, lHandX, endMatch),
    0,
    0
  );

  placeChild(SEG.CHEST, SEG.R_UPPER_ARM, ctx._vecChestToRSh, ctx._vecUpperArmTop, rShX, 0, rShZ);
  placeChild(SEG.R_UPPER_ARM, SEG.R_FORE_ARM, ctx._vecUpperArmBot, ctx._vecForeArmTop, rElbX, 0, 0);
  placeChild(
    SEG.R_FORE_ARM,
    SEG.R_HAND,
    ctx._vecForeArmBot,
    ctx._vecHandTop,
    THREE.MathUtils.lerp(wristAngle, rHandX, endMatch),
    0,
    0
  );

  // 4. Legs & Feet
  const midLAnkle = THREE.MathUtils.clamp(-(pelPitch * 0.35 + lHipX * 0.4 + lKneeX * 0.5), -0.96, 0.35);
  const midRAnkle = THREE.MathUtils.clamp(-(pelPitch * 0.35 + rHipX * 0.4 + rKneeX * 0.5), -0.96, 0.35);
  const ankleBlend = THREE.MathUtils.smoothstep(clampedP, 0.54, 0.96);
  const lAnkleX = THREE.MathUtils.lerp(midLAnkle, lowRoof ? -0.92 : -0.04, ankleBlend);
  const rAnkleX = THREE.MathUtils.lerp(midRAnkle, lowRoof ? -0.94 : -0.045, ankleBlend);

  placeChild(SEG.PELVIS, SEG.L_THIGH, ctx._vecPelvisToLHip, ctx._vecThighTop, lHipX, lHipY, lHipZ);
  placeChild(SEG.L_THIGH, SEG.L_SHIN, ctx._vecThighBot, ctx._vecShinTop, lKneeX, 0, 0);
  placeChild(SEG.L_SHIN, SEG.L_FOOT, ctx._vecShinBot, ctx._vecFootTop, lAnkleX, 0, 0);

  placeChild(SEG.PELVIS, SEG.R_THIGH, ctx._vecPelvisToRHip, ctx._vecThighTop, rHipX, rHipY, rHipZ);
  placeChild(SEG.R_THIGH, SEG.R_SHIN, ctx._vecThighBot, ctx._vecShinTop, rKneeX, 0, 0);
  placeChild(SEG.R_SHIN, SEG.R_FOOT, ctx._vecShinBot, ctx._vecFootTop, rAnkleX, 0, 0);

  // 5. Ground-anchor vertically onto floorY and smoothly blend into IK-aware procedural pelvis height
  let minContactY = Infinity;
  const probeMin = (idx: number, localPt: THREE.Vector3, radius: number) => {
    ctx._vWorkA.copy(localPt).applyQuaternion(ctx.getUpTargetQuat[idx]).add(ctx.getUpTargetPos[idx]);
    const y = ctx._vWorkA.y - radius;
    if (y < minContactY) minContactY = y;
  };

  probeMin(SEG.L_FOOT, ctx._ptFootHeel, 0.038);
  probeMin(SEG.L_FOOT, ctx._ptFootToe, 0.038);
  probeMin(SEG.R_FOOT, ctx._ptFootHeel, 0.038);
  probeMin(SEG.R_FOOT, ctx._ptFootToe, 0.038);
  probeMin(SEG.L_THIGH, ctx._vecThighBot, 0.064);
  probeMin(SEG.R_THIGH, ctx._vecThighBot, 0.064);
  if (clampedP < 0.62) {
    probeMin(SEG.L_HAND, ctx._ptHandTip, 0.034);
    probeMin(SEG.R_HAND, ctx._ptHandTip, 0.034);
    probeMin(SEG.L_UPPER_ARM, ctx._vecUpperArmBot, 0.048);
    probeMin(SEG.R_UPPER_ARM, ctx._vecUpperArmBot, 0.048);
  }
  if (clampedP < 0.45) {
    probeMin(SEG.PELVIS, ctx._ptZero, 0.115);
    probeMin(SEG.SPINE, ctx._ptZero, 0.122);
    probeMin(SEG.CHEST, ctx._ptChestBot, 0.130);
    probeMin(SEG.CHEST, ctx._ptChestTop, 0.138);
  }

  const rawPelFloorY = sampleLocalGround(ctx, pelX, pelZ, ctx.getUpFloorY + 0.45, 0.35);
  if (!ctx.getUpIkInitialized) {
    ctx.getUpPelFloorY = rawPelFloorY;
  } else {
    ctx.getUpPelFloorY = THREE.MathUtils.damp(ctx.getUpPelFloorY, rawPelFloorY, 14, dt);
  }
  const pelFloorY = ctx.getUpPelFloorY;

  const contactShiftY = pelFloorY - minContactY;
  const procBasePelvisY = lowRoof ? -0.51 - extraDuck * 0.08 * duckBlend : -0.012;
  const procPelvisY = pelFloorY + 0.94 + procBasePelvisY;
  const standHeightBlend = THREE.MathUtils.smoothstep(clampedP, 0.48, 0.94);
  const baseShiftY = THREE.MathUtils.lerp(contactShiftY, procPelvisY, standHeightBlend);

  for (let i = 0; i < SEG_COUNT; i++) {
    ctx.getUpTargetPos[i].y += baseShiftY;
  }

  // 6. Terrain-aware Two-Bone Foot IK + Comfort-Reach Pelvis Drop + Low-Roof Ceiling Clamp
  const leadIsLeft = s > 0;
  const leadPlant = THREE.MathUtils.smoothstep(clampedP, 0.26, 0.50);
  const trailPlant = lowRoof
    ? THREE.MathUtils.smoothstep(clampedP, 0.30, 0.56)
    : THREE.MathUtils.smoothstep(clampedP, 0.38, 0.64);
  const lPlantW = leadIsLeft ? leadPlant : trailPlant;
  const rPlantW = leadIsLeft ? trailPlant : leadPlant;

  const leadLevel = THREE.MathUtils.smoothstep(clampedP, 0.30, 0.56) * 0.90;
  const trailLevel =
    (lowRoof
      ? THREE.MathUtils.smoothstep(clampedP, 0.34, 0.60)
      : THREE.MathUtils.smoothstep(clampedP, 0.44, 0.70)) * 0.90;
  const lLevelRaw = leadIsLeft ? leadLevel : trailLevel;
  const rLevelRaw = leadIsLeft ? trailLevel : leadLevel;

  const lIkW = lPlantW * 0.95;
  const rIkW = rPlantW * 0.95;

  const sinY = Math.sin(ctx.currentYaw);
  const cosY = Math.cos(ctx.currentYaw);
  ctx._ikFwdVec.set(sinY, 0, cosY);
  ctx._ikSideVec.set(cosY, 0, -sinY);

  const pelTargetPos = ctx.getUpTargetPos[SEG.PELVIS];
  const pelTargetQuat = ctx.getUpTargetQuat[SEG.PELVIS];
  ctx._ikLHipWorld.copy(ctx._vecPelvisToLHip).applyQuaternion(pelTargetQuat).add(pelTargetPos);
  ctx._ikRHipWorld.copy(ctx._vecPelvisToRHip).applyQuaternion(pelTargetQuat).add(pelTargetPos);

  ctx._ikLAnkleWorld
    .copy(ctx._vecShinBot)
    .applyQuaternion(ctx.getUpTargetQuat[SEG.L_SHIN])
    .add(ctx.getUpTargetPos[SEG.L_SHIN]);
  ctx._ikRAnkleWorld
    .copy(ctx._vecShinBot)
    .applyQuaternion(ctx.getUpTargetQuat[SEG.R_SHIN])
    .add(ctx.getUpTargetPos[SEG.R_SHIN]);

  const sampleRefY = Math.max(pelFloorY, ctx.getUpFloorY);
  const lowBoundY = Math.min(pelFloorY, ctx.getUpFloorY) - 0.62;
  const highBoundY = sampleRefY + 0.44;
  const heightSampler = (x: number, z: number, ry: number) => ctx.sampleGround(x, z, ry);

  ctx._ikLFootTarget.copy(ctx._ikLAnkleWorld);
  sampleStairAwareFootprint(
    heightSampler,
    ctx._ikLFootTarget,
    ctx._ikFwdVec,
    ctx._ikSideVec,
    sampleRefY,
    lowBoundY,
    highBoundY,
    ctx._ikFootprintL
  );
  if (ctx._ikFootprintL.nudgeFwd !== 0 && lPlantW > 0.01) {
    ctx._ikLFootTarget.x += ctx._ikFwdVec.x * ctx._ikFootprintL.nudgeFwd * 0.8 * lPlantW;
    ctx._ikLFootTarget.z += ctx._ikFwdVec.z * ctx._ikFootprintL.nudgeFwd * 0.8 * lPlantW;
  }

  ctx._ikRFootTarget.copy(ctx._ikRAnkleWorld);
  sampleStairAwareFootprint(
    heightSampler,
    ctx._ikRFootTarget,
    ctx._ikFwdVec,
    ctx._ikSideVec,
    sampleRefY,
    lowBoundY,
    highBoundY,
    ctx._ikFootprintR
  );
  if (ctx._ikFootprintR.nudgeFwd !== 0 && rPlantW > 0.01) {
    ctx._ikRFootTarget.x += ctx._ikFwdVec.x * ctx._ikFootprintR.nudgeFwd * 0.8 * rPlantW;
    ctx._ikRFootTarget.z += ctx._ikFwdVec.z * ctx._ikFootprintR.nudgeFwd * 0.8 * rPlantW;
  }

  const reqClearance = getRequiredAnkleClearance(0);
  const lDesiredSurfY = ctx._ikFootprintL.surfaceY;
  const rDesiredSurfY = ctx._ikFootprintR.surfaceY;
  if (!ctx.getUpIkInitialized) {
    ctx.getUpLFootSurfaceY = lDesiredSurfY;
    ctx.getUpRFootSurfaceY = rDesiredSurfY;
  } else {
    const lRate = lDesiredSurfY > ctx.getUpLFootSurfaceY + 0.015 ? 9.5 : 14;
    const rRate = rDesiredSurfY > ctx.getUpRFootSurfaceY + 0.015 ? 9.5 : 14;
    ctx.getUpLFootSurfaceY = THREE.MathUtils.damp(ctx.getUpLFootSurfaceY, lDesiredSurfY, lRate, dt);
    ctx.getUpRFootSurfaceY = THREE.MathUtils.damp(ctx.getUpRFootSurfaceY, rDesiredSurfY, rRate, dt);
  }

  const lAnkleSurfY = ctx.getUpLFootSurfaceY + reqClearance;
  const rAnkleSurfY = ctx.getUpRFootSurfaceY + reqClearance;
  const lHardAnkleY = ctx._ikFootprintL.hardFloorY + reqClearance;
  const rHardAnkleY = ctx._ikFootprintR.hardFloorY + reqClearance;

  const lDesiredTargetY = THREE.MathUtils.lerp(
    Math.max(ctx._ikLAnkleWorld.y, lHardAnkleY),
    lAnkleSurfY,
    lPlantW
  );
  const rDesiredTargetY = THREE.MathUtils.lerp(
    Math.max(ctx._ikRAnkleWorld.y, rHardAnkleY),
    rAnkleSurfY,
    rPlantW
  );

  if (!ctx.getUpIkInitialized) {
    ctx.getUpLFootTargetY = lDesiredTargetY;
    ctx.getUpRFootTargetY = rDesiredTargetY;
  } else {
    const lTargRate = lDesiredTargetY > ctx.getUpLFootTargetY + 0.04 ? 14 : 24;
    const rTargRate = rDesiredTargetY > ctx.getUpRFootTargetY + 0.04 ? 14 : 24;
    ctx.getUpLFootTargetY = THREE.MathUtils.damp(ctx.getUpLFootTargetY, lDesiredTargetY, lTargRate, dt);
    ctx.getUpRFootTargetY = THREE.MathUtils.damp(ctx.getUpRFootTargetY, rDesiredTargetY, rTargRate, dt);
  }

  ctx._ikLFootTarget.y = ctx.getUpLFootTargetY;
  ctx._ikRFootTarget.y = ctx.getUpRFootTargetY;

  const comfortReach = BONE_DIM.THIGH + BONE_DIM.SHIN - 0.028;
  const dXZ_L = Math.hypot(
    ctx._ikLFootTarget.x - ctx._ikLHipWorld.x,
    ctx._ikLFootTarget.z - ctx._ikLHipWorld.z
  );
  const dXZ_R = Math.hypot(
    ctx._ikRFootTarget.x - ctx._ikRHipWorld.x,
    ctx._ikRFootTarget.z - ctx._ikRHipWorld.z
  );
  const maxDropL = Math.sqrt(Math.max(0.04, comfortReach * comfortReach - dXZ_L * dXZ_L));
  const maxDropR = Math.sqrt(Math.max(0.04, comfortReach * comfortReach - dXZ_R * dXZ_R));
  const neededDropL =
    lPlantW > 0.12 ? (ctx._ikLFootTarget.y + maxDropL - ctx._ikLHipWorld.y) * lPlantW : 0;
  const neededDropR =
    rPlantW > 0.12 ? (ctx._ikRFootTarget.y + maxDropR - ctx._ikRHipWorld.y) * rPlantW : 0;
  const reachNeededDrop = Math.min(0, neededDropL, neededDropR);

  const maxPlant = Math.max(lPlantW, rPlantW);
  const lowerFootSurfY = Math.min(
    lPlantW > 0.2 ? ctx.getUpLFootSurfaceY : pelFloorY,
    rPlantW > 0.2 ? ctx.getUpRFootSurfaceY : pelFloorY
  );
  const higherFootSurfY = Math.max(
    lPlantW > 0.2 ? ctx.getUpLFootSurfaceY : pelFloorY,
    rPlantW > 0.2 ? ctx.getUpRFootSurfaceY : pelFloorY
  );
  const baseLowerDrop = Math.min(0, lowerFootSurfY - pelFloorY) * 0.92 * maxPlant;
  const crouchClimbLift = lowRoof
    ? Math.max(0, higherFootSurfY - pelFloorY) * 0.42 * maxPlant
    : 0;
  const desiredIkDrop = THREE.MathUtils.clamp(
    Math.min(baseLowerDrop, reachNeededDrop) + crouchClimbLift,
    -0.44,
    0.14
  );
  ctx.getUpPelvisIkDrop = ctx.getUpIkInitialized
    ? THREE.MathUtils.damp(ctx.getUpPelvisIkDrop, desiredIkDrop, 18, dt)
    : desiredIkDrop;

  let totalVerticalAdjust = ctx.getUpPelvisIkDrop;
  if (lowRoof && Number.isFinite(headroom)) {
    ctx._vWorkA
      .copy(ctx._ptHeadCrown)
      .applyQuaternion(ctx.getUpTargetQuat[SEG.HEAD])
      .add(ctx.getUpTargetPos[SEG.HEAD]);
    const headTopY = ctx._vWorkA.y + totalVerticalAdjust + 0.102;
    ctx._vWorkB
      .copy(ctx._ptChestTop)
      .applyQuaternion(ctx.getUpTargetQuat[SEG.CHEST])
      .add(ctx.getUpTargetPos[SEG.CHEST]);
    const chestTopY = ctx._vWorkB.y + totalVerticalAdjust + 0.140;
    const maxTopY = Math.max(headTopY, chestTopY);
    const ceilLimitY = pelFloorY + headroom - 0.03;
    if (maxTopY > ceilLimitY) {
      totalVerticalAdjust -= Math.min(maxTopY - ceilLimitY, 0.22);
    }
  }

  if (Math.abs(totalVerticalAdjust) > 1e-5) {
    for (let i = 0; i < SEG_COUNT; i++) {
      ctx.getUpTargetPos[i].y += totalVerticalAdjust;
    }
  }

  const poleOutward = lowRoof ? 0.16 : THREE.MathUtils.lerp(0.11, 0.03, endMatch);
  ctx._ikRootYawQ.setFromAxisAngle(ctx._axisUp, ctx.currentYaw);
  ctx._ikPelInvQ.copy(pelTargetQuat).invert();

  const applyGetUpLegIK = (
    thighIdx: number,
    shinIdx: number,
    footIdx: number,
    hipLocalPos: THREE.Vector3,
    fkKneeX: number,
    targetAnkleWorld: THREE.Vector3,
    sideSign: 1 | -1,
    ikWeight: number,
    footLevelWeight: number,
    footYaw: number
  ) => {
    if (ikWeight <= 0.002 && footLevelWeight <= 0.002) return;
    const kneeFlex = computeTwoBoneLegLocalIK(
      pelTargetPos,
      pelTargetQuat,
      hipLocalPos,
      targetAnkleWorld,
      sideSign,
      true,
      poleOutward,
      ctx._ikHipLocalQ,
      BONE_DIM.THIGH,
      BONE_DIM.SHIN
    );
    if (kneeFlex === null) return;

    const fkThighQ = ctx.getUpTargetQuat[thighIdx];
    const fkShinQ = ctx.getUpTargetQuat[shinIdx];
    const fkFootQ = ctx.getUpTargetQuat[footIdx];

    ctx._ikFkAnkleLocalQ.copy(fkShinQ).invert().multiply(fkFootQ);

    ctx._ikFkHipLocalQ.copy(ctx._ikPelInvQ).multiply(fkThighQ);
    ctx._ikFkHipLocalQ.slerp(ctx._ikHipLocalQ, ikWeight);
    ctx.getUpTargetQuat[thighIdx].multiplyQuaternions(pelTargetQuat, ctx._ikFkHipLocalQ);

    const solvedKneeX = THREE.MathUtils.lerp(fkKneeX, kneeFlex, ikWeight);
    ctx._euler.set(solvedKneeX, 0, 0, 'XYZ');
    ctx._ikShinLocalQ.setFromEuler(ctx._euler);
    ctx.getUpTargetQuat[shinIdx].multiplyQuaternions(
      ctx.getUpTargetQuat[thighIdx],
      ctx._ikShinLocalQ
    );

    ctx.getUpTargetQuat[footIdx].multiplyQuaternions(
      ctx.getUpTargetQuat[shinIdx],
      ctx._ikFkAnkleLocalQ
    );
    if (footLevelWeight > 0.002) {
      ctx._ikFootEuler.set(0, footYaw, 0, 'YXZ');
      ctx._ikFootDesiredQ.setFromEuler(ctx._ikFootEuler).premultiply(ctx._ikRootYawQ);
      ctx.getUpTargetQuat[footIdx].slerp(ctx._ikFootDesiredQ, footLevelWeight);
    }

    ctx._vWorkA.copy(hipLocalPos).applyQuaternion(pelTargetQuat);
    ctx._vWorkB.copy(ctx._vecThighTop).applyQuaternion(ctx.getUpTargetQuat[thighIdx]);
    ctx.getUpTargetPos[thighIdx].copy(pelTargetPos).add(ctx._vWorkA).sub(ctx._vWorkB);

    ctx._vWorkA.copy(ctx._vecThighBot).applyQuaternion(ctx.getUpTargetQuat[thighIdx]);
    ctx._vWorkB.copy(ctx._vecShinTop).applyQuaternion(ctx.getUpTargetQuat[shinIdx]);
    ctx.getUpTargetPos[shinIdx]
      .copy(ctx.getUpTargetPos[thighIdx])
      .add(ctx._vWorkA)
      .sub(ctx._vWorkB);

    ctx._vWorkA.copy(ctx._vecShinBot).applyQuaternion(ctx.getUpTargetQuat[shinIdx]);
    ctx._vWorkB.copy(ctx._vecFootTop).applyQuaternion(ctx.getUpTargetQuat[footIdx]);
    ctx.getUpTargetPos[footIdx]
      .copy(ctx.getUpTargetPos[shinIdx])
      .add(ctx._vWorkA)
      .sub(ctx._vWorkB);
  };

  applyGetUpLegIK(
    SEG.L_THIGH,
    SEG.L_SHIN,
    SEG.L_FOOT,
    ctx._vecPelvisToLHip,
    lKneeX,
    ctx._ikLFootTarget,
    1,
    lIkW,
    Math.min(1, lLevelRaw * lIkW),
    0.07
  );
  applyGetUpLegIK(
    SEG.R_THIGH,
    SEG.R_SHIN,
    SEG.R_FOOT,
    ctx._vecPelvisToRHip,
    rKneeX,
    ctx._ikRFootTarget,
    -1,
    rIkW,
    Math.min(1, rLevelRaw * rIkW),
    -0.07
  );

  ctx.getUpLFootIkBlend = lIkW;
  ctx.getUpRFootIkBlend = rIkW;
  ctx.getUpBasePelvisY = THREE.MathUtils.clamp(
    pelTargetPos.y - pelFloorY - 0.94 - ctx.getUpPelvisIkDrop,
    -0.64,
    0.14
  );
  ctx.getUpIkInitialized = true;
}

export function stepGetUpMode(
  ctx: RagdollInternalContext,
  safeDt: number,
  syncBonesToRig: (ctx: RagdollInternalContext) => void
): void {
  // Never stand up if character died / autoGetUp was disabled
  if (!ctx.allowAutoGetUp) {
    ctx.mode = 'LIMP';
    ctx.getUpTimer = 0;
    ctx.getUpFinishedFlag = false;
    ctx.limpSettleTimer = 0;
    ctx.impactStunTimer = Math.max(ctx.impactStunTimer, 0.25);
    computeCenterOfMass(ctx);
    syncBonesToRig(ctx);
    return;
  }

  const pel = ctx.bodies[SEG.PELVIS];

  if (ctx.standStaggerTimer > 0) {
    ctx.standStaggerTimer = Math.max(0, ctx.standStaggerTimer - safeDt);
  }
  if (ctx.standBalanceDeficit > 0) {
    const deficitDecay = ctx.standStaggerTimer > 0.15 ? 0.08 : 0.24;
    ctx.standBalanceDeficit = Math.max(0, ctx.standBalanceDeficit - safeDt * deficitDecay);
  }

  const timerRate =
    ctx.pinnedByPlayerTimer > 0 ? 0.58 : ctx.standStaggerTimer > 0 ? 0.48 : 1.0;
  ctx.getUpTimer += safeDt * timerRate;
  const p = THREE.MathUtils.clamp(ctx.getUpTimer / Math.max(0.05, ctx.getUpDuration), 0, 1);
  evaluateGetUpTargetPose(ctx, p, safeDt);

  const isPerturbed = ctx.standStaggerTimer > 0 || ctx.pinnedByPlayerTimer > 0;
  if (isPerturbed) {
    // When actively bumped/pinned, let XPBD physics respond naturally before guiding back to the premade animation
    const subSteps = 2;
    const subDt = safeDt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      applyForcesAndDamping(ctx, subDt);
      integratePredict(ctx, subDt);
      solveXPBDConstraints(ctx, solveAllWorldContacts);
      commitVelocities(ctx, subDt);
    }
  }

  // Smoothly blend out of fallen ragdoll start pose -> clean premade get-up anim (never deforms spine/limbs)
  const startFade = 1 - THREE.MathUtils.smoothstep(p, 0.0, 0.30);
  const animGuide = THREE.MathUtils.smoothstep(p, 0.03, 0.36);
  const baseFollowRate = THREE.MathUtils.lerp(0.18, 1.0, animGuide);
  const staggerCap =
    ctx.standStaggerTimer > 0
      ? THREE.MathUtils.lerp(0.32, 0.78, 1 - Math.min(1, ctx.standStaggerTimer / 0.38))
      : 1.0;
  const pinCap = ctx.pinnedByPlayerTimer > 0 ? 0.42 : 1.0;
  const followRate = Math.min(baseFollowRate, staggerCap, pinCap);

  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    ctx._vWorkA.copy(b.pos);

    if (startFade > 0.001) {
      ctx._vWorkB.lerpVectors(ctx.getUpTargetPos[i], ctx.getUpStartPos[i], startFade);
      ctx._qWorkC.slerpQuaternions(ctx.getUpTargetQuat[i], ctx.getUpStartQuat[i], startFade);
    } else {
      ctx._vWorkB.copy(ctx.getUpTargetPos[i]);
      ctx._qWorkC.copy(ctx.getUpTargetQuat[i]);
    }

    b.pos.lerp(ctx._vWorkB, followRate);
    b.quat.slerp(ctx._qWorkC, followRate).normalize();
    b.prevPos.copy(b.pos);
    b.prevQuat.copy(b.quat);
    b.vel.subVectors(b.pos, ctx._vWorkA).divideScalar(safeDt);
    b.angVel.multiplyScalar(1 - animGuide * (ctx.standStaggerTimer > 0 ? 0.45 : 0.85));
    b.touchedGround = true;
  }

  // Always resolve contacts against floors, walls, doors, low ceilings, & sweepers
  solveAllWorldContacts(ctx);
  solveAllBallJoints(ctx);
  solveAllWorldContacts(ctx);
  applySweeperImpulses(ctx);

  if (ctx.mode !== 'GET_UP' || !ctx.allowAutoGetUp) {
    if (!ctx.allowAutoGetUp) {
      ctx.mode = 'LIMP';
      ctx.getUpTimer = 0;
      ctx.getUpFinishedFlag = false;
    }
    computeCenterOfMass(ctx);
    syncBonesToRig(ctx);
    return;
  }

  computeCenterOfMass(ctx);
  ctx.lastGroundCheckY = sampleLocalGround(
    ctx,
    pel.pos.x,
    pel.pos.z,
    ctx.getUpFloorY + 0.35,
    0.36,
    0.12
  );
  const pelClearance = pel.pos.y - ctx.lastGroundCheckY;
  let anyTouchedNow = false;
  for (let i = 0; i < SEG_COUNT; i++) {
    if (ctx.bodies[i].touchedGround) anyTouchedNow = true;
  }

  // Drop back to LIMP if rolled off a tall ledge during early get-up
  if (!anyTouchedNow && pelClearance > 1.32 && p < 0.72) {
    ctx.mode = 'LIMP';
    ctx.getUpTimer = 0;
    ctx.anyGroundTouched = false;
    syncBonesToRig(ctx);
    return;
  }

  if (ctx.getUpTimer >= ctx.getUpDuration) {
    solveAllWorldContacts(ctx);
    computeCenterOfMass(ctx);

    const finalPelX = THREE.MathUtils.clamp(pel.pos.x, -44, 44);
    const finalPelZ = THREE.MathUtils.clamp(pel.pos.z, -44, 44);
    if (!ctx.returnToActiveStand) {
      const finalHeadroom = sampleGetUpHeadroom(ctx, finalPelX, finalPelZ, ctx.lastGroundCheckY);
      if (finalHeadroom < 1.80) {
        ctx.getUpLowRoof = true;
        ctx.getUpHeadroom = Math.min(ctx.getUpHeadroom, finalHeadroom);
      }
    }

    if (ctx.returnToActiveStand) {
      for (let i = 0; i < SEG_COUNT; i++) {
        ctx.bodies[i].vel.set(0, 0, 0);
        ctx.bodies[i].angVel.set(0, 0, 0);
      }
      ctx.standAnchorX = finalPelX;
      ctx.standAnchorZ = finalPelZ;
      ctx.mode = 'ACTIVE_STAND';
      ctx.getUpTimer = 0;
      ctx.limpTimer = 0;
      ctx.limpSettleTimer = 0;
      ctx.impactStunTimer = 0;
      ctx.postStunTimer = 0;
      ctx.balanceStepPhase = 0;
      ctx.standStaggerTimer = 0;
      ctx.standBalanceDeficit = 0;
      ctx.standSpinAccum = 0;
      ctx.anyGroundTouched = true;
    } else {
      for (let i = 0; i < SEG_COUNT; i++) {
        ctx.bodies[i].vel.set(0, 0, 0);
        ctx.bodies[i].angVel.set(0, 0, 0);
      }
      ctx.getUpFinishedFlag = true;
    }
    syncBonesToRig(ctx);
    return;
  }

  syncBonesToRig(ctx);
}
