import * as THREE from 'three';
import { PlayerRig } from '../playerModel';
import { PHYSICS_CONSTANTS, PhysicsWorldData } from './types';
import { WorldQuerySolver } from './worldQueries';

const BAG_MASS = 6.5; // kg — realistic packed tactical duffel weight
const MAX_TETHER_DIST = 0.26;
const MAX_PITCH = 0.72;
const MIN_ROLL = -0.24;
const MAX_ROLL = 0.18;
const MAX_YAW = 0.62;

// Multi-sphere hull along the barrel of the duffel
const SPHERE_OFFSETS_X = [0, -0.145, 0.145] as const;
const SPHERE_OFFSETS_Z = [-0.01, 0, 0] as const;
const SPHERE_RADII = [0.118, 0.104, 0.104] as const;

// D-ring attachment points in bag local space (matching playerModel.ts)
const PLUS_RING_LOCAL_X = 0.195;
const MINUS_RING_LOCAL_X = -0.195;
const RING_LOCAL_Y = 0.056;
const RING_LOCAL_Z = 0.078;

// Diagonal crossbody torso anchors in chest local space (shoulder side vs hip side)
const PLUS_ANCHOR_CHEST_X = 0.135;
const PLUS_ANCHOR_CHEST_Y = 0.165;
const PLUS_ANCHOR_CHEST_Z = -0.14;

const MINUS_ANCHOR_CHEST_X = -0.155;
const MINUS_ANCHOR_CHEST_Y = -0.115;
const MINUS_ANCHOR_CHEST_Z = -0.155;

/**
 * World-space physical simulation for the player's crossbody duffel bag.
 * Uses asymmetric dual D-ring slack-strap suspension, real r x F rigid-body
 * torque, shifting internal gear weight (slosh), thigh/glute/torso self-collision,
 * and continuous collisions with world terrain, walls, doors, sweepers, and dummies.
 */
export class DuffelBagPhysics {
  private readonly queries: WorldQuerySolver;

  private initialized = false;
  private readonly worldPos = new THREE.Vector3();
  private readonly worldVel = new THREE.Vector3();
  private readonly prevAnchorPos = new THREE.Vector3();
  private readonly prevAnchorVel = new THREE.Vector3();

  private pitch = 0;
  private pitchVel = 0;
  private roll = 0;
  private rollVel = 0;
  private yaw = 0;
  private yawVel = 0;

  // Internal shifting gear load (2D mass offset inside duffel barrel)
  private loadX = 0;
  private loadZ = 0;
  private loadVelX = 0;
  private loadVelZ = 0;

  // Asymmetric strap rest lengths computed dynamically from physique rest offset
  private plusStrapSlackLen = 0.145;
  private minusStrapSlackLen = 0.165;
  private yokeRestLen = 0.22;

  // Scratch vectors/quaternions (zero per-frame heap allocation)
  private readonly restLocal = new THREE.Vector3();
  private readonly anchorWorld = new THREE.Vector3();
  private readonly yokeWorld = new THREE.Vector3();
  private readonly anchorVel = new THREE.Vector3();
  private readonly rawAnchorAcc = new THREE.Vector3();
  private readonly anchorAcc = new THREE.Vector3();
  private readonly chestWorldPos = new THREE.Vector3();
  private readonly pelvisWorldPos = new THREE.Vector3();
  private readonly torsoBackPos = new THREE.Vector3();
  private readonly lowerBackPos = new THREE.Vector3();
  private readonly lHipWorldPos = new THREE.Vector3();
  private readonly rHipWorldPos = new THREE.Vector3();
  private readonly lKneeWorldPos = new THREE.Vector3();
  private readonly rKneeWorldPos = new THREE.Vector3();
  private readonly thighSamplePos = new THREE.Vector3();

  private readonly chestWorldQ = new THREE.Quaternion();
  private readonly chestInvQ = new THREE.Quaternion();
  private readonly bagLocalEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly bagLocalQ = new THREE.Quaternion();
  private readonly bagWorldQ = new THREE.Quaternion();
  private readonly bagInvQ = new THREE.Quaternion();

  private readonly plusAnchorWorld = new THREE.Vector3();
  private readonly minusAnchorWorld = new THREE.Vector3();
  private readonly ringWorld = new THREE.Vector3();
  private readonly ringOffsetWorld = new THREE.Vector3();
  private readonly ringOffsetLocal = new THREE.Vector3();
  private readonly ringVelWorld = new THREE.Vector3();
  private readonly strapDirWorld = new THREE.Vector3();
  private readonly strapForceWorld = new THREE.Vector3();
  private readonly strapTorqueWorld = new THREE.Vector3();
  private readonly strapTorqueLocal = new THREE.Vector3();
  private readonly angVelWorld = new THREE.Vector3();
  private readonly angVelLocal = new THREE.Vector3();

  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpVec2 = new THREE.Vector3();
  private readonly tmpLocalAcc = new THREE.Vector3();
  private readonly tmpLocalGrav = new THREE.Vector3();
  private readonly tmpLocalNorm = new THREE.Vector3();
  private readonly sphereWorld = new THREE.Vector3();
  private readonly sphereLocal = new THREE.Vector3();

  constructor(queries: WorldQuerySolver) {
    this.queries = queries;
  }

  public reset(): void {
    this.initialized = false;
    this.worldPos.set(0, 0, 0);
    this.worldVel.set(0, 0, 0);
    this.prevAnchorPos.set(0, 0, 0);
    this.prevAnchorVel.set(0, 0, 0);
    this.anchorVel.set(0, 0, 0);
    this.rawAnchorAcc.set(0, 0, 0);
    this.anchorAcc.set(0, 0, 0);
    this.pitch = 0;
    this.pitchVel = 0;
    this.roll = 0;
    this.rollVel = 0;
    this.yaw = 0;
    this.yawVel = 0;
    this.loadX = 0;
    this.loadZ = 0;
    this.loadVelX = 0;
    this.loadVelZ = 0;
  }

  public step(
    world: PhysicsWorldData,
    rig: PlayerRig,
    dt: number,
    playerVel?: THREE.Vector3,
    yawRate = 0,
    isRagdoll = false
  ): void {
    const safeDt = THREE.MathUtils.clamp(dt, 0.001, 0.05);
    const { chest, pelvis, leftHip, rightHip, leftKnee, rightKnee } = rig.joints;

    chest.updateMatrixWorld(true);
    pelvis.updateMatrixWorld(true);

    rig.getDuffelRestOffset(this.restLocal);
    this.anchorWorld.copy(this.restLocal).applyMatrix4(chest.matrixWorld);
    this.yokeWorld
      .set(this.restLocal.x, this.restLocal.y + 0.26, this.restLocal.z)
      .applyMatrix4(chest.matrixWorld);
    chest.getWorldPosition(this.chestWorldPos);
    chest.getWorldQuaternion(this.chestWorldQ);
    this.chestInvQ.copy(this.chestWorldQ).invert();
    pelvis.getWorldPosition(this.pelvisWorldPos);
    this.torsoBackPos.set(0, 0.08, 0.015).applyMatrix4(chest.matrixWorld);
    this.lowerBackPos.set(0, -0.09, 0.01).applyMatrix4(chest.matrixWorld);

    leftHip.getWorldPosition(this.lHipWorldPos);
    rightHip.getWorldPosition(this.rHipWorldPos);
    leftKnee.getWorldPosition(this.lKneeWorldPos);
    rightKnee.getWorldPosition(this.rKneeWorldPos);

    // Dual strap anchor points on torso (right hip wrap vs left shoulder strap)
    this.plusAnchorWorld
      .set(PLUS_ANCHOR_CHEST_X, PLUS_ANCHOR_CHEST_Y, PLUS_ANCHOR_CHEST_Z)
      .applyMatrix4(chest.matrixWorld);
    this.minusAnchorWorld
      .set(MINUS_ANCHOR_CHEST_X, MINUS_ANCHOR_CHEST_Y, MINUS_ANCHOR_CHEST_Z)
      .applyMatrix4(chest.matrixWorld);

    // Calibrate natural rest strap lengths with gentle slack so static rest sits cleanly in equilibrium
    this.bagLocalEuler.set(0, 0, 0.14, 'YXZ');
    this.bagLocalQ.setFromEuler(this.bagLocalEuler);
    this.tmpVec.set(PLUS_RING_LOCAL_X, RING_LOCAL_Y, RING_LOCAL_Z).applyQuaternion(this.bagLocalQ).add(this.restLocal);
    const restPlusDist = Math.hypot(
      this.tmpVec.x - PLUS_ANCHOR_CHEST_X,
      this.tmpVec.y - PLUS_ANCHOR_CHEST_Y,
      this.tmpVec.z - PLUS_ANCHOR_CHEST_Z
    );
    this.tmpVec.set(MINUS_RING_LOCAL_X, RING_LOCAL_Y, RING_LOCAL_Z).applyQuaternion(this.bagLocalQ).add(this.restLocal);
    const restMinusDist = Math.hypot(
      this.tmpVec.x - MINUS_ANCHOR_CHEST_X,
      this.tmpVec.y - MINUS_ANCHOR_CHEST_Y,
      this.tmpVec.z - MINUS_ANCHOR_CHEST_Z
    );
    this.plusStrapSlackLen = restPlusDist + 0.022;
    this.minusStrapSlackLen = restMinusDist + 0.028;
    // Shoulder-sling yoke holds static weight (m*g) cleanly at restLocal with ~4cm nylon stretch
    const slingStiffness = 3200;
    this.yokeRestLen = 0.26 - (BAG_MASS * PHYSICS_CONSTANTS.GRAVITY) / slingStiffness;

    if (!this.initialized || this.anchorWorld.distanceToSquared(this.worldPos) > 2.0) {
      this.worldPos.copy(this.anchorWorld);
      if (playerVel) {
        this.worldVel.copy(playerVel);
      } else {
        this.worldVel.set(0, 0, 0);
      }
      this.prevAnchorPos.copy(this.anchorWorld);
      this.prevAnchorVel.copy(this.worldVel);
      this.anchorVel.copy(this.worldVel);
      this.rawAnchorAcc.set(0, 0, 0);
      this.anchorAcc.set(0, 0, 0);
      this.pitch = 0;
      this.pitchVel = 0;
      this.roll = 0;
      this.rollVel = 0;
      this.yaw = 0;
      this.yawVel = 0;
      this.loadX = 0;
      this.loadZ = 0;
      this.loadVelX = 0;
      this.loadVelZ = 0;
      this.initialized = true;
    }

    this.anchorVel
      .copy(this.anchorWorld)
      .sub(this.prevAnchorPos)
      .divideScalar(safeDt)
      .clampLength(0, 28);
    this.rawAnchorAcc
      .copy(this.anchorVel)
      .sub(this.prevAnchorVel)
      .divideScalar(safeDt)
      .clampLength(0, 56);
    this.anchorAcc.lerp(this.rawAnchorAcc, Math.min(1, safeDt * 18));

    this.prevAnchorPos.copy(this.anchorWorld);
    this.prevAnchorVel.copy(this.anchorVel);

    this.tmpLocalGrav.set(0, -PHYSICS_CONSTANTS.GRAVITY, 0).applyQuaternion(this.chestInvQ);
    this.tmpLocalAcc.copy(this.anchorAcc).applyQuaternion(this.chestInvQ);

    const subSteps = 3;
    const subDt = safeDt / subSteps;

    for (let step = 0; step < subSteps; step++) {
      // Update bag orientation transform for D-ring positions & torque conversion
      this.bagLocalEuler.set(this.pitch, this.yaw, 0.14 + this.roll, 'YXZ');
      this.bagLocalQ.setFromEuler(this.bagLocalEuler);
      this.bagWorldQ.copy(this.chestWorldQ).multiply(this.bagLocalQ);
      this.bagInvQ.copy(this.bagWorldQ).invert();

      // 1. Gravity + subtle air drag
      this.worldVel.y -= PHYSICS_CONSTANTS.GRAVITY * subDt;
      const airDrag = Math.exp(-0.75 * subDt);
      this.worldVel.multiplyScalar(airDrag);

      // 2. Internal packed load slosh (detunes periodic bounce, shifts CoM naturally)
      const loadDriveX = -this.tmpLocalAcc.x * 0.016 + this.tmpLocalGrav.x * 0.008;
      const loadDriveZ = -this.tmpLocalAcc.z * 0.014;
      this.loadVelX += (20 * (loadDriveX - this.loadX) - 2.6 * this.loadVelX) * subDt;
      this.loadVelZ += (24 * (loadDriveZ - this.loadZ) - 2.8 * this.loadVelZ) * subDt;
      this.loadX = THREE.MathUtils.clamp(this.loadX + this.loadVelX * subDt, -0.075, 0.075);
      this.loadZ = THREE.MathUtils.clamp(this.loadZ + this.loadVelZ * subDt, -0.045, 0.045);

      // Accumulate local angular accelerations (principal inertias: roll-over-barrel < end-over-end)
      let angAccPitch = 0;
      let angAccYaw = 0;
      let angAccRoll = 0;

      // Torque from off-center shifting internal weight (r_load x (g - a_chest))
      this.tmpVec.set(
        this.tmpLocalGrav.x - this.tmpLocalAcc.x * 0.75,
        this.tmpLocalGrav.y - this.tmpLocalAcc.y * 0.75,
        this.tmpLocalGrav.z - this.tmpLocalAcc.z * 0.75
      );
      angAccRoll += this.loadX * this.tmpVec.y * 2.2;
      angAccYaw += (-this.loadX * this.tmpVec.z + this.loadZ * this.tmpVec.x) * 2.8;
      angAccPitch += -this.loadZ * this.tmpVec.y * 2.4;

      // 3. Asymmetric Dual-D-Ring Slack-Strap Forces + Real r x F Torques
      this.angVelLocal.set(this.pitchVel, this.yawVel, this.rollVel);
      this.angVelWorld.copy(this.angVelLocal).applyQuaternion(this.bagWorldQ);

      const applyStrapTether = (
        ringX: number,
        anchorPosW: THREE.Vector3,
        slackLen: number,
        stiffness: number,
        damping: number
      ) => {
        this.ringOffsetLocal.set(ringX, RING_LOCAL_Y, RING_LOCAL_Z);
        this.ringOffsetWorld.copy(this.ringOffsetLocal).applyQuaternion(this.bagWorldQ);
        this.ringWorld.copy(this.worldPos).add(this.ringOffsetWorld);

        this.strapDirWorld.copy(anchorPosW).sub(this.ringWorld);
        const dist = this.strapDirWorld.length();
        if (dist <= slackLen || dist < 1e-5) {
          return; // Strap is slack — free ballistic arc!
        }

        this.strapDirWorld.divideScalar(dist);
        const stretch = dist - slackLen;

        // World velocity of this specific D-ring = bagVel + w x r
        this.ringVelWorld.crossVectors(this.angVelWorld, this.ringOffsetWorld).add(this.worldVel);
        this.tmpVec.copy(this.anchorVel).sub(this.ringVelWorld);
        const relAlongStrap = this.tmpVec.dot(this.strapDirWorld);

        // Tension-only webbing force (cannot push)
        const forceMag = Math.max(0, stiffness * stretch + damping * relAlongStrap);
        this.strapForceWorld.copy(this.strapDirWorld).multiplyScalar(forceMag);

        // Linear acceleration = F / m
        this.worldVel.addScaledVector(this.strapForceWorld, subDt / BAG_MASS);

        // Rotational torque = r x F (converted to bag local inertia frame)
        this.strapTorqueWorld.crossVectors(this.ringOffsetWorld, this.strapForceWorld);
        this.strapTorqueLocal.copy(this.strapTorqueWorld).applyQuaternion(this.bagInvQ);

        // Approximate principal moments of inertia of packed cylindrical duffel (keep Z-roll stable & horizontal)
        angAccPitch += this.strapTorqueLocal.x / 0.068;
        angAccYaw += this.strapTorqueLocal.y / 0.145;
        angAccRoll += this.strapTorqueLocal.z / 0.42;
      };

      const strapScale = isRagdoll ? 0.72 : 1.0;
      applyStrapTether(PLUS_RING_LOCAL_X, this.plusAnchorWorld, this.plusStrapSlackLen, 520 * strapScale, 32 * strapScale);
      applyStrapTether(MINUS_RING_LOCAL_X, this.minusAnchorWorld, this.minusStrapSlackLen, 450 * strapScale, 28 * strapScale);

      // Shoulder-sling yoke tension (supports static bag weight cleanly at rest without sideways torque)
      this.strapDirWorld.copy(this.yokeWorld).sub(this.worldPos);
      const yokeDist = this.strapDirWorld.length();
      if (yokeDist > this.yokeRestLen && yokeDist > 1e-5) {
        this.strapDirWorld.divideScalar(yokeDist);
        const yokeStretch = yokeDist - this.yokeRestLen;
        this.tmpVec2.copy(this.anchorVel).sub(this.worldVel);
        const yokeRelVel = this.tmpVec2.dot(this.strapDirWorld);
        const yokeForce = Math.max(
          0,
          slingStiffness * strapScale * yokeStretch + 95 * strapScale * yokeRelVel
        );
        this.worldVel.addScaledVector(this.strapDirWorld, (yokeForce * subDt) / BAG_MASS);
      }

      // Gentle horizontal/depth webbing centering toward rest anchor + velocity damping
      this.tmpVec.copy(this.anchorWorld).sub(this.worldPos);
      const anchorDist = this.tmpVec.length();
      this.tmpVec2.copy(this.anchorVel).sub(this.worldVel);
      if (anchorDist > 0.004) {
        const pull = (anchorDist - 0.004) * (isRagdoll ? 22 : 42);
        this.worldVel.addScaledVector(this.tmpVec, (pull / Math.max(0.02, anchorDist)) * subDt);
      }
      this.worldVel.addScaledVector(this.tmpVec2, (isRagdoll ? 3.2 : 6.4) * subDt);

      // Subtle webbing twist alignment & inertial turn whip (keep roll firmly near horizontal!)
      const leanOut = Math.max(0, -this.tmpLocalGrav.z / PHYSICS_CONSTANTS.GRAVITY);
      const restPitch = leanOut * 0.22;
      const twistRestRoll = THREE.MathUtils.clamp(-yawRate * 0.014, -0.12, 0.12);
      const twistRestYaw = THREE.MathUtils.clamp(yawRate * 0.036, -0.36, 0.36);

      angAccPitch += 18 * (restPitch - this.pitch) - 3.6 * this.pitchVel;
      angAccRoll += 52 * (twistRestRoll - this.roll) - 6.2 * this.rollVel;
      angAccYaw += 16 * (twistRestYaw - this.yaw) - 3.4 * this.yawVel;

      this.pitchVel = THREE.MathUtils.clamp(this.pitchVel + angAccPitch * subDt, -14, 14);
      this.rollVel = THREE.MathUtils.clamp(this.rollVel + angAccRoll * subDt, -8, 8);
      this.yawVel = THREE.MathUtils.clamp(this.yawVel + angAccYaw * subDt, -14, 14);

      this.pitch = THREE.MathUtils.clamp(this.pitch + this.pitchVel * subDt, -MAX_PITCH, MAX_PITCH);
      this.roll = THREE.MathUtils.clamp(this.roll + this.rollVel * subDt, MIN_ROLL, MAX_ROLL);
      this.yaw = THREE.MathUtils.clamp(this.yaw + this.yawVel * subDt, -MAX_YAW, MAX_YAW);

      // 4. Integrate world position
      this.worldPos.addScaledVector(this.worldVel, subDt);

      // 5. Enforce hard webbing tether limit
      this.enforceTetherLimit();

      // 6. Collide bag multi-sphere hull with world, torso, glutes & both thighs
      this.resolveWorldAndBodyCollisions(world, subDt);

      // 7. Re-enforce strap limit after collision push-out
      this.enforceTetherLimit();
    }

    // Convert resolved world offset back into chest-local coordinates
    this.tmpVec.copy(this.worldPos).sub(this.anchorWorld).applyQuaternion(this.chestInvQ);
    const swayX = THREE.MathUtils.clamp(this.tmpVec.x, -MAX_TETHER_DIST, MAX_TETHER_DIST);
    const bounceY = THREE.MathUtils.clamp(this.tmpVec.y, -MAX_TETHER_DIST, MAX_TETHER_DIST);
    const swayZ = THREE.MathUtils.clamp(this.tmpVec.z, -MAX_TETHER_DIST, MAX_TETHER_DIST);

    rig.updateDuffelPhysics(this.pitch, this.roll, this.yaw, bounceY, swayX, swayZ, true);
  }

  private enforceTetherLimit(): void {
    this.tmpVec.copy(this.worldPos).sub(this.anchorWorld);
    const dist = this.tmpVec.length();
    if (dist > MAX_TETHER_DIST && dist > 1e-6) {
      this.tmpVec.divideScalar(dist);
      this.worldPos.copy(this.anchorWorld).addScaledVector(this.tmpVec, MAX_TETHER_DIST);
      const outDot = this.worldVel.dot(this.tmpVec);
      if (outDot > 0) {
        const bounceScale = outDot > 0.45 ? 1.08 : 1.0;
        this.worldVel.addScaledVector(this.tmpVec, -outDot * bounceScale);
      }
    }
  }

  private applyContactResponse(
    nx: number,
    ny: number,
    nz: number,
    pen: number,
    sphereOffsetX: number,
    subDt: number,
    surfaceVelX = 0,
    surfaceVelY = 0,
    surfaceVelZ = 0,
    restitution = 0.24,
    friction = 0.28
  ): void {
    if (pen <= 0) return;

    this.worldPos.x += nx * pen;
    this.worldPos.y += ny * pen;
    this.worldPos.z += nz * pen;

    const rvx = this.worldVel.x - surfaceVelX;
    const rvy = this.worldVel.y - surfaceVelY;
    const rvz = this.worldVel.z - surfaceVelZ;
    const vn = rvx * nx + rvy * ny + rvz * nz;

    if (vn < 0) {
      const effRest = -vn > 0.35 ? restitution : 0;
      const impulseN = -(1 + effRest) * vn;
      this.worldVel.x += nx * impulseN;
      this.worldVel.y += ny * impulseN;
      this.worldVel.z += nz * impulseN;

      // Tangential Coulomb friction
      const tx = rvx - vn * nx;
      const ty = rvy - vn * ny;
      const tz = rvz - vn * nz;
      const tLen = Math.hypot(tx, ty, tz);
      if (tLen > 1e-4) {
        const fricDrop = Math.min(tLen, impulseN * friction + tLen * Math.min(0.42, subDt * 5.5));
        this.worldVel.x -= (tx / tLen) * fricDrop;
        this.worldVel.y -= (ty / tLen) * fricDrop;
        this.worldVel.z -= (tz / tLen) * fricDrop;
      }

      // Internal gear slosh reacts to sudden hard slaps
      this.tmpLocalNorm.set(nx, ny, nz).applyQuaternion(this.chestInvQ);
      this.loadVelX += this.tmpLocalNorm.x * impulseN * 0.22;
      this.loadVelZ += this.tmpLocalNorm.z * impulseN * 0.22;
    }

    // Real rigid-body contact torque only on meaningful inward impact (zero resting torque kick)
    const impactSpeed = Math.max(0, -vn - 0.08);
    if (impactSpeed > 0) {
      this.tmpLocalNorm.set(nx, ny, nz).applyQuaternion(this.chestInvQ);
      const impactMag = impactSpeed * 0.65;
      if (Math.abs(sphereOffsetX) > 0.02) {
        this.yawVel += sphereOffsetX * this.tmpLocalNorm.z * impactMag * 12;
        this.rollVel += sphereOffsetX * this.tmpLocalNorm.y * impactMag * 4.2;
      }
      this.pitchVel += (this.tmpLocalNorm.y * 0.9 - this.tmpLocalNorm.z * 0.65) * impactMag * 3.8;
    }
  }

  private resolveWorldAndBodyCollisions(world: PhysicsWorldData, subDt: number): void {
    this.bagLocalEuler.set(this.pitch, this.yaw, 0.14 + this.roll, 'YXZ');
    this.bagLocalQ.setFromEuler(this.bagLocalEuler);
    this.bagWorldQ.copy(this.chestWorldQ).multiply(this.bagLocalQ);

    // Ensure torso/pelvis self-collision spheres sit just inside the resting bag surface so idle never overlaps
    const maxBodyRadiusFor = (centerW: THREE.Vector3, nominalRadius: number) => {
      const restDist = centerW.distanceTo(this.anchorWorld);
      return Math.min(nominalRadius, Math.max(0.06, restDist - SPHERE_RADII[0] - 0.008));
    };
    const torsoBackRadius = maxBodyRadiusFor(this.torsoBackPos, 0.118);
    const lowerBackRadius = maxBodyRadiusFor(this.lowerBackPos, 0.114);
    const pelvisRadius = maxBodyRadiusFor(this.pelvisWorldPos, 0.116);

    for (let s = 0; s < SPHERE_OFFSETS_X.length; s++) {
      const offX = SPHERE_OFFSETS_X[s];
      const offZ = SPHERE_OFFSETS_Z[s];
      const radius = SPHERE_RADII[s];

      this.sphereLocal.set(offX, 0, offZ).applyQuaternion(this.bagWorldQ);
      this.sphereWorld.copy(this.worldPos).add(this.sphereLocal);

      // 1. Base Terrain Ground
      const baseFloorY = this.queries.getBaseFloorY(world, this.sphereWorld.x, this.sphereWorld.z);
      if (this.sphereWorld.y - radius < baseFloorY) {
        const pen = baseFloorY - (this.sphereWorld.y - radius);
        this.applyContactResponse(0, 1, 0, pen, offX, subDt, 0, 0, 0, 0.22, 0.42);
        this.sphereWorld.copy(this.worldPos).add(this.sphereLocal);
      }

      // 2. Static World Box Colliders (walls, crates, stairs, side curbs, beams, tunnel)
      for (let i = 0; i < world.colliders.length; i++) {
        const box = world.colliders[i];
        if (
          this.sphereWorld.x + radius <= box.minX ||
          this.sphereWorld.x - radius >= box.maxX ||
          this.sphereWorld.y + radius <= box.minY ||
          this.sphereWorld.y - radius >= box.maxY ||
          this.sphereWorld.z + radius <= box.minZ ||
          this.sphereWorld.z - radius >= box.maxZ
        ) {
          continue;
        }

        const cx = THREE.MathUtils.clamp(this.sphereWorld.x, box.minX, box.maxX);
        const cy = THREE.MathUtils.clamp(this.sphereWorld.y, box.minY, box.maxY);
        const cz = THREE.MathUtils.clamp(this.sphereWorld.z, box.minZ, box.maxZ);
        const dx = this.sphereWorld.x - cx;
        const dy = this.sphereWorld.y - cy;
        const dz = this.sphereWorld.z - cz;
        const dSq = dx * dx + dy * dy + dz * dz;

        if (dSq < radius * radius) {
          let nx = 0;
          let ny = 0;
          let nz = 0;
          let pen = 0;
          if (dSq > 1e-8) {
            const d = Math.sqrt(dSq);
            nx = dx / d;
            ny = dy / d;
            nz = dz / d;
            pen = radius - d;
          } else {
            const dMinX = Math.abs(this.sphereWorld.x - box.minX);
            const dMaxX = Math.abs(box.maxX - this.sphereWorld.x);
            const dMinY = Math.abs(this.sphereWorld.y - box.minY);
            const dMaxY = Math.abs(box.maxY - this.sphereWorld.y);
            const dMinZ = Math.abs(this.sphereWorld.z - box.minZ);
            const dMaxZ = Math.abs(box.maxZ - this.sphereWorld.z);
            const m = Math.min(dMinX, dMaxX, dMinY, dMaxY, dMinZ, dMaxZ);
            if (m === dMaxY) ny = 1;
            else if (m === dMinY) ny = -1;
            else if (m === dMinX) nx = -1;
            else if (m === dMaxX) nx = 1;
            else if (m === dMinZ) nz = -1;
            else nz = 1;
            pen = radius + m;
          }
          this.applyContactResponse(nx, ny, nz, pen, offX, subDt, 0, 0, 0, 0.25, 0.28);
          this.sphereWorld.copy(this.worldPos).add(this.sphereLocal);
        }
      }

      // 3. Swinging Doors (two-way momentum exchange)
      for (let i = 0; i < world.doors.length; i++) {
        const door = world.doors[i];
        if (
          this.sphereWorld.y + radius <= door.baseY ||
          this.sphereWorld.y - radius >= door.baseY + door.height
        ) {
          continue;
        }
        const c = Math.cos(door.angle);
        const sn = Math.sin(door.angle);
        const leafX = door.closedDirX * c + door.closedDirZ * sn;
        const leafZ = -door.closedDirX * sn + door.closedDirZ * c;
        const normX = leafZ;
        const normZ = -leafX;

        const relX = this.sphereWorld.x - door.hingeX;
        const relZ = this.sphereWorld.z - door.hingeZ;
        const along = relX * leafX + relZ * leafZ;
        const perp = relX * normX + relZ * normZ;
        const halfThick = door.thickness * 0.5;

        if (along < -radius || along > door.width + radius || Math.abs(perp) > halfThick + radius) {
          continue;
        }

        const clampedAlong = THREE.MathUtils.clamp(along, 0, door.width);
        const clampedPerp = THREE.MathUtils.clamp(perp, -halfThick, halfThick);
        const dA = along - clampedAlong;
        const dP = perp - clampedPerp;
        const dSq = dA * dA + dP * dP;

        if (dSq < radius * radius) {
          let nx = 0;
          let nz = 0;
          let pen = 0;
          if (dSq > 1e-8) {
            const d = Math.sqrt(dSq);
            const lA = dA / d;
            const lP = dP / d;
            nx = leafX * lA + normX * lP;
            nz = leafZ * lA + normZ * lP;
            pen = radius - d;
          } else {
            const sign = perp >= 0 ? 1 : -1;
            nx = normX * sign;
            nz = normZ * sign;
            pen = radius + halfThick - Math.abs(perp);
          }

          const doorSpeedPerp = door.angularVel * clampedAlong;
          const surfVx = -normX * doorSpeedPerp;
          const surfVz = -normZ * doorSpeedPerp;

          const relIntoDoor =
            (this.worldVel.x - surfVx) * nx + (this.worldVel.z - surfVz) * nz;
          if (relIntoDoor < -0.1 && clampedAlong > 0.08) {
            const pushSign = nx * normX + nz * normZ >= 0 ? 1 : -1;
            const torqueScale = (BAG_MASS / 26) * clampedAlong * Math.min(4.5, -relIntoDoor);
            door.angularVel += pushSign * torqueScale * 0.35;
          }

          this.applyContactResponse(nx, 0, nz, pen, offX, subDt, surfVx, 0, surfVz, 0.28, 0.22);
          this.sphereWorld.copy(this.worldPos).add(this.sphereLocal);
        }
      }

      // 4. Rotating Sweeper Machines
      if (world.sweepers) {
        for (let i = 0; i < world.sweepers.length; i++) {
          const sw = world.sweepers[i];
          const armY = sw.baseY + sw.armHeight;
          const armHalf = sw.armRadius + 0.02;
          if (
            this.sphereWorld.y + radius <= armY - armHalf ||
            this.sphereWorld.y - radius >= armY + armHalf
          ) {
            continue;
          }
          const armDirX = Math.cos(sw.angle);
          const armDirZ = -Math.sin(sw.angle);
          const armPerpX = Math.sin(sw.angle);
          const armPerpZ = Math.cos(sw.angle);
          const relX = this.sphereWorld.x - sw.x;
          const relZ = this.sphereWorld.z - sw.z;
          const along = relX * armDirX + relZ * armDirZ;
          const perp = relX * armPerpX + relZ * armPerpZ;

          if (along < -radius || along > sw.armLength + radius || Math.abs(perp) > armHalf + radius) {
            continue;
          }
          const cAlong = THREE.MathUtils.clamp(along, 0, sw.armLength);
          const cPerp = THREE.MathUtils.clamp(perp, -armHalf, armHalf);
          const dA = along - cAlong;
          const dP = perp - cPerp;
          const dSq = dA * dA + dP * dP;
          if (dSq < radius * radius) {
            const d = Math.sqrt(Math.max(1e-8, dSq));
            const lA = dSq > 1e-8 ? dA / d : 0;
            const lP = dSq > 1e-8 ? dP / d : perp >= 0 ? 1 : -1;
            const nx = armDirX * lA + armPerpX * lP;
            const nz = armDirZ * lA + armPerpZ * lP;
            const pen = radius - d;
            const swVelX = -sw.angularSpeed * cAlong * Math.sin(sw.angle);
            const swVelZ = -sw.angularSpeed * cAlong * Math.cos(sw.angle);
            this.applyContactResponse(nx, 0, nz, pen, offX, subDt, swVelX, 0, swVelZ, 0.42, 0.18);
            this.sphereWorld.copy(this.worldPos).add(this.sphereLocal);
          }
        }
      }

      // 5. Fighting Dummies (standing cylinders & active ragdoll bodies)
      for (let i = 0; i < world.dummies.length; i++) {
        const dummy = world.dummies[i];
        const rag = dummy.getActiveRagdoll?.();
        if (rag && rag.mode !== 'CALM') {
          const push = rag.resolveCylinderObstacle(
            this.sphereWorld.x,
            this.sphereWorld.z,
            radius,
            this.sphereWorld.y - radius,
            this.sphereWorld.y + radius,
            0.2
          );
          if (push) {
            const pen = Math.hypot(push.pushX, push.pushZ);
            if (pen > 1e-5) {
              this.applyContactResponse(
                push.pushX / pen,
                0,
                push.pushZ / pen,
                pen,
                offX,
                subDt,
                0,
                0,
                0,
                0.28
              );
              this.sphereWorld.copy(this.worldPos).add(this.sphereLocal);
            }
          }
          continue;
        }

        if (dummy.health <= 0) continue;
        if (
          this.sphereWorld.y + radius <= dummy.baseY ||
          this.sphereWorld.y - radius >= dummy.baseY + dummy.height
        ) {
          continue;
        }
        const dx = this.sphereWorld.x - dummy.x;
        const dz = this.sphereWorld.z - dummy.z;
        const minD = dummy.radius + radius;
        const dSq = dx * dx + dz * dz;
        if (dSq < minD * minD) {
          const d = Math.sqrt(Math.max(1e-8, dSq));
          const nx = d > 1e-4 ? dx / d : 1;
          const nz = d > 1e-4 ? dz / d : 0;
          const pen = minD - d;
          const relIn = -(this.worldVel.x * nx + this.worldVel.z * nz);
          if (relIn > 1.2 && dummy.applyExternalNudge) {
            dummy.applyExternalNudge(-nx * pen * 0.4, -nz * pen * 0.4, this.worldVel.x * 0.25, this.worldVel.z * 0.25);
          }
          this.applyContactResponse(nx, 0, nz, pen, offX, subDt, 0, 0, 0, 0.26);
          this.sphereWorld.copy(this.worldPos).add(this.sphereLocal);
        }
      }

      // 6. Self-collision against torso, lower back, glutes & pumping thighs (creates authentic hip/leg bumps!)
      const pushOutBodySphere = (bodyCenter: THREE.Vector3, bodyRadius: number, bounce = 0.24) => {
        const dx = this.sphereWorld.x - bodyCenter.x;
        const dy = this.sphereWorld.y - bodyCenter.y;
        const dz = this.sphereWorld.z - bodyCenter.z;
        const minDist = radius + bodyRadius;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < minDist * minDist && dSq > 1e-8) {
          const d = Math.sqrt(dSq);
          const pen = minDist - d;
          this.applyContactResponse(
            dx / d,
            dy / d,
            dz / d,
            pen,
            offX,
            subDt,
            this.anchorVel.x,
            this.anchorVel.y,
            this.anchorVel.z,
            bounce,
            0.22
          );
          this.sphereWorld.copy(this.worldPos).add(this.sphereLocal);
        }
      };

      pushOutBodySphere(this.torsoBackPos, torsoBackRadius, 0.22);
      pushOutBodySphere(this.lowerBackPos, lowerBackRadius, 0.26);
      pushOutBodySphere(this.pelvisWorldPos, pelvisRadius, 0.28);

      // Upper & mid thighs (striding/kicking/vaulting legs slap/deflect the hanging bag asymmetrically!)
      this.thighSamplePos.lerpVectors(this.lHipWorldPos, this.lKneeWorldPos, 0.34);
      pushOutBodySphere(this.thighSamplePos, 0.088, 0.34);
      this.thighSamplePos.lerpVectors(this.rHipWorldPos, this.rKneeWorldPos, 0.34);
      pushOutBodySphere(this.thighSamplePos, 0.088, 0.34);
    }
  }
}
