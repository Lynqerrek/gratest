import * as THREE from 'three';
import { applyForcesAndDamping } from './euphoriaBehavior';
import {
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
  const standCheckH = ctx.returnToActiveStand ? 1.82 : 0.90;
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

  for (let i = 0; i < SEG_COUNT; i++) {
    ctx.getUpStartPos[i].copy(ctx.bodies[i].pos);
    ctx.getUpStartQuat[i].copy(ctx.bodies[i].quat);
  }

  ctx.mode = 'GET_UP';
  ctx.getUpTimer = 0;
  ctx.getUpFinishedFlag = false;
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

export function evaluateGetUpTargetPose(ctx: RagdollInternalContext, p: number): void {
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

  const supineFrames: Array<{ t: number; v: KeyPose }> = [
    {
      t: 0.0,
      v: [
        -1.42, s * 0.14, 0,
        0.16, -s * 0.08, -s * 0.08,
        0.24, 0,
        -0.32, 0.34, -0.52,
        -0.32, -0.34, -0.52,
        -0.22, 0.10, 0.40,
        -0.18, -0.10, 0.34,
        0.0,
      ],
    },
    {
      t: 0.24,
      v: [
        -0.78, s * 0.30, -s * 0.22,
        0.56, -s * 0.18, -s * 0.14,
        0.34, s * 0.14,
        s > 0 ? -1.08 : 0.62, s > 0 ? 0.18 : 0.48, s > 0 ? -0.82 : -0.42,
        s > 0 ? 0.62 : -1.08, s > 0 ? -0.48 : -0.18, s > 0 ? -0.42 : -0.82,
        s > 0 ? -1.48 : -1.05, s > 0 ? 0.12 : 0.32, s > 0 ? 1.65 : 1.98,
        s > 0 ? -1.05 : -1.48, s > 0 ? -0.32 : -0.12, s > 0 ? 1.98 : 1.65,
        0.06,
      ],
    },
    {
      t: 0.50,
      v: [
        0.44, s * 0.08, -s * 0.12,
        0.38, s * 0.10, -s * 0.06,
        -0.36, 0,
        s > 0 ? -0.78 : 0.22, s > 0 ? 0.22 : 0.42, s > 0 ? -0.58 : -0.22,
        s > 0 ? 0.22 : -0.78, s > 0 ? -0.42 : -0.22, s > 0 ? -0.22 : -0.58,
        s > 0 ? -1.42 : -0.45, s > 0 ? 0.08 : 0.14, s > 0 ? 1.62 : 1.48,
        s > 0 ? -0.45 : -1.42, s > 0 ? -0.14 : -0.08, s > 0 ? 1.48 : 1.62,
        0.22,
      ],
    },
    {
      t: 0.76,
      v: [
        0.28, 0, -0.06,
        0.22, 0.05, 0,
        -0.22, 0,
        -0.34, 0.20, -0.62,
        -0.28, -0.20, -0.56,
        s > 0 ? -0.86 : -0.48, 0.05, s > 0 ? 1.18 : 0.88,
        s > 0 ? -0.48 : -0.86, -0.05, s > 0 ? 0.88 : 1.18,
        0.30,
      ],
    },
    {
      t: 1.0,
      v: [
        0, 0, -0.11,
        0.034, 0.11, 0,
        0, 0.03,
        0.025, 0.08, -0.26,
        -0.035, -0.08, -0.22,
        -0.055, 0.024, 0.10,
        0.055, -0.024, 0.07,
        0.32,
      ],
    },
  ];

  const proneFrames: Array<{ t: number; v: KeyPose }> = [
    {
      t: 0.0,
      v: [
        1.42, s * 0.14, 0,
        -0.16, 0, -s * 0.08,
        -0.36, -s * 0.16,
        -1.15, 0.44, -1.62,
        -1.15, -0.44, -1.62,
        0.06, 0.08, 0.22,
        0.08, -0.08, 0.28,
        0.0,
      ],
    },
    {
      t: 0.24,
      v: [
        0.92, s * 0.10, s * 0.10,
        -0.24, -s * 0.10, -s * 0.06,
        -0.44, 0,
        -1.08, 0.24, -0.72,
        -1.08, -0.24, -0.72,
        s > 0 ? -1.04 : -0.18, 0.14, s > 0 ? 1.72 : 0.95,
        s > 0 ? -0.18 : -1.04, -0.14, s > 0 ? 0.95 : 1.72,
        0.04,
      ],
    },
    {
      t: 0.50,
      v: [
        0.54, 0, -s * 0.12,
        0.34, s * 0.10, 0,
        -0.44, 0,
        -0.68, 0.24, -0.48,
        -0.64, -0.24, -0.48,
        s > 0 ? -1.42 : 0.12, 0.08, s > 0 ? 1.62 : 0.68,
        s > 0 ? 0.12 : -1.42, -0.08, s > 0 ? 0.68 : 1.62,
        0.14,
      ],
    },
    {
      t: 0.76,
      v: [
        0.28, 0, -0.06,
        0.22, 0.05, 0,
        -0.22, 0,
        -0.32, 0.18, -0.58,
        -0.28, -0.18, -0.54,
        s > 0 ? -0.82 : -0.45, 0.05, s > 0 ? 1.15 : 0.85,
        s > 0 ? -0.45 : -0.82, -0.05, s > 0 ? 0.85 : 1.15,
        0.22,
      ],
    },
    {
      t: 1.0,
      v: [
        0, 0, -0.11,
        0.034, 0.11, 0,
        0, 0.03,
        0.025, 0.08, -0.26,
        -0.035, -0.08, -0.22,
        -0.055, 0.024, 0.10,
        0.055, -0.024, 0.07,
        0.24,
      ],
    },
  ];

  const frames = ctx.getUpSupine ? supineFrames : proneFrames;
  const clampedP = THREE.MathUtils.clamp(p, 0, 1);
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
  const pelPitchBase = lerpK(0);
  const pelRoll = lerpK(1);
  let pelYaw = lerpK(2);
  let chestPitch = lerpK(3);
  let chestYaw = lerpK(4);
  const chestRoll = lerpK(5);
  let headPitch = lerpK(6);
  let headYaw = lerpK(7);
  let lShX = lerpK(8);
  let lShZ = lerpK(9);
  let lElbX = lerpK(10);
  let rShX = lerpK(11);
  let rShZ = lerpK(12);
  let rElbX = lerpK(13);
  let lHipX = lerpK(14);
  let lHipZ = lerpK(15);
  let lKneeX = lerpK(16);
  let rHipX = lerpK(17);
  let rHipZ = lerpK(18);
  let rKneeX = lerpK(19);
  let stepFwd = lerpK(20);

  const standCheckH = ctx.returnToActiveStand ? 1.82 : 0.90;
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

  let pelPitch = pelPitchBase;
  if (!ctx.returnToActiveStand) {
    const fwdX = THREE.MathUtils.clamp(pelX + Math.sin(ctx.currentYaw) * 0.2, -44, 44);
    const fwdZ = THREE.MathUtils.clamp(pelZ + Math.cos(ctx.currentYaw) * 0.2, -44, 44);
    const headroom = Math.min(
      sampleLocalCeilingHeight(ctx, pelX, pelZ, ctx.getUpFloorY, 0.26),
      sampleLocalCeilingHeight(ctx, fwdX, fwdZ, ctx.getUpFloorY, 0.24)
    );
    if (headroom < 1.80) {
      const crouchW = THREE.MathUtils.smoothstep(clampedP, 0.34, 0.92);
      const extraDuck = THREE.MathUtils.clamp((1.16 - headroom) / 0.28, 0, 1);
      pelPitch = THREE.MathUtils.lerp(pelPitch, 0.04 + extraDuck * 0.14, crouchW);
      pelYaw = THREE.MathUtils.lerp(pelYaw, -0.24, crouchW);
      chestPitch = THREE.MathUtils.lerp(chestPitch, 0.80 + extraDuck * 0.26, crouchW);
      chestYaw = THREE.MathUtils.lerp(chestYaw, 0.24, crouchW);
      headPitch = THREE.MathUtils.lerp(headPitch, -0.62 - extraDuck * 0.14, crouchW);
      headYaw = THREE.MathUtils.lerp(headYaw, -0.08, crouchW);
      lShX = THREE.MathUtils.lerp(lShX, -0.28, crouchW);
      lShZ = THREE.MathUtils.lerp(lShZ, 0.04, crouchW);
      lElbX = THREE.MathUtils.lerp(lElbX, -0.92, crouchW);
      rShX = THREE.MathUtils.lerp(rShX, -0.28, crouchW);
      rShZ = THREE.MathUtils.lerp(rShZ, -0.04, crouchW);
      rElbX = THREE.MathUtils.lerp(rElbX, -0.92, crouchW);
      lHipX = THREE.MathUtils.lerp(lHipX, -1.26 - extraDuck * 0.14, crouchW);
      lHipZ = THREE.MathUtils.lerp(lHipZ, 0.10, crouchW);
      lKneeX = THREE.MathUtils.lerp(lKneeX, 2.18 + extraDuck * 0.22, crouchW);
      rHipX = THREE.MathUtils.lerp(rHipX, -1.08 - extraDuck * 0.14, crouchW);
      rHipZ = THREE.MathUtils.lerp(rHipZ, -0.10, crouchW);
      rKneeX = THREE.MathUtils.lerp(rKneeX, 2.02 + extraDuck * 0.22, crouchW);
      stepFwd = THREE.MathUtils.lerp(stepFwd, Math.min(stepFwd, 0.14), crouchW);
    }
  }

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

  // 1. Pelvis world transform (origin Y=0 before floor-grounding shift)
  ctx._qWorkA.setFromAxisAngle(ctx._axisUp, ctx.currentYaw);
  ctx._euler.set(pelPitch, pelYaw, pelRoll, 'YXZ');
  ctx._qWorkB.setFromEuler(ctx._euler);
  ctx.getUpTargetPos[SEG.PELVIS].set(pelX, 0, pelZ);
  ctx.getUpTargetQuat[SEG.PELVIS].multiplyQuaternions(ctx._qWorkA, ctx._qWorkB);

  // 2. Spine -> Chest -> Neck -> Head
  placeChild(
    SEG.PELVIS,
    SEG.SPINE,
    ctx._vecPelvisToLumbar,
    ctx._vecSpineToLumbar,
    chestPitch * 0.44,
    chestYaw * 0.44,
    chestRoll * 0.44,
    'YXZ'
  );
  placeChild(
    SEG.SPINE,
    SEG.CHEST,
    ctx._vecSpineToThorax,
    ctx._vecChestToThorax,
    chestPitch * 0.56,
    chestYaw * 0.56,
    chestRoll * 0.56,
    'YXZ'
  );
  placeChild(
    SEG.CHEST,
    SEG.NECK,
    ctx._vecChestToLowerNeck,
    ctx._vecNeckToLowerNeck,
    headPitch * 0.45,
    headYaw * 0.45,
    0,
    'YXZ'
  );
  placeChild(
    SEG.NECK,
    SEG.HEAD,
    ctx._vecNeckToUpperNeck,
    ctx._vecHeadToUpperNeck,
    headPitch * 0.55,
    headYaw * 0.55,
    0,
    'YXZ'
  );

  // 3. Arms & Hands
  const wristAngle = clampedP < 0.62 ? -0.25 : 0;
  placeChild(SEG.CHEST, SEG.L_UPPER_ARM, ctx._vecChestToLSh, ctx._vecUpperArmTop, lShX, 0, lShZ);
  placeChild(SEG.L_UPPER_ARM, SEG.L_FORE_ARM, ctx._vecUpperArmBot, ctx._vecForeArmTop, lElbX, 0, 0);
  placeChild(SEG.L_FORE_ARM, SEG.L_HAND, ctx._vecForeArmBot, ctx._vecHandTop, wristAngle, 0, 0);

  placeChild(SEG.CHEST, SEG.R_UPPER_ARM, ctx._vecChestToRSh, ctx._vecUpperArmTop, rShX, 0, rShZ);
  placeChild(SEG.R_UPPER_ARM, SEG.R_FORE_ARM, ctx._vecUpperArmBot, ctx._vecForeArmTop, rElbX, 0, 0);
  placeChild(SEG.R_FORE_ARM, SEG.R_HAND, ctx._vecForeArmBot, ctx._vecHandTop, wristAngle, 0, 0);

  // 4. Legs & Feet (plant soles naturally toward the ground during stand-up)
  const lAnkleX = THREE.MathUtils.clamp(-(pelPitch * 0.35 + lHipX * 0.4 + lKneeX * 0.5), -0.45, 0.35) * (1 - THREE.MathUtils.smoothstep(clampedP, 0.72, 1.0));
  const rAnkleX = THREE.MathUtils.clamp(-(pelPitch * 0.35 + rHipX * 0.4 + rKneeX * 0.5), -0.45, 0.35) * (1 - THREE.MathUtils.smoothstep(clampedP, 0.72, 1.0));
  placeChild(SEG.PELVIS, SEG.L_THIGH, ctx._vecPelvisToLHip, ctx._vecThighTop, lHipX, 0, lHipZ);
  placeChild(SEG.L_THIGH, SEG.L_SHIN, ctx._vecThighBot, ctx._vecShinTop, lKneeX, 0, 0);
  placeChild(SEG.L_SHIN, SEG.L_FOOT, ctx._vecShinBot, ctx._vecFootTop, lAnkleX, 0, 0);

  placeChild(SEG.PELVIS, SEG.R_THIGH, ctx._vecPelvisToRHip, ctx._vecThighTop, rHipX, 0, rHipZ);
  placeChild(SEG.R_THIGH, SEG.R_SHIN, ctx._vecThighBot, ctx._vecShinTop, rKneeX, 0, 0);
  placeChild(SEG.R_SHIN, SEG.R_FOOT, ctx._vecShinBot, ctx._vecFootTop, rAnkleX, 0, 0);

  // 5. Ground-anchor vertically onto floorY so supporting feet/knees/hands stay planted on the ground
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

  const pelFloorY = sampleLocalGround(ctx, pelX, pelZ, ctx.getUpFloorY + 0.45, 0.35);
  const footProbeX = THREE.MathUtils.clamp(pelX + Math.sin(ctx.currentYaw) * 0.22, -44, 44);
  const footProbeZ = THREE.MathUtils.clamp(pelZ + Math.cos(ctx.currentYaw) * 0.22, -44, 44);
  const footFloorY = sampleLocalGround(ctx, footProbeX, footProbeZ, ctx.getUpFloorY + 0.45, 0.35);
  const floorY = clampedP > 0.5 ? Math.max(pelFloorY, footFloorY) : pelFloorY;
  const shiftY = floorY - minContactY;
  for (let i = 0; i < SEG_COUNT; i++) {
    ctx.getUpTargetPos[i].y += shiftY;
  }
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
  const p = THREE.MathUtils.clamp(ctx.getUpTimer / ctx.getUpDuration, 0, 1);
  evaluateGetUpTargetPose(ctx, p);

  // Run physics early with active get-up PD torques (or whenever staggered/pinned), then blend smoothly into pose
  if (p < 0.86 || ctx.standStaggerTimer > 0 || ctx.pinnedByPlayerTimer > 0) {
    const subSteps = 2;
    const subDt = safeDt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      applyForcesAndDamping(ctx, subDt);
      integratePredict(ctx, subDt);
      solveXPBDConstraints(ctx, solveAllWorldContacts);
      commitVelocities(ctx, subDt);
    }
  }

  const startFade = 1 - THREE.MathUtils.smoothstep(p, 0.0, 0.36);
  const animGuide = THREE.MathUtils.smoothstep(p, 0.04, 0.78);
  const baseFollowRate = THREE.MathUtils.lerp(0.11, 1.0, animGuide);
  const staggerCap =
    ctx.standStaggerTimer > 0
      ? THREE.MathUtils.lerp(0.32, 0.78, 1 - Math.min(1, ctx.standStaggerTimer / 0.38))
      : 1.0;
  const pinCap = ctx.pinnedByPlayerTimer > 0 ? 0.42 : 1.0;
  const followRate = Math.min(baseFollowRate, staggerCap, pinCap);
  // Softly move from exact fallen start pose -> animated pose during the first 0.34s so start never pops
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

  // Always solve world, door, & sweeper contacts through full recovery so standing up never clips into geometry
  solveAllWorldContacts(ctx);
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
    for (let i = 0; i < SEG_COUNT; i++) {
      const b = ctx.bodies[i];
      b.pos.copy(ctx.getUpTargetPos[i]);
      b.prevPos.copy(b.pos);
      b.quat.copy(ctx.getUpTargetQuat[i]);
      b.prevQuat.copy(b.quat);
      b.vel.set(0, 0, 0);
      b.angVel.set(0, 0, 0);
      b.touchedGround = true;
    }
    solveAllWorldContacts(ctx);
    const finalPelX = THREE.MathUtils.clamp(ctx.bodies[SEG.PELVIS].pos.x, -44, 44);
    const finalPelZ = THREE.MathUtils.clamp(ctx.bodies[SEG.PELVIS].pos.z, -44, 44);
    if (ctx.returnToActiveStand) {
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
      ctx.getUpFinishedFlag = true;
    }
    syncBonesToRig(ctx);
    return;
  }

  syncBonesToRig(ctx);
}
