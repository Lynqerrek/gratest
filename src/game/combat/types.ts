import * as THREE from 'three';
import {
  FightingDummy,
  HitBodyPart,
  HitBodyPartPoints,
  PunchStrikeType,
} from '../types';

export const HIT_BODY_PARTS: readonly HitBodyPart[] = [
  'HEAD',
  'CHEST',
  'STOMACH',
  'L_ARM',
  'R_ARM',
  'L_LEG',
  'R_LEG',
];

export function createHitBodyPartPoints(): HitBodyPartPoints {
  return {
    HEAD: new THREE.Vector3(),
    CHEST: new THREE.Vector3(),
    STOMACH: new THREE.Vector3(),
    L_ARM: new THREE.Vector3(),
    R_ARM: new THREE.Vector3(),
    L_LEG: new THREE.Vector3(),
    R_LEG: new THREE.Vector3(),
  };
}

export const PUNCH_BODY_DAMAGE_TABLE: Record<PunchStrikeType, Record<HitBodyPart, number>> = {
  JAB: { HEAD: 9, CHEST: 8, STOMACH: 7, L_ARM: 5, R_ARM: 5, L_LEG: 5, R_LEG: 5 },
  RIGHT_CROSS: { HEAD: 16, CHEST: 16, STOMACH: 14, L_ARM: 9, R_ARM: 9, L_LEG: 9, R_LEG: 9 },
  RIGHT_BODY_CROSS: { HEAD: 12, CHEST: 16, STOMACH: 19, L_ARM: 9, R_ARM: 9, L_LEG: 9, R_LEG: 9 },
  LEFT_HOOK: { HEAD: 18, CHEST: 12, STOMACH: 10, L_ARM: 9, R_ARM: 10, L_LEG: 9, R_LEG: 9 },
  RIGHT_HOOK: { HEAD: 20, CHEST: 13, STOMACH: 11, L_ARM: 10, R_ARM: 9, L_LEG: 10, R_LEG: 10 },
  LEFT_BODY_HOOK: { HEAD: 10, CHEST: 12, STOMACH: 20, L_ARM: 8, R_ARM: 9, L_LEG: 10, R_LEG: 10 },
  RIGHT_BODY_HOOK: { HEAD: 11, CHEST: 13, STOMACH: 21, L_ARM: 9, R_ARM: 8, L_LEG: 11, R_LEG: 11 },
  LEFT_SHOVEL_HOOK: { HEAD: 18, CHEST: 15, STOMACH: 22, L_ARM: 9, R_ARM: 10, L_LEG: 10, R_LEG: 10 },
  LEFT_UPPERCUT: { HEAD: 20, CHEST: 12, STOMACH: 16, L_ARM: 8, R_ARM: 8, L_LEG: 8, R_LEG: 8 },
  RIGHT_UPPERCUT: { HEAD: 22, CHEST: 14, STOMACH: 17, L_ARM: 9, R_ARM: 9, L_LEG: 9, R_LEG: 9 },
  LEFT_OVERHAND: { HEAD: 23, CHEST: 15, STOMACH: 11, L_ARM: 11, R_ARM: 12, L_LEG: 10, R_LEG: 10 },
  RIGHT_OVERHAND: { HEAD: 25, CHEST: 16, STOMACH: 12, L_ARM: 12, R_ARM: 11, L_LEG: 11, R_LEG: 11 },
  LEFT_DOWN_BACKFIST: { HEAD: 22, CHEST: 18, STOMACH: 20, L_ARM: 13, R_ARM: 13, L_LEG: 14, R_LEG: 14 },
  RIGHT_DOWN_BACKFIST: { HEAD: 24, CHEST: 20, STOMACH: 21, L_ARM: 14, R_ARM: 14, L_LEG: 15, R_LEG: 15 },
  LEFT_ELBOW: { HEAD: 19, CHEST: 14, STOMACH: 13, L_ARM: 11, R_ARM: 11, L_LEG: 9, R_LEG: 9 },
  RIGHT_ELBOW: { HEAD: 21, CHEST: 16, STOMACH: 14, L_ARM: 12, R_ARM: 12, L_LEG: 10, R_LEG: 10 },
  FRONT_PUSH_KICK: { HEAD: 20, CHEST: 24, STOMACH: 26, L_ARM: 14, R_ARM: 14, L_LEG: 16, R_LEG: 16 },
  LEFT_FRONT_PUSH_KICK: { HEAD: 19, CHEST: 23, STOMACH: 25, L_ARM: 13, R_ARM: 13, L_LEG: 15, R_LEG: 15 },
  ROUNDHOUSE_KICK: { HEAD: 34, CHEST: 27, STOMACH: 29, L_ARM: 18, R_ARM: 18, L_LEG: 22, R_LEG: 22 },
  LEFT_ROUNDHOUSE_KICK: { HEAD: 32, CHEST: 25, STOMACH: 27, L_ARM: 17, R_ARM: 17, L_LEG: 21, R_LEG: 21 },
  LOW_LEG_KICK: { HEAD: 12, CHEST: 15, STOMACH: 17, L_ARM: 11, R_ARM: 11, L_LEG: 28, R_LEG: 28 },
  LEFT_LOW_LEG_KICK: { HEAD: 12, CHEST: 14, STOMACH: 16, L_ARM: 11, R_ARM: 11, L_LEG: 27, R_LEG: 27 },
  CLINCH_KNEE: { HEAD: 27, CHEST: 24, STOMACH: 32, L_ARM: 14, R_ARM: 14, L_LEG: 16, R_LEG: 16 },
  LEFT_CLINCH_KNEE: { HEAD: 26, CHEST: 23, STOMACH: 30, L_ARM: 14, R_ARM: 14, L_LEG: 15, R_LEG: 15 },
  STOMP: { HEAD: 31, CHEST: 27, STOMACH: 29, L_ARM: 17, R_ARM: 17, L_LEG: 23, R_LEG: 23 },
  LEFT_STOMP: { HEAD: 30, CHEST: 26, STOMACH: 28, L_ARM: 16, R_ARM: 16, L_LEG: 22, R_LEG: 22 },
};

// Distance gates measured on horizontal capsule-to-capsule edgeGap (m)
export const STRIKE_RANGE_GATES: Record<PunchStrikeType, { minGap: number; maxGap: number }> = {
  LEFT_ELBOW: { minGap: 0.0, maxGap: 0.62 },
  RIGHT_ELBOW: { minGap: 0.0, maxGap: 0.62 },
  CLINCH_KNEE: { minGap: 0.0, maxGap: 0.88 },
  LEFT_CLINCH_KNEE: { minGap: 0.0, maxGap: 0.88 },
  LEFT_UPPERCUT: { minGap: 0.0, maxGap: 0.88 },
  RIGHT_UPPERCUT: { minGap: 0.0, maxGap: 0.88 },
  LEFT_BODY_HOOK: { minGap: 0.0, maxGap: 1.06 },
  RIGHT_BODY_HOOK: { minGap: 0.0, maxGap: 1.06 },
  LEFT_SHOVEL_HOOK: { minGap: 0.0, maxGap: 1.08 },
  LEFT_HOOK: { minGap: 0.06, maxGap: 1.24 },
  RIGHT_HOOK: { minGap: 0.06, maxGap: 1.24 },
  LOW_LEG_KICK: { minGap: 0.06, maxGap: 1.72 },
  LEFT_LOW_LEG_KICK: { minGap: 0.06, maxGap: 1.72 },
  JAB: { minGap: 0.16, maxGap: 1.72 },
  RIGHT_BODY_CROSS: { minGap: 0.18, maxGap: 1.76 },
  RIGHT_CROSS: { minGap: 0.18, maxGap: 1.78 },
  LEFT_OVERHAND: { minGap: 0.28, maxGap: 1.84 },
  RIGHT_OVERHAND: { minGap: 0.28, maxGap: 1.84 },
  FRONT_PUSH_KICK: { minGap: 0.14, maxGap: 1.92 },
  LEFT_FRONT_PUSH_KICK: { minGap: 0.14, maxGap: 1.92 },
  ROUNDHOUSE_KICK: { minGap: 0.22, maxGap: 1.94 },
  LEFT_ROUNDHOUSE_KICK: { minGap: 0.22, maxGap: 1.94 },
  STOMP: { minGap: 0.0, maxGap: 1.80 },
  LEFT_STOMP: { minGap: 0.0, maxGap: 1.80 },
  RIGHT_DOWN_BACKFIST: { minGap: 0.0, maxGap: 1.80 },
  LEFT_DOWN_BACKFIST: { minGap: 0.0, maxGap: 1.80 },
};

export interface CombatModeCheckContext {
  grounded: boolean;
  rollJumpActive: boolean;
  jumpLaunchPending: boolean;
  activeLadder: boolean;
  climbActive: boolean;
  ragdollActive: boolean;
  wallSlamActive: boolean;
  landHardActive: boolean;
  doorBargeActive: boolean;
  wasted: boolean;
}

export interface CombatContext extends CombatModeCheckContext {
  pos: THREE.Vector3;
  currentRotation: number;
  setRotation: (nextYaw: number) => void;
  crouching: boolean;
  stamina: number;
  exhaustedTimer: number;
  muscle: number;
  infiniteStamina: boolean;
  hasActiveMoveInput: boolean;
  lastMoveFwd: number;
  lastMoveLeft: number;
  camYaw: number;
  camPitch: number;
  camCurrentPos: THREE.Vector3;
  camCurrentLook: THREE.Vector3;
  leftHandJoint: THREE.Object3D;
  rightHandJoint: THREE.Object3D;
  leftElbowJoint: THREE.Object3D;
  rightElbowJoint: THREE.Object3D;
  leftFootJoint: THREE.Object3D;
  rightFootJoint: THREE.Object3D;
  leftKneeJoint: THREE.Object3D;
  rightKneeJoint: THREE.Object3D;
  onSpendStamina: (amount: number) => void;
  onClearIdleQuirk: () => void;
  onSpawnImpactFx: (x: number, y: number, z: number, strength: number) => void;
  onCameraImpactVel: (delta: number) => void;
}

/**
 * Mutable combat runtime state shared across all combat subsystems.
 */
export interface CombatRuntimeState {
  attackModeHeld: boolean;
  attackModeActive: boolean;
  punchTimer: number;
  punchDuration: number;
  punchType: PunchStrikeType;
  punchQueued: boolean;
  punchQueuedKind: 'punch' | 'kick';
  punchHitApplied: boolean;
  punchComboWindowTimer: number;
  punchComboStep: number;
  punchOpenerCycle: number;
  kickOpenerCycle: number;
  punchLungeVelX: number;
  punchLungeVelZ: number;
  combatStrikeId: number;
  combatStanceSign: 1 | -1;
  punchesInCurrentStance: number;
  combatImpactSeq: number;
  combatImpactSide: 1 | -1;
  combatImpactDirWorld: THREE.Vector3;
  combatImpactStrength: number;
  lockedTargetDummy: FightingDummy | null;
  lockedTargetPart: HitBodyPart;
  lockedTargetWorld: THREE.Vector3;
  lockedTargetHeadWorld: THREE.Vector3;
  lockedTargetChestWorld: THREE.Vector3;
  lockedTargetParts: HitBodyPartPoints;
  combatTargetLower: boolean;
  punchHitStopTimer: number;
  punchStaminaDelay: number;
  camFovKick: number;
  camPunchRoll: number;
  camPunchRollVel: number;
  combatComboCount: number;
  combatComboDamage: number;
  combatComboResetTimer: number;
  lastStrikeLandedType: PunchStrikeType | null;
  lastStrikeLandedPart: HitBodyPart | null;
  lastStrikeLandedDamage: number;
}

export function canEnterCombatMode(ctx: CombatModeCheckContext): boolean {
  return (
    ctx.grounded &&
    !ctx.jumpLaunchPending &&
    !ctx.activeLadder &&
    !ctx.climbActive &&
    !ctx.ragdollActive &&
    !ctx.wallSlamActive &&
    !ctx.landHardActive &&
    !ctx.doorBargeActive &&
    !ctx.wasted
  );
}

export function canPerformAirKick(ctx: CombatModeCheckContext): boolean {
  return (
    !ctx.grounded &&
    !ctx.rollJumpActive &&
    !ctx.jumpLaunchPending &&
    !ctx.activeLadder &&
    !ctx.climbActive &&
    !ctx.ragdollActive &&
    !ctx.wallSlamActive &&
    !ctx.landHardActive &&
    !ctx.doorBargeActive &&
    !ctx.wasted
  );
}
