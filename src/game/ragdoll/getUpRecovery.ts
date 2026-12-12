import * as THREE from 'three';
import {
  computeTwoBoneLegLocalIK,
  getRequiredAnkleClearance,
  sampleStairAwareFootprint,
} from '../ik';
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

function fillGetUpKeyPose(
  poseSet: 0 | 1 | 2 | 3, // 0=supine, 1=prone, 2=supineLow, 3=proneLow
  idx: number,
  s: 1 | -1,
  latFlare: number,
  out: Float64Array
): void {
  // Base poses (supine & prone share frame 0 with their low-roof variants)
  if (idx === 0) {
    if (poseSet === 0 || poseSet === 2) {
      out[0] = -1.42; out[1] = s * 0.10; out[2] = 0;
      out[3] = 0.14; out[4] = -s * 0.06; out[5] = 0;
      out[6] = 0.22; out[7] = 0;
      out[8] = -0.24; out[9] = latFlare + 0.12; out[10] = -0.45;
      out[11] = -0.24; out[12] = -(latFlare + 0.12); out[13] = -0.45;
      out[14] = -0.18; out[15] = 0.08; out[16] = 0.34;
      out[17] = -0.16; out[18] = -0.08; out[19] = 0.30;
      out[20] = 0.0;
    } else {
      out[0] = 1.42; out[1] = s * 0.10; out[2] = 0;
      out[3] = -0.14; out[4] = 0; out[5] = 0;
      out[6] = -0.34; out[7] = -s * 0.12;
      out[8] = -1.08; out[9] = latFlare + 0.24; out[10] = -1.52;
      out[11] = -1.08; out[12] = -(latFlare + 0.24); out[13] = -1.52;
      out[14] = 0.06; out[15] = 0.06; out[16] = 0.22;
      out[17] = 0.08; out[18] = -0.06; out[19] = 0.26;
      out[20] = 0.0;
    }
    return;
  }

  if (poseSet === 0) {
    if (idx === 1) {
      out[0] = -0.78; out[1] = s * 0.24; out[2] = -s * 0.18;
      out[3] = 0.48; out[4] = -s * 0.12; out[5] = 0;
      out[6] = 0.24; out[7] = s * 0.10;
      out[8] = s > 0 ? -0.92 : -0.18; out[9] = s > 0 ? latFlare + 0.06 : latFlare + 0.22; out[10] = s > 0 ? -0.95 : -0.82;
      out[11] = s > 0 ? -0.18 : -0.92; out[12] = s > 0 ? -(latFlare + 0.22) : -(latFlare + 0.06); out[13] = s > 0 ? -0.82 : -0.95;
      out[14] = s > 0 ? -1.42 : -0.86; out[15] = 0.10; out[16] = s > 0 ? 1.98 : 1.72;
      out[17] = s > 0 ? -0.86 : -1.42; out[18] = -0.10; out[19] = s > 0 ? 1.72 : 1.98;
      out[20] = 0.05;
    } else if (idx === 2) {
      out[0] = 0.24; out[1] = s * 0.08; out[2] = -s * 0.12;
      out[3] = 0.48; out[4] = s * 0.08; out[5] = 0;
      out[6] = -0.34; out[7] = 0;
      out[8] = s > 0 ? -0.78 : -0.34; out[9] = s > 0 ? latFlare + 0.08 : latFlare + 0.18; out[10] = s > 0 ? -0.46 : -0.92;
      out[11] = s > 0 ? -0.34 : -0.78; out[12] = s > 0 ? -(latFlare + 0.18) : -(latFlare + 0.08); out[13] = s > 0 ? -0.92 : -0.46;
      out[14] = s > 0 ? -1.34 : -0.54; out[15] = 0.08; out[16] = s > 0 ? 1.88 : 1.56;
      out[17] = s > 0 ? -0.54 : -1.34; out[18] = -0.08; out[19] = s > 0 ? 1.56 : 1.88;
      out[20] = 0.18;
    } else if (idx === 3) {
      out[0] = 0.16; out[1] = 0; out[2] = -0.08;
      out[3] = 0.30; out[4] = 0.08; out[5] = 0;
      out[6] = -0.20; out[7] = 0;
      out[8] = -0.26; out[9] = latFlare + 0.04; out[10] = -0.60;
      out[11] = -0.22; out[12] = -(latFlare + 0.04); out[13] = -0.56;
      out[14] = s > 0 ? -0.70 : -0.40; out[15] = 0.04; out[16] = s > 0 ? 1.08 : 0.76;
      out[17] = s > 0 ? -0.40 : -0.70; out[18] = -0.04; out[19] = s > 0 ? 0.76 : 1.08;
      out[20] = 0.26;
    } else {
      out[0] = 0; out[1] = -0.014; out[2] = -0.11;
      out[3] = 0.034; out[4] = 0.11; out[5] = 0.01;
      out[6] = 0; out[7] = 0.03;
      out[8] = 0.025; out[9] = latFlare; out[10] = -0.26;
      out[11] = -0.035; out[12] = -latFlare; out[13] = -0.22;
      out[14] = -0.055; out[15] = 0.024; out[16] = 0.10;
      out[17] = 0.055; out[18] = -0.024; out[19] = 0.07;
      out[20] = 0.28;
    }
  } else if (poseSet === 1) {
    if (idx === 1) {
      out[0] = 0.96; out[1] = s * 0.08; out[2] = s * 0.06;
      out[3] = -0.20; out[4] = -s * 0.08; out[5] = 0;
      out[6] = -0.38; out[7] = 0;
      out[8] = -1.02; out[9] = latFlare + 0.14; out[10] = -1.16;
      out[11] = -1.02; out[12] = -(latFlare + 0.14); out[13] = -1.16;
      out[14] = s > 0 ? -0.88 : -0.18; out[15] = 0.10; out[16] = s > 0 ? 1.56 : 0.88;
      out[17] = s > 0 ? -0.18 : -0.88; out[18] = -0.10; out[19] = s > 0 ? 0.88 : 1.56;
      out[20] = 0.04;
    } else if (idx === 2) {
      out[0] = 0.42; out[1] = 0; out[2] = -s * 0.08;
      out[3] = 0.38; out[4] = s * 0.08; out[5] = 0;
      out[6] = -0.36; out[7] = 0;
      out[8] = -0.74; out[9] = latFlare + 0.10; out[10] = -0.44;
      out[11] = -0.70; out[12] = -(latFlare + 0.10); out[13] = -0.44;
      out[14] = s > 0 ? -1.32 : -0.22; out[15] = 0.08; out[16] = s > 0 ? 1.84 : 0.86;
      out[17] = s > 0 ? -0.22 : -1.32; out[18] = -0.08; out[19] = s > 0 ? 0.86 : 1.84;
      out[20] = 0.14;
    } else if (idx === 3) {
      out[0] = 0.16; out[1] = 0; out[2] = -0.08;
      out[3] = 0.30; out[4] = 0.08; out[5] = 0;
      out[6] = -0.20; out[7] = 0;
      out[8] = -0.24; out[9] = latFlare + 0.04; out[10] = -0.58;
      out[11] = -0.20; out[12] = -(latFlare + 0.04); out[13] = -0.54;
      out[14] = s > 0 ? -0.68 : -0.38; out[15] = 0.04; out[16] = s > 0 ? 1.04 : 0.72;
      out[17] = s > 0 ? -0.38 : -0.68; out[18] = -0.04; out[19] = s > 0 ? 0.72 : 1.04;
      out[20] = 0.20;
    } else {
      out[0] = 0; out[1] = -0.014; out[2] = -0.11;
      out[3] = 0.034; out[4] = 0.11; out[5] = 0.01;
      out[6] = 0; out[7] = 0.03;
      out[8] = 0.025; out[9] = latFlare; out[10] = -0.26;
      out[11] = -0.035; out[12] = -latFlare; out[13] = -0.22;
      out[14] = -0.055; out[15] = 0.024; out[16] = 0.10;
      out[17] = 0.055; out[18] = -0.024; out[19] = 0.07;
      out[20] = 0.22;
    }
  } else if (poseSet === 2) {
    if (idx === 1) {
      out[0] = -0.76; out[1] = s * 0.28; out[2] = -s * 0.20;
      out[3] = 0.62; out[4] = -s * 0.10; out[5] = 0;
      out[6] = -0.18; out[7] = s * 0.10;
      out[8] = s > 0 ? -0.96 : -0.22; out[9] = s > 0 ? latFlare + 0.04 : latFlare + 0.20; out[10] = -0.88;
      out[11] = s > 0 ? -0.22 : -0.96; out[12] = s > 0 ? -(latFlare + 0.20) : -(latFlare + 0.04); out[13] = -0.88;
      out[14] = s > 0 ? -1.46 : -1.22; out[15] = 0.12; out[16] = 2.08;
      out[17] = s > 0 ? -1.22 : -1.46; out[18] = -0.12; out[19] = 2.12;
      out[20] = 0.04;
    } else if (idx === 2) {
      out[0] = 0.16; out[1] = s * 0.06; out[2] = -s * 0.16;
      out[3] = 0.82; out[4] = s * 0.12; out[5] = 0;
      out[6] = -0.52; out[7] = 0;
      out[8] = -0.66; out[9] = latFlare + 0.06; out[10] = -0.82;
      out[11] = -0.60; out[12] = -(latFlare + 0.06); out[13] = -0.82;
      out[14] = -1.36; out[15] = 0.11; out[16] = 2.22;
      out[17] = -1.20; out[18] = -0.11; out[19] = 2.12;
      out[20] = 0.10;
    } else if (idx === 3) {
      out[0] = 0.04; out[1] = 0; out[2] = -0.22;
      out[3] = 0.80; out[4] = 0.20; out[5] = 0;
      out[6] = -0.58; out[7] = -0.05;
      out[8] = -0.34; out[9] = latFlare + 0.02; out[10] = -0.90;
      out[11] = -0.32; out[12] = -(latFlare + 0.02); out[13] = -0.90;
      out[14] = -1.28; out[15] = 0.10; out[16] = 2.20;
      out[17] = -1.10; out[18] = -0.10; out[19] = 2.04;
      out[20] = 0.13;
    } else {
      out[0] = 0; out[1] = 0; out[2] = -0.24;
      out[3] = 0.80; out[4] = 0.24; out[5] = 0;
      out[6] = -0.62; out[7] = -0.08;
      out[8] = -0.28; out[9] = latFlare; out[10] = -0.92;
      out[11] = -0.28; out[12] = -latFlare; out[13] = -0.92;
      out[14] = -1.26; out[15] = 0.10; out[16] = 2.18;
      out[17] = -1.08; out[18] = -0.10; out[19] = 2.02;
      out[20] = 0.14;
    }
  } else {
    if (idx === 1) {
      out[0] = 0.84; out[1] = s * 0.08; out[2] = s * 0.06;
      out[3] = 0.18; out[4] = -s * 0.06; out[5] = 0;
      out[6] = -0.36; out[7] = 0;
      out[8] = -0.96; out[9] = latFlare + 0.08; out[10] = -1.04;
      out[11] = -0.96; out[12] = -(latFlare + 0.08); out[13] = -1.04;
      out[14] = s > 0 ? -1.24 : -0.86; out[15] = 0.12; out[16] = 1.98;
      out[17] = s > 0 ? -0.86 : -1.24; out[18] = -0.12; out[19] = 1.92;
      out[20] = 0.04;
    } else if (idx === 2) {
      out[0] = 0.20; out[1] = 0; out[2] = -s * 0.12;
      out[3] = 0.82; out[4] = s * 0.12; out[5] = 0;
      out[6] = -0.50; out[7] = 0;
      out[8] = -0.64; out[9] = latFlare + 0.06; out[10] = -0.84;
      out[11] = -0.60; out[12] = -(latFlare + 0.06); out[13] = -0.84;
      out[14] = -1.36; out[15] = 0.11; out[16] = 2.22;
      out[17] = -1.18; out[18] = -0.11; out[19] = 2.08;
      out[20] = 0.09;
    } else if (idx === 3) {
      out[0] = 0.04; out[1] = 0; out[2] = -0.22;
      out[3] = 0.80; out[4] = 0.20; out[5] = 0;
      out[6] = -0.58; out[7] = -0.05;
      out[8] = -0.34; out[9] = latFlare + 0.02; out[10] = -0.90;
      out[11] = -0.32; out[12] = -(latFlare + 0.02); out[13] = -0.90;
      out[14] = -1.28; out[15] = 0.10; out[16] = 2.20;
      out[17] = -1.10; out[18] = -0.10; out[19] = 2.04;
      out[20] = 0.12;
    } else {
      out[0] = 0; out[1] = 0; out[2] = -0.24;
      out[3] = 0.80; out[4] = 0.24; out[5] = 0;
      out[6] = -0.62; out[7] = -0.08;
      out[8] = -0.28; out[9] = latFlare; out[10] = -0.92;
      out[11] = -0.28; out[12] = -latFlare; out[13] = -0.92;
      out[14] = -1.26; out[15] = 0.10; out[16] = 2.18;
      out[17] = -1.08; out[18] = -0.10; out[19] = 2.02;
      out[20] = 0.13;
    }
  }
}

const STANDARD_KEY_TIMES = [0.0, 0.22, 0.48, 0.74, 1.0] as const;
const LOW_ROOF_KEY_TIMES = [0.0, 0.24, 0.52, 0.78, 1.0] as const;
const _kf0 = new Float64Array(21);
const _kf1 = new Float64Array(21);

function placeGetUpChild(
  ctx: RagdollInternalContext,
  parentIdx: number,
  childIdx: number,
  localPivotParent: THREE.Vector3,
  localPivotChild: THREE.Vector3,
  rx: number,
  ry: number,
  rz: number,
  order: THREE.EulerOrder = 'XYZ'
): void {
  ctx._euler.set(rx, ry, rz, order);
  ctx._qWorkB.setFromEuler(ctx._euler);
  ctx.getUpTargetQuat[childIdx].multiplyQuaternions(ctx.getUpTargetQuat[parentIdx], ctx._qWorkB);
  ctx._vWorkA.copy(localPivotParent).applyQuaternion(ctx.getUpTargetQuat[parentIdx]);
  ctx._vWorkB.copy(localPivotChild).applyQuaternion(ctx.getUpTargetQuat[childIdx]);
  ctx.getUpTargetPos[childIdx]
    .copy(ctx.getUpTargetPos[parentIdx])
    .add(ctx._vWorkA)
    .sub(ctx._vWorkB);
}

function probeGetUpMinContact(
  ctx: RagdollInternalContext,
  idx: number,
  localPt: THREE.Vector3,
  radius: number,
  curMin: number
): number {
  ctx._vWorkA.copy(localPt).applyQuaternion(ctx.getUpTargetQuat[idx]).add(ctx.getUpTargetPos[idx]);
  const y = ctx._vWorkA.y - radius;
  return y < curMin ? y : curMin;
}

function applyGetUpLegIK(
  ctx: RagdollInternalContext,
  pelTargetPos: THREE.Vector3,
  pelTargetQuat: THREE.Quaternion,
  poleOutward: number,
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
): void {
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
}

export function evaluateGetUpTargetPose(
  ctx: RagdollInternalContext,
  p: number,
  dt = 1 / 60
): void {
  const s = ctx.getUpRollSide;
  const latFlare = THREE.MathUtils.clamp(0.048 + (ctx.lShOffX - 0.184) * 4.3, 0.05, 0.41);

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
  const poseSet: 0 | 1 | 2 | 3 = lowRoof
    ? (ctx.getUpSupine ? 2 : 3)
    : (ctx.getUpSupine ? 0 : 1);
  const times = lowRoof ? LOW_ROOF_KEY_TIMES : STANDARD_KEY_TIMES;

  let i0 = 0;
  let i1 = times.length - 1;
  let localU = 1;
  for (let i = 0; i < times.length - 1; i++) {
    if (clampedP >= times[i] && clampedP <= times[i + 1]) {
      i0 = i;
      i1 = i + 1;
      const span = Math.max(1e-4, times[i1] - times[i0]);
      const rawU = (clampedP - times[i0]) / span;
      localU = rawU * rawU * (3 - 2 * rawU);
      break;
    }
  }
  fillGetUpKeyPose(poseSet, i0, s, latFlare, _kf0);
  fillGetUpKeyPose(poseSet, i1, s, latFlare, _kf1);

  const pelPitch = _kf0[0] + (_kf1[0] - _kf0[0]) * localU;
  const pelRoll = _kf0[1] + (_kf1[1] - _kf0[1]) * localU;
  const pelYaw = _kf0[2] + (_kf1[2] - _kf0[2]) * localU;
  const torsoPitch = _kf0[3] + (_kf1[3] - _kf0[3]) * localU;
  const torsoYaw = _kf0[4] + (_kf1[4] - _kf0[4]) * localU;
  const torsoRoll = _kf0[5] + (_kf1[5] - _kf0[5]) * localU;
  let headPitch = _kf0[6] + (_kf1[6] - _kf0[6]) * localU;
  const headYaw = _kf0[7] + (_kf1[7] - _kf0[7]) * localU;
  const lShX = _kf0[8] + (_kf1[8] - _kf0[8]) * localU;
  const lShZ = _kf0[9] + (_kf1[9] - _kf0[9]) * localU;
  const lElbX = _kf0[10] + (_kf1[10] - _kf0[10]) * localU;
  const rShX = _kf0[11] + (_kf1[11] - _kf0[11]) * localU;
  const rShZ = _kf0[12] + (_kf1[12] - _kf0[12]) * localU;
  const rElbX = _kf0[13] + (_kf1[13] - _kf0[13]) * localU;
  let lHipX = _kf0[14] + (_kf1[14] - _kf0[14]) * localU;
  const lHipZ = _kf0[15] + (_kf1[15] - _kf0[15]) * localU;
  let lKneeX = _kf0[16] + (_kf1[16] - _kf0[16]) * localU;
  let rHipX = _kf0[17] + (_kf1[17] - _kf0[17]) * localU;
  const rHipZ = _kf0[18] + (_kf1[18] - _kf0[18]) * localU;
  let rKneeX = _kf0[19] + (_kf1[19] - _kf0[19]) * localU;
  const stepFwd = _kf0[20] + (_kf1[20] - _kf0[20]) * localU;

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

  // 1. Pelvis world transform (origin Y=0 before floor-grounding shift, matching procedural XYZ Euler order)
  ctx._qWorkA.setFromAxisAngle(ctx._axisUp, ctx.currentYaw);
  ctx._euler.set(pelPitch, pelYaw, pelRoll, 'XYZ');
  ctx._qWorkB.setFromEuler(ctx._euler);
  ctx.getUpTargetPos[SEG.PELVIS].set(pelX, 0, pelZ);
  ctx.getUpTargetQuat[SEG.PELVIS].multiplyQuaternions(ctx._qWorkA, ctx._qWorkB);

  // 2. Spine -> Chest -> Neck -> Head (zero spine roll so torso stays straight; neck folds cleanly to 0)
  placeGetUpChild(ctx, SEG.PELVIS, SEG.SPINE, ctx._vecPelvisToLumbar, ctx._vecSpineToLumbar, spinePitch, spineYaw, 0);
  placeGetUpChild(ctx, SEG.SPINE, SEG.CHEST, ctx._vecSpineToThorax, ctx._vecChestToThorax, chestPitch, chestYaw, chestRoll);
  const neckShare = 0.35 * (1 - THREE.MathUtils.smoothstep(clampedP, 0.36, 0.78));
  placeGetUpChild(ctx, SEG.CHEST, SEG.NECK, ctx._vecChestToLowerNeck, ctx._vecNeckToLowerNeck, headPitch * neckShare, headYaw * neckShare, 0);
  placeGetUpChild(ctx, SEG.NECK, SEG.HEAD, ctx._vecNeckToUpperNeck, ctx._vecHeadToUpperNeck, headPitch * (1 - neckShare), headYaw * (1 - neckShare), 0);

  // 3. Arms & Hands
  const wristAngle = clampedP < 0.62 ? -0.22 : 0;
  placeGetUpChild(ctx, SEG.CHEST, SEG.L_UPPER_ARM, ctx._vecChestToLSh, ctx._vecUpperArmTop, lShX, 0, lShZ);
  placeGetUpChild(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, ctx._vecUpperArmBot, ctx._vecForeArmTop, lElbX, 0, 0);
  placeGetUpChild(ctx, SEG.L_FORE_ARM, SEG.L_HAND, ctx._vecForeArmBot, ctx._vecHandTop, THREE.MathUtils.lerp(wristAngle, lHandX, endMatch), 0, 0);

  placeGetUpChild(ctx, SEG.CHEST, SEG.R_UPPER_ARM, ctx._vecChestToRSh, ctx._vecUpperArmTop, rShX, 0, rShZ);
  placeGetUpChild(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, ctx._vecUpperArmBot, ctx._vecForeArmTop, rElbX, 0, 0);
  placeGetUpChild(ctx, SEG.R_FORE_ARM, SEG.R_HAND, ctx._vecForeArmBot, ctx._vecHandTop, THREE.MathUtils.lerp(wristAngle, rHandX, endMatch), 0, 0);

  // 4. Legs & Feet
  const midLAnkle = THREE.MathUtils.clamp(-(pelPitch * 0.35 + lHipX * 0.4 + lKneeX * 0.5), -0.96, 0.35);
  const midRAnkle = THREE.MathUtils.clamp(-(pelPitch * 0.35 + rHipX * 0.4 + rKneeX * 0.5), -0.96, 0.35);
  const ankleBlend = THREE.MathUtils.smoothstep(clampedP, 0.54, 0.96);
  const lAnkleX = THREE.MathUtils.lerp(midLAnkle, lowRoof ? -0.92 : -0.04, ankleBlend);
  const rAnkleX = THREE.MathUtils.lerp(midRAnkle, lowRoof ? -0.94 : -0.045, ankleBlend);

  placeGetUpChild(ctx, SEG.PELVIS, SEG.L_THIGH, ctx._vecPelvisToLHip, ctx._vecThighTop, lHipX, lHipY, lHipZ);
  placeGetUpChild(ctx, SEG.L_THIGH, SEG.L_SHIN, ctx._vecThighBot, ctx._vecShinTop, lKneeX, 0, 0);
  placeGetUpChild(ctx, SEG.L_SHIN, SEG.L_FOOT, ctx._vecShinBot, ctx._vecFootTop, lAnkleX, 0, 0);

  placeGetUpChild(ctx, SEG.PELVIS, SEG.R_THIGH, ctx._vecPelvisToRHip, ctx._vecThighTop, rHipX, rHipY, rHipZ);
  placeGetUpChild(ctx, SEG.R_THIGH, SEG.R_SHIN, ctx._vecThighBot, ctx._vecShinTop, rKneeX, 0, 0);
  placeGetUpChild(ctx, SEG.R_SHIN, SEG.R_FOOT, ctx._vecShinBot, ctx._vecFootTop, rAnkleX, 0, 0);

  // 5. Ground-anchor vertically onto floorY and smoothly blend into IK-aware procedural pelvis height
  let minContactY = Infinity;
  minContactY = probeGetUpMinContact(ctx, SEG.L_FOOT, ctx._ptFootHeel, 0.038, minContactY);
  minContactY = probeGetUpMinContact(ctx, SEG.L_FOOT, ctx._ptFootToe, 0.038, minContactY);
  minContactY = probeGetUpMinContact(ctx, SEG.R_FOOT, ctx._ptFootHeel, 0.038, minContactY);
  minContactY = probeGetUpMinContact(ctx, SEG.R_FOOT, ctx._ptFootToe, 0.038, minContactY);
  minContactY = probeGetUpMinContact(ctx, SEG.L_THIGH, ctx._vecThighBot, 0.064, minContactY);
  minContactY = probeGetUpMinContact(ctx, SEG.R_THIGH, ctx._vecThighBot, 0.064, minContactY);
  if (clampedP < 0.62) {
    minContactY = probeGetUpMinContact(ctx, SEG.L_HAND, ctx._ptHandTip, 0.034, minContactY);
    minContactY = probeGetUpMinContact(ctx, SEG.R_HAND, ctx._ptHandTip, 0.034, minContactY);
    minContactY = probeGetUpMinContact(ctx, SEG.L_UPPER_ARM, ctx._vecUpperArmBot, 0.048, minContactY);
    minContactY = probeGetUpMinContact(ctx, SEG.R_UPPER_ARM, ctx._vecUpperArmBot, 0.048, minContactY);
  }
  if (clampedP < 0.45) {
    minContactY = probeGetUpMinContact(ctx, SEG.PELVIS, ctx._ptZero, 0.115, minContactY);
    minContactY = probeGetUpMinContact(ctx, SEG.SPINE, ctx._ptZero, 0.122, minContactY);
    minContactY = probeGetUpMinContact(ctx, SEG.CHEST, ctx._ptChestBot, 0.130, minContactY);
    minContactY = probeGetUpMinContact(ctx, SEG.CHEST, ctx._ptChestTop, 0.138, minContactY);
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
  const heightSampler = ctx.sampleGround;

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

  applyGetUpLegIK(
    ctx, pelTargetPos, pelTargetQuat, poleOutward,
    SEG.L_THIGH, SEG.L_SHIN, SEG.L_FOOT, ctx._vecPelvisToLHip,
    lKneeX, ctx._ikLFootTarget, 1, lIkW, Math.min(1, lLevelRaw * lIkW), 0.07
  );
  applyGetUpLegIK(
    ctx, pelTargetPos, pelTargetQuat, poleOutward,
    SEG.R_THIGH, SEG.R_SHIN, SEG.R_FOOT, ctx._vecPelvisToRHip,
    rKneeX, ctx._ikRFootTarget, -1, rIkW, Math.min(1, rLevelRaw * rIkW), -0.07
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

  // Physically drive the get-up every frame through XPBD substeps so hands/knees push off real geometry
  // and limbs naturally deflect around swinging doors, walls, and stairs instead of teleporting through them.
  const subSteps = 3;
  const subDt = safeDt / subSteps;
  for (let s = 0; s < subSteps; s++) {
    applyForcesAndDamping(ctx, subDt);
    integratePredict(ctx, subDt);
    solveXPBDConstraints(ctx, solveAllWorldContacts);
    commitVelocities(ctx, subDt);
  }

  // Progressive alignment assist ramps smoothly during late stand-up so recovery converges cleanly on stance
  const staggerCap =
    ctx.standStaggerTimer > 0
      ? THREE.MathUtils.lerp(0.18, 0.72, 1 - Math.min(1, ctx.standStaggerTimer / 0.38))
      : 1.0;
  const pinCap = ctx.pinnedByPlayerTimer > 0 ? 0.25 : 1.0;
  const assistScale = Math.min(staggerCap, pinCap);
  const posAssist =
    THREE.MathUtils.smoothstep(p, 0.34, 0.96) * 0.42 * assistScale +
    THREE.MathUtils.smoothstep(p, 0.88, 1.0) * 0.54 * assistScale;
  const quatAssist =
    (0.06 + THREE.MathUtils.smoothstep(p, 0.24, 0.94) * 0.46) * assistScale +
    THREE.MathUtils.smoothstep(p, 0.88, 1.0) * 0.45 * assistScale;

  if (posAssist > 0.001 || quatAssist > 0.001) {
    for (let i = 0; i < SEG_COUNT; i++) {
      const b = ctx.bodies[i];
      if (posAssist > 0.001) {
        ctx._vWorkA.copy(b.pos);
        b.pos.lerp(ctx.getUpTargetPos[i], Math.min(1, posAssist));
        b.prevPos.copy(b.pos);
        ctx._vWorkB.subVectors(b.pos, ctx._vWorkA).multiplyScalar(0.35 / safeDt);
        b.vel.lerp(ctx._vWorkB, Math.min(1, posAssist * 0.65));
      }
      if (quatAssist > 0.001) {
        b.quat.slerp(ctx.getUpTargetQuat[i], Math.min(1, quatAssist)).normalize();
        b.prevQuat.copy(b.quat);
        b.angVel.multiplyScalar(1 - Math.min(0.85, quatAssist * 0.72));
      }
    }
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
  ctx.anyGroundTouched = anyTouchedNow || pelClearance < 0.78;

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
