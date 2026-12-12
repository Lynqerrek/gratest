import * as THREE from 'three';
import type { AnimFrameContext, AnimPoseInput, AnimRuntimeState } from '../animation/types';
import {
  computeFootKineticStep,
  FootKineticParams,
  FootKineticSample,
} from '../locomotion/footKinetics';
import type { PlayerJoints } from '../playerModel';
import { applyGroundedKickLegIK } from './combatLimbIk';
import {
  applyTwoBoneLegIK,
  getRequiredAnkleClearance,
  sampleStairAwareFootprint,
} from './ikSolvers';
import {
  _fwdVec,
  _lFootWorld,
  _lHipWorld,
  _lTargetWorld,
  _rFootWorld,
  _rHipWorld,
  _rTargetWorld,
  _sideVec,
  _travelDirWorld,
  CombatFrameContext,
  FOOT_SOLE_HEIGHT,
  FootprintSampleResult,
  KickLegIkOverrides,
  SHIN_LEN,
  THIGH_LEN,
} from './types';

type SurfaceHeightSampler = (x: number, z: number, refY: number, supportRadius?: number) => number;
type FootClearanceResolver = (
  rootX: number,
  rootZ: number,
  footFloorY: number,
  radius: number,
  target: THREE.Vector3,
  outNormalXZ?: THREE.Vector2
) => boolean;

const _flatFloorSampler: SurfaceHeightSampler = (_x, _z, refY, _r) => refY;
const _kineticParamsTmp: FootKineticParams = {
  gaitPhase: 0,
  sideSign: 1,
  moveFwd: 0,
  moveLeft: 0,
  amplitude: 1,
  crouching: false,
  strideFwd: 0.305,
  strideBack: 0.265,
  strideSide: 0.185,
  stanceHalfWidth: 0.104,
  swingHeight: 0.155,
  stairSlope: 0,
  dutyStance: 0.56,
  runMix: 0,
};
const _lKinetic: FootKineticSample = {
  localX: 0,
  localZ: 0,
  liftY: 0,
  footPitch: 0,
  footYaw: 0,
  stanceWeight: 1,
  swingProgress: 0,
};
const _rKinetic: FootKineticSample = {
  localX: 0,
  localZ: 0,
  liftY: 0,
  footPitch: 0,
  footYaw: 0,
  stanceWeight: 1,
  swingProgress: 0,
};
const _footWallNormL = new THREE.Vector2();
const _footWallNormR = new THREE.Vector2();
const _footprintResultL: FootprintSampleResult = {
  surfaceY: 0,
  hardFloorY: 0,
  nudgeFwd: 0,
  supported: true,
  rawFloorY: 0,
};
const _footprintResultR: FootprintSampleResult = {
  surfaceY: 0,
  hardFloorY: 0,
  nudgeFwd: 0,
  supported: true,
  rawFloorY: 0,
};
const _envOut = { surfY: 0, extraArc: 0 };

const _kickOverrides: KickLegIkOverrides = {
  lPitchFinal: 0,
  lYawFinal: 0,
  lLevelFinal: 0,
  lBlendFinal: 0,
  lClampHip: true,
  lPoleLocalOverride: null,
  lFootShinBlend: 0,
  lFootShinPitch: 0,
  rPitchFinal: 0,
  rYawFinal: 0,
  rLevelFinal: 0,
  rBlendFinal: 0,
  rClampHip: true,
  rPoleLocalOverride: null,
  rFootShinBlend: 0,
  rFootShinPitch: 0,
};

function solvePinnedFootXZ(
  anim: AnimRuntimeState,
  rx: number,
  rz: number,
  approxHipY: number,
  approxFootBaseY: number,
  comfortLeg: number,
  kineticGaitWeight: number,
  sideSign: 1 | -1,
  kinX: number,
  kinZ: number,
  swingProg: number,
  liftY: number,
  footWorld: THREE.Vector3,
  outTarget: THREE.Vector3
): void {
  const isL = sideSign === 1;
  const pinX = isL ? anim.lWorldPinX : anim.rWorldPinX;
  const pinZ = isL ? anim.lWorldPinZ : anim.rWorldPinZ;
  const pinValid = isL ? anim.lPinValid : anim.rPinValid;
  const swingOrigX = isL ? anim.lSwingOriginX : anim.rSwingOriginX;
  const swingOrigZ = isL ? anim.lSwingOriginZ : anim.rSwingOriginZ;
  const wasSwinging = isL ? anim.lWasSwinging : anim.rWasSwinging;

  const hipX = rx + _sideVec.x * (sideSign * 0.096);
  const hipZ = rz + _sideVec.z * (sideSign * 0.096);
  const dy = Math.max(0.22, approxHipY - (approxFootBaseY + liftY));
  const maxReachXZ = Math.sqrt(Math.max(0.08, comfortLeg * comfortLeg - dy * dy));

  let outX: number;
  let outZ: number;
  let nPinX = pinX;
  let nPinZ = pinZ;
  let nPinValid = pinValid;
  let nOrigX = swingOrigX;
  let nOrigZ = swingOrigZ;
  let nWasSwinging = wasSwinging;

  if (swingProg <= 0.015) {
    nPinX = pinValid && !wasSwinging ? pinX : kinX;
    nPinZ = pinValid && !wasSwinging ? pinZ : kinZ;
    const dx = nPinX - hipX;
    const dz = nPinZ - hipZ;
    const dXZ = Math.hypot(dx, dz);
    if (dXZ > maxReachXZ && dXZ > 1e-4) {
      const s = maxReachXZ / dXZ;
      nPinX = hipX + dx * s;
      nPinZ = hipZ + dz * s;
    }
    outX = nPinX;
    outZ = nPinZ;
    nPinValid = true;
    nOrigX = nPinX;
    nOrigZ = nPinZ;
    nWasSwinging = false;
  } else {
    nOrigX = wasSwinging ? swingOrigX : pinValid ? pinX : kinX;
    nOrigZ = wasSwinging ? swingOrigZ : pinValid ? pinZ : kinZ;
    const odx = nOrigX - rx;
    const odz = nOrigZ - rz;
    const oDist = Math.hypot(odx, odz);
    if (oDist > 0.65 && oDist > 1e-4) {
      nOrigX = rx + (odx / oDist) * 0.65;
      nOrigZ = rz + (odz / oDist) * 0.65;
    }
    const swingT = THREE.MathUtils.smoothstep(swingProg, 0, 1);
    outX = THREE.MathUtils.lerp(nOrigX, kinX, swingT);
    outZ = THREE.MathUtils.lerp(nOrigZ, kinZ, swingT);
    nWasSwinging = true;
  }

  if (isL) {
    anim.lWorldPinX = nPinX;
    anim.lWorldPinZ = nPinZ;
    anim.lPinValid = nPinValid;
    anim.lSwingOriginX = nOrigX;
    anim.lSwingOriginZ = nOrigZ;
    anim.lWasSwinging = nWasSwinging;
  } else {
    anim.rWorldPinX = nPinX;
    anim.rWorldPinZ = nPinZ;
    anim.rPinValid = nPinValid;
    anim.rSwingOriginX = nOrigX;
    anim.rSwingOriginZ = nOrigZ;
    anim.rWasSwinging = nWasSwinging;
  }
  outTarget.set(
    THREE.MathUtils.lerp(footWorld.x, outX, kineticGaitWeight),
    footWorld.y,
    THREE.MathUtils.lerp(footWorld.z, outZ, kineticGaitWeight)
  );
}

function setStandAnchor(
  rx: number,
  rz: number,
  standGuardW: number,
  sideX: number,
  offX: number,
  offZ: number,
  footW: THREE.Vector3,
  out: THREE.Vector3
): void {
  const ax = rx + _sideVec.x * (sideX + offX) + _fwdVec.x * offZ;
  const az = rz + _sideVec.z * (sideX + offX) + _fwdVec.z * offZ;
  out.set(THREE.MathUtils.lerp(footW.x, ax, standGuardW), footW.y, THREE.MathUtils.lerp(footW.z, az, standGuardW));
}

function sampleAndNudgeFootTarget(
  heightSampler: SurfaceHeightSampler,
  resolveFootClearance: FootClearanceResolver | undefined,
  rxRoot: number,
  rzRoot: number,
  sampleRefY: number,
  lowBoundY: number,
  highBoundY: number,
  nudgeW: number,
  target: THREE.Vector3,
  res: FootprintSampleResult,
  wallNorm: THREE.Vector2
): void {
  sampleStairAwareFootprint(heightSampler, target, _fwdVec, _sideVec, sampleRefY, lowBoundY, highBoundY, res);
  if (res.nudgeFwd !== 0) {
    const applyW = res.supported === false ? 0.55 : nudgeW;
    target.x += _fwdVec.x * res.nudgeFwd * applyW;
    target.z += _fwdVec.z * res.nudgeFwd * applyW;
    if (resolveFootClearance) {
      resolveFootClearance(rxRoot, rzRoot, sampleRefY, 0.068, target, wallNorm);
    }
    sampleStairAwareFootprint(heightSampler, target, _fwdVec, _sideVec, sampleRefY, lowBoundY, highBoundY, res);
  }
}

function solveFootStairEnvelope(
  anim: AnimRuntimeState,
  heightSampler: SurfaceHeightSampler,
  rx: number,
  rz: number,
  sampleRefY: number,
  lowBoundY: number,
  highBoundY: number,
  effHalfW: number,
  latStride: number,
  sagStride: number,
  fwdBias: number,
  sideSign: 1 | -1,
  swingProg: number,
  treadSurf: number,
  hardSurf: number,
  footTarget: THREE.Vector3
): void {
  const isL = sideSign === 1;
  const inSwing = isL ? anim.lInSwing : anim.rInSwing;
  let nextInSwing = inSwing;
  let nextSwingStart = isL ? anim.lSwingStartSurfY : anim.rSwingStartSurfY;
  let nextStanceLock = THREE.MathUtils.clamp(isL ? anim.lStanceLockSurfY : anim.rStanceLockSurfY, lowBoundY, highBoundY);
  const isSwinging = swingProg > 0.01;

  if (isSwinging && !inSwing) {
    nextInSwing = true;
    nextSwingStart = THREE.MathUtils.clamp(nextStanceLock, lowBoundY, highBoundY);
  } else if (!isSwinging && inSwing) {
    nextInSwing = false;
    nextStanceLock = treadSurf;
  }

  let surfY = treadSurf;
  let extraArc = 0;

  if (!isSwinging) {
    if (Math.abs(treadSurf - nextStanceLock) <= 0.06) nextStanceLock = treadSurf;
    surfY = Math.max(hardSurf, nextStanceLock);
  } else {
    const lookDist = (1 - swingProg) * 0.07 * Math.min(1.2, anim.smoothSpeed);
    const endLocalX = sideSign * effHalfW + anim.smoothMoveLeft * latStride;
    const endLocalZ = anim.smoothMoveFwd * sagStride + fwdBias;
    const landX = rx + _sideVec.x * endLocalX + _fwdVec.x * endLocalZ + _travelDirWorld.x * lookDist;
    const landZ = rz + _sideVec.z * endLocalX + _fwdVec.z * endLocalZ + _travelDirWorld.z * lookDist;
    const rawLand = heightSampler(landX, landZ, sampleRefY, 0.045);
    const landSurf = rawLand >= lowBoundY && rawLand <= highBoundY ? rawLand : treadSurf;
    const rawLip = heightSampler((footTarget.x + landX) * 0.5, (footTarget.z + landZ) * 0.5, sampleRefY, 0.045);
    const lipSurf = rawLip >= lowBoundY && rawLip <= highBoundY ? rawLip : treadSurf;
    const targetStepY = Math.min(landSurf + 0.14, Math.max(landSurf, lipSurf));
    const stepUpDelta = targetStepY - nextSwingStart;
    const stepDownDelta = nextSwingStart - treadSurf;

    if (stepUpDelta > 0.03) {
      const riseT = THREE.MathUtils.smoothstep(swingProg, 0.12, 0.88);
      const swingEnv = THREE.MathUtils.lerp(THREE.MathUtils.lerp(nextSwingStart, targetStepY, riseT), treadSurf, THREE.MathUtils.smoothstep(swingProg, 0.8, 1.0));
      extraArc = Math.sin(THREE.MathUtils.smoothstep(swingProg, 0.08, 0.92) * Math.PI) * Math.min(0.085, stepUpDelta * 0.32);
      surfY = THREE.MathUtils.lerp(swingEnv, Math.max(hardSurf, swingEnv), THREE.MathUtils.smoothstep(swingProg, 0.55, 0.92));
    } else if (stepDownDelta > 0.04 && landSurf < nextSwingStart - 0.03) {
      const swingEnv = THREE.MathUtils.lerp(nextSwingStart, treadSurf, THREE.MathUtils.smoothstep(swingProg, 0.26, 0.96));
      extraArc = Math.sin(swingProg * Math.PI) * Math.min(0.06, stepDownDelta * 0.22);
      surfY = Math.max(hardSurf, swingEnv);
    } else {
      surfY = Math.max(hardSurf, treadSurf);
    }
  }

  if (isL) {
    anim.lInSwing = nextInSwing;
    anim.lSwingStartSurfY = nextSwingStart;
    anim.lStanceLockSurfY = nextStanceLock;
  } else {
    anim.rInSwing = nextInSwing;
    anim.rSwingStartSurfY = nextSwingStart;
    anim.rStanceLockSurfY = nextStanceLock;
  }
  _envOut.surfY = surfY;
  _envOut.extraArc = extraArc;
}

function stepSideFootY(
  anim: AnimRuntimeState,
  dt: number,
  playerWorldY: number,
  footIkMode: AnimFrameContext['footIkMode'],
  useKineticGait: boolean,
  kineticGaitWeight: number,
  isSupportPlant: boolean,
  isL: boolean,
  footY: number,
  hardFloorY: number,
  pitchOut: number,
  kineticSample: FootKineticSample,
  desiredSurfY: number,
  extraSwingArc: number,
  supported: boolean
): number {
  const prevSurfY = isL ? anim.lFootSurfaceY : anim.rFootSurfaceY;
  const surfRate = desiredSurfY > prevSurfY + 0.015 ? (useKineticGait ? 10.5 : 9.5) : useKineticGait ? 20 : 14;
  const nextSurfY = THREE.MathUtils.damp(prevSurfY, desiredSurfY, surfRate, dt);
  if (isL) anim.lFootSurfaceY = nextSurfY;
  else anim.rFootSurfaceY = nextSurfY;

  const poseClearance = Math.max(0, footY - (playerWorldY + FOOT_SOLE_HEIGHT));
  const reqClearance = getRequiredAnkleClearance(pitchOut);
  const ankleSurfaceY = nextSurfY + reqClearance;
  const minHardAnkleY = hardFloorY + reqClearance;
  const stepLiftY = isL ? anim.lStandStepLiftY : anim.rStandStepLiftY;

  let desiredTargetY = footY;
  let desiredBlend = 0;
  let levelW = 0;
  if (footIkMode === 'STAND' || isSupportPlant) {
    desiredTargetY = ankleSurfaceY + stepLiftY;
    desiredBlend = supported ? 0.96 : 0.78;
    levelW = supported ? 0.92 : 0.46;
  } else if (footIkMode === 'GAIT') {
    const stance = 1 - THREE.MathUtils.smoothstep(poseClearance, 0.01, 0.11);
    const minNoClip = Math.max(footY, ankleSurfaceY + 0.006, minHardAnkleY + 0.006);
    const clipFix = ankleSurfaceY + 0.012 - footY;
    const fkY = THREE.MathUtils.lerp(minNoClip, ankleSurfaceY + poseClearance * 0.45, stance);
    const fkBlend = Math.max(stance * 0.92, THREE.MathUtils.clamp(clipFix * 10.0, 0, 0.95));
    const fkLevel = 0.56 * stance + (clipFix > 0 ? 0.32 : 0);
    if (useKineticGait) {
      const hardProtect = kineticSample.swingProgress > 0.01 ? THREE.MathUtils.smoothstep(kineticSample.swingProgress, 0.55, 0.92) : 1.0;
      const baseKinY = ankleSurfaceY + kineticSample.liftY + extraSwingArc;
      const kinY = THREE.MathUtils.lerp(baseKinY, Math.max(minHardAnkleY, baseKinY), hardProtect);
      desiredTargetY = THREE.MathUtils.lerp(fkY, kinY, kineticGaitWeight);
      desiredBlend = THREE.MathUtils.lerp(fkBlend, 0.96, kineticGaitWeight);
      levelW = THREE.MathUtils.lerp(fkLevel, 0.92, kineticGaitWeight);
    } else {
      desiredTargetY = fkY;
      desiredBlend = fkBlend;
      levelW = fkLevel;
    }
  }

  const prevTargetY = isL ? anim.lFootTargetY : anim.rFootTargetY;
  const prevBlend = isL ? anim.lFootIkBlend : anim.rFootIkBlend;
  const steppingUp = desiredSurfY > nextSurfY + 0.02 || desiredTargetY > prevTargetY + 0.06;
  const targetRate = useKineticGait
    ? steppingUp
      ? 14.5
      : 34
    : footIkMode === 'STAND' && stepLiftY > 0.005
    ? 26
    : steppingUp
    ? 12
    : 18;
  const nextTargetY = THREE.MathUtils.damp(prevTargetY, desiredTargetY, targetRate, dt);
  const nextBlend = THREE.MathUtils.damp(prevBlend, desiredBlend, isSupportPlant ? 28 : 16, dt);
  if (isL) {
    anim.lFootTargetY = nextTargetY;
    anim.lFootIkBlend = nextBlend;
  } else {
    anim.rFootTargetY = nextTargetY;
    anim.rFootIkBlend = nextBlend;
  }
  return levelW;
}

export function applyGroundedAndCombatFootIK(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  ctx: AnimFrameContext,
  combat: CombatFrameContext,
  wasIkInit: boolean
): void {
  const {
    dt,
    playerWorldY,
    physicsWorldY,
    sampleSurfaceHeight,
    resolveFootClearance,
  } = input;
  const {
    footIkMode,
    kineticGaitWeight,
    kineticCrouching,
    kineticAmplitude,
    kineticPoleOutward,
    kineticDuty,
    kineticRunMix,
    horizSpeed,
  } = ctx;
  const {
    isLegStrike,
    kickIsLeft,
    canCombatOverlay,
    guardW,
  } = combat;

  const heightSampler = sampleSurfaceHeight ?? _flatFloorSampler;
  const sampleRefY = Math.max(playerWorldY, physicsWorldY);
  const maxReachDrop = kineticCrouching ? 0.56 : 0.45;
  const lowBoundY = Math.min(playerWorldY, physicsWorldY) - maxReachDrop;
  const highBoundY = sampleRefY + 0.36;

  const strideFwd = kineticCrouching
    ? 0.255
    : THREE.MathUtils.lerp(0.305, 0.415, kineticRunMix);
  const strideBack = kineticCrouching ? 0.22 : 0.265;
  const strideSide = kineticCrouching
    ? 0.16
    : THREE.MathUtils.lerp(0.185, 0.26, kineticRunMix);
  const stanceHalfW = kineticCrouching ? 0.138 : 0.104;
  const swingH = kineticCrouching
    ? 0.105
    : THREE.MathUtils.lerp(0.155, 0.295, kineticRunMix);

  const useKineticGait = !isLegStrike && footIkMode === 'GAIT' && kineticGaitWeight > 0.01;
  if (useKineticGait) {
    _kineticParamsTmp.gaitPhase = anim.gaitPhase;
    _kineticParamsTmp.moveFwd = anim.smoothMoveFwd;
    _kineticParamsTmp.moveLeft = anim.smoothMoveLeft;
    _kineticParamsTmp.amplitude = kineticAmplitude;
    _kineticParamsTmp.crouching = kineticCrouching;
    _kineticParamsTmp.strideFwd = strideFwd;
    _kineticParamsTmp.strideBack = strideBack;
    _kineticParamsTmp.strideSide = strideSide;
    _kineticParamsTmp.stanceHalfWidth = stanceHalfW;
    _kineticParamsTmp.swingHeight = swingH;
    _kineticParamsTmp.stairSlope = anim.smoothStairSlope;
    _kineticParamsTmp.dutyStance = kineticDuty;
    _kineticParamsTmp.runMix = kineticRunMix;

    _kineticParamsTmp.sideSign = 1;
    computeFootKineticStep(_kineticParamsTmp, _lKinetic);
    _kineticParamsTmp.sideSign = -1;
    computeFootKineticStep(_kineticParamsTmp, _rKinetic);

    const rx = joints.root.position.x;
    const rz = joints.root.position.z;
    const lKinWorldX = rx + _sideVec.x * _lKinetic.localX + _fwdVec.x * _lKinetic.localZ;
    const lKinWorldZ = rz + _sideVec.z * _lKinetic.localX + _fwdVec.z * _lKinetic.localZ;
    const rKinWorldX = rx + _sideVec.x * _rKinetic.localX + _fwdVec.x * _rKinetic.localZ;
    const rKinWorldZ = rz + _sideVec.z * _rKinetic.localX + _fwdVec.z * _rKinetic.localZ;

    const rootJumpDist = anim.rootPosInit
      ? Math.hypot(rx - anim.lastRootPosX, rz - anim.lastRootPosZ)
      : 99;
    if (!anim.rootPosInit || rootJumpDist > 1.0) {
      anim.rootPosInit = true;
      anim.lastRootPosX = rx;
      anim.lastRootPosZ = rz;
      anim.lPinValid = false;
      anim.rPinValid = false;
      anim.lWasSwinging = false;
      anim.rWasSwinging = false;
    }
    const useWorldPin = input.forceSpeed === undefined && horizSpeed > 0.14;
    if (useWorldPin) {
      const comfortLeg = THIGH_LEN + SHIN_LEN - 0.018;
      const approxHipY = playerWorldY + 0.94 + anim.basePelvisY + anim.pelvisIkDrop - 0.055;
      const approxFootBaseY = playerWorldY + FOOT_SOLE_HEIGHT;

      solvePinnedFootXZ(anim, rx, rz, approxHipY, approxFootBaseY, comfortLeg, kineticGaitWeight, 1, lKinWorldX, lKinWorldZ, _lKinetic.swingProgress, _lKinetic.liftY, _lFootWorld, _lTargetWorld);
      solvePinnedFootXZ(anim, rx, rz, approxHipY, approxFootBaseY, comfortLeg, kineticGaitWeight, -1, rKinWorldX, rKinWorldZ, _rKinetic.swingProgress, _rKinetic.liftY, _rFootWorld, _rTargetWorld);
    } else {
      anim.lPinValid = false;
      anim.rPinValid = false;
      anim.lWasSwinging = false;
      anim.rWasSwinging = false;
      _lTargetWorld.set(
        THREE.MathUtils.lerp(_lFootWorld.x, lKinWorldX, kineticGaitWeight),
        _lFootWorld.y,
        THREE.MathUtils.lerp(_lFootWorld.z, lKinWorldZ, kineticGaitWeight)
      );
      _rTargetWorld.set(
        THREE.MathUtils.lerp(_rFootWorld.x, rKinWorldX, kineticGaitWeight),
        _rFootWorld.y,
        THREE.MathUtils.lerp(_rFootWorld.z, rKinWorldZ, kineticGaitWeight)
      );
    }
    anim.lastRootPosX = rx;
    anim.lastRootPosZ = rz;
  } else {
    const standGuardW = guardW > 0.004 && canCombatOverlay && !kineticCrouching ? guardW : 0;
    if (standGuardW > 0.004) {
      const rx = joints.root.position.x;
      const rz = joints.root.position.z;
      setStandAnchor(rx, rz, standGuardW, 0.098, anim.lStandFootOffX, anim.lStandFootOffZ, _lFootWorld, _lTargetWorld);
      setStandAnchor(rx, rz, standGuardW, -0.098, anim.rStandFootOffX, anim.rStandFootOffZ, _rFootWorld, _rTargetWorld);
    } else {
      _lTargetWorld.copy(_lFootWorld);
      _rTargetWorld.copy(_rFootWorld);
    }
    anim.lPinValid = false;
    anim.rPinValid = false;
    anim.lWasSwinging = false;
    anim.rWasSwinging = false;
  }

  const rxRoot = joints.root.position.x;
  const rzRoot = joints.root.position.z;
  const standRootJump =
    !wasIkInit ||
    (anim.rootPosInit && Math.hypot(rxRoot - anim.lastRootPosX, rzRoot - anim.lastRootPosZ) > 1.0);
  anim.rootPosInit = true;
  anim.lastRootPosX = rxRoot;
  anim.lastRootPosZ = rzRoot;

  _footWallNormL.set(0, 0);
  _footWallNormR.set(0, 0);
  if (resolveFootClearance) {
    resolveFootClearance(rxRoot, rzRoot, sampleRefY, 0.068, _lTargetWorld, _footWallNormL);
    resolveFootClearance(rxRoot, rzRoot, sampleRefY, 0.068, _rTargetWorld, _footWallNormR);
  }

  const nudgeW = footIkMode === 'STAND' ? 0.8 : Math.max(0.45, kineticGaitWeight);
  sampleAndNudgeFootTarget(heightSampler, resolveFootClearance, rxRoot, rzRoot, sampleRefY, lowBoundY, highBoundY, nudgeW, _lTargetWorld, _footprintResultL, _footWallNormL);
  sampleAndNudgeFootTarget(heightSampler, resolveFootClearance, rxRoot, rzRoot, sampleRefY, lowBoundY, highBoundY, nudgeW, _rTargetWorld, _footprintResultR, _footWallNormR);

  if (standRootJump) {
    anim.lFootTargetX = _lTargetWorld.x;
    anim.lFootTargetZ = _lTargetWorld.z;
    anim.rFootTargetX = _rTargetWorld.x;
    anim.rFootTargetZ = _rTargetWorld.z;
  } else {
    const xzRate = footIkMode === 'STAND' ? 20 : 42;
    anim.lFootTargetX = THREE.MathUtils.damp(anim.lFootTargetX, _lTargetWorld.x, xzRate, dt);
    anim.lFootTargetZ = THREE.MathUtils.damp(anim.lFootTargetZ, _lTargetWorld.z, xzRate, dt);
    anim.rFootTargetX = THREE.MathUtils.damp(anim.rFootTargetX, _rTargetWorld.x, xzRate, dt);
    anim.rFootTargetZ = THREE.MathUtils.damp(anim.rFootTargetZ, _rTargetWorld.z, xzRate, dt);
  }
  _lTargetWorld.x = anim.lFootTargetX;
  _lTargetWorld.z = anim.lFootTargetZ;
  _rTargetWorld.x = anim.rFootTargetX;
  _rTargetWorld.z = anim.rFootTargetZ;
  if (resolveFootClearance) {
    resolveFootClearance(rxRoot, rzRoot, sampleRefY, 0.064, _lTargetWorld, _footWallNormL);
    resolveFootClearance(rxRoot, rzRoot, sampleRefY, 0.064, _rTargetWorld, _footWallNormR);
  }

  const lSupported = _footprintResultL.supported !== false;
  const rSupported = _footprintResultR.supported !== false;
  const lTreadSurf = _footprintResultL.surfaceY;
  const rTreadSurf = _footprintResultR.surfaceY;
  const lRawHardFloorY = _footprintResultL.hardFloorY;
  const rRawHardFloorY = _footprintResultR.hardFloorY;

  let lDesiredSurfY = lTreadSurf;
  let rDesiredSurfY = rTreadSurf;
  let lExtraSwingArc = 0;
  let rExtraSwingArc = 0;

  if (footIkMode === 'STAND') {
    anim.lInSwing = false;
    anim.rInSwing = false;
    anim.lSwingStartSurfY = lTreadSurf;
    anim.rSwingStartSurfY = rTreadSurf;
    anim.lStanceLockSurfY = lTreadSurf;
    anim.rStanceLockSurfY = rTreadSurf;
  } else if (useKineticGait) {
    const rx = joints.root.position.x;
    const rz = joints.root.position.z;
    const strafeMag = THREE.MathUtils.clamp(Math.abs(anim.smoothMoveLeft), 0, 1);
    const stairMag = Math.min(1, Math.abs(anim.smoothStairSlope) * 1.9);
    const stairStrideScale = 1 - stairMag * 0.2;
    const sagStride = (anim.smoothMoveFwd >= 0 ? strideFwd : strideBack) * kineticAmplitude * stairStrideScale;
    const latStride = strideSide * kineticAmplitude * stairStrideScale;
    const effHalfW = stanceHalfW + strafeMag * (kineticCrouching ? 0.055 : 0.088 + kineticRunMix * 0.042);
    const fwdBias = kineticCrouching ? 0.04 : 0.015;

    solveFootStairEnvelope(anim, heightSampler, rx, rz, sampleRefY, lowBoundY, highBoundY, effHalfW, latStride, sagStride, fwdBias, 1, _lKinetic.swingProgress, lTreadSurf, lRawHardFloorY, _lTargetWorld);
    lDesiredSurfY = _envOut.surfY;
    lExtraSwingArc = _envOut.extraArc;

    solveFootStairEnvelope(anim, heightSampler, rx, rz, sampleRefY, lowBoundY, highBoundY, effHalfW, latStride, sagStride, fwdBias, -1, _rKinetic.swingProgress, rTreadSurf, rRawHardFloorY, _rTargetWorld);
    rDesiredSurfY = _envOut.surfY;
    rExtraSwingArc = _envOut.extraArc;
  }

  const legStrikeSupport = isLegStrike && canCombatOverlay;
  const lLegStrikeSupport = legStrikeSupport && !kickIsLeft;
  const rLegStrikeSupport = legStrikeSupport && kickIsLeft;
  const lSupportFade = lLegStrikeSupport ? 1 : canCombatOverlay && anim.rKickBlend > 0.005 ? anim.rKickBlend : 0;
  const rSupportFade = rLegStrikeSupport ? 1 : canCombatOverlay && anim.lKickBlend > 0.005 ? anim.lKickBlend : 0;
  const lStandPitch = lSupported
    ? anim.standLFootPitch
    : THREE.MathUtils.lerp(anim.standLFootPitch, 0.22, 0.75);
  const rStandPitch = rSupported
    ? anim.standRFootPitch
    : THREE.MathUtils.lerp(anim.standRFootPitch, 0.22, 0.75);
  const lGaitPitch = useKineticGait
    ? THREE.MathUtils.lerp(ctx.target.lFootX * 0.85, _lKinetic.footPitch, kineticGaitWeight)
    : ctx.target.lFootX * 0.85;
  const rGaitPitch = useKineticGait
    ? THREE.MathUtils.lerp(ctx.target.rFootX * 0.85, _rKinetic.footPitch, kineticGaitWeight)
    : ctx.target.rFootX * 0.85;
  const lPitchOut =
    footIkMode === 'STAND'
      ? lStandPitch
      : THREE.MathUtils.lerp(lGaitPitch, lStandPitch, lSupportFade);
  const rPitchOut =
    footIkMode === 'STAND'
      ? rStandPitch
      : THREE.MathUtils.lerp(rGaitPitch, rStandPitch, rSupportFade);

  const lGaitYaw = useKineticGait
    ? THREE.MathUtils.lerp(0.04, _lKinetic.footYaw, kineticGaitWeight)
    : 0.04;
  const rGaitYaw = useKineticGait
    ? THREE.MathUtils.lerp(-0.04, _rKinetic.footYaw, kineticGaitWeight)
    : -0.04;
  const lYawOut =
    footIkMode === 'STAND'
      ? anim.standLFootYaw
      : THREE.MathUtils.lerp(lGaitYaw, anim.standLFootYaw, lSupportFade);
  const rYawOut =
    footIkMode === 'STAND'
      ? anim.standRFootYaw
      : THREE.MathUtils.lerp(rGaitYaw, anim.standRFootYaw, rSupportFade);

  const lLevelWeight = stepSideFootY(anim, dt, playerWorldY, footIkMode, useKineticGait, kineticGaitWeight, lLegStrikeSupport, true, _lFootWorld.y, lRawHardFloorY, lPitchOut, _lKinetic, lDesiredSurfY, lExtraSwingArc, lSupported);
  const rLevelWeight = stepSideFootY(anim, dt, playerWorldY, footIkMode, useKineticGait, kineticGaitWeight, rLegStrikeSupport, false, _rFootWorld.y, rRawHardFloorY, rPitchOut, _rKinetic, rDesiredSurfY, rExtraSwingArc, rSupported);

  _lTargetWorld.y = anim.lFootTargetY;
  _rTargetWorld.y = anim.rFootTargetY;

  // Analytical reach-aware pelvis drop so feet descending stairs NEVER float at max leg extension,
  // while overhanging feet over sheer drops do NOT collapse the grounded stance leg
  const comfortReach = THIGH_LEN + SHIN_LEN - 0.028; // 0.782m keeps knees softly flexed
  const hipBaseY_L = _lHipWorld.y - anim.pelvisIkDrop;
  const hipBaseY_R = _rHipWorld.y - anim.pelvisIkDrop;
  const dXZ_L = Math.hypot(_lTargetWorld.x - _lHipWorld.x, _lTargetWorld.z - _lHipWorld.z);
  const dXZ_R = Math.hypot(_rTargetWorld.x - _rHipWorld.x, _rTargetWorld.z - _rHipWorld.z);
  const maxDropL = Math.sqrt(Math.max(0.04, comfortReach * comfortReach - dXZ_L * dXZ_L));
  const maxDropR = Math.sqrt(Math.max(0.04, comfortReach * comfortReach - dXZ_R * dXZ_R));
  const neededDropL = lSupported ? _lTargetWorld.y + maxDropL - hipBaseY_L : 0;
  const neededDropR = rSupported ? _rTargetWorld.y + maxDropR - hipBaseY_R : 0;
  const reachNeededDrop = Math.min(0, neededDropL, neededDropR);

  const lowerFootSurfaceY =
    lSupported && rSupported
      ? Math.min(anim.lFootSurfaceY, anim.rFootSurfaceY)
      : lSupported
      ? anim.lFootSurfaceY
      : rSupported
      ? anim.rFootSurfaceY
      : playerWorldY - 0.12;
  const higherFootSurfaceY =
    lSupported && rSupported
      ? Math.max(anim.lFootSurfaceY, anim.rFootSurfaceY)
      : lSupported
      ? anim.lFootSurfaceY
      : rSupported
      ? anim.rFootSurfaceY
      : playerWorldY;
  const baseLowerDrop =
    Math.min(0, lowerFootSurfaceY - playerWorldY) * (footIkMode === 'STAND' ? 0.92 : 0.78);
  const crouchClimbLift = kineticCrouching
    ? Math.max(0, higherFootSurfaceY - playerWorldY) * 0.42
    : 0;
  const desiredDrop = THREE.MathUtils.clamp(
    Math.min(baseLowerDrop, reachNeededDrop) + crouchClimbLift,
    -0.46,
    0.14
  );
  anim.pelvisIkDrop = THREE.MathUtils.damp(anim.pelvisIkDrop, desiredDrop, 18, dt);

  joints.pelvis.position.y = anim.basePelvisY + anim.pelvisIkDrop;
  joints.root.updateMatrixWorld(true);

  _kickOverrides.lPitchFinal = lPitchOut;
  _kickOverrides.lYawFinal = lYawOut;
  _kickOverrides.lLevelFinal = Math.min(1, lLevelWeight * anim.lFootIkBlend);
  _kickOverrides.lBlendFinal = anim.lFootIkBlend;
  _kickOverrides.lClampHip = true;
  _kickOverrides.lPoleLocalOverride = null;
  _kickOverrides.lFootShinBlend = 0;
  _kickOverrides.lFootShinPitch = 0;
  _kickOverrides.rPitchFinal = rPitchOut;
  _kickOverrides.rYawFinal = rYawOut;
  _kickOverrides.rLevelFinal = Math.min(1, rLevelWeight * anim.rFootIkBlend);
  _kickOverrides.rBlendFinal = anim.rFootIkBlend;
  _kickOverrides.rClampHip = true;
  _kickOverrides.rPoleLocalOverride = null;
  _kickOverrides.rFootShinBlend = 0;
  _kickOverrides.rFootShinPitch = 0;

  applyGroundedKickLegIK(joints, anim, input, combat, _kickOverrides);

  if (anim.lKickBlend > 0.004) {
    _kickOverrides.lBlendFinal = THREE.MathUtils.lerp(_kickOverrides.lBlendFinal, 0.995, anim.lKickBlend);
    _kickOverrides.lLevelFinal = THREE.MathUtils.lerp(_kickOverrides.lLevelFinal, 0.98, anim.lKickBlend);
    _kickOverrides.lFootShinBlend = THREE.MathUtils.smoothstep(anim.lKickBlend, 0.06, 0.52);
    _kickOverrides.lFootShinPitch = anim.lKickShinPitch;
  }
  if (anim.rKickBlend > 0.004) {
    _kickOverrides.rBlendFinal = THREE.MathUtils.lerp(_kickOverrides.rBlendFinal, 0.995, anim.rKickBlend);
    _kickOverrides.rLevelFinal = THREE.MathUtils.lerp(_kickOverrides.rLevelFinal, 0.98, anim.rKickBlend);
    _kickOverrides.rFootShinBlend = THREE.MathUtils.smoothstep(anim.rKickBlend, 0.06, 0.52);
    _kickOverrides.rFootShinPitch = anim.rKickShinPitch;
  }

  applyTwoBoneLegIK(
    joints.root,
    joints.pelvis,
    joints.leftHip,
    joints.leftKnee,
    joints.leftFoot,
    _lTargetWorld,
    1,
    _kickOverrides.lBlendFinal,
    _kickOverrides.lLevelFinal,
    _kickOverrides.lPitchFinal,
    _kickOverrides.lYawFinal,
    _kickOverrides.lClampHip,
    kineticPoleOutward,
    _kickOverrides.lPoleLocalOverride,
    THIGH_LEN,
    SHIN_LEN,
    false,
    0,
    false,
    _kickOverrides.lFootShinBlend,
    _kickOverrides.lFootShinPitch
  );
  applyTwoBoneLegIK(
    joints.root,
    joints.pelvis,
    joints.rightHip,
    joints.rightKnee,
    joints.rightFoot,
    _rTargetWorld,
    -1,
    _kickOverrides.rBlendFinal,
    _kickOverrides.rLevelFinal,
    _kickOverrides.rPitchFinal,
    _kickOverrides.rYawFinal,
    _kickOverrides.rClampHip,
    kineticPoleOutward,
    _kickOverrides.rPoleLocalOverride,
    THIGH_LEN,
    SHIN_LEN,
    false,
    0,
    false,
    _kickOverrides.rFootShinBlend,
    _kickOverrides.rFootShinPitch
  );
}
