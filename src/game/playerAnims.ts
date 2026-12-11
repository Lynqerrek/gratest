import * as THREE from 'three';
import {
  computeFootKineticStep,
  computeSpeedMatchedGaitFreq,
  FootKineticSample,
} from './locomotion/footKinetics';
import { PlayerJoints } from './playerModel';
import { KickObstacleHit } from './physics';
import { ClimbMode, MovementState, PunchStrikeType, RollKind, VaultTier } from './types';

export interface LadderPoseInfo {
  rungX: number;
  rungZ: number;
  outX: number;
  outZ: number;
  railHalfWidth: number;
  baseY: number;
  topY: number;
  rungYs: number[];
  exitProgress: number; // 0 during normal rung climb, 0..1 during top deck step-off
  mountBlend?: number; // 0..1 smooth IK entry blend from approach
  isTopMount?: boolean; // true when stepping onto ladder from upper deck
  airCatchProgress?: number; // 0..1 mid-air catch & barely-holding-on recovery
  airCatchSide?: 1 | -1; // 1 = left hand catches first, -1 = right hand catches first
  airCatchSeverity?: number; // 0..1 scaled by incoming downward velocity
  airCatchEndY?: number; // settled climb height so catching hands lock to stationary rungs
  sliding?: boolean; // fast rail-slide descent while holding sprint/shift
}

export interface DoorReachInfo {
  targetX: number;
  targetY: number;
  targetZ: number;
  weight: number;
  side: 1 | -1; // 1 = left arm, -1 = right arm
}

export interface AnimRuntimeState {
  gaitPhase: number;
  idleTime: number;
  stateTime: number;
  lastState: MovementState;
  transitionTimer: number;
  transitionDuration: number;
  idleQuirkType: number; // 0: LOOK_AROUND, 1: SCRATCH_HEAD
  jumpLaunchFoot: number; // 0: left, 1: right
  climbProgress: number; // 0..1
  climbMode: ClimbMode;
  climbVaultTier: VaultTier;
  climbFromAir: boolean;
  climbMirror: 1 | -1;
  climbVariant: number; // 0..1 subtle organic pacing/style variation
  climbLeftHandWorld: THREE.Vector3;
  climbRightHandWorld: THREE.Vector3;
  climbTrailFootStartWorld: THREE.Vector3;
  climbLeadFootTopWorld: THREE.Vector3;
  climbTrailFootEndWorld: THREE.Vector3;
  climbStartY: number;
  climbLedgeTopY: number;
  climbRelTop: number;
  turnLean: number;
  headLookYaw: number;
  smoothSpeed: number;
  smoothMoveFwd: number;
  smoothMoveLeft: number;
  basePelvisY: number;
  pelvisIkDrop: number;
  lFootSurfaceY: number;
  rFootSurfaceY: number;
  lFootTargetY: number;
  rFootTargetY: number;
  lFootTargetX: number;
  lFootTargetZ: number;
  rFootTargetX: number;
  rFootTargetZ: number;
  fkLHipX: number;
  fkLHipY: number;
  fkLHipZ: number;
  fkLKneeX: number;
  fkLFootX: number;
  fkRHipX: number;
  fkRHipY: number;
  fkRHipZ: number;
  fkRKneeX: number;
  fkRFootX: number;
  lFootIkBlend: number;
  rFootIkBlend: number;
  lInSwing: boolean;
  rInSwing: boolean;
  lSwingStartSurfY: number;
  rSwingStartSurfY: number;
  lStanceLockSurfY: number;
  rStanceLockSurfY: number;
  smoothStairSlope: number;
  ikInitialized: boolean;
  // World-space Foot Kinetics stance lock (prevents ground sliding during live movement)
  rootPosInit: boolean;
  lastRootPosX: number;
  lastRootPosZ: number;
  lWorldPinX: number;
  lWorldPinZ: number;
  lPinValid: boolean;
  lSwingOriginX: number;
  lSwingOriginZ: number;
  lWasSwinging: boolean;
  rWorldPinX: number;
  rWorldPinZ: number;
  rPinValid: boolean;
  rSwingOriginX: number;
  rSwingOriginZ: number;
  rWasSwinging: boolean;
  // Landing & foot-fall 2nd-order impact spring
  landSpring: number;
  landSpringVel: number;
  prevLandingImpact: number;
  // Dynamic physics ragdoll state
  ragPitch: number;
  ragYaw: number;
  ragRoll: number;
  ragPitchVel: number;
  ragYawVel: number;
  ragRollVel: number;
  ragSettlePitch: number;
  ragSettleRoll: number;
  ragInitialized: boolean;
  ragLandImpactRecorded: boolean;
  ragBounceInit: boolean;
  ragSlapFired: boolean;
  ragImpactY: number;
  ragImpactVelY: number;
  ragSlapAmt: number;
  // Duffel bag 2nd-order spring-damper physics
  bagPitch: number;
  bagPitchVel: number;
  bagRoll: number;
  bagRollVel: number;
  bagYaw: number;
  bagYawVel: number;
  bagY: number;
  bagYVel: number;
  bagX: number;
  bagXVel: number;
  bagZ: number;
  bagZVel: number;
  prevVelX: number;
  prevVelY: number;
  prevVelZ: number;
  bagPrevChestY: number;
  bagInit: boolean;
  // Swinging door reach IK state
  doorReachWeight: number;
  doorReachSide: 1 | -1;
  doorHandInit: boolean;
  doorHandTarget: THREE.Vector3;
  // Ladder fast-descent rail slide blend
  ladderSlideBlend: number;
  // GTA-style boxing guard & active-ragdoll spring-driven arms
  combatGuardBlend: number;
  armSpringInit: boolean;
  lArmSpringPos: THREE.Vector3;
  lArmSpringVel: THREE.Vector3;
  rArmSpringPos: THREE.Vector3;
  rArmSpringVel: THREE.Vector3;
  combatTorsoPitchSpring: number;
  combatTorsoPitchVel: number;
  combatTorsoYawSpring: number;
  combatTorsoYawVel: number;
  combatPrevVelX: number;
  combatPrevVelZ: number;
  combatVelInit: boolean;
  lStandFootOffX: number;
  lStandFootOffZ: number;
  rStandFootOffX: number;
  rStandFootOffZ: number;
  lStandStepLiftY: number;
  rStandStepLiftY: number;
  standLFootPitch: number;
  standRFootPitch: number;
  standLFootYaw: number;
  standRFootYaw: number;
  armPoseInit: boolean;
  lHandPitchSpring: number;
  lHandYawSpring: number;
  lHandRollSpring: number;
  rHandPitchSpring: number;
  rHandYawSpring: number;
  rHandRollSpring: number;
  lArmPole: THREE.Vector3;
  rArmPole: THREE.Vector3;
  combatDriveFiredStrikeId: number;
  lastCombatStrikeId: number;
  combatStanceBlend: number;
  combatStepStrikeId: number;
  combatStrikeSwitchedStance: boolean;
  combatStrikeLeadIsLeft: boolean;
  lastCombatImpactSeq: number;
  landRollStartPitch: number;
  lastKickStrikeId: number;
  lastKickImpactSeq: number;
  kickHitActive: boolean;
  kickHitAtP: number;
  kickHitPointWorld: THREE.Vector3;
  kickHitNormalWorld: THREE.Vector3;
  rLegRecoilPos: THREE.Vector3;
  rLegRecoilVel: THREE.Vector3;
  lKickBlend: number;
  rKickBlend: number;
  lKickRelTarget: THREE.Vector3;
  rKickRelTarget: THREE.Vector3;
  lKickShinPitch: number;
  rKickShinPitch: number;
}

export interface AnimPoseInput {
  state: MovementState;
  moveBlendRatio: number;
  sprintMeter: number;
  velX: number;
  velZ: number;
  verticalSpeed: number;
  yawRate: number;
  muscle: number;
  fat: number;
  dt: number;
  playerWorldY: number;
  physicsWorldY: number;
  landingImpact: number;
  landingImpactSide: number;
  landHardDuration: number;
  landRollKind?: RollKind | null;
  rollJumpPrimed?: boolean;
  ragdollDirX: number;
  ragdollDirZ: number;
  ragdollOnGround: boolean;
  ragdollAirTime: number;
  ragdollRecoverTime: number;
  ragdollRecoverDuration: number;
  ragdollImpactSpeed: number;
  wallSlamSide?: 1 | -1;
  ladder: LadderPoseInfo | null;
  doorReach?: DoorReachInfo | null;
  doorBargeProgress?: number;
  doorBargeSide?: 1 | -1;
  doorBargeStrength?: number;
  combatGuard?: boolean;
  punchProgress?: number;
  punchType?: PunchStrikeType;
  combatTargetWorld?: THREE.Vector3 | null;
  combatStrikeId?: number;
  combatStanceSign?: 1 | -1;
  combatImpactSeq?: number;
  combatImpactSide?: 1 | -1;
  combatImpactDirWorld?: THREE.Vector3 | null;
  combatImpactStrength?: number;
  combatTargetLower?: boolean;
  forceMoveFwd?: number;
  forceMoveLeft?: number;
  forceSpeed?: number;
  sampleSurfaceHeight?: (
    x: number,
    z: number,
    refY: number,
    supportRadius?: number
  ) => number;
  resolveFootClearance?: (
    rootX: number,
    rootZ: number,
    footFloorY: number,
    radius: number,
    target: THREE.Vector3,
    outNormalXZ?: THREE.Vector2
  ) => boolean;
  sampleKickObstacle?: (
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number,
    floorIgnoreY: number,
    out: KickObstacleHit
  ) => KickObstacleHit;
  updateDuffelPhysics?: (
    pitch: number,
    roll: number,
    yaw: number,
    bounceY: number,
    swayX: number,
    swayZ: number
  ) => void;
}

interface JointTargets {
  pelvisX: number;
  pelvisY: number;
  pelvisYaw: number;
  pelvisPitch: number;
  pelvisRoll: number;
  spinePitch: number;
  spineYaw: number;
  chestPitch: number;
  chestYaw: number;
  chestRoll: number;
  headPitch: number;
  headYaw: number;
  lShoulderX: number;
  lShoulderZ: number;
  lElbowX: number;
  lHandX: number;
  rShoulderX: number;
  rShoulderZ: number;
  rElbowX: number;
  rHandX: number;
  lHipX: number;
  lHipY: number;
  lHipZ: number;
  lKneeX: number;
  lFootX: number;
  rHipX: number;
  rHipY: number;
  rHipZ: number;
  rKneeX: number;
  rFootX: number;
  rollPivotY: number;
  rollPivotX: number;
  rollPivotYRot: number;
  rollPivotZ: number;
}

const TARGET: JointTargets = {
  pelvisX: 0,
  pelvisY: 0,
  pelvisYaw: 0,
  pelvisPitch: 0,
  pelvisRoll: 0,
  spinePitch: 0,
  spineYaw: 0,
  chestPitch: 0,
  chestYaw: 0,
  chestRoll: 0,
  headPitch: 0,
  headYaw: 0,
  lShoulderX: 0,
  lShoulderZ: 0.08,
  lElbowX: -0.2,
  lHandX: 0,
  rShoulderX: 0,
  rShoulderZ: -0.08,
  rElbowX: -0.2,
  rHandX: 0,
  lHipX: 0,
  lHipY: 0,
  lHipZ: 0,
  lKneeX: 0.05,
  lFootX: 0,
  rHipX: 0,
  rHipY: 0,
  rHipZ: 0,
  rKneeX: 0.05,
  rFootX: 0,
  rollPivotY: 0.94,
  rollPivotX: 0,
  rollPivotYRot: 0,
  rollPivotZ: 0,
};

// Rig bone lengths (must match playerModel.ts)
const UPPER_ARM_LEN = 0.265;
const FOREARM_GRIP_LEN = 0.275;
const THIGH_LEN = 0.415;
const SHIN_LEN = 0.395;
const FOOT_SOLE_HEIGHT = 0.078;

// Zero-GC scratch objects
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

const _hipWorld = new THREE.Vector3();
const _lHipWorld = new THREE.Vector3();
const _rHipWorld = new THREE.Vector3();
const _lFootWorld = new THREE.Vector3();
const _rFootWorld = new THREE.Vector3();
const _lTargetWorld = new THREE.Vector3();
const _rTargetWorld = new THREE.Vector3();
const _lhTargetWorld = new THREE.Vector3();
const _rhTargetWorld = new THREE.Vector3();
const _catchLeadHand = new THREE.Vector3();
const _catchTrailHand = new THREE.Vector3();
const _slideLHand = new THREE.Vector3();
const _slideRHand = new THREE.Vector3();
const _slideLFoot = new THREE.Vector3();
const _slideRFoot = new THREE.Vector3();
const _catchArmPoleL = new THREE.Vector3(0.65, -0.35, -0.68);
const _catchArmPoleR = new THREE.Vector3(-0.65, -0.35, -0.68);
const _doorArmPoleL = new THREE.Vector3(0.45, -0.58, -0.62);
const _doorArmPoleR = new THREE.Vector3(-0.45, -0.58, -0.62);
const _doorFkHandWorld = new THREE.Vector3();
const _combatAnchorWorld = new THREE.Vector3();
const _combatLShWorld = new THREE.Vector3();
const _combatRShWorld = new THREE.Vector3();
const _combatFwd = new THREE.Vector3();
const _combatLeft = new THREE.Vector3();
const _combatChestFwd = new THREE.Vector3();
const _combatPoleL = new THREE.Vector3();
const _combatPoleR = new THREE.Vector3();
const _combatTargetDelta = new THREE.Vector3();
const _combatStrikeDesL = new THREE.Vector3();
const _combatStrikeDesR = new THREE.Vector3();
const _fwdVec = new THREE.Vector3();
const _sideVec = new THREE.Vector3();
const _ragLocalDir = new THREE.Vector3();
const _rootInvQ = new THREE.Quaternion();
const _rootWorldQ = new THREE.Quaternion();
const _kneeWorldQ = new THREE.Quaternion();
const _desiredFootWorldQ = new THREE.Quaternion();
const _footEuler = new THREE.Euler();
const _targetFootLocalQ = new THREE.Quaternion();
const _shinFootEuler = new THREE.Euler();
const _shinFootLocalQ = new THREE.Quaternion();
const _chestWorldQ = new THREE.Quaternion();
const _chestInvQ = new THREE.Quaternion();
const _chestWorldPos = new THREE.Vector3();
const _pelvisWorldQ = new THREE.Quaternion();
const _pelvisInvQ = new THREE.Quaternion();
const _kickPoleWorld = new THREE.Vector3();
const _kickPoleLocal = new THREE.Vector3();
const _kickAimVec = new THREE.Vector3();
const _kickImpactPosTmp = new THREE.Vector3();
const _kickObstacleHit: KickObstacleHit = {
  hit: false,
  t: 1,
  pointX: 0,
  pointY: 0,
  pointZ: 0,
  normalX: 0,
  normalY: 1,
  normalZ: 0,
  surface: 'concrete',
};
const _bagGravLocal = new THREE.Vector3();
const _bagVelLocal = new THREE.Vector3();
const _bagAccLocal = new THREE.Vector3();
const _rollAxisX = new THREE.Vector3(1, 0, 0);
const _rollAxisZ = new THREE.Vector3(0, 0, 1);
const _rollTiltEuler = new THREE.Euler();
const _rollTiltQ = new THREE.Quaternion();
const _rollSpinQ = new THREE.Quaternion();
const _rollFinalQ = new THREE.Quaternion();
const _rollOutEuler = new THREE.Euler();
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
const _flatFloorSampler = (_x: number, _z: number, refY: number, _r?: number) => refY;
const _travelDirWorld = new THREE.Vector3();
const _ikFbPole = new THREE.Vector3();
const _footWallNormL = new THREE.Vector2();
const _footWallNormR = new THREE.Vector2();

export interface FootprintSampleResult {
  surfaceY: number;
  hardFloorY: number;
  nudgeFwd: number;
  supported?: boolean;
  rawFloorY?: number;
}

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

type RagdollContactKey =
  | 'head'
  | 'chest'
  | 'pelvis'
  | 'leftShoulder'
  | 'rightShoulder'
  | 'leftElbow'
  | 'rightElbow'
  | 'leftHand'
  | 'rightHand'
  | 'leftKnee'
  | 'rightKnee'
  | 'leftFoot'
  | 'rightFoot';

const RAGDOLL_CONTACT_PARTS: readonly [RagdollContactKey, number][] = [
  ['head', 0.105],
  ['chest', 0.11],
  ['pelvis', 0.095],
  ['leftShoulder', 0.07],
  ['rightShoulder', 0.07],
  ['leftElbow', 0.055],
  ['rightElbow', 0.055],
  ['leftHand', 0.042],
  ['rightHand', 0.042],
  ['leftKnee', 0.065],
  ['rightKnee', 0.065],
  ['leftFoot', 0.052],
  ['rightFoot', 0.052],
];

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

  const isValid = (h: number) => h >= lowBoundY && h <= highBoundY;
  const midOk = isValid(rawMid);
  const ballOk = isValid(rawBall);
  const heelOk = isValid(rawHeel);
  const toeOk = isValid(rawToe);
  const edgeLOk = isValid(rawEdgeL);
  const edgeROk = isValid(rawEdgeR);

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

function clampRungIndex(rungYs: number[], idx: number): number {
  return Math.max(0, Math.min(rungYs.length - 1, idx));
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

function applyTwoBoneArmIK(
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

function resetTargets() {
  TARGET.pelvisX = 0;
  TARGET.pelvisY = 0;
  TARGET.pelvisYaw = 0;
  TARGET.pelvisPitch = 0;
  TARGET.pelvisRoll = 0;
  TARGET.spinePitch = 0;
  TARGET.spineYaw = 0;
  TARGET.chestPitch = 0;
  TARGET.chestYaw = 0;
  TARGET.chestRoll = 0;
  TARGET.headPitch = 0;
  TARGET.headYaw = 0;
  TARGET.lShoulderX = 0;
  TARGET.lShoulderZ = 0.08;
  TARGET.lElbowX = -0.2;
  TARGET.lHandX = 0;
  TARGET.rShoulderX = 0;
  TARGET.rShoulderZ = -0.08;
  TARGET.rElbowX = -0.2;
  TARGET.rHandX = 0;
  TARGET.lHipX = 0;
  TARGET.lHipY = 0;
  TARGET.lHipZ = 0;
  TARGET.lKneeX = 0.04;
  TARGET.lFootX = 0;
  TARGET.rHipX = 0;
  TARGET.rHipY = 0;
  TARGET.rHipZ = 0;
  TARGET.rKneeX = 0.04;
  TARGET.rFootX = 0;
  TARGET.rollPivotY = 0.94;
  TARGET.rollPivotX = 0;
  TARGET.rollPivotYRot = 0;
  TARGET.rollPivotZ = 0;
}

export function createAnimRuntime(): AnimRuntimeState {
  return {
    gaitPhase: 0,
    idleTime: 0,
    stateTime: 0,
    lastState: 'IDLE',
    transitionTimer: 0,
    transitionDuration: 0.2,
    idleQuirkType: 0,
    jumpLaunchFoot: 0,
    climbProgress: 0,
    climbMode: 'TALL',
    climbVaultTier: 'FAST',
    climbFromAir: false,
    climbMirror: 1,
    climbVariant: 0,
    climbLeftHandWorld: new THREE.Vector3(),
    climbRightHandWorld: new THREE.Vector3(),
    climbTrailFootStartWorld: new THREE.Vector3(),
    climbLeadFootTopWorld: new THREE.Vector3(),
    climbTrailFootEndWorld: new THREE.Vector3(),
    climbStartY: 0,
    climbLedgeTopY: 0,
    climbRelTop: 0,
    turnLean: 0,
    headLookYaw: 0,
    smoothSpeed: 0,
    smoothMoveFwd: 1,
    smoothMoveLeft: 0,
    basePelvisY: 0,
    pelvisIkDrop: 0,
    lFootSurfaceY: 0,
    rFootSurfaceY: 0,
    lFootTargetY: 0,
    rFootTargetY: 0,
    lFootTargetX: 0,
    lFootTargetZ: 0,
    rFootTargetX: 0,
    rFootTargetZ: 0,
    fkLHipX: 0,
    fkLHipY: 0,
    fkLHipZ: 0,
    fkLKneeX: 0.04,
    fkLFootX: 0,
    fkRHipX: 0,
    fkRHipY: 0,
    fkRHipZ: 0,
    fkRKneeX: 0.04,
    fkRFootX: 0,
    lFootIkBlend: 0,
    rFootIkBlend: 0,
    lInSwing: false,
    rInSwing: false,
    lSwingStartSurfY: 0,
    rSwingStartSurfY: 0,
    lStanceLockSurfY: 0,
    rStanceLockSurfY: 0,
    smoothStairSlope: 0,
    ikInitialized: false,
    rootPosInit: false,
    lastRootPosX: 0,
    lastRootPosZ: 0,
    lWorldPinX: 0,
    lWorldPinZ: 0,
    lPinValid: false,
    lSwingOriginX: 0,
    lSwingOriginZ: 0,
    lWasSwinging: false,
    rWorldPinX: 0,
    rWorldPinZ: 0,
    rPinValid: false,
    rSwingOriginX: 0,
    rSwingOriginZ: 0,
    rWasSwinging: false,
    landSpring: 0,
    landSpringVel: 0,
    prevLandingImpact: 0,
    ragPitch: 0,
    ragYaw: 0,
    ragRoll: 0,
    ragPitchVel: 0,
    ragYawVel: 0,
    ragRollVel: 0,
    ragSettlePitch: 0,
    ragSettleRoll: 0,
    ragInitialized: false,
    ragLandImpactRecorded: false,
    ragBounceInit: false,
    ragSlapFired: false,
    ragImpactY: 0,
    ragImpactVelY: 0,
    ragSlapAmt: 0,
    bagPitch: 0,
    bagPitchVel: 0,
    bagRoll: 0,
    bagRollVel: 0,
    bagYaw: 0,
    bagYawVel: 0,
    bagY: 0,
    bagYVel: 0,
    bagX: 0,
    bagXVel: 0,
    bagZ: 0,
    bagZVel: 0,
    prevVelX: 0,
    prevVelY: 0,
    prevVelZ: 0,
    bagPrevChestY: 0,
    bagInit: false,
    doorReachWeight: 0,
    doorReachSide: -1,
    doorHandInit: false,
    doorHandTarget: new THREE.Vector3(),
    ladderSlideBlend: 0,
    combatGuardBlend: 0,
    armSpringInit: false,
    lArmSpringPos: new THREE.Vector3(0.08, 0.175, 0.21),
    lArmSpringVel: new THREE.Vector3(),
    rArmSpringPos: new THREE.Vector3(-0.095, 0.155, 0.145),
    rArmSpringVel: new THREE.Vector3(),
    combatTorsoPitchSpring: 0,
    combatTorsoPitchVel: 0,
    combatTorsoYawSpring: 0,
    combatTorsoYawVel: 0,
    combatPrevVelX: 0,
    combatPrevVelZ: 0,
    combatVelInit: false,
    lStandFootOffX: 0,
    lStandFootOffZ: 0,
    rStandFootOffX: 0,
    rStandFootOffZ: 0,
    lStandStepLiftY: 0,
    rStandStepLiftY: 0,
    standLFootPitch: 0,
    standRFootPitch: 0,
    standLFootYaw: 0.07,
    standRFootYaw: -0.07,
    armPoseInit: false,
    lHandPitchSpring: -0.16,
    lHandYawSpring: -0.56,
    lHandRollSpring: 0.10,
    rHandPitchSpring: -0.14,
    rHandYawSpring: 0.62,
    rHandRollSpring: -0.12,
    lArmPole: new THREE.Vector3(0.30, -0.84, 0.24),
    rArmPole: new THREE.Vector3(-0.22, -0.94, 0.16),
    combatDriveFiredStrikeId: 0,
    lastCombatStrikeId: 0,
    combatStanceBlend: 1,
    combatStepStrikeId: -1,
    combatStrikeSwitchedStance: false,
    combatStrikeLeadIsLeft: true,
    lastCombatImpactSeq: 0,
    landRollStartPitch: 0,
    lastKickStrikeId: 0,
    lastKickImpactSeq: 0,
    kickHitActive: false,
    kickHitAtP: 1,
    kickHitPointWorld: new THREE.Vector3(),
    kickHitNormalWorld: new THREE.Vector3(0, 0, -1),
    rLegRecoilPos: new THREE.Vector3(),
    rLegRecoilVel: new THREE.Vector3(),
    lKickBlend: 0,
    rKickBlend: 0,
    lKickRelTarget: new THREE.Vector3(),
    rKickRelTarget: new THREE.Vector3(),
    lKickShinPitch: 0,
    rKickShinPitch: 0,
  };
}

export function updatePlayerAnimation(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  input: AnimPoseInput
): void {
  const {
    state,
    moveBlendRatio,
    sprintMeter,
    velX,
    velZ,
    verticalSpeed,
    yawRate,
    muscle,
    fat,
    dt,
    playerWorldY,
    physicsWorldY,
    landingImpact,
    landingImpactSide,
    landHardDuration,
    landRollKind = 'PARKOUR',
    rollJumpPrimed = false,
    ragdollDirX,
    ragdollDirZ,
    ragdollOnGround,
    ragdollRecoverTime,
    ragdollRecoverDuration,
    ragdollImpactSpeed,
    ladder,
    doorReach,
    doorBargeProgress = 0,
    doorBargeSide = -1,
    doorBargeStrength = 1,
    combatGuard = false,
    punchProgress = 0,
    punchType = 'RIGHT_CROSS',
    combatTargetWorld = null,
    combatStrikeId = 0,
    combatStanceSign = 1,
    combatImpactSeq = 0,
    combatImpactSide = -1,
    combatImpactDirWorld = null,
    combatImpactStrength = 0,
    combatTargetLower = false,
    sampleSurfaceHeight,
    resolveFootClearance,
    sampleKickObstacle,
    updateDuffelPhysics,
  } = input;

  if (state !== anim.lastState) {
    const prev = anim.lastState;
    const isAction = (s: MovementState) =>
      s === 'CROUCH_IDLE' ||
      s === 'CROUCH_WALK' ||
      s === 'LADDER_CLIMB' ||
      s === 'RAGDOLL_FALL' ||
      s === 'JUMP' ||
      s === 'FALL' ||
      s === 'EXHAUSTED' ||
      s === 'EXHAUSTED_WALK';
    if (prev === 'LAND_HARD' && state !== 'LAND_HARD') {
      const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
      joints.rollPivot.rotation.x = wrapPi(joints.rollPivot.rotation.x);
      joints.rollPivot.rotation.y = wrapPi(joints.rollPivot.rotation.y);
      joints.rollPivot.rotation.z = wrapPi(joints.rollPivot.rotation.z);
    }
    if (state === 'LAND_HARD') {
      anim.landRollStartPitch =
        prev === 'JUMP' || prev === 'FALL'
          ? THREE.MathUtils.clamp(joints.rollPivot.rotation.x, 0, 1.55)
          : 0;
    } else {
      anim.landRollStartPitch = 0;
    }
    let transDur = 0.24;
    if (
      state === 'JUMP_LAUNCH' ||
      state === 'LAND_HARD' ||
      state === 'SKID_TURN' ||
      state === 'WALL_SLAM'
    ) {
      transDur = state === 'WALL_SLAM' ? 0.05 : 0.08;
    } else if (prev === 'LAND_HARD') {
      transDur = 0.16;
    } else if (prev === 'JUMP' && state === 'FALL') {
      transDur = 0.12;
    } else if (state === 'CLIMB' || state === 'CLIMB_VAULT') {
      transDur = 0.09;
    } else if (
      (prev === 'JUMP' || prev === 'FALL') &&
      (state === 'WALK' || state === 'RUN' || state === 'SPRINT' || state === 'TAP_SPRINT')
    ) {
      transDur = 0.14;
    } else if ((prev === 'WALK' && state === 'RUN') || (prev === 'RUN' && state === 'WALK')) {
      transDur = 0.22;
    } else if (isAction(state) || isAction(prev)) {
      transDur = 0.26;
    }
    anim.transitionDuration = transDur;
    anim.transitionTimer = transDur;
    anim.stateTime = 0;
    anim.lastState = state;
    if (state !== 'RAGDOLL_FALL') {
      anim.ragInitialized = false;
      anim.ragLandImpactRecorded = false;
      anim.ragBounceInit = false;
      anim.ragSlapFired = false;
      anim.ragImpactY = 0;
      anim.ragImpactVelY = 0;
      anim.ragSlapAmt = 0;
    }
  } else {
    anim.stateTime += dt;
  }
  if (anim.transitionTimer > 0) {
    anim.transitionTimer = Math.max(0, anim.transitionTimer - dt);
  }
  anim.idleTime += dt;
  anim.ladderSlideBlend = THREE.MathUtils.damp(
    anim.ladderSlideBlend,
    state === 'LADDER_CLIMB' && ladder?.sliding ? 1 : 0,
    12,
    dt
  );
  if (anim.ladderSlideBlend < 0.004) anim.ladderSlideBlend = 0;

  resetTargets();

  const muscleFactor = muscle / 100;
  const fatFactor = fat / 100;
  const latFlare = 0.048 + muscleFactor * 0.155 + fatFactor * 0.21;
  TARGET.lShoulderZ = latFlare;
  TARGET.rShoulderZ = -latFlare;

  let blendLambda = 16;
  let climbHandWeight = 0;
  let climbLeftHandWeight = -1;
  let climbRightHandWeight = -1;
  let climbHandPitch = 0;
  let useDirectRagdollOrientation = false;
  let useDirectRagdollHeight = false;

  let footIkMode: 'NONE' | 'STAND' | 'GAIT' | 'CLIMB_LOW' | 'CLIMB_TALL' = 'NONE';
  let kineticGaitWeight = 0;
  let kineticCrouching = false;
  let kineticAmplitude = 1;
  let kineticPoleOutward = 0.03;
  let kineticDuty = 0.56;
  let kineticRunMix = 0;

  // Track smooth speed & body-relative movement direction for fluid locomotion blending
  const horizSpeed = input.forceSpeed !== undefined ? input.forceSpeed : Math.hypot(velX, velZ);
  anim.smoothSpeed =
    input.forceSpeed !== undefined
      ? input.forceSpeed
      : THREE.MathUtils.damp(anim.smoothSpeed, horizSpeed, 11, dt);

  if (input.forceMoveFwd !== undefined && input.forceMoveLeft !== undefined) {
    anim.smoothMoveFwd = input.forceMoveFwd;
    anim.smoothMoveLeft = input.forceMoveLeft;
  } else if (horizSpeed > 0.14) {
    const rootYaw = joints.root.rotation.y;
    const sinY = Math.sin(rootYaw);
    const cosY = Math.cos(rootYaw);
    const invSpeed = 1 / horizSpeed;
    const rawFwd = THREE.MathUtils.clamp((velX * sinY + velZ * cosY) * invSpeed, -1, 1);
    const rawLeft = THREE.MathUtils.clamp((velX * cosY - velZ * sinY) * invSpeed, -1, 1);
    anim.smoothMoveFwd = THREE.MathUtils.damp(anim.smoothMoveFwd, rawFwd, 12, dt);
    anim.smoothMoveLeft = THREE.MathUtils.damp(anim.smoothMoveLeft, rawLeft, 12, dt);
  } else {
    anim.smoothMoveFwd = THREE.MathUtils.damp(anim.smoothMoveFwd, 1, 7, dt);
    anim.smoothMoveLeft = THREE.MathUtils.damp(anim.smoothMoveLeft, 0, 7, dt);
  }

  // Detect stair/ramp slope along travel direction (+ = ascending, - = descending)
  let rawStairSlope = 0;
  if (
    sampleSurfaceHeight &&
    (horizSpeed > 0.08 ||
      state === 'WALK' ||
      state === 'RUN' ||
      state === 'CROUCH_WALK' ||
      state === 'EXHAUSTED_WALK')
  ) {
    const rootYaw = joints.root.rotation.y;
    const sinY = Math.sin(rootYaw);
    const cosY = Math.cos(rootYaw);
    const tDirX = sinY * anim.smoothMoveFwd + cosY * anim.smoothMoveLeft;
    const tDirZ = cosY * anim.smoothMoveFwd - sinY * anim.smoothMoveLeft;
    const tLen = Math.hypot(tDirX, tDirZ);
    if (tLen > 0.05) {
      const dx = tDirX / tLen;
      const dz = tDirZ / tLen;
      _travelDirWorld.set(dx, 0, dz);
      const rx = joints.root.position.x;
      const rz = joints.root.position.z;
      const refY = Math.max(playerWorldY, physicsWorldY);
      const hAhead = sampleSurfaceHeight(rx + dx * 0.44, rz + dz * 0.44, refY);
      const hBehind = sampleSurfaceHeight(rx - dx * 0.44, rz - dz * 0.44, refY);
      const validAhead = hAhead >= refY - 0.54 && hAhead <= refY + 0.42 ? hAhead : refY;
      const validBehind = hBehind >= refY - 0.54 && hBehind <= refY + 0.42 ? hBehind : refY;
      rawStairSlope = THREE.MathUtils.clamp((validAhead - validBehind) / 0.88, -1, 1);
      if (Math.abs(rawStairSlope) < 0.08) rawStairSlope = 0;
    }
  } else {
    _travelDirWorld.set(Math.sin(joints.root.rotation.y), 0, Math.cos(joints.root.rotation.y));
  }
  anim.smoothStairSlope = THREE.MathUtils.damp(anim.smoothStairSlope, rawStairSlope, 10, dt);

  switch (state) {
    case 'IDLE': {
      // Relaxed GTA San Andreas street stance with subtle organic weight shift & breath lag
      const breath = Math.sin(anim.idleTime * 1.65);
      const breathLag = Math.sin(anim.idleTime * 1.65 - 0.45);
      const sway = Math.sin(anim.idleTime * 0.68);
      TARGET.pelvisX = -0.011 + sway * 0.007;
      TARGET.pelvisY = -0.012 + breath * 0.005;
      TARGET.pelvisRoll = -0.014 + sway * 0.018;
      TARGET.pelvisYaw = -0.11 + sway * 0.025;
      TARGET.spineYaw = 0.065 - sway * 0.015;
      TARGET.spinePitch = 0.018 - muscleFactor * 0.018;
      TARGET.chestPitch = 0.016 - muscleFactor * 0.042 + breath * 0.013;
      TARGET.chestYaw = 0.045;
      TARGET.chestRoll = 0.01 - sway * 0.012;
      TARGET.headYaw = 0.03 + anim.headLookYaw * 0.58;
      TARGET.headPitch = breath * 0.014;

      TARGET.lShoulderX = 0.025 + breathLag * 0.016;
      TARGET.rShoulderX = -0.035 + breathLag * 0.016;
      TARGET.lElbowX = -0.26 + breathLag * 0.025;
      TARGET.rElbowX = -0.22 - breathLag * 0.02;
      TARGET.lHandX = 0.08 + breathLag * 0.02;
      TARGET.rHandX = 0.06 - breathLag * 0.02;

      TARGET.lHipX = -0.055;
      TARGET.lHipY = 0.04;
      TARGET.lHipZ = 0.024;
      TARGET.lKneeX = 0.1;
      TARGET.lFootX = -0.04;

      TARGET.rHipX = 0.055;
      TARGET.rHipY = -0.04;
      TARGET.rHipZ = -0.024;
      TARGET.rKneeX = 0.07;
      TARGET.rFootX = -0.045;

      blendLambda = 9.5;
      footIkMode = 'STAND';
      break;
    }

    case 'IDLE_QUIRK': {
      const prog = THREE.MathUtils.clamp(anim.stateTime / 2.2, 0, 1);
      const envelope = Math.sin(prog * Math.PI);
      const look = Math.sin(prog * Math.PI * 2);

      TARGET.pelvisY = -0.014;
      TARGET.pelvisYaw = -0.15;
      TARGET.spineYaw = 0.1;
      TARGET.lHipX = -0.05;
      TARGET.lHipY = 0.035;
      TARGET.lHipZ = 0.022;
      TARGET.lKneeX = 0.11;
      TARGET.rHipX = 0.05;
      TARGET.rHipY = -0.035;
      TARGET.rHipZ = -0.022;
      TARGET.rKneeX = 0.08;
      TARGET.lElbowX = -0.22;
      TARGET.rElbowX = -0.19;

      if (anim.idleQuirkType % 2 === 0) {
        TARGET.headYaw = look * 0.24;
        TARGET.chestYaw = 0.04 + look * 0.045;
      } else {
        const lift =
          THREE.MathUtils.smoothstep(prog, 0.08, 0.28) * (1 - THREE.MathUtils.smoothstep(prog, 0.72, 0.94));
        const scratch = Math.sin(anim.stateTime * 11.0) * 0.08 * lift;
        TARGET.headYaw = -0.12 * envelope;
        TARGET.headPitch = 0.08 * envelope;
        TARGET.rShoulderX = -1.68 * lift + scratch * 0.35;
        TARGET.rShoulderZ = -latFlare - 0.14 * lift;
        TARGET.rElbowX = -0.19 - 1.48 * lift + scratch;
        TARGET.rHandX = 0.25 * lift;
      }
      blendLambda = 8;
      footIkMode = 'STAND';
      break;
    }

    case 'WALK':
    case 'RUN': {
      // Continuous San Andreas swagger + 2D directional Foot-Kinetics locomotion (fwd, back, left, right, diagonals)
      const speedVal = Math.max(anim.smoothSpeed, moveBlendRatio * 0.72);
      const backMix = THREE.MathUtils.smoothstep(-anim.smoothMoveFwd, 0.12, 0.55);
      const strafeMix = THREE.MathUtils.clamp(Math.abs(anim.smoothMoveLeft) * 1.15, 0, 1);
      const strafeDom = THREE.MathUtils.clamp(
        Math.abs(anim.smoothMoveLeft) - Math.abs(anim.smoothMoveFwd) * 0.45,
        0,
        1
      );

      // Backward movement is strictly capped to walk (no running backwards)
      const rawRunMix =
        state === 'WALK'
          ? THREE.MathUtils.smoothstep(speedVal, 1.5, 2.95) * 0.25
          : THREE.MathUtils.smoothstep(speedVal, 1.38, 2.95);
      const runMix = rawRunMix * (1 - backMix * 0.96);

      const walkAmp = THREE.MathUtils.clamp(speedVal / 1.18, 0.42, 1.02);
      const amp = THREE.MathUtils.lerp(walkAmp, 1.0, runMix);

      const dutyStance = THREE.MathUtils.lerp(0.56, 0.42, runMix);
      const strideFwdCur = THREE.MathUtils.lerp(0.305, 0.39, runMix);
      const strideBackCur = 0.265;
      const strideSideCur = THREE.MathUtils.lerp(0.185, 0.255, runMix);

      // Match gait cadence cleanly to ground travel speed so planted feet never slide
      const baseFreq = THREE.MathUtils.clamp(
        computeSpeedMatchedGaitFreq(
          Math.max(0.45, speedVal),
          anim.smoothMoveFwd,
          anim.smoothMoveLeft,
          strideFwdCur,
          strideBackCur,
          strideSideCur,
          dutyStance,
          amp
        ),
        3.8,
        16.5
      );
      anim.gaitPhase += dt * baseFreq;

      // In computeFootKineticStep: left foot is at +stride when cos(phase)=+1 and mid-stance when sin(phase)=+1
      const s = Math.sin(anim.gaitPhase);
      const c = Math.cos(anim.gaitPhase);
      const sTorso = Math.sin(anim.gaitPhase - 0.18);
      const cTorso = Math.cos(anim.gaitPhase - 0.18);
      const cArm = Math.cos(anim.gaitPhase - 0.24);
      const sElbow = Math.sin(anim.gaitPhase - 0.42);
      const cWrist = Math.cos(anim.gaitPhase - 0.56);

      // Direction sign flips upper-body swing naturally when backpedaling
      const fwdSwingSign = THREE.MathUtils.lerp(1, -0.78, backMix) * (1 - strafeDom * 0.62);
      const dirLeft = anim.smoothMoveLeft;

      // Walk upper-body & pelvis targets (lower pelvis guarantees knees stay flexed at full stride reach)
      const wPelvisX = s * 0.022 * amp + dirLeft * 0.014 * strafeMix;
      const wPelvisY =
        -0.072 +
        Math.abs(s) * 0.024 * amp -
        backMix * 0.014 -
        strafeDom * 0.01;
      const wPelvisRoll =
        -s * 0.036 * amp + dirLeft * 0.058 * strafeDom;
      const wPelvisYaw =
        c * 0.105 * amp * fwdSwingSign + dirLeft * 0.26 * strafeDom;

      const wSpinePitch =
        THREE.MathUtils.lerp(0.024 - muscleFactor * 0.012, -0.052, backMix) +
        strafeDom * 0.022;
      const wSpineYaw = -dirLeft * 0.13 * strafeDom;
      const wChestPitch =
        THREE.MathUtils.lerp(0.014 - muscleFactor * 0.03, -0.018, backMix);
      const wChestYaw =
        -cTorso * 0.135 * amp * fwdSwingSign +
        backMix * 0.08 -
        dirLeft * 0.14 * strafeDom;
      const wChestRoll =
        sTorso * 0.03 * amp - dirLeft * 0.042 * strafeDom;

      const wHeadPitch = THREE.MathUtils.lerp(-0.012, 0.04, backMix);
      const wHeadYaw =
        backMix * 0.16 + anim.headLookYaw * THREE.MathUtils.lerp(0.5, 0.35, backMix);

      // Fallback FK leg targets (Foot Kinetics IK overrides hips/knees/ankles with exact 2-bone IK)
      const wLHipX = -c * 0.38 * amp * fwdSwingSign;
      const wLKneeX = 0.14 + Math.max(0, -s) * 0.42 * amp;
      const wLFootX = c * 0.18 * amp * fwdSwingSign;
      const wRHipX = c * 0.38 * amp * fwdSwingSign;
      const wRKneeX = 0.14 + Math.max(0, s) * 0.42 * amp;
      const wRFootX = -c * 0.18 * amp * fwdSwingSign;

      // Expressive arms: forward swagger vs backward balance guard vs sideways lateral counter-balance
      const armAmp = THREE.MathUtils.lerp(0.3, 0.2, backMix) * (1 - strafeDom * 0.45);
      const wArmBaseX = THREE.MathUtils.lerp(0.015, -0.08, backMix) - strafeDom * 0.04;
      const wElbowBase = THREE.MathUtils.lerp(-0.24, -0.46, backMix) - strafeDom * 0.12;
      const wLShoulderX = cArm * armAmp * amp + wArmBaseX;
      const wLElbowX = wElbowBase - Math.max(0, -sElbow) * 0.12 * amp;
      const wLHandX = 0.07 + cWrist * 0.07 * amp;
      const wRShoulderX = -cArm * armAmp * amp + wArmBaseX;
      const wRElbowX = wElbowBase - Math.max(0, sElbow) * 0.12 * amp;
      const wRHandX = 0.07 - cWrist * 0.07 * amp;

      // Run targets (forward / diagonal / sideways jog; backward never reaches run)
      const rPelvisX = s * 0.024 + anim.turnLean * 0.016;
      const rPelvisY = -0.106 + Math.abs(s) * 0.044;
      const rPelvisRoll = -s * 0.042 + anim.turnLean * 0.11 + dirLeft * 0.05 * strafeDom;
      const rPelvisYaw = c * 0.135 * (1 - strafeDom * 0.5) + dirLeft * 0.32 * strafeDom;
      const rSpinePitch = 0.105 * (1 - strafeDom * 0.35);
      const rChestPitch = 0.032 - muscleFactor * 0.02;
      const rChestYaw = -cTorso * 0.19 * (1 - strafeDom * 0.45) - dirLeft * 0.18 * strafeDom;
      const rChestRoll = sTorso * 0.036 - anim.turnLean * 0.06 - dirLeft * 0.04 * strafeDom;
      const rHeadPitch = -0.09;

      const rSagScale = 1 - strafeDom * 0.46;
      const rLHipX = -c * 0.67 * rSagScale - 0.045;
      const rLKneeX = Math.max(0.14, 0.38 - s * 0.5 + Math.max(0, -c) * 0.14);
      const rLFootX = c * 0.25 - s * 0.07 - 0.06;
      const rRHipX = c * 0.67 * rSagScale - 0.045;
      const rRKneeX = Math.max(0.14, 0.38 + s * 0.5 + Math.max(0, c) * 0.14);
      const rRFootX = -c * 0.25 + s * 0.07 - 0.06;

      const rLShoulderX = cArm * 0.54 * rSagScale + 0.04;
      const rLElbowX = -0.58 - Math.max(0, -sElbow) * 0.3 + Math.max(0, sElbow) * 0.14;
      const rLHandX = 0.06 + cWrist * 0.11;
      const rRShoulderX = -cArm * 0.54 * rSagScale + 0.04;
      const rRElbowX = -0.58 - Math.max(0, sElbow) * 0.3 + Math.max(0, -sElbow) * 0.14;
      const rRHandX = 0.06 - cWrist * 0.11;

      const L = THREE.MathUtils.lerp;
      TARGET.pelvisX = L(wPelvisX, rPelvisX, runMix);
      TARGET.pelvisY = L(wPelvisY, rPelvisY, runMix);
      TARGET.pelvisRoll = L(wPelvisRoll, rPelvisRoll, runMix);
      TARGET.pelvisYaw = L(wPelvisYaw, rPelvisYaw, runMix);
      const stairLean = anim.smoothStairSlope * 0.14;
      TARGET.spinePitch = L(wSpinePitch, rSpinePitch, runMix) + stairLean;
      TARGET.spineYaw = L(wSpineYaw, -dirLeft * 0.14 * strafeDom, runMix);
      TARGET.chestPitch = L(wChestPitch, rChestPitch, runMix) + stairLean * 0.35;
      TARGET.chestYaw = L(wChestYaw, rChestYaw, runMix);
      TARGET.chestRoll = L(wChestRoll, rChestRoll, runMix);
      TARGET.headPitch = L(wHeadPitch, rHeadPitch, runMix) - stairLean * 0.65;
      TARGET.headYaw = L(wHeadYaw, anim.headLookYaw * 0.35, runMix);

      const footOutBias = L(0.055, 0.03, runMix);
      TARGET.lHipX = L(wLHipX, rLHipX, runMix);
      TARGET.lHipY = footOutBias;
      TARGET.lHipZ = 0.024 + Math.max(0, c * dirLeft) * 0.18 * strafeDom;
      TARGET.lKneeX = L(wLKneeX, rLKneeX, runMix);
      TARGET.lFootX = L(wLFootX, rLFootX, runMix);

      TARGET.rHipX = L(wRHipX, rRHipX, runMix);
      TARGET.rHipY = -footOutBias;
      TARGET.rHipZ = -0.024 - Math.max(0, -c * dirLeft) * 0.18 * strafeDom;
      TARGET.rKneeX = L(wRKneeX, rRKneeX, runMix);
      TARGET.rFootX = L(wRFootX, rRFootX, runMix);

      const armFlareExtra = backMix * 0.045 + strafeDom * 0.065;
      TARGET.lShoulderX = L(wLShoulderX, rLShoulderX, runMix);
      TARGET.lShoulderZ = latFlare + armFlareExtra + L(0, 0.02, runMix) + s * 0.018 * (1 - runMix * 0.4);
      TARGET.lElbowX = L(wLElbowX, rLElbowX, runMix);
      TARGET.lHandX = L(wLHandX, rLHandX, runMix);

      TARGET.rShoulderX = L(wRShoulderX, rRShoulderX, runMix);
      TARGET.rShoulderZ = -latFlare - armFlareExtra - L(0, 0.02, runMix) + s * 0.018 * (1 - runMix * 0.4);
      TARGET.rElbowX = L(wRElbowX, rRElbowX, runMix);
      TARGET.rHandX = L(wRHandX, rRHandX, runMix);

      blendLambda = L(13.5, 17.5, runMix);
      footIkMode = 'GAIT';
      kineticGaitWeight = 1.0;
      kineticCrouching = false;
      kineticAmplitude = amp;
      kineticPoleOutward = 0.035 + strafeDom * 0.065;
      kineticDuty = dutyStance;
      kineticRunMix = runMix;
      break;
    }

    case 'SPRINT':
    case 'TAP_SPRINT': {
      const sprintBonus = Math.max(0, sprintMeter / 5.0 - 1.0);
      const isTap = state === 'TAP_SPRINT';
      const sprintSpeed = Math.max(isTap ? 5.6 : 4.5, anim.smoothSpeed);
      const sprintDuty = 0.35;
      const sprintStride = 0.415;
      const freq = THREE.MathUtils.clamp(
        computeSpeedMatchedGaitFreq(
          sprintSpeed,
          anim.smoothMoveFwd,
          anim.smoothMoveLeft,
          sprintStride,
          0.265,
          0.26,
          sprintDuty,
          1.0
        ),
        11.0,
        18.2
      );
      anim.gaitPhase += dt * freq;

      // Aligned strictly with computeFootKineticStep: c=+1 left foot leads, s=+1 left mid-stance
      const s = Math.sin(anim.gaitPhase);
      const c = Math.cos(anim.gaitPhase);
      const cTorso = Math.cos(anim.gaitPhase - 0.2);
      const cArm = Math.cos(anim.gaitPhase - 0.26);
      const sElbow = Math.sin(anim.gaitPhase - 0.52);
      const sWrist = Math.sin(anim.gaitPhase - 0.62);

      TARGET.pelvisX = s * 0.026 + anim.turnLean * 0.02;
      TARGET.pelvisY = -0.125 + Math.abs(s) * 0.056;
      TARGET.pelvisYaw = c * 0.165;
      TARGET.pelvisRoll = -s * 0.038 + anim.turnLean * 0.17;
      TARGET.spinePitch = (isTap ? 0.28 : 0.22) + anim.smoothStairSlope * 0.12;
      TARGET.chestPitch = 0.09;
      TARGET.chestYaw = -cTorso * 0.24;
      TARGET.chestRoll = s * 0.034 - anim.turnLean * 0.08;
      TARGET.headPitch = isTap ? -0.24 : -0.19;

      const stride = 0.92 + sprintBonus * 0.14;
      TARGET.lHipX = -c * stride - 0.1;
      TARGET.lKneeX = Math.max(0.14, 0.48 - s * 0.64);
      TARGET.lFootX = c * 0.3 - 0.1;

      TARGET.rHipX = c * stride - 0.1;
      TARGET.rKneeX = Math.max(0.14, 0.48 + s * 0.64);
      TARGET.rFootX = -c * 0.3 - 0.1;

      const armSwing = 0.88 + sprintBonus * 0.14;
      TARGET.lShoulderX = cArm * armSwing;
      TARGET.lElbowX = -0.58 - Math.max(0, -sElbow) * 0.36 + Math.max(0, sElbow) * 0.12;
      TARGET.lHandX = 0.06 + sWrist * 0.14;
      TARGET.rShoulderX = -cArm * armSwing;
      TARGET.rElbowX = -0.58 - Math.max(0, sElbow) * 0.36 + Math.max(0, -sElbow) * 0.12;
      TARGET.rHandX = 0.06 - sWrist * 0.14;
      blendLambda = 20;
      footIkMode = 'GAIT';
      kineticGaitWeight = 1.0;
      kineticCrouching = false;
      kineticAmplitude = 1.0;
      kineticPoleOutward = 0.045;
      kineticDuty = sprintDuty;
      kineticRunMix = 1.0;
      break;
    }

    case 'SKID_TURN': {
      TARGET.pelvisY = -0.13;
      TARGET.spinePitch = 0.22;
      TARGET.chestYaw = 0.3;
      TARGET.headPitch = -0.16;
      TARGET.lHipX = -0.42;
      TARGET.lKneeX = 0.52;
      TARGET.rHipX = 0.32;
      TARGET.rKneeX = 0.32;
      TARGET.lShoulderX = 0.42;
      TARGET.lShoulderZ = 0.38;
      TARGET.lElbowX = -0.65;
      TARGET.rShoulderX = -0.42;
      TARGET.rShoulderZ = -0.38;
      TARGET.rElbowX = -0.65;
      blendLambda = 20;
      footIkMode = 'STAND';
      break;
    }

    case 'EXHAUSTED': {
      const pant = Math.sin(anim.idleTime * 6.5);
      TARGET.pelvisY = -0.1;
      TARGET.spinePitch = 0.44 + pant * 0.04;
      TARGET.chestPitch = 0.22 + pant * 0.05;
      TARGET.headPitch = -0.34;
      TARGET.lShoulderX = -0.52;
      TARGET.lElbowX = -0.58;
      TARGET.rShoulderX = -0.52;
      TARGET.rElbowX = -0.58;
      TARGET.lHipX = -0.32;
      TARGET.lKneeX = 0.48;
      TARGET.rHipX = -0.2;
      TARGET.rKneeX = 0.35;
      blendLambda = 10;
      footIkMode = 'STAND';
      break;
    }

    case 'EXHAUSTED_WALK': {
      const exSpd = Math.max(0.85, anim.smoothSpeed || 1.35);
      const exDuty = 0.58;
      const freq = THREE.MathUtils.clamp(
        computeSpeedMatchedGaitFreq(
          exSpd,
          anim.smoothMoveFwd,
          anim.smoothMoveLeft,
          0.285,
          0.25,
          0.175,
          exDuty,
          0.92
        ),
        5.5,
        12.5
      );
      anim.gaitPhase += dt * freq;
      const s = Math.sin(anim.gaitPhase);
      const c = Math.cos(anim.gaitPhase);
      const pant = Math.sin(anim.idleTime * 6.2);
      const backMix = THREE.MathUtils.smoothstep(-anim.smoothMoveFwd, 0.12, 0.55);
      const strafeDom = THREE.MathUtils.clamp(
        Math.abs(anim.smoothMoveLeft) - Math.abs(anim.smoothMoveFwd) * 0.45,
        0,
        1
      );
      const fwdSwingSign = THREE.MathUtils.lerp(1, -0.75, backMix) * (1 - strafeDom * 0.55);

      TARGET.pelvisX = s * 0.024;
      TARGET.pelvisY = -0.105 + Math.abs(s) * 0.026;
      TARGET.pelvisRoll = -s * 0.058 + anim.smoothMoveLeft * 0.04 * strafeDom;
      TARGET.pelvisYaw = c * 0.095 * fwdSwingSign + anim.smoothMoveLeft * 0.18 * strafeDom;
      TARGET.spinePitch = THREE.MathUtils.lerp(0.36, 0.18, backMix) + pant * 0.03;
      TARGET.chestPitch = THREE.MathUtils.lerp(0.18, 0.08, backMix) + pant * 0.035;
      TARGET.chestYaw = -c * 0.13 * fwdSwingSign - anim.smoothMoveLeft * 0.12 * strafeDom;
      TARGET.headPitch = THREE.MathUtils.lerp(-0.3, -0.14, backMix);

      TARGET.lHipX = -c * 0.3 * fwdSwingSign - 0.1;
      TARGET.lKneeX = Math.max(0.18, 0.38 - s * 0.3);
      TARGET.lFootX = c * 0.14 * fwdSwingSign - 0.12;

      TARGET.rHipX = c * 0.3 * fwdSwingSign - 0.1;
      TARGET.rKneeX = Math.max(0.18, 0.38 + s * 0.3);
      TARGET.rFootX = -c * 0.14 * fwdSwingSign - 0.12;

      TARGET.lShoulderX = 0.14 + c * 0.22;
      TARGET.lElbowX = -0.28;
      TARGET.rShoulderX = 0.14 - c * 0.22;
      TARGET.rElbowX = -0.28;

      blendLambda = 12;
      footIkMode = 'GAIT';
      kineticGaitWeight = 0.96;
      kineticCrouching = false;
      kineticAmplitude = 0.92;
      kineticPoleOutward = 0.04;
      kineticDuty = exDuty;
      kineticRunMix = 0;
      break;
    }

    case 'CROUCH_IDLE': {
      // Deeper crouch & more angled forward/side torso rotation
      const breath = Math.sin(anim.idleTime * 2.3);
      TARGET.pelvisY = -0.51 + breath * 0.008;
      TARGET.pelvisYaw = -0.24;
      TARGET.spinePitch = 0.56;
      TARGET.spineYaw = 0.08;
      TARGET.chestPitch = 0.24;
      TARGET.chestYaw = 0.16;
      TARGET.headPitch = -0.62;
      TARGET.headYaw = anim.headLookYaw * 0.35 - 0.08;
      TARGET.lHipX = -1.26;
      TARGET.lHipZ = 0.1;
      TARGET.lKneeX = 2.18;
      TARGET.lFootX = -0.92;
      TARGET.rHipX = -1.08;
      TARGET.rHipZ = -0.1;
      TARGET.rKneeX = 2.02;
      TARGET.rFootX = -0.94;
      TARGET.lShoulderX = -0.28;
      TARGET.lElbowX = -0.92;
      TARGET.rShoulderX = -0.28;
      TARGET.rElbowX = -0.92;
      blendLambda = 14;
      footIkMode = 'STAND';
      kineticPoleOutward = 0.16;
      break;
    }

    case 'CROUCH_WALK': {
      // Directional stealth crouch walk (forward, backward, sideways, diagonals) driven by Foot Kinetics IK
      const backMix = THREE.MathUtils.smoothstep(-anim.smoothMoveFwd, 0.12, 0.55);
      const strafeDom = THREE.MathUtils.clamp(
        Math.abs(anim.smoothMoveLeft) - Math.abs(anim.smoothMoveFwd) * 0.45,
        0,
        1
      );
      const crouchSpd = Math.max(0.75, anim.smoothSpeed || 1.38);
      const crouchDuty = 0.58;
      const freq = THREE.MathUtils.clamp(
        computeSpeedMatchedGaitFreq(
          crouchSpd,
          anim.smoothMoveFwd,
          anim.smoothMoveLeft,
          0.255,
          0.22,
          0.16,
          crouchDuty,
          1.0
        ),
        6.0,
        14.2
      );
      anim.gaitPhase += dt * freq;
      const s = Math.sin(anim.gaitPhase);
      const c = Math.cos(anim.gaitPhase);
      const fwdSwingSign = THREE.MathUtils.lerp(1, -0.82, backMix) * (1 - strafeDom * 0.55);
      const dirLeft = anim.smoothMoveLeft;

      TARGET.pelvisX = s * 0.026 + dirLeft * 0.018 * strafeDom;
      TARGET.pelvisY =
        -0.505 +
        Math.abs(s) * 0.024 -
        backMix * 0.022 -
        strafeDom * 0.012;
      TARGET.pelvisRoll =
        -s * 0.038 + dirLeft * 0.072 * strafeDom;
      TARGET.pelvisYaw =
        THREE.MathUtils.lerp(-0.12, 0.06, backMix) +
        c * 0.14 * fwdSwingSign +
        dirLeft * 0.24 * strafeDom;

      TARGET.spinePitch = THREE.MathUtils.lerp(0.56, 0.4, backMix) + strafeDom * 0.02;
      TARGET.spineYaw = 0.05 - dirLeft * 0.12 * strafeDom;
      TARGET.chestPitch = THREE.MathUtils.lerp(0.24, 0.15, backMix);
      TARGET.chestYaw =
        THREE.MathUtils.lerp(0.12, 0.16, backMix) -
        c * 0.18 * fwdSwingSign -
        dirLeft * 0.16 * strafeDom;
      TARGET.chestRoll = s * 0.03 - dirLeft * 0.055 * strafeDom;

      TARGET.headPitch = THREE.MathUtils.lerp(-0.62, -0.45, backMix);
      TARGET.headYaw =
        backMix * 0.18 + anim.headLookYaw * THREE.MathUtils.lerp(0.35, 0.25, backMix);

      // Fallback FK crouch targets (Foot Kinetics IK overrides legs & ankles precisely)
      TARGET.lHipX = -1.22 - c * 0.34 * fwdSwingSign;
      TARGET.lHipZ = 0.09 + Math.max(0, dirLeft) * 0.06 * strafeDom;
      TARGET.lKneeX = 2.12 - s * 0.22;
      TARGET.lFootX = -0.88 + c * 0.18 * fwdSwingSign;

      TARGET.rHipX = -1.22 + c * 0.34 * fwdSwingSign;
      TARGET.rHipZ = -0.09 - Math.max(0, -dirLeft) * 0.06 * strafeDom;
      TARGET.rKneeX = 2.12 + s * 0.22;
      TARGET.rFootX = -0.88 - c * 0.18 * fwdSwingSign;

      const armSwing = THREE.MathUtils.lerp(0.3, 0.2, backMix) * (1 - strafeDom * 0.5);
      const baseShX = THREE.MathUtils.lerp(-0.24, -0.36, backMix);
      const baseElbX = THREE.MathUtils.lerp(-0.9, -1.04, backMix) + strafeDom * 0.1;
      TARGET.lShoulderX = baseShX + c * armSwing;
      TARGET.lShoulderZ = latFlare + strafeDom * 0.08 + backMix * 0.04;
      TARGET.lElbowX = baseElbX;
      TARGET.rShoulderX = baseShX - c * armSwing;
      TARGET.rShoulderZ = -latFlare - strafeDom * 0.08 - backMix * 0.04;
      TARGET.rElbowX = baseElbX;

      blendLambda = 16;
      footIkMode = 'GAIT';
      kineticGaitWeight = 1.0;
      kineticCrouching = true;
      kineticAmplitude = 1.0;
      kineticPoleOutward = 0.16;
      kineticDuty = crouchDuty;
      kineticRunMix = 0;
      break;
    }

    case 'JUMP_LAUNCH': {
      const rightFoot = anim.jumpLaunchFoot === 1;
      TARGET.pelvisY = -0.17;
      TARGET.spinePitch = 0.26;
      TARGET.lHipX = rightFoot ? -0.35 : -0.74;
      TARGET.lKneeX = rightFoot ? 0.64 : 1.18;
      TARGET.rHipX = rightFoot ? -0.74 : -0.35;
      TARGET.rKneeX = rightFoot ? 1.18 : 0.64;
      TARGET.lShoulderX = 0.36;
      TARGET.rShoulderX = 0.36;
      TARGET.lElbowX = -0.72;
      TARGET.rElbowX = -0.72;
      blendLambda = 28;
      break;
    }

    case 'JUMP': {
      if (rollJumpPrimed) {
        const diveArc = THREE.MathUtils.smoothstep(THREE.MathUtils.clamp(anim.stateTime / 0.18, 0, 1), 0, 1);
        const apexFactor = THREE.MathUtils.smoothstep(5.5 - verticalSpeed, 0.4, 5.2);
        const pitchEnv = Math.max(diveArc * 0.86, apexFactor * diveArc);

        TARGET.rollPivotY = THREE.MathUtils.lerp(0.95, 0.86, pitchEnv);
        TARGET.rollPivotX = THREE.MathUtils.lerp(0.42, 1.18, pitchEnv);
        TARGET.rollPivotYRot = 0;
        TARGET.rollPivotZ = -anim.turnLean * 0.28;

        TARGET.pelvisY = 0.02;
        TARGET.pelvisPitch = 0.02;
        TARGET.spinePitch = THREE.MathUtils.lerp(-0.10, -0.02, pitchEnv);
        TARGET.chestPitch = THREE.MathUtils.lerp(-0.06, 0.0, pitchEnv);
        TARGET.chestYaw = 0.10 * pitchEnv;
        TARGET.chestRoll = 0.05 * pitchEnv;
        TARGET.headPitch = THREE.MathUtils.lerp(-0.32, -0.68, pitchEnv);
        TARGET.headYaw = 0.06 * pitchEnv;

        TARGET.lHipX = THREE.MathUtils.lerp(-0.15, 0.28, pitchEnv);
        TARGET.lHipZ = 0.05;
        TARGET.lKneeX = THREE.MathUtils.lerp(0.48, 0.36, pitchEnv);
        TARGET.lFootX = 0.36;
        TARGET.rHipX = THREE.MathUtils.lerp(-0.38, -0.04, pitchEnv);
        TARGET.rHipZ = -0.05;
        TARGET.rKneeX = THREE.MathUtils.lerp(0.76, 0.56, pitchEnv);
        TARGET.rFootX = 0.30;

        TARGET.lShoulderX = THREE.MathUtils.lerp(-1.68, -2.20, pitchEnv);
        TARGET.lShoulderZ = latFlare + 0.18;
        TARGET.lElbowX = THREE.MathUtils.lerp(-0.42, -0.26, pitchEnv);
        TARGET.lHandX = -0.24;
        TARGET.rShoulderX = THREE.MathUtils.lerp(-1.78, -2.30, pitchEnv);
        TARGET.rShoulderZ = -latFlare - 0.14;
        TARGET.rElbowX = THREE.MathUtils.lerp(-0.38, -0.22, pitchEnv);
        TARGET.rHandX = -0.28;

        blendLambda = 28;
        break;
      }
      const rise = THREE.MathUtils.clamp(verticalSpeed / 6.1, -0.4, 1);
      const rightFoot = anim.jumpLaunchFoot === 1;
      TARGET.pelvisY = 0.06;
      TARGET.spinePitch = 0.14;
      TARGET.headPitch = -0.08;
      TARGET.lHipX = rightFoot ? -0.26 : -0.94 * Math.max(0.35, rise);
      TARGET.lKneeX = rightFoot ? 0.56 : 1.28;
      TARGET.rHipX = rightFoot ? -0.94 * Math.max(0.35, rise) : -0.26;
      TARGET.rKneeX = rightFoot ? 1.28 : 0.56;
      TARGET.lShoulderX = -0.92;
      TARGET.lShoulderZ = 0.38;
      TARGET.lElbowX = -0.62;
      TARGET.rShoulderX = -0.62;
      TARGET.rShoulderZ = -0.36;
      TARGET.rElbowX = -0.8;
      blendLambda = 20;
      break;
    }

    case 'FALL': {
      if (rollJumpPrimed) {
        const fallPrep = THREE.MathUtils.smoothstep(THREE.MathUtils.clamp(anim.stateTime / 0.24, 0, 1), 0, 1);
        const speedPrep = THREE.MathUtils.smoothstep(-verticalSpeed, 0.4, 5.0);
        const prep = Math.max(fallPrep, speedPrep * 0.85);

        TARGET.rollPivotY = THREE.MathUtils.lerp(0.86, 0.76, prep);
        TARGET.rollPivotX = THREE.MathUtils.lerp(1.18, 1.42, prep);
        TARGET.rollPivotYRot = 0;
        TARGET.rollPivotZ = -anim.turnLean * 0.20 * (1 - prep);

        TARGET.pelvisY = -0.02;
        TARGET.pelvisPitch = THREE.MathUtils.lerp(0.02, 0.14, prep);
        TARGET.spinePitch = THREE.MathUtils.lerp(-0.02, 0.24, prep);
        TARGET.spineYaw = 0.12 * prep;
        TARGET.chestPitch = THREE.MathUtils.lerp(0.0, 0.16, prep);
        TARGET.chestYaw = THREE.MathUtils.lerp(0.10, 0.20, prep);
        TARGET.chestRoll = THREE.MathUtils.lerp(0.05, 0.16, prep);
        TARGET.headPitch = THREE.MathUtils.lerp(-0.68, -0.28, prep);
        TARGET.headYaw = THREE.MathUtils.lerp(0.06, 0.36, prep);

        TARGET.lHipX = THREE.MathUtils.lerp(0.28, -0.58, prep);
        TARGET.lHipZ = 0.05;
        TARGET.lKneeX = THREE.MathUtils.lerp(0.36, 1.18, prep);
        TARGET.lFootX = THREE.MathUtils.lerp(0.36, 0.16, prep);
        TARGET.rHipX = THREE.MathUtils.lerp(-0.04, -0.46, prep);
        TARGET.rHipZ = -0.05;
        TARGET.rKneeX = THREE.MathUtils.lerp(0.56, 1.02, prep);
        TARGET.rFootX = THREE.MathUtils.lerp(0.30, 0.16, prep);

        TARGET.rShoulderX = THREE.MathUtils.lerp(-2.30, -1.52, prep);
        TARGET.rShoulderZ = -latFlare - 0.12;
        TARGET.rElbowX = THREE.MathUtils.lerp(-0.22, -0.42, prep);
        TARGET.rHandX = -0.30;
        TARGET.lShoulderX = THREE.MathUtils.lerp(-2.20, -1.16, prep);
        TARGET.lShoulderZ = latFlare + 0.16;
        TARGET.lElbowX = THREE.MathUtils.lerp(-0.26, -1.15, prep);
        TARGET.lHandX = -0.18;

        blendLambda = 28;
        break;
      }
      const flail = Math.sin(anim.stateTime * 11.5) * 0.24;
      TARGET.pelvisY = 0.02;
      TARGET.spinePitch = 0.14;
      TARGET.headPitch = 0.18;
      TARGET.lHipX = -0.48 + flail * 0.55;
      TARGET.lKneeX = 0.78 + flail * 0.25;
      TARGET.rHipX = -0.34 - flail * 0.55;
      TARGET.rKneeX = 0.64 - flail * 0.25;
      TARGET.lShoulderX = -2.05 + flail;
      TARGET.lShoulderZ = 0.56;
      TARGET.lElbowX = -0.38;
      TARGET.rShoulderX = -1.95 - flail;
      TARGET.rShoulderZ = -0.56;
      TARGET.rElbowX = -0.38;
      blendLambda = 15;
      break;
    }

    case 'LADDER_CLIMB': {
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
        blendLambda = 24;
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

        blendLambda = 26;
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
        blendLambda = 24;
      } else {
        const sb = anim.ladderSlideBlend;
        TARGET.pelvisY = THREE.MathUtils.lerp(-0.04, -0.09, sb);
        TARGET.pelvisRoll = sway * 0.045 * (1 - sb);
        TARGET.pelvisYaw = -sway * 0.06 * (1 - sb);
        TARGET.spinePitch = THREE.MathUtils.lerp(0.09, -0.08, sb);
        TARGET.chestPitch = THREE.MathUtils.lerp(0.05, 0.09, sb);
        TARGET.chestYaw = sway * 0.08 * (1 - sb);
        TARGET.headPitch = THREE.MathUtils.lerp(-0.24, 0.22, sb);
        blendLambda = 24;
      }
      break;
    }

    case 'CLIMB': {
      const p = anim.climbProgress;
      const relTop = anim.climbRelTop;
      const fromAir = anim.climbFromAir;
      const mir = anim.climbMirror;
      const vary = anim.climbVariant;

      if (anim.climbMode === 'TALL') {
        const yawTwist = mir * (0.24 + vary * 0.14);
        const rollSway = mir * (0.17 + vary * 0.08);
        if (p < 0.24) {
          climbHandWeight = THREE.MathUtils.smoothstep(p, 0.01, 0.14);
          climbHandPitch = -0.58;
          const t = THREE.MathUtils.smoothstep(p / 0.24, 0, 1);
          const airSwing = fromAir ? Math.sin(t * Math.PI) : 0;
          TARGET.pelvisY = fromAir ? 0.05 * airSwing : -0.1 * t;
          TARGET.pelvisRoll = -rollSway * 0.85 * t;
          TARGET.pelvisYaw = -yawTwist * 0.4 * t;
          TARGET.spinePitch = 0.16 * t + 0.18 * airSwing;
          TARGET.spineYaw = yawTwist * 0.35 * t;
          TARGET.chestYaw = yawTwist * 0.65 * t;
          TARGET.chestRoll = rollSway * 0.72 * t;
          TARGET.headPitch = -0.34 * t;
          TARGET.lShoulderX = -2.35 * t;
          TARGET.rShoulderX = -2.35 * t;
          TARGET.lHipX = fromAir ? 0.3 * airSwing - 0.36 * t : -0.45 * t;
          TARGET.lKneeX = fromAir ? 0.42 + 0.34 * airSwing : 0.62 * t;
          TARGET.lFootX = 0.3 * t;
          TARGET.rHipX = fromAir ? 0.38 * airSwing - 0.2 * t : -0.32 * t;
          TARGET.rKneeX = fromAir ? 0.56 + 0.38 * airSwing : 0.46 * t;
          TARGET.rFootX = 0.26 * t;
        } else if (p < 0.58) {
          climbHandWeight = 1.0;
          climbHandPitch = -0.78;
          const t = THREE.MathUtils.smoothstep((p - 0.24) / 0.34, 0, 1);
          const brace = Math.sin(t * Math.PI);
          const swayWave = Math.sin(t * Math.PI * 1.35);
          TARGET.pelvisY = THREE.MathUtils.lerp(fromAir ? 0.0 : -0.1, 0.0, t);
          TARGET.pelvisYaw = -yawTwist * 0.78 * swayWave;
          TARGET.pelvisRoll = -rollSway * 1.12 * brace;
          TARGET.spinePitch = THREE.MathUtils.lerp(0.16, 0.45, t);
          TARGET.spineYaw = yawTwist * 0.48 * swayWave;
          TARGET.chestPitch = 0.1 * t;
          TARGET.chestYaw = yawTwist * 1.25 * swayWave;
          TARGET.chestRoll = rollSway * 1.05 * brace;
          TARGET.headPitch = THREE.MathUtils.lerp(-0.34, -0.22, t);
          TARGET.lHipX = -0.58 - brace * (0.3 + vary * 0.12);
          TARGET.lKneeX = 0.78 + brace * 0.46;
          TARGET.lFootX = 0.32;
          TARGET.rHipX = -0.38 - Math.sin(t * Math.PI * 0.72) * 0.24;
          TARGET.rKneeX = 0.58 + t * 0.44;
          TARGET.rFootX = 0.28;
        } else {
          climbHandWeight = 1.0 - THREE.MathUtils.smoothstep(p, 0.72, 0.88);
          climbHandPitch = -1.05;
          const t = THREE.MathUtils.smoothstep((p - 0.58) / 0.42, 0, 1);
          const stepArc = Math.sin(t * Math.PI);
          TARGET.pelvisY = -0.22 * (1 - t) * (1 - t);
          TARGET.pelvisYaw = yawTwist * 0.58 * stepArc - 0.14 * t;
          TARGET.pelvisRoll = rollSway * 1.02 * stepArc;
          TARGET.spinePitch = THREE.MathUtils.lerp(0.44, 0.04, t);
          TARGET.spineYaw = -yawTwist * 0.32 * stepArc;
          TARGET.chestYaw = -yawTwist * 0.65 * stepArc + 0.06 * t;
          TARGET.chestRoll = -rollSway * 0.72 * stepArc;
          TARGET.headPitch = -0.18 * (1 - t);
          TARGET.lShoulderX = -0.26 * stepArc;
          TARGET.rShoulderX = 0.24 * stepArc;
          TARGET.lElbowX = -0.24;
          TARGET.rElbowX = -0.24;
          TARGET.lHipX = -0.78 * (1 - t) - stepArc * 0.36 - 0.05 * t;
          TARGET.lKneeX = 1.06 * (1 - t) + stepArc * 0.26 + 0.1 * t;
          TARGET.lFootX = -0.22 * (1 - t);
          TARGET.rHipX = -0.56 * (1 - t) - stepArc * 0.28 + 0.05 * t;
          TARGET.rKneeX = 0.92 * (1 - t) + stepArc * 0.36 + 0.08 * t;
          TARGET.rFootX = -0.18 * (1 - t);
          footIkMode = 'CLIMB_TALL';
        }
      } else {
        // Realistic hip-height step-up with planted lower foot, upper step plant, follow-up & athletic body sway
        const needsHands = relTop > 0.72;
        const stepHeightRatio = THREE.MathUtils.clamp(relTop / 0.92, 0.28, 1.02);
        const hopTilt = fromAir ? 0.14 : 0.0;
        const yawTwist = mir * (0.21 + vary * 0.12);
        const rollSway = mir * (0.17 + stepHeightRatio * 0.08);

        if (p < 0.46) {
          // Phase 1: Plant trailing foot on current platform, sway weight over stance leg, step lead leg high onto upper platform
          climbHandWeight = needsHands ? THREE.MathUtils.smoothstep(p, 0.06, 0.22) : 0;
          climbHandPitch = -0.98;
          const t = THREE.MathUtils.smoothstep(p / 0.46, 0, 1);
          const swayArc = Math.sin(t * Math.PI);
          TARGET.pelvisY = (fromAir ? 0.04 : -0.04) * swayArc;
          TARGET.pelvisRoll = -rollSway * 1.12 * Math.sin(t * Math.PI * 0.85);
          TARGET.pelvisYaw = -yawTwist * 0.82 * t;
          TARGET.spinePitch = ((needsHands ? 0.34 : 0.2) + stepHeightRatio * 0.12 + hopTilt) * t;
          TARGET.spineYaw = yawTwist * 0.44 * swayArc;
          TARGET.chestYaw = yawTwist * 1.2 * t;
          TARGET.chestRoll = rollSway * 0.95 * swayArc;
          TARGET.headPitch = -0.16 * t;
          if (!needsHands) {
            TARGET.lShoulderX = mir * (0.36 + stepHeightRatio * 0.12) * t;
            TARGET.rShoulderX = -mir * (0.38 + stepHeightRatio * 0.12) * t;
            TARGET.lElbowX = -0.24 - 0.14 * stepHeightRatio * t;
            TARGET.rElbowX = -0.24 - 0.14 * stepHeightRatio * t;
          }
          TARGET.lHipX = -1.08 * stepHeightRatio * t;
          TARGET.lKneeX = 1.42 * stepHeightRatio * t;
          TARGET.lFootX = -0.24 * t;
          TARGET.rHipX = (fromAir ? 0.2 : 0.1) * t;
          TARGET.rKneeX = (fromAir ? 0.44 : 0.14) * t;
        } else {
          // Phase 2: Shift weight across onto planted upper lead leg, drive torso up with counter-sway, bring trail foot up
          climbHandWeight = needsHands ? 1.0 - THREE.MathUtils.smoothstep(p, 0.62, 0.82) : 0;
          climbHandPitch = -0.9;
          const t = THREE.MathUtils.smoothstep((p - 0.46) / 0.54, 0, 1);
          const stride = Math.sin(t * Math.PI);
          TARGET.pelvisY = -0.07 * Math.sin(t * Math.PI * 0.85) * (1 - t * 0.5);
          TARGET.pelvisRoll =
            -rollSway * 0.5 * (1 - THREE.MathUtils.smoothstep(t, 0, 0.35)) +
            rollSway * 1.25 * stride * (1 - t * 0.25);
          TARGET.pelvisYaw = -yawTwist * 0.82 * (1 - t) + yawTwist * 0.55 * stride - 0.14 * t;
          TARGET.spinePitch =
            ((needsHands ? 0.34 : 0.2) + stepHeightRatio * 0.12 + hopTilt) * (1 - t) +
            0.09 * stride +
            0.02 * t;
          TARGET.spineYaw = -yawTwist * 0.38 * stride;
          TARGET.chestYaw = yawTwist * 1.2 * (1 - t) - yawTwist * 0.72 * stride + 0.05 * t;
          TARGET.chestRoll = -rollSway * 0.88 * stride;
          TARGET.headPitch = -0.16 * (1 - t);
          if (!needsHands) {
            TARGET.lShoulderX = mir * (0.38 * (1 - t) - 0.38 * stride);
            TARGET.rShoulderX = -mir * (0.38 * (1 - t) - 0.38 * stride);
            TARGET.lElbowX = -0.22 - 0.12 * stride;
            TARGET.rElbowX = -0.22 - 0.12 * stride;
          }
          TARGET.lHipX = -1.08 * stepHeightRatio * (1 - t) - 0.05 * t;
          TARGET.lKneeX = 1.42 * stepHeightRatio * (1 - t) + 0.1 * t;
          TARGET.lFootX = -0.2 * (1 - t);
          TARGET.rHipX = (0.1 - stride * (0.72 + vary * 0.16)) * (1 - t) + 0.05 * t;
          TARGET.rKneeX = (0.14 + stride * 0.96) * (1 - t) + 0.08 * t;
        }
        footIkMode = 'CLIMB_LOW';
      }

      if (mir < 0) {
        [TARGET.lHipX, TARGET.rHipX] = [TARGET.rHipX, TARGET.lHipX];
        [TARGET.lHipY, TARGET.rHipY] = [-TARGET.rHipY, -TARGET.lHipY];
        [TARGET.lHipZ, TARGET.rHipZ] = [-TARGET.rHipZ, -TARGET.lHipZ];
        [TARGET.lKneeX, TARGET.rKneeX] = [TARGET.rKneeX, TARGET.lKneeX];
        [TARGET.lFootX, TARGET.rFootX] = [TARGET.rFootX, TARGET.lFootX];
        [TARGET.lShoulderX, TARGET.rShoulderX] = [TARGET.rShoulderX, TARGET.lShoulderX];
        [TARGET.lElbowX, TARGET.rElbowX] = [TARGET.rElbowX, TARGET.lElbowX];
      }

      blendLambda = 22;
      break;
    }

    case 'CLIMB_VAULT': {
      // Built from scratch inspired by CC0 parkour vaults:
      // - SLOW: Two-handed clamber/step-through over waist-high wall
      // - MEDIUM: One-handed parkour side/hurdle vault
      // - FAST: Explosive one-handed Speed Vault with lateral scissor leg sweep (upright balanced chest, zero nose-dive tipping)
      const p = anim.climbProgress;
      const mir = anim.climbMirror;
      const fromAir = anim.climbFromAir;
      const tier = anim.climbVaultTier;
      footIkMode = 'NONE';

      if (tier === 'SLOW') {
        // CC0 Two-Handed Clamber / Step-Through Vault
        let bothHandsW = 0;
        if (p < 0.26) {
          const t = THREE.MathUtils.smoothstep(p / 0.26, 0, 1);
          bothHandsW = THREE.MathUtils.smoothstep(p, 0.04, 0.18);
          climbHandPitch = -0.84;
          TARGET.rollPivotX = 0.10 * t;
          TARGET.rollPivotZ = -0.06 * t;
          TARGET.rollPivotY = THREE.MathUtils.lerp(0.94, 0.90, t);
          TARGET.pelvisY = -0.04 * t;
          TARGET.pelvisPitch = 0.08 * t;
          TARGET.pelvisYaw = -0.10 * t;
          TARGET.spinePitch = 0.18 * t;
          TARGET.chestYaw = 0.08 * t;
          TARGET.headPitch = -0.16 * t;
          TARGET.rHipX = -1.16 * t;
          TARGET.rKneeX = 1.48 * t;
          TARGET.rHipZ = -0.10 * t;
          TARGET.lHipX = 0.24 * t;
          TARGET.lKneeX = 0.34 * t;
        } else if (p < 0.70) {
          const t = THREE.MathUtils.smoothstep((p - 0.26) / 0.44, 0, 1);
          const arc = Math.sin(t * Math.PI);
          bothHandsW = 1.0 - THREE.MathUtils.smoothstep(p, 0.56, 0.68);
          climbHandPitch = -0.92;
          TARGET.rollPivotX = 0.10 + 0.06 * arc;
          TARGET.rollPivotZ = -0.06 - 0.12 * arc;
          TARGET.rollPivotY = 0.90 - 0.04 * arc;
          TARGET.pelvisY = -0.04 - 0.04 * arc;
          TARGET.pelvisPitch = 0.08 + 0.06 * arc;
          TARGET.pelvisYaw = -0.10 - 0.14 * arc;
          TARGET.pelvisRoll = -0.10 * arc;
          TARGET.spinePitch = 0.18 + 0.06 * arc;
          TARGET.chestYaw = 0.08 + 0.14 * arc;
          TARGET.headPitch = -0.18;
          TARGET.rHipX = THREE.MathUtils.lerp(-1.16, -0.52, t);
          TARGET.rKneeX = THREE.MathUtils.lerp(1.48, 0.72, t);
          TARGET.rHipZ = -0.10 - 0.14 * arc;
          TARGET.lHipX = THREE.MathUtils.lerp(0.24, -1.14, Math.min(1, t * 1.2));
          TARGET.lKneeX = 0.34 + 1.38 * arc;
          TARGET.lHipZ = -0.08 * arc;
        } else {
          const t = THREE.MathUtils.smoothstep((p - 0.70) / 0.30, 0, 1);
          const absorb = Math.sin(t * Math.PI);
          bothHandsW = 0;
          TARGET.rollPivotX = 0.10 * (1 - t);
          TARGET.rollPivotZ = -0.06 * (1 - t);
          TARGET.rollPivotY = THREE.MathUtils.lerp(0.90, 0.94, t) - 0.07 * absorb;
          TARGET.pelvisY = -0.04 * (1 - t) - 0.04 * absorb;
          TARGET.pelvisPitch = 0.08 * (1 - t);
          TARGET.pelvisYaw = -0.10 * (1 - t);
          TARGET.spinePitch = 0.18 * (1 - t) + 0.08 * absorb;
          TARGET.chestYaw = 0.08 * (1 - t);
          TARGET.headPitch = -0.16 * (1 - t);
          TARGET.lShoulderX = 0.22 * (1 - t);
          TARGET.rShoulderX = -0.18 * (1 - t);
          TARGET.lElbowX = -0.32;
          TARGET.rElbowX = -0.32;
          TARGET.rHipX = -0.52 * (1 - t);
          TARGET.rKneeX = THREE.MathUtils.lerp(0.72, 0.12, t) + 0.24 * absorb;
          TARGET.lHipX = -0.68 * (1 - t);
          TARGET.lKneeX = THREE.MathUtils.lerp(0.88, 0.12, t) + 0.22 * absorb;
        }

        climbLeftHandWeight = bothHandsW;
        climbRightHandWeight = bothHandsW;
        if (mir < 0) {
          TARGET.rollPivotZ = -TARGET.rollPivotZ;
          TARGET.pelvisYaw = -TARGET.pelvisYaw;
          TARGET.pelvisRoll = -TARGET.pelvisRoll;
          TARGET.chestYaw = -TARGET.chestYaw;
          [TARGET.lHipX, TARGET.rHipX] = [TARGET.rHipX, TARGET.lHipX];
          [TARGET.lKneeX, TARGET.rKneeX] = [TARGET.rKneeX, TARGET.lKneeX];
          [TARGET.lHipZ, TARGET.rHipZ] = [-TARGET.rHipZ, -TARGET.lHipZ];
          [TARGET.lShoulderX, TARGET.rShoulderX] = [TARGET.rShoulderX, TARGET.lShoulderX];
        }
        blendLambda = 28;
        break;
      }

      // CC0 Speed Vault (FAST) & Side Hurdle Vault (MEDIUM):
      // Upright, controlled torso pitch (<= ~24 deg total), clean lateral hip bank + leg sweep over obstacle
      const isFast = tier === 'FAST';
      const rootPitchPeak = isFast ? 0.20 : 0.14;
      const bankPeak = isFast ? 0.42 : 0.46;
      let plantHandW = 0;

      if (p < 0.22) {
        // Phase 1: Split-step takeoff, reach planted palm onto barrier top, drive lead knee & counter-arm
        const t = THREE.MathUtils.smoothstep(p / 0.22, 0, 1);
        plantHandW = THREE.MathUtils.smoothstep(p, 0.03, 0.15);
        climbHandPitch = -0.82;

        TARGET.rollPivotX = (fromAir ? 0.14 : 0.04) * (1 - t) + rootPitchPeak * 0.85 * t;
        TARGET.rollPivotZ = -bankPeak * 0.42 * t;
        TARGET.rollPivotY = THREE.MathUtils.lerp(0.94, 0.90, t);

        TARGET.pelvisY = -0.04 * t;
        TARGET.pelvisPitch = (isFast ? 0.12 : 0.08) * t;
        TARGET.pelvisYaw = -0.14 * t;
        TARGET.pelvisRoll = -0.10 * t;
        TARGET.spinePitch = (isFast ? 0.22 : 0.16) * t;
        TARGET.chestYaw = 0.16 * t;
        TARGET.chestRoll = -0.06 * t;
        TARGET.headPitch = -0.22 * t;

        // Free off-arm drives smoothly forward-up like a sprinter/hurdler
        TARGET.rShoulderX = (isFast ? -1.04 : -0.78) * t;
        TARGET.rShoulderZ = -latFlare - 0.22 * t;
        TARGET.rElbowX = -1.08 * t;

        // Lead knee snaps upward while rear leg finishes pushing off ground
        TARGET.rHipX = (isFast ? -1.16 : -1.06) * t;
        TARGET.rKneeX = (isFast ? 1.44 : 1.32) * t;
        TARGET.rHipZ = -0.14 * t;
        TARGET.rFootX = 0.20 * t;

        TARGET.lHipX = (fromAir ? -0.45 : 0.34) * t;
        TARGET.lKneeX = (fromAir ? 0.82 : 0.26) * t;
        TARGET.lHipZ = -0.08 * t;
      } else if (p < 0.62) {
        // Phase 2: One-hand support & athletic lateral scissor sweep cleanly past the planted arm
        const t = THREE.MathUtils.smoothstep((p - 0.22) / 0.40, 0, 1);
        const arc = Math.sin(t * Math.PI);
        plantHandW = 1.0 - THREE.MathUtils.smoothstep(p, 0.52, 0.62) * 0.28;
        climbHandPitch = -0.88;

        TARGET.rollPivotX = rootPitchPeak * (0.85 + 0.15 * arc);
        TARGET.rollPivotZ = -bankPeak * (0.42 + 0.58 * arc);
        TARGET.rollPivotY = 0.90 - 0.04 * arc;

        TARGET.pelvisY = -0.04 - 0.05 * arc;
        TARGET.pelvisPitch = (isFast ? 0.12 : 0.08) + 0.06 * arc;
        TARGET.pelvisYaw = -0.14 - (isFast ? 0.16 : 0.20) * arc;
        TARGET.pelvisRoll = -0.10 - 0.12 * arc;
        TARGET.spinePitch = (isFast ? 0.22 : 0.16) + 0.06 * arc;
        TARGET.chestYaw = 0.16 + (isFast ? 0.18 : 0.20) * arc;
        TARGET.chestRoll = -0.06 - 0.04 * arc;
        TARGET.headPitch = -0.22 - 0.08 * arc;

        // Free arm arcs back-outward for crisp mid-air counterbalance
        TARGET.rShoulderX = THREE.MathUtils.lerp(isFast ? -1.04 : -0.78, 0.32, t);
        TARGET.rShoulderZ = -latFlare - 0.22 - 0.18 * arc;
        TARGET.rElbowX = THREE.MathUtils.lerp(-1.08, -0.74, t);

        // Both legs tuck and swing past the barrier side, lead leg opens early for far-side landing
        TARGET.rHipX = THREE.MathUtils.lerp(isFast ? -1.16 : -1.06, -0.72, Math.pow(t, 1.25));
        TARGET.rKneeX = THREE.MathUtils.lerp(isFast ? 1.44 : 1.32, 0.96, Math.pow(t, 1.25));
        TARGET.rHipZ = -0.14 - 0.18 * arc;
        TARGET.rFootX = 0.22 * (1 - t * 0.65);

        TARGET.lHipX = THREE.MathUtils.lerp(fromAir ? -0.45 : 0.34, -1.18, Math.min(1, t * 1.18)) - 0.14 * arc;
        TARGET.lKneeX = THREE.MathUtils.lerp(fromAir ? 0.82 : 0.26, 1.66, Math.min(1, t * 1.18)) + 0.18 * arc;
        TARGET.lHipZ = -0.08 - 0.18 * arc;
        TARGET.lFootX = 0.26 * arc;
      } else if (p < 0.84) {
        // Phase 3: Push cleanly off the palm, level upright, extend lead foot to far ground
        const t = THREE.MathUtils.smoothstep((p - 0.62) / 0.22, 0, 1);
        const pushSwing = Math.sin(t * Math.PI);
        plantHandW = Math.max(0, 0.72 * (1 - THREE.MathUtils.smoothstep(p, 0.62, 0.70)));
        climbHandPitch = -0.80;

        TARGET.rollPivotX = THREE.MathUtils.lerp(rootPitchPeak * 0.85, 0.08, t);
        TARGET.rollPivotZ = -bankPeak * 0.42 * (1 - t);
        TARGET.rollPivotY = THREE.MathUtils.lerp(0.90, 0.94, t);

        TARGET.pelvisY = -0.04 * (1 - t);
        TARGET.pelvisPitch = THREE.MathUtils.lerp(isFast ? 0.12 : 0.08, 0.04, t);
        TARGET.pelvisYaw = -0.14 * (1 - t);
        TARGET.pelvisRoll = -0.10 * (1 - t);
        TARGET.spinePitch = THREE.MathUtils.lerp(isFast ? 0.22 : 0.16, 0.14, t);
        TARGET.chestYaw = 0.16 * (1 - t);
        TARGET.chestRoll = -0.06 * (1 - t);
        TARGET.headPitch = -0.22 * (1 - t);

        TARGET.rShoulderX = THREE.MathUtils.lerp(0.32, -0.26, t);
        TARGET.rShoulderZ = -latFlare - 0.22 * (1 - t);
        TARGET.rElbowX = THREE.MathUtils.lerp(-0.74, -0.44, t);
        TARGET.lShoulderX = 0.28 * pushSwing;
        TARGET.lElbowX = -0.48;

        TARGET.rHipX = THREE.MathUtils.lerp(-0.72, -0.32, t);
        TARGET.rKneeX = THREE.MathUtils.lerp(0.96, 0.36, t);
        TARGET.rHipZ = -0.14 * (1 - t);
        TARGET.rFootX = -0.10 * t;

        TARGET.lHipX = THREE.MathUtils.lerp(-1.18, 0.16, t);
        TARGET.lKneeX = THREE.MathUtils.lerp(1.66, 0.52, t);
        TARGET.lHipZ = -0.08 * (1 - t);
      } else {
        // Phase 4: Elastic knee compression & seamless sprint/jog exit
        const t = THREE.MathUtils.smoothstep((p - 0.84) / 0.16, 0, 1);
        const absorb = Math.sin(t * Math.PI);
        plantHandW = 0;

        TARGET.rollPivotX = 0.08 * (1 - t) + 0.05 * absorb;
        TARGET.rollPivotZ = 0;
        TARGET.rollPivotY = 0.94 - 0.07 * absorb;

        TARGET.pelvisY = -0.06 * absorb;
        TARGET.pelvisPitch = 0.04 * (1 - t);
        TARGET.spinePitch = 0.14 * (1 - t) + 0.08 * absorb;

        TARGET.rShoulderX = -0.26 * (1 - t) - 0.16 * absorb;
        TARGET.lShoulderX = 0.18 * (1 - t);
        TARGET.lElbowX = -0.48;
        TARGET.rElbowX = -0.44;

        TARGET.rHipX = -0.32 * (1 - t) - 0.16 * absorb;
        TARGET.rKneeX = THREE.MathUtils.lerp(0.36, 0.12, t) + 0.28 * absorb;
        TARGET.lHipX = 0.16 * (1 - t) - 0.12 * absorb;
        TARGET.lKneeX = THREE.MathUtils.lerp(0.52, 0.12, t) + 0.22 * absorb;
      }

      if (mir > 0) {
        climbLeftHandWeight = plantHandW;
        climbRightHandWeight = 0;
      } else {
        climbLeftHandWeight = 0;
        climbRightHandWeight = plantHandW;
        TARGET.rollPivotZ = -TARGET.rollPivotZ;
        TARGET.rollPivotYRot = -TARGET.rollPivotYRot;
        TARGET.pelvisRoll = -TARGET.pelvisRoll;
        TARGET.pelvisYaw = -TARGET.pelvisYaw;
        TARGET.spineYaw = -TARGET.spineYaw;
        TARGET.chestYaw = -TARGET.chestYaw;
        TARGET.chestRoll = -TARGET.chestRoll;
        TARGET.headYaw = -TARGET.headYaw;
        [TARGET.lHipX, TARGET.rHipX] = [TARGET.rHipX, TARGET.lHipX];
        [TARGET.lKneeX, TARGET.rKneeX] = [TARGET.rKneeX, TARGET.lKneeX];
        [TARGET.lFootX, TARGET.rFootX] = [TARGET.rFootX, TARGET.lFootX];
        [TARGET.lHipZ, TARGET.rHipZ] = [-TARGET.rHipZ, -TARGET.lHipZ];
        [TARGET.lShoulderX, TARGET.rShoulderX] = [TARGET.rShoulderX, TARGET.lShoulderX];
        [TARGET.lShoulderZ, TARGET.rShoulderZ] = [-TARGET.rShoulderZ, -TARGET.lShoulderZ];
        [TARGET.lElbowX, TARGET.rElbowX] = [TARGET.rElbowX, TARGET.lElbowX];
      }

      blendLambda = isFast ? 34 : 28;
      break;
    }

    case 'LAND_HARD': {
      // Realistic GTA V-style diagonal shoulder parkour roll & grounded tactical combat rolls
      const totalDur = Math.max(0.46, landHardDuration);
      const p = THREE.MathUtils.clamp(anim.stateTime / totalDur, 0, 1);
      const kind: RollKind = landRollKind ?? 'PARKOUR';

      const u = THREE.MathUtils.clamp(p / 0.92, 0, 1);
      const sU = u * u * (3 - 2 * u);
      const startFrac =
        kind === 'PARKOUR' || kind === 'COMBAT_FWD'
          ? anim.landRollStartPitch / (Math.PI * 2)
          : 0;
      const rollEase =
        kind === 'COMBAT_BACK'
          ? THREE.MathUtils.clamp(THREE.MathUtils.lerp(Math.pow(u, 1.12), sU, 0.62), 0, 1)
          : THREE.MathUtils.clamp(
              THREE.MathUtils.lerp(u, sU, 0.58) + 0.045 * Math.sin(Math.PI * u),
              0,
              1
            );
      const rollFrac = THREE.MathUtils.lerp(startFrac, 1.0, rollEase);
      const tiltEnv = Math.sin(THREE.MathUtils.clamp((p - 0.04) / 0.84, 0, 1) * Math.PI);

      if (kind === 'COMBAT_LEFT' || kind === 'COMBAT_RIGHT') {
        const sideSign = kind === 'COMBAT_LEFT' ? -1 : 1;
        // Forward-curled shoulder-to-shoulder tactical side roll rather than a rigid cartwheel
        _rollTiltEuler.set(0.58 * tiltEnv, -sideSign * 0.26 * tiltEnv, 0, 'YXZ');
        _rollSpinQ.setFromAxisAngle(_rollAxisZ, sideSign * rollFrac * Math.PI * 2);
      } else if (kind === 'COMBAT_BACK') {
        // Over-the-right-shoulder breakfall roll (keeps neck clear)
        _rollTiltEuler.set(0, -0.34 * tiltEnv, -0.44 * tiltEnv, 'YXZ');
        _rollSpinQ.setFromAxisAngle(_rollAxisX, -rollFrac * Math.PI * 2);
      } else {
        // True diagonal parkour roll: right shoulder -> across mid-back -> left hip
        const diagRoll = kind === 'PARKOUR' ? 0.54 : 0.46;
        const diagYaw = kind === 'PARKOUR' ? 0.34 : 0.28;
        _rollTiltEuler.set(0, diagYaw * tiltEnv, diagRoll * tiltEnv, 'YXZ');
        _rollSpinQ.setFromAxisAngle(_rollAxisX, rollFrac * Math.PI * 2);
      }

      _rollTiltQ.setFromEuler(_rollTiltEuler);
      _rollFinalQ.multiplyQuaternions(_rollTiltQ, _rollSpinQ);
      _rollOutEuler.setFromQuaternion(_rollFinalQ, 'XYZ');

      useDirectRagdollOrientation = p < 0.90;
      TARGET.rollPivotX = p < 0.90 ? _rollOutEuler.x : 0;
      TARGET.rollPivotYRot = p < 0.90 ? _rollOutEuler.y : 0;
      TARGET.rollPivotZ = p < 0.90 ? _rollOutEuler.z : 0;

      // Grounded vertical arc: compress smoothly into roll contact, stay low across back, uncoil up onto planted feet
      const dropCompression = THREE.MathUtils.smoothstep(p, 0.0, 0.18);
      const riseRecover = THREE.MathUtils.smoothstep(p, 0.56, 0.88);
      const fromDive = THREE.MathUtils.clamp(startFrac / 0.16, 0, 1);
      const startDrop = fromDive * 0.18;
      const rollLowY = kind === 'PARKOUR' ? 0.43 : 0.44;
      const enterY = THREE.MathUtils.lerp(0.92 - startDrop, rollLowY, dropCompression);
      const exitRiseY = THREE.MathUtils.lerp(rollLowY, 0.94, riseRecover);
      TARGET.rollPivotY = p < 0.56 ? enterY : exitRiseY;
      useDirectRagdollHeight = p < 0.88;

      const reach =
        Math.sin(THREE.MathUtils.clamp(p / 0.20, 0, 1) * Math.PI) * (1 - fromDive * 0.55);
      const tuck =
        THREE.MathUtils.smoothstep(p, 0.06, 0.24) *
        (1 - THREE.MathUtils.smoothstep(p, 0.54, 0.78));
      const plant =
        THREE.MathUtils.smoothstep(p, 0.54, 0.76) *
        (1 - THREE.MathUtils.smoothstep(p, 0.88, 1.0));
      const settle = THREE.MathUtils.smoothstep(p, 0.80, 1.0);

      if (kind === 'COMBAT_LEFT' || kind === 'COMBAT_RIGHT') {
        const dirSign = kind === 'COMBAT_LEFT' ? 1 : -1;
        const isLeftLead = kind === 'COMBAT_LEFT';
        const kneeDrop = Math.sin(THREE.MathUtils.clamp(p / 0.24, 0, 1) * Math.PI);
        const pushOff = THREE.MathUtils.smoothstep(p, 0.56, 0.80) * (1 - settle);

        TARGET.spinePitch = 0.24 * kneeDrop + 0.74 * tuck + 0.28 * plant + 0.08 * (1 - settle);
        TARGET.spineYaw = dirSign * (0.28 * tuck - 0.12 * plant);
        TARGET.chestPitch = 0.18 * kneeDrop + 0.56 * tuck + 0.14 * plant;
        TARGET.chestYaw = dirSign * (0.26 * tuck - 0.18 * plant);
        TARGET.chestRoll = -dirSign * (0.30 * tuck + 0.08 * plant);
        TARGET.headPitch = 0.68 * tuck - 0.08 * plant;
        TARGET.headYaw = -dirSign * (0.56 * tuck - 0.14 * plant);

        // Lead arm wraps tight across ribs while trailing arm cushions & pushes off floor into guard
        TARGET.lShoulderX = isLeftLead
          ? -0.92 * kneeDrop - 1.24 * tuck - 0.68 * plant
          : -0.62 * kneeDrop - 0.86 * tuck + 0.22 * pushOff - 0.74 * settle;
        TARGET.lShoulderZ = latFlare + (isLeftLead ? -0.14 : 0.26) * tuck + 0.04 * settle;
        TARGET.lElbowX = isLeftLead
          ? -0.82 * kneeDrop - 1.72 * tuck - 1.18 * plant - 1.45 * settle
          : -0.38 * kneeDrop - 1.54 * tuck - 0.44 * pushOff - 1.38 * settle;

        TARGET.rShoulderX = !isLeftLead
          ? -0.92 * kneeDrop - 1.24 * tuck - 0.68 * plant
          : -0.62 * kneeDrop - 0.86 * tuck + 0.22 * pushOff - 0.74 * settle;
        TARGET.rShoulderZ = -latFlare + (!isLeftLead ? 0.14 : -0.26) * tuck - 0.04 * settle;
        TARGET.rElbowX = !isLeftLead
          ? -0.82 * kneeDrop - 1.72 * tuck - 1.18 * plant - 1.45 * settle
          : -0.38 * kneeDrop - 1.54 * tuck - 0.44 * pushOff - 1.38 * settle;

        // Asymmetric knee tuck -> wide staggered combat stance plant
        TARGET.lHipX = -0.58 * kneeDrop - (isLeftLead ? 1.78 : 1.52) * tuck - (isLeftLead ? 0.82 : 0.34) * plant;
        TARGET.lHipZ = 0.08 + 0.12 * tuck + 0.08 * plant;
        TARGET.lKneeX = 0.88 * kneeDrop + (isLeftLead ? 2.18 : 1.92) * tuck + (isLeftLead ? 1.26 : 0.68) * plant;
        TARGET.lFootX = 0.22 * tuck - 0.18 * plant;

        TARGET.rHipX = -0.58 * kneeDrop - (!isLeftLead ? 1.78 : 1.52) * tuck - (!isLeftLead ? 0.82 : 0.34) * plant;
        TARGET.rHipZ = -0.08 - 0.12 * tuck - 0.08 * plant;
        TARGET.rKneeX = 0.88 * kneeDrop + (!isLeftLead ? 2.18 : 1.92) * tuck + (!isLeftLead ? 1.26 : 0.68) * plant;
        TARGET.rFootX = 0.22 * tuck + 0.14 * plant;
      } else if (kind === 'COMBAT_BACK') {
        const sitDrop = Math.sin(THREE.MathUtils.clamp(p / 0.24, 0, 1) * Math.PI);
        const pushRise = THREE.MathUtils.smoothstep(p, 0.56, 0.84) * (1 - settle);

        TARGET.spinePitch = 0.42 * sitDrop + 0.78 * tuck + 0.32 * plant + 0.08 * (1 - settle);
        TARGET.spineYaw = -0.22 * tuck + 0.08 * plant;
        TARGET.chestPitch = 0.32 * sitDrop + 0.58 * tuck + 0.16 * plant;
        TARGET.chestYaw = -0.24 * tuck + 0.10 * plant;
        TARGET.chestRoll = -0.22 * tuck;
        // Tuck chin sharply over left shoulder during backward shoulder roll
        TARGET.headPitch = 0.76 * tuck - 0.10 * plant;
        TARGET.headYaw = -0.58 * tuck + 0.06 * plant;

        // Cushion hand slap on mat then snap up to defensive boxing guard
        TARGET.lShoulderX = 0.38 * sitDrop - 1.10 * tuck - 0.72 * plant - 0.76 * settle;
        TARGET.lShoulderZ = latFlare + 0.30 * sitDrop + 0.10 * tuck;
        TARGET.lElbowX = -0.34 - 0.36 * sitDrop - 1.66 * tuck - 1.15 * plant - 1.44 * settle;

        TARGET.rShoulderX = -0.26 * sitDrop - 1.18 * tuck + 0.18 * pushRise - 0.74 * settle;
        TARGET.rShoulderZ = -latFlare - 0.24 * sitDrop - 0.08 * tuck;
        TARGET.rElbowX = -0.34 - 0.68 * sitDrop - 1.66 * tuck - 0.82 * plant - 1.40 * settle;

        // Asymmetric breakfall tuck -> staggered back-foot push-up
        TARGET.lHipX = -0.78 * sitDrop - 1.86 * tuck - 0.86 * plant;
        TARGET.lHipZ = 0.08 * tuck + 0.05 * plant;
        TARGET.lKneeX = 0.14 + 1.24 * sitDrop + 2.24 * tuck + 1.32 * plant;
        TARGET.lFootX = 0.26 * tuck - 0.16 * plant;

        TARGET.rHipX = -0.62 * sitDrop - 1.56 * tuck - 0.28 * plant;
        TARGET.rHipZ = -0.06 * tuck - 0.05 * plant;
        TARGET.rKneeX = 0.14 + 0.96 * sitDrop + 1.98 * tuck + 0.72 * plant;
        TARGET.rFootX = 0.26 * tuck + 0.18 * plant;
      } else {
        // PARKOUR / COMBAT_FWD: Real diagonal shoulder-to-hip roll with rail-arm reach, chin tuck, & staggered step-through
        const isFwdCombat = kind === 'COMBAT_FWD';
        const kneeAbsorb = Math.sin(THREE.MathUtils.clamp(p / 0.22, 0, 1) * Math.PI);

        TARGET.spinePitch = 0.32 * kneeAbsorb + 0.88 * tuck + 0.36 * plant + 0.05 * (1 - settle);
        TARGET.spineYaw = 0.28 * tuck - 0.10 * plant;
        TARGET.chestPitch = 0.22 * kneeAbsorb + 0.64 * tuck + 0.18 * plant;
        TARGET.chestYaw = 0.34 * tuck - 0.08 * plant;
        TARGET.chestRoll = 0.26 * tuck;
        // Chin tucked firmly into left shoulder so head clears ground completely
        TARGET.headPitch = 0.84 * tuck - 0.14 * plant;
        TARGET.headYaw = 0.68 * tuck - 0.08 * plant;

        // Right arm forms diagonal rolling rail ahead, then swings cleanly back as chest rises
        TARGET.rShoulderX =
          -1.46 * reach * (1 - tuck * 0.55) -
          1.18 * tuck +
          0.26 * plant -
          (isFwdCombat ? 0.72 * settle : 0);
        TARGET.rShoulderZ = -latFlare + 0.26 * reach + 0.18 * tuck - 0.08 * plant;
        TARGET.rElbowX =
          -0.28 - 0.24 * reach - 1.48 * tuck - 0.42 * plant - (isFwdCombat ? 1.38 * settle : 0);

        // Left arm tucks tightly across torso/ribs, then drives forward as lead left leg plants
        TARGET.lShoulderX =
          -0.78 * reach * (1 - tuck * 0.6) -
          1.16 * tuck -
          0.48 * plant -
          (isFwdCombat ? 0.74 * settle : 0);
        TARGET.lShoulderZ = latFlare + 0.14 * reach + 0.10 * tuck + 0.05 * plant;
        TARGET.lElbowX =
          -0.28 -
          1.08 * reach * (1 - tuck * 0.45) -
          1.76 * tuck -
          0.56 * plant -
          (isFwdCombat ? 1.44 * settle : 0);

        // Staggered parkour unfurl: left leg plants forward first into athletic lunge while right leg drives through
        TARGET.lHipX =
          -0.74 * kneeAbsorb - 1.82 * tuck - 1.06 * plant;
        TARGET.lHipZ = 0.06 * tuck + 0.05 * plant;
        TARGET.lKneeX =
          0.14 + 1.28 * kneeAbsorb + 2.24 * tuck + 1.48 * plant;
        TARGET.lFootX = 0.26 * tuck - 0.22 * plant;

        TARGET.rHipX =
          -0.56 * kneeAbsorb - 1.56 * tuck - 0.18 * plant;
        TARGET.rHipZ = -0.06 * tuck - 0.04 * plant;
        TARGET.rKneeX =
          0.14 + 0.98 * kneeAbsorb + 1.98 * tuck + 0.78 * plant;
        TARGET.rFootX = 0.26 * tuck + 0.24 * plant;
      }

      blendLambda = 26;
      footIkMode = p >= 0.80 ? 'STAND' : 'NONE';
      break;
    }

    case 'WALL_SLAM': {
      // Comedic yet realistic high-speed wall collision:
      // 1) Face/shoulder splat -> 2) Whiplash recoil & windmill back-stumble -> 3) Forehead/nose rub & dizzy head-shake -> 4) Recover
      const p = THREE.MathUtils.clamp(anim.stateTime / 0.82, 0, 1);
      const side = input.wallSlamSide ?? 1;

      const splat = Math.sin(THREE.MathUtils.clamp(p / 0.16, 0, 1) * Math.PI);
      const whiplash = Math.sin(THREE.MathUtils.clamp((p - 0.07) / 0.34, 0, 1) * Math.PI);
      const stumble =
        THREE.MathUtils.smoothstep(p, 0.1, 0.34) * (1 - THREE.MathUtils.smoothstep(p, 0.56, 0.86));
      const wince =
        THREE.MathUtils.smoothstep(p, 0.34, 0.48) * (1 - THREE.MathUtils.smoothstep(p, 0.78, 0.98));
      const rubOsc = Math.sin(p * Math.PI * 8.5) * wince;
      const dizzyShake = Math.sin(p * Math.PI * 5.2) * wince;

      TARGET.pelvisX = -side * 0.032 * splat + side * 0.038 * stumble;
      TARGET.pelvisY = -0.18 * splat - 0.095 * stumble - 0.035 * wince;
      TARGET.pelvisPitch = 0.22 * splat - 0.18 * whiplash;
      TARGET.pelvisYaw = -side * 0.28 * splat + side * 0.24 * whiplash - side * 0.08 * wince;
      TARGET.pelvisRoll = side * 0.12 * splat - side * 0.14 * whiplash;

      TARGET.spinePitch = 0.44 * splat - 0.34 * whiplash + 0.14 * wince;
      TARGET.spineYaw = side * 0.14 * splat - side * 0.1 * wince;
      TARGET.chestPitch = 0.24 * splat - 0.2 * whiplash + 0.09 * wince;
      TARGET.chestYaw = side * 0.34 * splat - side * 0.22 * whiplash;
      TARGET.chestRoll = -side * 0.11 * splat + side * 0.1 * whiplash;

      // Whiplash head snap into wall -> stunned skyward snap -> dizzy side shake
      TARGET.headPitch = 0.46 * splat - 0.48 * whiplash + 0.22 * wince;
      TARGET.headYaw = -side * 0.24 * splat + dizzyShake * 0.24;

      // Arms: slap wall -> windmill outward for balance -> one hand rubs bruised forehead/nose while other steadies
      const rubIsRight = side >= 0;
      const baseShLX = -1.48 * splat - 0.58 * whiplash;
      const baseShLZ = latFlare + 0.24 * splat + 0.56 * whiplash;
      const baseElbLX = -0.22 - 0.88 * splat - 0.42 * whiplash;
      const baseShRX = -1.24 * splat - 0.64 * whiplash;
      const baseShRZ = -latFlare - 0.22 * splat - 0.56 * whiplash;
      const baseElbRX = -0.22 - 0.82 * splat - 0.42 * whiplash;

      if (rubIsRight) {
        TARGET.lShoulderX = baseShLX + 0.12 * wince;
        TARGET.lShoulderZ = baseShLZ + 0.1 * wince;
        TARGET.lElbowX = baseElbLX - 0.24 * wince;
        TARGET.lHandX = -0.65 * splat + 0.16 * whiplash;

        TARGET.rShoulderX = THREE.MathUtils.lerp(baseShRX, -1.48 + rubOsc * 0.1, wince);
        TARGET.rShoulderZ = THREE.MathUtils.lerp(baseShRZ, -latFlare + 0.18, wince);
        TARGET.rElbowX = THREE.MathUtils.lerp(baseElbRX, -1.78 + rubOsc * 0.16, wince);
        TARGET.rHandX = THREE.MathUtils.lerp(-0.65 * splat, 0.32, wince);
      } else {
        TARGET.lShoulderX = THREE.MathUtils.lerp(baseShLX, -1.48 + rubOsc * 0.1, wince);
        TARGET.lShoulderZ = THREE.MathUtils.lerp(baseShLZ, latFlare - 0.18, wince);
        TARGET.lElbowX = THREE.MathUtils.lerp(baseElbLX, -1.78 + rubOsc * 0.16, wince);
        TARGET.lHandX = THREE.MathUtils.lerp(-0.65 * splat, 0.32, wince);

        TARGET.rShoulderX = baseShRX + 0.12 * wince;
        TARGET.rShoulderZ = baseShRZ - 0.1 * wince;
        TARGET.rElbowX = baseElbRX - 0.24 * wince;
        TARGET.rHandX = -0.65 * splat + 0.16 * whiplash;
      }

      // Legs: knee buckle on impact -> frantic back-step catch -> wobbly brace
      const stepOsc = Math.sin(THREE.MathUtils.clamp((p - 0.12) / 0.48, 0, 1) * Math.PI * 1.4);
      TARGET.lHipX = -0.46 * splat + 0.26 * stepOsc * stumble - 0.12 * wince;
      TARGET.lKneeX = 0.08 + 0.78 * splat + 0.36 * Math.max(0, stepOsc) * stumble + 0.22 * wince;
      TARGET.lFootX = -0.2 * splat;

      TARGET.rHipX = -0.22 * splat - 0.34 * stepOsc * stumble - 0.08 * wince;
      TARGET.rKneeX = 0.08 + 0.44 * splat + 0.54 * stumble + 0.18 * wince;
      TARGET.rFootX = -0.16 * splat;

      blendLambda = 28;
      footIkMode = 'STAND';
      break;
    }

    case 'RAGDOLL_FALL': {
      // Dynamic multi-limb rotational physics ragdoll + real surface-hugging impact & staged get-up
      _rootInvQ.copy(joints.root.quaternion).invert();
      _ragLocalDir.set(ragdollDirX, 0, ragdollDirZ).applyQuaternion(_rootInvQ);
      if (_ragLocalDir.lengthSq() > 1e-4) _ragLocalDir.normalize();
      else _ragLocalDir.set(1, 0, 0);

      if (!anim.ragInitialized) {
        const pSign = _ragLocalDir.z >= 0 ? 1 : -1;
        const rSign = _ragLocalDir.x >= 0 ? -1 : 1;
        if (ragdollOnGround) {
          anim.ragPitch = pSign * 0.72;
          anim.ragRoll = rSign * 0.24;
          anim.ragYaw = 0;
          anim.ragPitchVel = pSign * 5.2;
          anim.ragRollVel = rSign * 2.8;
          anim.ragYawVel = 0;
        } else {
          anim.ragPitch = 0.25 * pSign;
          anim.ragRoll = 0.1 * rSign;
          anim.ragYaw = 0;
          anim.ragPitchVel = _ragLocalDir.z * 3.4 + 1.1;
          anim.ragRollVel = -_ragLocalDir.x * 3.6;
          anim.ragYawVel = (_ragLocalDir.x >= 0 ? 1 : -1) * 1.8;
        }
        anim.ragInitialized = true;
        anim.ragLandImpactRecorded = false;
      }

      useDirectRagdollOrientation = true;

      if (!ragdollOnGround) {
        const drag = Math.exp(-0.75 * dt);
        anim.ragPitchVel *= drag;
        anim.ragRollVel *= drag;
        anim.ragYawVel *= drag;
        anim.ragPitch += anim.ragPitchVel * dt;
        anim.ragRoll += anim.ragRollVel * dt;
        anim.ragYaw += anim.ragYawVel * dt;

        const uprightProj = Math.abs(Math.cos(anim.ragPitch) * Math.cos(anim.ragRoll));
        const w1 = Math.sin(anim.stateTime * 9.5 + 0.4);
        const w2 = Math.cos(anim.stateTime * 11.2);
        TARGET.rollPivotY = THREE.MathUtils.lerp(0.14, 0.94, Math.pow(uprightProj, 1.3));
        TARGET.rollPivotX = anim.ragPitch;
        TARGET.rollPivotYRot = anim.ragYaw;
        TARGET.rollPivotZ = anim.ragRoll;

        TARGET.spinePitch = 0.18 + w1 * 0.16;
        TARGET.spineYaw = w2 * 0.18;
        TARGET.chestPitch = 0.1 - w1 * 0.12;
        TARGET.chestRoll = w2 * 0.14;
        TARGET.headPitch = -0.24 + w2 * 0.16;
        TARGET.headYaw = w1 * 0.22;

        TARGET.lShoulderX = -0.85 + w1 * 0.42;
        TARGET.lShoulderZ = 0.64 + Math.abs(w2) * 0.28;
        TARGET.lElbowX = -0.35 - Math.max(0, w1) * 0.45;
        TARGET.rShoulderX = -0.75 - w2 * 0.42;
        TARGET.rShoulderZ = -0.64 - Math.abs(w1) * 0.28;
        TARGET.rElbowX = -0.35 - Math.max(0, -w2) * 0.45;

        TARGET.lHipX = -0.34 + w2 * 0.26;
        TARGET.lHipZ = 0.1;
        TARGET.lKneeX = 0.56 + w1 * 0.24;
        TARGET.rHipX = 0.08 - w1 * 0.26;
        TARGET.rHipZ = -0.1;
        TARGET.rKneeX = 0.36 - w2 * 0.22;
        blendLambda = 14;
      } else {
        const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
        if (!anim.ragLandImpactRecorded) {
          anim.ragPitch = wrapPi(anim.ragPitch);
          anim.ragRoll = wrapPi(anim.ragRoll);
          anim.ragYaw = wrapPi(anim.ragYaw);

          const pitchSign = anim.ragPitch !== 0 ? Math.sign(anim.ragPitch) : _ragLocalDir.z >= 0 ? 1 : -1;
          const rollSign = anim.ragRoll !== 0 ? Math.sign(anim.ragRoll) : _ragLocalDir.x >= 0 ? -1 : 1;

          // Land firmly on a heavy shoulder/hip sprawl (always at least 0.28 rad side roll so body isn't rigid symmetric)
          const absPitch = Math.abs(anim.ragPitch);
          anim.ragSettlePitch = pitchSign * THREE.MathUtils.clamp(Math.max(absPitch, 1.48), 1.46, 1.6);
          const absRoll = Math.abs(anim.ragRoll);
          const minSideRoll = 0.28;
          anim.ragSettleRoll = rollSign * THREE.MathUtils.clamp(Math.max(absRoll, minSideRoll), minSideRoll, 0.92);
          anim.ragLandImpactRecorded = true;
        }

        const getBodyGroundClearance = (pitch: number, roll: number) => {
          const uprightProj = Math.abs(Math.cos(pitch) * Math.cos(roll));
          const flatPelvisHeight = 0.105 + (pitch < -0.25 ? 0.032 : 0);
          return THREE.MathUtils.lerp(flatPelvisHeight, 0.94, Math.pow(uprightProj, 1.35));
        };

        const faceDown = anim.ragSettlePitch >= 0;
        const sideSign = anim.ragSettleRoll >= 0 ? 1 : -1;

        if (!anim.ragBounceInit) {
          anim.ragBounceInit = true;
          anim.ragSlapFired = false;
          anim.ragImpactY = 0;
          anim.ragImpactVelY = 0;
          anim.ragSlapAmt = 0;
        }

        const totalRec = Math.max(0.5, ragdollRecoverDuration);
        const recP = THREE.MathUtils.clamp(ragdollRecoverTime / totalRec, 0, 1);

        // Limp sprawl pose shared directly between Stage 1 settle & Stage 2 push-up start (zero snap!)
        const s1SpinePitch = faceDown ? 0.22 : 0.26;
        const s1ChestPitch = faceDown ? 0.1 : 0.16;
        const s1HeadPitch = faceDown ? 0.16 : 0.24;
        const s1HeadYaw = sideSign * 0.56;

        const leadShX = faceDown ? -1.16 : -1.05;
        const leadShZ = sideSign * (latFlare + 0.62);
        const leadElbX = -0.58;
        const offShX = faceDown ? 0.24 : -0.18;
        const offShZ = -sideSign * (latFlare + 0.44);
        const offElbX = -1.08;

        const s1LShX = sideSign > 0 ? leadShX : offShX;
        const s1LShZ = sideSign > 0 ? leadShZ : offShZ;
        const s1LElbX = sideSign > 0 ? leadElbX : offElbX;
        const s1RShX = sideSign > 0 ? offShX : leadShX;
        const s1RShZ = sideSign > 0 ? offShZ : leadShZ;
        const s1RElbX = sideSign > 0 ? offElbX : leadElbX;

        const bentHipX = faceDown ? -0.2 : -0.66;
        const bentHipZ = sideSign * 0.28;
        const bentKneeX = faceDown ? 0.95 : 1.18;
        const trailHipX = faceDown ? 0.12 : -0.16;
        const trailHipZ = -sideSign * 0.12;
        const trailKneeX = faceDown ? 0.24 : 0.42;

        const s1LHipX = sideSign > 0 ? bentHipX : trailHipX;
        const s1LHipZ = sideSign > 0 ? bentHipZ : trailHipZ;
        const s1LKneeX = sideSign > 0 ? bentKneeX : trailKneeX;
        const s1RHipX = sideSign > 0 ? trailHipX : bentHipX;
        const s1RHipZ = sideSign > 0 ? trailHipZ : bentHipZ;
        const s1RKneeX = sideSign > 0 ? trailKneeX : bentKneeX;

        if (recP < 0.44) {
          // Stage 1: Fast gravitational body slap onto real ground contact + subtle damped rebound & sprawl
          const pAcc = 160 * (anim.ragSettlePitch - anim.ragPitch) - 18 * anim.ragPitchVel;
          const rAcc = 140 * (anim.ragSettleRoll - anim.ragRoll) - 16 * anim.ragRollVel;
          anim.ragPitchVel += pAcc * dt;
          anim.ragRollVel += rAcc * dt;
          anim.ragYawVel *= Math.exp(-5.0 * dt);
          anim.ragPitch = wrapPi(anim.ragPitch + anim.ragPitchVel * dt);
          anim.ragRoll = wrapPi(anim.ragRoll + anim.ragRollVel * dt);
          anim.ragYaw = wrapPi(anim.ragYaw + anim.ragYawVel * dt);

          const cosUpright = Math.abs(Math.cos(anim.ragPitch) * Math.cos(anim.ragRoll));
          const torsoTouchingFloor = cosUpright <= 0.28;
          if (torsoTouchingFloor && !anim.ragSlapFired && recP < 0.34) {
            anim.ragSlapFired = true;
            const impactSpd = Math.max(5.5, ragdollImpactSpeed);
            anim.ragImpactVelY = Math.min(2.1, impactSpd * 0.14);
            anim.ragSlapAmt = 1.0;
            anim.ragPitchVel = -Math.sign(anim.ragSettlePitch || 1) * Math.min(2.2, impactSpd * 0.14);
            anim.ragRollVel = -Math.sign(anim.ragSettleRoll || 1) * Math.min(1.6, impactSpd * 0.1);
          }
          if (anim.ragSlapFired) {
            anim.ragImpactVelY -= 24.0 * dt;
            anim.ragImpactY += anim.ragImpactVelY * dt;
            if (anim.ragImpactY <= 0) {
              if (anim.ragImpactVelY < -0.65) {
                anim.ragImpactVelY = -anim.ragImpactVelY * 0.24;
                anim.ragImpactY = 0;
              } else {
                anim.ragImpactY = 0;
                anim.ragImpactVelY = 0;
              }
            }
          }
          anim.ragSlapAmt = THREE.MathUtils.damp(anim.ragSlapAmt, 0.001, 10, dt);

          const slap = anim.ragSlapAmt;
          useDirectRagdollHeight = true;
          TARGET.rollPivotY =
            getBodyGroundClearance(anim.ragPitch, anim.ragRoll) + anim.ragImpactY * 0.15;
          TARGET.rollPivotX = anim.ragPitch;
          TARGET.rollPivotYRot = anim.ragYaw;
          TARGET.rollPivotZ = anim.ragRoll;

          TARGET.pelvisYaw = -sideSign * (0.18 + slap * 0.12);
          TARGET.pelvisRoll = sideSign * 0.12;
          TARGET.spinePitch = s1SpinePitch + slap * 0.24;
          TARGET.spineYaw = sideSign * (0.22 + slap * 0.1);
          TARGET.chestPitch = s1ChestPitch - slap * 0.14;
          TARGET.chestYaw = sideSign * 0.18;
          TARGET.chestRoll = -sideSign * 0.22;
          TARGET.headPitch = s1HeadPitch - slap * 0.36;
          TARGET.headYaw = s1HeadYaw + slap * sideSign * 0.18;

          TARGET.lShoulderX = s1LShX - slap * 0.34;
          TARGET.lShoulderZ = s1LShZ + sideSign * slap * 0.2;
          TARGET.lElbowX = s1LElbX - slap * 0.24;
          TARGET.lHandX = 0.2;
          TARGET.rShoulderX = s1RShX - slap * 0.34;
          TARGET.rShoulderZ = s1RShZ - sideSign * slap * 0.2;
          TARGET.rElbowX = s1RElbX - slap * 0.24;
          TARGET.rHandX = -0.2;

          TARGET.lHipX = s1LHipX - slap * 0.24;
          TARGET.lHipZ = s1LHipZ;
          TARGET.lKneeX = s1LKneeX + slap * 0.28;
          TARGET.lFootX = 0.25;
          TARGET.rHipX = s1RHipX - slap * 0.22;
          TARGET.rHipZ = s1RHipZ;
          TARGET.rKneeX = s1RKneeX + slap * 0.26;
          TARGET.rFootX = 0.28;
          blendLambda = 28;
        } else if (recP < 0.74) {
          // Stage 2: Winded push-up onto hands & knee directly from grounded sprawl
          const t = THREE.MathUtils.smoothstep((recP - 0.44) / 0.3, 0, 1);
          const curClearance = getBodyGroundClearance(joints.rollPivot.rotation.x, joints.rollPivot.rotation.z);
          TARGET.rollPivotY = THREE.MathUtils.lerp(curClearance, 0.58, t);
          TARGET.rollPivotX = THREE.MathUtils.lerp(anim.ragSettlePitch, 0.36, t);
          TARGET.rollPivotYRot = anim.ragYaw * (1 - t);
          TARGET.rollPivotZ = anim.ragSettleRoll * (1 - t);

          TARGET.pelvisYaw = -sideSign * 0.18 * (1 - t);
          TARGET.pelvisRoll = sideSign * 0.12 * (1 - t);
          TARGET.spinePitch = THREE.MathUtils.lerp(s1SpinePitch, 0.58, t);
          TARGET.spineYaw = sideSign * 0.22 * (1 - t);
          TARGET.chestPitch = s1ChestPitch * (1 - t);
          TARGET.chestYaw = sideSign * 0.18 * (1 - t);
          TARGET.chestRoll = -sideSign * 0.22 * (1 - t);
          TARGET.headPitch = THREE.MathUtils.lerp(s1HeadPitch, -0.44, t);
          TARGET.headYaw = s1HeadYaw * (1 - t);

          TARGET.lShoulderX = THREE.MathUtils.lerp(s1LShX, -0.82, t);
          TARGET.lShoulderZ = THREE.MathUtils.lerp(s1LShZ, latFlare + 0.12, t);
          TARGET.lElbowX = THREE.MathUtils.lerp(s1LElbX, -0.45, t);
          TARGET.rShoulderX = THREE.MathUtils.lerp(s1RShX, -0.82, t);
          TARGET.rShoulderZ = THREE.MathUtils.lerp(s1RShZ, -latFlare - 0.12, t);
          TARGET.rElbowX = THREE.MathUtils.lerp(s1RElbX, -0.42, t);

          TARGET.lHipX = THREE.MathUtils.lerp(s1LHipX, -0.95, t);
          TARGET.lHipZ = s1LHipZ * (1 - t);
          TARGET.lKneeX = THREE.MathUtils.lerp(s1LKneeX, 1.78, t);
          TARGET.rHipX = THREE.MathUtils.lerp(s1RHipX, -0.58, t);
          TARGET.rHipZ = s1RHipZ * (1 - t);
          TARGET.rKneeX = THREE.MathUtils.lerp(s1RKneeX, 1.18, t);
          blendLambda = 11;
        } else {
          // Stage 3: Heavy push off planted foot & finish upright
          const t = THREE.MathUtils.smoothstep((recP - 0.74) / 0.23, 0, 1);
          TARGET.rollPivotY = THREE.MathUtils.lerp(0.58, 0.94, t);
          TARGET.rollPivotX = 0.36 * (1 - t);
          TARGET.rollPivotYRot = 0;
          TARGET.rollPivotZ = 0;

          TARGET.spinePitch = 0.58 * (1 - t) + 0.02 * t;
          TARGET.headPitch = -0.44 * (1 - t);
          TARGET.lShoulderX = -0.82 * (1 - t);
          TARGET.rShoulderX = -0.82 * (1 - t);
          TARGET.lElbowX = -0.45 * (1 - t) - 0.22 * t;
          TARGET.rElbowX = -0.42 * (1 - t) - 0.19 * t;

          TARGET.lHipX = -0.95 * (1 - t) - 0.05 * t;
          TARGET.lHipY = 0.035 * t;
          TARGET.lHipZ = 0.022 * t;
          TARGET.lKneeX = 1.78 * (1 - t) + 0.1 * t;
          TARGET.rHipX = -0.58 * (1 - t) + 0.05 * t;
          TARGET.rHipY = -0.035 * t;
          TARGET.rHipZ = -0.022 * t;
          TARGET.rKneeX = 1.18 * (1 - t) + 0.07 * t;
          blendLambda = 14;
        }
      }
      break;
    }
  }

  // Trigger & advance 2nd-order spring-damper body-bash impact with elastic ground rebound bounce
  if (landingImpact > anim.prevLandingImpact + 0.03) {
    anim.landSpringVel += landingImpact * 21.0;
    anim.bagYVel -= landingImpact * 2.1;
    anim.bagPitchVel += landingImpact * 3.8;
    anim.bagZVel -= landingImpact * 0.48;
  }
  anim.prevLandingImpact = landingImpact;

  const landAcc = -132 * anim.landSpring - 8.2 * anim.landSpringVel;
  anim.landSpringVel += landAcc * dt;
  anim.landSpring = THREE.MathUtils.clamp(anim.landSpring + anim.landSpringVel * dt, -0.22, 1.38);
  if (Math.abs(anim.landSpring) < 0.002 && Math.abs(anim.landSpringVel) < 0.01 && landingImpact === 0) {
    anim.landSpring = 0;
    anim.landSpringVel = 0;
  }

  const landDip = anim.landSpring;
  if (
    Math.abs(landDip) > 0.003 &&
    state !== 'LAND_HARD' &&
    (footIkMode === 'STAND' || footIkMode === 'GAIT')
  ) {
    const isCrouchingState = state === 'CROUCH_IDLE' || state === 'CROUCH_WALK';
    const scale = isCrouchingState ? 0.32 : 1.0;
    const imp = landDip * scale;
    const posImp = Math.max(0, imp);
    TARGET.pelvisY -= imp * 0.24;
    TARGET.pelvisRoll += landingImpactSide * posImp * 0.12;
    TARGET.spinePitch += posImp * 0.36;
    TARGET.chestPitch += posImp * 0.2;
    TARGET.chestRoll -= landingImpactSide * posImp * 0.09;
    TARGET.headPitch -= posImp * 0.2;
    TARGET.lHipX -= posImp * 0.44;
    TARGET.lKneeX += posImp * 0.86;
    TARGET.rHipX -= posImp * 0.4;
    TARGET.rKneeX += posImp * 0.8;
    TARGET.lShoulderX -= posImp * 0.34;
    TARGET.lShoulderZ += posImp * 0.1;
    TARGET.rShoulderX -= posImp * 0.34;
    TARGET.rShoulderZ -= posImp * 0.1;
    TARGET.lElbowX -= posImp * 0.28;
    TARGET.rElbowX -= posImp * 0.28;
    blendLambda = Math.max(blendLambda, 24);
  }

  if (doorBargeProgress > 0 && doorBargeProgress < 1 && (footIkMode === 'STAND' || footIkMode === 'GAIT')) {
    const p = THREE.MathUtils.clamp(doorBargeProgress, 0, 1);
    const side = doorBargeSide;
    const str = THREE.MathUtils.clamp(doorBargeStrength, 0.6, 1.4);
    const crunch = Math.sin(THREE.MathUtils.clamp(p / 0.28, 0, 1) * Math.PI);
    const rebound =
      Math.sin(THREE.MathUtils.clamp((p - 0.16) / 0.56, 0, 1) * Math.PI) *
      (1 - THREE.MathUtils.smoothstep(p, 0.55, 1.0));

    TARGET.pelvisY -= (0.115 * crunch + 0.045 * rebound) * str;
    TARGET.pelvisYaw += -side * 0.24 * crunch + side * 0.14 * rebound;
    TARGET.pelvisRoll += -side * 0.1 * crunch + side * 0.08 * rebound;
    TARGET.spinePitch += (0.36 * crunch - 0.18 * rebound) * str;
    TARGET.chestYaw += -side * 0.42 * crunch + side * 0.2 * rebound;
    TARGET.chestRoll += side * 0.18 * crunch - side * 0.1 * rebound;
    TARGET.headPitch += 0.24 * crunch - 0.2 * rebound;
    TARGET.headYaw += side * 0.22 * crunch;

    if (side === 1) {
      TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, -0.78, crunch * 0.92);
      TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, -0.22, crunch * 0.85);
      TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, -1.62, crunch * 0.95);
      TARGET.rShoulderX += 0.42 * crunch - 0.32 * rebound;
      TARGET.rShoulderZ -= 0.42 * crunch + 0.22 * rebound;
      TARGET.rElbowX = Math.min(TARGET.rElbowX, -0.45 - 0.35 * crunch);
    } else {
      TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, -0.78, crunch * 0.92);
      TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, 0.22, crunch * 0.85);
      TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, -1.62, crunch * 0.95);
      TARGET.lShoulderX += 0.42 * crunch - 0.32 * rebound;
      TARGET.lShoulderZ += 0.42 * crunch + 0.22 * rebound;
      TARGET.lElbowX = Math.min(TARGET.lElbowX, -0.45 - 0.35 * crunch);
    }
    blendLambda = Math.max(blendLambda, 30);
  }

  // Tight Protective Boxing Guard + Uppercuts, Overhands & Procedural Footwork
  let standLFootPitch = 0;
  let standRFootPitch = 0;
  let standLFootYaw = 0.07;
  let standRFootYaw = -0.07;

  const activeStrikeP = THREE.MathUtils.clamp(punchProgress, 0, 1);
  const hasActiveStrike = activeStrikeP > 0 && activeStrikeP < 1;
  const isFrontPushKick =
    hasActiveStrike && (punchType === 'FRONT_PUSH_KICK' || punchType === 'LEFT_FRONT_PUSH_KICK');
  const isRoundhouseKick =
    hasActiveStrike && (punchType === 'ROUNDHOUSE_KICK' || punchType === 'LEFT_ROUNDHOUSE_KICK');
  const isLowLegKick =
    hasActiveStrike && (punchType === 'LOW_LEG_KICK' || punchType === 'LEFT_LOW_LEG_KICK');
  const isClinchKnee =
    hasActiveStrike && (punchType === 'CLINCH_KNEE' || punchType === 'LEFT_CLINCH_KNEE');
  const isStomp =
    hasActiveStrike && (punchType === 'STOMP' || punchType === 'LEFT_STOMP');
  const isLegStrike =
    isFrontPushKick || isRoundhouseKick || isLowLegKick || isClinchKnee || isStomp;
  const kickIsLeft =
    hasActiveStrike &&
    (punchType === 'LEFT_FRONT_PUSH_KICK' ||
      punchType === 'LEFT_ROUNDHOUSE_KICK' ||
      punchType === 'LEFT_LOW_LEG_KICK' ||
      punchType === 'LEFT_CLINCH_KNEE' ||
      punchType === 'LEFT_STOMP');
  const isAirborneKickState =
    (state === 'JUMP' || state === 'FALL') && !rollJumpPrimed && isLegStrike;

  const canCombatOverlay =
    (footIkMode === 'STAND' || footIkMode === 'GAIT' || isAirborneKickState) &&
    state !== 'LAND_HARD' &&
    state !== 'SKID_TURN' &&
    doorBargeProgress <= 0;

  if (!canCombatOverlay) {
    anim.combatGuardBlend = 0;
    anim.armSpringInit = false;
    anim.armPoseInit = false;
    anim.combatVelInit = false;
    anim.lStandFootOffX = 0;
    anim.lStandFootOffZ = 0;
    anim.rStandFootOffX = 0;
    anim.rStandFootOffZ = 0;
    anim.lStandStepLiftY = 0;
    anim.rStandStepLiftY = 0;
    anim.lKickBlend = 0;
    anim.rKickBlend = 0;
    anim.combatStanceBlend = 1;
    anim.combatStepStrikeId = -1;
    anim.combatStrikeSwitchedStance = false;
    anim.combatStrikeLeadIsLeft = true;
  } else {
    const wantsGuard = combatGuard || (punchProgress > 0 && punchProgress < 1);
    const rate = isAirborneKickState ? 28.0 : wantsGuard ? 16.0 : 10.5;
    anim.combatGuardBlend = THREE.MathUtils.damp(anim.combatGuardBlend, wantsGuard ? 1 : 0, rate, dt);
    if (hasActiveStrike && combatStrikeId > 0 && combatStrikeId !== anim.combatStepStrikeId) {
      anim.combatStepStrikeId = combatStrikeId;
      const wasLeftLead = anim.combatStanceBlend >= 0;
      const nextLeftLead = combatStanceSign > 0;
      anim.combatStrikeSwitchedStance = wasLeftLead !== nextLeftLead;
      anim.combatStrikeLeadIsLeft = nextLeftLead;
    }
    const targetStance = wantsGuard || anim.combatGuardBlend > 0.14 ? combatStanceSign : 1;
    const stanceRate = isLegStrike ? 10.5 : hasActiveStrike ? 13.5 : wantsGuard ? 8.5 : 5.0;
    anim.combatStanceBlend = THREE.MathUtils.damp(
      anim.combatStanceBlend,
      targetStance,
      stanceRate,
      dt
    );
    if (anim.combatGuardBlend < 0.004 && !wantsGuard) {
      anim.combatGuardBlend = 0;
      anim.armSpringInit = false;
      anim.armPoseInit = false;
      anim.combatVelInit = false;
    }
  }

  // Asymmetric boxing strike envelope: crisp chamber, explosive snap, impact hold, clean guard retract
  const strikeCurve = (
    u: number,
    loadEnd: number,
    snapEnd: number,
    holdEnd: number,
    retractEnd: number
  ): { load: number; drive: number } => {
    const load =
      THREE.MathUtils.smoothstep(u, 0, loadEnd) *
      (1 - THREE.MathUtils.smoothstep(u, loadEnd, snapEnd));
    let drive = 0;
    if (u >= loadEnd && u <= retractEnd) {
      if (u < snapEnd) {
        const t = THREE.MathUtils.clamp((u - loadEnd) / Math.max(0.01, snapEnd - loadEnd), 0, 1);
        drive = 1 - Math.pow(1 - t, 3);
      } else if (u <= holdEnd) {
        drive = 1;
      } else {
        drive = 1 - THREE.MathUtils.smoothstep(u, holdEnd, retractEnd);
      }
    }
    return { load, drive };
  };

  const guardW = anim.combatGuardBlend;

  // Track kick/knee impact recoil & early retreat state
  if (!isLegStrike) {
    anim.kickHitActive = false;
    anim.kickHitAtP = 1;
    anim.rLegRecoilPos.set(0, 0, 0);
    anim.rLegRecoilVel.set(0, 0, 0);
  } else {
    if (combatStrikeId > 0 && combatStrikeId !== anim.lastKickStrikeId) {
      anim.lastKickStrikeId = combatStrikeId;
      anim.kickHitActive = false;
      anim.kickHitAtP = 1;
      anim.rLegRecoilPos.set(0, 0, 0);
      anim.rLegRecoilVel.set(0, 0, 0);
    }
    if (combatImpactSeq > 0 && combatImpactSeq !== anim.lastKickImpactSeq) {
      anim.lastKickImpactSeq = combatImpactSeq;
      anim.kickHitActive = true;
      anim.kickHitAtP = activeStrikeP;

      joints.root.updateMatrixWorld(true);
      if (isClinchKnee) {
        (kickIsLeft ? joints.leftKnee : joints.rightKnee).getWorldPosition(_kickImpactPosTmp);
      } else {
        (kickIsLeft ? joints.leftFoot : joints.rightFoot).getWorldPosition(_kickImpactPosTmp);
      }
      anim.kickHitPointWorld.copy(_kickImpactPosTmp);

      if (combatImpactDirWorld && combatImpactDirWorld.lengthSq() > 1e-5) {
        anim.kickHitNormalWorld.copy(combatImpactDirWorld).negate().normalize();
      } else {
        anim.kickHitNormalWorld.set(-Math.sin(joints.root.rotation.y), 0, -Math.cos(joints.root.rotation.y));
      }

      const impStr = THREE.MathUtils.clamp(combatImpactStrength || 1, 0.5, 1.8);
      anim.rLegRecoilVel.copy(anim.kickHitNormalWorld).multiplyScalar(1.55 * impStr);
      anim.rLegRecoilVel.y += 0.42 * impStr;
      anim.combatTorsoPitchVel -= 0.95 * impStr;
      anim.combatTorsoYawVel += (kickIsLeft ? -1.05 : 1.05) * impStr;
    }

    const kLeg = 175;
    const cLeg = 24;
    const subLegDt = Math.min(0.025, dt);
    const accX = -kLeg * anim.rLegRecoilPos.x - cLeg * anim.rLegRecoilVel.x;
    const accY = -kLeg * anim.rLegRecoilPos.y - cLeg * anim.rLegRecoilVel.y;
    const accZ = -kLeg * anim.rLegRecoilPos.z - cLeg * anim.rLegRecoilVel.z;
    anim.rLegRecoilVel.x += accX * subLegDt;
    anim.rLegRecoilVel.y += accY * subLegDt;
    anim.rLegRecoilVel.z += accZ * subLegDt;
    anim.rLegRecoilPos.x = THREE.MathUtils.clamp(anim.rLegRecoilPos.x + anim.rLegRecoilVel.x * subLegDt, -0.28, 0.28);
    anim.rLegRecoilPos.y = THREE.MathUtils.clamp(anim.rLegRecoilPos.y + anim.rLegRecoilVel.y * subLegDt, -0.22, 0.28);
    anim.rLegRecoilPos.z = THREE.MathUtils.clamp(anim.rLegRecoilPos.z + anim.rLegRecoilVel.z * subLegDt, -0.28, 0.28);
  }

  const evalKickPhases = (
    chamberEnd: number,
    snapEnd: number,
    holdEnd: number,
    rechamberEnd: number,
    plantEnd: number
  ): {
    chamber: number;
    extend: number;
    rechamber: number;
    load: number;
    weight: number;
    hitRetreatT: number;
    setDownT: number;
  } => {
    const chamber = THREE.MathUtils.smoothstep(activeStrikeP, 0, chamberEnd);
    const load =
      chamber * (1 - THREE.MathUtils.smoothstep(activeStrikeP, chamberEnd, snapEnd));

    let rawExtend = 0;
    if (activeStrikeP >= chamberEnd && activeStrikeP <= rechamberEnd) {
      if (activeStrikeP < snapEnd) {
        const t = THREE.MathUtils.clamp(
          (activeStrikeP - chamberEnd) / Math.max(0.01, snapEnd - chamberEnd),
          0,
          1
        );
        rawExtend = 1 - Math.pow(1 - t, 3);
      } else if (activeStrikeP <= holdEnd) {
        rawExtend = 1;
      } else {
        rawExtend = 1 - THREE.MathUtils.smoothstep(activeStrikeP, holdEnd, rechamberEnd);
      }
    }

    if (!anim.kickHitActive) {
      const plantOut = THREE.MathUtils.smoothstep(activeStrikeP, rechamberEnd, plantEnd);
      const setDownT = THREE.MathUtils.smoothstep(activeStrikeP, holdEnd + 0.04, plantEnd);
      const rechamber =
        THREE.MathUtils.smoothstep(activeStrikeP, holdEnd, rechamberEnd) * (1 - plantOut);
      const weight = chamber * (1 - plantOut);
      return { chamber, extend: rawExtend, rechamber, load, weight, hitRetreatT: 0, setDownT };
    }

    const hitP = anim.kickHitAtP;
    let hitExtend = 0;
    if (hitP >= chamberEnd) {
      if (hitP < snapEnd) {
        const t = THREE.MathUtils.clamp(
          (hitP - chamberEnd) / Math.max(0.01, snapEnd - chamberEnd),
          0,
          1
        );
        hitExtend = 1 - Math.pow(1 - t, 3);
      } else {
        hitExtend = 1;
      }
    }
    const pauseEnd = hitP + 0.025;
    const retreatDoneP = Math.min(rechamberEnd + 0.06, hitP + 0.24);
    const hitRetreatT =
      activeStrikeP <= pauseEnd
        ? 0
        : THREE.MathUtils.smoothstep(
            activeStrikeP,
            pauseEnd,
            Math.max(pauseEnd + 0.04, retreatDoneP)
          );
    const extend = hitExtend * (1 - hitRetreatT);
    const plantStart = Math.max(pauseEnd + 0.10, retreatDoneP - 0.02);
    const plantEndHit = Math.min(plantEnd, plantStart + 0.24);
    const plantOut = THREE.MathUtils.smoothstep(activeStrikeP, plantStart, plantEndHit);
    const setDownT = THREE.MathUtils.smoothstep(activeStrikeP, pauseEnd + 0.04, plantEndHit);
    const rechamber = hitRetreatT * (1 - plantOut);
    const weight = chamber * (1 - plantOut);
    return { chamber, extend, rechamber, load, weight, hitRetreatT, setDownT };
  };

  const kickTargetLowness =
    isLegStrike && combatTargetWorld
      ? THREE.MathUtils.clamp((playerWorldY + 0.72 - combatTargetWorld.y) / 0.54, 0, 1)
      : 0;

  // Step 2nd-order torso impact recoil spring
  {
    const kTorso = 145;
    const cTorso = 15.5;
    anim.combatTorsoPitchVel += (-kTorso * anim.combatTorsoPitchSpring - cTorso * anim.combatTorsoPitchVel) * dt;
    anim.combatTorsoPitchSpring = THREE.MathUtils.clamp(
      anim.combatTorsoPitchSpring + anim.combatTorsoPitchVel * dt,
      -0.35,
      0.35
    );
    anim.combatTorsoYawVel += (-kTorso * anim.combatTorsoYawSpring - cTorso * anim.combatTorsoYawVel) * dt;
    anim.combatTorsoYawSpring = THREE.MathUtils.clamp(
      anim.combatTorsoYawSpring + anim.combatTorsoYawVel * dt,
      -0.42,
      0.42
    );
    if (Math.abs(anim.combatTorsoPitchSpring) < 0.001 && Math.abs(anim.combatTorsoPitchVel) < 0.01) {
      anim.combatTorsoPitchSpring = 0;
      anim.combatTorsoPitchVel = 0;
    }
    if (Math.abs(anim.combatTorsoYawSpring) < 0.001 && Math.abs(anim.combatTorsoYawVel) < 0.01) {
      anim.combatTorsoYawSpring = 0;
      anim.combatTorsoYawVel = 0;
    }
  }

  let lStepX = 0;
  let lStepZ = 0;
  let rStepX = 0;
  let rStepZ = 0;
  let lStepLift = 0;
  let rStepLift = 0;

  if (guardW > 0.004 && canCombatOverlay) {
    const isCrouchCombat = state === 'CROUCH_IDLE' || state === 'CROUCH_WALK';
    const isMovingCombat = footIkMode === 'GAIT';
    const isTiredCombat = state === 'EXHAUSTED' || state === 'EXHAUSTED_WALK';
    const weaveWave = Math.sin(anim.idleTime * 3.6);
    const slipWave = Math.cos(anim.idleTime * 3.6 - 0.55);
    const bounceWave = Math.abs(Math.sin(anim.idleTime * 3.6));

    const s = anim.combatStanceBlend;
    const leadT = (s + 1) * 0.5; // 1 = Orthodox (left lead), 0 = Southpaw (right lead)

    // Athletic boxing/MMA stance (mirrors seamlessly between Orthodox +1 and Southpaw -1)
    let guardPelvisYaw = (isMovingCombat ? -0.22 : -0.34 + weaveWave * 0.032) * s;
    let guardChestYaw = (isMovingCombat ? -0.16 : -0.26 + slipWave * 0.042) * s;
    let guardSpinePitch = isCrouchCombat
      ? 0.30
      : isTiredCombat
      ? 0.22
      : 0.135 + bounceWave * 0.012;
    let guardChestPitch = isCrouchCombat ? 0.14 : isTiredCombat ? 0.11 : 0.062;
    let guardChestRoll = (0.048 + weaveWave * 0.030) * s;
    let guardHeadPitch = isCrouchCombat ? -0.28 : 0.135;
    let guardHeadYaw = (isMovingCombat ? 0.34 : 0.56 - (weaveWave + slipWave) * 0.036) * s;

    if (!isCrouchCombat) {
      TARGET.pelvisY -= (isMovingCombat ? 0.032 : 0.056 + bounceWave * 0.008) * guardW;
      TARGET.pelvisRoll += (0.016 + weaveWave * 0.012) * s * guardW;
    }

    if (footIkMode === 'STAND' && !isCrouchCombat) {
      // Wide, athletic bladed stagger (smoothly switches lead/rear foot between Orthodox & Southpaw)
      lStepX = THREE.MathUtils.lerp(0.072, 0.052, leadT);
      lStepZ = THREE.MathUtils.lerp(-0.185, 0.205, leadT);
      rStepX = THREE.MathUtils.lerp(-0.052, -0.072, leadT);
      rStepZ = THREE.MathUtils.lerp(0.205, -0.185, leadT);

      TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, THREE.MathUtils.lerp(0.20, -0.22, leadT), guardW * 0.88);
      TARGET.lHipZ = THREE.MathUtils.lerp(TARGET.lHipZ, 0.034, guardW * 0.88);
      TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, THREE.MathUtils.lerp(0.34, 0.36, leadT), guardW * 0.88);
      TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, THREE.MathUtils.lerp(-0.22, 0.20, leadT), guardW * 0.88);
      TARGET.rHipZ = THREE.MathUtils.lerp(TARGET.rHipZ, -0.034, guardW * 0.88);
      TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, THREE.MathUtils.lerp(0.36, 0.34, leadT), guardW * 0.88);
      standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, THREE.MathUtils.lerp(0.58, -0.12, leadT), guardW);
      standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, THREE.MathUtils.lerp(0.12, -0.58, leadT), guardW);
      standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, THREE.MathUtils.lerp(0.09, 0.0, leadT), guardW);
      standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, THREE.MathUtils.lerp(0.0, 0.09, leadT), guardW);
    }

    // FK baseline matching tight peek-a-boo boxing shell (Post-FK Spring-Driven 2-Bone IK handles final pose)
    TARGET.lShoulderX = THREE.MathUtils.lerp(TARGET.lShoulderX, THREE.MathUtils.lerp(-1.26, -1.32, leadT), guardW);
    TARGET.lShoulderZ = THREE.MathUtils.lerp(TARGET.lShoulderZ, THREE.MathUtils.lerp(-0.16, -0.14, leadT), guardW);
    TARGET.lElbowX = THREE.MathUtils.lerp(TARGET.lElbowX, THREE.MathUtils.lerp(-2.24, -2.14, leadT), guardW);
    TARGET.lHandX = THREE.MathUtils.lerp(TARGET.lHandX, -0.08, guardW);

    TARGET.rShoulderX = THREE.MathUtils.lerp(TARGET.rShoulderX, THREE.MathUtils.lerp(-1.32, -1.26, leadT), guardW);
    TARGET.rShoulderZ = THREE.MathUtils.lerp(TARGET.rShoulderZ, THREE.MathUtils.lerp(0.14, 0.16, leadT), guardW);
    TARGET.rElbowX = THREE.MathUtils.lerp(TARGET.rElbowX, THREE.MathUtils.lerp(-2.14, -2.24, leadT), guardW);
    TARGET.rHandX = THREE.MathUtils.lerp(TARGET.rHandX, -0.08, guardW);

    // Upper-chest reach lean into outer-range strikes so punches & kicks visually connect cleanly
    let targetReachLean = 0;
    if (hasActiveStrike && combatTargetWorld) {
      const horizDistToTarget = Math.hypot(
        combatTargetWorld.x - joints.root.position.x,
        combatTargetWorld.z - joints.root.position.z
      );
      targetReachLean = THREE.MathUtils.clamp((horizDistToTarget - 0.50) / 0.56, 0, 1) * 0.18;
    }

    if (hasActiveStrike) {
      const lerp2 = (cur: number, lVal: number | null, dVal: number, lw: number, dw: number) =>
        THREE.MathUtils.lerp(lVal !== null ? THREE.MathUtils.lerp(cur, lVal, lw) : cur, dVal, dw);
      const standCombat = footIkMode === 'STAND' && !isCrouchCombat;
      const boxTorso = (
        pyL: number | null,
        pyD: number,
        cyL: number | null,
        cyD: number,
        crL: number | null,
        crD: number | null,
        hyL: number | null,
        hyD: number | null,
        lw: number,
        dw: number,
        lam: number,
        crW = dw
      ) => {
        guardPelvisYaw = lerp2(guardPelvisYaw, pyL, pyD, lw, dw);
        guardChestYaw = lerp2(guardChestYaw, cyL, cyD, lw, dw);
        if (crD !== null) guardChestRoll = lerp2(guardChestRoll, crL, crD, lw, crW);
        else if (crL !== null) guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, crL, lw);
        if (hyD !== null) guardHeadYaw = lerp2(guardHeadYaw, hyL, hyD, lw, dw);
        const activeW = THREE.MathUtils.clamp(Math.max(lw, dw) * 2.2, 0, 1);
        blendLambda = Math.max(blendLambda, THREE.MathUtils.lerp(22, lam, activeW));
      };
      const punchStep = (isLeadPrimary: boolean, leadFwd: number, rearFollow: number) => {
        if (!standCombat) return;
        const stepLeadIsLeft = anim.combatStrikeLeadIsLeft;
        const switchedStance = anim.combatStrikeSwitchedStance;

        if (switchedStance) {
          // Stance switch step: pick rear foot up high and step forward past lead foot into the new stance
          const switchPickUp = Math.sin(
            THREE.MathUtils.clamp(activeStrikeP / 0.30, 0, 1) * Math.PI
          );
          const switchReach =
            THREE.MathUtils.smoothstep(activeStrikeP, 0.02, 0.28) *
            (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.36, 0.84));
          const trailPush =
            THREE.MathUtils.smoothstep(activeStrikeP, 0.14, 0.36) *
            (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.62, 0.90));
          if (stepLeadIsLeft) {
            lStepZ += Math.max(0.13, leadFwd * 0.65) * switchReach;
            lStepLift += switchPickUp * 0.090;
            standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.26, trailPush);
          } else {
            rStepZ += Math.max(0.13, leadFwd * 0.65) * switchReach;
            rStepLift += switchPickUp * 0.090;
            standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.26, trailPush);
          }
        } else {
          // Same-stance step forward:
          // 1) Lead foot lifts and steps ahead (+leadFwd), then plants firmly while hips glide over it
          // 2) Rear foot pushes off with heel lift (-0.14m trail), then picks up to catch back into stance
          const leadOut =
            THREE.MathUtils.smoothstep(activeStrikeP, 0.0, 0.24) *
            (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.28, 0.74));
          const leadPickUp = Math.sin(
            THREE.MathUtils.clamp(activeStrikeP / 0.25, 0, 1) * Math.PI
          );
          const rearTrail =
            THREE.MathUtils.smoothstep(activeStrikeP, 0.02, 0.34) *
            (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.44, 0.86));
          const rearCatchUpLift = Math.sin(
            THREE.MathUtils.clamp((activeStrikeP - 0.40) / 0.44, 0, 1) * Math.PI
          );
          const rearHeelPush =
            THREE.MathUtils.smoothstep(activeStrikeP, 0.08, 0.34) *
            (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.46, 0.78));

          const leadStepAmt = leadFwd * (isLeadPrimary ? 1.12 : 1.0);
          const rearDragAmt = -0.14 + rearFollow * 0.15;
          if (stepLeadIsLeft) {
            lStepZ += leadStepAmt * leadOut;
            lStepLift += leadPickUp * (isLeadPrimary ? 0.078 : 0.068);
            rStepZ += rearDragAmt * rearTrail;
            rStepLift += rearCatchUpLift * 0.056;
            standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.24, rearHeelPush);
          } else {
            rStepZ += leadStepAmt * leadOut;
            rStepLift += leadPickUp * (isLeadPrimary ? 0.078 : 0.068);
            lStepZ += rearDragAmt * rearTrail;
            lStepLift += rearCatchUpLift * 0.056;
            standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.24, rearHeelPush);
          }
        }
      };
      const rearPivot = (lz: number, rz: number, _hipY: number, pitch: number, yaw: number, w: number, lYaw?: number) => {
        if (!standCombat) return;
        lStepZ += lz * w;
        rStepZ += rz * w;
        if (anim.combatStrikeLeadIsLeft) {
          standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, pitch, w);
          standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, yaw, w);
          if (lYaw !== undefined) standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, lYaw, w);
        } else {
          // Southpaw shift: left foot becomes the bracing rear pivot while right foot plants forward
          standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, pitch * 0.72, w);
          standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, 0.34, w);
          standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, 0.04, w);
        }
      };
      const leadPivot = (lz: number, _hipY: number, pitch: number, yaw: number | null, w: number) => {
        if (!standCombat) return;
        lStepZ += lz * w;
        standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, pitch, w);
        if (yaw !== null) standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, yaw, w);
      };

      const isOrtho = anim.combatStrikeLeadIsLeft;
      if (punchType === 'JAB') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.08, 0.27, 0.36, 0.85);
        boxTorso(
          isOrtho ? -0.28 : 0.42,
          -0.44,
          isOrtho ? -0.18 : 0.30,
          -0.52,
          isOrtho ? 0.03 : 0.06,
          -0.08,
          isOrtho ? 0.44 : -0.52,
          0.78,
          load,
          drive,
          42
        );
        guardSpinePitch += (0.085 + targetReachLean) * drive;
        guardChestPitch += 0.025 * drive;
        guardHeadPitch += 0.055 * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.014 * drive;
        punchStep(isOrtho, 0.23, 0.06);
        if (standCombat) {
          standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, -0.04, drive);
          standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.22, drive);
        }
      } else if (punchType === 'RIGHT_CROSS') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.30, 0.40, 0.87);
        boxTorso(-0.44, 0.52, -0.32, 0.64, -0.06, 0.13, 0.60, -0.88, load, drive, 44);
        guardSpinePitch += (0.115 + targetReachLean) * drive;
        guardChestPitch += 0.035 * drive;
        guardHeadPitch += 0.055 * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.018 * (load * 0.4 + drive);
        punchStep(false, 0.21, 0.07);
        rearPivot(0.05, 0.06, 0.24, 0.42, 0.46, drive, 0.08);
      } else if (punchType === 'RIGHT_OVERHAND') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.37, 0.47, 0.90);
        const crashW = Math.max(load * 0.45, drive);
        boxTorso(
          isOrtho ? -0.50 : 0.18,
          0.56,
          isOrtho ? -0.34 : 0.08,
          0.66,
          isOrtho ? 0.16 : -0.10,
          0.28,
          isOrtho ? 0.66 : -0.24,
          -0.88,
          load,
          drive,
          40
        );
        guardSpinePitch += (0.15 + targetReachLean) * drive + 0.04 * load;
        guardChestPitch += 0.075 * drive;
        guardHeadPitch += 0.065 * crashW;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.024 * (load * 0.45 + drive);
        punchStep(!isOrtho, 0.24, 0.08);
        if (standCombat) {
          rStepX -= 0.045 * crashW;
          rearPivot(0.02, 0.06, 0.26, 0.44, 0.48, drive);
        }
      } else if (punchType === 'LEFT_OVERHAND') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.37, 0.47, 0.90);
        const crashW = Math.max(load * 0.45, drive);
        boxTorso(
          isOrtho ? -0.54 : 0.46,
          -0.44,
          isOrtho ? -0.36 : 0.32,
          -0.58,
          -0.18,
          -0.26,
          isOrtho ? 0.72 : -0.60,
          0.58,
          load,
          drive,
          40
        );
        guardSpinePitch += (0.14 + targetReachLean) * drive + 0.04 * load;
        guardChestPitch += 0.07 * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.022 * (load * 0.45 + drive);
        punchStep(isOrtho, 0.23, 0.06);
        if (standCombat) {
          lStepX -= 0.035 * crashW;
          standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.22, drive);
        }
      } else if (punchType === 'RIGHT_DOWN_BACKFIST' || punchType === 'LEFT_DOWN_BACKFIST') {
        const isLeftBackfist = punchType === 'LEFT_DOWN_BACKFIST';
        const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.35, 0.45, 0.90);
        const fallRaw = THREE.MathUtils.clamp((activeStrikeP - 0.15) / 0.20, 0, 1);
        const fallDrop =
          activeStrikeP < 0.15
            ? 0
            : activeStrikeP < 0.35
            ? Math.pow(fallRaw, 1.35)
            : activeStrikeP <= 0.45
            ? 1
            : drive;
        const crouchEnv =
          THREE.MathUtils.smoothstep(activeStrikeP, 0.0, 0.15) *
          (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.54, 0.90));
        const dropW = Math.max(crouchEnv * 0.72, fallDrop);
        const lowTargetNeed = combatTargetWorld
          ? THREE.MathUtils.clamp((playerWorldY + 0.58 - combatTargetWorld.y) / 0.48, 0.35, 1)
          : 0.85;
        const reachExtBoost = targetReachLean * 0.45;
        boxTorso(
          isLeftBackfist ? 0.18 : -0.40,
          isLeftBackfist ? -0.44 : 0.42,
          isLeftBackfist ? 0.28 : -0.34,
          isLeftBackfist ? -0.60 : 0.58,
          isLeftBackfist ? 0.12 : -0.12,
          isLeftBackfist ? -0.24 : 0.24,
          isLeftBackfist ? -0.16 : 0.36,
          isLeftBackfist ? 0.28 : -0.30,
          load,
          fallDrop,
          46
        );
        guardSpinePitch +=
          (isCrouchCombat ? 0.10 : 0.16) * crouchEnv +
          ((isCrouchCombat ? 0.14 : 0.28) + 0.06 * lowTargetNeed + reachExtBoost) * fallDrop;
        guardChestPitch +=
          (isCrouchCombat ? 0.04 : 0.06) * crouchEnv +
          ((isCrouchCombat ? 0.06 : 0.12) + 0.04 * lowTargetNeed) * fallDrop;
        guardHeadPitch = THREE.MathUtils.lerp(
          guardHeadPitch,
          -0.34 - 0.06 * fallDrop,
          Math.max(crouchEnv * 0.85, fallDrop)
        );
        if (!isCrouchCombat) {
          TARGET.pelvisY -=
            0.22 * crouchEnv + (0.16 + 0.10 * lowTargetNeed) * fallDrop;
          TARGET.pelvisPitch +=
            0.05 * crouchEnv + 0.07 * fallDrop;
          kineticPoleOutward = Math.max(kineticPoleOutward, 0.16 * Math.max(crouchEnv, fallDrop));
        } else {
          TARGET.pelvisY -= 0.05 * crouchEnv + 0.04 * fallDrop;
          TARGET.pelvisPitch += 0.05 * fallDrop;
        }
        if (standCombat) {
          const dropPickUp = Math.sin(THREE.MathUtils.clamp(activeStrikeP / 0.24, 0, 1) * Math.PI) * 0.048;
          if (isLeftBackfist) {
            lStepX += 0.045 * crouchEnv - 0.024 * fallDrop;
            lStepZ += 0.11 * crouchEnv + 0.04 * fallDrop;
            lStepLift += dropPickUp;
            rStepX -= 0.045 * crouchEnv - 0.024 * fallDrop;
            rStepZ -= 0.11 * crouchEnv + 0.04 * fallDrop;
            standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, 0.22, dropW);
            standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, -0.24, crouchEnv);
          } else {
            rStepX -= 0.045 * crouchEnv - 0.024 * fallDrop;
            rStepZ += 0.11 * crouchEnv + 0.04 * fallDrop;
            rStepLift += dropPickUp;
            lStepX += 0.045 * crouchEnv - 0.024 * fallDrop;
            lStepZ -= 0.11 * crouchEnv + 0.04 * fallDrop;
            standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, 0.28, dropW);
            standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, 0.28, crouchEnv);
          }
        }
      } else if (punchType === 'RIGHT_UPPERCUT') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.33, 0.43, 0.88);
        boxTorso(
          isOrtho ? -0.48 : 0.18,
          0.48,
          isOrtho ? -0.34 : 0.08,
          0.58,
          isOrtho ? -0.22 : 0.12,
          0.18,
          isOrtho ? 0.60 : -0.22,
          -0.78,
          load,
          drive,
          42
        );
        guardSpinePitch += (combatTargetLower ? 0.15 : 0.09) * load + (combatTargetLower ? 0.06 : -0.02) * drive;
        guardChestPitch += 0.05 * load - 0.08 * drive;
        if (!isCrouchCombat) TARGET.pelvisY += -0.072 * load + 0.032 * drive;
        punchStep(!isOrtho, 0.19, 0.06);
        rearPivot(0.04, 0.04, 0.24, 0.34, 0.40, drive);
      } else if (punchType === 'LEFT_UPPERCUT') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.33, 0.43, 0.88);
        boxTorso(
          isOrtho ? 0.18 : 0.46,
          -0.46,
          isOrtho ? 0.24 : 0.34,
          -0.56,
          0.22,
          -0.14,
          isOrtho ? -0.20 : -0.58,
          0.74,
          load,
          drive,
          42
        );
        guardSpinePitch += (combatTargetLower ? 0.14 : 0.085) * load + (combatTargetLower ? 0.05 : -0.02) * drive;
        guardChestPitch += 0.045 * load - 0.075 * drive;
        if (!isCrouchCombat) TARGET.pelvisY += -0.068 * load + 0.028 * drive;
        punchStep(isOrtho, 0.20, 0.05);
        leadPivot(0.04, 0, 0.22, -0.24, drive);
      } else if (punchType === 'RIGHT_HOOK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.33, 0.43, 0.88);
        boxTorso(
          isOrtho ? -0.48 : 0.18,
          0.54,
          isOrtho ? -0.30 : 0.08,
          0.66,
          isOrtho ? -0.10 : 0.08,
          0.16,
          isOrtho ? 0.58 : -0.24,
          -0.88,
          load,
          drive,
          42
        );
        guardSpinePitch += (0.09 + targetReachLean * 0.5) * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.018 * (load * 0.45 + drive);
        punchStep(!isOrtho, 0.20, 0.06);
        rearPivot(0.04, 0.03, 0.24, 0.36, 0.44, drive);
      } else if (punchType === 'LEFT_HOOK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.33, 0.43, 0.88);
        boxTorso(
          isOrtho ? -0.18 : 0.46,
          -0.56,
          isOrtho ? -0.08 : 0.30,
          -0.68,
          0.12,
          -0.16,
          isOrtho ? 0.24 : -0.58,
          0.86,
          load,
          drive,
          42
        );
        guardSpinePitch += (0.085 + targetReachLean * 0.5) * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.018 * (load * 0.45 + drive);
        punchStep(isOrtho, 0.21, 0.05);
        leadPivot(0.04, 0.24, 0.24, -0.38, drive);
      } else if (punchType === 'RIGHT_BODY_HOOK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.31, 0.41, 0.88);
        boxTorso(
          isOrtho ? -0.46 : 0.16,
          0.52,
          isOrtho ? -0.28 : 0.08,
          0.64,
          isOrtho ? -0.18 : 0.12,
          0.22,
          isOrtho ? 0.56 : -0.24,
          -0.82,
          load,
          drive,
          42
        );
        guardSpinePitch += (0.095 + targetReachLean * 0.4) * drive + 0.055 * load;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.058 * (load * 0.6 + drive);
        punchStep(!isOrtho, 0.19, 0.05);
        rearPivot(0.03, 0.02, 0.22, 0.32, 0.40, drive);
      } else if (punchType === 'LEFT_BODY_HOOK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.31, 0.41, 0.88);
        boxTorso(
          isOrtho ? -0.16 : 0.46,
          -0.52,
          isOrtho ? -0.08 : 0.28,
          -0.64,
          0.18,
          -0.22,
          isOrtho ? 0.24 : -0.56,
          0.80,
          load,
          drive,
          42
        );
        guardSpinePitch += (0.09 + targetReachLean * 0.4) * drive + 0.05 * load;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.058 * (load * 0.6 + drive);
        punchStep(isOrtho, 0.20, 0.05);
        if (standCombat) lStepX += 0.04 * (load * 0.5 + drive);
        leadPivot(0.04, 0.22, 0.22, -0.34, drive);
      } else if (punchType === 'RIGHT_BODY_CROSS') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.10, 0.30, 0.40, 0.87);
        const dropW = Math.max(load * 0.55, drive);
        boxTorso(-0.44, 0.52, -0.28, 0.66, null, -0.18, 0.56, -0.84, load, drive, 44, dropW);
        guardSpinePitch += (0.16 + targetReachLean * 0.6) * drive + 0.06 * load;
        guardChestPitch += 0.06 * drive;
        guardHeadPitch -= 0.06 * dropW;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.085 * dropW;
        punchStep(false, 0.21, 0.06);
        rearPivot(0.05, 0.04, 0.24, 0.34, 0.42, drive, 0.08);
      } else if (punchType === 'LEFT_SHOVEL_HOOK') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.31, 0.41, 0.88);
        boxTorso(
          isOrtho ? -0.20 : 0.44,
          -0.48,
          isOrtho ? -0.10 : 0.28,
          -0.58,
          0.18,
          -0.18,
          isOrtho ? 0.26 : -0.54,
          0.72,
          load,
          drive,
          42
        );
        guardSpinePitch += (0.06 + targetReachLean * 0.35) * drive + 0.04 * load;
        guardChestPitch += 0.03 * load - 0.05 * drive;
        if (!isCrouchCombat) TARGET.pelvisY += -0.055 * load + 0.018 * drive;
        punchStep(isOrtho, 0.20, 0.05);
        if (standCombat) lStepX += 0.038 * (load * 0.45 + drive);
        leadPivot(0.04, 0.24, 0.22, -0.34, drive);
      } else if (punchType === 'RIGHT_ELBOW') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.29, 0.39, 0.87);
        boxTorso(
          isOrtho ? -0.44 : 0.20,
          0.58,
          isOrtho ? -0.28 : 0.10,
          0.70,
          isOrtho ? -0.08 : 0.08,
          0.16,
          isOrtho ? 0.58 : -0.26,
          -0.88,
          load,
          drive,
          44
        );
        guardSpinePitch += 0.075 * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.016 * drive;
        punchStep(!isOrtho, 0.18, 0.05);
        rearPivot(0.03, 0.02, 0.24, 0.32, 0.42, drive);
      } else if (punchType === 'LEFT_ELBOW') {
        const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.29, 0.39, 0.87);
        boxTorso(
          isOrtho ? -0.20 : 0.44,
          -0.54,
          isOrtho ? -0.10 : 0.28,
          -0.66,
          0.10,
          -0.16,
          isOrtho ? 0.26 : -0.58,
          0.84,
          load,
          drive,
          44
        );
        guardSpinePitch += 0.075 * drive;
        if (!isCrouchCombat) TARGET.pelvisY -= 0.016 * drive;
        punchStep(isOrtho, 0.19, 0.05);
        leadPivot(0.04, 0.22, 0.22, -0.36, drive);
      } else if (isLegStrike) {
        const ks = kickIsLeft ? -1 : 1;
        const kickStepEnv =
          THREE.MathUtils.smoothstep(activeStrikeP, 0.0, 0.22) *
          (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.60, 0.92));
        const kickStepLift = Math.sin(THREE.MathUtils.clamp(activeStrikeP / 0.24, 0, 1) * Math.PI) * 0.052;
        const applyKickSupportFoot = (
          centerPullX: number,
          stepZ: number,
          outwardYaw: number,
          pitch: number,
          yawW: number,
          pitchW: number
        ) => {
          if (kickIsLeft) {
            if (!isCrouchCombat) {
              rStepX = THREE.MathUtils.lerp(rStepX, centerPullX, yawW);
              rStepZ = THREE.MathUtils.lerp(rStepZ, stepZ, Math.max(yawW, kickStepEnv));
              rStepLift += kickStepLift;
            }
            standRFootYaw = THREE.MathUtils.lerp(standRFootYaw, -outwardYaw, yawW);
            standRFootPitch = THREE.MathUtils.lerp(standRFootPitch, pitch, pitchW);
          } else {
            if (!isCrouchCombat) {
              lStepX = THREE.MathUtils.lerp(lStepX, -centerPullX, yawW);
              lStepZ = THREE.MathUtils.lerp(lStepZ, stepZ, Math.max(yawW, kickStepEnv));
              lStepLift += kickStepLift;
            }
            standLFootYaw = THREE.MathUtils.lerp(standLFootYaw, outwardYaw, yawW);
            standLFootPitch = THREE.MathUtils.lerp(standLFootPitch, pitch, pitchW);
          }
        };

        if (isFrontPushKick) {
          const { load, extend, weight } = evalKickPhases(0.14, 0.34, 0.45, 0.69, 0.93);
          const turnW = Math.max(weight * 0.80, extend);
          guardPelvisYaw = THREE.MathUtils.lerp(
            guardPelvisYaw,
            ks * THREE.MathUtils.lerp(0.34, 0.16, kickTargetLowness),
            turnW
          );
          guardChestYaw = THREE.MathUtils.lerp(
            guardChestYaw,
            ks * THREE.MathUtils.lerp(-0.28, -0.12, kickTargetLowness),
            extend
          );
          guardChestRoll = THREE.MathUtils.lerp(
            guardChestRoll,
            ks * THREE.MathUtils.lerp(0.11, 0.04, kickTargetLowness),
            extend
          );
          guardSpinePitch +=
            0.06 * load + THREE.MathUtils.lerp(-0.12, 0.24, kickTargetLowness) * extend;
          guardChestPitch += THREE.MathUtils.lerp(-0.06, 0.14, kickTargetLowness) * extend;
          guardHeadPitch += (0.14 + 0.18 * kickTargetLowness) * extend;
          if (!isCrouchCombat) {
            TARGET.pelvisPitch -= THREE.MathUtils.lerp(0.14, 0.04, kickTargetLowness) * extend * guardW;
            TARGET.pelvisY -=
              0.016 * load + (0.012 + 0.040 * kickTargetLowness) * Math.max(weight * 0.6, extend);
          }
          applyKickSupportFoot(
            0.042,
            0.14,
            THREE.MathUtils.lerp(0.64, 0.38, kickTargetLowness),
            0.12,
            turnW,
            extend
          );
          blendLambda = Math.max(blendLambda, THREE.MathUtils.lerp(22, 40, THREE.MathUtils.clamp(turnW * 2.2, 0, 1)));
        } else if (isRoundhouseKick) {
          const { load, extend, weight } = evalKickPhases(0.13, 0.35, 0.43, 0.67, 0.93);
          const turnW = Math.max(weight * 0.92, extend);
          guardPelvisYaw = THREE.MathUtils.lerp(
            guardPelvisYaw,
            ks * THREE.MathUtils.lerp(1.24, 0.74, kickTargetLowness),
            turnW
          );
          guardChestYaw = THREE.MathUtils.lerp(
            guardChestYaw,
            ks * THREE.MathUtils.lerp(-0.34, -0.12, kickTargetLowness),
            extend
          );
          guardChestRoll = THREE.MathUtils.lerp(
            guardChestRoll,
            ks * THREE.MathUtils.lerp(0.28, 0.14, kickTargetLowness),
            extend
          );
          guardSpinePitch +=
            0.05 * load + THREE.MathUtils.lerp(-0.08, 0.22, kickTargetLowness) * extend;
          guardChestPitch += THREE.MathUtils.lerp(-0.04, 0.12, kickTargetLowness) * extend;
          guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, ks * -0.44, extend);
          guardHeadPitch += (0.10 + 0.20 * kickTargetLowness) * extend;
          if (!isCrouchCombat && !isAirborneKickState) {
            TARGET.pelvisY -= (0.016 + 0.042 * kickTargetLowness) * Math.max(weight * 0.6, extend);
          }
          if (isAirborneKickState) {
            const airW = Math.max(weight * 0.85, extend);
            if (kickIsLeft) {
              TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, -0.66, airW);
              TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, 1.54, airW);
              TARGET.rFootX = THREE.MathUtils.lerp(TARGET.rFootX, 0.24, airW);
            } else {
              TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, -0.66, airW);
              TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, 1.54, airW);
              TARGET.lFootX = THREE.MathUtils.lerp(TARGET.lFootX, 0.24, airW);
            }
            TARGET.pelvisRoll += ks * -0.16 * airW;
          }
          applyKickSupportFoot(
            0.052,
            0.13,
            THREE.MathUtils.lerp(1.42, 0.94, kickTargetLowness),
            0.18,
            turnW,
            extend
          );
          blendLambda = Math.max(blendLambda, THREE.MathUtils.lerp(22, 42, THREE.MathUtils.clamp(turnW * 2.2, 0, 1)));
        } else if (isLowLegKick) {
          const { load, extend, weight } = evalKickPhases(0.11, 0.32, 0.41, 0.65, 0.92);
          const turnW = Math.max(weight * 0.88, extend);
          guardPelvisYaw = THREE.MathUtils.lerp(
            guardPelvisYaw,
            ks * THREE.MathUtils.lerp(0.98, 0.56, kickTargetLowness),
            turnW
          );
          guardChestYaw = THREE.MathUtils.lerp(
            guardChestYaw,
            ks * THREE.MathUtils.lerp(-0.26, -0.08, kickTargetLowness),
            extend
          );
          guardChestRoll = THREE.MathUtils.lerp(
            guardChestRoll,
            ks * THREE.MathUtils.lerp(0.22, 0.10, kickTargetLowness),
            extend
          );
          guardSpinePitch += 0.06 * load + (0.10 + 0.22 * kickTargetLowness) * extend;
          guardChestPitch += 0.05 + 0.10 * kickTargetLowness * extend;
          guardHeadYaw = THREE.MathUtils.lerp(
            guardHeadYaw,
            ks * THREE.MathUtils.lerp(-0.34, -0.16, kickTargetLowness),
            extend
          );
          guardHeadPitch += (0.10 + 0.22 * kickTargetLowness) * extend;
          if (!isCrouchCombat) {
            TARGET.pelvisY -= (0.052 + 0.036 * kickTargetLowness) * Math.max(weight * 0.65, extend);
          }
          applyKickSupportFoot(
            0.046,
            0.14,
            THREE.MathUtils.lerp(1.16, 0.72, kickTargetLowness),
            0.10,
            turnW,
            extend
          );
          blendLambda = Math.max(blendLambda, THREE.MathUtils.lerp(22, 42, THREE.MathUtils.clamp(turnW * 2.2, 0, 1)));
        } else if (isStomp) {
          // GTA V-style Stomp: high knee cock + balance lean -> violent downward crunch
          const liftT = THREE.MathUtils.smoothstep(activeStrikeP, 0.0, 0.32);
          const stompRaw = THREE.MathUtils.clamp((activeStrikeP - 0.32) / 0.16, 0, 1);
          const stompDrive =
            activeStrikeP < 0.32
              ? 0
              : activeStrikeP < 0.48
              ? Math.pow(stompRaw, 1.55)
              : activeStrikeP <= 0.56
              ? 1
              : 1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.56, 0.90);
          const liftCock = liftT * (1 - stompDrive * 0.85);
          const stompW = Math.max(liftT * (1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.74, 0.93)), stompDrive);

          guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, ks * 0.30, stompW);
          guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, ks * -0.18, stompW);
          guardChestRoll = THREE.MathUtils.lerp(
            guardChestRoll,
            ks * (0.09 * liftCock + 0.12 * stompDrive),
            stompW
          );
          guardSpinePitch += -0.06 * liftCock + 0.26 * stompDrive;
          guardChestPitch += -0.04 * liftCock + 0.14 * stompDrive;
          guardHeadPitch += 0.36 * liftCock + 0.48 * stompDrive;
          if (!isCrouchCombat) {
            TARGET.pelvisPitch += -0.05 * liftCock + 0.11 * stompDrive * guardW;
            TARGET.pelvisY += 0.026 * liftCock - 0.088 * stompDrive;
          }
          applyKickSupportFoot(0.056, 0.0, 0.42, 0.04, stompW, stompDrive);
          blendLambda = Math.max(blendLambda, THREE.MathUtils.lerp(22, 42, THREE.MathUtils.clamp(stompW * 2.2, 0, 1)));
        } else {
          // CLINCH_KNEE / LEFT_CLINCH_KNEE (grounded spear/clinch knee or airborne flying knee)
          const { load, extend, weight } = evalKickPhases(0.11, 0.30, 0.41, 0.67, 0.93);
          const kneeW = Math.max(weight * 0.82, extend);
          guardPelvisYaw = THREE.MathUtils.lerp(guardPelvisYaw, ks * 0.50, kneeW);
          guardChestYaw = THREE.MathUtils.lerp(guardChestYaw, ks * -0.22, extend);
          guardChestRoll = THREE.MathUtils.lerp(guardChestRoll, ks * 0.16, extend);
          guardSpinePitch += 0.08 * load - (isAirborneKickState ? 0.22 : 0.18) * extend;
          guardChestPitch -= (isAirborneKickState ? 0.12 : 0.10) * extend;
          guardHeadYaw = THREE.MathUtils.lerp(guardHeadYaw, ks * -0.18, extend);
          guardHeadPitch += 0.24 * extend;
          if (!isCrouchCombat) {
            TARGET.pelvisPitch -= (isAirborneKickState ? 0.28 : 0.24) * extend * guardW;
            TARGET.pelvisY += -0.022 * load + (isAirborneKickState ? 0.068 : 0.056) * extend;
          }
          if (isAirborneKickState) {
            const airW = Math.max(weight * 0.85, extend);
            if (kickIsLeft) {
              TARGET.rHipX = THREE.MathUtils.lerp(TARGET.rHipX, 0.42, airW);
              TARGET.rKneeX = THREE.MathUtils.lerp(TARGET.rKneeX, 1.58, airW);
              TARGET.rFootX = THREE.MathUtils.lerp(TARGET.rFootX, 0.42, airW);
            } else {
              TARGET.lHipX = THREE.MathUtils.lerp(TARGET.lHipX, 0.42, airW);
              TARGET.lKneeX = THREE.MathUtils.lerp(TARGET.lKneeX, 1.58, airW);
              TARGET.lFootX = THREE.MathUtils.lerp(TARGET.lFootX, 0.42, airW);
            }
          }
          applyKickSupportFoot(0.044, 0.12, 0.56, 0.34, kneeW, extend);
          blendLambda = Math.max(blendLambda, THREE.MathUtils.lerp(22, 44, THREE.MathUtils.clamp(kneeW * 2.2, 0, 1)));
        }
      }
    }

    TARGET.pelvisYaw = THREE.MathUtils.lerp(
      TARGET.pelvisYaw,
      guardPelvisYaw,
      guardW * (isMovingCombat ? 0.78 : 1.0)
    );
    TARGET.spineYaw = THREE.MathUtils.lerp(TARGET.spineYaw, 0.02, guardW);
    TARGET.chestYaw = THREE.MathUtils.lerp(
      TARGET.chestYaw,
      guardChestYaw + anim.combatTorsoYawSpring,
      guardW
    );
    TARGET.chestRoll = THREE.MathUtils.lerp(TARGET.chestRoll, guardChestRoll, guardW);
    TARGET.spinePitch = THREE.MathUtils.lerp(
      TARGET.spinePitch,
      guardSpinePitch + anim.combatTorsoPitchSpring * 0.45,
      guardW
    );
    TARGET.chestPitch = THREE.MathUtils.lerp(
      TARGET.chestPitch,
      guardChestPitch + anim.combatTorsoPitchSpring * 0.55,
      guardW
    );
    TARGET.headPitch = THREE.MathUtils.lerp(TARGET.headPitch, guardHeadPitch, guardW);
    TARGET.headYaw = THREE.MathUtils.lerp(TARGET.headYaw, guardHeadYaw, guardW);

    anim.lStandFootOffX = THREE.MathUtils.damp(anim.lStandFootOffX, lStepX, 24, dt);
    anim.lStandFootOffZ = THREE.MathUtils.damp(anim.lStandFootOffZ, lStepZ, 24, dt);
    anim.rStandFootOffX = THREE.MathUtils.damp(anim.rStandFootOffX, rStepX, 24, dt);
    anim.rStandFootOffZ = THREE.MathUtils.damp(anim.rStandFootOffZ, rStepZ, 24, dt);
    anim.lStandStepLiftY = THREE.MathUtils.damp(anim.lStandStepLiftY, lStepLift, 32, dt);
    anim.rStandStepLiftY = THREE.MathUtils.damp(anim.rStandStepLiftY, rStepLift, 32, dt);
    anim.standLFootPitch = THREE.MathUtils.damp(anim.standLFootPitch, standLFootPitch, 24, dt);
    anim.standRFootPitch = THREE.MathUtils.damp(anim.standRFootPitch, standRFootPitch, 24, dt);
    anim.standLFootYaw = THREE.MathUtils.damp(anim.standLFootYaw, standLFootYaw, 24, dt);
    anim.standRFootYaw = THREE.MathUtils.damp(anim.standRFootYaw, standRFootYaw, 24, dt);

    blendLambda = Math.max(blendLambda, 22);
  } else {
    anim.lStandFootOffX = THREE.MathUtils.damp(anim.lStandFootOffX, 0, 18, dt);
    anim.lStandFootOffZ = THREE.MathUtils.damp(anim.lStandFootOffZ, 0, 18, dt);
    anim.rStandFootOffX = THREE.MathUtils.damp(anim.rStandFootOffX, 0, 18, dt);
    anim.rStandFootOffZ = THREE.MathUtils.damp(anim.rStandFootOffZ, 0, 18, dt);
    anim.lStandStepLiftY = THREE.MathUtils.damp(anim.lStandStepLiftY, 0, 20, dt);
    anim.rStandStepLiftY = THREE.MathUtils.damp(anim.rStandStepLiftY, 0, 20, dt);
    anim.standLFootPitch = THREE.MathUtils.damp(anim.standLFootPitch, 0, 18, dt);
    anim.standRFootPitch = THREE.MathUtils.damp(anim.standRFootPitch, 0, 18, dt);
    anim.standLFootYaw = THREE.MathUtils.damp(anim.standLFootYaw, 0.07, 18, dt);
    anim.standRFootYaw = THREE.MathUtils.damp(anim.standRFootYaw, -0.07, 18, dt);
  }

  const canReachDoor =
    doorBargeProgress <= 0 &&
    anim.combatGuardBlend < 0.05 &&
    punchProgress <= 0 &&
    (state === 'IDLE' ||
      state === 'IDLE_QUIRK' ||
      state === 'WALK' ||
      state === 'RUN' ||
      state === 'SPRINT' ||
      state === 'TAP_SPRINT' ||
      state === 'EXHAUSTED' ||
      state === 'EXHAUSTED_WALK' ||
      state === 'CROUCH_IDLE' ||
      state === 'CROUCH_WALK');

  const doorReachActive = Boolean(canReachDoor && doorReach && doorReach.weight > 0.01);
  if (doorReachActive && doorReach) {
    if (anim.doorReachWeight < 0.03) {
      anim.doorReachSide = doorReach.side;
    }
    const weightRate = doorReach.weight > anim.doorReachWeight ? 6.8 : 8.2;
    anim.doorReachWeight = THREE.MathUtils.damp(anim.doorReachWeight, doorReach.weight, weightRate, dt);
    TARGET.spinePitch += 0.075 * anim.doorReachWeight;
    TARGET.chestYaw += -anim.doorReachSide * 0.14 * anim.doorReachWeight;
  } else {
    anim.doorReachWeight = THREE.MathUtils.damp(anim.doorReachWeight, 0, 8.2, dt);
    if (anim.doorReachWeight < 0.004) anim.doorReachWeight = 0;
  }

  // GTA 5-style smooth cross-fade envelope between animation states (keep climb sway responsive!)
  let effLambda = blendLambda;
  if (anim.transitionTimer > 0) {
    const transProg = 1 - anim.transitionTimer / Math.max(0.01, anim.transitionDuration);
    const ease = transProg * transProg * (3 - 2 * transProg);
    const minCrossLambda =
      hasActiveStrike ? 26.0 : state === 'CLIMB_VAULT' ? 24.0 : state === 'CLIMB' ? 14.0 : 6.8;
    effLambda = THREE.MathUtils.lerp(Math.min(blendLambda, minCrossLambda), blendLambda, ease);
  }

  const d = (cur: number, tgt: number) => THREE.MathUtils.damp(cur, tgt, effLambda, dt);

  anim.basePelvisY = d(anim.basePelvisY, TARGET.pelvisY);
  if (footIkMode === 'NONE') {
    anim.pelvisIkDrop = THREE.MathUtils.damp(anim.pelvisIkDrop, 0, 10, dt);
    anim.lFootIkBlend = THREE.MathUtils.damp(anim.lFootIkBlend, 0, 10, dt);
    anim.rFootIkBlend = THREE.MathUtils.damp(anim.rFootIkBlend, 0, 10, dt);
    // Clear stale surface/target heights & world stance pins whenever foot IK is inactive
    anim.ikInitialized = false;
    anim.rootPosInit = false;
    anim.lPinValid = false;
    anim.rPinValid = false;
    anim.lWasSwinging = false;
    anim.rWasSwinging = false;
  }

  joints.pelvis.position.x = d(joints.pelvis.position.x, TARGET.pelvisX);
  joints.pelvis.position.y = anim.basePelvisY + anim.pelvisIkDrop;
  joints.pelvis.position.z = 0;
  joints.rollPivot.position.x = 0;
  joints.rollPivot.position.y = useDirectRagdollHeight
    ? TARGET.rollPivotY
    : d(joints.rollPivot.position.y, TARGET.rollPivotY);
  joints.rollPivot.position.z = 0;

  if (useDirectRagdollOrientation) {
    joints.rollPivot.rotation.set(TARGET.rollPivotX, TARGET.rollPivotYRot, TARGET.rollPivotZ);
  } else {
    joints.rollPivot.rotation.x = d(joints.rollPivot.rotation.x, TARGET.rollPivotX);
    joints.rollPivot.rotation.y = d(joints.rollPivot.rotation.y, TARGET.rollPivotYRot);
    joints.rollPivot.rotation.z = d(joints.rollPivot.rotation.z, TARGET.rollPivotZ);
  }

  joints.pelvis.rotation.y = d(joints.pelvis.rotation.y, TARGET.pelvisYaw);
  joints.pelvis.rotation.x = d(joints.pelvis.rotation.x, TARGET.pelvisPitch);
  joints.pelvis.rotation.z = d(joints.pelvis.rotation.z, TARGET.pelvisRoll);

  joints.spine.rotation.x = d(joints.spine.rotation.x, TARGET.spinePitch);
  joints.spine.rotation.y = d(joints.spine.rotation.y, TARGET.spineYaw);
  joints.spine.rotation.z = d(joints.spine.rotation.z, 0);
  joints.chest.rotation.x = d(joints.chest.rotation.x, TARGET.chestPitch);
  joints.chest.rotation.y = d(joints.chest.rotation.y, TARGET.chestYaw);
  joints.chest.rotation.z = d(joints.chest.rotation.z, TARGET.chestRoll);

  joints.neck.rotation.x = d(joints.neck.rotation.x, 0);
  joints.neck.rotation.y = d(joints.neck.rotation.y, 0);
  joints.neck.rotation.z = d(joints.neck.rotation.z, 0);

  joints.head.rotation.x = d(joints.head.rotation.x, TARGET.headPitch);
  joints.head.rotation.y = d(joints.head.rotation.y, TARGET.headYaw);
  joints.head.rotation.z = d(joints.head.rotation.z, 0);

  const dampRot = (e: THREE.Euler, x: number, y = 0, z = 0) => e.set(d(e.x, x), d(e.y, y), d(e.z, z));
  dampRot(joints.leftShoulder.rotation, TARGET.lShoulderX, 0, TARGET.lShoulderZ);
  dampRot(joints.leftElbow.rotation, TARGET.lElbowX);
  dampRot(joints.leftHand.rotation, TARGET.lHandX);

  dampRot(joints.rightShoulder.rotation, TARGET.rShoulderX, 0, TARGET.rShoulderZ);
  dampRot(joints.rightElbow.rotation, TARGET.rElbowX);
  dampRot(joints.rightHand.rotation, TARGET.rHandX);

  anim.fkLHipX = d(anim.fkLHipX, TARGET.lHipX);
  anim.fkLHipY = d(anim.fkLHipY, TARGET.lHipY);
  anim.fkLHipZ = d(anim.fkLHipZ, TARGET.lHipZ);
  anim.fkLKneeX = d(anim.fkLKneeX, TARGET.lKneeX);
  anim.fkLFootX = d(anim.fkLFootX, TARGET.lFootX);
  anim.fkRHipX = d(anim.fkRHipX, TARGET.rHipX);
  anim.fkRHipY = d(anim.fkRHipY, TARGET.rHipY);
  anim.fkRHipZ = d(anim.fkRHipZ, TARGET.rHipZ);
  anim.fkRKneeX = d(anim.fkRKneeX, TARGET.rKneeX);
  anim.fkRFootX = d(anim.fkRFootX, TARGET.rFootX);

  joints.leftHip.rotation.set(anim.fkLHipX, anim.fkLHipY, anim.fkLHipZ);
  joints.leftKnee.rotation.set(anim.fkLKneeX, 0, 0);
  joints.leftFoot.rotation.set(anim.fkLFootX, 0, 0);

  joints.rightHip.rotation.set(anim.fkRHipX, anim.fkRHipY, anim.fkRHipZ);
  joints.rightKnee.rotation.set(anim.fkRKneeX, 0, 0);
  joints.rightFoot.rotation.set(anim.fkRFootX, 0, 0);

  // 1) Precision 4-Limb Rung Grabbing IK on Ladder
  if (state === 'LADDER_CLIMB' && ladder && ladder.rungYs.length >= 2 && ladder.exitProgress <= 0) {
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
      return;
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
    return;
  }

  // 2) Zero-Clip 2-Bone Analytical Leg & Foot Placement + Stair-Aware Foot Kinetics Gait Solver
  if (footIkMode !== 'NONE' || isAirborneKickState) {
    const heightSampler = sampleSurfaceHeight ?? _flatFloorSampler;
    joints.root.updateMatrixWorld(true);
    joints.leftHip.getWorldPosition(_lHipWorld);
    joints.rightHip.getWorldPosition(_rHipWorld);
    joints.leftFoot.getWorldPosition(_lFootWorld);
    joints.rightFoot.getWorldPosition(_rFootWorld);

    const wasIkInit = anim.ikInitialized;
    if (!anim.ikInitialized) {
      anim.lFootSurfaceY = playerWorldY;
      anim.rFootSurfaceY = playerWorldY;
      anim.lFootTargetY = _lFootWorld.y;
      anim.rFootTargetY = _rFootWorld.y;
      anim.lFootTargetX = _lFootWorld.x;
      anim.lFootTargetZ = _lFootWorld.z;
      anim.rFootTargetX = _rFootWorld.x;
      anim.rFootTargetZ = _rFootWorld.z;
      anim.lInSwing = false;
      anim.rInSwing = false;
      anim.lSwingStartSurfY = playerWorldY;
      anim.rSwingStartSurfY = playerWorldY;
      anim.lStanceLockSurfY = playerWorldY;
      anim.rStanceLockSurfY = playerWorldY;
      anim.ikInitialized = true;
    }

    _fwdVec.set(0, 0, 1).applyQuaternion(joints.root.quaternion);
    _sideVec.set(1, 0, 0).applyQuaternion(joints.root.quaternion);

    if (footIkMode === 'STAND' || footIkMode === 'GAIT') {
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
        const sampleKinetic = (sideSign: 1 | -1, out: FootKineticSample) =>
          computeFootKineticStep(
            {
              gaitPhase: anim.gaitPhase,
              sideSign,
              moveFwd: anim.smoothMoveFwd,
              moveLeft: anim.smoothMoveLeft,
              amplitude: kineticAmplitude,
              crouching: kineticCrouching,
              strideFwd,
              strideBack,
              strideSide,
              stanceHalfWidth: stanceHalfW,
              swingHeight: swingH,
              stairSlope: anim.smoothStairSlope,
              dutyStance: kineticDuty,
              runMix: kineticRunMix,
            },
            out
          );
        sampleKinetic(1, _lKinetic);
        sampleKinetic(-1, _rKinetic);

        const rx = joints.root.position.x;
        const rz = joints.root.position.z;
        let lKinWorldX = rx + _sideVec.x * _lKinetic.localX + _fwdVec.x * _lKinetic.localZ;
        let lKinWorldZ = rz + _sideVec.z * _lKinetic.localX + _fwdVec.z * _lKinetic.localZ;
        let rKinWorldX = rx + _sideVec.x * _rKinetic.localX + _fwdVec.x * _rKinetic.localZ;
        let rKinWorldZ = rz + _sideVec.z * _rKinetic.localX + _fwdVec.z * _rKinetic.localZ;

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

          const solvePinnedFootXZ = (
            sideSign: 1 | -1,
            kinX: number,
            kinZ: number,
            swingProg: number,
            liftY: number,
            footWorld: THREE.Vector3,
            outTarget: THREE.Vector3
          ) => {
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
          };

          solvePinnedFootXZ(1, lKinWorldX, lKinWorldZ, _lKinetic.swingProgress, _lKinetic.liftY, _lFootWorld, _lTargetWorld);
          solvePinnedFootXZ(-1, rKinWorldX, rKinWorldZ, _rKinetic.swingProgress, _rKinetic.liftY, _rFootWorld, _rTargetWorld);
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
          const setStandAnchor = (sideX: number, offX: number, offZ: number, footW: THREE.Vector3, out: THREE.Vector3) => {
            const ax = rx + _sideVec.x * (sideX + offX) + _fwdVec.x * offZ;
            const az = rz + _sideVec.z * (sideX + offX) + _fwdVec.z * offZ;
            out.set(THREE.MathUtils.lerp(footW.x, ax, standGuardW), footW.y, THREE.MathUtils.lerp(footW.z, az, standGuardW));
          };
          setStandAnchor(0.098, anim.lStandFootOffX, anim.lStandFootOffZ, _lFootWorld, _lTargetWorld);
          setStandAnchor(-0.098, anim.rStandFootOffX, anim.rStandFootOffZ, _rFootWorld, _rTargetWorld);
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
      const sampleAndNudge = (
        target: THREE.Vector3,
        res: FootprintSampleResult,
        wallNorm: THREE.Vector2
      ) => {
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
      };
      sampleAndNudge(_lTargetWorld, _footprintResultL, _footWallNormL);
      sampleAndNudge(_rTargetWorld, _footprintResultR, _footWallNormR);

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

        const solveFootStairEnvelope = (
          sideSign: 1 | -1,
          swingProg: number,
          treadSurf: number,
          hardSurf: number,
          footTarget: THREE.Vector3
        ) => {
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
        };

        solveFootStairEnvelope(1, _lKinetic.swingProgress, lTreadSurf, lRawHardFloorY, _lTargetWorld);
        lDesiredSurfY = _envOut.surfY;
        lExtraSwingArc = _envOut.extraArc;

        solveFootStairEnvelope(-1, _rKinetic.swingProgress, rTreadSurf, rRawHardFloorY, _rTargetWorld);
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
        ? THREE.MathUtils.lerp(TARGET.lFootX * 0.85, _lKinetic.footPitch, kineticGaitWeight)
        : TARGET.lFootX * 0.85;
      const rGaitPitch = useKineticGait
        ? THREE.MathUtils.lerp(TARGET.rFootX * 0.85, _rKinetic.footPitch, kineticGaitWeight)
        : TARGET.rFootX * 0.85;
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

      const stepSideFootY = (
        isL: boolean,
        footY: number,
        hardFloorY: number,
        pitchOut: number,
        kineticSample: FootKineticSample,
        desiredSurfY: number,
        extraSwingArc: number,
        supported: boolean
      ): number => {
        const prevSurfY = isL ? anim.lFootSurfaceY : anim.rFootSurfaceY;
        const surfRate = desiredSurfY > prevSurfY + 0.015 ? (useKineticGait ? 10.5 : 9.5) : useKineticGait ? 20 : 14;
        const nextSurfY = THREE.MathUtils.damp(prevSurfY, desiredSurfY, surfRate, dt);
        if (isL) anim.lFootSurfaceY = nextSurfY;
        else anim.rFootSurfaceY = nextSurfY;

        const poseClearance = Math.max(0, footY - (playerWorldY + FOOT_SOLE_HEIGHT));
        const reqClearance = getRequiredAnkleClearance(pitchOut);
        const ankleSurfaceY = nextSurfY + reqClearance;
        const minHardAnkleY = hardFloorY + reqClearance;
        const isSupportPlant = isL ? lLegStrikeSupport : rLegStrikeSupport;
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
      };

      const lLevelWeight = stepSideFootY(true, _lFootWorld.y, lRawHardFloorY, lPitchOut, _lKinetic, lDesiredSurfY, lExtraSwingArc, lSupported);
      const rLevelWeight = stepSideFootY(false, _rFootWorld.y, rRawHardFloorY, rPitchOut, _rKinetic, rDesiredSurfY, rExtraSwingArc, rSupported);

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

      let lPitchFinal = lPitchOut;
      let lYawFinal = lYawOut;
      let lLevelFinal = Math.min(1, lLevelWeight * anim.lFootIkBlend);
      let lBlendFinal = anim.lFootIkBlend;
      let lClampHip = true;
      let lPoleLocalOverride: THREE.Vector3 | null = null;
      let lFootShinBlend = 0;
      let lFootShinPitch = 0;
      let rPitchFinal = rPitchOut;
      let rYawFinal = rYawOut;
      let rLevelFinal = Math.min(1, rLevelWeight * anim.rFootIkBlend);
      let rBlendFinal = anim.rFootIkBlend;
      let rClampHip = true;
      let rPoleLocalOverride: THREE.Vector3 | null = null;
      let rFootShinBlend = 0;
      let rFootShinPitch = 0;

      if (isLegStrike && canCombatOverlay) {
        const ks = kickIsLeft ? -1 : 1;
        const kickHipWorld = kickIsLeft ? _lHipWorld : _rHipWorld;
        const kickTargetWorld = kickIsLeft ? _lTargetWorld : _rTargetWorld;
        const floorStanceX = kickTargetWorld.x;
        const floorStanceY = kickTargetWorld.y;
        const floorStanceZ = kickTargetWorld.z;

        const rxRoot = joints.root.position.x;
        const rzRoot = joints.root.position.z;
        if (combatTargetWorld) {
          _kickAimVec.set(combatTargetWorld.x - rxRoot, 0, combatTargetWorld.z - rzRoot);
          const aimLen = _kickAimVec.length();
          if (aimLen > 1e-4 && (_kickAimVec.x * _fwdVec.x + _kickAimVec.z * _fwdVec.z) / aimLen > 0.25) {
            _kickAimVec.divideScalar(aimLen);
          } else {
            _kickAimVec.copy(_fwdVec).setY(0).normalize();
          }
        } else {
          _kickAimVec.copy(_fwdVec).setY(0).normalize();
        }
        const aimX = _kickAimVec.x;
        const aimZ = _kickAimVec.z;
        const kickLeftX = aimZ;
        const kickLeftZ = -aimX;

        const targetHorizDist = combatTargetWorld
          ? Math.hypot(combatTargetWorld.x - kickHipWorld.x, combatTargetWorld.z - kickHipWorld.z)
          : 0.74;

        let kickWeight = 0;
        let shinRelPitch = 0;
        if (isFrontPushKick) {
          const { chamber, extend, rechamber, weight: w, setDownT } = evalKickPhases(
            0.14,
            0.34,
            0.45,
            0.69,
            0.93
          );
          kickWeight = w;
          const chX = kickHipWorld.x + aimX * 0.16;
          const chY = THREE.MathUtils.lerp(
            Math.max(playerWorldY + 0.66, kickHipWorld.y - 0.18),
            playerWorldY + 0.42,
            kickTargetLowness
          );
          const chZ = kickHipWorld.z + aimZ * 0.16;

          const minDist = THREE.MathUtils.lerp(0.52, 0.34, kickTargetLowness);
          const extDist = THREE.MathUtils.clamp(targetHorizDist, minDist, 0.85);
          const isAirKickPose = state === 'JUMP' || state === 'FALL';
          const minExtY = combatTargetWorld
            ? playerWorldY + 0.06
            : playerWorldY + (isAirKickPose ? 0.42 : 0.68);
          const extY = THREE.MathUtils.clamp(
            combatTargetWorld
              ? combatTargetWorld.y
              : playerWorldY + (isAirKickPose ? 0.82 : 1.08),
            minExtY,
            playerWorldY + 1.40
          );
          const exX = kickHipWorld.x + aimX * extDist;
          const exZ = kickHipWorld.z + aimZ * extDist;

          const rawKX = THREE.MathUtils.lerp(chX, exX, extend);
          const rawKY = THREE.MathUtils.lerp(chY, extY, extend) - 0.04 * rechamber;
          const rawKZ = THREE.MathUtils.lerp(chZ, exZ, extend);
          const kX = THREE.MathUtils.lerp(rawKX, floorStanceX, setDownT);
          const kY = THREE.MathUtils.lerp(rawKY, floorStanceY, setDownT);
          const kZ = THREE.MathUtils.lerp(rawKZ, floorStanceZ, setDownT);
          kickTargetWorld.set(
            THREE.MathUtils.lerp(floorStanceX, kX, w),
            THREE.MathUtils.lerp(floorStanceY, kY, w),
            THREE.MathUtils.lerp(floorStanceZ, kZ, w)
          );
          shinRelPitch = THREE.MathUtils.lerp(0.36 * chamber, -0.40, extend) * (1 - setDownT * 0.8);
          _kickPoleWorld.set(aimX * 0.56, 0.96, aimZ * 0.56);
        } else if (isRoundhouseKick) {
          const { chamber, extend, rechamber, weight: w, hitRetreatT, setDownT } = evalKickPhases(
            0.13,
            0.35,
            0.43,
            0.67,
            0.93
          );
          kickWeight = w;
          const chAng = -1.32 * ks;
          const chRad = 0.27;
          const chY = THREE.MathUtils.lerp(
            Math.max(playerWorldY + 0.74, kickHipWorld.y - 0.12),
            playerWorldY + 0.42,
            kickTargetLowness
          );

          const sweepP = anim.kickHitActive ? Math.min(activeStrikeP, anim.kickHitAtP) : activeStrikeP;
          const sweepIn = THREE.MathUtils.smoothstep(
            THREE.MathUtils.clamp((sweepP - 0.12) / 0.23, 0, 1),
            0,
            1
          );
          const retractOut = anim.kickHitActive
            ? hitRetreatT
            : THREE.MathUtils.smoothstep(activeStrikeP, 0.43, 0.67);
          const arcAng = THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(chAng, 0.16 * ks, sweepIn),
            -0.88 * ks,
            retractOut
          );
          const minDist = THREE.MathUtils.lerp(0.52, 0.34, kickTargetLowness);
          const extDist = THREE.MathUtils.clamp(targetHorizDist, minDist, 0.84);
          const isAirRoundhouse = state === 'JUMP' || state === 'FALL';
          const minExtY = combatTargetWorld
            ? playerWorldY + 0.06
            : playerWorldY + (isAirRoundhouse ? 0.46 : 0.98);
          const extY = THREE.MathUtils.clamp(
            combatTargetWorld
              ? combatTargetWorld.y
              : playerWorldY + (isAirRoundhouse ? 0.92 : 1.34),
            minExtY,
            playerWorldY + 1.60
          );
          // Whip-lag: shin stays slightly tucked behind the swinging hip early, then snaps out late
          const shinWhip = Math.pow(THREE.MathUtils.clamp(extend, 0, 1), 1.35);
          const curRad = THREE.MathUtils.lerp(chRad, extDist, shinWhip);
          const dirX = aimX * Math.cos(arcAng) + kickLeftX * Math.sin(arcAng);
          const dirZ = aimZ * Math.cos(arcAng) + kickLeftZ * Math.sin(arcAng);

          const rawKX = kickHipWorld.x + dirX * curRad;
          const rawKY = THREE.MathUtils.lerp(chY, extY, extend) - 0.05 * rechamber;
          const rawKZ = kickHipWorld.z + dirZ * curRad;
          const kX = THREE.MathUtils.lerp(rawKX, floorStanceX, setDownT);
          const kY = THREE.MathUtils.lerp(rawKY, floorStanceY, setDownT);
          const kZ = THREE.MathUtils.lerp(rawKZ, floorStanceZ, setDownT);
          kickTargetWorld.set(
            THREE.MathUtils.lerp(floorStanceX, kX, w),
            THREE.MathUtils.lerp(floorStanceY, kY, w),
            THREE.MathUtils.lerp(floorStanceZ, kZ, w)
          );
          shinRelPitch = THREE.MathUtils.lerp(0.56 * chamber, 1.08, extend) * (1 - setDownT * 0.85);
          const sidePoleW = THREE.MathUtils.lerp(0.22, 0.66, extend) * (1 - setDownT * 0.75);
          const fwdPoleW = THREE.MathUtils.lerp(0.66, 0.56, extend);
          _kickPoleWorld.set(
            kickLeftX * sidePoleW * ks + aimX * fwdPoleW,
            THREE.MathUtils.lerp(0.76, 0.54, extend),
            kickLeftZ * sidePoleW * ks + aimZ * fwdPoleW
          );
        } else if (isLowLegKick) {
          const { chamber, extend, rechamber, weight: w, hitRetreatT, setDownT } = evalKickPhases(
            0.11,
            0.32,
            0.41,
            0.65,
            0.92
          );
          kickWeight = w;
          const chAng = THREE.MathUtils.lerp(-1.18, -0.72, kickTargetLowness) * ks;
          const chRad = THREE.MathUtils.lerp(0.28, 0.24, kickTargetLowness);
          const chY = THREE.MathUtils.lerp(
            playerWorldY + 0.64,
            playerWorldY + 0.32,
            kickTargetLowness
          );

          const sweepP = anim.kickHitActive ? Math.min(activeStrikeP, anim.kickHitAtP) : activeStrikeP;
          const sweepIn = THREE.MathUtils.smoothstep(
            THREE.MathUtils.clamp((sweepP - 0.09) / 0.23, 0, 1),
            0,
            1
          );
          const retractOut = anim.kickHitActive
            ? hitRetreatT
            : THREE.MathUtils.smoothstep(activeStrikeP, 0.41, 0.65);
          const arcAng = THREE.MathUtils.lerp(
            THREE.MathUtils.lerp(chAng, 0.14 * ks, sweepIn),
            -0.72 * ks,
            retractOut
          );
          const minDist = THREE.MathUtils.lerp(0.48, 0.32, kickTargetLowness);
          const extDist = THREE.MathUtils.clamp(targetHorizDist, minDist, 0.82);
          const minExtY = combatTargetWorld ? playerWorldY + 0.10 : playerWorldY + 0.28;
          const extY = THREE.MathUtils.clamp(
            combatTargetWorld ? combatTargetWorld.y : playerWorldY + 0.46,
            minExtY,
            playerWorldY + 0.68
          );
          const shinWhip = Math.pow(THREE.MathUtils.clamp(extend, 0, 1), 1.28);
          const curRad = THREE.MathUtils.lerp(chRad, extDist, shinWhip);
          const dirX = aimX * Math.cos(arcAng) + kickLeftX * Math.sin(arcAng);
          const dirZ = aimZ * Math.cos(arcAng) + kickLeftZ * Math.sin(arcAng);

          const rawKX = kickHipWorld.x + dirX * curRad;
          const rawKY = THREE.MathUtils.lerp(chY, extY, extend) - 0.03 * rechamber;
          const rawKZ = kickHipWorld.z + dirZ * curRad;
          const kX = THREE.MathUtils.lerp(rawKX, floorStanceX, setDownT);
          const kY = THREE.MathUtils.lerp(rawKY, floorStanceY, setDownT);
          const kZ = THREE.MathUtils.lerp(rawKZ, floorStanceZ, setDownT);
          kickTargetWorld.set(
            THREE.MathUtils.lerp(floorStanceX, kX, w),
            THREE.MathUtils.lerp(floorStanceY, kY, w),
            THREE.MathUtils.lerp(floorStanceZ, kZ, w)
          );
          shinRelPitch = THREE.MathUtils.lerp(0.54 * chamber, 0.94, extend) * (1 - setDownT * 0.85);
          const sidePoleW = THREE.MathUtils.lerp(0.18, 0.56 * (1 - kickTargetLowness * 0.5), extend) * (1 - setDownT * 0.75);
          const fwdPoleW = THREE.MathUtils.lerp(0.68, 0.60, extend);
          _kickPoleWorld.set(
            kickLeftX * sidePoleW * ks + aimX * fwdPoleW,
            THREE.MathUtils.lerp(0.74, 0.60, extend),
            kickLeftZ * sidePoleW * ks + aimZ * fwdPoleW
          );
        } else if (isStomp) {
          // GTA V-style Stomp:
          // 1) 0.00..0.32: lift kicking leg high with deeply bent knee (~125-130 deg) poised over downed target
          // 2) 0.32..0.48: accelerate straight down into heavy flat-sole stomp impact
          // 3) 0.48..0.58: brief meaty crunch hold on impact
          // 4) 0.58..0.97: small rebound lift directly into smooth set-down onto stance floor (never snapping back up!)
          const liftT = THREE.MathUtils.smoothstep(activeStrikeP, 0.0, 0.32);
          const stompRaw = THREE.MathUtils.clamp((activeStrikeP - 0.32) / 0.16, 0, 1);
          const downDrive =
            activeStrikeP < 0.32
              ? 0
              : activeStrikeP < 0.48
              ? Math.pow(stompRaw, 1.55)
              : 1;
          const retractT = THREE.MathUtils.smoothstep(activeStrikeP, 0.56, 0.91);
          const plantOut = THREE.MathUtils.smoothstep(activeStrikeP, 0.74, 0.93);
          const reboundLift = Math.sin(retractT * Math.PI) * 0.14;
          const w = liftT * (1 - plantOut);
          kickWeight = w;

          // Cocked knee-high position: ankle tucked up to ~0.60m while hip is ~0.88m -> ~130 deg knee bend
          const chX = kickHipWorld.x + aimX * 0.25;
          const chY = Math.max(playerWorldY + 0.60, kickHipWorld.y - 0.23);
          const chZ = kickHipWorld.z + aimZ * 0.25;

          const extDist = THREE.MathUtils.clamp(targetHorizDist, 0.22, 0.66);
          const exX = kickHipWorld.x + aimX * extDist;
          const exZ = kickHipWorld.z + aimZ * extDist;
          const exY = THREE.MathUtils.clamp(
            combatTargetWorld ? combatTargetWorld.y + 0.05 : playerWorldY + 0.13,
            playerWorldY + 0.09,
            playerWorldY + 0.40
          );

          const stompX = THREE.MathUtils.lerp(chX, exX, downDrive);
          const stompY = THREE.MathUtils.lerp(chY, exY, downDrive);
          const stompZ = THREE.MathUtils.lerp(chZ, exZ, downDrive);

          const kX = THREE.MathUtils.lerp(stompX, floorStanceX, retractT);
          const kY = THREE.MathUtils.lerp(stompY, floorStanceY, retractT) + reboundLift;
          const kZ = THREE.MathUtils.lerp(stompZ, floorStanceZ, retractT);
          kickTargetWorld.set(
            THREE.MathUtils.lerp(floorStanceX, kX, w),
            THREE.MathUtils.lerp(floorStanceY, kY, w),
            THREE.MathUtils.lerp(floorStanceZ, kZ, w)
          );
          shinRelPitch =
            THREE.MathUtils.lerp(0.34 * liftT, -0.22, downDrive) * (1 - retractT * 0.85);
          _kickPoleWorld.set(aimX * 0.88, THREE.MathUtils.lerp(0.72, 0.82, downDrive), aimZ * 0.88);
        } else {
          // CLINCH_KNEE / LEFT_CLINCH_KNEE: snap heel tight under glute while spearing knee forward-up into target
          const { chamber, extend, weight: w, setDownT } = evalKickPhases(
            0.11,
            0.30,
            0.41,
            0.67,
            0.93
          );
          kickWeight = w;
          const kneeTargetDist = THREE.MathUtils.clamp(targetHorizDist, 0.26, 0.56);
          const isAirKnee = state === 'JUMP' || state === 'FALL';
          const kneeTargetY = THREE.MathUtils.clamp(
            combatTargetWorld
              ? combatTargetWorld.y
              : playerWorldY + (isAirKnee ? 0.92 : 1.12),
            playerWorldY + (isAirKnee ? 0.60 : 0.88),
            playerWorldY + 1.34
          );
          const chX = kickHipWorld.x + aimX * 0.05;
          const chY = Math.max(playerWorldY + 0.44, kickHipWorld.y - 0.42);
          const chZ = kickHipWorld.z + aimZ * 0.05;

          const heelFwd = THREE.MathUtils.clamp(0.07 + (kneeTargetDist - 0.28) * 0.16, 0.06, 0.14);
          const exX = kickHipWorld.x + aimX * heelFwd;
          const exY = THREE.MathUtils.clamp(
            kneeTargetY - 0.26,
            kickHipWorld.y - 0.22,
            kickHipWorld.y - 0.06
          );
          const exZ = kickHipWorld.z + aimZ * heelFwd;

          const rawKX = THREE.MathUtils.lerp(chX, exX, extend);
          const rawKY = THREE.MathUtils.lerp(chY, exY, extend);
          const rawKZ = THREE.MathUtils.lerp(chZ, exZ, extend);
          const kX = THREE.MathUtils.lerp(rawKX, floorStanceX, setDownT);
          const kY = THREE.MathUtils.lerp(rawKY, floorStanceY, setDownT);
          const kZ = THREE.MathUtils.lerp(rawKZ, floorStanceZ, setDownT);
          kickTargetWorld.set(
            THREE.MathUtils.lerp(floorStanceX, kX, w),
            THREE.MathUtils.lerp(floorStanceY, kY, w),
            THREE.MathUtils.lerp(floorStanceZ, kZ, w)
          );
          shinRelPitch = THREE.MathUtils.lerp(0.54 * chamber, 1.18, extend) * (1 - setDownT * 0.85);
          _kickPoleWorld.set(
            aimX * 0.92 - kickLeftX * ks * 0.10,
            0.78,
            aimZ * 0.92 - kickLeftZ * ks * 0.10
          );
        }

        // Apply post-impact spring bounce recoil off wall/dummy/door
        if (anim.kickHitActive && kickWeight > 0.005) {
          kickTargetWorld.addScaledVector(anim.rLegRecoilPos, kickWeight);
        }

        // Stop foot cleanly at walls, crates & closed doors so it never clips through obstacles
        if (sampleKickObstacle) {
          const obsRadius = isFrontPushKick ? 0.13 : isClinchKnee ? 0.10 : 0.115;
          const hit = sampleKickObstacle(
            kickHipWorld,
            kickTargetWorld,
            obsRadius,
            playerWorldY,
            _kickObstacleHit
          );
          if (hit.hit) {
            kickTargetWorld.set(
              hit.pointX + hit.normalX * 0.004,
              hit.pointY + hit.normalY * 0.004,
              hit.pointZ + hit.normalZ * 0.004
            );
          }
        }

        // Prevent low-kick foot target from dipping underneath the floor
        if (sampleSurfaceHeight) {
          const floorY = sampleSurfaceHeight(kickTargetWorld.x, kickTargetWorld.z, playerWorldY + 0.35);
          if (floorY <= playerWorldY + 0.38) {
            const minAnkleY = floorY + FOOT_SOLE_HEIGHT + 0.012;
            if (kickTargetWorld.y < minAnkleY) {
              kickTargetWorld.y = minAnkleY;
            }
          }
        }

        joints.pelvis.getWorldQuaternion(_pelvisInvQ);
        _pelvisInvQ.invert();
        _kickPoleLocal.copy(_kickPoleWorld).applyQuaternion(_pelvisInvQ).normalize();

        if (kickIsLeft) {
          anim.lKickBlend = THREE.MathUtils.damp(anim.lKickBlend, kickWeight, 38, dt);
          const relX = kickTargetWorld.x - rxRoot;
          const relY = kickTargetWorld.y - playerWorldY;
          const relZ = kickTargetWorld.z - rzRoot;
          if (anim.lKickBlend < 0.03) {
            anim.lKickRelTarget.set(relX, relY, relZ);
          } else {
            anim.lKickRelTarget.x = THREE.MathUtils.damp(anim.lKickRelTarget.x, relX, 34, dt);
            anim.lKickRelTarget.y = THREE.MathUtils.damp(anim.lKickRelTarget.y, relY, 34, dt);
            anim.lKickRelTarget.z = THREE.MathUtils.damp(anim.lKickRelTarget.z, relZ, 34, dt);
          }
          anim.lKickShinPitch = THREE.MathUtils.damp(anim.lKickShinPitch, shinRelPitch, 30, dt);
          kickTargetWorld.set(
            THREE.MathUtils.lerp(floorStanceX, rxRoot + anim.lKickRelTarget.x, anim.lKickBlend),
            THREE.MathUtils.lerp(floorStanceY, playerWorldY + anim.lKickRelTarget.y, anim.lKickBlend),
            THREE.MathUtils.lerp(floorStanceZ, rzRoot + anim.lKickRelTarget.z, anim.lKickBlend)
          );
          lClampHip = false;
          lPoleLocalOverride = _kickPoleLocal;
          anim.rKickBlend = THREE.MathUtils.damp(anim.rKickBlend, 0, 15, dt);
        } else {
          anim.rKickBlend = THREE.MathUtils.damp(anim.rKickBlend, kickWeight, 38, dt);
          const relX = kickTargetWorld.x - rxRoot;
          const relY = kickTargetWorld.y - playerWorldY;
          const relZ = kickTargetWorld.z - rzRoot;
          if (anim.rKickBlend < 0.03) {
            anim.rKickRelTarget.set(relX, relY, relZ);
          } else {
            anim.rKickRelTarget.x = THREE.MathUtils.damp(anim.rKickRelTarget.x, relX, 34, dt);
            anim.rKickRelTarget.y = THREE.MathUtils.damp(anim.rKickRelTarget.y, relY, 34, dt);
            anim.rKickRelTarget.z = THREE.MathUtils.damp(anim.rKickRelTarget.z, relZ, 34, dt);
          }
          anim.rKickShinPitch = THREE.MathUtils.damp(anim.rKickShinPitch, shinRelPitch, 30, dt);
          kickTargetWorld.set(
            THREE.MathUtils.lerp(floorStanceX, rxRoot + anim.rKickRelTarget.x, anim.rKickBlend),
            THREE.MathUtils.lerp(floorStanceY, playerWorldY + anim.rKickRelTarget.y, anim.rKickBlend),
            THREE.MathUtils.lerp(floorStanceZ, rzRoot + anim.rKickRelTarget.z, anim.rKickBlend)
          );
          rClampHip = false;
          rPoleLocalOverride = _kickPoleLocal;
          anim.lKickBlend = THREE.MathUtils.damp(anim.lKickBlend, 0, 15, dt);
        }
      } else {
        // Smooth decay of any residual kick pose when transitioning into guard/punches/walk
        if (anim.lKickBlend > 0.004) {
          anim.lKickBlend = THREE.MathUtils.damp(anim.lKickBlend, 0, 15, dt);
          anim.lKickShinPitch = THREE.MathUtils.damp(anim.lKickShinPitch, 0, 15, dt);
          _lTargetWorld.set(
            THREE.MathUtils.lerp(_lTargetWorld.x, joints.root.position.x + anim.lKickRelTarget.x, anim.lKickBlend),
            THREE.MathUtils.lerp(_lTargetWorld.y, playerWorldY + anim.lKickRelTarget.y, anim.lKickBlend),
            THREE.MathUtils.lerp(_lTargetWorld.z, joints.root.position.z + anim.lKickRelTarget.z, anim.lKickBlend)
          );
          lClampHip = false;
        } else {
          anim.lKickBlend = 0;
        }
        if (anim.rKickBlend > 0.004) {
          anim.rKickBlend = THREE.MathUtils.damp(anim.rKickBlend, 0, 15, dt);
          anim.rKickShinPitch = THREE.MathUtils.damp(anim.rKickShinPitch, 0, 15, dt);
          _rTargetWorld.set(
            THREE.MathUtils.lerp(_rTargetWorld.x, joints.root.position.x + anim.rKickRelTarget.x, anim.rKickBlend),
            THREE.MathUtils.lerp(_rTargetWorld.y, playerWorldY + anim.rKickRelTarget.y, anim.rKickBlend),
            THREE.MathUtils.lerp(_rTargetWorld.z, joints.root.position.z + anim.rKickRelTarget.z, anim.rKickBlend)
          );
          rClampHip = false;
        } else {
          anim.rKickBlend = 0;
        }
      }

      if (anim.lKickBlend > 0.004) {
        lBlendFinal = THREE.MathUtils.lerp(lBlendFinal, 0.995, anim.lKickBlend);
        lLevelFinal = THREE.MathUtils.lerp(lLevelFinal, 0.98, anim.lKickBlend);
        lFootShinBlend = THREE.MathUtils.smoothstep(anim.lKickBlend, 0.06, 0.52);
        lFootShinPitch = anim.lKickShinPitch;
      }
      if (anim.rKickBlend > 0.004) {
        rBlendFinal = THREE.MathUtils.lerp(rBlendFinal, 0.995, anim.rKickBlend);
        rLevelFinal = THREE.MathUtils.lerp(rLevelFinal, 0.98, anim.rKickBlend);
        rFootShinBlend = THREE.MathUtils.smoothstep(anim.rKickBlend, 0.06, 0.52);
        rFootShinPitch = anim.rKickShinPitch;
      }

      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        joints.leftHip,
        joints.leftKnee,
        joints.leftFoot,
        _lTargetWorld,
        1,
        lBlendFinal,
        lLevelFinal,
        lPitchFinal,
        lYawFinal,
        lClampHip,
        kineticPoleOutward,
        lPoleLocalOverride,
        THIGH_LEN,
        SHIN_LEN,
        false,
        0,
        false,
        lFootShinBlend,
        lFootShinPitch
      );
      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        joints.rightHip,
        joints.rightKnee,
        joints.rightFoot,
        _rTargetWorld,
        -1,
        rBlendFinal,
        rLevelFinal,
        rPitchFinal,
        rYawFinal,
        rClampHip,
        kineticPoleOutward,
        rPoleLocalOverride,
        THIGH_LEN,
        SHIN_LEN,
        false,
        0,
        false,
        rFootShinBlend,
        rFootShinPitch
      );
    } else if (footIkMode === 'CLIMB_LOW') {
      const p = anim.climbProgress;
      const topAnkleY = anim.climbLedgeTopY + FOOT_SOLE_HEIGHT + 0.012;
      const startAnkleY = anim.climbStartY + FOOT_SOLE_HEIGHT + 0.004;
      const useRightLead = anim.climbMirror < 0;

      const trailHip = useRightLead ? joints.leftHip : joints.rightHip;
      const trailKnee = useRightLead ? joints.leftKnee : joints.rightKnee;
      const trailFoot = useRightLead ? joints.leftFoot : joints.rightFoot;
      const trailFootPos = useRightLead ? _lFootWorld : _rFootWorld;
      const trailTarget = useRightLead ? _lTargetWorld : _rTargetWorld;
      const trailSide: 1 | -1 = useRightLead ? 1 : -1;

      const leadHip = useRightLead ? joints.rightHip : joints.leftHip;
      const leadKnee = useRightLead ? joints.rightKnee : joints.leftKnee;
      const leadFoot = useRightLead ? joints.rightFoot : joints.leftFoot;
      const leadFootPos = useRightLead ? _rFootWorld : _lFootWorld;
      const leadTarget = useRightLead ? _rTargetWorld : _lTargetWorld;
      const leadSide: 1 | -1 = useRightLead ? -1 : 1;

      // 1) Lead leg: clears wall lip early, steps squarely onto upper platform foothold, holds weight through climb
      const leadYBlend = THREE.MathUtils.smoothstep(p, 0.02, 0.34);
      const leadXZBlend = THREE.MathUtils.smoothstep(p, 0.14, 0.42);
      const leadClearArc =
        p < 0.44
          ? Math.sin(THREE.MathUtils.clamp(p / 0.44, 0, 1) * Math.PI) *
            (0.16 + Math.min(0.12, Math.max(0, anim.climbRelTop) * 0.08))
          : 0;
      const leadWeight =
        THREE.MathUtils.smoothstep(p, 0.04, 0.18) * (1 - THREE.MathUtils.smoothstep(p, 0.88, 0.99));

      if (leadWeight > 0.005) {
        leadTarget.set(
          THREE.MathUtils.lerp(leadFootPos.x, anim.climbLeadFootTopWorld.x, leadXZBlend),
          THREE.MathUtils.lerp(Math.max(leadFootPos.y, startAnkleY), topAnkleY, leadYBlend) +
            leadClearArc,
          THREE.MathUtils.lerp(leadFootPos.z, anim.climbLeadFootTopWorld.z, leadXZBlend)
        );
        applyTwoBoneLegIK(
          joints.root,
          joints.pelvis,
          leadHip,
          leadKnee,
          leadFoot,
          leadTarget,
          leadSide,
          0.95 * leadWeight,
          0.88 * leadWeight,
          p < 0.38 ? -0.18 * (1 - leadXZBlend) : 0,
          leadSide * 0.04,
          false
        );
      }

      // 2) Trail leg: stays planted on current/lower platform during step-up (p < 0.48), then swings over lip onto top platform
      if (!anim.climbFromAir && p < 0.48) {
        const pushToeT = THREE.MathUtils.smoothstep(p, 0.26, 0.48);
        const plantFade = 1 - THREE.MathUtils.smoothstep(p, 0.43, 0.48);
        trailTarget.set(
          anim.climbTrailFootStartWorld.x,
          startAnkleY + pushToeT * 0.065,
          anim.climbTrailFootStartWorld.z
        );
        applyTwoBoneLegIK(
          joints.root,
          joints.pelvis,
          trailHip,
          trailKnee,
          trailFoot,
          trailTarget,
          trailSide,
          0.95 * plantFade,
          0.9 * plantFade,
          pushToeT * 0.32,
          trailSide * 0.04,
          false
        );
      } else if (p >= 0.45) {
        const swingXZ = THREE.MathUtils.smoothstep(p, 0.52, 0.88);
        const swingY = THREE.MathUtils.smoothstep(p, 0.46, 0.84);
        const edgeLift =
          Math.sin(THREE.MathUtils.clamp((p - 0.46) / 0.42, 0, 1) * Math.PI) *
          (0.18 + Math.min(0.12, Math.max(0, anim.climbRelTop) * 0.08));
        const trailFade =
          THREE.MathUtils.smoothstep(p, 0.45, 0.56) * (1 - THREE.MathUtils.smoothstep(p, 0.91, 0.99));
        const swingStartX = anim.climbFromAir
          ? trailFootPos.x
          : anim.climbTrailFootStartWorld.x;
        const swingStartZ = anim.climbFromAir
          ? trailFootPos.z
          : anim.climbTrailFootStartWorld.z;
        const swingStartY = anim.climbFromAir ? Math.max(trailFootPos.y, startAnkleY) : startAnkleY + 0.06;

        trailTarget.set(
          THREE.MathUtils.lerp(swingStartX, anim.climbTrailFootEndWorld.x, swingXZ),
          THREE.MathUtils.lerp(swingStartY, topAnkleY, swingY) + edgeLift,
          THREE.MathUtils.lerp(swingStartZ, anim.climbTrailFootEndWorld.z, swingXZ)
        );
        applyTwoBoneLegIK(
          joints.root,
          joints.pelvis,
          trailHip,
          trailKnee,
          trailFoot,
          trailTarget,
          trailSide,
          0.94 * trailFade,
          0.86 * trailFade,
          (1 - swingY) * 0.22,
          trailSide * 0.04,
          false
        );
      }

      anim.lFootTargetY = _lFootWorld.y;
      anim.rFootTargetY = _rFootWorld.y;
    } else if (footIkMode === 'CLIMB_TALL') {
      const p = anim.climbProgress;
      const topAnkleY = anim.climbLedgeTopY + FOOT_SOLE_HEIGHT + 0.015;
      const useRightLead = anim.climbMirror < 0;
      const leadHip = useRightLead ? joints.rightHip : joints.leftHip;
      const leadKnee = useRightLead ? joints.rightKnee : joints.leftKnee;
      const leadFoot = useRightLead ? joints.rightFoot : joints.leftFoot;
      const leadHipPos = useRightLead ? _rHipWorld : _lHipWorld;
      const leadFootPos = useRightLead ? _rFootWorld : _lFootWorld;
      const leadTarget = useRightLead ? _rTargetWorld : _lTargetWorld;
      const leadSide: 1 | -1 = useRightLead ? -1 : 1;

      if (p >= 0.64 && leadHipPos.y >= topAnkleY - 0.54 && leadFootPos.y < topAnkleY) {
        const easeW =
          THREE.MathUtils.smoothstep(p, 0.64, 0.78) * (1 - THREE.MathUtils.smoothstep(p, 0.88, 0.99));
        leadTarget.set(leadFootPos.x, topAnkleY, leadFootPos.z);
        applyTwoBoneLegIK(
          joints.root,
          joints.pelvis,
          leadHip,
          leadKnee,
          leadFoot,
          leadTarget,
          leadSide,
          0.85 * easeW,
          0.78 * easeW,
          0,
          leadSide * 0.04
        );
      }
      anim.lFootTargetY = _lFootWorld.y;
      anim.rFootTargetY = _rFootWorld.y;
    } else if (isAirborneKickState) {
      // Airborne jumping roundhouse or flying knee: drive kicking leg cleanly with 2-bone IK while non-kicking leg stays tucked
      const ks = kickIsLeft ? -1 : 1;
      const kickSideSign: 1 | -1 = kickIsLeft ? 1 : -1;
      const kickHip = kickIsLeft ? joints.leftHip : joints.rightHip;
      const kickKnee = kickIsLeft ? joints.leftKnee : joints.rightKnee;
      const kickFoot = kickIsLeft ? joints.leftFoot : joints.rightFoot;
      const kickHipWorld = kickIsLeft ? _lHipWorld : _rHipWorld;
      const kickTargetWorld = kickIsLeft ? _lTargetWorld : _rTargetWorld;
      kickTargetWorld.copy(kickIsLeft ? _lFootWorld : _rFootWorld);

      const rxRoot = joints.root.position.x;
      const rzRoot = joints.root.position.z;
      if (combatTargetWorld) {
        _kickAimVec.set(combatTargetWorld.x - rxRoot, 0, combatTargetWorld.z - rzRoot);
        const aimLen = _kickAimVec.length();
        if (aimLen > 1e-4 && (_kickAimVec.x * _fwdVec.x + _kickAimVec.z * _fwdVec.z) / aimLen > 0.25) {
          _kickAimVec.divideScalar(aimLen);
        } else {
          _kickAimVec.copy(_fwdVec).setY(0).normalize();
        }
      } else {
        _kickAimVec.copy(_fwdVec).setY(0).normalize();
      }
      const aimX = _kickAimVec.x;
      const aimZ = _kickAimVec.z;
      const kickLeftX = aimZ;
      const kickLeftZ = -aimX;
      const targetHorizDist = combatTargetWorld
        ? Math.hypot(combatTargetWorld.x - kickHipWorld.x, combatTargetWorld.z - kickHipWorld.z)
        : 0.72;

      let kickWeight = 0;
      let shinRelPitch = 0;
      if (isRoundhouseKick) {
        const { chamber, extend, rechamber, weight: w, hitRetreatT } = evalKickPhases(
          0.13,
          0.35,
          0.43,
          0.67,
          0.93
        );
        kickWeight = w;
        const chAng = -1.32 * ks;
        const chRad = 0.27;
        const chY = kickHipWorld.y - 0.14;
        const sweepP = anim.kickHitActive ? Math.min(activeStrikeP, anim.kickHitAtP) : activeStrikeP;
        const sweepIn = THREE.MathUtils.smoothstep(
          THREE.MathUtils.clamp((sweepP - 0.12) / 0.23, 0, 1),
          0,
          1
        );
        const retractOut = anim.kickHitActive
          ? hitRetreatT
          : THREE.MathUtils.smoothstep(activeStrikeP, 0.43, 0.67);
        const arcAng = THREE.MathUtils.lerp(
          THREE.MathUtils.lerp(chAng, 0.16 * ks, sweepIn),
          -0.88 * ks,
          retractOut
        );
        const extDist = THREE.MathUtils.clamp(targetHorizDist, 0.52, 0.82);
        const extY = THREE.MathUtils.clamp(
          combatTargetWorld ? combatTargetWorld.y : kickHipWorld.y + 0.20,
          playerWorldY + 0.22,
          kickHipWorld.y + 0.50
        );
        const shinWhip = Math.pow(THREE.MathUtils.clamp(extend, 0, 1), 1.35);
        const curRad = THREE.MathUtils.lerp(chRad, extDist, shinWhip);
        const dirX = aimX * Math.cos(arcAng) + kickLeftX * Math.sin(arcAng);
        const dirZ = aimZ * Math.cos(arcAng) + kickLeftZ * Math.sin(arcAng);
        const kX = kickHipWorld.x + dirX * curRad;
        const kY = THREE.MathUtils.lerp(chY, extY, extend) - 0.05 * rechamber;
        const kZ = kickHipWorld.z + dirZ * curRad;
        kickTargetWorld.set(
          THREE.MathUtils.lerp(kickTargetWorld.x, kX, w),
          THREE.MathUtils.lerp(kickTargetWorld.y, kY, w),
          THREE.MathUtils.lerp(kickTargetWorld.z, kZ, w)
        );
        shinRelPitch = THREE.MathUtils.lerp(0.56 * chamber, 1.08, extend);
        const sidePoleW = THREE.MathUtils.lerp(0.22, 0.66, extend);
        const fwdPoleW = THREE.MathUtils.lerp(0.66, 0.56, extend);
        _kickPoleWorld.set(
          kickLeftX * sidePoleW * ks + aimX * fwdPoleW,
          THREE.MathUtils.lerp(0.76, 0.54, extend),
          kickLeftZ * sidePoleW * ks + aimZ * fwdPoleW
        );
      } else {
        // Flying Knee
        const { chamber, extend, weight: w } = evalKickPhases(0.11, 0.30, 0.41, 0.67, 0.93);
        kickWeight = w;
        const kneeTargetDist = THREE.MathUtils.clamp(targetHorizDist, 0.24, 0.48);
        const kneeTargetY = THREE.MathUtils.clamp(
          combatTargetWorld ? combatTargetWorld.y : kickHipWorld.y + 0.16,
          playerWorldY + 0.58,
          kickHipWorld.y + 0.38
        );
        const chX = kickHipWorld.x + aimX * 0.04;
        const chY = playerWorldY + 0.42;
        const chZ = kickHipWorld.z + aimZ * 0.04;
        const exX = kickHipWorld.x + aimX * (kneeTargetDist - 0.18);
        const exY = Math.max(playerWorldY + 0.34, kneeTargetY - 0.32);
        const exZ = kickHipWorld.z + aimZ * (kneeTargetDist - 0.18);
        kickTargetWorld.set(
          THREE.MathUtils.lerp(kickTargetWorld.x, THREE.MathUtils.lerp(chX, exX, extend), w),
          THREE.MathUtils.lerp(kickTargetWorld.y, THREE.MathUtils.lerp(chY, exY, extend), w),
          THREE.MathUtils.lerp(kickTargetWorld.z, THREE.MathUtils.lerp(chZ, exZ, extend), w)
        );
        shinRelPitch = THREE.MathUtils.lerp(0.40 * chamber, 0.96, extend);
        _kickPoleWorld.set(aimX * 0.80, 0.78, aimZ * 0.80);
      }

      if (anim.kickHitActive && kickWeight > 0.005) {
        kickTargetWorld.addScaledVector(anim.rLegRecoilPos, kickWeight);
      }
      if (sampleKickObstacle) {
        const hit = sampleKickObstacle(
          kickHipWorld,
          kickTargetWorld,
          isClinchKnee ? 0.10 : 0.115,
          playerWorldY,
          _kickObstacleHit
        );
        if (hit.hit) {
          kickTargetWorld.set(
            hit.pointX + hit.normalX * 0.004,
            hit.pointY + hit.normalY * 0.004,
            hit.pointZ + hit.normalZ * 0.004
          );
        }
      }
      if (sampleSurfaceHeight) {
        const floorY = sampleSurfaceHeight(kickTargetWorld.x, kickTargetWorld.z, playerWorldY + 0.35);
        if (floorY <= playerWorldY + 0.38) {
          const minAnkleY = floorY + FOOT_SOLE_HEIGHT + 0.012;
          if (kickTargetWorld.y < minAnkleY) {
            kickTargetWorld.y = minAnkleY;
          }
        }
      }

      joints.pelvis.getWorldQuaternion(_pelvisInvQ);
      _pelvisInvQ.invert();
      _kickPoleLocal.copy(_kickPoleWorld).applyQuaternion(_pelvisInvQ).normalize();

      const footShinBlend = THREE.MathUtils.smoothstep(kickWeight, 0.06, 0.52);
      applyTwoBoneLegIK(
        joints.root,
        joints.pelvis,
        kickHip,
        kickKnee,
        kickFoot,
        kickTargetWorld,
        kickSideSign,
        kickWeight * 0.99,
        kickWeight * 0.96,
        shinRelPitch,
        0,
        false,
        0.03,
        _kickPoleLocal,
        THIGH_LEN,
        SHIN_LEN,
        false,
        0,
        false,
        footShinBlend,
        shinRelPitch
      );
      anim.lFootTargetY = _lFootWorld.y;
      anim.rFootTargetY = _rFootWorld.y;
    }
  }

  // 3) Procedural 2-Bone Analytical Hand-Grabbing IK on Tall Ledge / Fence Top + Hard-Landing Floor Palm Brace
  const leftClimbHandW = climbLeftHandWeight >= 0 ? climbLeftHandWeight : climbHandWeight;
  const rightClimbHandW = climbRightHandWeight >= 0 ? climbRightHandWeight : climbHandWeight;
  if ((leftClimbHandW > 0.001 || rightClimbHandW > 0.001) && (state === 'CLIMB' || state === 'CLIMB_VAULT')) {
    joints.root.updateMatrixWorld(true);
    if (leftClimbHandW > 0.001) {
      applyTwoBoneArmIK(
        joints.chest,
        joints.leftShoulder,
        joints.leftElbow,
        joints.leftHand,
        anim.climbLeftHandWorld,
        1,
        leftClimbHandW,
        climbHandPitch
      );
    }
    if (rightClimbHandW > 0.001) {
      applyTwoBoneArmIK(
        joints.chest,
        joints.rightShoulder,
        joints.rightElbow,
        joints.rightHand,
        anim.climbRightHandWorld,
        -1,
        rightClimbHandW,
        climbHandPitch
      );
    }
  } else if (anim.doorReachWeight > 0.005 && canReachDoor) {
    joints.root.updateMatrixWorld(true);
    const isLeft = anim.doorReachSide === 1;
    const handJoint = isLeft ? joints.leftHand : joints.rightHand;
    handJoint.getWorldPosition(_doorFkHandWorld);
    if (!anim.doorHandInit) {
      anim.doorHandTarget.copy(_doorFkHandWorld);
      anim.doorHandInit = true;
    }
    if (doorReachActive && doorReach) {
      const followRate = THREE.MathUtils.lerp(
        10.5,
        24.0,
        THREE.MathUtils.clamp(anim.doorReachWeight, 0, 1)
      );
      anim.doorHandTarget.x = THREE.MathUtils.damp(anim.doorHandTarget.x, doorReach.targetX, followRate, dt);
      anim.doorHandTarget.y = THREE.MathUtils.damp(anim.doorHandTarget.y, doorReach.targetY, followRate, dt);
      anim.doorHandTarget.z = THREE.MathUtils.damp(anim.doorHandTarget.z, doorReach.targetZ, followRate, dt);
    } else {
      anim.doorHandTarget.x = THREE.MathUtils.damp(anim.doorHandTarget.x, _doorFkHandWorld.x, 12.0, dt);
      anim.doorHandTarget.y = THREE.MathUtils.damp(anim.doorHandTarget.y, _doorFkHandWorld.y, 12.0, dt);
      anim.doorHandTarget.z = THREE.MathUtils.damp(anim.doorHandTarget.z, _doorFkHandWorld.z, 12.0, dt);
    }
    applyTwoBoneArmIK(
      joints.chest,
      isLeft ? joints.leftShoulder : joints.rightShoulder,
      isLeft ? joints.leftElbow : joints.rightElbow,
      handJoint,
      anim.doorHandTarget,
      anim.doorReachSide,
      anim.doorReachWeight,
      -0.68,
      isLeft ? _doorArmPoleL : _doorArmPoleR
    );
  } else if (guardW > 0.004 && canCombatOverlay) {
    // 3a) Spring-Driven (Active-Ragdoll Style) Protective Guard + Shoulder-Aligned Straight & Power Punch IK
    joints.root.updateMatrixWorld(true);
    joints.chest.getWorldQuaternion(_chestWorldQ);
    _chestInvQ.copy(_chestWorldQ).invert();

    // Shoulder-line clavicle anchor + exact live shoulder world positions (handles chestYaw turn cleanly)
    _combatAnchorWorld.set(0, 0.21, 0);
    joints.chest.localToWorld(_combatAnchorWorld);
    joints.leftShoulder.getWorldPosition(_combatLShWorld);
    joints.rightShoulder.getWorldPosition(_combatRShWorld);

    _combatFwd.set(0, 0, 1).applyQuaternion(joints.root.quaternion);
    _combatLeft.set(1, 0, 0).applyQuaternion(joints.root.quaternion);
    _combatChestFwd.set(0, 0, 1).applyQuaternion(_chestWorldQ);
    _combatChestFwd.y = 0;
    if (_combatChestFwd.lengthSq() > 1e-5) _combatChestFwd.normalize();
    else _combatChestFwd.copy(_combatFwd);
    const chestCosRel = _combatChestFwd.dot(_combatFwd);
    const chestSinRel = _combatChestFwd.dot(_combatLeft);

    // Live shoulder coords relative to _combatAnchorWorld along (_combatLeft, up, _combatFwd)
    _combatTargetDelta.subVectors(_combatLShWorld, _combatAnchorWorld);
    const lShL = _combatTargetDelta.dot(_combatLeft);
    const lShU = _combatTargetDelta.y;
    const lShF = _combatTargetDelta.dot(_combatFwd);

    _combatTargetDelta.subVectors(_combatRShWorld, _combatAnchorWorld);
    const rShL = _combatTargetDelta.dot(_combatLeft);
    const rShU = _combatTargetDelta.y;
    const rShF = _combatTargetDelta.dot(_combatFwd);

    const isMovingCombat = footIkMode === 'GAIT';
    const weaveX = Math.sin(anim.idleTime * 3.6) * (isMovingCombat ? 0.011 : 0.019);
    const weaveY = Math.abs(Math.sin(anim.idleTime * 3.6)) * (isMovingCombat ? 0.007 : 0.012);
    const handPulse = Math.sin(anim.idleTime * 7.2) * (isMovingCombat ? 0.003 : 0.006);

    const leadT = (anim.combatStanceBlend + 1) * 0.5;
    // High, tight boxing/MMA guard (smoothly mirrors between Orthodox lead-left & Southpaw lead-right)
    let lx =
      THREE.MathUtils.lerp(0.068, 0.082, leadT) +
      weaveX * THREE.MathUtils.lerp(0.55, 1.0, leadT);
    let ly =
      THREE.MathUtils.lerp(0.208, 0.212, leadT) +
      weaveY * THREE.MathUtils.lerp(-0.35, 1.0, leadT) +
      handPulse * THREE.MathUtils.lerp(-0.6, 1.0, leadT);
    let lz = THREE.MathUtils.lerp(0.218, 0.326, leadT) + handPulse * leadT;
    let lHandPitch = THREE.MathUtils.lerp(-0.14, -0.16, leadT);
    let lHandYaw = THREE.MathUtils.lerp(-0.62, -0.56, leadT);
    let lHandRoll = THREE.MathUtils.lerp(0.12, 0.10, leadT);
    let lPoleX = THREE.MathUtils.lerp(0.22, 0.30, leadT);
    let lPoleY = THREE.MathUtils.lerp(-0.94, -0.84, leadT);
    let lPoleZ = THREE.MathUtils.lerp(0.16, 0.24, leadT);

    let rx =
      THREE.MathUtils.lerp(-0.082, -0.068, leadT) +
      weaveX * THREE.MathUtils.lerp(1.0, 0.55, leadT);
    let ry =
      THREE.MathUtils.lerp(0.212, 0.208, leadT) +
      weaveY * THREE.MathUtils.lerp(1.0, -0.35, leadT) +
      handPulse * THREE.MathUtils.lerp(1.0, -0.6, leadT);
    let rz = THREE.MathUtils.lerp(0.326, 0.218, leadT) + handPulse * (1 - leadT);
    let rHandPitch = THREE.MathUtils.lerp(-0.16, -0.14, leadT);
    let rHandYaw = THREE.MathUtils.lerp(0.56, 0.62, leadT);
    let rHandRoll = THREE.MathUtils.lerp(-0.10, -0.12, leadT);
    let rPoleX = THREE.MathUtils.lerp(-0.30, -0.22, leadT);
    let rPoleY = THREE.MathUtils.lerp(-0.84, -0.94, leadT);
    let rPoleZ = THREE.MathUtils.lerp(0.24, 0.16, leadT);

    // Resolve soft-locked target position in character-local (_combatAnchorWorld) coordinates
    let hasLockCoords = false;
    let tgtL = 0;
    let tgtU = 0.08;
    let tgtF = 0.56;
    const isDownBackfistStrike =
      hasActiveStrike &&
      (punchType === 'RIGHT_DOWN_BACKFIST' || punchType === 'LEFT_DOWN_BACKFIST');
    if (combatTargetWorld) {
      _combatTargetDelta.subVectors(combatTargetWorld, _combatAnchorWorld);
      tgtL = THREE.MathUtils.clamp(
        _combatTargetDelta.dot(_combatLeft),
        isDownBackfistStrike ? -0.48 : -0.34,
        isDownBackfistStrike ? 0.48 : 0.34
      );
      tgtU = THREE.MathUtils.clamp(
        _combatTargetDelta.y,
        isDownBackfistStrike ? -1.18 : -0.86,
        0.36
      );
      tgtF = THREE.MathUtils.clamp(
        _combatTargetDelta.dot(_combatFwd),
        isDownBackfistStrike ? -0.14 : 0.22,
        isDownBackfistStrike ? 1.10 : 0.94
      );
      hasLockCoords = true;
    }

    // Helper: compute exact straight-arm punch endpoint from actual shoulder position
    const computeStraightEndpoint = (
      shL: number,
      shU: number,
      shF: number,
      reachLen: number
    ): [number, number, number] => {
      let dx: number;
      let dy: number;
      let dz: number;
      if (hasLockCoords && tgtF > shF + 0.12) {
        dx = tgtL - shL;
        dy = tgtU - shU;
        dz = tgtF - shF;
      } else {
        dx = -shL * 0.78;
        dy = 0.055;
        dz = 1.0;
      }
      const rawDist = Math.hypot(dx, dy, dz) || 1;
      const useDist = hasLockCoords
        ? THREE.MathUtils.clamp(rawDist, 0.44, reachLen)
        : reachLen;
      const scale = useDist / rawDist;
      return [shL + dx * scale, shU + dy * scale, shF + dz * scale];
    };

    let leftStriking = false;
    let rightStriking = false;
    let activeLoad = 0;
    let activeDrive = 0;
    let isStraightStrike = false;

    if (hasActiveStrike) {
      const setLGuard = (x: number, y: number, z: number, w: number) => {
        lx = THREE.MathUtils.lerp(lx, x, w);
        ly = THREE.MathUtils.lerp(ly, y, w);
        lz = THREE.MathUtils.lerp(lz, z, w);
      };
      const setRGuard = (x: number, y: number, z: number, w: number) => {
        rx = THREE.MathUtils.lerp(rx, x, w);
        ry = THREE.MathUtils.lerp(ry, y, w);
        rz = THREE.MathUtils.lerp(rz, z, w);
      };
      const setLRotPole = (hp: number, hy: number, hr: number, px: number, py: number, pz: number, wRot: number, wPole = wRot) => {
        lHandPitch = THREE.MathUtils.lerp(lHandPitch, hp, wRot);
        lHandYaw = THREE.MathUtils.lerp(lHandYaw, hy, wRot);
        lHandRoll = THREE.MathUtils.lerp(lHandRoll, hr, wRot);
        lPoleX = THREE.MathUtils.lerp(lPoleX, px, wPole);
        lPoleY = THREE.MathUtils.lerp(lPoleY, py, wPole);
        lPoleZ = THREE.MathUtils.lerp(lPoleZ, pz, wPole);
      };
      const setRRotPole = (hp: number, hy: number, hr: number, px: number, py: number, pz: number, wRot: number, wPole = wRot) => {
        rHandPitch = THREE.MathUtils.lerp(rHandPitch, hp, wRot);
        rHandYaw = THREE.MathUtils.lerp(rHandYaw, hy, wRot);
        rHandRoll = THREE.MathUtils.lerp(rHandRoll, hr, wRot);
        rPoleX = THREE.MathUtils.lerp(rPoleX, px, wPole);
        rPoleY = THREE.MathUtils.lerp(rPoleY, py, wPole);
        rPoleZ = THREE.MathUtils.lerp(rPoleZ, pz, wPole);
      };

      if (punchType === 'JAB') {
        leftStriking = true;
        isStraightStrike = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.08, 0.27, 0.36, 0.85);
        activeLoad = load;
        activeDrive = drive;
        const [hitL, hitU, hitF] = computeStraightEndpoint(lShL, lShU, lShF, 0.538);
        lx = THREE.MathUtils.lerp(lx, hitL, drive);
        ly = THREE.MathUtils.lerp(ly, hitU, drive);
        lz = THREE.MathUtils.lerp(lz - load * 0.015, hitF, drive);
        setLRotPole(-0.10, -1.42, 0.04, 0.20, -0.32, -0.92, drive);
        setRGuard(-0.068, 0.212, 0.215, Math.max(load, drive));
      } else if (punchType === 'RIGHT_CROSS') {
        rightStriking = true;
        isStraightStrike = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.30, 0.40, 0.87);
        activeLoad = load;
        activeDrive = drive;
        const [hitL, hitU, hitF] = computeStraightEndpoint(rShL, rShU, rShF, 0.538);
        rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rx, -0.115, load), hitL, drive);
        ry = THREE.MathUtils.lerp(THREE.MathUtils.lerp(ry, 0.19, load), hitU, drive);
        rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rz, 0.145, load), hitF, drive);
        setRRotPole(-0.10, 1.44, -0.04, -0.18, -0.28, -0.94, drive);
        setLGuard(0.084, 0.212, 0.228, Math.max(load, drive));
        lPoleX = THREE.MathUtils.lerp(lPoleX, 0.26, drive);
        lPoleY = THREE.MathUtils.lerp(lPoleY, -0.90, drive);
      } else if (punchType === 'RIGHT_OVERHAND') {
        rightStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.37, 0.47, 0.90);
        activeLoad = load;
        activeDrive = drive;
        const loopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.15) / 0.22, 0, 1) * Math.PI);
        const crashW = Math.max(load * 0.45, drive);
        const [hitL, hitU, hitF] = computeStraightEndpoint(rShL, rShU, rShF, 0.534);
        rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rx, -0.24, load), hitL, drive) - loopArc * 0.20;
        ry = THREE.MathUtils.lerp(THREE.MathUtils.lerp(ry, 0.26, load), hitU, drive) + loopArc * 0.26;
        rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rz, 0.06, load), hitF, drive);
        setRRotPole(-0.08, -0.88, 0.06, -0.74, 0.76, -0.22, crashW);
        setLGuard(0.086, 0.214, 0.224, crashW);
      } else if (punchType === 'LEFT_OVERHAND') {
        leftStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.37, 0.47, 0.90);
        activeLoad = load;
        activeDrive = drive;
        const loopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.15) / 0.22, 0, 1) * Math.PI);
        const crashW = Math.max(load * 0.45, drive);
        const [hitL, hitU, hitF] = computeStraightEndpoint(lShL, lShU, lShF, 0.532);
        lx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lx, 0.24, load), hitL, drive) + loopArc * 0.20;
        ly = THREE.MathUtils.lerp(THREE.MathUtils.lerp(ly, 0.26, load), hitU, drive) + loopArc * 0.24;
        lz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lz, 0.07, load), hitF, drive);
        setLRotPole(-0.08, 0.88, -0.06, 0.74, 0.74, -0.22, crashW);
        setRGuard(-0.072, 0.212, 0.214, crashW);
      } else if (punchType === 'RIGHT_DOWN_BACKFIST') {
        rightStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.35, 0.45, 0.90);
        const fallRaw = THREE.MathUtils.clamp((activeStrikeP - 0.15) / 0.20, 0, 1);
        const fallDrop =
          activeStrikeP < 0.15
            ? 0
            : activeStrikeP < 0.35
            ? Math.pow(fallRaw, 1.35)
            : activeStrikeP <= 0.45
            ? 1
            : drive;
        const swingArc =
          activeStrikeP >= 0.15 && activeStrikeP <= 0.35 ? Math.sin(fallRaw * Math.PI) : 0;
        activeLoad = load;
        activeDrive = fallDrop;
        const strikeW = Math.max(load, fallDrop);
        const rawTgtL = hasLockCoords ? tgtL : 0.0;
        const rawTgtU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -1.16, -0.08) : -0.64;
        const rawTgtF = hasLockCoords ? Math.max(tgtF, rShF - 0.06) : rShF + 0.32;
        const ddx = rawTgtL - rShL;
        const ddy = rawTgtU - rShU;
        const ddz = rawTgtF - rShF;
        const dLen = Math.hypot(ddx, ddy, ddz) || 1;
        const dScale = THREE.MathUtils.clamp(dLen, 0.18, 0.538) / dLen;
        const hitL = rShL + ddx * dScale;
        const hitU = rShU + ddy * dScale;
        const hitF = rShF + ddz * dScale;
        const rxUpper = THREE.MathUtils.lerp(rx, 0.06, load);
        const ryUpper = THREE.MathUtils.lerp(ry, 0.38, load);
        const rzUpper = THREE.MathUtils.lerp(rz, 0.14, load);
        rx = THREE.MathUtils.lerp(rxUpper, hitL, fallDrop) - swingArc * 0.14;
        ry = THREE.MathUtils.lerp(ryUpper, hitU, fallDrop);
        rz = THREE.MathUtils.lerp(rzUpper, hitF, fallDrop) + swingArc * 0.10;
        setRRotPole(
          -0.16,
          -1.36,
          0.18,
          THREE.MathUtils.lerp(-0.68, -0.54, fallDrop),
          THREE.MathUtils.lerp(0.62, 0.28, fallDrop),
          THREE.MathUtils.lerp(0.22, -0.68, fallDrop),
          strikeW
        );
        setLGuard(0.11, 0.185, 0.215, strikeW);
      } else if (punchType === 'LEFT_DOWN_BACKFIST') {
        leftStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.35, 0.45, 0.90);
        const fallRaw = THREE.MathUtils.clamp((activeStrikeP - 0.15) / 0.20, 0, 1);
        const fallDrop =
          activeStrikeP < 0.15
            ? 0
            : activeStrikeP < 0.35
            ? Math.pow(fallRaw, 1.35)
            : activeStrikeP <= 0.45
            ? 1
            : drive;
        const swingArc =
          activeStrikeP >= 0.15 && activeStrikeP <= 0.35 ? Math.sin(fallRaw * Math.PI) : 0;
        activeLoad = load;
        activeDrive = fallDrop;
        const strikeW = Math.max(load, fallDrop);
        const rawTgtL = hasLockCoords ? tgtL : 0.0;
        const rawTgtU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -1.16, -0.08) : -0.64;
        const rawTgtF = hasLockCoords ? Math.max(tgtF, lShF - 0.06) : lShF + 0.32;
        const ddx = rawTgtL - lShL;
        const ddy = rawTgtU - lShU;
        const ddz = rawTgtF - lShF;
        const dLen = Math.hypot(ddx, ddy, ddz) || 1;
        const dScale = THREE.MathUtils.clamp(dLen, 0.18, 0.538) / dLen;
        const hitL = lShL + ddx * dScale;
        const hitU = lShU + ddy * dScale;
        const hitF = lShF + ddz * dScale;
        const lxUpper = THREE.MathUtils.lerp(lx, -0.06, load);
        const lyUpper = THREE.MathUtils.lerp(ly, 0.38, load);
        const lzUpper = THREE.MathUtils.lerp(lz, 0.14, load);
        lx = THREE.MathUtils.lerp(lxUpper, hitL, fallDrop) + swingArc * 0.14;
        ly = THREE.MathUtils.lerp(lyUpper, hitU, fallDrop);
        lz = THREE.MathUtils.lerp(lzUpper, hitF, fallDrop) + swingArc * 0.10;
        setLRotPole(
          -0.16,
          1.36,
          -0.18,
          THREE.MathUtils.lerp(0.68, 0.54, fallDrop),
          THREE.MathUtils.lerp(0.62, 0.28, fallDrop),
          THREE.MathUtils.lerp(0.22, -0.68, fallDrop),
          strikeW
        );
        setRGuard(-0.11, 0.185, 0.215, strikeW);
      } else if (punchType === 'RIGHT_UPPERCUT') {
        rightStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.33, 0.43, 0.88);
        activeLoad = load;
        activeDrive = drive;
        const scoopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.14) / 0.19, 0, 1) * Math.PI);
        const strikeW = Math.max(load, drive);
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL, -0.14, 0.14) : 0.02;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU + 0.06, -0.52, 0.28) : 0.22;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, rShF + 0.38) : rShF + 0.34;
        rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rx, -0.18, load), hitL, drive);
        ry = THREE.MathUtils.lerp(THREE.MathUtils.lerp(ry, -0.24, load), hitU, drive) - scoopArc * 0.15;
        rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rz, 0.11, load), hitF, drive);
        setRRotPole(-0.14, -1.25, 0.0, -0.14, -0.98, -0.22, strikeW);
        setLGuard(0.086, 0.214, 0.226, strikeW);
      } else if (punchType === 'LEFT_UPPERCUT') {
        leftStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.33, 0.43, 0.88);
        activeLoad = load;
        activeDrive = drive;
        const scoopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.14) / 0.19, 0, 1) * Math.PI);
        const strikeW = Math.max(load, drive);
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL, -0.14, 0.14) : -0.02;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU + 0.06, -0.52, 0.28) : 0.22;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, lShF + 0.37) : lShF + 0.33;
        lx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lx, 0.18, load), hitL, drive);
        ly = THREE.MathUtils.lerp(THREE.MathUtils.lerp(ly, -0.23, load), hitU, drive) - scoopArc * 0.15;
        lz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lz, 0.12, load), hitF, drive);
        setLRotPole(-0.14, 1.25, 0.0, 0.14, -0.98, -0.22, strikeW);
        setRGuard(-0.074, 0.212, 0.216, strikeW);
      } else if (punchType === 'RIGHT_HOOK') {
        rightStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.33, 0.43, 0.88);
        activeLoad = load;
        activeDrive = drive;
        const arcFlare = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.13) / 0.20, 0, 1) * Math.PI);
        const swingW = Math.max(load * 0.45, drive);
        // Tight ~90 deg boxing hook sweeping horizontally across the chin past center
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL + 0.10, -0.04, 0.24) : 0.14;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.56, 0.22) : 0.15;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, rShF + 0.36) : rShF + 0.33;
        rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rx, -0.25, load), hitL, drive) - arcFlare * 0.28;
        ry = THREE.MathUtils.lerp(ry, hitU, swingW) + arcFlare * 0.03;
        rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rz, 0.13, load), hitF, drive);
        setRRotPole(-0.06, -0.32, 0.12, -0.95, 0.22, -0.14, swingW);
        setLGuard(0.088, 0.214, 0.228, swingW);
      } else if (punchType === 'LEFT_HOOK') {
        leftStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.33, 0.43, 0.88);
        activeLoad = load;
        activeDrive = drive;
        const arcFlare = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.13) / 0.20, 0, 1) * Math.PI);
        const swingW = Math.max(load * 0.45, drive);
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL - 0.10, -0.24, 0.04) : -0.14;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.56, 0.22) : 0.15;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, lShF + 0.35) : lShF + 0.32;
        lx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lx, 0.25, load), hitL, drive) + arcFlare * 0.28;
        ly = THREE.MathUtils.lerp(ly, hitU, swingW) + arcFlare * 0.03;
        lz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lz, 0.14, load), hitF, drive);
        setLRotPole(-0.06, 0.32, -0.12, 0.95, 0.22, -0.14, swingW);
        setRGuard(-0.072, 0.212, 0.216, swingW);
      } else if (punchType === 'RIGHT_BODY_HOOK') {
        rightStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.31, 0.41, 0.88);
        activeLoad = load;
        activeDrive = drive;
        const arcFlare = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.13) / 0.18, 0, 1) * Math.PI);
        const swingW = Math.max(load * 0.45, drive);
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL + 0.04, -0.10, 0.22) : 0.09;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.32, -0.05) : -0.16;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, rShF + 0.35) : rShF + 0.32;
        rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rx, -0.24, load), hitL, drive) - arcFlare * 0.24;
        ry = THREE.MathUtils.lerp(THREE.MathUtils.lerp(ry, -0.14, load), hitU, drive) - arcFlare * 0.06;
        rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rz, 0.13, load), hitF, drive);
        setRRotPole(-0.08, -0.45, 0.08, -0.84, -0.52, -0.24, swingW);
        setLGuard(0.088, 0.214, 0.226, swingW);
      } else if (punchType === 'LEFT_BODY_HOOK') {
        leftStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.31, 0.41, 0.88);
        activeLoad = load;
        activeDrive = drive;
        const arcFlare = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.13) / 0.18, 0, 1) * Math.PI);
        const swingW = Math.max(load * 0.45, drive);
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL - 0.04, -0.22, 0.10) : -0.09;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.32, -0.05) : -0.16;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, lShF + 0.34) : lShF + 0.31;
        lx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lx, 0.24, load), hitL, drive) + arcFlare * 0.24;
        ly = THREE.MathUtils.lerp(THREE.MathUtils.lerp(ly, -0.14, load), hitU, drive) - arcFlare * 0.06;
        lz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lz, 0.14, load), hitF, drive);
        setLRotPole(-0.08, 0.45, -0.08, 0.84, -0.52, -0.24, swingW);
        setRGuard(-0.072, 0.212, 0.216, swingW);
      } else if (punchType === 'RIGHT_BODY_CROSS') {
        rightStriking = true;
        isStraightStrike = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.10, 0.30, 0.40, 0.87);
        activeLoad = load;
        activeDrive = drive;
        const dropW = Math.max(load * 0.5, drive);
        const bodyU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.34, -0.06) : -0.18;
        const bodyL = hasLockCoords ? THREE.MathUtils.clamp(tgtL, -0.18, 0.16) : 0.0;
        const bodyF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.36, rShF + 0.54) : rShF + 0.52;
        const dx = bodyL - rShL;
        const dy = bodyU - rShU;
        const dz = bodyF - rShF;
        const rawDist = Math.hypot(dx, dy, dz) || 1;
        const sc = THREE.MathUtils.clamp(rawDist, 0.42, 0.538) / rawDist;
        rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rx, -0.12, load), rShL + dx * sc, drive);
        ry = THREE.MathUtils.lerp(THREE.MathUtils.lerp(ry, -0.04, load), rShU + dy * sc, drive);
        rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rz, 0.13, load), rShF + dz * sc, drive);
        rHandPitch = THREE.MathUtils.lerp(rHandPitch, -0.10, dropW);
        rHandYaw = THREE.MathUtils.lerp(rHandYaw, 1.38, drive);
        rHandRoll = THREE.MathUtils.lerp(rHandRoll, 0.0, drive);
        rPoleX = THREE.MathUtils.lerp(rPoleX, -0.20, drive);
        rPoleY = THREE.MathUtils.lerp(rPoleY, -0.40, drive);
        rPoleZ = THREE.MathUtils.lerp(rPoleZ, -0.89, drive);
        setLGuard(0.088, 0.224, 0.232, dropW);
      } else if (punchType === 'LEFT_SHOVEL_HOOK') {
        leftStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.31, 0.41, 0.88);
        activeLoad = load;
        activeDrive = drive;
        const scoopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.12) / 0.19, 0, 1) * Math.PI);
        const swingW = Math.max(load * 0.45, drive);
        const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL - 0.02, -0.18, 0.10) : -0.05;
        const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.26, 0.06) : -0.06;
        const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, lShF + 0.36) : lShF + 0.33;
        lx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lx, 0.22, load), hitL, drive) + scoopArc * 0.18;
        ly = THREE.MathUtils.lerp(THREE.MathUtils.lerp(ly, -0.18, load), hitU, drive) - scoopArc * 0.10;
        lz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lz, 0.14, load), hitF, drive);
        setLRotPole(-0.08, 0.68, -0.08, 0.66, -0.72, -0.20, swingW);
        setRGuard(-0.072, 0.214, 0.218, swingW);
      } else if (punchType === 'RIGHT_ELBOW') {
        rightStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.29, 0.39, 0.87);
        activeLoad = load;
        activeDrive = drive;
        const strikeW = Math.max(load * 0.45, drive);
        rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rx, -0.20, load), 0.16, drive);
        ry = THREE.MathUtils.lerp(ry, hasLockCoords ? THREE.MathUtils.clamp(tgtU * 0.55, 0.04, 0.18) : 0.11, strikeW);
        rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rz, 0.12, load), 0.17, drive);
        rHandPitch = THREE.MathUtils.lerp(rHandPitch, -0.06, strikeW);
        rHandYaw = THREE.MathUtils.lerp(rHandYaw, -0.40, strikeW);
        rHandRoll = THREE.MathUtils.lerp(rHandRoll, 0.0, strikeW);
        rPoleX = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rPoleX, -0.92, load), hasLockCoords ? THREE.MathUtils.clamp(tgtL + 0.22, -0.18, 0.48) : 0.26, drive);
        rPoleY = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rPoleY, 0.18, load), hasLockCoords ? THREE.MathUtils.clamp(tgtU + 0.08, 0.02, 0.38) : 0.28, drive);
        rPoleZ = THREE.MathUtils.lerp(THREE.MathUtils.lerp(rPoleZ, -0.28, load), 0.94, drive);
        setLGuard(0.088, 0.214, 0.228, strikeW);
      } else if (punchType === 'LEFT_ELBOW') {
        leftStriking = true;
        const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.29, 0.39, 0.87);
        activeLoad = load;
        activeDrive = drive;
        const strikeW = Math.max(load * 0.45, drive);
        lx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lx, 0.20, load), -0.16, drive);
        ly = THREE.MathUtils.lerp(ly, hasLockCoords ? THREE.MathUtils.clamp(tgtU * 0.55, 0.04, 0.18) : 0.11, strikeW);
        lz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lz, 0.12, load), 0.17, drive);
        lHandPitch = THREE.MathUtils.lerp(lHandPitch, -0.06, strikeW);
        lHandYaw = THREE.MathUtils.lerp(lHandYaw, 0.40, strikeW);
        lHandRoll = THREE.MathUtils.lerp(lHandRoll, 0.0, strikeW);
        lPoleX = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lPoleX, 0.92, load), hasLockCoords ? THREE.MathUtils.clamp(tgtL - 0.22, -0.48, 0.18) : -0.26, drive);
        lPoleY = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lPoleY, 0.18, load), hasLockCoords ? THREE.MathUtils.clamp(tgtU + 0.08, 0.02, 0.38) : 0.28, drive);
        lPoleZ = THREE.MathUtils.lerp(THREE.MathUtils.lerp(lPoleZ, -0.28, load), 0.94, drive);
        setRGuard(-0.072, 0.212, 0.216, strikeW);
      } else if (isStomp) {
        // GTA V-style Stomp arm balance: arms flare slightly out/up during high knee cock, then whipping-side arm drives down on stomp
        const liftT = THREE.MathUtils.smoothstep(activeStrikeP, 0.0, 0.32);
        const stompRaw = THREE.MathUtils.clamp((activeStrikeP - 0.32) / 0.16, 0, 1);
        const stompDrive =
          activeStrikeP < 0.32
            ? 0
            : activeStrikeP < 0.48
            ? Math.pow(stompRaw, 1.55)
            : activeStrikeP <= 0.56
            ? 1
            : 1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.56, 0.90);
        const plantOut = THREE.MathUtils.smoothstep(activeStrikeP, 0.74, 0.93);
        const armW = liftT * (1 - plantOut);
        const ks = kickIsLeft ? -1 : 1;
        activeLoad = liftT * (1 - stompDrive);
        activeDrive = stompDrive;

        const toRootX = (cx: number, cz: number) => cx * chestCosRel + cz * chestSinRel;
        const toRootZ = (cx: number, cz: number) => -cx * chestSinRel + cz * chestCosRel;

        // Non-stomping guard arm stays poised/balanced near chin-chest
        const gCx = ks * THREE.MathUtils.lerp(0.18, 0.11, stompDrive);
        const gCy = THREE.MathUtils.lerp(0.19, 0.14, stompDrive);
        const gCz = THREE.MathUtils.lerp(0.24, 0.22, stompDrive);
        const gpCx = ks * 0.34;
        const gpCy = -0.82;
        const gpCz = 0.22;

        // Stomping-side arm raises wide-out for balance while lifting knee, then whips down-back during stomp impact
        const wCx = -ks * THREE.MathUtils.lerp(0.27, 0.34, stompDrive);
        const wCy = THREE.MathUtils.lerp(0.16, -0.18, stompDrive);
        const wCz = THREE.MathUtils.lerp(0.18, 0.02, stompDrive);
        const wpCx = -ks * THREE.MathUtils.lerp(0.56, 0.68, stompDrive);
        const wpCy = THREE.MathUtils.lerp(-0.62, -0.44, stompDrive);
        const wpCz = THREE.MathUtils.lerp(-0.28, -0.58, stompDrive);

        if (kickIsLeft) {
          setRGuard(toRootX(gCx, gCz), gCy, toRootZ(gCx, gCz), armW);
          setRRotPole(-0.10, 0.52, -0.10, toRootX(gpCx, gpCz), gpCy, toRootZ(gpCx, gpCz), armW);
          setLGuard(toRootX(wCx, wCz), wCy, toRootZ(wCx, wCz), armW);
          setLRotPole(0.0, -0.24, 0.0, toRootX(wpCx, wpCz), wpCy, toRootZ(wpCx, wpCz), armW);
        } else {
          setLGuard(toRootX(gCx, gCz), gCy, toRootZ(gCx, gCz), armW);
          setLRotPole(-0.10, -0.52, 0.10, toRootX(gpCx, gpCz), gpCy, toRootZ(gpCx, gpCz), armW);
          setRGuard(toRootX(wCx, wCz), wCy, toRootZ(wCx, wCz), armW);
          setRRotPole(0.0, 0.24, 0.0, toRootX(wpCx, wpCz), wpCy, toRootZ(wpCx, wpCz), armW);
        }
      } else if (isFrontPushKick || isRoundhouseKick || isLowLegKick) {
        const { load, extend, weight } = isFrontPushKick
          ? evalKickPhases(0.14, 0.34, 0.45, 0.69, 0.93)
          : isRoundhouseKick
          ? evalKickPhases(0.13, 0.35, 0.43, 0.67, 0.93)
          : evalKickPhases(0.11, 0.32, 0.41, 0.65, 0.92);
        activeLoad = load;
        activeDrive = extend;
        const armW = Math.max(weight * 0.74, extend);
        const ks = kickIsLeft ? -1 : 1;

        const toRootX = (cx: number, cz: number) => cx * chestCosRel + cz * chestSinRel;
        const toRootZ = (cx: number, cz: number) => -cx * chestSinRel + cz * chestCosRel;

        // 1) Non-kicking guard hand stays tucked high protecting chin in chest-aligned space
        const gCx = ks * 0.082;
        const gCy = 0.205;
        const gCz = 0.242;
        const gpCx = ks * 0.28;
        const gpCy = -0.88;
        const gpCz = 0.24;

        // 2) Kicking-side whip arm sweeps OUTSIDE & DOWN-BACK in an arc around shoulder
        const swingArc = Math.sin(THREE.MathUtils.clamp(extend, 0, 1) * Math.PI);
        const endCx = -ks * (isFrontPushKick ? 0.35 : 0.40);
        const endCy = isFrontPushKick ? -0.22 : -0.26;
        const endCz = isFrontPushKick ? -0.04 : -0.14;
        const rawWCx = THREE.MathUtils.lerp(-ks * 0.088, endCx, extend) - ks * (0.12 * load + 0.18 * swingArc);
        const rawWCy = THREE.MathUtils.lerp(0.205, endCy, extend) - 0.04 * load;
        const rawWCz = THREE.MathUtils.lerp(0.22, endCz, extend) + 0.09 * swingArc;

        const wpCx = THREE.MathUtils.lerp(-ks * 0.24, -ks * (isFrontPushKick ? 0.64 : 0.76), armW);
        const wpCy = THREE.MathUtils.lerp(-0.90, isFrontPushKick ? -0.44 : -0.34, armW);
        const wpCz = THREE.MathUtils.lerp(0.20, isFrontPushKick ? -0.58 : -0.56, armW);

        if (kickIsLeft) {
          setRGuard(toRootX(gCx, gCz), gCy, toRootZ(gCx, gCz), armW);
          setRRotPole(-0.12, 0.55, -0.10, toRootX(gpCx, gpCz), gpCy, toRootZ(gpCx, gpCz), armW);
          setLGuard(toRootX(rawWCx, rawWCz), rawWCy, toRootZ(rawWCx, rawWCz), armW);
          setLRotPole(0.02, -0.28, 0.0, toRootX(wpCx, wpCz), wpCy, toRootZ(wpCx, wpCz), armW);
        } else {
          setLGuard(toRootX(gCx, gCz), gCy, toRootZ(gCx, gCz), armW);
          setLRotPole(-0.12, -0.55, 0.10, toRootX(gpCx, gpCz), gpCy, toRootZ(gpCx, gpCz), armW);
          setRGuard(toRootX(rawWCx, rawWCz), rawWCy, toRootZ(rawWCx, rawWCz), armW);
          setRRotPole(0.02, 0.28, 0.0, toRootX(wpCx, wpCz), wpCy, toRootZ(wpCx, wpCz), armW);
        }
      } else {
        // CLINCH_KNEE / LEFT_CLINCH_KNEE: lead hand guards chin/frames target while knee-side arm whips down-back past hip
        const { load, extend, weight } = evalKickPhases(0.11, 0.30, 0.41, 0.67, 0.93);
        activeLoad = load;
        activeDrive = extend;
        const armW = Math.max(weight * 0.80, extend);
        const ks = kickIsLeft ? -1 : 1;

        const toRootX = (cx: number, cz: number) => cx * chestCosRel + cz * chestSinRel;
        const toRootZ = (cx: number, cz: number) => -cx * chestSinRel + cz * chestCosRel;

        const closeTargetDist = combatTargetWorld
          ? Math.hypot(
              combatTargetWorld.x - joints.root.position.x,
              combatTargetWorld.z - joints.root.position.z
            )
          : 9.0;
        const clinchPull = !isAirborneKickState && closeTargetDist < 0.88 ? 1 : 0;

        // 1) Lead/opposite arm stays high protecting jaw or frames/pulls collar in tight clinch
        const gCx = ks * THREE.MathUtils.lerp(0.09, 0.08, clinchPull);
        const gCy = THREE.MathUtils.lerp(0.23, THREE.MathUtils.lerp(0.27, 0.04, extend), clinchPull);
        const gCz = THREE.MathUtils.lerp(0.26, THREE.MathUtils.lerp(0.36, 0.14, extend), clinchPull);
        const gpCx = ks * 0.30;
        const gpCy = -0.84;
        const gpCz = 0.22;

        // 2) Striking-side arm whips downward & past the hip for hip-extension torque and counterbalance
        const swingArc = Math.sin(THREE.MathUtils.clamp(extend, 0, 1) * Math.PI);
        const rawWCx = THREE.MathUtils.lerp(-ks * 0.10, -ks * 0.32, extend) - ks * (0.08 * load + 0.12 * swingArc);
        const rawWCy = THREE.MathUtils.lerp(0.22, -0.26, extend) - 0.03 * load;
        const rawWCz = THREE.MathUtils.lerp(clinchPull ? 0.34 : 0.24, -0.10, extend) + 0.06 * swingArc;

        const wpCx = THREE.MathUtils.lerp(-ks * 0.26, -ks * 0.66, armW);
        const wpCy = THREE.MathUtils.lerp(-0.88, -0.38, armW);
        const wpCz = THREE.MathUtils.lerp(0.20, -0.54, armW);

        if (kickIsLeft) {
          setRGuard(toRootX(gCx, gCz), gCy, toRootZ(gCx, gCz), armW);
          setRRotPole(-0.12, 0.55, -0.10, toRootX(gpCx, gpCz), gpCy, toRootZ(gpCx, gpCz), armW);
          setLGuard(toRootX(rawWCx, rawWCz), rawWCy, toRootZ(rawWCx, rawWCz), armW);
          setLRotPole(0.02, -0.28, 0.0, toRootX(wpCx, wpCz), wpCy, toRootZ(wpCx, wpCz), armW);
        } else {
          setLGuard(toRootX(gCx, gCz), gCy, toRootZ(gCx, gCz), armW);
          setLRotPole(-0.12, -0.55, 0.10, toRootX(gpCx, gpCz), gpCy, toRootZ(gpCx, gpCz), armW);
          setRGuard(toRootX(rawWCx, rawWCz), rawWCy, toRootZ(rawWCx, rawWCz), armW);
          setRRotPole(0.02, 0.28, 0.0, toRootX(wpCx, wpCz), wpCy, toRootZ(wpCx, wpCz), armW);
        }
      }
    }

    // Active-Ragdoll 2nd-Order Spring-Damper Arm Integration (character-anchor frame)
    _combatStrikeDesL.set(lx, ly, lz);
    _combatStrikeDesR.set(rx, ry, rz);

    if (!anim.armSpringInit) {
      anim.lArmSpringPos.copy(_combatStrikeDesL);
      anim.lArmSpringVel.set(0, 0, 0);
      anim.rArmSpringPos.copy(_combatStrikeDesR);
      anim.rArmSpringVel.set(0, 0, 0);
      anim.armSpringInit = true;
    }

    if (!anim.armPoseInit) {
      anim.lHandPitchSpring = lHandPitch;
      anim.lHandYawSpring = lHandYaw;
      anim.lHandRollSpring = lHandRoll;
      anim.rHandPitchSpring = rHandPitch;
      anim.rHandYawSpring = rHandYaw;
      anim.rHandRollSpring = rHandRoll;
      anim.lArmPole.set(lPoleX, lPoleY, lPoleZ);
      anim.rArmPole.set(rPoleX, rPoleY, rPoleZ);
      anim.armPoseInit = true;
    } else {
      const armPoseRate = 32;
      anim.lHandPitchSpring = THREE.MathUtils.damp(anim.lHandPitchSpring, lHandPitch, armPoseRate, dt);
      anim.lHandYawSpring = THREE.MathUtils.damp(anim.lHandYawSpring, lHandYaw, armPoseRate, dt);
      anim.lHandRollSpring = THREE.MathUtils.damp(anim.lHandRollSpring, lHandRoll, armPoseRate, dt);
      anim.rHandPitchSpring = THREE.MathUtils.damp(anim.rHandPitchSpring, rHandPitch, armPoseRate, dt);
      anim.rHandYawSpring = THREE.MathUtils.damp(anim.rHandYawSpring, rHandYaw, armPoseRate, dt);
      anim.rHandRollSpring = THREE.MathUtils.damp(anim.rHandRollSpring, rHandRoll, armPoseRate, dt);
      anim.lArmPole.x = THREE.MathUtils.damp(anim.lArmPole.x, lPoleX, armPoseRate, dt);
      anim.lArmPole.y = THREE.MathUtils.damp(anim.lArmPole.y, lPoleY, armPoseRate, dt);
      anim.lArmPole.z = THREE.MathUtils.damp(anim.lArmPole.z, lPoleZ, armPoseRate, dt);
      anim.rArmPole.x = THREE.MathUtils.damp(anim.rArmPole.x, rPoleX, armPoseRate, dt);
      anim.rArmPole.y = THREE.MathUtils.damp(anim.rArmPole.y, rPoleY, armPoseRate, dt);
      anim.rArmPole.z = THREE.MathUtils.damp(anim.rArmPole.z, rPoleZ, armPoseRate, dt);
    }

    if (!anim.combatVelInit) {
      anim.combatPrevVelX = velX;
      anim.combatPrevVelZ = velZ;
      anim.combatVelInit = true;
    }
    const safeCombatDt = Math.max(0.004, dt);
    const accelX = THREE.MathUtils.clamp((velX - anim.combatPrevVelX) / safeCombatDt, -24, 24);
    const accelZ = THREE.MathUtils.clamp((velZ - anim.combatPrevVelZ) / safeCombatDt, -24, 24);
    anim.combatPrevVelX = velX;
    anim.combatPrevVelZ = velZ;

    // Attenuate inertial lag on the active striking fist & kick arms so trajectories stay smooth
    const accelLocalL = accelX * _combatLeft.x + accelZ * _combatLeft.z;
    const accelLocalF = accelX * _combatFwd.x + accelZ * _combatFwd.z;
    const inertL = -accelLocalL * 0.065 - yawRate * 0.04;
    const inertF = -accelLocalF * 0.075;
    const inertU = -Math.min(Math.max(verticalSpeed, -4), 4) * 0.035;
    const lInertScale = leftStriking ? 0.18 : isLegStrike ? 0.35 : 1.0;
    const rInertScale = rightStriking ? 0.18 : isLegStrike ? 0.35 : 1.0;

    anim.lArmSpringVel.x += inertL * lInertScale * dt * 12;
    anim.lArmSpringVel.y += inertU * lInertScale * dt * 12;
    anim.lArmSpringVel.z += inertF * lInertScale * dt * 12;
    anim.rArmSpringVel.x += inertL * rInertScale * dt * 12;
    anim.rArmSpringVel.y += inertU * rInertScale * dt * 12;
    anim.rArmSpringVel.z += inertF * rInertScale * dt * 12;

    // Chamber impulse on strike start, then explosive snap impulse when drive kicks in
    if (hasActiveStrike && combatStrikeId > 0 && combatStrikeId !== anim.lastCombatStrikeId) {
      anim.lastCombatStrikeId = combatStrikeId;
      if (rightStriking) {
        if (punchType === 'RIGHT_DOWN_BACKFIST') {
          anim.rArmSpringVel.y += 1.45;
        } else {
          anim.rArmSpringVel.z -= 0.35;
          if (punchType === 'RIGHT_UPPERCUT') anim.rArmSpringVel.y -= 0.95;
          if (punchType === 'RIGHT_HOOK' || punchType === 'RIGHT_BODY_HOOK') anim.rArmSpringVel.x -= 0.55;
        }
      } else if (leftStriking) {
        if (punchType === 'LEFT_DOWN_BACKFIST') {
          anim.lArmSpringVel.y += 1.45;
        } else {
          anim.lArmSpringVel.z -= 0.35;
          if (punchType === 'LEFT_UPPERCUT') anim.lArmSpringVel.y -= 0.90;
          if (punchType === 'LEFT_HOOK' || punchType === 'LEFT_BODY_HOOK') anim.lArmSpringVel.x += 0.55;
        }
      }
    }
    if (
      hasActiveStrike &&
      combatStrikeId > 0 &&
      combatStrikeId !== anim.combatDriveFiredStrikeId &&
      activeDrive > 0.04
    ) {
      anim.combatDriveFiredStrikeId = combatStrikeId;
      if (rightStriking) {
        anim.rArmSpringVel.z += 1.35;
        if (punchType === 'RIGHT_UPPERCUT') anim.rArmSpringVel.y += 0.85;
        if (punchType === 'RIGHT_HOOK' || punchType === 'RIGHT_BODY_HOOK') anim.rArmSpringVel.x += 0.65;
        if (punchType === 'RIGHT_OVERHAND') anim.rArmSpringVel.y += 0.55;
      } else if (leftStriking) {
        anim.lArmSpringVel.z += 1.25;
        if (punchType === 'LEFT_UPPERCUT') anim.lArmSpringVel.y += 0.80;
        if (punchType === 'LEFT_HOOK' || punchType === 'LEFT_BODY_HOOK') anim.lArmSpringVel.x -= 0.65;
        if (punchType === 'LEFT_OVERHAND') anim.lArmSpringVel.y += 0.50;
      }
    }

    // Physical impact recoil impulse when fist connects with dummy/door (skip arm flinch on kicks)
    if (combatImpactSeq > 0 && combatImpactSeq !== anim.lastCombatImpactSeq) {
      anim.lastCombatImpactSeq = combatImpactSeq;
      if (!isLegStrike) {
        const impStr = THREE.MathUtils.clamp(combatImpactStrength || 1, 0.35, 2.0);
        let recL = 0;
        let recU = 0.24 * impStr;
        let recF = -1.65 * impStr;
        if (combatImpactDirWorld) {
          recL = -combatImpactDirWorld.dot(_combatLeft) * 1.25 * impStr;
          recU = (-combatImpactDirWorld.y * 1.1 + 0.18) * impStr;
          recF = -Math.max(0.45, combatImpactDirWorld.dot(_combatFwd)) * 1.75 * impStr;
        }
        if (combatImpactSide === 1) {
          anim.lArmSpringVel.x += recL;
          anim.lArmSpringVel.y += recU;
          anim.lArmSpringVel.z += recF;
        } else {
          anim.rArmSpringVel.x += recL;
          anim.rArmSpringVel.y += recU;
          anim.rArmSpringVel.z += recF;
        }
        anim.combatTorsoPitchVel -= 1.35 * impStr;
        anim.combatTorsoYawVel -= combatImpactSide * 1.55 * impStr;
      }
    }

    const kGuard = 280;
    const cGuard = 26;
    const driveK = THREE.MathUtils.smoothstep(activeDrive, 0.02, 0.28);
    const loadK = THREE.MathUtils.smoothstep(activeLoad, 0.02, 0.25);
    const kStrike = Math.max(
      THREE.MathUtils.lerp(320, isDownBackfistStrike ? 1850 : 780, driveK),
      THREE.MathUtils.lerp(320, 420, loadK)
    );
    const cStrike = Math.max(
      THREE.MathUtils.lerp(28, isDownBackfistStrike ? 64 : 39, driveK),
      THREE.MathUtils.lerp(28, 32, loadK)
    );

    const kL = leftStriking ? kStrike : kGuard;
    const cL = leftStriking ? cStrike : cGuard;
    const kR = rightStriking ? kStrike : kGuard;
    const cR = rightStriking ? cStrike : cGuard;

    const subSpringDt = Math.min(0.025, dt) / 2;
    const stepArmSpring = (pos: THREE.Vector3, vel: THREE.Vector3, des: THREE.Vector3, k: number, c: number) => {
      for (let s = 0; s < 2; s++) {
        vel.x += (k * (des.x - pos.x) - c * vel.x) * subSpringDt;
        vel.y += (k * (des.y - pos.y) - c * vel.y) * subSpringDt;
        vel.z += (k * (des.z - pos.z) - c * vel.z) * subSpringDt;
        pos.x += vel.x * subSpringDt;
        pos.y += vel.y * subSpringDt;
        pos.z += vel.z * subSpringDt;
      }
      pos.x = THREE.MathUtils.clamp(pos.x, des.x - 0.52, des.x + 0.52);
      pos.y = THREE.MathUtils.clamp(pos.y, des.y - 0.52, des.y + (isDownBackfistStrike ? 0.36 : 0.52));
      pos.z = THREE.MathUtils.clamp(pos.z, des.z - 0.54, des.z + 0.46);
    };
    stepArmSpring(anim.lArmSpringPos, anim.lArmSpringVel, _combatStrikeDesL, kL, cL);
    stepArmSpring(anim.rArmSpringPos, anim.rArmSpringVel, _combatStrikeDesR, kR, cR);

    const setCombatTarget = (out: THREE.Vector3, sp: THREE.Vector3) => {
      out.copy(_combatAnchorWorld).addScaledVector(_combatLeft, sp.x).addScaledVector(_combatFwd, sp.z);
      out.y += sp.y;
    };
    setCombatTarget(_lhTargetWorld, anim.lArmSpringPos);
    setCombatTarget(_rhTargetWorld, anim.rArmSpringPos);

    const setCombatPole = (out: THREE.Vector3, px: number, py: number, pz: number) =>
      out.set(0, py, 0).addScaledVector(_combatLeft, px).addScaledVector(_combatFwd, pz).applyQuaternion(_chestInvQ).normalize();
    setCombatPole(_combatPoleL, anim.lArmPole.x, anim.lArmPole.y, anim.lArmPole.z);
    setCombatPole(_combatPoleR, anim.rArmPole.x, anim.rArmPole.y, anim.rArmPole.z);

    const lReachMargin =
      isDownBackfistStrike && leftStriking
        ? 0.004
        : isStraightStrike && leftStriking
        ? 0.008
        : 0.018;
    const rReachMargin =
      isDownBackfistStrike && rightStriking
        ? 0.004
        : isStraightStrike && rightStriking
        ? 0.008
        : 0.018;

    applyTwoBoneArmIK(
      joints.chest,
      joints.leftShoulder,
      joints.leftElbow,
      joints.leftHand,
      _lhTargetWorld,
      1,
      guardW,
      anim.lHandPitchSpring,
      _combatPoleL,
      anim.lHandYawSpring,
      anim.lHandRollSpring,
      lReachMargin
    );
    applyTwoBoneArmIK(
      joints.chest,
      joints.rightShoulder,
      joints.rightElbow,
      joints.rightHand,
      _rhTargetWorld,
      -1,
      guardW,
      anim.rHandPitchSpring,
      _combatPoleR,
      anim.rHandYawSpring,
      anim.rHandRollSpring,
      rReachMargin
    );
  }
  if (!canReachDoor || anim.doorReachWeight <= 0.005) {
    anim.doorHandInit = false;
    if (!canReachDoor) anim.doorReachWeight = 0;
  }

  // 3b) Post-FK ragdoll, dive & parkour-roll real surface contact solver (prevents underground & stair clipping)
  const isDiveAir = (state === 'JUMP' || state === 'FALL') && rollJumpPrimed;
  if (state === 'RAGDOLL_FALL' || (state === 'LAND_HARD' && footIkMode === 'NONE') || isDiveAir) {
    joints.root.updateMatrixWorld(true);
    let maxPenetration = -Infinity;
    const isStairAwareRollOrDive = state === 'LAND_HARD' || isDiveAir;
    const sampleRefY = isStairAwareRollOrDive ? physicsWorldY + 0.78 : physicsWorldY + 0.35;
    const floorRefY = sampleSurfaceHeight
      ? sampleSurfaceHeight(joints.root.position.x, joints.root.position.z, physicsWorldY + 0.35)
      : physicsWorldY;
    const maxStepLift = isStairAwareRollOrDive ? 0.95 : 0.45;
    for (let i = 0; i < RAGDOLL_CONTACT_PARTS.length; i++) {
      const [key, pad] = RAGDOLL_CONTACT_PARTS[i];
      if (state === 'LAND_HARD' && i >= 5) continue;
      joints[key].getWorldPosition(_lTargetWorld);
      let surfY = floorRefY;
      if (sampleSurfaceHeight) {
        const s = sampleSurfaceHeight(_lTargetWorld.x, _lTargetWorld.z, sampleRefY);
        if (s >= floorRefY - 0.45 && s <= floorRefY + maxStepLift) surfY = s;
      }
      const pen = surfY - (_lTargetWorld.y - pad);
      if (pen > maxPenetration) maxPenetration = pen;
    }

    const forceGroundSnap =
      state === 'RAGDOLL_FALL' &&
      ragdollOnGround &&
      ragdollRecoverTime / Math.max(0.5, ragdollRecoverDuration) < 0.44;
    if (maxPenetration > 0 || forceGroundSnap) {
      const appliedLift = isDiveAir
        ? Math.min(maxPenetration, 0.42)
        : state === 'LAND_HARD'
        ? Math.min(maxPenetration, 0.24)
        : maxPenetration;
      joints.rollPivot.position.y += appliedLift;
      joints.root.updateMatrixWorld(true);
    }
  }

  // 4) Real-Time Spring-Damper Duffel Bag + Crossbody Strap Physics (restrained at side D-rings, bounces vertically)
  if (updateDuffelPhysics) {
    joints.chest.updateMatrixWorld(true);
    joints.chest.getWorldQuaternion(_chestWorldQ);
    joints.chest.getWorldPosition(_chestWorldPos);
    _chestInvQ.copy(_chestWorldQ).invert();

    if (!anim.bagInit) {
      anim.prevVelX = velX;
      anim.prevVelY = verticalSpeed;
      anim.prevVelZ = velZ;
      anim.bagPrevChestY = _chestWorldPos.y;
      anim.bagInit = true;
    }

    const safeDt = Math.max(0.004, dt);
    const rawAccX = THREE.MathUtils.clamp((velX - anim.prevVelX) / safeDt, -26, 26);
    const rawAccY = THREE.MathUtils.clamp((verticalSpeed - anim.prevVelY) / safeDt, -28, 28);
    const rawAccZ = THREE.MathUtils.clamp((velZ - anim.prevVelZ) / safeDt, -26, 26);
    const chestBounceVel = THREE.MathUtils.clamp(
      (_chestWorldPos.y - anim.bagPrevChestY) / safeDt - verticalSpeed,
      -4,
      4
    );

    anim.prevVelX = velX;
    anim.prevVelY = verticalSpeed;
    anim.prevVelZ = velZ;
    anim.bagPrevChestY = _chestWorldPos.y;

    _bagGravLocal.set(0, -1, 0).applyQuaternion(_chestInvQ);
    _bagVelLocal.set(velX, verticalSpeed, velZ).applyQuaternion(_chestInvQ);
    _bagAccLocal.set(rawAccX, rawAccY, rawAccZ).applyQuaternion(_chestInvQ);

    const gaitFreq = Math.sin(anim.gaitPhase * 2);
    const gaitSwing = Math.sin(anim.gaitPhase);
    const moveFactor = THREE.MathUtils.clamp(Math.hypot(velX, velZ) / 6.2, 0, 1.15);
    const climbSwayBoost =
      state === 'CLIMB' || state === 'CLIMB_VAULT' ? Math.sin(anim.climbProgress * Math.PI) : 0;
    const mirSway = anim.climbMirror;

    const leanOut = Math.max(0, -_bagGravLocal.z);
    const sideGrav = _bagGravLocal.x;
    const airLift = state === 'JUMP' || state === 'FALL' ? 0.08 : 0;

    // Strap connects at BOTH side D-rings: roll & yaw stay tight, while Y bounces up/down and pitch tilts mildly
    const tgtPitch = THREE.MathUtils.clamp(
      _bagVelLocal.z * 0.038 +
        _bagAccLocal.z * 0.014 +
        leanOut * 0.24 -
        THREE.MathUtils.clamp(_bagVelLocal.y, -9, 6) * 0.03 +
        gaitFreq * 0.052 * moveFactor +
        climbSwayBoost * 0.11 +
        airLift,
      -0.22,
      0.36
    );
    const tgtRoll = THREE.MathUtils.clamp(
      -anim.turnLean * 0.1 -
        yawRate * 0.01 -
        _bagAccLocal.x * 0.01 +
        sideGrav * 0.16 -
        gaitSwing * 0.036 * moveFactor +
        climbSwayBoost * mirSway * 0.07,
      -0.15,
      0.15
    );
    const tgtYaw = THREE.MathUtils.clamp(
      anim.turnLean * 0.09 +
        yawRate * 0.012 -
        _bagVelLocal.x * 0.02 +
        sideGrav * 0.08 +
        gaitSwing * 0.032 * moveFactor -
        climbSwayBoost * mirSway * 0.06,
      -0.11,
      0.11
    );
    const tgtY = THREE.MathUtils.clamp(
      -_bagAccLocal.y * 0.0056 -
        chestBounceVel * 0.026 -
        THREE.MathUtils.clamp(_bagVelLocal.y, -11, 7) * 0.0085 +
        leanOut * -0.025 +
        Math.abs(gaitFreq) * 0.018 * moveFactor,
      -0.092,
      0.086
    );
    const tgtX = THREE.MathUtils.clamp(
      -anim.turnLean * 0.022 -
        yawRate * 0.0028 -
        _bagVelLocal.x * 0.006 +
        sideGrav * 0.03 +
        gaitSwing * 0.012 * moveFactor,
      -0.048,
      0.048
    );
    const tgtZ = THREE.MathUtils.clamp(
      -_bagVelLocal.z * 0.006 -
        _bagAccLocal.z * 0.002 -
        leanOut * 0.036 -
        Math.abs(gaitFreq) * 0.012 * moveFactor -
        airLift * 0.16,
      -0.092,
      0.008
    );

    const kPitch = 58;
    const cPitch = 6.6;
    const kTilt = 96;
    const cTilt = 11.4;
    const kPos = 48;
    const cPos = 5.6;

    const stepSpring = (val: number, vel: number, tgt: number, k: number, c: number): [number, number] => {
      const acc = k * (tgt - val) - c * vel;
      const nVel = vel + acc * dt;
      return [val + nVel * dt, nVel];
    };

    [anim.bagPitch, anim.bagPitchVel] = stepSpring(anim.bagPitch, anim.bagPitchVel, tgtPitch, kPitch, cPitch);
    [anim.bagRoll, anim.bagRollVel] = stepSpring(anim.bagRoll, anim.bagRollVel, tgtRoll, kTilt, cTilt);
    [anim.bagYaw, anim.bagYawVel] = stepSpring(anim.bagYaw, anim.bagYawVel, tgtYaw, kTilt, cTilt);
    [anim.bagY, anim.bagYVel] = stepSpring(anim.bagY, anim.bagYVel, tgtY, kPos, cPos);
    [anim.bagX, anim.bagXVel] = stepSpring(anim.bagX, anim.bagXVel, tgtX, kPos, cPos);
    [anim.bagZ, anim.bagZVel] = stepSpring(anim.bagZ, anim.bagZVel, tgtZ, kPos, cPos);

    updateDuffelPhysics(
      anim.bagPitch,
      anim.bagRoll,
      anim.bagYaw,
      anim.bagY,
      anim.bagX,
      anim.bagZ
    );
  }
}
