import { PhysicsEngine } from '../physics';
import { isLegStrikeType, PunchStrikeType } from '../types';
import { TargetLockController } from './targetLock';
import { CombatContext, CombatRuntimeState, STRIKE_RANGE_GATES } from './types';

interface StrikeProfile {
  side: 'L' | 'R';
  idealGap: number;
  level: 'HIGH' | 'BODY' | 'LOW';
  category:
    | 'STRAIGHT'
    | 'HOOK'
    | 'BODY_HOOK'
    | 'UPPERCUT'
    | 'OVERHAND'
    | 'DOWN_BACKFIST'
    | 'ELBOW'
    | 'PUSH_KICK'
    | 'ROUNDHOUSE'
    | 'LOW_KICK'
    | 'KNEE'
    | 'STOMP';
}

const PUNCH_STRIKES: readonly PunchStrikeType[] = [
  'JAB',
  'RIGHT_CROSS',
  'RIGHT_BODY_CROSS',
  'LEFT_HOOK',
  'RIGHT_HOOK',
  'LEFT_BODY_HOOK',
  'RIGHT_BODY_HOOK',
  'LEFT_SHOVEL_HOOK',
  'LEFT_UPPERCUT',
  'RIGHT_UPPERCUT',
  'LEFT_OVERHAND',
  'RIGHT_OVERHAND',
  'LEFT_DOWN_BACKFIST',
  'RIGHT_DOWN_BACKFIST',
  'LEFT_ELBOW',
  'RIGHT_ELBOW',
];

const KICK_STRIKES: readonly PunchStrikeType[] = [
  'FRONT_PUSH_KICK',
  'LEFT_FRONT_PUSH_KICK',
  'ROUNDHOUSE_KICK',
  'LEFT_ROUNDHOUSE_KICK',
  'LOW_LEG_KICK',
  'LEFT_LOW_LEG_KICK',
  'CLINCH_KNEE',
  'LEFT_CLINCH_KNEE',
  'STOMP',
  'LEFT_STOMP',
];

const STRIKE_PROFILES: Record<PunchStrikeType, StrikeProfile> = {
  JAB: { side: 'L', idealGap: 1.05, level: 'HIGH', category: 'STRAIGHT' },
  RIGHT_CROSS: { side: 'R', idealGap: 1.08, level: 'HIGH', category: 'STRAIGHT' },
  RIGHT_BODY_CROSS: { side: 'R', idealGap: 1.02, level: 'BODY', category: 'STRAIGHT' },
  LEFT_HOOK: { side: 'L', idealGap: 0.66, level: 'HIGH', category: 'HOOK' },
  RIGHT_HOOK: { side: 'R', idealGap: 0.66, level: 'HIGH', category: 'HOOK' },
  LEFT_BODY_HOOK: { side: 'L', idealGap: 0.56, level: 'BODY', category: 'BODY_HOOK' },
  RIGHT_BODY_HOOK: { side: 'R', idealGap: 0.56, level: 'BODY', category: 'BODY_HOOK' },
  LEFT_SHOVEL_HOOK: { side: 'L', idealGap: 0.54, level: 'BODY', category: 'BODY_HOOK' },
  LEFT_UPPERCUT: { side: 'L', idealGap: 0.42, level: 'HIGH', category: 'UPPERCUT' },
  RIGHT_UPPERCUT: { side: 'R', idealGap: 0.42, level: 'HIGH', category: 'UPPERCUT' },
  LEFT_OVERHAND: { side: 'L', idealGap: 1.02, level: 'HIGH', category: 'OVERHAND' },
  RIGHT_OVERHAND: { side: 'R', idealGap: 1.02, level: 'HIGH', category: 'OVERHAND' },
  LEFT_DOWN_BACKFIST: { side: 'L', idealGap: 0.50, level: 'LOW', category: 'DOWN_BACKFIST' },
  RIGHT_DOWN_BACKFIST: { side: 'R', idealGap: 0.50, level: 'LOW', category: 'DOWN_BACKFIST' },
  LEFT_ELBOW: { side: 'L', idealGap: 0.26, level: 'HIGH', category: 'ELBOW' },
  RIGHT_ELBOW: { side: 'R', idealGap: 0.26, level: 'HIGH', category: 'ELBOW' },
  FRONT_PUSH_KICK: { side: 'R', idealGap: 0.96, level: 'BODY', category: 'PUSH_KICK' },
  LEFT_FRONT_PUSH_KICK: { side: 'L', idealGap: 0.96, level: 'BODY', category: 'PUSH_KICK' },
  ROUNDHOUSE_KICK: { side: 'R', idealGap: 1.04, level: 'HIGH', category: 'ROUNDHOUSE' },
  LEFT_ROUNDHOUSE_KICK: { side: 'L', idealGap: 1.04, level: 'HIGH', category: 'ROUNDHOUSE' },
  LOW_LEG_KICK: { side: 'R', idealGap: 0.78, level: 'LOW', category: 'LOW_KICK' },
  LEFT_LOW_LEG_KICK: { side: 'L', idealGap: 0.78, level: 'LOW', category: 'LOW_KICK' },
  CLINCH_KNEE: { side: 'R', idealGap: 0.30, level: 'BODY', category: 'KNEE' },
  LEFT_CLINCH_KNEE: { side: 'L', idealGap: 0.30, level: 'BODY', category: 'KNEE' },
  STOMP: { side: 'R', idealGap: 0.44, level: 'LOW', category: 'STOMP' },
  LEFT_STOMP: { side: 'L', idealGap: 0.44, level: 'LOW', category: 'STOMP' },
};

const PRIMARY_PUNCH_POOL: readonly PunchStrikeType[] = [...PUNCH_STRIKES, 'STOMP', 'LEFT_STOMP'];
const FALLBACK_PUNCH_LAYING_CROUCH: readonly PunchStrikeType[] = ['RIGHT_DOWN_BACKFIST', 'LEFT_DOWN_BACKFIST'];
const FALLBACK_PUNCH_LAYING: readonly PunchStrikeType[] = ['STOMP', 'LEFT_STOMP', 'RIGHT_DOWN_BACKFIST', 'LEFT_DOWN_BACKFIST'];
const FALLBACK_PUNCH_CLOSE: readonly PunchStrikeType[] = ['LEFT_ELBOW', 'RIGHT_ELBOW', 'LEFT_UPPERCUT', 'RIGHT_UPPERCUT'];
const FALLBACK_PUNCH_OPEN: readonly PunchStrikeType[] = ['JAB', 'RIGHT_CROSS', 'LEFT_OVERHAND', 'RIGHT_OVERHAND'];

interface TargetSituation {
  edgeGap: number;
  hasDummy: boolean;
  isRagdoll: boolean;
  isRagdollLimp: boolean;
  isRagdollLayingDown: boolean;
  isLowerTarget: boolean;
  isFlooredTarget: boolean;
}

/**
 * Dynamically scores and selects punches/elbows (LMB) and kicks/knees (KeyF)
 * from live distance, target ragdoll/posture state, movement vector, and flow.
 */
export class StrikeSelector {
  private readonly poolTmp: PunchStrikeType[] = [];
  private readonly sitTmp: TargetSituation = {
    edgeGap: 0,
    hasDummy: false,
    isRagdoll: false,
    isRagdollLimp: false,
    isRagdollLayingDown: false,
    isLowerTarget: false,
    isFlooredTarget: false,
  };

  private inspectTargetSituation(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    physics: PhysicsEngine,
    ctx: CombatContext
  ): TargetSituation {
    const edgeGap = targetLock.getActiveCombatEdgeGap(
      state,
      physics,
      ctx.pos,
      ctx.currentRotation,
      ctx.crouching
    );
    const dummy = state.lockedTargetDummy;
    const dummyRag = dummy?.getActiveRagdoll?.() ?? null;
    const isRagdollLimp = Boolean(dummyRag && dummyRag.mode === 'LIMP');
    const isRagdoll = Boolean(
      dummyRag && (dummyRag.mode === 'LIMP' || dummyRag.mode === 'GET_UP')
    );
    let isRagdollLayingDown = false;
    if (dummyRag && isRagdollLimp) {
      const floorY = dummyRag.getGroundBaseY();
      const headH = state.lockedTargetHeadWorld.y - floorY;
      const chestH = state.lockedTargetChestWorld.y - floorY;
      isRagdollLayingDown = headH < 0.78 && chestH < 0.62;
    }
    const isFlooredTarget = Boolean(
      dummy &&
        (isRagdollLayingDown ||
          (state.lockedTargetHeadWorld.y - ctx.pos.y < 0.78 &&
            state.lockedTargetChestWorld.y - ctx.pos.y < 0.78))
    );
    const isLowerTarget = Boolean(dummy && (state.combatTargetLower || isRagdoll));
    const out = this.sitTmp;
    out.edgeGap = edgeGap;
    out.hasDummy = Boolean(dummy);
    out.isRagdoll = isRagdoll;
    out.isRagdollLimp = isRagdollLimp;
    out.isRagdollLayingDown = isRagdollLayingDown;
    out.isLowerTarget = isLowerTarget;
    out.isFlooredTarget = isFlooredTarget;
    return out;
  }

  private isPunchAllowed(
    strike: PunchStrikeType,
    sit: TargetSituation,
    crouching: boolean
  ): boolean {
    const prof = STRIKE_PROFILES[strike];
    if (sit.isRagdollLayingDown) {
      if (crouching) {
        return prof.category === 'DOWN_BACKFIST';
      }
      // Laying ragdoll dummies can be stomped with LMB (like classic GTA) or hit with downward ground punches
      return prof.category === 'STOMP' || prof.category === 'DOWN_BACKFIST';
    }
    if (prof.category === 'DOWN_BACKFIST' || prof.category === 'STOMP') {
      // Stomp & downward backfist drop are exclusively for laying ragdolled dummies
      return false;
    }
    if (sit.edgeGap > 1.62) {
      return (
        strike === 'JAB' ||
        strike === 'RIGHT_CROSS' ||
        strike === 'RIGHT_BODY_CROSS' ||
        strike === 'LEFT_OVERHAND' ||
        strike === 'RIGHT_OVERHAND'
      );
    }
    const gate = STRIKE_RANGE_GATES[strike];
    return sit.edgeGap >= gate.minGap && sit.edgeGap <= gate.maxGap;
  }

  private isKickAllowed(
    strike: PunchStrikeType,
    sit: TargetSituation,
    grounded: boolean,
    crouching: boolean
  ): boolean {
    const prof = STRIKE_PROFILES[strike];
    if (!grounded) {
      // Airborne kicks are flying knee, flying front kick, or jumping roundhouse
      return (
        prof.category === 'KNEE' ||
        prof.category === 'PUSH_KICK' ||
        prof.category === 'ROUNDHOUSE'
      );
    }
    if (sit.isRagdollLayingDown) {
      // Laying ragdoll dummies strictly receive ONLY downward stomps
      return prof.category === 'STOMP';
    }
    if (prof.category === 'STOMP') {
      // Stomp is exclusively for ragdolled laying dummies (never standing, getting-up, or open air)
      return false;
    }
    if (crouching && prof.category !== 'LOW_KICK') {
      return false;
    }
    if (sit.isRagdollLimp && prof.category === 'ROUNDHOUSE') {
      return false;
    }
    const gate = STRIKE_RANGE_GATES[strike];
    if (sit.edgeGap > 1.68) {
      return (
        prof.category === 'PUSH_KICK' ||
        prof.category === 'LOW_KICK' ||
        (!sit.isRagdollLimp && prof.category === 'ROUNDHOUSE')
      );
    }
    return sit.edgeGap >= gate.minGap && sit.edgeGap <= gate.maxGap;
  }

  public selectNextKickStrike(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    physics: PhysicsEngine,
    ctx: CombatContext
  ): PunchStrikeType {
    targetLock.findCombatTarget(state, physics, ctx);
    const sit = this.inspectTargetSituation(state, targetLock, physics, ctx);

    const poolTmp = this.poolTmp;
    poolTmp.length = 0;
    for (let i = 0; i < KICK_STRIKES.length; i++) {
      const k = KICK_STRIKES[i];
      if (this.isKickAllowed(k, sit, ctx.grounded, ctx.crouching)) {
        poolTmp.push(k);
      }
    }
    if (poolTmp.length === 0) {
      for (let i = 0; i < KICK_STRIKES.length; i++) {
        const k = KICK_STRIKES[i];
        const prof = STRIKE_PROFILES[k];
        if (!ctx.grounded) {
          if (prof.category === 'KNEE' || prof.category === 'PUSH_KICK' || prof.category === 'ROUNDHOUSE') {
            poolTmp.push(k);
          }
        } else if (sit.isRagdollLayingDown) {
          if (prof.category === 'STOMP') poolTmp.push(k);
        } else if (
          prof.category !== 'STOMP' &&
          (!ctx.crouching || prof.category === 'LOW_KICK') &&
          (!sit.isRagdollLimp || prof.category !== 'ROUNDHOUSE') &&
          (prof.category === 'LOW_KICK' || prof.category === 'PUSH_KICK')
        ) {
          poolTmp.push(k);
        }
      }
    }
    const pool: readonly PunchStrikeType[] = poolTmp;

    const lastWasLeg = isLegStrikeType(state.punchType);
    const lastSide = STRIKE_PROFILES[state.punchType].side;
    const preferredKickSide: 'L' | 'R' =
      state.kickOpenerCycle % 2 === 0 ? 'R' : 'L';

    let bestStrike = pool[0] ?? (!ctx.grounded ? 'CLINCH_KNEE' : 'LOW_LEG_KICK');
    let bestScore = -Infinity;

    for (const strike of pool) {
      const prof = STRIKE_PROFILES[strike];
      let score = 0;

      // 1. Live distance fit
      score += 1.6 - Math.abs(sit.edgeGap - prof.idealGap) * 2.05;
      if (!ctx.grounded) {
        if (sit.edgeGap <= 0.75 && prof.category === 'KNEE') score += 0.85;
        if (sit.edgeGap >= 0.75 && prof.category === 'PUSH_KICK') {
          score += ctx.hasActiveMoveInput && ctx.lastMoveFwd > 0.35 ? 0.92 : 0.72;
        }
        if (sit.edgeGap >= 0.75 && prof.category === 'ROUNDHOUSE') score += 0.78;
      } else {
        if (sit.edgeGap <= 0.45 && prof.category === 'KNEE') score += 0.65;
        if (sit.edgeGap >= 0.60 && sit.edgeGap <= 1.35 && prof.category === 'LOW_KICK') score += 0.25;
        if (sit.edgeGap >= 0.85 && prof.category === 'PUSH_KICK') score += 0.45;
        if (sit.edgeGap >= 0.85 && prof.category === 'ROUNDHOUSE') score += 0.50;
      }

      // 2. Target ragdoll / posture / hit-zone fit
      if (sit.isRagdollLayingDown && prof.category === 'STOMP') {
        score += 1.5;
      } else if (sit.isRagdollLimp) {
        // Ragdolled but still upright/falling: clinch knee & push/low kicks shine
        if (prof.category === 'KNEE') score += sit.edgeGap <= 0.82 ? 1.10 : 0.20;
        else if (prof.category === 'PUSH_KICK') score += 0.55;
        else if (prof.category === 'LOW_KICK') score += 0.45;
      } else if (sit.isLowerTarget) {
        if (prof.category === 'LOW_KICK') score += 0.70;
        else if (prof.category === 'KNEE' && sit.edgeGap <= 0.75) score += 0.50;
      } else if (sit.hasDummy) {
        if (
          (state.lockedTargetPart === 'L_LEG' || state.lockedTargetPart === 'R_LEG') &&
          prof.category === 'LOW_KICK'
        ) {
          score += 0.65;
        } else if (state.lockedTargetPart === 'HEAD' && prof.category === 'ROUNDHOUSE') {
          score += 0.55;
        } else if (
          (state.lockedTargetPart === 'STOMACH' || state.lockedTargetPart === 'CHEST') &&
          (prof.category === 'PUSH_KICK' || prof.category === 'KNEE')
        ) {
          score += 0.45;
        }
      }

      // 3. Directional WASD bias (including left vs right leg angles)
      if (ctx.hasActiveMoveInput) {
        if (ctx.lastMoveFwd > 0.35) {
          if (prof.category === 'KNEE' && sit.edgeGap <= 0.75) score += 0.85;
          if (prof.category === 'PUSH_KICK') score += 0.50;
        }
        if (ctx.lastMoveFwd < -0.35) {
          if (prof.category === 'PUSH_KICK') score += 0.75;
          if (prof.category === 'LOW_KICK') score += 0.55;
          if (prof.category === 'KNEE') score -= 0.45;
        }
        if (ctx.lastMoveLeft > 0.35) {
          if (prof.side === 'L') score += 0.68;
          if (prof.category === 'ROUNDHOUSE' || prof.category === 'LOW_KICK') score += 0.38;
        }
        if (ctx.lastMoveLeft < -0.35) {
          if (prof.side === 'R') score += 0.68;
          if (prof.category === 'ROUNDHOUSE' || prof.category === 'LOW_KICK') score += 0.38;
        }
      }

      // 4. Natural left/right leg alternation & anti-repeat
      if (lastWasLeg) {
        if (prof.side !== lastSide) score += 1.05;
        else score -= 0.45;
      } else if (state.punchComboWindowTimer > 0) {
        // Punch-to-kick combo naturally switches sides (e.g. left jab -> right kick, right cross -> left kick)
        if (prof.side !== lastSide) score += 0.75;
      } else if (prof.side === preferredKickSide) {
        score += 0.45;
      }

      if (strike === state.punchType && state.punchComboWindowTimer > 0) {
        score -= 2.2;
      }

      // 5. Organic variation so same distance doesn't lock into one repetitive strike
      score += Math.random() * 0.62;

      if (score > bestScore) {
        bestScore = score;
        bestStrike = strike;
      }
    }

    state.kickOpenerCycle = STRIKE_PROFILES[bestStrike].side === 'R' ? 1 : 0;
    return bestStrike;
  }

  public selectNextStrike(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    physics: PhysicsEngine,
    ctx: CombatContext,
    isComboChain: boolean
  ): PunchStrikeType {
    targetLock.findCombatTarget(state, physics, ctx);
    const sit = this.inspectTargetSituation(state, targetLock, physics, ctx);
    const inCombo = isComboChain && state.punchComboWindowTimer > 0;
    if (!inCombo) {
      state.punchComboStep = 0;
    }

    const poolTmp = this.poolTmp;
    poolTmp.length = 0;
    for (let i = 0; i < PRIMARY_PUNCH_POOL.length; i++) {
      const s = PRIMARY_PUNCH_POOL[i];
      if (this.isPunchAllowed(s, sit, ctx.crouching)) {
        poolTmp.push(s);
      }
    }
    const pool: readonly PunchStrikeType[] =
      poolTmp.length > 0
        ? poolTmp
        : sit.isRagdollLayingDown
        ? ctx.crouching
          ? FALLBACK_PUNCH_LAYING_CROUCH
          : FALLBACK_PUNCH_LAYING
        : sit.edgeGap < 0.35
        ? FALLBACK_PUNCH_CLOSE
        : FALLBACK_PUNCH_OPEN;

    const lastSide = STRIKE_PROFILES[state.punchType].side;
    const lastWasPunch = !isLegStrikeType(state.punchType);

    let bestStrike = pool[0] ?? 'JAB';
    let bestScore = -Infinity;

    for (const strike of pool) {
      const prof = STRIKE_PROFILES[strike];
      let score = 0;

      // 1. Live distance fit
      score += 1.55 - Math.abs(sit.edgeGap - prof.idealGap) * 1.95;

      // 2. Target posture / height / body-part adaptation
      if (sit.isRagdollLayingDown) {
        if (prof.category === 'STOMP') {
          // Stomp is primary LMB downed finisher, with rear stomp slightly favored in Orthodox
          score += 1.85 + (sit.edgeGap >= 0.32 ? 0.22 : 0);
          if (prof.side === (state.combatStanceSign > 0 ? 'R' : 'L')) score += 0.14;
        } else if (prof.category === 'DOWN_BACKFIST') {
          score += ctx.crouching ? 1.8 : sit.edgeGap <= 0.44 ? 1.58 : 1.32;
        }
      } else if (sit.isFlooredTarget) {
        if (prof.category === 'OVERHAND') score += 0.95;
        else if (prof.category === 'BODY_HOOK' || strike === 'RIGHT_BODY_CROSS') score += 0.85;
        else if (prof.category === 'UPPERCUT') score += 0.45;
        else if (prof.category === 'ELBOW') score -= 0.45;
      } else if (sit.isLowerTarget || ctx.crouching) {
        if (prof.category === 'UPPERCUT') score += 0.78;
        else if (prof.category === 'BODY_HOOK' || strike === 'RIGHT_BODY_CROSS') score += 0.65;
        else if (prof.category === 'HOOK') score += 0.30;
      } else if (sit.hasDummy) {
        if (state.lockedTargetPart === 'STOMACH') {
          if (prof.level === 'BODY') score += 0.72;
        } else if (state.lockedTargetPart === 'HEAD') {
          if (prof.level === 'HIGH') score += 0.38;
        }
      }

      // 3. Directional WASD boxing intent
      if (ctx.hasActiveMoveInput) {
        if (ctx.lastMoveLeft > 0.35) {
          if (prof.side === 'L') score += 0.72;
          if (prof.category === 'HOOK' || prof.category === 'BODY_HOOK') score += 0.35;
        }
        if (ctx.lastMoveLeft < -0.35) {
          if (prof.side === 'R') score += 0.72;
          if (prof.category === 'HOOK' || prof.category === 'OVERHAND' || strike === 'RIGHT_BODY_CROSS') {
            score += 0.35;
          }
        }
        if (ctx.lastMoveFwd > 0.35) {
          if (prof.category === 'STRAIGHT' || prof.category === 'OVERHAND' || strike === 'LEFT_SHOVEL_HOOK') {
            score += 0.55;
          }
        }
        if (ctx.lastMoveFwd < -0.35) {
          if (prof.category === 'UPPERCUT' || prof.category === 'ELBOW' || strike === 'JAB') {
            score += 0.55;
          }
        }
      }

      // 4. Organic left/right combo flow, stance-switching synergy & anti-repetition
      if (state.combatStanceSign === -1) {
        if (strike === 'RIGHT_CROSS' || strike === 'RIGHT_BODY_CROSS') {
          score -= state.punchesInCurrentStance >= 2 ? 0.12 : 0.65;
        } else if (prof.category !== 'STOMP' && prof.category !== 'DOWN_BACKFIST') {
          score += 0.22;
        }
        if (
          state.punchesInCurrentStance >= 2 &&
          ((ctx.hasActiveMoveInput && ctx.lastMoveLeft < -0.35) ||
            (state.punchesInCurrentStance >= 3 && ctx.lastMoveFwd > 0.35)) &&
          (strike === 'LEFT_HOOK' ||
            strike === 'LEFT_OVERHAND' ||
            strike === 'LEFT_ELBOW' ||
            strike === 'JAB')
        ) {
          score += 0.32;
        }
      } else {
        if (
          strike === 'RIGHT_CROSS' ||
          strike === 'RIGHT_BODY_CROSS' ||
          strike === 'JAB' ||
          strike === 'LEFT_HOOK' ||
          strike === 'LEFT_BODY_HOOK' ||
          strike === 'LEFT_SHOVEL_HOOK'
        ) {
          score += 0.24;
        }
        if (
          state.punchesInCurrentStance >= 2 &&
          ((ctx.hasActiveMoveInput && ctx.lastMoveLeft > 0.35) ||
            (state.punchesInCurrentStance >= 3 && ctx.lastMoveFwd > 0.35)) &&
          (strike === 'RIGHT_OVERHAND' ||
            strike === 'RIGHT_HOOK' ||
            strike === 'RIGHT_ELBOW' ||
            strike === 'RIGHT_BODY_HOOK')
        ) {
          score += 0.32;
        }
      }
      if (inCombo && (lastWasPunch || sit.isRagdollLayingDown)) {
        if (prof.side !== lastSide) score += 0.92;
        else score -= 0.32;
        if (strike === state.punchType) score -= 2.4;
      } else {
        // Fresh opener from idle/range naturally favors distance-matched lead shots without being locked
        if (state.combatStanceSign === 1 && sit.edgeGap >= 0.85 && strike === 'JAB') score += 0.42;
        if (strike === state.punchType) score -= 1.1;
      }

      // 5. Organic variability
      score += Math.random() * 0.65;

      if (score > bestScore) {
        bestScore = score;
        bestStrike = strike;
      }
    }

    if (inCombo) {
      state.punchComboStep = (state.punchComboStep + 1) % 12;
    } else {
      state.punchComboStep = bestStrike === 'JAB' ? 1 : 2;
    }

    return bestStrike;
  }

  /**
   * During early chamber (before commitment), dynamically adapts a leg strike
   * if the target/ground state just changed so illegal strikes never land.
   */
  public adaptEarlyLegStrikeIfNeeded(
    state: CombatRuntimeState,
    targetLock: TargetLockController,
    physics: PhysicsEngine,
    ctx: CombatContext
  ): void {
    if (!isLegStrikeType(state.punchType)) return;
    const sit = this.inspectTargetSituation(state, targetLock, physics, ctx);
    const prof = STRIKE_PROFILES[state.punchType];
    const isLeft = prof.side === 'L';

    if (!ctx.grounded) {
      if (
        prof.category !== 'KNEE' &&
        prof.category !== 'PUSH_KICK' &&
        prof.category !== 'ROUNDHOUSE'
      ) {
        state.punchType =
          sit.edgeGap <= 0.75
            ? isLeft
              ? 'LEFT_CLINCH_KNEE'
              : 'CLINCH_KNEE'
            : isLeft
            ? 'LEFT_FRONT_PUSH_KICK'
            : 'FRONT_PUSH_KICK';
      }
      return;
    }

    if (sit.isRagdollLayingDown) {
      if (prof.category !== 'STOMP') {
        state.punchType = isLeft ? 'LEFT_STOMP' : 'STOMP';
      }
      return;
    }

    if (prof.category === 'STOMP' || (sit.isRagdollLimp && prof.category === 'ROUNDHOUSE')) {
      if (sit.edgeGap >= 0.95 && !ctx.crouching) {
        state.punchType = isLeft ? 'LEFT_FRONT_PUSH_KICK' : 'FRONT_PUSH_KICK';
      } else {
        state.punchType = isLeft ? 'LEFT_LOW_LEG_KICK' : 'LOW_LEG_KICK';
      }
    }
  }
}
