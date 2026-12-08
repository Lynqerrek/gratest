import * as THREE from 'three';
import { CombatRuntimeState } from './types';

/**
 * Manages combat cooldown/combo timers and camera punch recoil springs.
 */
export class GuardAndSlipController {
  public tickTimers(state: CombatRuntimeState, dt: number): void {
    if (state.punchComboWindowTimer > 0) {
      state.punchComboWindowTimer = Math.max(0, state.punchComboWindowTimer - dt);
    }
    if (state.punchStaminaDelay > 0) {
      state.punchStaminaDelay = Math.max(0, state.punchStaminaDelay - dt);
    }
    if (state.combatComboResetTimer > 0) {
      state.combatComboResetTimer = Math.max(0, state.combatComboResetTimer - dt);
      if (state.combatComboResetTimer === 0) {
        state.combatComboCount = 0;
        state.combatComboDamage = 0;
      }
    }
  }

  public updateCameraRecoil(state: CombatRuntimeState, dt: number): void {
    const camRollAcc = -145 * state.camPunchRoll - 13.5 * state.camPunchRollVel;
    state.camPunchRollVel += camRollAcc * dt;
    state.camPunchRoll = THREE.MathUtils.clamp(
      state.camPunchRoll + state.camPunchRollVel * dt,
      -0.06,
      0.06
    );
    if (Math.abs(state.camPunchRoll) < 0.0005 && Math.abs(state.camPunchRollVel) < 0.005) {
      state.camPunchRoll = 0;
      state.camPunchRollVel = 0;
    }
    state.camFovKick = THREE.MathUtils.damp(state.camFovKick, 0, 12, dt);
  }
}
