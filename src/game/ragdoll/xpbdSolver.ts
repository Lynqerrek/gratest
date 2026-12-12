import * as THREE from 'three';
import {
  MAX_ANG_SPEED,
  MAX_LIN_SPEED,
  RagdollInternalContext,
  RigidSegment,
  SEG,
  SEG_COUNT,
} from './types';

export function computeCenterOfMass(ctx: RagdollInternalContext): void {
  let totalMass = 0;
  ctx._comPos.set(0, 0, 0);
  ctx._comVel.set(0, 0, 0);
  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    const m = 1 / b.invMass;
    totalMass += m;
    ctx._comPos.addScaledVector(b.pos, m);
    ctx._comVel.addScaledVector(b.vel, m);
  }
  const invM = 1 / totalMass;
  ctx._comPos.multiplyScalar(invM);
  ctx._comVel.multiplyScalar(invM);
}

export function applyJointTorqueToward(
  ctx: RagdollInternalContext,
  parentIdx: number,
  childIdx: number,
  targetLocalEulerX: number,
  targetLocalEulerY: number,
  targetLocalEulerZ: number,
  stiffness: number,
  damping: number,
  dt: number,
  maxTorque = 16
): void {
  const a = ctx.bodies[parentIdx];
  const b = ctx.bodies[childIdx];

  // Desired world quat = a.quat * targetLocalQuat
  ctx._euler.set(targetLocalEulerX, targetLocalEulerY, targetLocalEulerZ, 'XYZ');
  ctx._q1.setFromEuler(ctx._euler);
  ctx._q2.multiplyQuaternions(a.quat, ctx._q1);

  // Rotation from b.quat to targetWorld (_q2) = _q2 * inv(b.quat)
  ctx._qRel.copy(b.quat).invert();
  ctx._qRel.premultiply(ctx._q2);
  if (ctx._qRel.w < 0) {
    ctx._qRel.set(-ctx._qRel.x, -ctx._qRel.y, -ctx._qRel.z, -ctx._qRel.w);
  }

  const sinHalf = Math.hypot(ctx._qRel.x, ctx._qRel.y, ctx._qRel.z);
  if (sinHalf > 1e-4) {
    const ang = 2 * Math.atan2(sinHalf, THREE.MathUtils.clamp(ctx._qRel.w, -1, 1));
    const s = (ang * stiffness) / sinHalf;
    ctx._v1.set(ctx._qRel.x * s, ctx._qRel.y * s, ctx._qRel.z * s);
  } else {
    ctx._v1.set(0, 0, 0);
  }

  // Add relative angular velocity damping
  ctx._v1.x -= (b.angVel.x - a.angVel.x) * damping;
  ctx._v1.y -= (b.angVel.y - a.angVel.y) * damping;
  ctx._v1.z -= (b.angVel.z - a.angVel.z) * damping;

  const mag = ctx._v1.length();
  if (mag > maxTorque) {
    ctx._v1.multiplyScalar(maxTorque / mag);
  }

  const wSum = a.invInertia + b.invInertia;
  const impulseScale = dt / wSum;
  b.angVel.addScaledVector(ctx._v1, b.invInertia * impulseScale);
  a.angVel.addScaledVector(ctx._v1, -a.invInertia * impulseScale);
}

export function applyViscousJointDamping(
  ctx: RagdollInternalContext,
  parentIdx: number,
  childIdx: number,
  damping: number,
  dt: number
): void {
  const a = ctx.bodies[parentIdx];
  const b = ctx.bodies[childIdx];
  ctx._v1.subVectors(a.angVel, b.angVel);
  const fac = 1 - Math.exp(-damping * dt);
  const wSum = a.invInertia + b.invInertia;
  b.angVel.addScaledVector(ctx._v1, (b.invInertia / wSum) * fac);
  a.angVel.addScaledVector(ctx._v1, -(a.invInertia / wSum) * fac);
}

export function orientBodyToQuat(
  ctx: RagdollInternalContext,
  b: RigidSegment,
  targetQ: THREE.Quaternion,
  k: number,
  c: number,
  dt: number
): void {
  ctx._qRel.copy(b.quat).invert();
  ctx._qRel.premultiply(targetQ);
  if (ctx._qRel.w < 0) ctx._qRel.set(-ctx._qRel.x, -ctx._qRel.y, -ctx._qRel.z, -ctx._qRel.w);
  const sH = Math.hypot(ctx._qRel.x, ctx._qRel.y, ctx._qRel.z);
  if (sH > 1e-4) {
    const ang = 2 * Math.atan2(sH, THREE.MathUtils.clamp(ctx._qRel.w, -1, 1));
    const sc = (ang * k) / sH;
    ctx._v1.set(
      ctx._qRel.x * sc - c * b.angVel.x,
      ctx._qRel.y * sc - c * b.angVel.y,
      ctx._qRel.z * sc - c * b.angVel.z
    );
  } else {
    ctx._v1.set(-c * b.angVel.x, -c * b.angVel.y, -c * b.angVel.z);
  }
  const m = ctx._v1.length();
  if (m > 42) ctx._v1.multiplyScalar(42 / m);
  b.angVel.addScaledVector(ctx._v1, dt);
}

export function integratePredict(ctx: RagdollInternalContext, dt: number): void {
  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    b.preVel.copy(b.vel);
    b.prevPos.copy(b.pos);
    b.prevQuat.copy(b.quat);
    b.touchedGround = false;
    b.touchedCollider = false;
    b.touchedSweeper = false;

    b.pos.addScaledVector(b.vel, dt);

    // Explicit quaternion integration: q += 0.5 * [angVel, 0] * q * dt
    const hdt = 0.5 * dt;
    ctx._qDelta.set(b.angVel.x * hdt, b.angVel.y * hdt, b.angVel.z * hdt, 0).multiply(b.quat);
    b.quat.x += ctx._qDelta.x;
    b.quat.y += ctx._qDelta.y;
    b.quat.z += ctx._qDelta.z;
    b.quat.w += ctx._qDelta.w;
    b.quat.normalize();
  }
}

export function applyBodyDeltaQuat(
  ctx: RagdollInternalContext,
  b: RigidSegment,
  wx: number,
  wy: number,
  wz: number
): void {
  // Clamp per-iteration rotation magnitude to guarantee unconditional stability
  const lenSq = wx * wx + wy * wy + wz * wz;
  if (lenSq < 1e-12) return;
  let scale = 0.5;
  if (lenSq > 0.0625) {
    // max 0.25 rad per iteration
    scale = (0.25 / Math.sqrt(lenSq)) * 0.5;
  }
  ctx._qDelta.set(wx * scale, wy * scale, wz * scale, 0).multiply(b.quat);
  b.quat.x += ctx._qDelta.x;
  b.quat.y += ctx._qDelta.y;
  b.quat.z += ctx._qDelta.z;
  b.quat.w += ctx._qDelta.w;
  b.quat.normalize();
}

export function solveBallJoint(
  ctx: RagdollInternalContext,
  idxA: number,
  localA: THREE.Vector3,
  idxB: number,
  localB: THREE.Vector3
): void {
  const a = ctx.bodies[idxA];
  const b = ctx.bodies[idxB];

  ctx._rA.copy(localA).applyQuaternion(a.quat);
  ctx._rB.copy(localB).applyQuaternion(b.quat);
  ctx._pA.copy(a.pos).add(ctx._rA);
  ctx._pB.copy(b.pos).add(ctx._rB);

  ctx._dp.subVectors(ctx._pB, ctx._pA);
  const dist = ctx._dp.length();
  if (dist < 1e-6) return;

  ctx._dp.divideScalar(dist); // n = (pB - pA) / dist
  ctx._cA.crossVectors(ctx._rA, ctx._dp);
  ctx._cB.crossVectors(ctx._rB, ctx._dp);

  const wA = a.invMass + ctx._cA.lengthSq() * a.invInertia;
  const wB = b.invMass + ctx._cB.lengthSq() * b.invInertia;
  const wSum = wA + wB;
  if (wSum <= 1e-8) return;

  const corr = dist / wSum;

  a.pos.addScaledVector(ctx._dp, corr * a.invMass);
  b.pos.addScaledVector(ctx._dp, -corr * b.invMass);

  const aI = corr * a.invInertia;
  const bI = -corr * b.invInertia;
  applyBodyDeltaQuat(ctx, a, ctx._cA.x * aI, ctx._cA.y * aI, ctx._cA.z * aI);
  applyBodyDeltaQuat(ctx, b, ctx._cB.x * bI, ctx._cB.y * bI, ctx._cB.z * bI);
}

function applyAngularPairCorrection(
  ctx: RagdollInternalContext,
  a: RigidSegment,
  b: RigidSegment,
  wx: number,
  wy: number,
  wz: number,
  relax: number
): void {
  const wSum = a.invInertia + b.invInertia;
  if (wSum <= 1e-8) return;
  const fB = (b.invInertia / wSum) * relax;
  const fA = (-a.invInertia / wSum) * relax;
  applyBodyDeltaQuat(ctx, b, wx * fB, wy * fB, wz * fB);
  applyBodyDeltaQuat(ctx, a, wx * fA, wy * fA, wz * fA);
}

export function closestPointsSegmentSegment(
  p1: THREE.Vector3,
  q1: THREE.Vector3,
  p2: THREE.Vector3,
  q2: THREE.Vector3,
  c1: THREE.Vector3,
  c2: THREE.Vector3
): void {
  const d1x = q1.x - p1.x;
  const d1y = q1.y - p1.y;
  const d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x;
  const d2y = q2.y - p2.y;
  const d2z = q2.z - p2.z;
  const rx = p1.x - p2.x;
  const ry = p1.y - p2.y;
  const rz = p1.z - p2.z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;

  let s = 0;
  let t = 0;
  if (a <= 1e-8 && e <= 1e-8) {
    c1.copy(p1);
    c2.copy(p2);
    return;
  }
  if (a <= 1e-8) {
    t = THREE.MathUtils.clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-8) {
      s = THREE.MathUtils.clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      if (denom !== 0) {
        s = THREE.MathUtils.clamp((b * f - c * e) / denom, 0, 1);
      } else {
        s = 0;
      }
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = THREE.MathUtils.clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = THREE.MathUtils.clamp((b - c) / a, 0, 1);
      }
    }
  }

  c1.set(p1.x + d1x * s, p1.y + d1y * s, p1.z + d1z * s);
  c2.set(p2.x + d2x * t, p2.y + d2y * t, p2.z + d2z * t);
}

export function solveHingeJoint(
  ctx: RagdollInternalContext,
  idxA: number,
  idxB: number,
  minAngle: number,
  maxAngle: number
): void {
  const a = ctx.bodies[idxA];
  const b = ctx.bodies[idxB];

  // 1. Align hinge local +X axes (eliminates sideways twist/wobble at knees and elbows)
  ctx._aX.copy(ctx._axisX).applyQuaternion(a.quat);
  ctx._bX.copy(ctx._axisX).applyQuaternion(b.quat);
  ctx._dTheta.crossVectors(ctx._bX, ctx._aX);
  applyAngularPairCorrection(ctx, a, b, ctx._dTheta.x, ctx._dTheta.y, ctx._dTheta.z, 0.72);

  // 2. Clamp 1-DOF flexion angle around hinge axis +X
  ctx._aX.copy(ctx._axisX).applyQuaternion(a.quat);
  ctx._aDown.copy(ctx._axisDown).applyQuaternion(a.quat);
  ctx._bDown.copy(ctx._axisDown).applyQuaternion(b.quat);

  // Project bDown perpendicular to aX
  ctx._bDown.addScaledVector(ctx._aX, -ctx._bDown.dot(ctx._aX));
  if (ctx._bDown.lengthSq() < 1e-6) {
    // Re-align hinge axes strongly if child segment got twisted nearly parallel to parent hinge axis
    ctx._bX.copy(ctx._axisX).applyQuaternion(b.quat);
    ctx._dTheta.crossVectors(ctx._bX, ctx._aX);
    applyAngularPairCorrection(ctx, a, b, ctx._dTheta.x, ctx._dTheta.y, ctx._dTheta.z, 0.85);
    return;
  }
  ctx._bDown.normalize();

  ctx._v1.crossVectors(ctx._aDown, ctx._bDown);
  const phi = Math.atan2(ctx._v1.dot(ctx._aX), ctx._aDown.dot(ctx._bDown));
  if (phi < minAngle - 0.012 || phi > maxAngle + 0.012) {
    const target = THREE.MathUtils.clamp(phi, minAngle, maxAngle);
    const err = THREE.MathUtils.clamp(target - phi, -0.55, 0.55);
    applyAngularPairCorrection(
      ctx,
      a,
      b,
      ctx._aX.x * err,
      ctx._aX.y * err,
      ctx._aX.z * err,
      0.66
    );
  }
}

export function solveConeTwistJoint(
  ctx: RagdollInternalContext,
  idxA: number,
  idxB: number,
  boneAxis: THREE.Vector3,
  maxFrontRad: number,
  maxBackRad: number,
  maxOutRad: number,
  maxInRad: number,
  sideSign: number, // +1 for left limbs, -1 for right limbs, 0 for centered spine/neck
  minTwist: number,
  maxTwist: number
): void {
  const a = ctx.bodies[idxA];
  const b = ctx.bodies[idxB];

  // qRel = inv(a.quat) * b.quat
  ctx._qRel.copy(a.quat).invert().multiply(b.quat);
  if (ctx._qRel.w < 0) {
    ctx._qRel.set(-ctx._qRel.x, -ctx._qRel.y, -ctx._qRel.z, -ctx._qRel.w);
  }

  // 1. True full-sphere elliptical swing cone in parent A local space (singularity-free past 90 deg)
  ctx._v1.copy(boneAxis).applyQuaternion(ctx._qRel).normalize();
  const alongDot = THREE.MathUtils.clamp(ctx._v1.dot(boneAxis), -1, 1);
  const theta = Math.acos(alongDot);
  const uFwd = ctx._v1.z;
  const uLeft = ctx._v1.x;
  const latLen = Math.hypot(uFwd, uLeft);

  if (theta > 0.015 && latLen > 1e-5) {
    const cosPhi = uFwd / latLen;
    const sinPhi = uLeft / latLen;
    const fwdLimit = uFwd >= 0 ? maxFrontRad : maxBackRad;
    const sideDir = sideSign !== 0 ? uLeft * sideSign : Math.abs(uLeft);
    const latLimit = sideDir >= 0 ? maxOutRad : maxInRad;
    const invR2 =
      (cosPhi * cosPhi) / Math.max(1e-4, fwdLimit * fwdLimit) +
      (sinPhi * sinPhi) / Math.max(1e-4, latLimit * latLimit);
    const allowedTheta = Math.min(2.75, 1 / Math.sqrt(Math.max(1e-6, invR2)));

    if (theta > allowedTheta + 0.012) {
      const alongSign = boneAxis.y >= 0 ? 1 : -1;
      const latSin = Math.sin(allowedTheta);
      ctx._v2
        .set(sinPhi * latSin, Math.cos(allowedTheta) * alongSign, cosPhi * latSin)
        .normalize();

      ctx._v3.crossVectors(ctx._v1, ctx._v2);
      const sinA = ctx._v3.length();
      if (sinA > 1e-5) {
        const ang = Math.atan2(sinA, THREE.MathUtils.clamp(ctx._v1.dot(ctx._v2), -1, 1));
        ctx._v3.multiplyScalar(ang / sinA).applyQuaternion(a.quat);
        applyAngularPairCorrection(ctx, a, b, ctx._v3.x, ctx._v3.y, ctx._v3.z, 0.62);
      }
    }
  }

  // 2. Twist limit around boneAxis
  ctx._qRel.copy(a.quat).invert().multiply(b.quat);
  if (ctx._qRel.w < 0) {
    ctx._qRel.set(-ctx._qRel.x, -ctx._qRel.y, -ctx._qRel.z, -ctx._qRel.w);
  }
  const proj =
    ctx._qRel.x * boneAxis.x + ctx._qRel.y * boneAxis.y + ctx._qRel.z * boneAxis.z;
  ctx._qTwist.set(boneAxis.x * proj, boneAxis.y * proj, boneAxis.z * proj, ctx._qRel.w);
  const tLen = ctx._qTwist.length();
  if (tLen > 1e-5) {
    ctx._qTwist.normalize();
    if (ctx._qTwist.w < 0) {
      ctx._qTwist.set(-ctx._qTwist.x, -ctx._qTwist.y, -ctx._qTwist.z, -ctx._qTwist.w);
    }
    const tProj =
      ctx._qTwist.x * boneAxis.x + ctx._qTwist.y * boneAxis.y + ctx._qTwist.z * boneAxis.z;
    const twist = 2 * Math.atan2(tProj, THREE.MathUtils.clamp(ctx._qTwist.w, -1, 1));
    if (twist < minTwist - 0.015 || twist > maxTwist + 0.015) {
      const target = THREE.MathUtils.clamp(twist, minTwist, maxTwist);
      const err = target - twist;
      ctx._v4.copy(boneAxis).applyQuaternion(b.quat).multiplyScalar(err);
      applyAngularPairCorrection(ctx, a, b, ctx._v4.x, ctx._v4.y, ctx._v4.z, 0.56);
    }
  }
}

export function solveSelfCollisions(ctx: RagdollInternalContext): void {
  const pushCapsuleApart = (
    idxA: number,
    spanA: number,
    radA: number,
    idxB: number,
    spanB: number,
    radB: number,
    relax = 0.42
  ) => {
    const a = ctx.bodies[idxA];
    const b = ctx.bodies[idxB];
    const minDist = radA + radB;
    const reach = spanA + spanB + minDist;
    const dx = b.pos.x - a.pos.x;
    const dy = b.pos.y - a.pos.y;
    const dz = b.pos.z - a.pos.z;
    if (dx * dx + dy * dy + dz * dz > reach * reach) return;

    ctx._aX.copy(ctx._axisUp).applyQuaternion(a.quat);
    ctx._bX.copy(ctx._axisUp).applyQuaternion(b.quat);
    ctx._v1.copy(a.pos).addScaledVector(ctx._aX, -spanA);
    ctx._v2.copy(a.pos).addScaledVector(ctx._aX, spanA);
    ctx._v3.copy(b.pos).addScaledVector(ctx._bX, -spanB);
    ctx._v4.copy(b.pos).addScaledVector(ctx._bX, spanB);

    closestPointsSegmentSegment(ctx._v1, ctx._v2, ctx._v3, ctx._v4, ctx._pA, ctx._pB);
    ctx._dp.subVectors(ctx._pB, ctx._pA);
    const dSq = ctx._dp.lengthSq();
    if (dSq >= minDist * minDist || dSq < 1e-10) return;

    const d = Math.sqrt(dSq);
    const pen = minDist - d;
    ctx._dp.divideScalar(d);
    ctx._rA.subVectors(ctx._pA, a.pos);
    ctx._rB.subVectors(ctx._pB, b.pos);
    ctx._cA.crossVectors(ctx._rA, ctx._dp);
    ctx._cB.crossVectors(ctx._rB, ctx._dp);

    const wA = a.invMass + ctx._cA.lengthSq() * a.invInertia * 0.45;
    const wB = b.invMass + ctx._cB.lengthSq() * b.invInertia * 0.45;
    const wSum = wA + wB;
    if (wSum <= 1e-8) return;

    const corr = (pen * relax) / wSum;
    a.pos.addScaledVector(ctx._dp, -corr * a.invMass);
    b.pos.addScaledVector(ctx._dp, corr * b.invMass);

    const aI = -corr * a.invInertia * 0.18;
    const bI = corr * b.invInertia * 0.18;
    applyBodyDeltaQuat(ctx, a, ctx._cA.x * aI, ctx._cA.y * aI, ctx._cA.z * aI);
    applyBodyDeltaQuat(ctx, b, ctx._cB.x * bI, ctx._cB.y * bI, ctx._cB.z * bI);
  };

  // Leg-to-leg capsule separation
  pushCapsuleApart(SEG.L_THIGH, 0.16, 0.072, SEG.R_THIGH, 0.16, 0.072, 0.42);
  pushCapsuleApart(SEG.L_SHIN, 0.16, 0.058, SEG.R_SHIN, 0.16, 0.058, 0.44);
  pushCapsuleApart(SEG.L_THIGH, 0.15, 0.068, SEG.R_SHIN, 0.15, 0.054, 0.36);
  pushCapsuleApart(SEG.R_THIGH, 0.15, 0.068, SEG.L_SHIN, 0.15, 0.054, 0.36);

  // Feet separation
  pushCapsuleApart(SEG.L_FOOT, 0.04, 0.055, SEG.R_FOOT, 0.04, 0.055, 0.42);

  // Forearms & hands vs head, chest, spine, pelvis, thighs
  pushCapsuleApart(SEG.HEAD, 0.055, 0.104, SEG.L_FORE_ARM, 0.10, 0.044, 0.44);
  pushCapsuleApart(SEG.HEAD, 0.055, 0.104, SEG.R_FORE_ARM, 0.10, 0.044, 0.44);
  pushCapsuleApart(SEG.HEAD, 0.055, 0.104, SEG.L_HAND, 0.035, 0.038, 0.44);
  pushCapsuleApart(SEG.HEAD, 0.055, 0.104, SEG.R_HAND, 0.035, 0.038, 0.44);

  pushCapsuleApart(SEG.L_FORE_ARM, 0.10, 0.046, SEG.R_FORE_ARM, 0.10, 0.046, 0.40);
  pushCapsuleApart(SEG.L_HAND, 0.035, 0.040, SEG.R_HAND, 0.035, 0.040, 0.40);
  pushCapsuleApart(SEG.L_FORE_ARM, 0.10, 0.044, SEG.R_HAND, 0.035, 0.038, 0.38);
  pushCapsuleApart(SEG.R_FORE_ARM, 0.10, 0.044, SEG.L_HAND, 0.035, 0.038, 0.38);

  pushCapsuleApart(SEG.CHEST, 0.10, 0.125, SEG.L_HAND, 0.035, 0.040, 0.44);
  pushCapsuleApart(SEG.CHEST, 0.10, 0.125, SEG.R_HAND, 0.035, 0.040, 0.44);
  pushCapsuleApart(SEG.CHEST, 0.10, 0.125, SEG.L_FORE_ARM, 0.10, 0.044, 0.44);
  pushCapsuleApart(SEG.CHEST, 0.10, 0.125, SEG.R_FORE_ARM, 0.10, 0.044, 0.44);
  pushCapsuleApart(SEG.CHEST, 0.10, 0.125, SEG.L_SHIN, 0.15, 0.054, 0.42);
  pushCapsuleApart(SEG.CHEST, 0.10, 0.125, SEG.R_SHIN, 0.15, 0.054, 0.42);

  pushCapsuleApart(SEG.SPINE, 0.08, 0.116, SEG.L_FORE_ARM, 0.10, 0.044, 0.40);
  pushCapsuleApart(SEG.SPINE, 0.08, 0.116, SEG.R_FORE_ARM, 0.10, 0.044, 0.40);
  pushCapsuleApart(SEG.SPINE, 0.08, 0.116, SEG.L_HAND, 0.035, 0.038, 0.40);
  pushCapsuleApart(SEG.SPINE, 0.08, 0.116, SEG.R_HAND, 0.035, 0.038, 0.40);

  pushCapsuleApart(SEG.PELVIS, 0.06, 0.114, SEG.L_HAND, 0.035, 0.040, 0.42);
  pushCapsuleApart(SEG.PELVIS, 0.06, 0.114, SEG.R_HAND, 0.035, 0.040, 0.42);
  pushCapsuleApart(SEG.PELVIS, 0.06, 0.114, SEG.L_FORE_ARM, 0.10, 0.044, 0.42);
  pushCapsuleApart(SEG.PELVIS, 0.06, 0.114, SEG.R_FORE_ARM, 0.10, 0.044, 0.42);
  pushCapsuleApart(SEG.PELVIS, 0.06, 0.114, SEG.L_SHIN, 0.15, 0.052, 0.38);
  pushCapsuleApart(SEG.PELVIS, 0.06, 0.114, SEG.R_SHIN, 0.15, 0.052, 0.38);

  pushCapsuleApart(SEG.L_THIGH, 0.15, 0.070, SEG.L_HAND, 0.035, 0.038, 0.38);
  pushCapsuleApart(SEG.L_THIGH, 0.15, 0.070, SEG.R_HAND, 0.035, 0.038, 0.38);
  pushCapsuleApart(SEG.R_THIGH, 0.15, 0.070, SEG.L_HAND, 0.035, 0.038, 0.38);
  pushCapsuleApart(SEG.R_THIGH, 0.15, 0.070, SEG.R_HAND, 0.035, 0.038, 0.38);
  pushCapsuleApart(SEG.L_THIGH, 0.15, 0.070, SEG.L_FORE_ARM, 0.10, 0.042, 0.34);
  pushCapsuleApart(SEG.R_THIGH, 0.15, 0.070, SEG.R_FORE_ARM, 0.10, 0.042, 0.34);
}

export function solveAllBallJoints(ctx: RagdollInternalContext): void {
  solveBallJoint(ctx, SEG.PELVIS, ctx._vecPelvisToLumbar, SEG.SPINE, ctx._vecSpineToLumbar);
  solveBallJoint(ctx, SEG.SPINE, ctx._vecSpineToThorax, SEG.CHEST, ctx._vecChestToThorax);
  solveBallJoint(ctx, SEG.CHEST, ctx._vecChestToLowerNeck, SEG.NECK, ctx._vecNeckToLowerNeck);
  solveBallJoint(ctx, SEG.NECK, ctx._vecNeckToUpperNeck, SEG.HEAD, ctx._vecHeadToUpperNeck);

  solveBallJoint(ctx, SEG.CHEST, ctx._vecChestToLSh, SEG.L_UPPER_ARM, ctx._vecUpperArmTop);
  solveBallJoint(ctx, SEG.L_UPPER_ARM, ctx._vecUpperArmBot, SEG.L_FORE_ARM, ctx._vecForeArmTop);
  solveBallJoint(ctx, SEG.L_FORE_ARM, ctx._vecForeArmBot, SEG.L_HAND, ctx._vecHandTop);

  solveBallJoint(ctx, SEG.CHEST, ctx._vecChestToRSh, SEG.R_UPPER_ARM, ctx._vecUpperArmTop);
  solveBallJoint(ctx, SEG.R_UPPER_ARM, ctx._vecUpperArmBot, SEG.R_FORE_ARM, ctx._vecForeArmTop);
  solveBallJoint(ctx, SEG.R_FORE_ARM, ctx._vecForeArmBot, SEG.R_HAND, ctx._vecHandTop);

  solveBallJoint(ctx, SEG.PELVIS, ctx._vecPelvisToLHip, SEG.L_THIGH, ctx._vecThighTop);
  solveBallJoint(ctx, SEG.L_THIGH, ctx._vecThighBot, SEG.L_SHIN, ctx._vecShinTop);
  solveBallJoint(ctx, SEG.L_SHIN, ctx._vecShinBot, SEG.L_FOOT, ctx._vecFootTop);

  solveBallJoint(ctx, SEG.PELVIS, ctx._vecPelvisToRHip, SEG.R_THIGH, ctx._vecThighTop);
  solveBallJoint(ctx, SEG.R_THIGH, ctx._vecThighBot, SEG.R_SHIN, ctx._vecShinTop);
  solveBallJoint(ctx, SEG.R_SHIN, ctx._vecShinBot, SEG.R_FOOT, ctx._vecFootTop);
}

export function solveXPBDConstraints(
  ctx: RagdollInternalContext,
  solveWorldContacts: (ctx: RagdollInternalContext) => void
): void {
  const iterations = 10;
  for (let it = 0; it < iterations; it++) {
    // 1. Exact ball-and-socket pivot constraints across all 16 joints
    solveAllBallJoints(ctx);

    // 2. Anatomical angular joint limits
    solveConeTwistJoint(ctx, SEG.PELVIS, SEG.SPINE, ctx._axisUp, 0.44, 0.26, 0.32, 0.32, 0, -0.28, 0.28);
    solveConeTwistJoint(ctx, SEG.SPINE, SEG.CHEST, ctx._axisUp, 0.44, 0.26, 0.34, 0.34, 0, -0.30, 0.30);
    solveConeTwistJoint(ctx, SEG.CHEST, SEG.NECK, ctx._axisUp, 0.44, 0.36, 0.38, 0.38, 0, -0.40, 0.40);
    solveConeTwistJoint(ctx, SEG.NECK, SEG.HEAD, ctx._axisUp, 0.48, 0.40, 0.40, 0.40, 0, -0.48, 0.48);

    solveConeTwistJoint(ctx, SEG.CHEST, SEG.L_UPPER_ARM, ctx._axisDown, 1.95, 1.10, 2.15, 0.85, 1, -1.05, 1.05);
    solveConeTwistJoint(ctx, SEG.CHEST, SEG.R_UPPER_ARM, ctx._axisDown, 1.95, 1.10, 2.15, 0.85, -1, -1.05, 1.05);
    solveConeTwistJoint(ctx, SEG.L_FORE_ARM, SEG.L_HAND, ctx._axisDown, 1.0, 0.9, 0.42, 0.42, 1, -0.52, 0.52);
    solveConeTwistJoint(ctx, SEG.R_FORE_ARM, SEG.R_HAND, ctx._axisDown, 1.0, 0.9, 0.42, 0.42, -1, -0.52, 0.52);

    solveConeTwistJoint(ctx, SEG.PELVIS, SEG.L_THIGH, ctx._axisDown, 1.92, 0.50, 0.92, 0.32, 1, -0.45, 0.45);
    solveConeTwistJoint(ctx, SEG.PELVIS, SEG.R_THIGH, ctx._axisDown, 1.92, 0.50, 0.92, 0.32, -1, -0.45, 0.45);
    solveConeTwistJoint(ctx, SEG.L_SHIN, SEG.L_FOOT, ctx._axisDown, 0.62, 0.82, 0.38, 0.38, 1, -0.34, 0.34);
    solveConeTwistJoint(ctx, SEG.R_SHIN, SEG.R_FOOT, ctx._axisDown, 0.62, 0.82, 0.38, 0.38, -1, -0.34, 0.34);

    // 1-DOF Elbow & Knee hinges (never hyperextend backward!)
    solveHingeJoint(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -2.35, -0.05);
    solveHingeJoint(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -2.35, -0.05);
    solveHingeJoint(ctx, SEG.L_THIGH, SEG.L_SHIN, 0.05, 2.42);
    solveHingeJoint(ctx, SEG.R_THIGH, SEG.R_SHIN, 0.05, 2.42);

    // 3. Capsule-vs-capsule limb clearances
    solveSelfCollisions(ctx);

    // 4. Rigid-body floor & obstacle contacts
    solveWorldContacts(ctx);
  }

  // Final world-contact, joint-pivot, and hinge-limit reconciliation pass
  solveWorldContacts(ctx);
  solveAllBallJoints(ctx);
  solveHingeJoint(ctx, SEG.L_UPPER_ARM, SEG.L_FORE_ARM, -2.35, -0.05);
  solveHingeJoint(ctx, SEG.R_UPPER_ARM, SEG.R_FORE_ARM, -2.35, -0.05);
  solveHingeJoint(ctx, SEG.L_THIGH, SEG.L_SHIN, 0.05, 2.42);
  solveHingeJoint(ctx, SEG.R_THIGH, SEG.R_SHIN, 0.05, 2.42);
  solveAllBallJoints(ctx);
  solveWorldContacts(ctx);
}

export function commitVelocities(ctx: RagdollInternalContext, dt: number): void {
  const invDt = 1 / dt;
  const twoInvDt = 2 / dt;

  let anyGroundInStep = false;
  let anyColliderInStep = false;
  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    if (b.touchedGround) anyGroundInStep = true;
    if (b.touchedCollider && !b.touchedSweeper) anyColliderInStep = true;
  }
  const anyContactInStep = anyGroundInStep || anyColliderInStep;

  for (let i = 0; i < SEG_COUNT; i++) {
    const b = ctx.bodies[i];
    b.vel.subVectors(b.pos, b.prevPos).multiplyScalar(invDt);

    // angVel = (2 / dt) * (quat * prevQuat^-1).xyz
    ctx._q1.copy(b.prevQuat).invert();
    ctx._q2.multiplyQuaternions(b.quat, ctx._q1);
    if (ctx._q2.w < 0) {
      b.angVel.set(-ctx._q2.x * twoInvDt, -ctx._q2.y * twoInvDt, -ctx._q2.z * twoInvDt);
    } else {
      b.angVel.set(ctx._q2.x * twoInvDt, ctx._q2.y * twoInvDt, ctx._q2.z * twoInvDt);
    }

    if (
      !Number.isFinite(b.vel.x) ||
      !Number.isFinite(b.vel.y) ||
      !Number.isFinite(b.vel.z) ||
      !Number.isFinite(b.angVel.x) ||
      !Number.isFinite(b.angVel.y) ||
      !Number.isFinite(b.angVel.z)
    ) {
      b.pos.copy(b.prevPos);
      b.quat.copy(b.prevQuat);
      b.vel.set(0, 0, 0);
      b.angVel.set(0, 0, 0);
      continue;
    }

    // Clamp wall/box/door depenetration spikes FIRST and independently of touchedGround
    // so floor-touching segments slammed into a wall never keep explosive rebound velocity.
    if (b.touchedCollider && !b.touchedSweeper) {
      const maxUp = Math.max(b.preVel.y, 0.02);
      if (b.vel.y > maxUp) {
        b.vel.y = maxUp;
      }
      const preSpd = b.preVel.length();
      const preH = Math.hypot(b.preVel.x, b.preVel.z);
      const maxPostH =
        ctx.mode === 'LIMP' && ctx.impactWhipStyle === 'WALL_SLAM' && ctx.limpTimer < 0.12
          ? Math.max(preH * 0.85 + 0.15, 0.8)
          : Math.max(preH * 0.92 + 0.15, 0.95);
      const postH = Math.hypot(b.vel.x, b.vel.z);
      if (postH > maxPostH && postH > 1e-5) {
        const sh = maxPostH / postH;
        b.vel.x *= sh;
        b.vel.z *= sh;
      }
      const maxPostColliderSpd =
        ctx.mode === 'LIMP' && ctx.impactWhipStyle === 'WALL_SLAM' && ctx.limpTimer < 0.12
          ? Math.max(preSpd * 0.85 + 0.20, 1.1)
          : Math.max(preSpd * 0.92 + 0.20, 1.25);
      const postSpd = b.vel.length();
      if (postSpd > maxPostColliderSpd && postSpd > 1e-5) {
        b.vel.multiplyScalar(maxPostColliderSpd / postSpd);
      }
      const colDrag = Math.exp(-3.8 * dt);
      b.vel.x *= colDrag;
      b.vel.z *= colDrag;

      // Prevent off-center wall/door/stair contacts from injecting wild angular spin spikes
      const colAngDrag = Math.exp(-5.8 * dt);
      b.angVel.multiplyScalar(colAngDrag);
      const maxColAng =
        ctx.mode === 'GET_UP'
          ? 7.2
          : Math.min(MAX_ANG_SPEED, Math.max(4.6, preSpd * 2.1 + 2.4));
      const postColAng = b.angVel.length();
      if (postColAng > maxColAng && postColAng > 1e-5) {
        b.angVel.multiplyScalar(maxColAng / postColAng);
      }
    }

    if (b.touchedGround) {
      // GTA 5 velocity-dependent ground friction: fast impacts slide & tumble before Coulomb friction settles
      const maxBounce =
        ctx.mode === 'GET_UP' && b.preVel.y > 0.04
          ? Math.min(b.preVel.y + 0.08, 3.2)
          : ctx.mode === 'LIMP' && ctx.limpTimer < 0.06
          ? Math.max(b.preVel.y, 0.05)
          : ctx.mode === 'LIMP' && b.preVel.y < -6.5
          ? Math.min(0.20, -b.preVel.y * 0.022)
          : 0.014;
      if (b.vel.y > maxBounce) {
        b.vel.y = maxBounce;
      }
      const hSpd = Math.hypot(b.vel.x, b.vel.z);
      const slideT = THREE.MathUtils.clamp((hSpd - 0.8) / 3.5, 0, 1);
      const dragLin = Math.exp(-THREE.MathUtils.lerp(9.2, 3.5, slideT) * dt);
      const dragAng = Math.exp(-THREE.MathUtils.lerp(10.2, 4.0, slideT) * dt);
      b.vel.x *= dragLin;
      b.vel.z *= dragLin;
      b.angVel.multiplyScalar(dragAng);

      // Sleep settle threshold eliminates micro-jitter on floor/stairs
      if (b.vel.lengthSq() < 0.16 && b.angVel.lengthSq() < 0.85) {
        const settleFactor = ctx.limpSettleTimer > 0.12 ? 0.34 : 0.46;
        b.vel.multiplyScalar(settleFactor);
        b.angVel.multiplyScalar(settleFactor);
        if (b.vel.lengthSq() < 0.005) b.vel.set(0, Math.min(0, b.vel.y), 0);
        if (b.angVel.lengthSq() < 0.020) b.angVel.set(0, 0, 0);
      }
    } else if (b.touchedCollider) {
      if (b.vel.lengthSq() < 0.10 && b.angVel.lengthSq() < 0.6) {
        b.vel.multiplyScalar(0.48);
        b.angVel.multiplyScalar(0.48);
      }
    } else if (ctx.mode !== 'ACTIVE_STAND') {
      // Prevent XPBD constraint pull from cascading upward or lateral launch when limbs touch walls/stairs/ground
      const maxUp = anyColliderInStep
        ? Math.max(b.preVel.y + 0.03, 0.12)
        : anyContactInStep
        ? Math.max(b.preVel.y + 0.06, 0.22)
        : Math.max(b.preVel.y + 0.16, 0.48);
      if (b.vel.y > maxUp) {
        b.vel.y = maxUp;
      }
      if (anyColliderInStep) {
        const preH = Math.hypot(b.preVel.x, b.preVel.z);
        const postH = Math.hypot(b.vel.x, b.vel.z);
        const maxCoupledH = Math.max(preH * 0.98 + 0.25, 1.4);
        if (postH > maxCoupledH && postH > 1e-5) {
          const s = maxCoupledH / postH;
          b.vel.x *= s;
          b.vel.z *= s;
        }
        const coupledAng = b.angVel.length();
        if (coupledAng > 10.5 && !b.touchedSweeper) {
          b.angVel.multiplyScalar(10.5 / coupledAng);
        }
      }
    } else {
      const maxUp = anyColliderInStep
        ? Math.max(b.preVel.y + 0.04, 0.16)
        : anyGroundInStep
        ? Math.max(b.preVel.y + 0.12, 0.45)
        : Math.max(b.preVel.y + 0.4, 0.95);
      if (b.vel.y > maxUp) {
        b.vel.y = maxUp;
      }
      if (anyColliderInStep) {
        const preH = Math.hypot(b.preVel.x, b.preVel.z);
        const postH = Math.hypot(b.vel.x, b.vel.z);
        const maxCoupledH = Math.max(preH * 0.98 + 0.30, 1.6);
        if (postH > maxCoupledH && postH > 1e-5) {
          const s = maxCoupledH / postH;
          b.vel.x *= s;
          b.vel.z *= s;
        }
      }
    }

    const sp = b.vel.length();
    if (sp > MAX_LIN_SPEED) {
      b.vel.multiplyScalar(MAX_LIN_SPEED / sp);
    }
    const asp = b.angVel.length();
    if (asp > MAX_ANG_SPEED) {
      b.angVel.multiplyScalar(MAX_ANG_SPEED / asp);
    }
  }
}
