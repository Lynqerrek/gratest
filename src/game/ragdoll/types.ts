import * as THREE from 'three';
import type { FootprintSampleResult } from '../playerAnims';
import { PlayerJoints } from '../playerModel';
import {
  SurfaceType,
  SwingingDoor,
  WorldBoxCollider,
  WorldSweeper,
} from '../types';

export type GroundHeightSampler = (x: number, z: number, refY: number) => number;
export type BaseGroundHeightSampler = (x: number, z: number) => number;
export type ActiveRagdollMode = 'CALM' | 'ACTIVE_STAND' | 'REACTION' | 'LIMP' | 'GET_UP';
export type LimpEntryStyle =
  | 'STANDARD'
  | 'WALL_SLAM'
  | 'DIVE_TACKLE'
  | 'LOW_TRIP'
  | 'UPPER_BONK'
  | 'SWEEPER_HIT';

export type StairRampVolume = NonNullable<WorldBoxCollider['stairRamp']>;

export const RAGDOLL_RECOVER_DURATION = 1.95;

export interface ActiveRagdollOptions {
  startCalm?: boolean;
  startMode?: ActiveRagdollMode;
  autoCalmWhenSettled?: boolean;
  autoGetUp?: boolean;
  returnToActiveStandAfterGetUp?: boolean;
  syncRootToWorldZero?: boolean;
  baseGroundSampler?: BaseGroundHeightSampler;
  doors?: SwingingDoor[];
  sweepers?: WorldSweeper[];
}

export interface RigidSegment {
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  preVel: THREE.Vector3;
  quat: THREE.Quaternion;
  prevQuat: THREE.Quaternion;
  angVel: THREE.Vector3;
  invMass: number;
  invInertia: number;
  radius: number;
  halfLen: number;
  touchedGround: boolean;
  touchedCollider: boolean;
  touchedSweeper: boolean;
}

export const SEG = {
  PELVIS: 0,
  SPINE: 1,
  CHEST: 2,
  NECK: 3,
  HEAD: 4,
  L_UPPER_ARM: 5,
  L_FORE_ARM: 6,
  L_HAND: 7,
  R_UPPER_ARM: 8,
  R_FORE_ARM: 9,
  R_HAND: 10,
  L_THIGH: 11,
  L_SHIN: 12,
  L_FOOT: 13,
  R_THIGH: 14,
  R_SHIN: 15,
  R_FOOT: 16,
} as const;

export const SEG_COUNT = 17;

export const BONE_DIM = {
  PELVIS_SPINE: 0.095,
  SPINE_CHEST: 0.22,
  PELVIS_CHEST: 0.315,
  SPINE_COM_Y: 0.11, // Spine rigid-body COM sits +0.11m above Spine bone (midway to Chest)
  CHEST_COM_Y: 0.11, // Chest rigid-body COM sits +0.11m above Chest bone
  CHEST_NECK: 0.264,
  NECK_HEAD: 0.088,
  NECK_COM_Y: 0.044, // Neck rigid-body COM sits +0.044m above Neck bone (midway to Head)
  HEAD_COM_Y: 0.107, // Skull COM sits +0.107m above Head bone
  PELVIS_TO_LUMBAR_Y: 0.095,
  SPINE_TO_LUMBAR_Y: -0.11,
  SPINE_TO_THORAX_Y: 0.11,
  CHEST_TO_THORAX_Y: -0.11,
  CHEST_TO_LOWER_NECK_Y: 0.154, // 0.264 - 0.11
  NECK_TO_LOWER_NECK_Y: -0.044,
  NECK_TO_UPPER_NECK_Y: 0.044, // 0.088 - 0.044
  HEAD_TO_UPPER_NECK_Y: -0.107,
  UPPER_ARM: 0.265,
  FORE_ARM: 0.245,
  HAND_LEN: 0.09,
  HAND_COM_Y: -0.045,
  THIGH: 0.415,
  SHIN: 0.395,
  FOOT_COM_Y: -0.032,
  FOOT_COM_Z: 0.055,
  SOLE_HEIGHT: 0.078,
} as const;

export const GRAVITY = 20.0;
export const MAX_LIN_SPEED = 55.0;
export const MAX_ANG_SPEED = 15.0;

export function normalizeAngleRad(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function shortestAngleDiffRad(from: number, to: number): number {
  return normalizeAngleRad(to - from);
}

export interface PlayerRagdollState {
  active: boolean;
  onGround: boolean;
  airTime: number;
  recoverTimer: number;
  recoverDuration: number;
  impactSpeed: number;
  startY: number;
  dirX: number;
  dirZ: number;
  damageArmed: boolean;
  impactDamageCooldown: number;
  impactFxCooldown: number;
  lastImpactFloorY: number;
  airborneSinceImpactTime: number;
  peakDownSpeed: number;
}

export interface PlayerRagdollStepCallbacks {
  getFloorHeightUnder: (x: number, z: number, currentY: number) => { y: number; surface: SurfaceType };
  onFallDamage: (impactSpeed: number, surface: SurfaceType) => void;
  onFloorImpact: (x: number, floorY: number, z: number, slapScale: number) => void;
  onRecovered: (
    pelvisX: number,
    floorY: number,
    pelvisZ: number,
    recoveredYaw: number,
    recoveryIk: RecoveryIkState
  ) => void;
  isWasted?: () => boolean;
}

export type PlayerRagdollStepResult = 'ACTIVE' | 'RECOVERED';

export interface RecoveryIkState {
  basePelvisY: number;
  pelvisIkDrop: number;
  lFootSurfaceY: number;
  rFootSurfaceY: number;
  lFootTargetY: number;
  rFootTargetY: number;
  lFootIkBlend: number;
  rFootIkBlend: number;
}

export interface RagdollInternalContext {
  readonly joints: PlayerJoints;
  readonly sampleGround: GroundHeightSampler;
  readonly baseGroundSampler?: BaseGroundHeightSampler;
  readonly colliders: WorldBoxCollider[];
  readonly stairRamps: StairRampVolume[];
  readonly doors: SwingingDoor[];
  readonly sweepers: WorldSweeper[];

  readonly bodies: RigidSegment[];
  readonly nearbyColliders: WorldBoxCollider[];

  readonly spawnX: number;
  readonly spawnZ: number;
  readonly spawnYaw: number;

  allowAutoGetUp: boolean;
  mode: ActiveRagdollMode;

  // Dynamic rig bone offsets (matches current muscle/fat physique 1:1)
  lHipOffX: number;
  lHipOffY: number;
  rHipOffX: number;
  rHipOffY: number;
  lShOffX: number;
  lShOffY: number;
  rShOffX: number;
  rShOffY: number;

  limpTimer: number;
  limpSettleTimer: number;
  limpAirTime: number;
  anyGroundTouched: boolean;
  impactStunTimer: number;
  postStunTimer: number;
  getUpTimer: number;
  readonly getUpDuration: number;
  getUpFinishedFlag: boolean;
  getUpSupine: boolean;
  getUpRollSide: 1 | -1;
  getUpAnchorX: number;
  getUpAnchorZ: number;
  getUpFloorY: number;
  getUpHeadroom: number;
  getUpLowRoof: boolean;
  getUpIkInitialized: boolean;
  getUpPelFloorY: number;
  getUpPelvisIkDrop: number;
  getUpBasePelvisY: number;
  getUpLFootSurfaceY: number;
  getUpRFootSurfaceY: number;
  getUpLFootTargetY: number;
  getUpRFootTargetY: number;
  getUpLFootIkBlend: number;
  getUpRFootIkBlend: number;
  currentYaw: number;
  impactPeakSpeed: number;
  airbornePeakSpeed: number;
  flailSeed: number;
  flailFreq: number;
  writhePose: number;
  stumbleCatchTimer: number;
  lastMaxSpdSq: number;
  lastGroundCheckY: number;
  returnToActiveStand: boolean;
  standAnchorX: number;
  standAnchorZ: number;
  activeStandClock: number;
  balanceStepPhase: number;
  standStaggerTimer: number;
  standBalanceDeficit: number;
  standSpinAccum: number;
  pinnedByPlayerTimer: number;
  pinCollapseCooldown: number;
  getUpBumpCooldown: number;
  sweeperHitCooldown: number;
  impactWhipTimer: number;
  impactWhipStyle: LimpEntryStyle;
  impactWhipDirX: number;
  impactWhipDirZ: number;
  impactWhipSweepX: number;
  impactWhipSweepZ: number;
  impactWhipHitH: number;

  readonly getUpStartPos: THREE.Vector3[];
  readonly getUpStartQuat: THREE.Quaternion[];
  readonly getUpTargetPos: THREE.Vector3[];
  readonly getUpTargetQuat: THREE.Quaternion[];

  // Pre-allocated zero-GC scratch math
  readonly _v1: THREE.Vector3;
  readonly _v2: THREE.Vector3;
  readonly _v3: THREE.Vector3;
  readonly _v4: THREE.Vector3;
  readonly _vWorkA: THREE.Vector3;
  readonly _vWorkB: THREE.Vector3;
  readonly _rA: THREE.Vector3;
  readonly _rB: THREE.Vector3;
  readonly _pA: THREE.Vector3;
  readonly _pB: THREE.Vector3;
  readonly _dp: THREE.Vector3;
  readonly _cA: THREE.Vector3;
  readonly _cB: THREE.Vector3;
  readonly _dTheta: THREE.Vector3;
  readonly _aX: THREE.Vector3;
  readonly _bX: THREE.Vector3;
  readonly _aDown: THREE.Vector3;
  readonly _bDown: THREE.Vector3;
  readonly _comPos: THREE.Vector3;
  readonly _comVel: THREE.Vector3;

  readonly _q1: THREE.Quaternion;
  readonly _q2: THREE.Quaternion;
  readonly _qRel: THREE.Quaternion;
  readonly _qTwist: THREE.Quaternion;
  readonly _qDelta: THREE.Quaternion;
  readonly _qId: THREE.Quaternion;
  readonly _qStepA: THREE.Quaternion;
  readonly _qWorkA: THREE.Quaternion;
  readonly _qWorkB: THREE.Quaternion;
  readonly _qWorkC: THREE.Quaternion;
  readonly _euler: THREE.Euler;

  readonly _vecPelvisToLumbar: THREE.Vector3;
  readonly _vecSpineToLumbar: THREE.Vector3;
  readonly _vecSpineToThorax: THREE.Vector3;
  readonly _vecChestToThorax: THREE.Vector3;
  readonly _vecChestToLowerNeck: THREE.Vector3;
  readonly _vecNeckToLowerNeck: THREE.Vector3;
  readonly _vecNeckToUpperNeck: THREE.Vector3;
  readonly _vecHeadToUpperNeck: THREE.Vector3;
  readonly _vecChestToLSh: THREE.Vector3;
  readonly _vecChestToRSh: THREE.Vector3;
  readonly _vecPelvisToLHip: THREE.Vector3;
  readonly _vecPelvisToRHip: THREE.Vector3;
  readonly _vecUpperArmTop: THREE.Vector3;
  readonly _vecUpperArmBot: THREE.Vector3;
  readonly _vecForeArmTop: THREE.Vector3;
  readonly _vecForeArmBot: THREE.Vector3;
  readonly _vecHandTop: THREE.Vector3;
  readonly _vecThighTop: THREE.Vector3;
  readonly _vecThighBot: THREE.Vector3;
  readonly _vecShinTop: THREE.Vector3;
  readonly _vecShinBot: THREE.Vector3;
  readonly _vecFootTop: THREE.Vector3;

  readonly _axisUp: THREE.Vector3;
  readonly _axisDown: THREE.Vector3;
  readonly _axisX: THREE.Vector3;

  readonly _ptZero: THREE.Vector3;
  readonly _ptChestTop: THREE.Vector3;
  readonly _ptChestBot: THREE.Vector3;
  readonly _ptChestLeft: THREE.Vector3;
  readonly _ptChestRight: THREE.Vector3;
  readonly _ptSpineTop: THREE.Vector3;
  readonly _ptPelvisBack: THREE.Vector3;
  readonly _ptPelvisFront: THREE.Vector3;
  readonly _ptHeadCrown: THREE.Vector3;
  readonly _ptHeadChin: THREE.Vector3;
  readonly _ptUpperArmMid: THREE.Vector3;
  readonly _ptForeArmMid: THREE.Vector3;
  readonly _ptHandTip: THREE.Vector3;
  readonly _ptThighMid: THREE.Vector3;
  readonly _ptShinMid: THREE.Vector3;
  readonly _ptFootHeel: THREE.Vector3;
  readonly _ptFootToe: THREE.Vector3;
  readonly _floorNormalTmp: { ny: number; nz: number };

  // Scratch buffers for GET_UP Two-Bone Foot IK
  readonly _ikFwdVec: THREE.Vector3;
  readonly _ikSideVec: THREE.Vector3;
  readonly _ikLFootTarget: THREE.Vector3;
  readonly _ikRFootTarget: THREE.Vector3;
  readonly _ikLHipWorld: THREE.Vector3;
  readonly _ikRHipWorld: THREE.Vector3;
  readonly _ikLAnkleWorld: THREE.Vector3;
  readonly _ikRAnkleWorld: THREE.Vector3;
  readonly _ikFootprintL: FootprintSampleResult;
  readonly _ikFootprintR: FootprintSampleResult;
  readonly _ikPelInvQ: THREE.Quaternion;
  readonly _ikHipLocalQ: THREE.Quaternion;
  readonly _ikFkHipLocalQ: THREE.Quaternion;
  readonly _ikShinLocalQ: THREE.Quaternion;
  readonly _ikFootDesiredQ: THREE.Quaternion;
  readonly _ikFkAnkleLocalQ: THREE.Quaternion;
  readonly _ikRootYawQ: THREE.Quaternion;
  readonly _ikFootEuler: THREE.Euler;
}

export function createRagdollContext(
  joints: PlayerJoints,
  spawnX: number,
  spawnZ: number,
  spawnYaw: number,
  sampleGround: GroundHeightSampler,
  colliders: WorldBoxCollider[],
  options?: ActiveRagdollOptions
): RagdollInternalContext {
  const bodies: RigidSegment[] = [];
  const getUpStartPos: THREE.Vector3[] = [];
  const getUpStartQuat: THREE.Quaternion[] = [];
  const getUpTargetPos: THREE.Vector3[] = [];
  const getUpTargetQuat: THREE.Quaternion[] = [];

  const stairRamps: StairRampVolume[] = [];
  for (let i = 0; i < colliders.length; i++) {
    const r = colliders[i].stairRamp;
    if (r) stairRamps.push(r);
  }

  // Full 17-part human mass distribution (total ~79.5 kg) & realistic rotational inertias
  const defs: Array<[number, number, number, number]> = [
    [13.5, 0.23, 0.115, 0.095], // PELVIS
    [9.5, 0.14, 0.122, 0.10], // SPINE
    [15.5, 0.30, 0.138, 0.12], // CHEST
    [1.8, 0.015, 0.056, BONE_DIM.NECK_COM_Y], // NECK
    [4.6, 0.048, 0.098, 0.08], // HEAD
    [2.5, 0.030, 0.052, BONE_DIM.UPPER_ARM * 0.5], // L_UPPER_ARM
    [1.5, 0.018, 0.044, BONE_DIM.FORE_ARM * 0.5], // L_FORE_ARM
    [0.65, 0.0045, 0.038, BONE_DIM.HAND_LEN * 0.5], // L_HAND
    [2.5, 0.030, 0.052, BONE_DIM.UPPER_ARM * 0.5], // R_UPPER_ARM
    [1.5, 0.018, 0.044, BONE_DIM.FORE_ARM * 0.5], // R_FORE_ARM
    [0.65, 0.0045, 0.038, BONE_DIM.HAND_LEN * 0.5], // R_HAND
    [8.4, 0.155, 0.072, BONE_DIM.THIGH * 0.5], // L_THIGH
    [3.9, 0.074, 0.056, BONE_DIM.SHIN * 0.5], // L_SHIN
    [1.15, 0.012, 0.048, 0.095], // L_FOOT
    [8.4, 0.155, 0.072, BONE_DIM.THIGH * 0.5], // R_THIGH
    [3.9, 0.074, 0.056, BONE_DIM.SHIN * 0.5], // R_SHIN
    [1.15, 0.012, 0.048, 0.095], // R_FOOT
  ];

  for (let i = 0; i < SEG_COUNT; i++) {
    const [mass, inertia, radius, halfLen] = defs[i];
    bodies.push({
      pos: new THREE.Vector3(spawnX, 0.94, spawnZ),
      prevPos: new THREE.Vector3(spawnX, 0.94, spawnZ),
      vel: new THREE.Vector3(),
      preVel: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      prevQuat: new THREE.Quaternion(),
      angVel: new THREE.Vector3(),
      invMass: 1 / mass,
      invInertia: 1 / inertia,
      radius,
      halfLen,
      touchedGround: false,
      touchedCollider: false,
      touchedSweeper: false,
    });
    getUpStartPos.push(new THREE.Vector3());
    getUpStartQuat.push(new THREE.Quaternion());
    getUpTargetPos.push(new THREE.Vector3());
    getUpTargetQuat.push(new THREE.Quaternion());
  }

  return {
    joints,
    sampleGround,
    baseGroundSampler: options?.baseGroundSampler,
    colliders,
    stairRamps,
    doors: options?.doors ?? [],
    sweepers: options?.sweepers ?? [],
    bodies,
    nearbyColliders: [],
    spawnX,
    spawnZ,
    spawnYaw,
    allowAutoGetUp: options?.autoGetUp ?? true,
    mode: 'CALM',

    lHipOffX: 0.096,
    lHipOffY: -0.055,
    rHipOffX: -0.096,
    rHipOffY: -0.055,
    lShOffX: 0.205,
    lShOffY: 0.21,
    rShOffX: -0.205,
    rShOffY: 0.21,

    limpTimer: 0,
    limpSettleTimer: 0,
    limpAirTime: 0,
    anyGroundTouched: false,
    impactStunTimer: 0,
    postStunTimer: 0,
    getUpTimer: 0,
    getUpDuration: 1.38,
    getUpFinishedFlag: false,
    getUpSupine: true,
    getUpRollSide: 1,
    getUpAnchorX: 0,
    getUpAnchorZ: 0,
    getUpFloorY: 0.022,
    getUpHeadroom: Infinity,
    getUpLowRoof: false,
    getUpIkInitialized: false,
    getUpPelFloorY: 0.022,
    getUpPelvisIkDrop: 0,
    getUpBasePelvisY: 0,
    getUpLFootSurfaceY: 0.022,
    getUpRFootSurfaceY: 0.022,
    getUpLFootTargetY: 0.104,
    getUpRFootTargetY: 0.104,
    getUpLFootIkBlend: 0,
    getUpRFootIkBlend: 0,
    currentYaw: spawnYaw,
    impactPeakSpeed: 0,
    airbornePeakSpeed: 0,
    flailSeed: 0,
    flailFreq: 8.8,
    writhePose: 0.5,
    stumbleCatchTimer: 0,
    lastMaxSpdSq: 0,
    lastGroundCheckY: 0.022,
    returnToActiveStand:
      options?.returnToActiveStandAfterGetUp ?? options?.startMode === 'ACTIVE_STAND',
    standAnchorX: spawnX,
    standAnchorZ: spawnZ,
    activeStandClock: 0,
    balanceStepPhase: 0,
    standStaggerTimer: 0,
    standBalanceDeficit: 0,
    standSpinAccum: 0,
    pinnedByPlayerTimer: 0,
    pinCollapseCooldown: 0,
    getUpBumpCooldown: 0,
    sweeperHitCooldown: 0,
    impactWhipTimer: 0,
    impactWhipStyle: 'STANDARD',
    impactWhipDirX: 0,
    impactWhipDirZ: 1,
    impactWhipSweepX: 0,
    impactWhipSweepZ: 0,
    impactWhipHitH: 0.9,

    getUpStartPos,
    getUpStartQuat,
    getUpTargetPos,
    getUpTargetQuat,

    _v1: new THREE.Vector3(),
    _v2: new THREE.Vector3(),
    _v3: new THREE.Vector3(),
    _v4: new THREE.Vector3(),
    _vWorkA: new THREE.Vector3(),
    _vWorkB: new THREE.Vector3(),
    _rA: new THREE.Vector3(),
    _rB: new THREE.Vector3(),
    _pA: new THREE.Vector3(),
    _pB: new THREE.Vector3(),
    _dp: new THREE.Vector3(),
    _cA: new THREE.Vector3(),
    _cB: new THREE.Vector3(),
    _dTheta: new THREE.Vector3(),
    _aX: new THREE.Vector3(),
    _bX: new THREE.Vector3(),
    _aDown: new THREE.Vector3(),
    _bDown: new THREE.Vector3(),
    _comPos: new THREE.Vector3(),
    _comVel: new THREE.Vector3(),

    _q1: new THREE.Quaternion(),
    _q2: new THREE.Quaternion(),
    _qRel: new THREE.Quaternion(),
    _qTwist: new THREE.Quaternion(),
    _qDelta: new THREE.Quaternion(),
    _qId: new THREE.Quaternion(),
    _qStepA: new THREE.Quaternion(),
    _qWorkA: new THREE.Quaternion(),
    _qWorkB: new THREE.Quaternion(),
    _qWorkC: new THREE.Quaternion(),
    _euler: new THREE.Euler(0, 0, 0, 'XYZ'),

    _vecPelvisToLumbar: new THREE.Vector3(0, BONE_DIM.PELVIS_TO_LUMBAR_Y, 0),
    _vecSpineToLumbar: new THREE.Vector3(0, BONE_DIM.SPINE_TO_LUMBAR_Y, 0),
    _vecSpineToThorax: new THREE.Vector3(0, BONE_DIM.SPINE_TO_THORAX_Y, 0),
    _vecChestToThorax: new THREE.Vector3(0, BONE_DIM.CHEST_TO_THORAX_Y, 0),
    _vecChestToLowerNeck: new THREE.Vector3(0, BONE_DIM.CHEST_TO_LOWER_NECK_Y, 0),
    _vecNeckToLowerNeck: new THREE.Vector3(0, BONE_DIM.NECK_TO_LOWER_NECK_Y, 0),
    _vecNeckToUpperNeck: new THREE.Vector3(0, BONE_DIM.NECK_TO_UPPER_NECK_Y, 0),
    _vecHeadToUpperNeck: new THREE.Vector3(0, BONE_DIM.HEAD_TO_UPPER_NECK_Y, 0),
    _vecChestToLSh: new THREE.Vector3(),
    _vecChestToRSh: new THREE.Vector3(),
    _vecPelvisToLHip: new THREE.Vector3(),
    _vecPelvisToRHip: new THREE.Vector3(),
    _vecUpperArmTop: new THREE.Vector3(0, BONE_DIM.UPPER_ARM * 0.5, 0),
    _vecUpperArmBot: new THREE.Vector3(0, -BONE_DIM.UPPER_ARM * 0.5, 0),
    _vecForeArmTop: new THREE.Vector3(0, BONE_DIM.FORE_ARM * 0.5, 0),
    _vecForeArmBot: new THREE.Vector3(0, -BONE_DIM.FORE_ARM * 0.5, 0),
    _vecHandTop: new THREE.Vector3(0, -BONE_DIM.HAND_COM_Y, 0),
    _vecThighTop: new THREE.Vector3(0, BONE_DIM.THIGH * 0.5, 0),
    _vecThighBot: new THREE.Vector3(0, -BONE_DIM.THIGH * 0.5, 0),
    _vecShinTop: new THREE.Vector3(0, BONE_DIM.SHIN * 0.5, 0),
    _vecShinBot: new THREE.Vector3(0, -BONE_DIM.SHIN * 0.5, 0),
    _vecFootTop: new THREE.Vector3(0, -BONE_DIM.FOOT_COM_Y, -BONE_DIM.FOOT_COM_Z),

    _axisUp: new THREE.Vector3(0, 1, 0),
    _axisDown: new THREE.Vector3(0, -1, 0),
    _axisX: new THREE.Vector3(1, 0, 0),

    _ptZero: new THREE.Vector3(0, 0, 0),
    _ptChestTop: new THREE.Vector3(0, 0.12, 0),
    _ptChestBot: new THREE.Vector3(0, -0.10, 0),
    _ptChestLeft: new THREE.Vector3(0.11, 0.04, 0),
    _ptChestRight: new THREE.Vector3(-0.11, 0.04, 0),
    _ptSpineTop: new THREE.Vector3(0, 0.08, 0),
    _ptPelvisBack: new THREE.Vector3(0, 0.02, -0.055),
    _ptPelvisFront: new THREE.Vector3(0, 0.02, 0.055),
    _ptHeadCrown: new THREE.Vector3(0, 0.08, 0),
    _ptHeadChin: new THREE.Vector3(0, -0.06, 0.045),
    _ptUpperArmMid: new THREE.Vector3(0, -BONE_DIM.UPPER_ARM * 0.25, 0),
    _ptForeArmMid: new THREE.Vector3(0, -BONE_DIM.FORE_ARM * 0.25, 0),
    _ptHandTip: new THREE.Vector3(0, -0.042, 0),
    _ptThighMid: new THREE.Vector3(0, -BONE_DIM.THIGH * 0.25, 0),
    _ptShinMid: new THREE.Vector3(0, -BONE_DIM.SHIN * 0.25, 0),
    _ptFootHeel: new THREE.Vector3(0, -0.008, -BONE_DIM.FOOT_COM_Z),
    _ptFootToe: new THREE.Vector3(0, -0.008, 0.105),
    _floorNormalTmp: { ny: 1, nz: 0 },

    _ikFwdVec: new THREE.Vector3(),
    _ikSideVec: new THREE.Vector3(),
    _ikLFootTarget: new THREE.Vector3(),
    _ikRFootTarget: new THREE.Vector3(),
    _ikLHipWorld: new THREE.Vector3(),
    _ikRHipWorld: new THREE.Vector3(),
    _ikLAnkleWorld: new THREE.Vector3(),
    _ikRAnkleWorld: new THREE.Vector3(),
    _ikFootprintL: { surfaceY: 0, hardFloorY: 0, nudgeFwd: 0 },
    _ikFootprintR: { surfaceY: 0, hardFloorY: 0, nudgeFwd: 0 },
    _ikPelInvQ: new THREE.Quaternion(),
    _ikHipLocalQ: new THREE.Quaternion(),
    _ikFkHipLocalQ: new THREE.Quaternion(),
    _ikShinLocalQ: new THREE.Quaternion(),
    _ikFootDesiredQ: new THREE.Quaternion(),
    _ikFkAnkleLocalQ: new THREE.Quaternion(),
    _ikRootYawQ: new THREE.Quaternion(),
    _ikFootEuler: new THREE.Euler(0, 0, 0, 'YXZ'),
  };
}
