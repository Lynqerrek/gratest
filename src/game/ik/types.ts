import * as THREE from 'three';

export const UPPER_ARM_LEN = 0.265;
export const FOREARM_GRIP_LEN = 0.275;
export const THIGH_LEN = 0.415;
export const SHIN_LEN = 0.395;
export const FOOT_SOLE_HEIGHT = 0.078;

export interface FootprintSampleResult {
  surfaceY: number;
  hardFloorY: number;
  nudgeFwd: number;
  supported?: boolean;
  rawFloorY?: number;
}

export interface CombatFrameContext {
  activeStrikeP: number;
  hasActiveStrike: boolean;
  isFrontPushKick: boolean;
  isRoundhouseKick: boolean;
  isLowLegKick: boolean;
  isClinchKnee: boolean;
  isStomp: boolean;
  isLegStrike: boolean;
  kickIsLeft: boolean;
  isAirborneKickState: boolean;
  canCombatOverlay: boolean;
  guardW: number;
  kickTargetLowness: number;
}

export interface KickLegIkOverrides {
  lPitchFinal: number;
  lYawFinal: number;
  lLevelFinal: number;
  lBlendFinal: number;
  lClampHip: boolean;
  lPoleLocalOverride: THREE.Vector3 | null;
  lFootShinBlend: number;
  lFootShinPitch: number;
  rPitchFinal: number;
  rYawFinal: number;
  rLevelFinal: number;
  rBlendFinal: number;
  rClampHip: boolean;
  rPoleLocalOverride: THREE.Vector3 | null;
  rFootShinBlend: number;
  rFootShinPitch: number;
}

export interface DoorReachFrameContext {
  canReachDoor: boolean;
  doorReachActive: boolean;
}

// Zero-GC shared scratch objects across IK & animation subsystems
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
