import * as THREE from 'three';
import { KickObstacleHit } from '../physics';
import { ClimbMode, MovementState, PunchStrikeType, RollKind, VaultTier } from '../types';

export const UPPER_ARM_LEN = 0.265;
export const FOREARM_GRIP_LEN = 0.275;
export const THIGH_LEN = 0.415;
export const SHIN_LEN = 0.395;
export const FOOT_SOLE_HEIGHT = 0.078;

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

export interface JointTargets {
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

export type FootIkMode = 'NONE' | 'STAND' | 'GAIT' | 'CLIMB_LOW' | 'CLIMB_TALL';

export interface AnimFrameContext {
  target: JointTargets;
  muscleFactor: number;
  fatFactor: number;
  latFlare: number;
  blendLambda: number;
  climbHandWeight: number;
  climbLeftHandWeight: number;
  climbRightHandWeight: number;
  climbHandPitch: number;
  useDirectRagdollOrientation: boolean;
  useDirectRagdollHeight: boolean;
  footIkMode: FootIkMode;
  kineticGaitWeight: number;
  kineticCrouching: boolean;
  kineticAmplitude: number;
  kineticPoleOutward: number;
  kineticDuty: number;
  kineticRunMix: number;
  horizSpeed: number;
}

export interface FootprintSampleResult {
  surfaceY: number;
  hardFloorY: number;
  nudgeFwd: number;
  supported?: boolean;
  rawFloorY?: number;
}

export const TARGET: JointTargets = {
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

export function resetTargets(): void {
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

export const FRAME_CTX: AnimFrameContext = {
  target: TARGET,
  muscleFactor: 0,
  fatFactor: 0,
  latFlare: 0.08,
  blendLambda: 16,
  climbHandWeight: 0,
  climbLeftHandWeight: -1,
  climbRightHandWeight: -1,
  climbHandPitch: 0,
  useDirectRagdollOrientation: false,
  useDirectRagdollHeight: false,
  footIkMode: 'NONE',
  kineticGaitWeight: 0,
  kineticCrouching: false,
  kineticAmplitude: 1,
  kineticPoleOutward: 0.03,
  kineticDuty: 0.56,
  kineticRunMix: 0,
  horizSpeed: 0,
};

export function resetFrameContext(
  muscleFactor: number,
  fatFactor: number,
  latFlare: number
): AnimFrameContext {
  FRAME_CTX.muscleFactor = muscleFactor;
  FRAME_CTX.fatFactor = fatFactor;
  FRAME_CTX.latFlare = latFlare;
  FRAME_CTX.blendLambda = 16;
  FRAME_CTX.climbHandWeight = 0;
  FRAME_CTX.climbLeftHandWeight = -1;
  FRAME_CTX.climbRightHandWeight = -1;
  FRAME_CTX.climbHandPitch = 0;
  FRAME_CTX.useDirectRagdollOrientation = false;
  FRAME_CTX.useDirectRagdollHeight = false;
  FRAME_CTX.footIkMode = 'NONE';
  FRAME_CTX.kineticGaitWeight = 0;
  FRAME_CTX.kineticCrouching = false;
  FRAME_CTX.kineticAmplitude = 1;
  FRAME_CTX.kineticPoleOutward = 0.03;
  FRAME_CTX.kineticDuty = 0.56;
  FRAME_CTX.kineticRunMix = 0;
  FRAME_CTX.horizSpeed = 0;
  return FRAME_CTX;
}

// Zero-GC shared scratch objects across animation subsystems
export const _lHipWorld = new THREE.Vector3();
export const _rHipWorld = new THREE.Vector3();
export const _lFootWorld = new THREE.Vector3();
export const _rFootWorld = new THREE.Vector3();
export const _lTargetWorld = new THREE.Vector3();
export const _rTargetWorld = new THREE.Vector3();
export const _lhTargetWorld = new THREE.Vector3();
export const _rhTargetWorld = new THREE.Vector3();
export const _fwdVec = new THREE.Vector3();
export const _sideVec = new THREE.Vector3();
export const _travelDirWorld = new THREE.Vector3();
export const _chestWorldQ = new THREE.Quaternion();
export const _chestInvQ = new THREE.Quaternion();
export const _chestWorldPos = new THREE.Vector3();
export const _pelvisInvQ = new THREE.Quaternion();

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
