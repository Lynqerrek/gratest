import * as THREE from 'three';
import {
  normalizeAngle,
  PHYSICS_CONSTANTS,
  PhysicsEngine,
  shortestAngleDiff,
} from '../physics';
import { FightingDummy, HitBodyPart, HitBodyPartPoints } from '../types';
import {
  CombatContext,
  CombatRuntimeState,
  createHitBodyPartPoints,
  HIT_BODY_PARTS,
} from './types';

const { PLAYER_RADIUS } = PHYSICS_CONSTANTS;

/**
 * Handles soft-lock target acquisition, multi-part dummy sampling, camera-cone
 * part scoring, soft-lock yaw biasing, edge-gap distance measurement, and door proximity.
 */
export class TargetLockController {
  private readonly combatPartsTmp: HitBodyPartPoints = createHitBodyPartPoints();
  private readonly bestPartsTmp: HitBodyPartPoints = createHitBodyPartPoints();
  private readonly combatHeadTmp = new THREE.Vector3();
  private readonly combatChestTmp = new THREE.Vector3();
  private readonly combatCamFwdTmp = new THREE.Vector3();
  private readonly combatCandDirTmp = new THREE.Vector3();

  public sampleDummyBodyParts(dummy: FightingDummy, out: HitBodyPartPoints): void {
    if (dummy.getCombatBodyPartPoints) {
      dummy.getCombatBodyPartPoints(out);
      return;
    }
    if (dummy.getCombatTargetPoints) {
      dummy.getCombatTargetPoints(this.combatHeadTmp, this.combatChestTmp);
    } else {
      this.combatHeadTmp.set(
        dummy.x + dummy.tiltX * 1.15,
        dummy.baseY + 1.54,
        dummy.z + dummy.tiltZ * 1.15
      );
      this.combatChestTmp.set(
        dummy.x + dummy.tiltX * 0.85,
        dummy.baseY + 1.16,
        dummy.z + dummy.tiltZ * 0.85
      );
    }
    out.HEAD.copy(this.combatHeadTmp);
    out.CHEST.copy(this.combatChestTmp);
    out.STOMACH.set(dummy.x + dummy.tiltX * 0.62, dummy.baseY + 0.90, dummy.z + dummy.tiltZ * 0.62);
    out.L_ARM.set(dummy.x + dummy.tiltX * 0.8, dummy.baseY + 1.14, dummy.z + dummy.tiltZ * 0.8 + 0.22);
    out.R_ARM.set(dummy.x + dummy.tiltX * 0.8, dummy.baseY + 1.14, dummy.z + dummy.tiltZ * 0.8 - 0.22);
    out.L_LEG.set(dummy.x + dummy.tiltX * 0.3, dummy.baseY + 0.46, dummy.z + dummy.tiltZ * 0.3 + 0.12);
    out.R_LEG.set(dummy.x + dummy.tiltX * 0.3, dummy.baseY + 0.46, dummy.z + dummy.tiltZ * 0.3 - 0.12);
  }

  public findCombatTarget(
    state: CombatRuntimeState,
    physics: PhysicsEngine,
    ctx: CombatContext
  ): void {
    const dummies = physics.world.dummies;
    if (!dummies?.length) {
      state.lockedTargetDummy = null;
      state.combatTargetLower = false;
      return;
    }

    // Camera-aligned aim ray forward vector
    this.combatCamFwdTmp.subVectors(ctx.camCurrentLook, ctx.camCurrentPos);
    if (this.combatCamFwdTmp.lengthSq() < 1e-6) {
      const cosP = Math.cos(ctx.camPitch);
      this.combatCamFwdTmp.set(
        Math.sin(ctx.camYaw) * cosP,
        -Math.sin(ctx.camPitch),
        Math.cos(ctx.camYaw) * cosP
      );
    }
    this.combatCamFwdTmp.normalize();

    const fwdX = Math.sin(ctx.currentRotation);
    const fwdZ = Math.cos(ctx.currentRotation);
    const camHorizX = Math.sin(ctx.camYaw);
    const camHorizZ = Math.cos(ctx.camYaw);

    let bestDummy: FightingDummy | null = null;
    let bestPart: HitBodyPart = 'HEAD';
    let bestScore = Infinity;
    let bestX = 0;
    let bestY = 0;
    let bestZ = 0;
    const bestParts = this.bestPartsTmp;

    for (const dummy of dummies) {
      const dummyRag = dummy.getActiveRagdoll?.();
      const isRagdollRecovering = dummyRag?.mode === 'GET_UP';
      const isRagdollLimp = dummyRag?.mode === 'LIMP';
      if (dummy.health <= 0 && !isRagdollRecovering && !isRagdollLimp) continue;
      if (
        dummy.baseY > ctx.pos.y + 2.0 ||
        dummy.baseY + dummy.height < ctx.pos.y - (ctx.grounded ? 0.55 : 1.35)
      ) {
        continue;
      }

      const dx = dummy.x - ctx.pos.x;
      const dz = dummy.z - ctx.pos.z;
      const dist = Math.hypot(dx, dz);
      const maxLockDist = ctx.grounded ? 2.45 : 4.4;
      if (dist > maxLockDist) continue;

      this.sampleDummyBodyParts(dummy, this.combatPartsTmp);

      const playerDot = dist > 1e-4 ? (dx * fwdX + dz * fwdZ) / dist : 1;
      const playerCamDot = dist > 1e-4 ? (dx * camHorizX + dz * camHorizZ) / dist : 1;
      const stickyDummyBonus =
        dummy === state.lockedTargetDummy ? (state.punchTimer > 0 ? 0.14 : 0.04) : 0;

      // Evaluate all 7 body parts: require looking directly along aim ray OR being very near in front
      for (let i = 0; i < HIT_BODY_PARTS.length; i++) {
        const part = HIT_BODY_PARTS[i];
        const pt = this.combatPartsTmp[part];
        this.combatCandDirTmp.subVectors(pt, ctx.camCurrentPos).normalize();
        const camDot = this.combatCandDirTmp.dot(this.combatCamFwdTmp);

        const ptdx = pt.x - ctx.pos.x;
        const ptdz = pt.z - ctx.pos.z;
        const ptDist = Math.hypot(ptdx, ptdz);
        const ptPlayerDot = ptDist > 1e-4 ? (ptdx * fwdX + ptdz * fwdZ) / ptDist : 1;
        const ptPlayerCamDot = ptDist > 1e-4 ? (ptdx * camHorizX + ptdz * camHorizZ) / ptDist : 1;

        const isLowOrRagdoll = isRagdollLimp || isRagdollRecovering || pt.y < ctx.pos.y + 0.90;
        const directLook =
          camDot >= 0.935 && Math.max(playerCamDot, ptPlayerCamDot) >= 0.78;
        const veryNear =
          Math.min(dist, ptDist) <= 1.18 &&
          Math.max(playerCamDot, ptPlayerCamDot) >= 0.50 &&
          camDot >= 0.72;
        const closeLowOrRagdoll =
          isLowOrRagdoll &&
          Math.min(dist, ptDist) <= 1.38 &&
          Math.max(playerDot, ptPlayerDot) >= 0.42 &&
          camDot >= 0.62;
        const airborneAhead =
          !ctx.grounded &&
          Math.max(playerDot, ptPlayerDot) >= 0.65 &&
          Math.max(playerCamDot, ptPlayerCamDot) >= 0.55 &&
          camDot >= 0.75;
        if (!directLook && !veryNear && !closeLowOrRagdoll && !airborneAhead) continue;

        let partBias = 0;
        if (ctx.crouching) {
          partBias =
            part === 'STOMACH'
              ? -0.04
              : part === 'L_LEG' || part === 'R_LEG'
              ? -0.05
              : part === 'CHEST'
              ? 0.02
              : part === 'L_ARM' || part === 'R_ARM'
              ? 0.03
              : 0.14;
        } else {
          partBias =
            part === 'HEAD'
              ? 0
              : part === 'CHEST'
              ? 0.015
              : part === 'STOMACH'
              ? 0.03
              : part === 'L_ARM' || part === 'R_ARM'
              ? 0.042
              : 0.065;
        }
        const stickyPartBonus =
          dummy === state.lockedTargetDummy && part === state.lockedTargetPart ? 0.02 : 0;
        const score =
          (1 - camDot) * 2.4 + dist * 0.24 - stickyDummyBonus - stickyPartBonus + partBias;
        if (score < bestScore) {
          bestScore = score;
          bestDummy = dummy;
          bestPart = part;
          bestX = pt.x;
          bestY = pt.y;
          bestZ = pt.z;
          for (let j = 0; j < HIT_BODY_PARTS.length; j++) {
            const copyPart = HIT_BODY_PARTS[j];
            bestParts[copyPart].copy(this.combatPartsTmp[copyPart]);
          }
        }
      }
    }

    if (bestDummy) {
      state.lockedTargetDummy = bestDummy;
      state.lockedTargetPart = bestPart;
      for (let i = 0; i < HIT_BODY_PARTS.length; i++) {
        const part = HIT_BODY_PARTS[i];
        state.lockedTargetParts[part].copy(bestParts[part]);
      }
      state.lockedTargetHeadWorld.copy(bestParts.HEAD);
      state.lockedTargetChestWorld.copy(bestParts.CHEST);

      const isFloored =
        bestParts.HEAD.y - ctx.pos.y < 0.78 && bestParts.CHEST.y - ctx.pos.y < 0.78;

      if (isFloored) {
        state.lockedTargetWorld.set(bestX, bestY, bestZ);
      } else if (
        state.punchTimer > 0 &&
        (state.punchType === 'LOW_LEG_KICK' || state.punchType === 'LEFT_LOW_LEG_KICK')
      ) {
        state.lockedTargetWorld.copy(
          bestPart === 'R_LEG' ? bestParts.R_LEG : bestParts.L_LEG
        );
      } else if (
        state.punchTimer > 0 &&
        (state.punchType === 'LEFT_BODY_HOOK' ||
          state.punchType === 'RIGHT_BODY_HOOK' ||
          state.punchType === 'LEFT_SHOVEL_HOOK' ||
          state.punchType === 'RIGHT_BODY_CROSS' ||
          state.punchType === 'CLINCH_KNEE' ||
          state.punchType === 'LEFT_CLINCH_KNEE' ||
          state.punchType === 'FRONT_PUSH_KICK' ||
          state.punchType === 'LEFT_FRONT_PUSH_KICK') &&
        (bestPart === 'HEAD' || bestPart === 'CHEST')
      ) {
        state.lockedTargetWorld.copy(bestParts.STOMACH);
      } else if (
        state.punchTimer > 0 &&
        (state.punchType === 'LEFT_UPPERCUT' ||
          state.punchType === 'RIGHT_UPPERCUT' ||
          state.punchType === 'LEFT_OVERHAND' ||
          state.punchType === 'RIGHT_OVERHAND' ||
          state.punchType === 'ROUNDHOUSE_KICK' ||
          state.punchType === 'LEFT_ROUNDHOUSE_KICK') &&
        bestPart === 'CHEST'
      ) {
        state.lockedTargetWorld.copy(bestParts.HEAD);
      } else {
        state.lockedTargetWorld.set(bestX, bestY, bestZ);
      }
      state.combatTargetLower =
        bestParts.HEAD.y - bestDummy.baseY < 1.44 || bestParts.HEAD.y < ctx.pos.y + 1.34;
    } else {
      state.lockedTargetDummy = null;
      state.combatTargetLower = false;
    }
  }

  public getSoftLockYaw(
    state: CombatRuntimeState,
    pos: THREE.Vector3,
    _currentRotation: number,
    camYaw: number,
    stationary: boolean
  ): number {
    let desiredYaw = camYaw;
    if (state.lockedTargetDummy) {
      const dx = state.lockedTargetDummy.x - pos.x;
      const dz = state.lockedTargetDummy.z - pos.z;
      const dist = Math.hypot(dx, dz);
      const toTargetYaw = Math.atan2(dx, dz);
      const yawDiff = shortestAngleDiff(camYaw, toTargetYaw);
      const absDiff = Math.abs(yawDiff);
      const p =
        state.punchTimer > 0
          ? 1 - state.punchTimer / Math.max(0.01, state.punchDuration)
          : 1;
      const coneFade = 1 - THREE.MathUtils.smoothstep(absDiff, 0.35, 1.05);
      const nearBoost = dist <= 1.18 ? 0.14 : 0;
      const baseBias =
        state.punchTimer > 0 && p < 0.55
          ? stationary
            ? 0.46
            : 0.42
          : stationary
          ? 0.24
          : 0.20;
      const lockBias = THREE.MathUtils.clamp((baseBias + nearBoost) * coneFade, 0, 0.58);
      desiredYaw = normalizeAngle(camYaw + yawDiff * lockBias);
    }
    return desiredYaw;
  }

  public getActiveCombatEdgeGap(
    state: CombatRuntimeState,
    physics: PhysicsEngine,
    pos: THREE.Vector3,
    currentRotation: number,
    crouching: boolean
  ): number {
    if (state.lockedTargetDummy) {
      const dist = Math.hypot(
        state.lockedTargetDummy.x - pos.x,
        state.lockedTargetDummy.z - pos.z
      );
      return Math.max(0, dist - state.lockedTargetDummy.radius - PLAYER_RADIUS);
    }
    if (this.isDoorInElbowRange(physics, pos, currentRotation, crouching)) {
      return 0.20;
    }
    // Open-air shadowboxing defaults to mid-boxing range (keeps close-only elbows out)
    return 0.66;
  }

  public getCombatRangeLabel(
    state: CombatRuntimeState,
    physics: PhysicsEngine,
    pos: THREE.Vector3,
    currentRotation: number,
    crouching: boolean
  ): string | undefined {
    if ((state.attackModeActive || state.punchTimer > 0) && state.lockedTargetDummy) {
      const gap = this.getActiveCombatEdgeGap(state, physics, pos, currentRotation, crouching);
      return gap <= 0.44
        ? `In Pocket · ${gap.toFixed(2)}m`
        : gap <= 0.98
        ? `Boxing Range · ${gap.toFixed(2)}m`
        : `Outer Range · ${gap.toFixed(2)}m`;
    }
    return undefined;
  }

  private isDoorInElbowRange(
    physics: PhysicsEngine,
    pos: THREE.Vector3,
    currentRotation: number,
    crouching: boolean
  ): boolean {
    const fwdX = Math.sin(currentRotation);
    const fwdZ = Math.cos(currentRotation);
    const heightMin = pos.y + 0.35;
    const heightMax = pos.y + (crouching ? 1.25 : 1.82);

    const probeX = pos.x + fwdX * 0.56;
    const probeZ = pos.z + fwdZ * 0.56;
    for (const door of physics.world.doors) {
      if (heightMax < door.baseY || heightMin > door.baseY + door.height) continue;
      const c = Math.cos(door.angle);
      const s = Math.sin(door.angle);
      const leafX = door.closedDirX * c + door.closedDirZ * s;
      const leafZ = -door.closedDirX * s + door.closedDirZ * c;
      const normX = leafZ;
      const normZ = -leafX;
      const relX = probeX - door.hingeX;
      const relZ = probeZ - door.hingeZ;
      const proj = relX * leafX + relZ * leafZ;
      const perp = relX * normX + relZ * normZ;
      if (proj >= 0.08 && proj <= door.width + 0.08 && Math.abs(perp) <= 0.36) {
        return true;
      }
    }
    return false;
  }
}
