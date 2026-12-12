import * as THREE from 'three';
import type { AnimPoseInput, AnimRuntimeState } from '../animation/types';
import type { PlayerJoints } from '../playerModel';
import { applyTwoBoneArmIK, applyTwoBoneLegIK } from './ikSolvers';
import {
  _lTargetWorld,
  _lhTargetWorld,
  _rTargetWorld,
  _rhTargetWorld,
  FOOT_SOLE_HEIGHT,
} from './types';

const _catchLeadHand = new THREE.Vector3();
const _catchTrailHand = new THREE.Vector3();
const _slideLHand = new THREE.Vector3();
const _slideRHand = new THREE.Vector3();
const _slideLFoot = new THREE.Vector3();
const _slideRFoot = new THREE.Vector3();
const _catchArmPoleL = new THREE.Vector3(0.65, -0.35, -0.68);
const _catchArmPoleR = new THREE.Vector3(-0.65, -0.35, -0.68);

function clampRungIndex(rungYs: number[], idx: number): number {
  return Math.max(0, Math.min(rungYs.length - 1, idx));
}

function getLadderGripY(
  rungYs: number[],
  lastRungIdx: number,
  lastRungY: number,
  maxRailY: number,
  idx: number
): number {
  if (idx <= 0) return rungYs[0];
  if (idx <= lastRungIdx) return rungYs[idx];
  return Math.min(maxRailY, lastRungY + (idx - lastRungIdx) * 0.34);
}

function computeFootRungWorld(
  out: THREE.Vector3,
  rungX: number,
  rungZ: number,
  outX: number,
  outZ: number,
  leftX: number,
  leftZ: number,
  rungYs: number[],
  pairIdx: number,
  phase: number,
  sideSign: 1 | -1,
  evenOffset: number
): void {
  const rIdx0 = clampRungIndex(rungYs, pairIdx * 2 + evenOffset);
  const rIdx1 = clampRungIndex(rungYs, (pairIdx + 1) * 2 + evenOffset);
  const moveT = phase < 0.52 ? 0 : THREE.MathUtils.smoothstep((phase - 0.52) / 0.48, 0, 1);
  const liftArc = Math.sin(moveT * Math.PI);
  const y = THREE.MathUtils.lerp(rungYs[rIdx0], rungYs[rIdx1], moveT) + FOOT_SOLE_HEIGHT - 0.015;
  const pushOut = 0.045 + liftArc * 0.13;
  const lat = sideSign * 0.115;
  out.set(
    rungX + outX * pushOut + leftX * lat,
    y,
    rungZ + outZ * pushOut + leftZ * lat
  );
}

function computeHandRungWorld(
  out: THREE.Vector3,
  rungX: number,
  rungZ: number,
  outX: number,
  outZ: number,
  leftX: number,
  leftZ: number,
  rungYs: number[],
  topY: number,
  railHalfWidth: number,
  pairIdx: number,
  phase: number,
  sideSign: 1 | -1,
  evenOffset: number
): void {
  const idx0 = pairIdx * 2 + evenOffset + 3;
  const idx1 = (pairIdx + 1) * 2 + evenOffset + 3;
  const lastRungIdx = rungYs.length - 1;
  const lastRungY = rungYs[lastRungIdx];
  const maxRailY = topY + 0.68;

  const onRail0 = idx0 > lastRungIdx ? 1 : 0;
  const onRail1 = idx1 > lastRungIdx ? 1 : 0;

  const moveT = phase < 0.52 ? 0 : THREE.MathUtils.smoothstep((phase - 0.52) / 0.48, 0, 1);
  const arcOut = Math.sin(moveT * Math.PI);
  const y =
    THREE.MathUtils.lerp(
      getLadderGripY(rungYs, lastRungIdx, lastRungY, maxRailY, idx0),
      getLadderGripY(rungYs, lastRungIdx, lastRungY, maxRailY, idx1),
      moveT
    ) + 0.015;
  const railBlend = THREE.MathUtils.lerp(onRail0, onRail1, moveT);
  const pushOut = 0.02 + arcOut * 0.12;
  const lat = sideSign * THREE.MathUtils.lerp(0.165, railHalfWidth, railBlend);
  out.set(
    rungX + outX * pushOut + leftX * lat,
    y,
    rungZ + outZ * pushOut + leftZ * lat
  );
}

function applyLadderLimbs(
  joints: PlayerJoints,
  lfW: number,
  rfW: number,
  footPitch: number,
  lhW: number,
  rhW: number,
  poleL?: THREE.Vector3,
  poleR?: THREE.Vector3
): void {
  applyTwoBoneLegIK(joints.root, joints.pelvis, joints.leftHip, joints.leftKnee, joints.leftFoot, _lTargetWorld, 1, lfW, 0.9 * (lfW / 0.96), footPitch, 0, false);
  applyTwoBoneLegIK(joints.root, joints.pelvis, joints.rightHip, joints.rightKnee, joints.rightFoot, _rTargetWorld, -1, rfW, 0.9 * (rfW / 0.96), footPitch, 0, false);
  joints.root.updateMatrixWorld(true);
  applyTwoBoneArmIK(joints.chest, joints.leftShoulder, joints.leftElbow, joints.leftHand, _lhTargetWorld, 1, lhW, -0.55, poleL);
  applyTwoBoneArmIK(joints.chest, joints.rightShoulder, joints.rightElbow, joints.rightHand, _rhTargetWorld, -1, rhW, -0.55, poleR);
}

function arcOutLadderVec(v: THREE.Vector3, outX: number, outZ: number, w: number, scale: number): void {
  const s = Math.sin(w * Math.PI) * scale;
  v.x += outX * s;
  v.z += outZ * s;
}

function lerpRailTarget(
  v: THREE.Vector3,
  rungX: number,
  rungZ: number,
  outX: number,
  outZ: number,
  leftX: number,
  leftZ: number,
  railHalfWidth: number,
  railGripY: number,
  railBlendOut: number,
  latSign: number
): void {
  v.y = THREE.MathUtils.lerp(v.y, railGripY, railBlendOut);
  v.x = THREE.MathUtils.lerp(v.x, rungX + outX * 0.04 + leftX * railHalfWidth * latSign, railBlendOut);
  v.z = THREE.MathUtils.lerp(v.z, rungZ + outZ * 0.04 + leftZ * railHalfWidth * latSign, railBlendOut);
}

export function applyLadderLimbIK(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  input: AnimPoseInput
): boolean {
  const { state, ladder, playerWorldY } = input;
  if (!(state === 'LADDER_CLIMB' && ladder && ladder.rungYs.length >= 2 && ladder.exitProgress <= 0)) {
    return false;
  }

  joints.root.updateMatrixWorld(true);
  const rungYs = ladder.rungYs;
  const stepSpacing = 0.34;
  const u = Math.max(0, (playerWorldY - ladder.baseY) / stepSpacing);

  // Side tangent vector along ladder width (character's left = +X relative to facing direction)
  const inX = -ladder.outX;
  const inZ = -ladder.outZ;
  const leftX = inZ;
  const leftZ = -inX;

  const cycleFloat = u * 0.5;
  const basePair = Math.floor(cycleFloat);
  const phaseA = cycleFloat - basePair; // 0..1 for Left Foot & Right Hand
  const cycleFloatB = cycleFloat + 0.5;
  const basePairB = Math.floor(cycleFloatB);
  const phaseB = cycleFloatB - basePairB; // 0..1 for Right Foot & Left Hand

  const { rungX, rungZ, outX, outZ, topY, railHalfWidth } = ladder;

  computeFootRungWorld(_lTargetWorld, rungX, rungZ, outX, outZ, leftX, leftZ, rungYs, basePair, phaseA, 1, 1);
  computeFootRungWorld(_rTargetWorld, rungX, rungZ, outX, outZ, leftX, leftZ, rungYs, basePairB, phaseB, -1, 0);
  computeHandRungWorld(_lhTargetWorld, rungX, rungZ, outX, outZ, leftX, leftZ, rungYs, topY, railHalfWidth, basePairB, phaseB, 1, 0);
  computeHandRungWorld(_rhTargetWorld, rungX, rungZ, outX, outZ, leftX, leftZ, rungYs, topY, railHalfWidth, basePair, phaseA, -1, 1);

  const mountW = ladder.mountBlend ?? 1.0;
  const catchP = ladder.airCatchProgress;

  if (catchP !== undefined) {
    const p = THREE.MathUtils.clamp(catchP, 0, 1);
    const side = ladder.airCatchSide ?? 1;
    const leadIsLeft = side === 1;
    const lastRungY = rungYs[rungYs.length - 1];
    const maxRailY = topY + 0.68;

    // Anchor catch hands & feet to the settled end rungs so they never jump rungs during arrest sag
    const endU = Math.max(0, ((ladder.airCatchEndY ?? playerWorldY) - ladder.baseY) / stepSpacing);
    const endCycleA = endU * 0.5;
    const endBaseA = Math.floor(endCycleA);
    const endPhaseA = endCycleA - endBaseA;
    const endCycleB = endCycleA + 0.5;
    const endBaseB = Math.floor(endCycleB);
    const endPhaseB = endCycleB - endBaseB;

    computeFootRungWorld(_lTargetWorld, rungX, rungZ, outX, outZ, leftX, leftZ, rungYs, endBaseA, endPhaseA, 1, 1);
    computeFootRungWorld(_rTargetWorld, rungX, rungZ, outX, outZ, leftX, leftZ, rungYs, endBaseB, endPhaseB, -1, 0);
    computeHandRungWorld(_lhTargetWorld, rungX, rungZ, outX, outZ, leftX, leftZ, rungYs, topY, railHalfWidth, endBaseB, endPhaseB, 1, 0);
    computeHandRungWorld(_rhTargetWorld, rungX, rungZ, outX, outZ, leftX, leftZ, rungYs, topY, railHalfWidth, endBaseA, endPhaseA, -1, 1);

    const settledLeadHand = leadIsLeft ? _lhTargetWorld : _rhTargetWorld;
    const settledTrailHand = leadIsLeft ? _rhTargetWorld : _lhTargetWorld;

    const catchHighY = Math.min(maxRailY, settledLeadHand.y + 0.34);
    const catchHighRail = catchHighY > lastRungY + 0.02 ? 1 : 0;
    const catchHighLat =
      (leadIsLeft ? 1 : -1) * THREE.MathUtils.lerp(0.165, railHalfWidth, catchHighRail);
    const catchShockDip = Math.sin(THREE.MathUtils.clamp(p / 0.18, 0, 1) * Math.PI) * 0.022;
    _catchLeadHand.set(
      rungX + outX * 0.02 + leftX * catchHighLat,
      catchHighY - catchShockDip,
      rungZ + outZ * 0.02 + leftZ * catchHighLat
    );

    const catchLowY = Math.min(maxRailY, Math.max(rungYs[0], settledTrailHand.y));
    const catchLowRail = catchLowY > lastRungY + 0.02 ? 1 : 0;
    const catchLowLat =
      (leadIsLeft ? -1 : 1) * THREE.MathUtils.lerp(0.165, railHalfWidth, catchLowRail);

    let trailOut = 0.02;
    let trailY = catchLowY;
    let trailLatOff = 0;
    if (p < 0.14) {
      const sweepT = THREE.MathUtils.smoothstep(p, 0, 0.14);
      trailOut = THREE.MathUtils.lerp(0.32, 0.24, sweepT);
      trailY = THREE.MathUtils.lerp(catchLowY - 0.36, catchLowY - 0.22, sweepT);
      trailLatOff = -side * 0.14 * (1 - sweepT * 0.2);
    } else if (p < 0.36) {
      const reachT = THREE.MathUtils.smoothstep(p, 0.14, 0.36);
      const arcOut = Math.sin(reachT * Math.PI) * 0.10;
      trailOut = THREE.MathUtils.lerp(0.24, 0.02, reachT) + arcOut;
      trailY = THREE.MathUtils.lerp(catchLowY - 0.22, catchLowY, reachT);
      trailLatOff = -side * 0.11 * (1 - reachT);
    }

    _catchTrailHand.set(
      rungX + outX * trailOut + leftX * (catchLowLat + trailLatOff),
      trailY,
      rungZ + outZ * trailOut + leftZ * (catchLowLat + trailLatOff)
    );

    const leadRegrabT = THREE.MathUtils.smoothstep(p, 0.64, 0.92);
    const trailRegrabT = THREE.MathUtils.smoothstep(p, 0.72, 0.98);
    _catchLeadHand.lerp(settledLeadHand, leadRegrabT);
    _catchLeadHand.x += outX * Math.sin(leadRegrabT * Math.PI) * 0.09;
    _catchLeadHand.z += outZ * Math.sin(leadRegrabT * Math.PI) * 0.09;
    _catchTrailHand.lerp(settledTrailHand, trailRegrabT);
    _catchTrailHand.x += outX * Math.sin(trailRegrabT * Math.PI) * 0.06;
    _catchTrailHand.z += outZ * Math.sin(trailRegrabT * Math.PI) * 0.06;

    if (leadIsLeft) {
      _lhTargetWorld.copy(_catchLeadHand);
      _rhTargetWorld.copy(_catchTrailHand);
    } else {
      _rhTargetWorld.copy(_catchLeadHand);
      _lhTargetWorld.copy(_catchTrailHand);
    }

    const leadFootT = THREE.MathUtils.smoothstep(p, 0.40, 0.62);
    const trailFootT = THREE.MathUtils.smoothstep(p, 0.52, 0.74);
    const lFootT = leadIsLeft ? leadFootT : trailFootT;
    const rFootT = leadIsLeft ? trailFootT : leadFootT;

    _lTargetWorld.x += outX * Math.sin(lFootT * Math.PI) * 0.16;
    _lTargetWorld.z += outZ * Math.sin(lFootT * Math.PI) * 0.16;
    _rTargetWorld.x += outX * Math.sin(rFootT * Math.PI) * 0.16;
    _rTargetWorld.z += outZ * Math.sin(rFootT * Math.PI) * 0.16;

    const leadHandW = THREE.MathUtils.lerp(0.62, 0.99, THREE.MathUtils.smoothstep(p, 0.0, 0.08));
    const trailHandW = p < 0.12 ? 0.08 : THREE.MathUtils.lerp(0.08, 0.98, THREE.MathUtils.smoothstep(p, 0.12, 0.36));
    applyLadderLimbs(
      joints,
      0.96 * lFootT,
      0.96 * rFootT,
      -0.08,
      leadIsLeft ? leadHandW : trailHandW,
      leadIsLeft ? trailHandW : leadHandW,
      _catchArmPoleL,
      _catchArmPoleR
    );
    return true;
  }

  let lhMountW = 0.96;
  let rhMountW = 0.96;
  let lfMountW = 0.96;
  let rfMountW = 0.96;
  if (mountW < 0.995) {
    if (ladder.isTopMount) {
      const railGripW = THREE.MathUtils.smoothstep(mountW, 0.1, 0.45);
      const railBlendOut = 1 - THREE.MathUtils.smoothstep(mountW, 0.52, 0.96);
      const railGripY = topY + 0.16;
      lerpRailTarget(_lhTargetWorld, rungX, rungZ, outX, outZ, leftX, leftZ, railHalfWidth, railGripY, railBlendOut, 1);
      lerpRailTarget(_rhTargetWorld, rungX, rungZ, outX, outZ, leftX, leftZ, railHalfWidth, railGripY, railBlendOut, -1);
      lhMountW = 0.96 * railGripW;
      rhMountW = 0.96 * railGripW;
      lfMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.36, 0.85);
      rfMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.48, 0.96);
      arcOutLadderVec(_lTargetWorld, outX, outZ, lfMountW, 0.12);
      arcOutLadderVec(_rTargetWorld, outX, outZ, rfMountW, 0.12);
    } else {
      lhMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.0, 0.52);
      rhMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.16, 0.72);
      lfMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.14, 0.74);
      rfMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.42, 0.96);
      arcOutLadderVec(_lTargetWorld, outX, outZ, lfMountW, 0.11);
      arcOutLadderVec(_rTargetWorld, outX, outZ, rfMountW, 0.11);
    }
  }

  const sb = anim.ladderSlideBlend;
  if (sb > 0.005) {
    const maxSlideHandY = topY + 0.65;
    const minSlideHandY = rungYs[0] + 0.28;
    const footRailLat = railHalfWidth + 0.035;
    _slideLHand.set(rungX + outX * 0.025 + leftX * railHalfWidth, THREE.MathUtils.clamp(playerWorldY + 1.37, minSlideHandY, maxSlideHandY), rungZ + outZ * 0.025 + leftZ * railHalfWidth);
    _slideRHand.set(rungX + outX * 0.025 - leftX * railHalfWidth, THREE.MathUtils.clamp(playerWorldY + 1.43, minSlideHandY, maxSlideHandY), rungZ + outZ * 0.025 - leftZ * railHalfWidth);
    _slideLFoot.set(rungX + outX * 0.14 + leftX * footRailLat, Math.max(ladder.baseY + FOOT_SOLE_HEIGHT, playerWorldY + 0.24), rungZ + outZ * 0.14 + leftZ * footRailLat);
    _slideRFoot.set(rungX + outX * 0.14 - leftX * footRailLat, Math.max(ladder.baseY + FOOT_SOLE_HEIGHT, playerWorldY + 0.20), rungZ + outZ * 0.14 - leftZ * footRailLat);
    _lhTargetWorld.lerp(_slideLHand, sb);
    _rhTargetWorld.lerp(_slideRHand, sb);
    _lTargetWorld.lerp(_slideLFoot, sb);
    _rTargetWorld.lerp(_slideRFoot, sb);
  }

  applyLadderLimbs(joints, lfMountW, rfMountW, THREE.MathUtils.lerp(-0.08, 0.26, sb), lhMountW, rhMountW);
  return true;
}
