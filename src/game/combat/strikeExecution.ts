import * as THREE from 'three';
import {
  normalizeAngle,
  PHYSICS_CONSTANTS,
  PhysicsEngine,
  shortestAngleDiff,
} from '../physics';
import { isLegStrikeType, PunchStrikeType } from '../types';
import { ImpactEvaluator } from './impactEvaluator';
import { StrikeSelector } from './strikeSelector';
import { TargetLockController } from './targetLock';
import {
  canEnterCombatMode,
  canPerformAirKick,
  CombatContext,
  CombatRuntimeState,
} from './types';

const { PLAYER_RADIUS } = PHYSICS_CONSTANTS;

/**
 * Handles active strike lifecycle: attack input queuing, strike initiation,
 * lunge velocity computation, hit-stop timing, target rotation tracking,
 * pocket collision clamping, and combo chaining.
 */
export class StrikeExecutionController {
  public handlePrimaryAttackPressed(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    strikeSelector: StrikeSelector,
    physics: PhysicsEngine,
    ctx: CombatContext
  ): void {
    if (!state.attackModeHeld || !canEnterCombatMode(ctx)) return;
    if (state.punchTimer > 0) {
      const p = 1 - state.punchTimer / Math.max(0.01, state.punchDuration);
      if (p >= 0.20) {
        state.punchQueued = true;
        state.punchQueuedKind = 'punch';
      }
    } else {
      const nextStrike = strikeSelector.selectNextStrike(
        state,
        targetLock,
        physics,
        ctx,
        state.punchComboWindowTimer > 0
      );
      this.startPunch(state, targetLock, physics, ctx, nextStrike);
    }
  }

  public handleKickAttackPressed(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    strikeSelector: StrikeSelector,
    physics: PhysicsEngine,
    ctx: CombatContext
  ): void {
    const canKickNow = canEnterCombatMode(ctx) || canPerformAirKick(ctx);
    if (!canKickNow) return;
    if (state.punchTimer > 0) {
      const p = 1 - state.punchTimer / Math.max(0.01, state.punchDuration);
      if (p >= 0.20) {
        state.punchQueued = true;
        state.punchQueuedKind = 'kick';
      }
    } else {
      const nextKick = strikeSelector.selectNextKickStrike(state, targetLock, physics, ctx);
      this.startPunch(state, targetLock, physics, ctx, nextKick);
    }
  }

  public startPunch(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    physics: PhysicsEngine,
    ctx: CombatContext,
    type: PunchStrikeType
  ): void {
    const isKickOrKnee = isLegStrikeType(type);
    const canStart = canEnterCombatMode(ctx) || (isKickOrKnee && canPerformAirKick(ctx));
    if (!canStart) return;
    if (!ctx.infiniteStamina && (ctx.exhaustedTimer > 0 || ctx.stamina <= 0.1)) return;
    if (!state.lockedTargetDummy) {
      targetLock.findCombatTarget(state, physics, ctx);
    }

    // Pause stamina regeneration during strike; actual stamina drain matches damage landed 1:1
    if (!ctx.infiniteStamina) {
      state.punchStaminaDelay = 0.60;
    }

    state.punchType = type;
    const isKnee = type === 'CLINCH_KNEE' || type === 'LEFT_CLINCH_KNEE';
    const isLowKick = type === 'LOW_LEG_KICK' || type === 'LEFT_LOW_LEG_KICK';
    const isPushKick = type === 'FRONT_PUSH_KICK' || type === 'LEFT_FRONT_PUSH_KICK';
    const isRoundhouse = type === 'ROUNDHOUSE_KICK' || type === 'LEFT_ROUNDHOUSE_KICK';
    const isStomp = type === 'STOMP' || type === 'LEFT_STOMP';
    const isDownBackfist =
      type === 'RIGHT_DOWN_BACKFIST' || type === 'LEFT_DOWN_BACKFIST';

    state.punchDuration =
      type === 'JAB'
        ? 0.26
        : type === 'RIGHT_ELBOW'
        ? 0.33
        : type === 'LEFT_ELBOW'
        ? 0.35
        : type === 'RIGHT_CROSS' || type === 'RIGHT_BODY_CROSS'
        ? 0.34
        : type === 'LEFT_BODY_HOOK' || type === 'LEFT_SHOVEL_HOOK'
        ? 0.36
        : type === 'RIGHT_BODY_HOOK' || isKnee
        ? 0.38
        : type === 'LEFT_UPPERCUT'
        ? 0.37
        : type === 'RIGHT_UPPERCUT'
        ? 0.39
        : type === 'LEFT_HOOK'
        ? 0.38
        : type === 'RIGHT_HOOK'
        ? 0.40
        : isLowKick || isStomp
        ? 0.42
        : isPushKick || type === 'LEFT_OVERHAND'
        ? 0.44
        : isDownBackfist
        ? 0.54
        : isRoundhouse
        ? 0.48
        : 0.46; // RIGHT_OVERHAND
    state.punchTimer = state.punchDuration;
    state.punchQueued = false;
    state.punchHitApplied = false;
    state.punchHitStopTimer = 0;
    state.punchComboWindowTimer = 0.90;
    ctx.onClearIdleQuirk();
    state.attackModeActive = canEnterCombatMode(ctx);
    state.combatStrikeId++;

    if (state.lockedTargetDummy) {
      const isFlooredTarget =
        state.lockedTargetHeadWorld.y - ctx.pos.y < 0.78 &&
        state.lockedTargetChestWorld.y - ctx.pos.y < 0.78;
      if (isFlooredTarget) {
        state.lockedTargetWorld.copy(state.lockedTargetParts[state.lockedTargetPart]);
      } else if (isLowKick) {
        state.lockedTargetWorld.copy(
          state.lockedTargetPart === 'R_LEG'
            ? state.lockedTargetParts.R_LEG
            : state.lockedTargetParts.L_LEG
        );
      } else if (
        (type === 'LEFT_BODY_HOOK' ||
          type === 'RIGHT_BODY_HOOK' ||
          type === 'LEFT_SHOVEL_HOOK' ||
          type === 'RIGHT_BODY_CROSS' ||
          isKnee ||
          isPushKick) &&
        (state.lockedTargetPart === 'HEAD' || state.lockedTargetPart === 'CHEST')
      ) {
        state.lockedTargetWorld.copy(state.lockedTargetParts.STOMACH);
      } else if (
        isRoundhouse &&
        state.lockedTargetPart === 'CHEST'
      ) {
        state.lockedTargetWorld.copy(state.lockedTargetParts.HEAD);
      } else {
        state.lockedTargetWorld.copy(state.lockedTargetParts[state.lockedTargetPart]);
      }
    }

    let nextRotation = ctx.currentRotation;
    if (state.lockedTargetDummy) {
      const aimX = isDownBackfist ? state.lockedTargetWorld.x : state.lockedTargetDummy.x;
      const aimZ = isDownBackfist ? state.lockedTargetWorld.z : state.lockedTargetDummy.z;
      const toTargetYaw = Math.atan2(aimX - ctx.pos.x, aimZ - ctx.pos.z);
      const yawDiff = shortestAngleDiff(nextRotation, toTargetYaw);
      nextRotation = normalizeAngle(nextRotation + yawDiff * (isKickOrKnee ? 0.94 : isDownBackfist ? 0.92 : 0.86));
    } else {
      const yawDiff = shortestAngleDiff(nextRotation, ctx.camYaw);
      nextRotation = normalizeAngle(nextRotation + yawDiff * 0.65);
    }
    ctx.setRotation(nextRotation);

    const fwdX = Math.sin(nextRotation);
    const fwdZ = Math.cos(nextRotation);
    const crouchScale = ctx.crouching ? 0.65 : 1.0;

    const baseLunge =
      type === 'RIGHT_OVERHAND' || type === 'LEFT_OVERHAND'
        ? 2.85
        : type === 'RIGHT_CROSS' || type === 'RIGHT_BODY_CROSS'
        ? 2.50
        : isRoundhouse
        ? 2.25
        : isKnee
        ? 2.10
        : isStomp
        ? 1.75
        : isDownBackfist
        ? 1.85
        : isKickOrKnee
        ? 2.15
        : type === 'RIGHT_UPPERCUT' || type === 'LEFT_UPPERCUT'
        ? 2.25
        : type === 'RIGHT_HOOK' ||
          type === 'LEFT_HOOK' ||
          type === 'RIGHT_BODY_HOOK' ||
          type === 'LEFT_BODY_HOOK' ||
          type === 'LEFT_SHOVEL_HOOK'
        ? 2.25
        : type === 'JAB'
        ? 2.05
        : 1.95;

    let lungeSpd = baseLunge;
    if (state.lockedTargetDummy) {
      const dist = Math.hypot(
        state.lockedTargetDummy.x - ctx.pos.x,
        state.lockedTargetDummy.z - ctx.pos.z
      );
      const surfaceGap = Math.max(0, dist - state.lockedTargetDummy.radius);
      const idealPocket =
        type === 'RIGHT_ELBOW' ||
        type === 'LEFT_ELBOW' ||
        isKnee ||
        isStomp ||
        isDownBackfist ||
        type === 'RIGHT_UPPERCUT' ||
        type === 'LEFT_UPPERCUT' ||
        type === 'RIGHT_BODY_HOOK' ||
        type === 'LEFT_BODY_HOOK' ||
        type === 'LEFT_SHOVEL_HOOK'
          ? 0.40
          : type === 'RIGHT_HOOK' ||
            type === 'LEFT_HOOK' ||
            type === 'LEFT_OVERHAND' ||
            type === 'RIGHT_OVERHAND'
          ? 0.48
          : isKickOrKnee
          ? 0.66
          : 0.54;
      const gapDelta = Math.max(0, surfaceGap - idealPocket);
      const steppingIn = ctx.hasActiveMoveInput && ctx.lastMoveFwd > 0.25;

      if (isKickOrKnee) {
        // GTA SA committed kick step-in during chamber/drive, then plant on extension
        const kickClose = THREE.MathUtils.clamp(gapDelta * 1.95, 0, 0.75);
        lungeSpd =
          surfaceGap <= idealPocket + 0.05
            ? isStomp
              ? 0.75
              : 1.25
            : Math.min(isStomp ? 2.15 : 2.75, baseLunge * (steppingIn ? 1.08 : 0.96) + kickClose);
      } else if (isDownBackfist) {
        const partDist = Math.hypot(
          state.lockedTargetWorld.x - ctx.pos.x,
          state.lockedTargetWorld.z - ctx.pos.z
        );
        const downIdealPocket = 0.54;
        const downGapDelta = Math.max(0, partDist - downIdealPocket);
        const downClose = THREE.MathUtils.clamp(downGapDelta * 2.75, 0, 1.45);
        lungeSpd =
          partDist <= downIdealPocket + 0.05
            ? 0.45
            : Math.min(3.35, baseLunge * (steppingIn ? 1.08 : 0.96) + downClose);
      } else {
        const punchClose = THREE.MathUtils.clamp(gapDelta * 2.55, 0, 0.95);
        lungeSpd =
          surfaceGap <= idealPocket + 0.05
            ? 1.38
            : Math.min(3.35, baseLunge * (steppingIn ? 1.08 : 0.96) + punchClose);
      }
    }

    if (!ctx.grounded) {
      lungeSpd = 0;
    } else {
      lungeSpd *= crouchScale;
    }
    state.punchLungeVelX = fwdX * lungeSpd;
    state.punchLungeVelZ = fwdZ * lungeSpd;
  }

  public stepActiveStrike(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    strikeSelector: StrikeSelector,
    impactEvaluator: ImpactEvaluator,
    physics: PhysicsEngine,
    ctx: CombatContext,
    dt: number
  ): void {
    if (state.punchTimer > 0) {
      let combatDt = dt;
      if (state.punchHitStopTimer > 0) {
        state.punchHitStopTimer = Math.max(0, state.punchHitStopTimer - dt);
        combatDt = dt * 0.16;
      }

      state.punchTimer = Math.max(0, state.punchTimer - combatDt);
      const p = 1 - state.punchTimer / Math.max(0.01, state.punchDuration);
      if (p < 0.085 && !state.punchHitApplied) {
        strikeSelector.adaptEarlyLegStrikeIfNeeded(state, targetLock, physics, ctx);
      }
      const isKickOrKnee = isLegStrikeType(state.punchType);
      const isKnee = state.punchType === 'CLINCH_KNEE' || state.punchType === 'LEFT_CLINCH_KNEE';
      const isLowKick = state.punchType === 'LOW_LEG_KICK' || state.punchType === 'LEFT_LOW_LEG_KICK';
      const isPushKick = state.punchType === 'FRONT_PUSH_KICK' || state.punchType === 'LEFT_FRONT_PUSH_KICK';
      const isRoundhouse = state.punchType === 'ROUNDHOUSE_KICK' || state.punchType === 'LEFT_ROUNDHOUSE_KICK';
      const isStomp = state.punchType === 'STOMP' || state.punchType === 'LEFT_STOMP';
      const isDownBackfist =
        state.punchType === 'RIGHT_DOWN_BACKFIST' ||
        state.punchType === 'LEFT_DOWN_BACKFIST';

      const hitPeak =
        state.punchType === 'JAB'
          ? 0.24
          : state.punchType === 'RIGHT_ELBOW' || state.punchType === 'LEFT_ELBOW'
          ? 0.29
          : isKnee
          ? 0.30
          : state.punchType === 'RIGHT_CROSS' || state.punchType === 'RIGHT_BODY_CROSS'
          ? 0.28
          : state.punchType === 'LEFT_SHOVEL_HOOK'
          ? 0.30
          : state.punchType === 'RIGHT_BODY_HOOK' || state.punchType === 'LEFT_BODY_HOOK'
          ? 0.31
          : state.punchType === 'RIGHT_UPPERCUT' || state.punchType === 'LEFT_UPPERCUT'
          ? 0.32
          : isLowKick
          ? 0.33
          : isPushKick || isStomp
          ? 0.34
          : isDownBackfist
          ? 0.36
          : state.punchType === 'RIGHT_OVERHAND' ||
            state.punchType === 'LEFT_OVERHAND' ||
            isRoundhouse
          ? 0.37
          : 0.33;
      if (!state.punchHitApplied && p < hitPeak && state.lockedTargetDummy) {
        const trackX = isDownBackfist ? state.lockedTargetWorld.x : state.lockedTargetDummy.x;
        const trackZ = isDownBackfist ? state.lockedTargetWorld.z : state.lockedTargetDummy.z;
        const toTargetYaw = Math.atan2(trackX - ctx.pos.x, trackZ - ctx.pos.z);
        const trackYawDiff = shortestAngleDiff(ctx.currentRotation, toTargetYaw);
        const trackRate = isKickOrKnee ? 11.5 : isDownBackfist ? 9.0 : 5.5;
        ctx.setRotation(
          normalizeAngle(
            ctx.currentRotation + trackYawDiff * Math.min(1, combatDt * trackRate)
          )
        );
      }
      if (!state.punchHitApplied) {
        if (isKickOrKnee) {
          if (p >= 0.15) {
            impactEvaluator.evaluateLegStrikeStep(state, targetLock, physics, ctx, p, hitPeak);
          }
        } else if (p >= hitPeak) {
          impactEvaluator.evaluatePunchImpact(state, targetLock, physics, ctx);
        }
      }

      // Step forward decisively during windup/chamber & drive, then plant into follow-through
      const lungeDamp = isKickOrKnee
        ? p < 0.30
          ? 3.2
          : 11.5
        : p < hitPeak + 0.06
        ? isDownBackfist
          ? 2.6
          : 3.4
        : 11.0;
      state.punchLungeVelX = THREE.MathUtils.damp(state.punchLungeVelX, 0, lungeDamp, combatDt);
      state.punchLungeVelZ = THREE.MathUtils.damp(state.punchLungeVelZ, 0, lungeDamp, combatDt);

      // Prevent lunging inward through locked target capsule (or past laying target part)
      if (state.lockedTargetDummy) {
        const blockX = isDownBackfist ? state.lockedTargetWorld.x : state.lockedTargetDummy.x;
        const blockZ = isDownBackfist ? state.lockedTargetWorld.z : state.lockedTargetDummy.z;
        const dx = blockX - ctx.pos.x;
        const dz = blockZ - ctx.pos.z;
        const dist = Math.hypot(dx, dz);
        const minPocket = isDownBackfist
          ? 0.48
          : PLAYER_RADIUS + state.lockedTargetDummy.radius + 0.06;
        if (dist <= minPocket && dist > 1e-4) {
          const nx = dx / dist;
          const nz = dz / dist;
          const inward = state.punchLungeVelX * nx + state.punchLungeVelZ * nz;
          if (inward > 0) {
            state.punchLungeVelX -= nx * inward;
            state.punchLungeVelZ -= nz * inward;
          }
        }
      }

      if ((state.punchQueued && p >= 0.80) || state.punchTimer === 0) {
        const canChainStamina = ctx.infiniteStamina || ctx.exhaustedTimer <= 0;
        const canChainInput = state.attackModeHeld || state.punchQueuedKind === 'kick';
        const shouldChain =
          state.punchQueued && canChainInput && canEnterCombatMode(ctx) && canChainStamina;
        const queuedKind = state.punchQueuedKind;
        state.punchQueued = false;
        state.punchQueuedKind = 'punch';
        if (shouldChain) {
          const nextStrike =
            queuedKind === 'kick'
              ? strikeSelector.selectNextKickStrike(state, targetLock, physics, ctx)
              : strikeSelector.selectNextStrike(state, targetLock, physics, ctx, true);
          this.startPunch(state, targetLock, physics, ctx, nextStrike);
        } else if (state.punchTimer === 0) {
          state.punchLungeVelX = 0;
          state.punchLungeVelZ = 0;
        }
      }
    } else {
      state.punchHitStopTimer = 0;
      state.punchLungeVelX = 0;
      state.punchLungeVelZ = 0;
    }
  }
}
