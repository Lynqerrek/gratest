import * as THREE from 'three';
import { PlayerJoints } from '../playerModel';
import { applyTwoBoneArmIK, applyTwoBoneLegIK } from './ikSolvers';
import {
  _lTargetWorld,
  _lhTargetWorld,
  _rTargetWorld,
  _rhTargetWorld,
  AnimFrameContext,
  AnimPoseInput,
  AnimRuntimeState,
  FOOT_SOLE_HEIGHT,
  TARGET,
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

export function evaluateLadderStatePose(
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  ctx: AnimFrameContext
): void {
  const { playerWorldY, ladder } = input;
  const { latFlare } = ctx;

  const rungPhase = ladder ? (playerWorldY - ladder.baseY) / 0.34 : 0;
  const sway = Math.sin(rungPhase * Math.PI);
  const exitP = ladder ? ladder.exitProgress : 0;
  const catchP = ladder?.airCatchProgress;

  if (exitP > 0) {
    const s1 = THREE.MathUtils.smoothstep(exitP, 0, 0.55);
    const s2 = THREE.MathUtils.smoothstep(exitP, 0.45, 1.0);
    TARGET.pelvisY = -0.08 * Math.sin(exitP * Math.PI);
    TARGET.spinePitch = 0.28 * (1 - s2);
    TARGET.chestPitch = 0.08 * (1 - s2);
    TARGET.headPitch = -0.15 * (1 - s2);
    TARGET.lHipX = -0.85 * Math.sin(s1 * Math.PI);
    TARGET.lKneeX = 1.25 * Math.sin(s1 * Math.PI) + 0.08;
    TARGET.rHipX = -0.65 * Math.sin(s2 * Math.PI);
    TARGET.rKneeX = 0.95 * Math.sin(s2 * Math.PI) + 0.08;
    TARGET.lShoulderX = -0.55 * (1 - s2);
    TARGET.rShoulderX = -0.55 * (1 - s2);
    ctx.blendLambda = 24;
  } else if (catchP !== undefined) {
    const p = THREE.MathUtils.clamp(catchP, 0, 1);
    const side = ladder?.airCatchSide ?? 1;
    const sev = ladder?.airCatchSeverity ?? 0.72;
    const leadIsLeft = side === 1;

    // 1) 0.00-0.20: Heavy one-hand arrest & body twist -> 2) 0.18-0.46: Counterbalance swing & trailing-hand rung slap -> 3) 0.42-0.78: Knee tuck & staggered foot plant -> 4) 0.68-1.0: Hoist into climb stance
    const impactWhip = Math.sin(THREE.MathUtils.clamp(p / 0.22, 0, 1) * Math.PI);
    const oneArmTwist =
      THREE.MathUtils.smoothstep(p, 0.0, 0.10) * (1 - THREE.MathUtils.smoothstep(p, 0.26, 0.46));
    const slapRebound = Math.sin(THREE.MathUtils.clamp((p - 0.30) / 0.16, 0, 1) * Math.PI);
    const tuckSwing = THREE.MathUtils.smoothstep(p, 0.16, 0.44) * (1 - THREE.MathUtils.smoothstep(p, 0.58, 0.84));
    const settleClimb = THREE.MathUtils.smoothstep(p, 0.68, 1.0);
    const hangHold =
      THREE.MathUtils.smoothstep(p, 0.02, 0.12) * (1 - settleClimb);

    TARGET.pelvisX = THREE.MathUtils.lerp(
      side * 0.032 * oneArmTwist,
      0,
      settleClimb
    );
    TARGET.pelvisY =
      THREE.MathUtils.lerp(-0.14 - sev * 0.05, -0.04, settleClimb) *
        (0.45 + 0.55 * hangHold + 0.55 * settleClimb) -
      slapRebound * 0.024;
    TARGET.pelvisPitch = 0.22 * impactWhip - 0.22 * tuckSwing;
    TARGET.pelvisRoll =
      side * (0.18 + sev * 0.06) * oneArmTwist +
      sway * 0.045 * settleClimb;
    TARGET.pelvisYaw =
      -side * (0.36 + sev * 0.10) * oneArmTwist -
      sway * 0.06 * settleClimb;

    TARGET.spinePitch = THREE.MathUtils.lerp(
      -0.22 * impactWhip + 0.28 * tuckSwing + slapRebound * 0.08,
      0.09,
      settleClimb
    );
    TARGET.chestPitch = THREE.MathUtils.lerp(0.18 * impactWhip + slapRebound * 0.06, 0.05, settleClimb);
    TARGET.chestYaw = side * 0.34 * oneArmTwist + sway * 0.08 * settleClimb;
    TARGET.chestRoll = -side * 0.15 * oneArmTwist;
    TARGET.headPitch = THREE.MathUtils.lerp(-0.56 - slapRebound * 0.08, -0.24, settleClimb);
    TARGET.headYaw = side * 0.22 * oneArmTwist;

    // Lead arm takes weight overhead; trailing arm sweeps wide for balance then whips up cleanly to grab
    const freeArmSweep = 1 - THREE.MathUtils.smoothstep(p, 0.10, 0.36);
    const leadShX = -2.62;
    const leadShZ = side * (latFlare + 0.05);
    const leadElbX = -0.18 - 0.18 * settleClimb;

    const trailShX = THREE.MathUtils.lerp(
      -2.42,
      -0.72 + 0.32 * impactWhip,
      freeArmSweep
    );
    const trailShZ = -side * (latFlare + 0.10 + 0.52 * freeArmSweep);
    const trailElbX = THREE.MathUtils.lerp(-0.26, -0.78, freeArmSweep);

    TARGET.lShoulderX = leadIsLeft ? leadShX : trailShX;
    TARGET.lShoulderZ = leadIsLeft ? leadShZ : trailShZ;
    TARGET.lElbowX = leadIsLeft ? leadElbX : trailElbX;
    TARGET.rShoulderX = leadIsLeft ? trailShX : leadShX;
    TARGET.rShoulderZ = leadIsLeft ? trailShZ : leadShZ;
    TARGET.rElbowX = leadIsLeft ? trailElbX : leadElbX;

    // One natural pendulum leg arc: momentum trails behind -> knees tuck up cleanly -> staggered step onto rungs
    const legTrail = Math.sin(THREE.MathUtils.clamp(p / 0.22, 0, 1) * Math.PI);
    const leadTuck = THREE.MathUtils.smoothstep(p, 0.14, 0.44) * (1 - settleClimb);
    const trailTuck = THREE.MathUtils.smoothstep(p, 0.22, 0.52) * (1 - settleClimb);

    const leadHipDangle = 0.38 * legTrail - 0.52 * leadTuck - 0.32 * settleClimb;
    const trailHipDangle = 0.24 * legTrail - 0.36 * trailTuck - 0.24 * settleClimb;
    const leadKneeDangle = 0.28 + 0.92 * leadTuck + slapRebound * 0.12;
    const trailKneeDangle = 0.20 + 0.74 * trailTuck + slapRebound * 0.10;

    TARGET.lHipX = leadIsLeft ? leadHipDangle : trailHipDangle;
    TARGET.lHipZ = 0.07 * hangHold;
    TARGET.lKneeX = leadIsLeft ? leadKneeDangle : trailKneeDangle;
    TARGET.lFootX = 0.36 * hangHold;

    TARGET.rHipX = leadIsLeft ? trailHipDangle : leadHipDangle;
    TARGET.rHipZ = -0.07 * hangHold;
    TARGET.rKneeX = leadIsLeft ? trailKneeDangle : leadKneeDangle;
    TARGET.rFootX = 0.36 * hangHold;

    ctx.blendLambda = 26;
  } else if (ladder && (ladder.mountBlend ?? 1) < 0.995) {
    const m = THREE.MathUtils.clamp(ladder.mountBlend ?? 1, 0, 1);
    const arc = Math.sin(m * Math.PI);
    if (ladder.isTopMount) {
      TARGET.pelvisY = -0.04 - 0.2 * arc;
      TARGET.pelvisRoll = sway * 0.045 * m;
      TARGET.spinePitch = 0.34 * arc + 0.09 * m;
      TARGET.chestPitch = 0.12 * arc + 0.05 * m;
      TARGET.headPitch = 0.24 * arc - 0.24 * m;
      TARGET.lHipX = -0.68 * arc;
      TARGET.lKneeX = 1.12 * arc;
      TARGET.rHipX = -0.52 * arc;
      TARGET.rKneeX = 0.92 * arc;
      TARGET.lShoulderX = -1.25 * m;
      TARGET.rShoulderX = -1.25 * m;
    } else {
      TARGET.pelvisY = -0.04 - 0.06 * arc;
      TARGET.pelvisRoll = sway * 0.045 * m;
      TARGET.pelvisYaw = -0.1 * arc - sway * 0.06 * m;
      TARGET.spinePitch = 0.18 * arc + 0.09 * m;
      TARGET.chestPitch = 0.05;
      TARGET.chestYaw = 0.12 * arc + sway * 0.08 * m;
      TARGET.headPitch = -0.26 * Math.min(1, m * 1.4);
      TARGET.lShoulderX = -1.35 * m;
      TARGET.rShoulderX = -1.05 * m;
    }
    ctx.blendLambda = 24;
  } else {
    const sb = anim.ladderSlideBlend;
    TARGET.pelvisY = THREE.MathUtils.lerp(-0.04, -0.09, sb);
    TARGET.pelvisRoll = sway * 0.045 * (1 - sb);
    TARGET.pelvisYaw = -sway * 0.06 * (1 - sb);
    TARGET.spinePitch = THREE.MathUtils.lerp(0.09, -0.08, sb);
    TARGET.chestPitch = THREE.MathUtils.lerp(0.05, 0.09, sb);
    TARGET.chestYaw = sway * 0.08 * (1 - sb);
    TARGET.headPitch = THREE.MathUtils.lerp(-0.24, 0.22, sb);
    ctx.blendLambda = 24;
  }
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

  const computeFootRungWorld = (
    out: THREE.Vector3,
    pairIdx: number,
    phase: number,
    sideSign: 1 | -1,
    evenOffset: number
  ) => {
    const rIdx0 = clampRungIndex(rungYs, pairIdx * 2 + evenOffset);
    const rIdx1 = clampRungIndex(rungYs, (pairIdx + 1) * 2 + evenOffset);
    const moveT = phase < 0.52 ? 0 : THREE.MathUtils.smoothstep((phase - 0.52) / 0.48, 0, 1);
    const liftArc = Math.sin(moveT * Math.PI);
    const y = THREE.MathUtils.lerp(rungYs[rIdx0], rungYs[rIdx1], moveT) + FOOT_SOLE_HEIGHT - 0.015;
    const pushOut = 0.045 + liftArc * 0.13;
    const lat = sideSign * 0.115;
    out.set(
      ladder.rungX + ladder.outX * pushOut + leftX * lat,
      y,
      ladder.rungZ + ladder.outZ * pushOut + leftZ * lat
    );
  };

  const computeHandRungWorld = (
    out: THREE.Vector3,
    pairIdx: number,
    phase: number,
    sideSign: 1 | -1,
    evenOffset: number
  ) => {
    const idx0 = pairIdx * 2 + evenOffset + 3;
    const idx1 = (pairIdx + 1) * 2 + evenOffset + 3;
    const lastRungIdx = rungYs.length - 1;
    const lastRungY = rungYs[lastRungIdx];
    const maxRailY = ladder.topY + 0.68;

    const getGripY = (idx: number) => {
      if (idx <= 0) return rungYs[0];
      if (idx <= lastRungIdx) return rungYs[idx];
      return Math.min(maxRailY, lastRungY + (idx - lastRungIdx) * 0.34);
    };
    const onRail0 = idx0 > lastRungIdx ? 1 : 0;
    const onRail1 = idx1 > lastRungIdx ? 1 : 0;

    const moveT = phase < 0.52 ? 0 : THREE.MathUtils.smoothstep((phase - 0.52) / 0.48, 0, 1);
    const arcOut = Math.sin(moveT * Math.PI);
    const y = THREE.MathUtils.lerp(getGripY(idx0), getGripY(idx1), moveT) + 0.015;
    const railBlend = THREE.MathUtils.lerp(onRail0, onRail1, moveT);
    const pushOut = 0.02 + arcOut * 0.12;
    const lat = sideSign * THREE.MathUtils.lerp(0.165, ladder.railHalfWidth, railBlend);
    out.set(
      ladder.rungX + ladder.outX * pushOut + leftX * lat,
      y,
      ladder.rungZ + ladder.outZ * pushOut + leftZ * lat
    );
  };

  computeFootRungWorld(_lTargetWorld, basePair, phaseA, 1, 1);
  computeFootRungWorld(_rTargetWorld, basePairB, phaseB, -1, 0);
  computeHandRungWorld(_lhTargetWorld, basePairB, phaseB, 1, 0);
  computeHandRungWorld(_rhTargetWorld, basePair, phaseA, -1, 1);

  const applyLadderLimbs = (
    lfW: number,
    rfW: number,
    footPitch: number,
    lhW: number,
    rhW: number,
    poleL?: THREE.Vector3,
    poleR?: THREE.Vector3
  ) => {
    applyTwoBoneLegIK(joints.root, joints.pelvis, joints.leftHip, joints.leftKnee, joints.leftFoot, _lTargetWorld, 1, lfW, 0.9 * (lfW / 0.96), footPitch, 0, false);
    applyTwoBoneLegIK(joints.root, joints.pelvis, joints.rightHip, joints.rightKnee, joints.rightFoot, _rTargetWorld, -1, rfW, 0.9 * (rfW / 0.96), footPitch, 0, false);
    joints.root.updateMatrixWorld(true);
    applyTwoBoneArmIK(joints.chest, joints.leftShoulder, joints.leftElbow, joints.leftHand, _lhTargetWorld, 1, lhW, -0.55, poleL);
    applyTwoBoneArmIK(joints.chest, joints.rightShoulder, joints.rightElbow, joints.rightHand, _rhTargetWorld, -1, rhW, -0.55, poleR);
  };

  const mountW = ladder.mountBlend ?? 1.0;
  const catchP = ladder.airCatchProgress;

  if (catchP !== undefined) {
    const p = THREE.MathUtils.clamp(catchP, 0, 1);
    const side = ladder.airCatchSide ?? 1;
    const leadIsLeft = side === 1;
    const lastRungY = rungYs[rungYs.length - 1];
    const maxRailY = ladder.topY + 0.68;

    // Anchor catch hands & feet to the settled end rungs so they never jump rungs during arrest sag
    const endU = Math.max(0, ((ladder.airCatchEndY ?? playerWorldY) - ladder.baseY) / stepSpacing);
    const endCycleA = endU * 0.5;
    const endBaseA = Math.floor(endCycleA);
    const endPhaseA = endCycleA - endBaseA;
    const endCycleB = endCycleA + 0.5;
    const endBaseB = Math.floor(endCycleB);
    const endPhaseB = endCycleB - endBaseB;

    computeFootRungWorld(_lTargetWorld, endBaseA, endPhaseA, 1, 1);
    computeFootRungWorld(_rTargetWorld, endBaseB, endPhaseB, -1, 0);
    computeHandRungWorld(_lhTargetWorld, endBaseB, endPhaseB, 1, 0);
    computeHandRungWorld(_rhTargetWorld, endBaseA, endPhaseA, -1, 1);

    const settledLeadHand = leadIsLeft ? _lhTargetWorld : _rhTargetWorld;
    const settledTrailHand = leadIsLeft ? _rhTargetWorld : _lhTargetWorld;

    const catchHighY = Math.min(maxRailY, settledLeadHand.y + 0.34);
    const catchHighRail = catchHighY > lastRungY + 0.02 ? 1 : 0;
    const catchHighLat =
      (leadIsLeft ? 1 : -1) * THREE.MathUtils.lerp(0.165, ladder.railHalfWidth, catchHighRail);
    const catchShockDip = Math.sin(THREE.MathUtils.clamp(p / 0.18, 0, 1) * Math.PI) * 0.022;
    _catchLeadHand.set(
      ladder.rungX + ladder.outX * 0.02 + leftX * catchHighLat,
      catchHighY - catchShockDip,
      ladder.rungZ + ladder.outZ * 0.02 + leftZ * catchHighLat
    );

    const catchLowY = Math.min(maxRailY, Math.max(rungYs[0], settledTrailHand.y));
    const catchLowRail = catchLowY > lastRungY + 0.02 ? 1 : 0;
    const catchLowLat =
      (leadIsLeft ? -1 : 1) * THREE.MathUtils.lerp(0.165, ladder.railHalfWidth, catchLowRail);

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
      ladder.rungX + ladder.outX * trailOut + leftX * (catchLowLat + trailLatOff),
      trailY,
      ladder.rungZ + ladder.outZ * trailOut + leftZ * (catchLowLat + trailLatOff)
    );

    const leadRegrabT = THREE.MathUtils.smoothstep(p, 0.64, 0.92);
    const trailRegrabT = THREE.MathUtils.smoothstep(p, 0.72, 0.98);
    _catchLeadHand.lerp(settledLeadHand, leadRegrabT);
    _catchLeadHand.x += ladder.outX * Math.sin(leadRegrabT * Math.PI) * 0.09;
    _catchLeadHand.z += ladder.outZ * Math.sin(leadRegrabT * Math.PI) * 0.09;
    _catchTrailHand.lerp(settledTrailHand, trailRegrabT);
    _catchTrailHand.x += ladder.outX * Math.sin(trailRegrabT * Math.PI) * 0.06;
    _catchTrailHand.z += ladder.outZ * Math.sin(trailRegrabT * Math.PI) * 0.06;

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

    _lTargetWorld.x += ladder.outX * Math.sin(lFootT * Math.PI) * 0.16;
    _lTargetWorld.z += ladder.outZ * Math.sin(lFootT * Math.PI) * 0.16;
    _rTargetWorld.x += ladder.outX * Math.sin(rFootT * Math.PI) * 0.16;
    _rTargetWorld.z += ladder.outZ * Math.sin(rFootT * Math.PI) * 0.16;

    const leadHandW = THREE.MathUtils.lerp(0.62, 0.99, THREE.MathUtils.smoothstep(p, 0.0, 0.08));
    const trailHandW = p < 0.12 ? 0.08 : THREE.MathUtils.lerp(0.08, 0.98, THREE.MathUtils.smoothstep(p, 0.12, 0.36));
    applyLadderLimbs(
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
    const arcOut = (v: THREE.Vector3, w: number, scale: number) => {
      v.x += ladder.outX * Math.sin(w * Math.PI) * scale;
      v.z += ladder.outZ * Math.sin(w * Math.PI) * scale;
    };
    if (ladder.isTopMount) {
      const railGripW = THREE.MathUtils.smoothstep(mountW, 0.1, 0.45);
      const railBlendOut = 1 - THREE.MathUtils.smoothstep(mountW, 0.52, 0.96);
      const railGripY = ladder.topY + 0.16;
      const lerpRail = (v: THREE.Vector3, latSign: number) => {
        v.y = THREE.MathUtils.lerp(v.y, railGripY, railBlendOut);
        v.x = THREE.MathUtils.lerp(v.x, ladder.rungX + ladder.outX * 0.04 + leftX * ladder.railHalfWidth * latSign, railBlendOut);
        v.z = THREE.MathUtils.lerp(v.z, ladder.rungZ + ladder.outZ * 0.04 + leftZ * ladder.railHalfWidth * latSign, railBlendOut);
      };
      lerpRail(_lhTargetWorld, 1);
      lerpRail(_rhTargetWorld, -1);
      lhMountW = 0.96 * railGripW;
      rhMountW = 0.96 * railGripW;
      lfMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.36, 0.85);
      rfMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.48, 0.96);
      arcOut(_lTargetWorld, lfMountW, 0.12);
      arcOut(_rTargetWorld, rfMountW, 0.12);
    } else {
      lhMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.0, 0.52);
      rhMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.16, 0.72);
      lfMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.14, 0.74);
      rfMountW = 0.96 * THREE.MathUtils.smoothstep(mountW, 0.42, 0.96);
      arcOut(_lTargetWorld, lfMountW, 0.11);
      arcOut(_rTargetWorld, rfMountW, 0.11);
    }
  }

  const sb = anim.ladderSlideBlend;
  if (sb > 0.005) {
    const maxSlideHandY = ladder.topY + 0.65;
    const minSlideHandY = rungYs[0] + 0.28;
    const footRailLat = ladder.railHalfWidth + 0.035;
    _slideLHand.set(ladder.rungX + ladder.outX * 0.025 + leftX * ladder.railHalfWidth, THREE.MathUtils.clamp(playerWorldY + 1.37, minSlideHandY, maxSlideHandY), ladder.rungZ + ladder.outZ * 0.025 + leftZ * ladder.railHalfWidth);
    _slideRHand.set(ladder.rungX + ladder.outX * 0.025 - leftX * ladder.railHalfWidth, THREE.MathUtils.clamp(playerWorldY + 1.43, minSlideHandY, maxSlideHandY), ladder.rungZ + ladder.outZ * 0.025 - leftZ * ladder.railHalfWidth);
    _slideLFoot.set(ladder.rungX + ladder.outX * 0.14 + leftX * footRailLat, Math.max(ladder.baseY + FOOT_SOLE_HEIGHT, playerWorldY + 0.24), ladder.rungZ + ladder.outZ * 0.14 + leftZ * footRailLat);
    _slideRFoot.set(ladder.rungX + ladder.outX * 0.14 - leftX * footRailLat, Math.max(ladder.baseY + FOOT_SOLE_HEIGHT, playerWorldY + 0.20), ladder.rungZ + ladder.outZ * 0.14 - leftZ * footRailLat);
    _lhTargetWorld.lerp(_slideLHand, sb);
    _rhTargetWorld.lerp(_slideRHand, sb);
    _lTargetWorld.lerp(_slideLFoot, sb);
    _rTargetWorld.lerp(_slideRFoot, sb);
  }

  applyLadderLimbs(lfMountW, rfMountW, THREE.MathUtils.lerp(-0.08, 0.26, sb), lhMountW, rhMountW);
  return true;
}
