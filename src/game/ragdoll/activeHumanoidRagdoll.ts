import * as THREE from 'three';
import { PlayerJoints } from '../playerModel';
import {
  HitBodyPart,
  HitBodyPartPoints,
  PunchStrikeType,
  SwingingDoor,
  WorldBoxCollider,
  WorldSweeper,
} from '../types';
import {
  applyForcesAndDamping,
  stepActiveStandPostPhysics,
  stepLimpPostPhysics,
} from './euphoriaBehavior';
import { beginGetUp, getGetUpVulnerability, stepGetUpMode } from './getUpRecovery';
import {
  applyKnockoutEntryImpulses,
  applyLimpEntryImpulses,
  applyStandingImpulse as applyStandingImpulseFn,
  interruptGetUp as interruptGetUpFn,
  tryInterruptGetUp as tryInterruptGetUpFn,
} from './impulses';
import {
  refreshDynamicOffsetsFromRig,
  restoreProceduralRigFrame as restoreProceduralRigFrameFn,
  snapBodiesToIdleStand,
  snapshotLiveRigToBodies,
  syncBonesToRig as syncBonesToRigFn,
} from './rigSync';
import {
  ActiveRagdollMode,
  ActiveRagdollOptions,
  BaseGroundHeightSampler,
  createRagdollContext,
  GroundHeightSampler,
  LimpEntryStyle,
  RagdollInternalContext,
  RecoveryIkState,
  SEG,
  SEG_COUNT,
} from './types';
import {
  applySweeperImpulses,
  cacheNearbyColliders,
  CylinderObstaclePush,
  PlayerPushAirBangContact,
  resolveCylinderObstacle as resolveCylinderObstacleFn,
  resolveHorizontalStandClearance,
  resolveStandingPlayerPush as resolveStandingPlayerPushFn,
  sampleBodySupportHeight as sampleBodySupportHeightFn,
  sampleLocalGround,
  solveAllWorldContacts,
} from './worldContacts';
import {
  commitVelocities,
  computeCenterOfMass,
  integratePredict,
  solveXPBDConstraints,
} from './xpbdSolver';

/**
 * Heavy GTA IV / V-inspired 17-segment Articulated Rigid-Body XPBD Ragdoll Engine.
 *
 * Uses true rigid bodies (position, quaternion orientation, mass, inertia, linear & angular
 * velocity) with exact XPBD joint pivot constraints, anatomical swing-twist & 1-DOF hinge limits,
 * broadphase-cached collider queries, viscoelastic joint damping, and Coulomb ground friction.
 */
export class ActiveHumanoidRagdoll {
  public readonly joints: PlayerJoints;
  public readonly sampleGround: GroundHeightSampler;
  public readonly baseGroundSampler?: BaseGroundHeightSampler;
  public readonly colliders: WorldBoxCollider[];
  public readonly doors: SwingingDoor[];
  public readonly sweepers: WorldSweeper[];

  private readonly ctx: RagdollInternalContext;

  constructor(
    joints: PlayerJoints,
    spawnX: number,
    spawnZ: number,
    spawnYaw: number,
    sampleGround: GroundHeightSampler,
    colliders: WorldBoxCollider[],
    options?: ActiveRagdollOptions
  ) {
    this.joints = joints;
    this.sampleGround = sampleGround;
    this.baseGroundSampler = options?.baseGroundSampler;
    this.colliders = colliders;
    this.doors = options?.doors ?? [];
    this.sweepers = options?.sweepers ?? [];

    this.ctx = createRagdollContext(
      joints,
      spawnX,
      spawnZ,
      spawnYaw,
      sampleGround,
      colliders,
      options
    );

    refreshDynamicOffsetsFromRig(this.ctx);

    if (options?.startMode === 'ACTIVE_STAND') {
      this.joints.root.position.set(0, 0, 0);
      this.joints.root.rotation.set(0, 0, 0);
      this.joints.root.quaternion.identity();
      this.joints.rollPivot.position.set(0, 0, 0);
      this.joints.rollPivot.rotation.set(0, 0, 0);
      this.joints.rollPivot.quaternion.identity();
      snapBodiesToIdleStand(this.ctx, spawnX, spawnZ, spawnYaw);
      this.ctx.mode = 'ACTIVE_STAND';
      this.ctx.anyGroundTouched = true;
      cacheNearbyColliders(this.ctx);
      syncBonesToRigFn(this.ctx);
    } else {
      this.ctx.mode = options?.startCalm === false ? 'LIMP' : 'CALM';
    }
  }

  public get allowAutoGetUp(): boolean {
    return this.ctx.allowAutoGetUp;
  }

  public set allowAutoGetUp(value: boolean) {
    this.ctx.allowAutoGetUp = value;
  }

  public get mode(): ActiveRagdollMode {
    return this.ctx.mode;
  }

  public set mode(value: ActiveRagdollMode) {
    this.ctx.mode = value;
  }

  public reset(): void {
    const ctx = this.ctx;
    ctx.limpTimer = 0;
    ctx.limpSettleTimer = 0;
    ctx.limpAirTime = 0;
    ctx.anyGroundTouched = ctx.returnToActiveStand;
    ctx.impactStunTimer = 0;
    ctx.postStunTimer = 0;
    ctx.getUpTimer = 0;
    ctx.getUpFinishedFlag = false;
    ctx.impactPeakSpeed = 0;
    ctx.airbornePeakSpeed = 0;
    ctx.flailSeed = 0;
    ctx.balanceStepPhase = 0;
    ctx.standStaggerTimer = 0;
    ctx.standBalanceDeficit = 0;
    ctx.standSpinAccum = 0;
    ctx.pinnedByPlayerTimer = 0;
    ctx.pinCollapseCooldown = 0;
    ctx.getUpBumpCooldown = 0;
    ctx.sweeperHitCooldown = 0;
    ctx.currentYaw = ctx.spawnYaw;
    ctx.standAnchorX = ctx.spawnX;
    ctx.standAnchorZ = ctx.spawnZ;
    for (let i = 0; i < SEG_COUNT; i++) {
      ctx.bodies[i].vel.set(0, 0, 0);
      ctx.bodies[i].angVel.set(0, 0, 0);
      ctx.bodies[i].quat.identity();
      ctx.bodies[i].prevQuat.identity();
      ctx.bodies[i].touchedGround = false;
    }
    if (ctx.returnToActiveStand) {
      this.joints.root.position.set(0, 0, 0);
      this.joints.root.rotation.set(0, 0, 0);
      this.joints.root.quaternion.identity();
      this.joints.rollPivot.position.set(0, 0, 0);
      this.joints.rollPivot.rotation.set(0, 0, 0);
      this.joints.rollPivot.quaternion.identity();
      snapBodiesToIdleStand(ctx, ctx.spawnX, ctx.spawnZ, ctx.spawnYaw);
      ctx.mode = 'ACTIVE_STAND';
      cacheNearbyColliders(ctx);
      syncBonesToRigFn(ctx);
    } else {
      ctx.mode = 'CALM';
    }
  }

  /**
   * Snapshots the live procedural rig's exact world transforms into the 17 heavy rigid bodies
   * and activates GTA-style heavy LIMP physics ragdoll.
   */
  public enterLimpFromLiveRig(
    fallVelX: number,
    fallVelY: number,
    fallVelZ: number,
    slipDirX: number,
    slipDirZ: number,
    yaw: number,
    allowAutoGetUp: boolean,
    wallSlam = false,
    diveTackle = false,
    style: LimpEntryStyle = 'STANDARD',
    obstacleRelTop = 1.0,
    sweepVel?: { x: number; y: number; z: number }
  ): void {
    snapshotLiveRigToBodies(this.ctx);
    applyLimpEntryImpulses(
      this.ctx,
      fallVelX,
      fallVelY,
      fallVelZ,
      slipDirX,
      slipDirZ,
      yaw,
      allowAutoGetUp,
      wallSlam,
      diveTackle,
      style,
      obstacleRelTop,
      sweepVel
    );
    cacheNearbyColliders(this.ctx);
    syncBonesToRigFn(this.ctx);
  }

  /**
   * Snapshots the live procedural rig's exact world transforms into the 17 heavy rigid bodies
   * and triggers a heavy GTA-style knockout collapse (using the same XPBD rigid-body engine
   * as edge slip, staying limp on the floor with autoGetUp disabled).
   */
  public enterKnockoutFromLiveRig(
    impWorldX: number,
    impWorldY: number,
    impWorldZ: number,
    strength: number,
    isHigh: boolean,
    strikeType: PunchStrikeType | undefined,
    yaw: number,
    hitBodyPart?: HitBodyPart,
    extraVelX = 0,
    extraVelZ = 0,
    isTrip = false
  ): void {
    snapshotLiveRigToBodies(this.ctx);
    applyKnockoutEntryImpulses(
      this.ctx,
      impWorldX,
      impWorldY,
      impWorldZ,
      strength,
      isHigh,
      strikeType,
      yaw,
      hitBodyPart,
      extraVelX,
      extraVelZ,
      isTrip
    );
    cacheNearbyColliders(this.ctx);
    syncBonesToRigFn(this.ctx);
  }

  public restoreProceduralRigFrame(preserveCurrentRotations = false, floorY?: number): void {
    restoreProceduralRigFrameFn(this.ctx, preserveCurrentRotations, floorY);
  }

  public hasFinishedRecovery(): boolean {
    return this.ctx.getUpFinishedFlag;
  }

  public isGetUpLowRoof(): boolean {
    return this.ctx.getUpLowRoof;
  }

  public getRecoveryIkState(floorY: number): RecoveryIkState {
    const pelWorldY = this.ctx.bodies[SEG.PELVIS].pos.y;
    const totalPelLocalY = THREE.MathUtils.clamp(pelWorldY - floorY - 0.94, -0.64, 0.14);
    const pelvisIkDrop = this.ctx.getUpPelvisIkDrop;
    const basePelvisY = THREE.MathUtils.clamp(totalPelLocalY - pelvisIkDrop, -0.64, 0.14);
    return {
      basePelvisY,
      pelvisIkDrop,
      lFootSurfaceY: this.ctx.getUpLFootSurfaceY,
      rFootSurfaceY: this.ctx.getUpRFootSurfaceY,
      lFootTargetY: this.ctx.getUpLFootTargetY,
      rFootTargetY: this.ctx.getUpRFootTargetY,
      lFootIkBlend: this.ctx.getUpLFootIkBlend,
      rFootIkBlend: this.ctx.getUpRFootIkBlend,
    };
  }

  public getGetUpProgress(): number {
    if (this.ctx.mode !== 'GET_UP') return 0;
    return THREE.MathUtils.clamp(
      this.ctx.getUpTimer / Math.max(0.05, this.ctx.getUpDuration),
      0,
      1
    );
  }

  public getGetUpVulnerability(): number {
    return getGetUpVulnerability(this.ctx);
  }

  public consumeImpactPeakSpeed(): number {
    const spd = this.ctx.impactPeakSpeed;
    this.ctx.impactPeakSpeed = 0;
    return spd;
  }

  public getCurrentYaw(): number {
    return this.ctx.currentYaw;
  }

  public getPelvisPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.ctx.bodies[SEG.PELVIS].pos);
  }

  public getCenterOfMassVelocity(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.ctx._comVel);
  }

  public getGroundBaseY(): number {
    return this.ctx.lastGroundCheckY;
  }

  public isGrounded(): boolean {
    return this.ctx.anyGroundTouched || this.ctx.mode === 'CALM' || this.ctx.mode === 'GET_UP';
  }

  public getCombatTargetPoints(outHead: THREE.Vector3, outChest: THREE.Vector3): void {
    outHead.copy(this.ctx.bodies[SEG.HEAD].pos);
    outChest.copy(this.ctx.bodies[SEG.CHEST].pos);
  }

  public getCombatBodyPartPoints(out: HitBodyPartPoints): void {
    out.HEAD.copy(this.ctx.bodies[SEG.HEAD].pos);
    out.CHEST.copy(this.ctx.bodies[SEG.CHEST].pos);
    out.STOMACH.copy(this.ctx.bodies[SEG.SPINE].pos);
    out.L_ARM.lerpVectors(this.ctx.bodies[SEG.L_FORE_ARM].pos, this.ctx.bodies[SEG.L_HAND].pos, 0.35);
    out.R_ARM.lerpVectors(this.ctx.bodies[SEG.R_FORE_ARM].pos, this.ctx.bodies[SEG.R_HAND].pos, 0.35);
    out.L_LEG.lerpVectors(this.ctx.bodies[SEG.L_THIGH].pos, this.ctx.bodies[SEG.L_SHIN].pos, 0.42);
    out.R_LEG.lerpVectors(this.ctx.bodies[SEG.R_THIGH].pos, this.ctx.bodies[SEG.R_SHIN].pos, 0.42);
  }

  public sweepSphereAgainstBodies(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    camRadius: number,
    maxT: number,
    out: { t: number; nx: number; ny: number; nz: number }
  ): boolean {
    const a = dx * dx + dy * dy + dz * dz;
    if (a < 1e-9) return false;

    let bestT = maxT;
    let hit = false;

    for (let i = 0; i < SEG_COUNT; i++) {
      const seg = this.ctx.bodies[i];
      const r = seg.radius + camRadius;
      const fx = ox - seg.pos.x;
      const fy = oy - seg.pos.y;
      const fz = oz - seg.pos.z;
      const bHalf = fx * dx + fy * dy + fz * dz;
      const c = fx * fx + fy * fy + fz * fz - r * r;

      if (c <= 0) {
        if (bHalf < -1e-4 && 0 < bestT) {
          const len = Math.sqrt(fx * fx + fy * fy + fz * fz);
          bestT = 0;
          hit = true;
          out.t = 0;
          if (len > 1e-5) {
            out.nx = fx / len;
            out.ny = fy / len;
            out.nz = fz / len;
          } else {
            out.nx = 0;
            out.ny = 1;
            out.nz = 0;
          }
        }
        continue;
      }

      if (bHalf >= 0) continue;
      const disc = bHalf * bHalf - a * c;
      if (disc < 0) continue;

      const t = (-bHalf - Math.sqrt(disc)) / a;
      if (t >= 0 && t < bestT) {
        bestT = t;
        hit = true;
        const hx = fx + dx * t;
        const hy = fy + dy * t;
        const hz = fz + dz * t;
        const invR = 1 / Math.max(1e-5, r);
        out.t = t;
        out.nx = hx * invR;
        out.ny = hy * invR;
        out.nz = hz * invR;
      }
    }

    return hit;
  }

  public isPinnedDown(): boolean {
    return this.ctx.pinnedByPlayerTimer > 0;
  }

  public getComPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.ctx._comPos);
  }

  public interruptGetUp(
    impWorldX: number,
    impWorldY: number,
    impWorldZ: number,
    strength = 2.0,
    hitBodyPart?: HitBodyPart
  ): boolean {
    return interruptGetUpFn(this.ctx, impWorldX, impWorldY, impWorldZ, strength, hitBodyPart);
  }

  public tryInterruptGetUp(
    impWorldX: number,
    impWorldY: number,
    impWorldZ: number,
    strength = 2.0,
    hitBodyPart?: HitBodyPart
  ): boolean {
    return tryInterruptGetUpFn(this.ctx, impWorldX, impWorldY, impWorldZ, strength, hitBodyPart);
  }

  public sampleBodySupportHeight(
    x: number,
    z: number,
    supportRadius: number,
    maxSupportY: number
  ): number {
    return sampleBodySupportHeightFn(this.ctx, x, z, supportRadius, maxSupportY);
  }

  public resolveStandingPlayerPush(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    playerRadius: number,
    playerHeight: number,
    dt: number,
    airborne = false,
    preAirVy = vel.y
  ): PlayerPushAirBangContact | null {
    return resolveStandingPlayerPushFn(
      this.ctx,
      pos,
      vel,
      playerRadius,
      playerHeight,
      dt,
      airborne,
      preAirVy
    );
  }

  public applyHitImpulse(
    _impWorldX: number,
    _impWorldZ: number,
    _strength: number,
    _isHigh: boolean,
    _impWorldY = 0,
    _strikeType?: PunchStrikeType,
    _hitBodyPart?: HitBodyPart,
    _isAirborneStrike = false
  ): void {
    // Punch-triggered ragdoll removed for player; use applyStandingImpulse for active standing ragdolls.
  }

  public applyStandingImpulse(
    impWorldX: number,
    impWorldY: number,
    impWorldZ: number,
    strength: number,
    isHigh: boolean,
    strikeType?: PunchStrikeType,
    hitBodyPart?: HitBodyPart,
    isAirborneStrike = false
  ): void {
    applyStandingImpulseFn(
      this.ctx,
      impWorldX,
      impWorldY,
      impWorldZ,
      strength,
      isHigh,
      strikeType,
      hitBodyPart,
      isAirborneStrike
    );
  }

  public resolveCylinderObstacle(
    cx: number,
    cz: number,
    cr: number,
    minY: number,
    maxY: number,
    softYield = 0
  ): CylinderObstaclePush | null {
    return resolveCylinderObstacleFn(this.ctx, cx, cz, cr, minY, maxY, softYield);
  }

  public step(dt: number): void {
    const ctx = this.ctx;
    if (ctx.mode === 'CALM') return;

    const safeDt = Math.min(dt, 0.033);
    if (safeDt <= 1e-6) return;

    if (ctx.pinnedByPlayerTimer > 0) {
      ctx.pinnedByPlayerTimer = Math.max(0, ctx.pinnedByPlayerTimer - safeDt);
    }
    if (ctx.pinCollapseCooldown > 0) {
      ctx.pinCollapseCooldown = Math.max(0, ctx.pinCollapseCooldown - safeDt);
    }
    if (ctx.getUpBumpCooldown > 0) {
      ctx.getUpBumpCooldown = Math.max(0, ctx.getUpBumpCooldown - safeDt);
    }
    if (ctx.sweeperHitCooldown > 0) {
      ctx.sweeperHitCooldown = Math.max(0, ctx.sweeperHitCooldown - safeDt);
    }

    cacheNearbyColliders(ctx);
    computeCenterOfMass(ctx);

    const pel = ctx.bodies[SEG.PELVIS];
    const wasGroundedBeforeStep = ctx.anyGroundTouched;
    const preRefY = ctx.mode === 'ACTIVE_STAND' ? pel.pos.y - 0.82 : pel.pos.y + 0.25;
    const preFloorY = sampleLocalGround(
      ctx,
      pel.pos.x,
      pel.pos.z,
      preRefY,
      0.36,
      ctx.mode === 'ACTIVE_STAND' ? 0.14 : 0.04
    );
    ctx.lastGroundCheckY = preFloorY;

    if (!ctx.anyGroundTouched || pel.pos.y - preFloorY > 0.45) {
      ctx.airbornePeakSpeed = Math.max(ctx.airbornePeakSpeed, -ctx._comVel.y);
    }

    if (ctx.impactStunTimer > 0) {
      ctx.impactStunTimer = Math.max(0, ctx.impactStunTimer - safeDt);
    }
    if (ctx.impactWhipTimer > 0) {
      ctx.impactWhipTimer = Math.max(0, ctx.impactWhipTimer - safeDt);
    }
    if (ctx.stumbleCatchTimer > 0) {
      ctx.stumbleCatchTimer = Math.max(0, ctx.stumbleCatchTimer - safeDt);
    }

    if (ctx.mode === 'GET_UP') {
      stepGetUpMode(ctx, safeDt, syncBonesToRigFn);
      return;
    }

    const subSteps = 4;
    const subDt = safeDt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      applyForcesAndDamping(ctx, subDt);
      integratePredict(ctx, subDt);
      solveXPBDConstraints(ctx, solveAllWorldContacts);
      commitVelocities(ctx, subDt);
    }

    applySweeperImpulses(ctx);
    computeCenterOfMass(ctx);
    const postRefY = ctx.mode === 'ACTIVE_STAND' ? pel.pos.y - 0.82 : pel.pos.y + 0.25;
    ctx.lastGroundCheckY = sampleLocalGround(
      ctx,
      pel.pos.x,
      pel.pos.z,
      postRefY,
      0.36,
      ctx.mode === 'ACTIVE_STAND' ? 0.14 : 0.04
    );
    const pelClearance = pel.pos.y - ctx.lastGroundCheckY;

    let anyTouchedNow = false;
    let maxSpdSq = 0;
    for (let i = 0; i < SEG_COUNT; i++) {
      const b = ctx.bodies[i];
      if (b.touchedGround) anyTouchedNow = true;
      const spSq = b.vel.lengthSq();
      if (spSq > maxSpdSq) maxSpdSq = spSq;
    }
    ctx.lastMaxSpdSq = maxSpdSq;

    if (ctx.mode === 'ACTIVE_STAND') {
      stepActiveStandPostPhysics(ctx, safeDt, anyTouchedNow, pelClearance);
      syncBonesToRigFn(ctx);
      return;
    }

    const slept = stepLimpPostPhysics(
      ctx,
      safeDt,
      wasGroundedBeforeStep,
      anyTouchedNow,
      maxSpdSq,
      pelClearance,
      beginGetUp
    );
    if (slept) {
      syncBonesToRigFn(ctx);
      return;
    }

    syncBonesToRigFn(ctx);
  }

  public syncBonesToRig(): void {
    syncBonesToRigFn(this.ctx);
  }

  public static resolvePairCollisions(a: ActiveHumanoidRagdoll, b: ActiveHumanoidRagdoll): void {
    const ctxA = a.ctx;
    const ctxB = b.ctx;
    if (ctxA.mode === 'CALM' || ctxB.mode === 'CALM') return;
    const comAx = ctxA._comPos.x;
    const comAy = ctxA._comPos.y;
    const comAz = ctxA._comPos.z;
    const comBx = ctxB._comPos.x;
    const comBy = ctxB._comPos.y;
    const comBz = ctxB._comPos.z;
    const comDistSq = (comAx - comBx) ** 2 + (comAy - comBy) ** 2 + (comAz - comBz) ** 2;
    if (comDistSq > 2.4 * 2.4) return;

    let hadContact = false;
    let maxImpact = 0;
    let impDirX = 0;
    let impDirY = 0;
    let impDirZ = 0;
    let hitTargetA = false;
    let hitTargetB = false;

    for (let i = 0; i < SEG_COUNT; i++) {
      const segA = ctxA.bodies[i];
      for (let j = 0; j < SEG_COUNT; j++) {
        const segB = ctxB.bodies[j];
        const minD = segA.radius + segB.radius;
        const dx = segB.pos.x - segA.pos.x;
        const dy = segB.pos.y - segA.pos.y;
        const dz = segB.pos.z - segA.pos.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq >= minD * minD || dSq < 1e-9) continue;

        const d = Math.sqrt(dSq);
        const nx = dx / d;
        const ny = dy / d;
        const nz = dz / d;
        const pen = minD - d;
        hadContact = true;

        const wSum = segA.invMass + segB.invMass;
        const shareA = segA.invMass / wSum;
        const shareB = segB.invMass / wSum;

        // If one ragdoll is ACTIVE_STAND and other is LIMP/GET_UP, still exchange genuine position & impulse
        segA.pos.x -= nx * pen * shareA;
        segA.pos.y -= ny * pen * shareA;
        segA.pos.z -= nz * pen * shareA;
        segB.pos.x += nx * pen * shareB;
        segB.pos.y += ny * pen * shareB;
        segB.pos.z += nz * pen * shareB;

        const relVx = segB.vel.x - segA.vel.x;
        const relVy = segB.vel.y - segA.vel.y;
        const relVz = segB.vel.z - segA.vel.z;
        const vn = relVx * nx + relVy * ny + relVz * nz;
        if (vn < 0) {
          const restitution = 0.16;
          const jImp = (-(1 + restitution) * vn) / wSum;
          segA.vel.x -= nx * jImp * segA.invMass;
          segA.vel.y -= ny * jImp * segA.invMass;
          segA.vel.z -= nz * jImp * segA.invMass;
          segB.vel.x += nx * jImp * segB.invMass;
          segB.vel.y += ny * jImp * segB.invMass;
          segB.vel.z += nz * jImp * segB.invMass;

          const impactSpeed = -vn;
          if (impactSpeed > maxImpact) {
            maxImpact = impactSpeed;
            impDirX = nx * impactSpeed;
            impDirY = ny * impactSpeed;
            impDirZ = nz * impactSpeed;
            hitTargetA = true;
            hitTargetB = true;
          }
          if (impactSpeed > 4.8) {
            const coreA = i === SEG.PELVIS || i === SEG.SPINE || i === SEG.CHEST || i === SEG.HEAD;
            const coreB = j === SEG.PELVIS || j === SEG.SPINE || j === SEG.CHEST || j === SEG.HEAD;
            if (ctxA.mode === 'LIMP' && ctxA.limpTimer >= 0.08) {
              const wA = impactSpeed * (coreA ? 1.0 : 0.80);
              if (wA > ctxA.impactPeakSpeed) ctxA.impactPeakSpeed = wA;
            }
            if (ctxB.mode === 'LIMP' && ctxB.limpTimer >= 0.08) {
              const wB = impactSpeed * (coreB ? 1.0 : 0.80);
              if (wB > ctxB.impactPeakSpeed) ctxB.impactPeakSpeed = wB;
            }
          }
          if (impactSpeed > 0.35) {
            ctxA.limpSettleTimer = 0;
            ctxB.limpSettleTimer = 0;
          }
        }
      }
    }

    if (hadContact) {
      const aGetUp = ctxA.mode === 'GET_UP';
      const bGetUp = ctxB.mode === 'GET_UP';
      if ((aGetUp || bGetUp) && Math.abs(comAy - comBy) < 1.45) {
        const pelA = ctxA.bodies[SEG.PELVIS].pos;
        const pelB = ctxB.bodies[SEG.PELVIS].pos;
        let hdx = (bGetUp ? ctxB.getUpAnchorX : pelB.x) - (aGetUp ? ctxA.getUpAnchorX : pelA.x);
        let hdz = (bGetUp ? ctxB.getUpAnchorZ : pelB.z) - (aGetUp ? ctxA.getUpAnchorZ : pelA.z);
        let hDist = Math.hypot(hdx, hdz);
        if (hDist < 0.02) {
          hdx = pelB.x - pelA.x;
          hdz = pelB.z - pelA.z;
          hDist = Math.hypot(hdx, hdz);
        }
        const minGetUpSep = 0.72;
        if (hDist < minGetUpSep) {
          const hnx = hDist > 1e-4 ? hdx / hDist : Math.sin(ctxA.currentYaw + 0.65);
          const hnz = hDist > 1e-4 ? hdz / hDist : Math.cos(ctxA.currentYaw + 0.65);
          const pushStep = Math.min(0.036, (minGetUpSep - hDist) * 0.32);
          if (aGetUp && bGetUp) {
            const [ax, az] = resolveHorizontalStandClearance(
              ctxA,
              ctxA.getUpAnchorX - hnx * pushStep * 0.5,
              ctxA.getUpAnchorZ - hnz * pushStep * 0.5,
              ctxA.getUpFloorY,
              0.34,
              ctxA.returnToActiveStand ? 1.82 : 0.95
            );
            ctxA.getUpAnchorX = ax;
            ctxA.getUpAnchorZ = az;

            const [bx, bz] = resolveHorizontalStandClearance(
              ctxB,
              ctxB.getUpAnchorX + hnx * pushStep * 0.5,
              ctxB.getUpAnchorZ + hnz * pushStep * 0.5,
              ctxB.getUpFloorY,
              0.34,
              ctxB.returnToActiveStand ? 1.82 : 0.95
            );
            ctxB.getUpAnchorX = bx;
            ctxB.getUpAnchorZ = bz;
          } else if (aGetUp) {
            const [ax, az] = resolveHorizontalStandClearance(
              ctxA,
              ctxA.getUpAnchorX - hnx * pushStep * 0.78,
              ctxA.getUpAnchorZ - hnz * pushStep * 0.78,
              ctxA.getUpFloorY,
              0.34,
              ctxA.returnToActiveStand ? 1.82 : 0.95
            );
            ctxA.getUpAnchorX = ax;
            ctxA.getUpAnchorZ = az;
            if (ctxB.mode === 'LIMP') {
              for (let k = 0; k < SEG_COUNT; k++) {
                ctxB.bodies[k].pos.x += hnx * 0.012;
                ctxB.bodies[k].pos.z += hnz * 0.012;
              }
            }
          } else {
            const [bx, bz] = resolveHorizontalStandClearance(
              ctxB,
              ctxB.getUpAnchorX + hnx * pushStep * 0.78,
              ctxB.getUpAnchorZ + hnz * pushStep * 0.78,
              ctxB.getUpFloorY,
              0.34,
              ctxB.returnToActiveStand ? 1.82 : 0.95
            );
            ctxB.getUpAnchorX = bx;
            ctxB.getUpAnchorZ = bz;
            if (ctxA.mode === 'LIMP') {
              for (let k = 0; k < SEG_COUNT; k++) {
                ctxA.bodies[k].pos.x -= hnx * 0.012;
                ctxA.bodies[k].pos.z -= hnz * 0.012;
              }
            }
          }
        }
      }
    }

    if (maxImpact > 2.4) {
      const bothGettingUp = ctxA.mode === 'GET_UP' && ctxB.mode === 'GET_UP';
      const comSpdA = ctxA._comVel.length();
      const comSpdB = ctxB._comVel.length();
      if (!bothGettingUp || maxImpact > 6.5) {
        if (
          hitTargetA &&
          ctxA.mode === 'GET_UP' &&
          ctxA.getUpBumpCooldown <= 0 &&
          (ctxB.mode === 'ACTIVE_STAND' || comSpdB >= 1.8 || maxImpact > 4.6)
        ) {
          ctxA.getUpBumpCooldown = 0.25;
          tryInterruptGetUpFn(ctxA, -impDirX, -impDirY, -impDirZ, maxImpact);
        }
        if (
          hitTargetB &&
          ctxB.mode === 'GET_UP' &&
          ctxB.getUpBumpCooldown <= 0 &&
          (ctxA.mode === 'ACTIVE_STAND' || comSpdA >= 1.8 || maxImpact > 4.6)
        ) {
          ctxB.getUpBumpCooldown = 0.25;
          tryInterruptGetUpFn(ctxB, impDirX, impDirY, impDirZ, maxImpact);
        }
      }
    }

    if (hadContact) {
      a.syncBonesToRig();
      b.syncBonesToRig();
    }
  }
}
