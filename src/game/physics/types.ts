import {
  FightingDummy,
  LadderVolume,
  SurfaceType,
  SwingingDoor,
  WorldBoxCollider,
  WorldSweeper,
} from '../types';

export const PHYSICS_CONSTANTS = {
  PLAYER_RADIUS: 0.26,
  SUPPORT_RADIUS: 0.14,
  STAND_HEIGHT: 1.8,
  CROUCH_HEIGHT: 0.95,
  STEP_UP_MAX_GROUNDED: 0.33,
  STEP_DOWN_MAX_GROUNDED: 0.34,
  STEP_UP_MAX_AIR: 0.02,
  FALL_SAFE_SPEED: 10.5,
  // Exact gta-reversed gravity & tuned athletic jump impulse (airtime = 2 * 6.5 / 20 = 0.65s -> exact meter set distances)
  GRAVITY: 20.0, // CPhysical::ApplyGravity: 0.008f * 50 * 50 = 20.0 m/s^2
  TERMINAL_FALL_SPEED: -55.0,
  JUMP_FORCE_BASE: 6.5, // 1.056m apex height, 0.65s flat airtime for deterministic 2.0m / 3.5m / 5.0m / 6.0m jumps
  MOVE_BLEND_RAMP_RATE: 0.07 * 50.0, // CTaskSimplePlayerOnFoot: CTimer::GetTimeStep() * 0.07f = 3.5 / sec
  PLAYER_SPRINT_THRESHOLD: 5.0, // PLAYER_SPRINT_SET[SPRINT_GROUND]
} as const;

export interface PhysicsWorldData {
  colliders: WorldBoxCollider[];
  doors: SwingingDoor[];
  dummies: FightingDummy[];
  ladders?: LadderVolume[];
  sweepers?: WorldSweeper[];
  getBaseSurfaceAt: (x: number, z: number) => SurfaceType;
}

export interface SweeperHitResult {
  dirX: number;
  dirZ: number;
  velX: number;
  velY: number;
  velZ: number;
  preVelX: number;
  preVelY: number;
  preVelZ: number;
  sweepVelX: number;
  sweepVelY: number;
  sweepVelZ: number;
  hitHeight: number;
  contactX: number;
  contactY: number;
  contactZ: number;
  strength: number;
}

export interface WallBlockInfo {
  blockedHeadOn: boolean;
  hasContact: boolean;
  nx: number;
  nz: number;
  maxBoxY: number;
  minBoxY: number;
}

export interface WallCollisionHit {
  hit: boolean;
  nx: number;
  nz: number;
  inwardSpeed: number;
  dirDot: number;
  maxBoxY: number;
  minBoxY: number;
  wallSlamKind?: 'WALL_SLAM' | 'UPPER_BONK' | 'LOW_TRIP';
}

export interface WallSlamHit {
  nx: number;
  nz: number;
  inwardSpeed: number;
  kind?: 'WALL_SLAM' | 'UPPER_BONK' | 'LOW_TRIP';
}

export interface AirBangHit {
  hit: boolean;
  kind: 'wall' | 'ceiling' | 'door' | 'dummy';
  dummyKind?: 'post' | 'human';
  doorBlocked?: boolean;
  isThinObstacle?: boolean;
  obstacleRelTop?: number;
  obstacleRelBot?: number;
  nx: number;
  ny: number;
  nz: number;
  inwardSpeed: number;
  preVx: number;
  preVy: number;
  preVz: number;
  contactX: number;
  contactY: number;
  contactZ: number;
}

export interface KickObstacleHit {
  hit: boolean;
  t: number;
  pointX: number;
  pointY: number;
  pointZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  surface: SurfaceType | 'door';
  door?: SwingingDoor;
  doorProj?: number;
  doorNormSign?: number;
}

export interface CameraObstacleHit {
  hit: boolean;
  t: number;
  pointX: number;
  pointY: number;
  pointZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  isGround: boolean;
}

export interface DoorCollisionOptions {
  allowPush?: boolean;
  allowHandPush?: boolean;
  allowBarge?: boolean;
  grounded: boolean;
  activeLadder: boolean;
  climbActive: boolean;
  ragdollActive: boolean;
  wallSlamActive: boolean;
  crouching: boolean;
  doorBargeCooldown: number;
  sprintMeter: number;
  airBangEligible?: boolean;
  rollJumpActive?: boolean;
}

export interface DoorBargeEvent {
  side: 1 | -1;
  strength: number;
  contactX: number;
  contactY: number;
  contactZ: number;
  nextSprintMeter: number;
}

export interface HorizontalVelocityParams {
  grounded: boolean;
  blockedAgainstWall: boolean;
  hasMoveInput: boolean;
  decelerating?: boolean;
  strikeCommitted?: boolean;
  desiredDirX: number;
  desiredDirZ: number;
  targetSpeed: number;
  currentHorizSpeed: number;
  punchLungeVelX: number;
  punchLungeVelZ: number;
}

export interface CharacterSweepParams {
  wasGrounded: boolean;
  crouching: boolean;
  rollActive?: boolean;
  rollJumpActive?: boolean;
  jumpLaunchPending: boolean;
  currentRotation: number;
  activeLadder: boolean;
  climbActive: boolean;
  ragdollActive: boolean;
  wallSlamActive: boolean;
  doorBargeCooldown: number;
  sprintMeter: number;
  preImpactSprintMeter: number;
  jumpedIntoAir?: boolean;
  airborneTime?: number;
  climbRejectedForRagdoll?: boolean;
  airKickActive?: boolean;
}

export interface CharacterSweepResult {
  wallSlamHit: { nx: number; nz: number; inwardSpeed: number; kind?: 'WALL_SLAM' | 'UPPER_BONK' | 'LOW_TRIP' } | null;
  airBangHit: AirBangHit | null;
  doorBargeEvent: DoorBargeEvent | null;
  floor: { y: number; surface: SurfaceType };
  supported: boolean;
  prevVelY: number;
  preStepX: number;
  preStepY: number;
  preStepZ: number;
}

export function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function shortestAngleDiff(from: number, to: number): number {
  return normalizeAngle(to - from);
}
