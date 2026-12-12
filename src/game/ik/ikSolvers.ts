import * as THREE from 'three';
import {
  FOOT_SOLE_HEIGHT,
  FootprintSampleResult,
  FOREARM_GRIP_LEN,
  SHIN_LEN,
  THIGH_LEN,
  UPPER_ARM_LEN,
} from './types';

const _ikLocalT = new THREE.Vector3();
const _ikDir = new THREE.Vector3();
const _ikH0 = new THREE.Vector3();
const _ikPole = new THREE.Vector3();
const _ikA1 = new THREE.Vector3();
const _ikA2 = new THREE.Vector3();
const _ikA3 = new THREE.Vector3();
const _ikB1 = new THREE.Vector3();
const _ikB2 = new THREE.Vector3();
const _ikB3 = new THREE.Vector3();
const _ikMa = new THREE.Matrix4();
const _ikMb = new THREE.Matrix4();
const _ikR = new THREE.Matrix4();
const _ikQuat = new THREE.Quaternion();
const _ikFbPole = new THREE.Vector3();

const _hipWorld = new THREE.Vector3();
const _rootWorldQ = new THREE.Quaternion();
const _kneeWorldQ = new THREE.Quaternion();
const _desiredFootWorldQ = new THREE.Quaternion();
const _footEuler = new THREE.Euler();
const _targetFootLocalQ = new THREE.Quaternion();
const _shinFootEuler = new THREE.Euler();
const _shinFootLocalQ = new THREE.Quaternion();
const _pelvisWorldQ = new THREE.Quaternion();
const _pelvisInvQ = new THREE.Quaternion();

export function sampleStairAwareFootprint(
  sampleSurfaceHeight: (x: number, z: number, refY: number, supportRadius?: number) => number,
  footPos: THREE.Vector3,
  fwdVec: THREE.Vector3,
  sideVec: THREE.Vector3,
  refY: number,
  lowBoundY: number,
  highBoundY: number,
  out: FootprintSampleResult
): FootprintSampleResult {
  const FOOT_PROBE_RADIUS = 0.045;
  const rawMid = sampleSurfaceHeight(footPos.x, footPos.z, refY, FOOT_PROBE_RADIUS);
  const rawHeel = sampleSurfaceHeight(
    footPos.x - fwdVec.x * 0.055,
    footPos.z - fwdVec.z * 0.055,
    refY,
    FOOT_PROBE_RADIUS
  );
  const rawBall = sampleSurfaceHeight(
    footPos.x + fwdVec.x * 0.075,
    footPos.z + fwdVec.z * 0.075,
    refY,
    FOOT_PROBE_RADIUS
  );
  const rawToe = sampleSurfaceHeight(
    footPos.x + fwdVec.x * 0.155,
    footPos.z + fwdVec.z * 0.155,
    refY,
    FOOT_PROBE_RADIUS
  );
  const rawEdgeL = sampleSurfaceHeight(
    footPos.x + fwdVec.x * 0.04 + sideVec.x * 0.036,
    footPos.z + fwdVec.z * 0.04 + sideVec.z * 0.036,
    refY,
    FOOT_PROBE_RADIUS
  );
  const rawEdgeR = sampleSurfaceHeight(
    footPos.x + fwdVec.x * 0.04 - sideVec.x * 0.036,
    footPos.z + fwdVec.z * 0.04 - sideVec.z * 0.036,
    refY,
    FOOT_PROBE_RADIUS
  );

  const midOk = rawMid >= lowBoundY && rawMid <= highBoundY;
  const ballOk = rawBall >= lowBoundY && rawBall <= highBoundY;
  const heelOk = rawHeel >= lowBoundY && rawHeel <= highBoundY;
  const toeOk = rawToe >= lowBoundY && rawToe <= highBoundY;
  const edgeLOk = rawEdgeL >= lowBoundY && rawEdgeL <= highBoundY;
  const edgeROk = rawEdgeR >= lowBoundY && rawEdgeR <= highBoundY;

  let nudgeFwd = 0;

  if (midOk || ballOk) {
    let treadY = midOk && ballOk ? Math.max(rawMid, rawBall) : midOk ? rawMid : rawBall;
    const hMid = midOk ? rawMid : treadY;
    const hBall = ballOk ? rawBall : treadY;

    // Accept lateral sole edges only if they aren't a narrow side curb/wall spike
    const latMax = Math.max(
      edgeLOk && rawEdgeL <= treadY + 0.1 ? rawEdgeL : treadY,
      edgeROk && rawEdgeR <= treadY + 0.1 ? rawEdgeR : treadY
    );
    treadY = Math.max(treadY, latMax);

    // Stair step detection only within genuine stair riser range (<= 0.34m)
    if (heelOk && rawHeel > treadY + 0.04 && rawHeel - treadY <= 0.34) {
      if (hMid <= hBall + 0.03) {
        nudgeFwd = 0.045;
      } else if (hBall > hMid + 0.04) {
        treadY = rawHeel;
      }
    }

    if (toeOk && rawToe > treadY + 0.04 && rawToe - treadY <= 0.34) {
      if (hBall > hMid + 0.04) {
        treadY = rawToe;
        nudgeFwd = 0.042;
      } else {
        nudgeFwd = -0.048;
      }
    }

    out.surfaceY = treadY;
    out.hardFloorY = hMid;
    out.nudgeFwd = nudgeFwd;
    out.supported = true;
    out.rawFloorY = midOk ? rawMid : treadY;
    return out;
  }

  // Weight-bearing center/ball of the foot is NOT within reachable [lowBoundY, highBoundY]
  const rawBelowMid = rawMid <= highBoundY ? rawMid : -Infinity;
  const rawBelowBall = rawBall <= highBoundY ? rawBall : -Infinity;
  let rawBest = Math.max(rawBelowMid, rawBelowBall);
  if (rawBest === -Infinity) rawBest = refY;

  if (heelOk && rawHeel - rawBest <= 0.34) {
    // Normal small step-down right at heel edge
    out.surfaceY = rawHeel;
    out.hardFloorY = rawHeel;
    out.nudgeFwd = 0.04;
    out.supported = true;
    out.rawFloorY = rawHeel;
    return out;
  }

  // Overhanging a deep drop / steep stair wall end: let foot hang cleanly instead of snapping to refY
  out.supported = false;
  out.rawFloorY = rawBest;
  out.surfaceY = Math.max(rawBest, refY - 0.18);
  out.hardFloorY = rawBest;
  out.nudgeFwd = heelOk && rawHeel - rawBest > 0.34 ? -0.036 : 0;
  return out;
}

export function getRequiredAnkleClearance(footPitch: number): number {
  const toeDrop = footPitch > 0 ? 0.19 * Math.sin(Math.min(footPitch, 1.1)) : 0;
  const heelDrop = footPitch < 0 ? 0.065 * Math.sin(Math.min(-footPitch, 1.1)) : 0;
  return FOOT_SOLE_HEIGHT + Math.max(toeDrop, heelDrop) + 0.004;
}

function solveTwoBoneBasis(
  dist: number,
  l1: number,
  l2: number,
  restSign: 1 | -1,
  fbPoleX: number,
  fbPoleY: number,
  fbPoleZ: number
): number {
  const cosInterior = THREE.MathUtils.clamp((l1 * l1 + l2 * l2 - dist * dist) / (2 * l1 * l2), -1, 1);
  const flex = Math.PI - Math.acos(cosInterior);

  _ikH0.set(0, -l1 - l2 * Math.cos(flex), restSign * l2 * Math.sin(flex));
  _ikA3.set(restSign, 0, 0);
  _ikA1.copy(_ikH0).normalize();
  _ikA2.crossVectors(_ikA3, _ikA1).normalize();

  _ikB1.copy(_ikDir);
  _ikB2.copy(_ikPole).addScaledVector(_ikB1, -_ikPole.dot(_ikB1));
  const projLenSq = _ikB2.lengthSq();
  if (projLenSq < 0.04) {
    const fbMix = 1 - THREE.MathUtils.smoothstep(projLenSq, 0.0005, 0.04);
    _ikFbPole.set(fbPoleX, fbPoleY, fbPoleZ).normalize();
    _ikPole.lerp(_ikFbPole, fbMix).normalize();
    _ikB2.copy(_ikPole).addScaledVector(_ikB1, -_ikPole.dot(_ikB1));
    if (_ikB2.lengthSq() < 1e-6) {
      if (Math.abs(_ikB1.x) < 0.8) _ikB2.set(1, 0, 0);
      else _ikB2.set(0, 0, 1);
      _ikB2.addScaledVector(_ikB1, -_ikB2.dot(_ikB1));
    }
  }
  _ikB2.normalize();
  _ikB3.crossVectors(_ikB1, _ikB2).normalize();

  _ikMa.makeBasis(_ikA3, _ikA1, _ikA2).transpose();
  _ikMb.makeBasis(_ikB3, _ikB1, _ikB2);
  _ikR.multiplyMatrices(_ikMb, _ikMa);
  _ikQuat.setFromRotationMatrix(_ikR);
  return flex;
}

export function applyTwoBoneArmIK(
  chest: THREE.Object3D,
  shoulder: THREE.Object3D,
  elbow: THREE.Object3D,
  hand: THREE.Object3D,
  targetWorld: THREE.Vector3,
  sideSign: 1 | -1,
  weight: number,
  handPitchTarget: number,
  poleHint?: THREE.Vector3,
  handYawTarget = 0,
  handRollTarget = 0,
  softReachMargin = 0.004
): void {
  if (weight <= 0.001) return;

  _ikLocalT.copy(targetWorld);
  chest.worldToLocal(_ikLocalT);

  _ikDir.subVectors(_ikLocalT, shoulder.position);
  const rawDist = _ikDir.length();
  if (rawDist < 1e-4) return;
  _ikDir.divideScalar(rawDist);

  const maxReach = UPPER_ARM_LEN + FOREARM_GRIP_LEN - softReachMargin;
  const softStart = maxReach - 0.022;
  let dist = rawDist;
  if (softReachMargin > 0.005 && dist > softStart) {
    dist = softStart + 0.022 * Math.tanh((dist - softStart) / 0.022);
  }
  dist = THREE.MathUtils.clamp(dist, 0.09, maxReach);

  if (poleHint) {
    _ikPole.copy(poleHint).normalize();
  } else {
    _ikPole.set(sideSign * 0.45, -0.45, -0.78).normalize();
  }
  const elbowFlex = solveTwoBoneBasis(dist, UPPER_ARM_LEN, FOREARM_GRIP_LEN, 1, sideSign * 0.7, 0.1, -0.7);

  shoulder.quaternion.slerp(_ikQuat, weight);
  elbow.rotation.x = THREE.MathUtils.lerp(elbow.rotation.x, -elbowFlex, weight);
  hand.rotation.x = THREE.MathUtils.lerp(hand.rotation.x, handPitchTarget, weight);
  hand.rotation.y = THREE.MathUtils.lerp(hand.rotation.y, handYawTarget, weight);
  hand.rotation.z = THREE.MathUtils.lerp(hand.rotation.z, handRollTarget, weight);
}

export function computeTwoBoneLegLocalIK(
  pelvisPos: THREE.Vector3,
  pelvisQuat: THREE.Quaternion,
  hipLocalPos: THREE.Vector3,
  targetAnkleWorld: THREE.Vector3,
  sideSign: 1 | -1,
  clampAboveHip: boolean,
  poleOutward: number,
  outHipLocalQuat: THREE.Quaternion,
  thighLen = THIGH_LEN,
  shinLen = SHIN_LEN,
  poleLocalOverride?: THREE.Vector3 | null
): number | null {
  _hipWorld.copy(hipLocalPos).applyQuaternion(pelvisQuat).add(pelvisPos);
  const safeTargetY = clampAboveHip
    ? Math.min(targetAnkleWorld.y, _hipWorld.y - 0.18)
    : targetAnkleWorld.y;

  _pelvisInvQ.copy(pelvisQuat).invert();
  _ikLocalT
    .set(targetAnkleWorld.x, safeTargetY, targetAnkleWorld.z)
    .sub(pelvisPos)
    .applyQuaternion(_pelvisInvQ);

  _ikDir.subVectors(_ikLocalT, hipLocalPos);
  const rawDist = _ikDir.length();
  if (rawDist < 1e-4) return null;
  _ikDir.divideScalar(rawDist);

  const dist = THREE.MathUtils.clamp(rawDist, 0.16, thighLen + shinLen - 0.006);

  if (poleLocalOverride && poleLocalOverride.lengthSq() > 1e-5) {
    _ikPole.copy(poleLocalOverride).normalize();
  } else {
    const highLift = THREE.MathUtils.clamp((_ikDir.y + 0.25) / 1.1, 0, 1);
    _ikPole
      .set(
        sideSign * (poleOutward + highLift * 0.04),
        0.22 + highLift * 0.92,
        Math.max(0.18, 0.98 - highLift * 0.72)
      )
      .normalize();
  }

  const kneeFlex = solveTwoBoneBasis(dist, thighLen, shinLen, -1, sideSign * 0.05, 0.98, 0.08);
  outHipLocalQuat.copy(_ikQuat);
  return kneeFlex;
}

export function applyTwoBoneLegIK(
  root: THREE.Object3D,
  pelvis: THREE.Object3D,
  hip: THREE.Object3D,
  knee: THREE.Object3D,
  foot: THREE.Object3D,
  targetAnkleWorld: THREE.Vector3,
  sideSign: 1 | -1,
  weight: number,
  footLevelWeight: number,
  footPitch: number,
  footYaw: number,
  clampAboveHip = true,
  poleOutward = 0.02,
  poleLocalOverride?: THREE.Vector3 | null,
  thighLen = THIGH_LEN,
  shinLen = SHIN_LEN,
  resetKneeYZ = false,
  footRoll = 0,
  footRelativeToShin = false,
  footShinBlend = 0,
  footShinPitch = footPitch
): void {
  if (weight <= 0.002) return;

  hip.getWorldPosition(_hipWorld);
  const safeTargetY = clampAboveHip ? Math.min(targetAnkleWorld.y, _hipWorld.y - 0.18) : targetAnkleWorld.y;
  _ikLocalT.set(targetAnkleWorld.x, safeTargetY, targetAnkleWorld.z);
  pelvis.worldToLocal(_ikLocalT);

  _ikDir.subVectors(_ikLocalT, hip.position);
  const rawDist = _ikDir.length();
  if (rawDist < 1e-4) return;
  _ikDir.divideScalar(rawDist);

  const dist = THREE.MathUtils.clamp(
    rawDist,
    clampAboveHip ? 0.22 : 0.16,
    thighLen + shinLen - 0.006
  );

  root.getWorldQuaternion(_rootWorldQ);
  pelvis.getWorldQuaternion(_pelvisWorldQ);
  _pelvisInvQ.copy(_pelvisWorldQ).invert();

  if (poleLocalOverride && poleLocalOverride.lengthSq() > 1e-5) {
    _ikPole.copy(poleLocalOverride).normalize();
  } else {
    const highLift = THREE.MathUtils.clamp((_ikDir.y + 0.25) / 1.1, 0, 1);
    const pOut = sideSign * (poleOutward + 0.03 + highLift * 0.04);
    const pUp = 0.22 + highLift * 0.92;
    const pFwd = Math.max(0.18, 0.98 - highLift * 0.72);
    const cosY = Math.cos(footYaw);
    const sinY = Math.sin(footYaw);
    _ikPole
      .set(pOut * cosY + pFwd * sinY, pUp, -pOut * sinY + pFwd * cosY)
      .applyQuaternion(_rootWorldQ)
      .applyQuaternion(_pelvisInvQ)
      .normalize();
  }
  const kneeFlex = solveTwoBoneBasis(dist, thighLen, shinLen, -1, sideSign * 0.05, 0.98, 0.08);

  hip.quaternion.slerp(_ikQuat, weight);
  knee.rotation.x = THREE.MathUtils.lerp(knee.rotation.x, kneeFlex, weight);
  if (resetKneeYZ) {
    knee.rotation.y = 0;
    knee.rotation.z = 0;
  }

  if (footLevelWeight > 0.002) {
    const shinBlend = footShinBlend > 0 ? footShinBlend : footRelativeToShin ? 1 : 0;
    if (shinBlend >= 0.999) {
      _footEuler.set(footShinPitch, footYaw, footRoll, 'YXZ');
      _targetFootLocalQ.setFromEuler(_footEuler);
      foot.quaternion.slerp(_targetFootLocalQ, footLevelWeight);
    } else {
      hip.updateMatrixWorld(true);
      knee.getWorldQuaternion(_kneeWorldQ);
      _footEuler.set(footPitch, footYaw, footRoll, 'YXZ');
      _desiredFootWorldQ.setFromEuler(_footEuler);
      _desiredFootWorldQ.premultiply(_rootWorldQ);
      _targetFootLocalQ.copy(_kneeWorldQ).invert().multiply(_desiredFootWorldQ);
      if (shinBlend > 0.001) {
        _shinFootEuler.set(footShinPitch, 0, 0, 'YXZ');
        _shinFootLocalQ.setFromEuler(_shinFootEuler);
        _targetFootLocalQ.slerp(_shinFootLocalQ, shinBlend);
      }
      foot.quaternion.slerp(_targetFootLocalQ, footLevelWeight);
    }
  }
}
