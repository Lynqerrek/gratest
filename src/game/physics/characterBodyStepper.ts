import * as THREE from 'three';
import { SurfaceType } from '../types';
import { CollisionResolver } from './collisionResolver';
import { DoorPhysicsSolver } from './doorPhysics';
import { DummyAndSweeperPhysics } from './dummyAndSweeperPhysics';
import {
  AirBangHit,
  CharacterSweepParams,
  CharacterSweepResult,
  DoorBargeEvent,
  DoorCollisionOptions,
  HorizontalVelocityParams,
  PHYSICS_CONSTANTS,
  PhysicsWorldData,
  WallSlamHit,
} from './types';
import { WorldQuerySolver } from './worldQueries';

/**
 * Handles character rigid-body velocity integration, sub-stepped wall-slam motion,
 * and sub-stepped floor/ceiling/wall/door/dummy sweep resolution.
 */
export class CharacterBodyStepper {
  private readonly queries: WorldQuerySolver;
  private readonly collisions: CollisionResolver;
  private readonly doors: DoorPhysicsSolver;
  private readonly dummiesAndSweepers: DummyAndSweeperPhysics;

  private readonly doorOptsTmp: DoorCollisionOptions = {
    allowPush: true,
    allowHandPush: true,
    allowBarge: false,
    grounded: true,
    activeLadder: false,
    climbActive: false,
    ragdollActive: false,
    wallSlamActive: false,
    crouching: false,
    doorBargeCooldown: 0,
    sprintMeter: 0,
    airBangEligible: false,
    rollJumpActive: false,
  };
  private readonly wallSlamStateOut: { grounded: boolean; surface: SurfaceType } = {
    grounded: false,
    surface: 'asphalt',
  };
  private readonly wallSlamHitOut: WallSlamHit = {
    nx: 0,
    nz: 0,
    inwardSpeed: 0,
    kind: 'WALL_SLAM',
  };
  private readonly airBangHitOut: AirBangHit = {
    hit: false,
    kind: 'wall',
    nx: 0,
    ny: 0,
    nz: 0,
    inwardSpeed: 0,
    preVx: 0,
    preVy: 0,
    preVz: 0,
    contactX: 0,
    contactY: 0,
    contactZ: 0,
  };
  private readonly floorTmp: { y: number; surface: SurfaceType } = { y: 0, surface: 'asphalt' };
  private readonly postHorizFloorTmp: { y: number; surface: SurfaceType } = {
    y: 0,
    surface: 'asphalt',
  };
  private readonly sweepResultTmp: CharacterSweepResult = {
    wallSlamHit: null,
    airBangHit: null,
    doorBargeEvent: null,
    floor: { y: 0, surface: 'asphalt' },
    supported: true,
    prevVelY: 0,
    preStepX: 0,
    preStepY: 0,
    preStepZ: 0,
  };

  constructor(
    queries: WorldQuerySolver,
    collisions: CollisionResolver,
    doors: DoorPhysicsSolver,
    dummiesAndSweepers: DummyAndSweeperPhysics
  ) {
    this.queries = queries;
    this.collisions = collisions;
    this.doors = doors;
    this.dummiesAndSweepers = dummiesAndSweepers;
  }

  public integrateHorizontalVelocity(
    vel: THREE.Vector3,
    params: HorizontalVelocityParams,
    dt: number
  ): void {
    if (params.grounded) {
      if (params.blockedAgainstWall) {
        vel.x = 0;
        vel.z = 0;
      } else {
        const accel = params.strikeCommitted
          ? 24.0
          : params.decelerating
          ? 13.5
          : params.hasMoveInput
          ? 18.0
          : 19.0;
        const lungeScale = params.strikeCommitted ? 1.0 : params.hasMoveInput ? 0.35 : 1.0;
        const desiredVx = params.strikeCommitted
          ? params.punchLungeVelX
          : params.desiredDirX * params.targetSpeed + params.punchLungeVelX * lungeScale;
        const desiredVz = params.strikeCommitted
          ? params.punchLungeVelZ
          : params.desiredDirZ * params.targetSpeed + params.punchLungeVelZ * lungeScale;
        vel.x = THREE.MathUtils.damp(vel.x, desiredVx, accel, dt);
        vel.z = THREE.MathUtils.damp(vel.z, desiredVz, accel, dt);
      }
    } else if (params.hasMoveInput) {
      vel.x = THREE.MathUtils.damp(
        vel.x,
        params.desiredDirX * Math.max(params.targetSpeed, params.currentHorizSpeed),
        2.4,
        dt
      );
      vel.z = THREE.MathUtils.damp(
        vel.z,
        params.desiredDirZ * Math.max(params.targetSpeed, params.currentHorizSpeed),
        2.4,
        dt
      );
    }
  }

  public stepWallSlamBody(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    grounded: boolean,
    crouching: boolean,
    currentRotation: number,
    dt: number,
    worldTime: number
  ): { grounded: boolean; surface: SurfaceType } {
    vel.x = THREE.MathUtils.damp(vel.x, 0, 5.8, dt);
    vel.z = THREE.MathUtils.damp(vel.z, 0, 5.8, dt);
    vel.y = Math.max(
      PHYSICS_CONSTANTS.TERMINAL_FALL_SPEED,
      vel.y - PHYSICS_CONSTANTS.GRAVITY * dt
    );

    const activeHeight = crouching ? PHYSICS_CONSTANTS.CROUCH_HEIGHT : PHYSICS_CONSTANTS.STAND_HEIGHT;
    const stepAllowance = grounded
      ? PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED
      : PHYSICS_CONSTANTS.STEP_UP_MAX_AIR;
    const slamMove = Math.hypot(vel.x * dt, vel.y * dt, vel.z * dt);
    const subSteps = Math.max(1, Math.ceil(slamMove / 0.08));
    const subDt = dt / subSteps;
    let floor = this.queries.getFloorHeightUnder(world, pos.x, pos.z, pos.y, stepAllowance, this.floorTmp);
    let nextGrounded = grounded;

    for (let s = 0; s < subSteps; s++) {
      const preX = pos.x;
      const preY = pos.y;
      const preZ = pos.z;
      pos.x += vel.x * subDt;
      pos.z += vel.z * subDt;
      pos.y += vel.y * subDt;
      this.collisions.resolveCeilingCollisions(world, pos, vel, activeHeight);
      floor = this.queries.getFloorHeightUnder(
        world,
        pos.x,
        pos.z,
        Math.max(preY, pos.y),
        stepAllowance,
        this.floorTmp
      );
      if (pos.y <= floor.y + 0.08 && vel.y <= 0.15) {
        pos.y = floor.y;
        vel.y = 0;
        nextGrounded = true;
      }
      this.collisions.resolveHorizontalCollisions(
        world,
        pos,
        vel,
        activeHeight,
        stepAllowance,
        0,
        preX,
        preZ
      );
      const opts = this.doorOptsTmp;
      opts.allowPush = true;
      opts.allowHandPush = false;
      opts.allowBarge = false;
      opts.grounded = nextGrounded;
      opts.activeLadder = false;
      opts.climbActive = false;
      opts.ragdollActive = false;
      opts.wallSlamActive = true;
      opts.crouching = crouching;
      opts.doorBargeCooldown = 1;
      opts.sprintMeter = 0;
      opts.airBangEligible = false;
      opts.rollJumpActive = false;
      this.doors.resolveDoorCollisions(world, pos, vel, currentRotation, activeHeight, opts);
      this.dummiesAndSweepers.resolveDummyCollisions(
        world,
        pos,
        vel,
        currentRotation,
        activeHeight,
        subDt,
        worldTime
      );
    }

    floor = this.queries.getFloorHeightUnder(world, pos.x, pos.z, pos.y, stepAllowance, this.floorTmp);
    if (pos.y <= floor.y + 0.08 && vel.y <= 0.15) {
      pos.y = floor.y;
      vel.y = 0;
      nextGrounded = true;
    } else {
      nextGrounded = false;
    }

    this.wallSlamStateOut.grounded = nextGrounded;
    this.wallSlamStateOut.surface = floor.surface;
    return this.wallSlamStateOut;
  }

  public stepCharacterBody(
    world: PhysicsWorldData,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    params: CharacterSweepParams,
    dt: number,
    worldTime: number
  ): CharacterSweepResult {
    const wasGrounded = params.wasGrounded;
    const preStepX = pos.x;
    const preStepY = pos.y;
    const preStepZ = pos.z;
    const prevVelY = vel.y;
    vel.y = Math.max(
      PHYSICS_CONSTANTS.TERMINAL_FALL_SPEED,
      vel.y - PHYSICS_CONSTANTS.GRAVITY * dt
    );

    const activeHeight =
      params.crouching || params.rollActive
        ? PHYSICS_CONSTANTS.CROUCH_HEIGHT
        : PHYSICS_CONSTANTS.STAND_HEIGHT;
    const stepAllowance = wasGrounded
      ? PHYSICS_CONSTANTS.STEP_UP_MAX_GROUNDED
      : PHYSICS_CONSTANTS.STEP_UP_MAX_AIR;
    const moveDist = Math.hypot(vel.x * dt, vel.y * dt, vel.z * dt);
    const subSteps = Math.max(1, Math.ceil(moveDist / 0.08));
    const subDt = dt / subSteps;

    let floor = this.queries.getFloorHeightUnder(world, pos.x, pos.z, pos.y, stepAllowance, this.floorTmp);
    let landedInStep = false;
    this.collisions.resetWallCollisionHit();

    let localDoorCooldown = params.doorBargeCooldown;
    let localSprintMeter = params.sprintMeter;
    let doorBargeEvent: DoorBargeEvent | null = null;

    const airKickActive = Boolean(params.airKickActive);
    if (wasGrounded) {
      this.dummiesAndSweepers.clearAirKickedDummies();
    }
    const airBangEligible =
      !wasGrounded &&
      (Boolean(params.jumpedIntoAir) || (params.airborneTime ?? 0) > 0.14) &&
      !params.crouching &&
      !params.activeLadder &&
      !params.climbActive &&
      !params.ragdollActive &&
      !params.wallSlamActive;

    for (let s = 0; s < subSteps; s++) {
      const preX = pos.x;
      const preY = pos.y;
      const preZ = pos.z;
      const preAirVy = vel.y;
      pos.x += vel.x * subDt;
      pos.z += vel.z * subDt;
      pos.y += vel.y * subDt;
      this.collisions.resolveCeilingCollisions(world, pos, vel, activeHeight, airBangEligible);

      // Resolve vertical support BEFORE horizontal box push-out so landing never sinks below a deck/pad and ejects sideways
      const preHorizVelY = vel.y;
      let snappedInSubstep = false;
      floor = this.queries.getFloorHeightUnder(
        world,
        pos.x,
        pos.z,
        Math.max(preY, pos.y),
        stepAllowance,
        this.floorTmp
      );
      if (pos.y < floor.y) {
        pos.y = floor.y;
        if (wasGrounded || vel.y <= 0) {
          vel.y = 0;
          snappedInSubstep = true;
        }
      } else if ((wasGrounded || vel.y <= 0) && pos.y <= floor.y + (wasGrounded ? 0.08 : 0.0)) {
        pos.y = floor.y;
        vel.y = 0;
        snappedInSubstep = true;
      }

      this.collisions.resolveHorizontalCollisions(
        world,
        pos,
        vel,
        activeHeight,
        stepAllowance,
        0,
        preX,
        preZ,
        airBangEligible,
        preAirVy,
        Boolean(params.climbRejectedForRagdoll)
      );

      // If horizontal collision pushed a falling player off a wall/trunk edge into open air, restore downward fall speed
      if (snappedInSubstep) {
        const postHorizFloor = this.queries.getFloorHeightUnder(
          world,
          pos.x,
          pos.z,
          pos.y,
          stepAllowance,
          this.postHorizFloorTmp
        );
        if (pos.y <= postHorizFloor.y + (wasGrounded ? 0.08 : 0.03)) {
          landedInStep = true;
        } else {
          vel.y = preHorizVelY;
        }
      }

      const opts = this.doorOptsTmp;
      opts.allowPush = true;
      opts.allowHandPush = true;
      opts.allowBarge = params.preImpactSprintMeter > PHYSICS_CONSTANTS.PLAYER_SPRINT_THRESHOLD;
      opts.grounded = wasGrounded;
      opts.activeLadder = params.activeLadder;
      opts.climbActive = params.climbActive;
      opts.ragdollActive = params.ragdollActive;
      opts.wallSlamActive = params.wallSlamActive;
      opts.crouching = params.crouching;
      opts.doorBargeCooldown = localDoorCooldown;
      opts.sprintMeter = localSprintMeter;
      opts.airBangEligible = airBangEligible;
      opts.rollJumpActive = Boolean(params.rollJumpActive);
      const barge = this.doors.resolveDoorCollisions(
        world,
        pos,
        vel,
        params.currentRotation,
        activeHeight,
        opts,
        this.collisions.airBangHit
      );
      if (barge) {
        doorBargeEvent = barge;
        localDoorCooldown = 0.45;
        localSprintMeter = barge.nextSprintMeter;
      }
      this.dummiesAndSweepers.resolveDummyCollisions(
        world,
        pos,
        vel,
        params.currentRotation,
        activeHeight,
        subDt,
        worldTime,
        airBangEligible,
        this.collisions.airBangHit,
        preAirVy,
        airKickActive
      );

      if (airBangEligible && this.collisions.airBangHit.hit) {
        Object.assign(this.airBangHitOut, this.collisions.airBangHit);
        const res = this.sweepResultTmp;
        res.wallSlamHit = null;
        res.airBangHit = this.airBangHitOut;
        res.doorBargeEvent = doorBargeEvent;
        res.floor.y = floor.y;
        res.floor.surface = floor.surface;
        res.supported = false;
        res.prevVelY = prevVelY;
        res.preStepX = preStepX;
        res.preStepY = preStepY;
        res.preStepZ = preStepZ;
        return res;
      }
    }

    const wallHit = this.collisions.wallCollisionHit;
    const hitKind = wallHit.wallSlamKind ?? 'WALL_SLAM';
    const wallHitTriggered =
      wasGrounded &&
      !params.crouching &&
      !params.rollActive &&
      !params.jumpLaunchPending &&
      wallHit.hit &&
      ((hitKind === 'UPPER_BONK' &&
        params.preImpactSprintMeter > 0.5 &&
        wallHit.inwardSpeed >= 2.05 &&
        wallHit.dirDot < -0.42) ||
        (hitKind === 'LOW_TRIP' && wallHit.inwardSpeed >= 3.35 && wallHit.dirDot < -0.60) ||
        (hitKind === 'WALL_SLAM' &&
          params.preImpactSprintMeter > 5.0 &&
          wallHit.inwardSpeed >= 2.75 &&
          wallHit.dirDot < -0.68 &&
          wallHit.maxBoxY >= pos.y + 1.62 &&
          wallHit.minBoxY <= pos.y + 1.48));
    if (wallHitTriggered) {
      this.wallSlamHitOut.nx = wallHit.nx;
      this.wallSlamHitOut.nz = wallHit.nz;
      this.wallSlamHitOut.inwardSpeed = wallHit.inwardSpeed;
      this.wallSlamHitOut.kind = hitKind;
      const res = this.sweepResultTmp;
      res.wallSlamHit = this.wallSlamHitOut;
      res.airBangHit = null;
      res.doorBargeEvent = doorBargeEvent;
      res.floor.y = floor.y;
      res.floor.surface = floor.surface;
      res.supported = true;
      res.prevVelY = prevVelY;
      res.preStepX = preStepX;
      res.preStepY = preStepY;
      res.preStepZ = preStepZ;
      return res;
    }

    floor = this.queries.getFloorHeightUnder(world, pos.x, pos.z, pos.y, stepAllowance, this.floorTmp);

    // Smooth stair/curb step-down magnet so stepping down normal/big stairs stays grounded with feet
    const steppedDown =
      wasGrounded &&
      !params.jumpLaunchPending &&
      vel.y <= 0.15 &&
      pos.y > floor.y &&
      pos.y - floor.y <= PHYSICS_CONSTANTS.STEP_DOWN_MAX_GROUNDED;

    const finalOnFloor =
      (wasGrounded || vel.y <= 0.15) &&
      pos.y <= floor.y + (wasGrounded ? 0.08 : 0.02);

    const supported = (landedInStep && finalOnFloor) || steppedDown || finalOnFloor;

    const res = this.sweepResultTmp;
    res.wallSlamHit = null;
    res.airBangHit = null;
    res.doorBargeEvent = doorBargeEvent;
    res.floor.y = floor.y;
    res.floor.surface = floor.surface;
    res.supported = supported;
    res.prevVelY = prevVelY;
    res.preStepX = preStepX;
    res.preStepY = preStepY;
    res.preStepZ = preStepZ;
    return res;
  }
}
