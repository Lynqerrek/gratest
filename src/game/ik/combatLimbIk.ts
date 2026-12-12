import * as THREE from 'three';
import type { AnimFrameContext, AnimPoseInput, AnimRuntimeState } from '../animation/types';
import type { KickObstacleHit } from '../physics';
import type { PlayerJoints } from '../playerModel';
import { applyTwoBoneArmIK, applyTwoBoneLegIK } from './ikSolvers';
import {
  _chestInvQ,
  _chestWorldQ,
  _fwdVec,
  _lFootWorld,
  _lHipWorld,
  _lhTargetWorld,
  _lTargetWorld,
  _pelvisInvQ,
  _rFootWorld,
  _rHipWorld,
  _rhTargetWorld,
  _rTargetWorld,
  CombatFrameContext,
  FOOT_SOLE_HEIGHT,
  KickLegIkOverrides,
  SHIN_LEN,
  THIGH_LEN,
} from './types';

const _kickAimVec = new THREE.Vector3();
const _kickPoleWorld = new THREE.Vector3();
const _kickPoleLocal = new THREE.Vector3();
const _kickObstacleHit: KickObstacleHit = {
  hit: false,
  t: 1,
  pointX: 0,
  pointY: 0,
  pointZ: 0,
  normalX: 0,
  normalY: 1,
  normalZ: 0,
  surface: 'concrete',
};

const _combatAnchorWorld = new THREE.Vector3();
const _combatLShWorld = new THREE.Vector3();
const _combatRShWorld = new THREE.Vector3();
const _combatFwd = new THREE.Vector3();
const _combatLeft = new THREE.Vector3();
const _combatChestFwd = new THREE.Vector3();
const _combatPoleL = new THREE.Vector3();
const _combatPoleR = new THREE.Vector3();
const _combatTargetDelta = new THREE.Vector3();
const _combatStrikeDesL = new THREE.Vector3();
const _combatStrikeDesR = new THREE.Vector3();

const _strikeCurveOut = { load: 0, drive: 0 };
const _kickPhasesOut = {
  chamber: 0,
  extend: 0,
  rechamber: 0,
  load: 0,
  weight: 0,
  hitRetreatT: 0,
  setDownT: 0,
};
const _straightEndOut = { l: 0, u: 0, f: 0 };
const _armGuardWork = {
  lx: 0,
  ly: 0,
  lz: 0,
  lHandPitch: 0,
  lHandYaw: 0,
  lHandRoll: 0,
  lPoleX: 0,
  lPoleY: 0,
  lPoleZ: 0,
  rx: 0,
  ry: 0,
  rz: 0,
  rHandPitch: 0,
  rHandYaw: 0,
  rHandRoll: 0,
  rPoleX: 0,
  rPoleY: 0,
  rPoleZ: 0,
};

function computeStraightEndpoint(
  shL: number,
  shU: number,
  shF: number,
  reachLen: number,
  hasLockCoords: boolean,
  tgtL: number,
  tgtU: number,
  tgtF: number
): typeof _straightEndOut {
  let dx: number;
  let dy: number;
  let dz: number;
  if (hasLockCoords && tgtF > shF + 0.12) {
    dx = tgtL - shL;
    dy = tgtU - shU;
    dz = tgtF - shF;
  } else {
    dx = -shL * 0.78;
    dy = 0.055;
    dz = 1.0;
  }
  const rawDist = Math.hypot(dx, dy, dz) || 1;
  const useDist = hasLockCoords
    ? THREE.MathUtils.clamp(rawDist, 0.44, reachLen)
    : reachLen;
  const scale = useDist / rawDist;
  _straightEndOut.l = shL + dx * scale;
  _straightEndOut.u = shU + dy * scale;
  _straightEndOut.f = shF + dz * scale;
  return _straightEndOut;
}

function setLGuard(x: number, y: number, z: number, w: number): void {
  _armGuardWork.lx = THREE.MathUtils.lerp(_armGuardWork.lx, x, w);
  _armGuardWork.ly = THREE.MathUtils.lerp(_armGuardWork.ly, y, w);
  _armGuardWork.lz = THREE.MathUtils.lerp(_armGuardWork.lz, z, w);
}

function setRGuard(x: number, y: number, z: number, w: number): void {
  _armGuardWork.rx = THREE.MathUtils.lerp(_armGuardWork.rx, x, w);
  _armGuardWork.ry = THREE.MathUtils.lerp(_armGuardWork.ry, y, w);
  _armGuardWork.rz = THREE.MathUtils.lerp(_armGuardWork.rz, z, w);
}

function setLRotPole(
  hp: number,
  hy: number,
  hr: number,
  px: number,
  py: number,
  pz: number,
  wRot: number,
  wPole = wRot
): void {
  _armGuardWork.lHandPitch = THREE.MathUtils.lerp(_armGuardWork.lHandPitch, hp, wRot);
  _armGuardWork.lHandYaw = THREE.MathUtils.lerp(_armGuardWork.lHandYaw, hy, wRot);
  _armGuardWork.lHandRoll = THREE.MathUtils.lerp(_armGuardWork.lHandRoll, hr, wRot);
  _armGuardWork.lPoleX = THREE.MathUtils.lerp(_armGuardWork.lPoleX, px, wPole);
  _armGuardWork.lPoleY = THREE.MathUtils.lerp(_armGuardWork.lPoleY, py, wPole);
  _armGuardWork.lPoleZ = THREE.MathUtils.lerp(_armGuardWork.lPoleZ, pz, wPole);
}

function setRRotPole(
  hp: number,
  hy: number,
  hr: number,
  px: number,
  py: number,
  pz: number,
  wRot: number,
  wPole = wRot
): void {
  _armGuardWork.rHandPitch = THREE.MathUtils.lerp(_armGuardWork.rHandPitch, hp, wRot);
  _armGuardWork.rHandYaw = THREE.MathUtils.lerp(_armGuardWork.rHandYaw, hy, wRot);
  _armGuardWork.rHandRoll = THREE.MathUtils.lerp(_armGuardWork.rHandRoll, hr, wRot);
  _armGuardWork.rPoleX = THREE.MathUtils.lerp(_armGuardWork.rPoleX, px, wPole);
  _armGuardWork.rPoleY = THREE.MathUtils.lerp(_armGuardWork.rPoleY, py, wPole);
  _armGuardWork.rPoleZ = THREE.MathUtils.lerp(_armGuardWork.rPoleZ, pz, wPole);
}

function toRootX(cx: number, cz: number, chestCosRel: number, chestSinRel: number): number {
  return cx * chestCosRel + cz * chestSinRel;
}

function toRootZ(cx: number, cz: number, chestCosRel: number, chestSinRel: number): number {
  return -cx * chestSinRel + cz * chestCosRel;
}

function stepArmSpring(
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  des: THREE.Vector3,
  k: number,
  c: number,
  subSpringDt: number,
  isDownBackfistStrike: boolean
): void {
  for (let s = 0; s < 2; s++) {
    vel.x += (k * (des.x - pos.x) - c * vel.x) * subSpringDt;
    vel.y += (k * (des.y - pos.y) - c * vel.y) * subSpringDt;
    vel.z += (k * (des.z - pos.z) - c * vel.z) * subSpringDt;
    pos.x += vel.x * subSpringDt;
    pos.y += vel.y * subSpringDt;
    pos.z += vel.z * subSpringDt;
  }
  pos.x = THREE.MathUtils.clamp(pos.x, des.x - 0.52, des.x + 0.52);
  pos.y = THREE.MathUtils.clamp(pos.y, des.y - 0.52, des.y + (isDownBackfistStrike ? 0.36 : 0.52));
  pos.z = THREE.MathUtils.clamp(pos.z, des.z - 0.54, des.z + 0.46);
}

function setCombatArmWorldTarget(out: THREE.Vector3, sp: THREE.Vector3): void {
  out.copy(_combatAnchorWorld).addScaledVector(_combatLeft, sp.x).addScaledVector(_combatFwd, sp.z);
  out.y += sp.y;
}

function setCombatArmPoleLocal(out: THREE.Vector3, px: number, py: number, pz: number): void {
  out.set(0, py, 0).addScaledVector(_combatLeft, px).addScaledVector(_combatFwd, pz).applyQuaternion(_chestInvQ).normalize();
}

// Asymmetric boxing strike envelope: crisp chamber, explosive snap, impact hold, clean guard retract
export function strikeCurve(
  u: number,
  loadEnd: number,
  snapEnd: number,
  holdEnd: number,
  retractEnd: number
): { load: number; drive: number } {
  const load =
    THREE.MathUtils.smoothstep(u, 0, loadEnd) *
    (1 - THREE.MathUtils.smoothstep(u, loadEnd, snapEnd));
  let drive = 0;
  if (u >= loadEnd && u <= retractEnd) {
    if (u < snapEnd) {
      const t = THREE.MathUtils.clamp((u - loadEnd) / Math.max(0.01, snapEnd - loadEnd), 0, 1);
      drive = 1 - Math.pow(1 - t, 3);
    } else if (u <= holdEnd) {
      drive = 1;
    } else {
      drive = 1 - THREE.MathUtils.smoothstep(u, holdEnd, retractEnd);
    }
  }
  _strikeCurveOut.load = load;
  _strikeCurveOut.drive = drive;
  return _strikeCurveOut;
}

export function evalKickPhases(
  anim: AnimRuntimeState,
  activeStrikeP: number,
  chamberEnd: number,
  snapEnd: number,
  holdEnd: number,
  rechamberEnd: number,
  plantEnd: number
): {
  chamber: number;
  extend: number;
  rechamber: number;
  load: number;
  weight: number;
  hitRetreatT: number;
  setDownT: number;
} {
  const chamber = THREE.MathUtils.smoothstep(activeStrikeP, 0, chamberEnd);
  const load =
    chamber * (1 - THREE.MathUtils.smoothstep(activeStrikeP, chamberEnd, snapEnd));

  let rawExtend = 0;
  if (activeStrikeP >= chamberEnd && activeStrikeP <= rechamberEnd) {
    if (activeStrikeP < snapEnd) {
      const t = THREE.MathUtils.clamp(
        (activeStrikeP - chamberEnd) / Math.max(0.01, snapEnd - chamberEnd),
        0,
        1
      );
      rawExtend = 1 - Math.pow(1 - t, 3);
    } else if (activeStrikeP <= holdEnd) {
      rawExtend = 1;
    } else {
      rawExtend = 1 - THREE.MathUtils.smoothstep(activeStrikeP, holdEnd, rechamberEnd);
    }
  }

  if (!anim.kickHitActive) {
    const plantOut = THREE.MathUtils.smoothstep(activeStrikeP, rechamberEnd, plantEnd);
    _kickPhasesOut.chamber = chamber;
    _kickPhasesOut.extend = rawExtend;
    _kickPhasesOut.rechamber =
      THREE.MathUtils.smoothstep(activeStrikeP, holdEnd, rechamberEnd) * (1 - plantOut);
    _kickPhasesOut.load = load;
    _kickPhasesOut.weight = chamber * (1 - plantOut);
    _kickPhasesOut.hitRetreatT = 0;
    _kickPhasesOut.setDownT = THREE.MathUtils.smoothstep(activeStrikeP, holdEnd + 0.04, plantEnd);
    return _kickPhasesOut;
  }

  const hitP = anim.kickHitAtP;
  let hitExtend = 0;
  if (hitP >= chamberEnd) {
    if (hitP < snapEnd) {
      const t = THREE.MathUtils.clamp(
        (hitP - chamberEnd) / Math.max(0.01, snapEnd - chamberEnd),
        0,
        1
      );
      hitExtend = 1 - Math.pow(1 - t, 3);
    } else {
      hitExtend = 1;
    }
  }
  const pauseEnd = hitP + 0.025;
  const retreatDoneP = Math.min(rechamberEnd + 0.06, hitP + 0.24);
  const hitRetreatT =
    activeStrikeP <= pauseEnd
      ? 0
      : THREE.MathUtils.smoothstep(
          activeStrikeP,
          pauseEnd,
          Math.max(pauseEnd + 0.04, retreatDoneP)
        );
  const extend = hitExtend * (1 - hitRetreatT);
  const plantStart = Math.max(pauseEnd + 0.10, retreatDoneP - 0.02);
  const plantEndHit = Math.min(plantEnd, plantStart + 0.24);
  const plantOut = THREE.MathUtils.smoothstep(activeStrikeP, plantStart, plantEndHit);
  _kickPhasesOut.chamber = chamber;
  _kickPhasesOut.extend = extend;
  _kickPhasesOut.rechamber = hitRetreatT * (1 - plantOut);
  _kickPhasesOut.load = load;
  _kickPhasesOut.weight = chamber * (1 - plantOut);
  _kickPhasesOut.hitRetreatT = hitRetreatT;
  _kickPhasesOut.setDownT = THREE.MathUtils.smoothstep(activeStrikeP, pauseEnd + 0.04, plantEndHit);
  return _kickPhasesOut;
}

export function applyGroundedKickLegIK(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  combat: CombatFrameContext,
  overrides: KickLegIkOverrides
): void {
  const {
    state,
    dt,
    playerWorldY,
    combatTargetWorld = null,
    sampleSurfaceHeight,
    sampleKickObstacle,
  } = input;
  const {
    activeStrikeP,
    isFrontPushKick,
    isRoundhouseKick,
    isLowLegKick,
    isClinchKnee,
    isStomp,
    isLegStrike,
    kickIsLeft,
    canCombatOverlay,
    kickTargetLowness,
  } = combat;

  if (isLegStrike && canCombatOverlay) {
    const ks = kickIsLeft ? -1 : 1;
    const kickHipWorld = kickIsLeft ? _lHipWorld : _rHipWorld;
    const kickTargetWorld = kickIsLeft ? _lTargetWorld : _rTargetWorld;
    const floorStanceX = kickTargetWorld.x;
    const floorStanceY = kickTargetWorld.y;
    const floorStanceZ = kickTargetWorld.z;

    const rxRoot = joints.root.position.x;
    const rzRoot = joints.root.position.z;
    if (combatTargetWorld) {
      _kickAimVec.set(combatTargetWorld.x - rxRoot, 0, combatTargetWorld.z - rzRoot);
      const aimLen = _kickAimVec.length();
      if (aimLen > 1e-4 && (_kickAimVec.x * _fwdVec.x + _kickAimVec.z * _fwdVec.z) / aimLen > 0.25) {
        _kickAimVec.divideScalar(aimLen);
      } else {
        _kickAimVec.copy(_fwdVec).setY(0).normalize();
      }
    } else {
      _kickAimVec.copy(_fwdVec).setY(0).normalize();
    }
    const aimX = _kickAimVec.x;
    const aimZ = _kickAimVec.z;
    const kickLeftX = aimZ;
    const kickLeftZ = -aimX;

    const targetHorizDist = combatTargetWorld
      ? Math.hypot(combatTargetWorld.x - kickHipWorld.x, combatTargetWorld.z - kickHipWorld.z)
      : 0.74;

    let kickWeight = 0;
    let shinRelPitch = 0;
    if (isFrontPushKick) {
      const { chamber, extend, rechamber, weight: w, setDownT } = evalKickPhases(
        anim,
        activeStrikeP,
        0.14,
        0.34,
        0.45,
        0.69,
        0.93
      );
      kickWeight = w;
      const chX = kickHipWorld.x + aimX * 0.16;
      const chY = THREE.MathUtils.lerp(
        Math.max(playerWorldY + 0.66, kickHipWorld.y - 0.18),
        playerWorldY + 0.42,
        kickTargetLowness
      );
      const chZ = kickHipWorld.z + aimZ * 0.16;

      const minDist = THREE.MathUtils.lerp(0.52, 0.34, kickTargetLowness);
      const extDist = THREE.MathUtils.clamp(targetHorizDist, minDist, 0.85);
      const isAirKickPose = state === 'JUMP' || state === 'FALL';
      const minExtY = combatTargetWorld
        ? playerWorldY + 0.06
        : playerWorldY + (isAirKickPose ? 0.42 : 0.68);
      const extY = THREE.MathUtils.clamp(
        combatTargetWorld
          ? combatTargetWorld.y
          : playerWorldY + (isAirKickPose ? 0.82 : 1.08),
        minExtY,
        playerWorldY + 1.40
      );
      const exX = kickHipWorld.x + aimX * extDist;
      const exZ = kickHipWorld.z + aimZ * extDist;

      const rawKX = THREE.MathUtils.lerp(chX, exX, extend);
      const rawKY = THREE.MathUtils.lerp(chY, extY, extend) - 0.04 * rechamber;
      const rawKZ = THREE.MathUtils.lerp(chZ, exZ, extend);
      const kX = THREE.MathUtils.lerp(rawKX, floorStanceX, setDownT);
      const kY = THREE.MathUtils.lerp(rawKY, floorStanceY, setDownT);
      const kZ = THREE.MathUtils.lerp(rawKZ, floorStanceZ, setDownT);
      kickTargetWorld.set(
        THREE.MathUtils.lerp(floorStanceX, kX, w),
        THREE.MathUtils.lerp(floorStanceY, kY, w),
        THREE.MathUtils.lerp(floorStanceZ, kZ, w)
      );
      shinRelPitch = THREE.MathUtils.lerp(0.36 * chamber, -0.40, extend) * (1 - setDownT * 0.8);
      _kickPoleWorld.set(aimX * 0.56, 0.96, aimZ * 0.56);
    } else if (isRoundhouseKick) {
      const { chamber, extend, rechamber, weight: w, hitRetreatT, setDownT } = evalKickPhases(
        anim,
        activeStrikeP,
        0.13,
        0.35,
        0.43,
        0.67,
        0.93
      );
      kickWeight = w;
      const chAng = -1.32 * ks;
      const chRad = 0.27;
      const chY = THREE.MathUtils.lerp(
        Math.max(playerWorldY + 0.74, kickHipWorld.y - 0.12),
        playerWorldY + 0.42,
        kickTargetLowness
      );

      const sweepP = anim.kickHitActive ? Math.min(activeStrikeP, anim.kickHitAtP) : activeStrikeP;
      const sweepIn = THREE.MathUtils.smoothstep(
        THREE.MathUtils.clamp((sweepP - 0.12) / 0.23, 0, 1),
        0,
        1
      );
      const retractOut = anim.kickHitActive
        ? hitRetreatT
        : THREE.MathUtils.smoothstep(activeStrikeP, 0.43, 0.67);
      const arcAng = THREE.MathUtils.lerp(
        THREE.MathUtils.lerp(chAng, 0.16 * ks, sweepIn),
        -0.88 * ks,
        retractOut
      );
      const minDist = THREE.MathUtils.lerp(0.52, 0.34, kickTargetLowness);
      const extDist = THREE.MathUtils.clamp(targetHorizDist, minDist, 0.84);
      const isAirRoundhouse = state === 'JUMP' || state === 'FALL';
      const minExtY = combatTargetWorld
        ? playerWorldY + 0.06
        : playerWorldY + (isAirRoundhouse ? 0.46 : 0.98);
      const extY = THREE.MathUtils.clamp(
        combatTargetWorld
          ? combatTargetWorld.y
          : playerWorldY + (isAirRoundhouse ? 0.92 : 1.34),
        minExtY,
        playerWorldY + 1.60
      );
      // Whip-lag: shin stays slightly tucked behind the swinging hip early, then snaps out late
      const shinWhip = Math.pow(THREE.MathUtils.clamp(extend, 0, 1), 1.35);
      const curRad = THREE.MathUtils.lerp(chRad, extDist, shinWhip);
      const dirX = aimX * Math.cos(arcAng) + kickLeftX * Math.sin(arcAng);
      const dirZ = aimZ * Math.cos(arcAng) + kickLeftZ * Math.sin(arcAng);

      const rawKX = kickHipWorld.x + dirX * curRad;
      const rawKY = THREE.MathUtils.lerp(chY, extY, extend) - 0.05 * rechamber;
      const rawKZ = kickHipWorld.z + dirZ * curRad;
      const kX = THREE.MathUtils.lerp(rawKX, floorStanceX, setDownT);
      const kY = THREE.MathUtils.lerp(rawKY, floorStanceY, setDownT);
      const kZ = THREE.MathUtils.lerp(rawKZ, floorStanceZ, setDownT);
      kickTargetWorld.set(
        THREE.MathUtils.lerp(floorStanceX, kX, w),
        THREE.MathUtils.lerp(floorStanceY, kY, w),
        THREE.MathUtils.lerp(floorStanceZ, kZ, w)
      );
      shinRelPitch = THREE.MathUtils.lerp(0.56 * chamber, 1.08, extend) * (1 - setDownT * 0.85);
      const sidePoleW = THREE.MathUtils.lerp(0.22, 0.66, extend) * (1 - setDownT * 0.75);
      const fwdPoleW = THREE.MathUtils.lerp(0.66, 0.56, extend);
      _kickPoleWorld.set(
        kickLeftX * sidePoleW * ks + aimX * fwdPoleW,
        THREE.MathUtils.lerp(0.76, 0.54, extend),
        kickLeftZ * sidePoleW * ks + aimZ * fwdPoleW
      );
    } else if (isLowLegKick) {
      const { chamber, extend, rechamber, weight: w, hitRetreatT, setDownT } = evalKickPhases(
        anim,
        activeStrikeP,
        0.11,
        0.32,
        0.41,
        0.65,
        0.92
      );
      kickWeight = w;
      const chAng = THREE.MathUtils.lerp(-1.18, -0.72, kickTargetLowness) * ks;
      const chRad = THREE.MathUtils.lerp(0.28, 0.24, kickTargetLowness);
      const chY = THREE.MathUtils.lerp(
        playerWorldY + 0.64,
        playerWorldY + 0.32,
        kickTargetLowness
      );

      const sweepP = anim.kickHitActive ? Math.min(activeStrikeP, anim.kickHitAtP) : activeStrikeP;
      const sweepIn = THREE.MathUtils.smoothstep(
        THREE.MathUtils.clamp((sweepP - 0.09) / 0.23, 0, 1),
        0,
        1
      );
      const retractOut = anim.kickHitActive
        ? hitRetreatT
        : THREE.MathUtils.smoothstep(activeStrikeP, 0.41, 0.65);
      const arcAng = THREE.MathUtils.lerp(
        THREE.MathUtils.lerp(chAng, 0.14 * ks, sweepIn),
        -0.72 * ks,
        retractOut
      );
      const minDist = THREE.MathUtils.lerp(0.48, 0.32, kickTargetLowness);
      const extDist = THREE.MathUtils.clamp(targetHorizDist, minDist, 0.82);
      const minExtY = combatTargetWorld ? playerWorldY + 0.10 : playerWorldY + 0.28;
      const extY = THREE.MathUtils.clamp(
        combatTargetWorld ? combatTargetWorld.y : playerWorldY + 0.46,
        minExtY,
        playerWorldY + 0.68
      );
      const shinWhip = Math.pow(THREE.MathUtils.clamp(extend, 0, 1), 1.28);
      const curRad = THREE.MathUtils.lerp(chRad, extDist, shinWhip);
      const dirX = aimX * Math.cos(arcAng) + kickLeftX * Math.sin(arcAng);
      const dirZ = aimZ * Math.cos(arcAng) + kickLeftZ * Math.sin(arcAng);

      const rawKX = kickHipWorld.x + dirX * curRad;
      const rawKY = THREE.MathUtils.lerp(chY, extY, extend) - 0.03 * rechamber;
      const rawKZ = kickHipWorld.z + dirZ * curRad;
      const kX = THREE.MathUtils.lerp(rawKX, floorStanceX, setDownT);
      const kY = THREE.MathUtils.lerp(rawKY, floorStanceY, setDownT);
      const kZ = THREE.MathUtils.lerp(rawKZ, floorStanceZ, setDownT);
      kickTargetWorld.set(
        THREE.MathUtils.lerp(floorStanceX, kX, w),
        THREE.MathUtils.lerp(floorStanceY, kY, w),
        THREE.MathUtils.lerp(floorStanceZ, kZ, w)
      );
      shinRelPitch = THREE.MathUtils.lerp(0.54 * chamber, 0.94, extend) * (1 - setDownT * 0.85);
      const sidePoleW = THREE.MathUtils.lerp(0.18, 0.56 * (1 - kickTargetLowness * 0.5), extend) * (1 - setDownT * 0.75);
      const fwdPoleW = THREE.MathUtils.lerp(0.68, 0.60, extend);
      _kickPoleWorld.set(
        kickLeftX * sidePoleW * ks + aimX * fwdPoleW,
        THREE.MathUtils.lerp(0.74, 0.60, extend),
        kickLeftZ * sidePoleW * ks + aimZ * fwdPoleW
      );
    } else if (isStomp) {
      // GTA V-style Stomp:
      // 1) 0.00..0.32: lift kicking leg high with deeply bent knee (~125-130 deg) poised over downed target
      // 2) 0.32..0.48: accelerate straight down into heavy flat-sole stomp impact
      // 3) 0.48..0.58: brief meaty crunch hold on impact
      // 4) 0.58..0.97: small rebound lift directly into smooth set-down onto stance floor (never snapping back up!)
      const liftT = THREE.MathUtils.smoothstep(activeStrikeP, 0.0, 0.32);
      const stompRaw = THREE.MathUtils.clamp((activeStrikeP - 0.32) / 0.16, 0, 1);
      const downDrive =
        activeStrikeP < 0.32
          ? 0
          : activeStrikeP < 0.48
          ? Math.pow(stompRaw, 1.55)
          : 1;
      const retractT = THREE.MathUtils.smoothstep(activeStrikeP, 0.56, 0.91);
      const plantOut = THREE.MathUtils.smoothstep(activeStrikeP, 0.74, 0.93);
      const reboundLift = Math.sin(retractT * Math.PI) * 0.14;
      const w = liftT * (1 - plantOut);
      kickWeight = w;

      // Cocked knee-high position: ankle tucked up to ~0.60m while hip is ~0.88m -> ~130 deg knee bend
      const chX = kickHipWorld.x + aimX * 0.25;
      const chY = Math.max(playerWorldY + 0.60, kickHipWorld.y - 0.23);
      const chZ = kickHipWorld.z + aimZ * 0.25;

      const extDist = THREE.MathUtils.clamp(targetHorizDist, 0.22, 0.66);
      const exX = kickHipWorld.x + aimX * extDist;
      const exZ = kickHipWorld.z + aimZ * extDist;
      const exY = THREE.MathUtils.clamp(
        combatTargetWorld ? combatTargetWorld.y + 0.05 : playerWorldY + 0.13,
        playerWorldY + 0.09,
        playerWorldY + 0.40
      );

      const stompX = THREE.MathUtils.lerp(chX, exX, downDrive);
      const stompY = THREE.MathUtils.lerp(chY, exY, downDrive);
      const stompZ = THREE.MathUtils.lerp(chZ, exZ, downDrive);

      const kX = THREE.MathUtils.lerp(stompX, floorStanceX, retractT);
      const kY = THREE.MathUtils.lerp(stompY, floorStanceY, retractT) + reboundLift;
      const kZ = THREE.MathUtils.lerp(stompZ, floorStanceZ, retractT);
      kickTargetWorld.set(
        THREE.MathUtils.lerp(floorStanceX, kX, w),
        THREE.MathUtils.lerp(floorStanceY, kY, w),
        THREE.MathUtils.lerp(floorStanceZ, kZ, w)
      );
      shinRelPitch =
        THREE.MathUtils.lerp(0.34 * liftT, -0.22, downDrive) * (1 - retractT * 0.85);
      _kickPoleWorld.set(aimX * 0.88, THREE.MathUtils.lerp(0.72, 0.82, downDrive), aimZ * 0.88);
    } else {
      // CLINCH_KNEE / LEFT_CLINCH_KNEE: snap heel tight under glute while spearing knee forward-up into target
      const { chamber, extend, weight: w, setDownT } = evalKickPhases(
        anim,
        activeStrikeP,
        0.11,
        0.30,
        0.41,
        0.67,
        0.93
      );
      kickWeight = w;
      const kneeTargetDist = THREE.MathUtils.clamp(targetHorizDist, 0.26, 0.56);
      const isAirKnee = state === 'JUMP' || state === 'FALL';
      const kneeTargetY = THREE.MathUtils.clamp(
        combatTargetWorld
          ? combatTargetWorld.y
          : playerWorldY + (isAirKnee ? 0.92 : 1.12),
        playerWorldY + (isAirKnee ? 0.60 : 0.88),
        playerWorldY + 1.34
      );
      const chX = kickHipWorld.x + aimX * 0.05;
      const chY = Math.max(playerWorldY + 0.44, kickHipWorld.y - 0.42);
      const chZ = kickHipWorld.z + aimZ * 0.05;

      const heelFwd = THREE.MathUtils.clamp(0.07 + (kneeTargetDist - 0.28) * 0.16, 0.06, 0.14);
      const exX = kickHipWorld.x + aimX * heelFwd;
      const exY = THREE.MathUtils.clamp(
        kneeTargetY - 0.26,
        kickHipWorld.y - 0.22,
        kickHipWorld.y - 0.06
      );
      const exZ = kickHipWorld.z + aimZ * heelFwd;

      const rawKX = THREE.MathUtils.lerp(chX, exX, extend);
      const rawKY = THREE.MathUtils.lerp(chY, exY, extend);
      const rawKZ = THREE.MathUtils.lerp(chZ, exZ, extend);
      const kX = THREE.MathUtils.lerp(rawKX, floorStanceX, setDownT);
      const kY = THREE.MathUtils.lerp(rawKY, floorStanceY, setDownT);
      const kZ = THREE.MathUtils.lerp(rawKZ, floorStanceZ, setDownT);
      kickTargetWorld.set(
        THREE.MathUtils.lerp(floorStanceX, kX, w),
        THREE.MathUtils.lerp(floorStanceY, kY, w),
        THREE.MathUtils.lerp(floorStanceZ, kZ, w)
      );
      shinRelPitch = THREE.MathUtils.lerp(0.54 * chamber, 1.18, extend) * (1 - setDownT * 0.85);
      _kickPoleWorld.set(
        aimX * 0.92 - kickLeftX * ks * 0.10,
        0.78,
        aimZ * 0.92 - kickLeftZ * ks * 0.10
      );
    }

    // Apply post-impact spring bounce recoil off wall/dummy/door
    if (anim.kickHitActive && kickWeight > 0.005) {
      kickTargetWorld.addScaledVector(anim.rLegRecoilPos, kickWeight);
    }

    // Stop foot cleanly at walls, crates & closed doors so it never clips through obstacles
    if (sampleKickObstacle) {
      const obsRadius = isFrontPushKick ? 0.13 : isClinchKnee ? 0.10 : 0.115;
      const hit = sampleKickObstacle(
        kickHipWorld,
        kickTargetWorld,
        obsRadius,
        playerWorldY,
        _kickObstacleHit
      );
      if (hit.hit) {
        kickTargetWorld.set(
          hit.pointX + hit.normalX * 0.004,
          hit.pointY + hit.normalY * 0.004,
          hit.pointZ + hit.normalZ * 0.004
        );
      }
    }

    // Prevent low-kick foot target from dipping underneath the floor
    if (sampleSurfaceHeight) {
      const floorY = sampleSurfaceHeight(kickTargetWorld.x, kickTargetWorld.z, playerWorldY + 0.35);
      if (floorY <= playerWorldY + 0.38) {
        const minAnkleY = floorY + FOOT_SOLE_HEIGHT + 0.012;
        if (kickTargetWorld.y < minAnkleY) {
          kickTargetWorld.y = minAnkleY;
        }
      }
    }

    joints.pelvis.getWorldQuaternion(_pelvisInvQ);
    _pelvisInvQ.invert();
    _kickPoleLocal.copy(_kickPoleWorld).applyQuaternion(_pelvisInvQ).normalize();

    if (kickIsLeft) {
      anim.lKickBlend = THREE.MathUtils.damp(anim.lKickBlend, kickWeight, 38, dt);
      const relX = kickTargetWorld.x - rxRoot;
      const relY = kickTargetWorld.y - playerWorldY;
      const relZ = kickTargetWorld.z - rzRoot;
      if (anim.lKickBlend < 0.03) {
        anim.lKickRelTarget.set(relX, relY, relZ);
      } else {
        anim.lKickRelTarget.x = THREE.MathUtils.damp(anim.lKickRelTarget.x, relX, 34, dt);
        anim.lKickRelTarget.y = THREE.MathUtils.damp(anim.lKickRelTarget.y, relY, 34, dt);
        anim.lKickRelTarget.z = THREE.MathUtils.damp(anim.lKickRelTarget.z, relZ, 34, dt);
      }
      anim.lKickShinPitch = THREE.MathUtils.damp(anim.lKickShinPitch, shinRelPitch, 30, dt);
      kickTargetWorld.set(
        THREE.MathUtils.lerp(floorStanceX, rxRoot + anim.lKickRelTarget.x, anim.lKickBlend),
        THREE.MathUtils.lerp(floorStanceY, playerWorldY + anim.lKickRelTarget.y, anim.lKickBlend),
        THREE.MathUtils.lerp(floorStanceZ, rzRoot + anim.lKickRelTarget.z, anim.lKickBlend)
      );
      overrides.lClampHip = false;
      overrides.lPoleLocalOverride = _kickPoleLocal;
      anim.rKickBlend = THREE.MathUtils.damp(anim.rKickBlend, 0, 15, dt);
    } else {
      anim.rKickBlend = THREE.MathUtils.damp(anim.rKickBlend, kickWeight, 38, dt);
      const relX = kickTargetWorld.x - rxRoot;
      const relY = kickTargetWorld.y - playerWorldY;
      const relZ = kickTargetWorld.z - rzRoot;
      if (anim.rKickBlend < 0.03) {
        anim.rKickRelTarget.set(relX, relY, relZ);
      } else {
        anim.rKickRelTarget.x = THREE.MathUtils.damp(anim.rKickRelTarget.x, relX, 34, dt);
        anim.rKickRelTarget.y = THREE.MathUtils.damp(anim.rKickRelTarget.y, relY, 34, dt);
        anim.rKickRelTarget.z = THREE.MathUtils.damp(anim.rKickRelTarget.z, relZ, 34, dt);
      }
      anim.rKickShinPitch = THREE.MathUtils.damp(anim.rKickShinPitch, shinRelPitch, 30, dt);
      kickTargetWorld.set(
        THREE.MathUtils.lerp(floorStanceX, rxRoot + anim.rKickRelTarget.x, anim.rKickBlend),
        THREE.MathUtils.lerp(floorStanceY, playerWorldY + anim.rKickRelTarget.y, anim.rKickBlend),
        THREE.MathUtils.lerp(floorStanceZ, rzRoot + anim.rKickRelTarget.z, anim.rKickBlend)
      );
      overrides.rClampHip = false;
      overrides.rPoleLocalOverride = _kickPoleLocal;
      anim.lKickBlend = THREE.MathUtils.damp(anim.lKickBlend, 0, 15, dt);
    }
  } else {
    // Smooth decay of any residual kick pose when transitioning into guard/punches/walk
    if (anim.lKickBlend > 0.004) {
      anim.lKickBlend = THREE.MathUtils.damp(anim.lKickBlend, 0, 15, dt);
      anim.lKickShinPitch = THREE.MathUtils.damp(anim.lKickShinPitch, 0, 15, dt);
      _lTargetWorld.set(
        THREE.MathUtils.lerp(_lTargetWorld.x, joints.root.position.x + anim.lKickRelTarget.x, anim.lKickBlend),
        THREE.MathUtils.lerp(_lTargetWorld.y, playerWorldY + anim.lKickRelTarget.y, anim.lKickBlend),
        THREE.MathUtils.lerp(_lTargetWorld.z, joints.root.position.z + anim.lKickRelTarget.z, anim.lKickBlend)
      );
      overrides.lClampHip = false;
    } else {
      anim.lKickBlend = 0;
    }
    if (anim.rKickBlend > 0.004) {
      anim.rKickBlend = THREE.MathUtils.damp(anim.rKickBlend, 0, 15, dt);
      anim.rKickShinPitch = THREE.MathUtils.damp(anim.rKickShinPitch, 0, 15, dt);
      _rTargetWorld.set(
        THREE.MathUtils.lerp(_rTargetWorld.x, joints.root.position.x + anim.rKickRelTarget.x, anim.rKickBlend),
        THREE.MathUtils.lerp(_rTargetWorld.y, playerWorldY + anim.rKickRelTarget.y, anim.rKickBlend),
        THREE.MathUtils.lerp(_rTargetWorld.z, joints.root.position.z + anim.rKickRelTarget.z, anim.rKickBlend)
      );
      overrides.rClampHip = false;
    } else {
      anim.rKickBlend = 0;
    }
  }
}

export function applyAirborneKickLegIK(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  combat: CombatFrameContext
): void {
  const {
    playerWorldY,
    combatTargetWorld = null,
    sampleSurfaceHeight,
    sampleKickObstacle,
  } = input;
  const {
    activeStrikeP,
    isRoundhouseKick,
    isClinchKnee,
    kickIsLeft,
  } = combat;

  // Airborne jumping roundhouse or flying knee: drive kicking leg cleanly with 2-bone IK while non-kicking leg stays tucked
  const ks = kickIsLeft ? -1 : 1;
  const kickSideSign: 1 | -1 = kickIsLeft ? 1 : -1;
  const kickHip = kickIsLeft ? joints.leftHip : joints.rightHip;
  const kickKnee = kickIsLeft ? joints.leftKnee : joints.rightKnee;
  const kickFoot = kickIsLeft ? joints.leftFoot : joints.rightFoot;
  const kickHipWorld = kickIsLeft ? _lHipWorld : _rHipWorld;
  const kickTargetWorld = kickIsLeft ? _lTargetWorld : _rTargetWorld;
  kickTargetWorld.copy(kickIsLeft ? _lFootWorld : _rFootWorld);

  const rxRoot = joints.root.position.x;
  const rzRoot = joints.root.position.z;
  if (combatTargetWorld) {
    _kickAimVec.set(combatTargetWorld.x - rxRoot, 0, combatTargetWorld.z - rzRoot);
    const aimLen = _kickAimVec.length();
    if (aimLen > 1e-4 && (_kickAimVec.x * _fwdVec.x + _kickAimVec.z * _fwdVec.z) / aimLen > 0.25) {
      _kickAimVec.divideScalar(aimLen);
    } else {
      _kickAimVec.copy(_fwdVec).setY(0).normalize();
    }
  } else {
    _kickAimVec.copy(_fwdVec).setY(0).normalize();
  }
  const aimX = _kickAimVec.x;
  const aimZ = _kickAimVec.z;
  const kickLeftX = aimZ;
  const kickLeftZ = -aimX;
  const targetHorizDist = combatTargetWorld
    ? Math.hypot(combatTargetWorld.x - kickHipWorld.x, combatTargetWorld.z - kickHipWorld.z)
    : 0.72;

  let kickWeight = 0;
  let shinRelPitch = 0;
  if (isRoundhouseKick) {
    const { chamber, extend, rechamber, weight: w, hitRetreatT } = evalKickPhases(
      anim,
      activeStrikeP,
      0.13,
      0.35,
      0.43,
      0.67,
      0.93
    );
    kickWeight = w;
    const chAng = -1.32 * ks;
    const chRad = 0.27;
    const chY = kickHipWorld.y - 0.14;
    const sweepP = anim.kickHitActive ? Math.min(activeStrikeP, anim.kickHitAtP) : activeStrikeP;
    const sweepIn = THREE.MathUtils.smoothstep(
      THREE.MathUtils.clamp((sweepP - 0.12) / 0.23, 0, 1),
      0,
      1
    );
    const retractOut = anim.kickHitActive
      ? hitRetreatT
      : THREE.MathUtils.smoothstep(activeStrikeP, 0.43, 0.67);
    const arcAng = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(chAng, 0.16 * ks, sweepIn),
      -0.88 * ks,
      retractOut
    );
    const extDist = THREE.MathUtils.clamp(targetHorizDist, 0.52, 0.82);
    const extY = THREE.MathUtils.clamp(
      combatTargetWorld ? combatTargetWorld.y : kickHipWorld.y + 0.20,
      playerWorldY + 0.22,
      kickHipWorld.y + 0.50
    );
    const shinWhip = Math.pow(THREE.MathUtils.clamp(extend, 0, 1), 1.35);
    const curRad = THREE.MathUtils.lerp(chRad, extDist, shinWhip);
    const dirX = aimX * Math.cos(arcAng) + kickLeftX * Math.sin(arcAng);
    const dirZ = aimZ * Math.cos(arcAng) + kickLeftZ * Math.sin(arcAng);
    const kX = kickHipWorld.x + dirX * curRad;
    const kY = THREE.MathUtils.lerp(chY, extY, extend) - 0.05 * rechamber;
    const kZ = kickHipWorld.z + dirZ * curRad;
    kickTargetWorld.set(
      THREE.MathUtils.lerp(kickTargetWorld.x, kX, w),
      THREE.MathUtils.lerp(kickTargetWorld.y, kY, w),
      THREE.MathUtils.lerp(kickTargetWorld.z, kZ, w)
    );
    shinRelPitch = THREE.MathUtils.lerp(0.56 * chamber, 1.08, extend);
    const sidePoleW = THREE.MathUtils.lerp(0.22, 0.66, extend);
    const fwdPoleW = THREE.MathUtils.lerp(0.66, 0.56, extend);
    _kickPoleWorld.set(
      kickLeftX * sidePoleW * ks + aimX * fwdPoleW,
      THREE.MathUtils.lerp(0.76, 0.54, extend),
      kickLeftZ * sidePoleW * ks + aimZ * fwdPoleW
    );
  } else {
    // Flying Knee
    const { chamber, extend, weight: w } = evalKickPhases(
      anim,
      activeStrikeP,
      0.11,
      0.30,
      0.41,
      0.67,
      0.93
    );
    kickWeight = w;
    const kneeTargetDist = THREE.MathUtils.clamp(targetHorizDist, 0.24, 0.48);
    const kneeTargetY = THREE.MathUtils.clamp(
      combatTargetWorld ? combatTargetWorld.y : kickHipWorld.y + 0.16,
      playerWorldY + 0.58,
      kickHipWorld.y + 0.38
    );
    const chX = kickHipWorld.x + aimX * 0.04;
    const chY = playerWorldY + 0.42;
    const chZ = kickHipWorld.z + aimZ * 0.04;
    const exX = kickHipWorld.x + aimX * (kneeTargetDist - 0.18);
    const exY = Math.max(playerWorldY + 0.34, kneeTargetY - 0.32);
    const exZ = kickHipWorld.z + aimZ * (kneeTargetDist - 0.18);
    kickTargetWorld.set(
      THREE.MathUtils.lerp(kickTargetWorld.x, THREE.MathUtils.lerp(chX, exX, extend), w),
      THREE.MathUtils.lerp(kickTargetWorld.y, THREE.MathUtils.lerp(chY, exY, extend), w),
      THREE.MathUtils.lerp(kickTargetWorld.z, THREE.MathUtils.lerp(chZ, exZ, extend), w)
    );
    shinRelPitch = THREE.MathUtils.lerp(0.40 * chamber, 0.96, extend);
    _kickPoleWorld.set(aimX * 0.80, 0.78, aimZ * 0.80);
  }

  if (anim.kickHitActive && kickWeight > 0.005) {
    kickTargetWorld.addScaledVector(anim.rLegRecoilPos, kickWeight);
  }
  if (sampleKickObstacle) {
    const hit = sampleKickObstacle(
      kickHipWorld,
      kickTargetWorld,
      isClinchKnee ? 0.10 : 0.115,
      playerWorldY,
      _kickObstacleHit
    );
    if (hit.hit) {
      kickTargetWorld.set(
        hit.pointX + hit.normalX * 0.004,
        hit.pointY + hit.normalY * 0.004,
        hit.pointZ + hit.normalZ * 0.004
      );
    }
  }
  if (sampleSurfaceHeight) {
    const floorY = sampleSurfaceHeight(kickTargetWorld.x, kickTargetWorld.z, playerWorldY + 0.35);
    if (floorY <= playerWorldY + 0.38) {
      const minAnkleY = floorY + FOOT_SOLE_HEIGHT + 0.012;
      if (kickTargetWorld.y < minAnkleY) {
        kickTargetWorld.y = minAnkleY;
      }
    }
  }

  joints.pelvis.getWorldQuaternion(_pelvisInvQ);
  _pelvisInvQ.invert();
  _kickPoleLocal.copy(_kickPoleWorld).applyQuaternion(_pelvisInvQ).normalize();

  const footShinBlend = THREE.MathUtils.smoothstep(kickWeight, 0.06, 0.52);
  applyTwoBoneLegIK(
    joints.root,
    joints.pelvis,
    kickHip,
    kickKnee,
    kickFoot,
    kickTargetWorld,
    kickSideSign,
    kickWeight * 0.99,
    kickWeight * 0.96,
    shinRelPitch,
    0,
    false,
    0.03,
    _kickPoleLocal,
    THIGH_LEN,
    SHIN_LEN,
    false,
    0,
    false,
    footShinBlend,
    shinRelPitch
  );
  anim.lFootTargetY = _lFootWorld.y;
  anim.rFootTargetY = _rFootWorld.y;
}

export function applyCombatArmSpringIK(
  joints: PlayerJoints,
  anim: AnimRuntimeState,
  input: AnimPoseInput,
  ctx: AnimFrameContext,
  combat: CombatFrameContext
): void {
  const {
    velX,
    velZ,
    verticalSpeed,
    yawRate,
    dt,
    punchType = 'RIGHT_CROSS',
    combatTargetWorld = null,
    combatStrikeId = 0,
    combatImpactSeq = 0,
    combatImpactSide = -1,
    combatImpactDirWorld = null,
    combatImpactStrength = 0,
  } = input;
  const {
    activeStrikeP,
    hasActiveStrike,
    isFrontPushKick,
    isRoundhouseKick,
    isLowLegKick,
    isStomp,
    isLegStrike,
    kickIsLeft,
    isAirborneKickState,
    guardW,
  } = combat;

  // 3a) Spring-Driven (Active-Ragdoll Style) Protective Guard + Shoulder-Aligned Straight & Power Punch IK
  joints.root.updateMatrixWorld(true);
  joints.chest.getWorldQuaternion(_chestWorldQ);
  _chestInvQ.copy(_chestWorldQ).invert();

  // Shoulder-line clavicle anchor + exact live shoulder world positions (handles chestYaw turn cleanly)
  _combatAnchorWorld.set(0, 0.21, 0);
  joints.chest.localToWorld(_combatAnchorWorld);
  joints.leftShoulder.getWorldPosition(_combatLShWorld);
  joints.rightShoulder.getWorldPosition(_combatRShWorld);

  _combatFwd.set(0, 0, 1).applyQuaternion(joints.root.quaternion);
  _combatLeft.set(1, 0, 0).applyQuaternion(joints.root.quaternion);
  _combatChestFwd.set(0, 0, 1).applyQuaternion(_chestWorldQ);
  _combatChestFwd.y = 0;
  if (_combatChestFwd.lengthSq() > 1e-5) _combatChestFwd.normalize();
  else _combatChestFwd.copy(_combatFwd);
  const chestCosRel = _combatChestFwd.dot(_combatFwd);
  const chestSinRel = _combatChestFwd.dot(_combatLeft);

  // Live shoulder coords relative to _combatAnchorWorld along (_combatLeft, up, _combatFwd)
  _combatTargetDelta.subVectors(_combatLShWorld, _combatAnchorWorld);
  const lShL = _combatTargetDelta.dot(_combatLeft);
  const lShU = _combatTargetDelta.y;
  const lShF = _combatTargetDelta.dot(_combatFwd);

  _combatTargetDelta.subVectors(_combatRShWorld, _combatAnchorWorld);
  const rShL = _combatTargetDelta.dot(_combatLeft);
  const rShU = _combatTargetDelta.y;
  const rShF = _combatTargetDelta.dot(_combatFwd);

  const isMovingCombat = ctx.footIkMode === 'GAIT';
  const weaveX = Math.sin(anim.idleTime * 3.6) * (isMovingCombat ? 0.011 : 0.019);
  const weaveY = Math.abs(Math.sin(anim.idleTime * 3.6)) * (isMovingCombat ? 0.007 : 0.012);
  const handPulse = Math.sin(anim.idleTime * 7.2) * (isMovingCombat ? 0.003 : 0.006);

  const leadT = (anim.combatStanceBlend + 1) * 0.5;
  // High, tight boxing/MMA guard (smoothly mirrors between Orthodox lead-left & Southpaw lead-right)
  _armGuardWork.lx =
    THREE.MathUtils.lerp(0.068, 0.082, leadT) +
    weaveX * THREE.MathUtils.lerp(0.55, 1.0, leadT);
  _armGuardWork.ly =
    THREE.MathUtils.lerp(0.208, 0.212, leadT) +
    weaveY * THREE.MathUtils.lerp(-0.35, 1.0, leadT) +
    handPulse * THREE.MathUtils.lerp(-0.6, 1.0, leadT);
  _armGuardWork.lz = THREE.MathUtils.lerp(0.218, 0.326, leadT) + handPulse * leadT;
  _armGuardWork.lHandPitch = THREE.MathUtils.lerp(-0.14, -0.16, leadT);
  _armGuardWork.lHandYaw = THREE.MathUtils.lerp(-0.62, -0.56, leadT);
  _armGuardWork.lHandRoll = THREE.MathUtils.lerp(0.12, 0.10, leadT);
  _armGuardWork.lPoleX = THREE.MathUtils.lerp(0.22, 0.30, leadT);
  _armGuardWork.lPoleY = THREE.MathUtils.lerp(-0.94, -0.84, leadT);
  _armGuardWork.lPoleZ = THREE.MathUtils.lerp(0.16, 0.24, leadT);

  _armGuardWork.rx =
    THREE.MathUtils.lerp(-0.082, -0.068, leadT) +
    weaveX * THREE.MathUtils.lerp(1.0, 0.55, leadT);
  _armGuardWork.ry =
    THREE.MathUtils.lerp(0.212, 0.208, leadT) +
    weaveY * THREE.MathUtils.lerp(1.0, -0.35, leadT) +
    handPulse * THREE.MathUtils.lerp(1.0, -0.6, leadT);
  _armGuardWork.rz = THREE.MathUtils.lerp(0.326, 0.218, leadT) + handPulse * (1 - leadT);
  _armGuardWork.rHandPitch = THREE.MathUtils.lerp(-0.16, -0.14, leadT);
  _armGuardWork.rHandYaw = THREE.MathUtils.lerp(0.56, 0.62, leadT);
  _armGuardWork.rHandRoll = THREE.MathUtils.lerp(-0.10, -0.12, leadT);
  _armGuardWork.rPoleX = THREE.MathUtils.lerp(-0.30, -0.22, leadT);
  _armGuardWork.rPoleY = THREE.MathUtils.lerp(-0.84, -0.94, leadT);
  _armGuardWork.rPoleZ = THREE.MathUtils.lerp(0.24, 0.16, leadT);

  // Resolve soft-locked target position in character-local (_combatAnchorWorld) coordinates
  let hasLockCoords = false;
  let tgtL = 0;
  let tgtU = 0.08;
  let tgtF = 0.56;
  const isDownBackfistStrike =
    hasActiveStrike &&
    (punchType === 'RIGHT_DOWN_BACKFIST' || punchType === 'LEFT_DOWN_BACKFIST');
  if (combatTargetWorld) {
    _combatTargetDelta.subVectors(combatTargetWorld, _combatAnchorWorld);
    tgtL = THREE.MathUtils.clamp(
      _combatTargetDelta.dot(_combatLeft),
      isDownBackfistStrike ? -0.48 : -0.34,
      isDownBackfistStrike ? 0.48 : 0.34
    );
    tgtU = THREE.MathUtils.clamp(
      _combatTargetDelta.y,
      isDownBackfistStrike ? -1.18 : -0.86,
      0.36
    );
    tgtF = THREE.MathUtils.clamp(
      _combatTargetDelta.dot(_combatFwd),
      isDownBackfistStrike ? -0.14 : 0.22,
      isDownBackfistStrike ? 1.10 : 0.94
    );
    hasLockCoords = true;
  }

  let leftStriking = false;
  let rightStriking = false;
  let activeLoad = 0;
  let activeDrive = 0;
  let isStraightStrike = false;

  if (hasActiveStrike) {
    if (punchType === 'JAB') {
      leftStriking = true;
      isStraightStrike = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.08, 0.27, 0.36, 0.85);
      activeLoad = load;
      activeDrive = drive;
      const { l: hitL, u: hitU, f: hitF } = computeStraightEndpoint(
        lShL, lShU, lShF, 0.538, hasLockCoords, tgtL, tgtU, tgtF
      );
      _armGuardWork.lx = THREE.MathUtils.lerp(_armGuardWork.lx, hitL, drive);
      _armGuardWork.ly = THREE.MathUtils.lerp(_armGuardWork.ly, hitU, drive);
      _armGuardWork.lz = THREE.MathUtils.lerp(_armGuardWork.lz - load * 0.015, hitF, drive);
      setLRotPole(-0.10, -1.42, 0.04, 0.20, -0.32, -0.92, drive);
      setRGuard(-0.068, 0.212, 0.215, Math.max(load, drive));
    } else if (punchType === 'RIGHT_CROSS') {
      rightStriking = true;
      isStraightStrike = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.30, 0.40, 0.87);
      activeLoad = load;
      activeDrive = drive;
      const { l: hitL, u: hitU, f: hitF } = computeStraightEndpoint(
        rShL, rShU, rShF, 0.538, hasLockCoords, tgtL, tgtU, tgtF
      );
      _armGuardWork.rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rx, -0.115, load), hitL, drive);
      _armGuardWork.ry = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.ry, 0.19, load), hitU, drive);
      _armGuardWork.rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rz, 0.145, load), hitF, drive);
      setRRotPole(-0.10, 1.44, -0.04, -0.18, -0.28, -0.94, drive);
      setLGuard(0.084, 0.212, 0.228, Math.max(load, drive));
      _armGuardWork.lPoleX = THREE.MathUtils.lerp(_armGuardWork.lPoleX, 0.26, drive);
      _armGuardWork.lPoleY = THREE.MathUtils.lerp(_armGuardWork.lPoleY, -0.90, drive);
    } else if (punchType === 'RIGHT_OVERHAND') {
      rightStriking = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.37, 0.47, 0.90);
      activeLoad = load;
      activeDrive = drive;
      const loopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.15) / 0.22, 0, 1) * Math.PI);
      const crashW = Math.max(load * 0.45, drive);
      const { l: hitL, u: hitU, f: hitF } = computeStraightEndpoint(
        rShL, rShU, rShF, 0.534, hasLockCoords, tgtL, tgtU, tgtF
      );
      _armGuardWork.rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rx, -0.24, load), hitL, drive) - loopArc * 0.20;
      _armGuardWork.ry = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.ry, 0.26, load), hitU, drive) + loopArc * 0.26;
      _armGuardWork.rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rz, 0.06, load), hitF, drive);
      setRRotPole(-0.08, -0.88, 0.06, -0.74, 0.76, -0.22, crashW);
      setLGuard(0.086, 0.214, 0.224, crashW);
    } else if (punchType === 'LEFT_OVERHAND') {
      leftStriking = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.37, 0.47, 0.90);
      activeLoad = load;
      activeDrive = drive;
      const loopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.15) / 0.22, 0, 1) * Math.PI);
      const crashW = Math.max(load * 0.45, drive);
      const { l: hitL, u: hitU, f: hitF } = computeStraightEndpoint(
        lShL, lShU, lShF, 0.532, hasLockCoords, tgtL, tgtU, tgtF
      );
      _armGuardWork.lx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lx, 0.24, load), hitL, drive) + loopArc * 0.20;
      _armGuardWork.ly = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.ly, 0.26, load), hitU, drive) + loopArc * 0.24;
      _armGuardWork.lz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lz, 0.07, load), hitF, drive);
      setLRotPole(-0.08, 0.88, -0.06, 0.74, 0.74, -0.22, crashW);
      setRGuard(-0.072, 0.212, 0.214, crashW);
    } else if (punchType === 'RIGHT_DOWN_BACKFIST') {
      rightStriking = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.35, 0.45, 0.90);
      const fallRaw = THREE.MathUtils.clamp((activeStrikeP - 0.15) / 0.20, 0, 1);
      const fallDrop =
        activeStrikeP < 0.15
          ? 0
          : activeStrikeP < 0.35
          ? Math.pow(fallRaw, 1.35)
          : activeStrikeP <= 0.45
          ? 1
          : drive;
      const swingArc =
        activeStrikeP >= 0.15 && activeStrikeP <= 0.35 ? Math.sin(fallRaw * Math.PI) : 0;
      activeLoad = load;
      activeDrive = fallDrop;
      const strikeW = Math.max(load, fallDrop);
      const rawTgtL = hasLockCoords ? tgtL : 0.0;
      const rawTgtU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -1.16, -0.08) : -0.64;
      const rawTgtF = hasLockCoords ? Math.max(tgtF, rShF - 0.06) : rShF + 0.32;
      const ddx = rawTgtL - rShL;
      const ddy = rawTgtU - rShU;
      const ddz = rawTgtF - rShF;
      const dLen = Math.hypot(ddx, ddy, ddz) || 1;
      const dScale = THREE.MathUtils.clamp(dLen, 0.18, 0.538) / dLen;
      const hitL = rShL + ddx * dScale;
      const hitU = rShU + ddy * dScale;
      const hitF = rShF + ddz * dScale;
      const rxUpper = THREE.MathUtils.lerp(_armGuardWork.rx, 0.06, load);
      const ryUpper = THREE.MathUtils.lerp(_armGuardWork.ry, 0.38, load);
      const rzUpper = THREE.MathUtils.lerp(_armGuardWork.rz, 0.14, load);
      _armGuardWork.rx = THREE.MathUtils.lerp(rxUpper, hitL, fallDrop) - swingArc * 0.14;
      _armGuardWork.ry = THREE.MathUtils.lerp(ryUpper, hitU, fallDrop);
      _armGuardWork.rz = THREE.MathUtils.lerp(rzUpper, hitF, fallDrop) + swingArc * 0.10;
      setRRotPole(
        -0.16,
        -1.36,
        0.18,
        THREE.MathUtils.lerp(-0.68, -0.54, fallDrop),
        THREE.MathUtils.lerp(0.62, 0.28, fallDrop),
        THREE.MathUtils.lerp(0.22, -0.68, fallDrop),
        strikeW
      );
      setLGuard(0.11, 0.185, 0.215, strikeW);
    } else if (punchType === 'LEFT_DOWN_BACKFIST') {
      leftStriking = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.15, 0.35, 0.45, 0.90);
      const fallRaw = THREE.MathUtils.clamp((activeStrikeP - 0.15) / 0.20, 0, 1);
      const fallDrop =
        activeStrikeP < 0.15
          ? 0
          : activeStrikeP < 0.35
          ? Math.pow(fallRaw, 1.35)
          : activeStrikeP <= 0.45
          ? 1
          : drive;
      const swingArc =
        activeStrikeP >= 0.15 && activeStrikeP <= 0.35 ? Math.sin(fallRaw * Math.PI) : 0;
      activeLoad = load;
      activeDrive = fallDrop;
      const strikeW = Math.max(load, fallDrop);
      const rawTgtL = hasLockCoords ? tgtL : 0.0;
      const rawTgtU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -1.16, -0.08) : -0.64;
      const rawTgtF = hasLockCoords ? Math.max(tgtF, lShF - 0.06) : lShF + 0.32;
      const ddx = rawTgtL - lShL;
      const ddy = rawTgtU - lShU;
      const ddz = rawTgtF - lShF;
      const dLen = Math.hypot(ddx, ddy, ddz) || 1;
      const dScale = THREE.MathUtils.clamp(dLen, 0.18, 0.538) / dLen;
      const hitL = lShL + ddx * dScale;
      const hitU = lShU + ddy * dScale;
      const hitF = lShF + ddz * dScale;
      const lxUpper = THREE.MathUtils.lerp(_armGuardWork.lx, -0.06, load);
      const lyUpper = THREE.MathUtils.lerp(_armGuardWork.ly, 0.38, load);
      const lzUpper = THREE.MathUtils.lerp(_armGuardWork.lz, 0.14, load);
      _armGuardWork.lx = THREE.MathUtils.lerp(lxUpper, hitL, fallDrop) + swingArc * 0.14;
      _armGuardWork.ly = THREE.MathUtils.lerp(lyUpper, hitU, fallDrop);
      _armGuardWork.lz = THREE.MathUtils.lerp(lzUpper, hitF, fallDrop) + swingArc * 0.10;
      setLRotPole(
        -0.16,
        1.36,
        -0.18,
        THREE.MathUtils.lerp(0.68, 0.54, fallDrop),
        THREE.MathUtils.lerp(0.62, 0.28, fallDrop),
        THREE.MathUtils.lerp(0.22, -0.68, fallDrop),
        strikeW
      );
      setRGuard(-0.11, 0.185, 0.215, strikeW);
    } else if (punchType === 'RIGHT_UPPERCUT') {
      rightStriking = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.33, 0.43, 0.88);
      activeLoad = load;
      activeDrive = drive;
      const scoopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.14) / 0.19, 0, 1) * Math.PI);
      const strikeW = Math.max(load, drive);
      const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL, -0.14, 0.14) : 0.02;
      const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU + 0.06, -0.52, 0.28) : 0.22;
      const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, rShF + 0.38) : rShF + 0.34;
      _armGuardWork.rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rx, -0.18, load), hitL, drive);
      _armGuardWork.ry = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.ry, -0.24, load), hitU, drive) - scoopArc * 0.15;
      _armGuardWork.rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rz, 0.11, load), hitF, drive);
      setRRotPole(-0.14, -1.25, 0.0, -0.14, -0.98, -0.22, strikeW);
      setLGuard(0.086, 0.214, 0.226, strikeW);
    } else if (punchType === 'LEFT_UPPERCUT') {
      leftStriking = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.14, 0.33, 0.43, 0.88);
      activeLoad = load;
      activeDrive = drive;
      const scoopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.14) / 0.19, 0, 1) * Math.PI);
      const strikeW = Math.max(load, drive);
      const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL, -0.14, 0.14) : -0.02;
      const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU + 0.06, -0.52, 0.28) : 0.22;
      const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, lShF + 0.37) : lShF + 0.33;
      _armGuardWork.lx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lx, 0.18, load), hitL, drive);
      _armGuardWork.ly = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.ly, -0.23, load), hitU, drive) - scoopArc * 0.15;
      _armGuardWork.lz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lz, 0.12, load), hitF, drive);
      setLRotPole(-0.14, 1.25, 0.0, 0.14, -0.98, -0.22, strikeW);
      setRGuard(-0.074, 0.212, 0.216, strikeW);
    } else if (punchType === 'RIGHT_HOOK') {
      rightStriking = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.33, 0.43, 0.88);
      activeLoad = load;
      activeDrive = drive;
      const arcFlare = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.13) / 0.20, 0, 1) * Math.PI);
      const swingW = Math.max(load * 0.45, drive);
      // Tight ~90 deg boxing hook sweeping horizontally across the chin past center
      const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL + 0.10, -0.04, 0.24) : 0.14;
      const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.56, 0.22) : 0.15;
      const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, rShF + 0.36) : rShF + 0.33;
      _armGuardWork.rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rx, -0.25, load), hitL, drive) - arcFlare * 0.28;
      _armGuardWork.ry = THREE.MathUtils.lerp(_armGuardWork.ry, hitU, swingW) + arcFlare * 0.03;
      _armGuardWork.rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rz, 0.13, load), hitF, drive);
      setRRotPole(-0.06, -0.32, 0.12, -0.95, 0.22, -0.14, swingW);
      setLGuard(0.088, 0.214, 0.228, swingW);
    } else if (punchType === 'LEFT_HOOK') {
      leftStriking = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.33, 0.43, 0.88);
      activeLoad = load;
      activeDrive = drive;
      const arcFlare = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.13) / 0.20, 0, 1) * Math.PI);
      const swingW = Math.max(load * 0.45, drive);
      const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL - 0.10, -0.24, 0.04) : -0.14;
      const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.56, 0.22) : 0.15;
      const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, lShF + 0.35) : lShF + 0.32;
      _armGuardWork.lx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lx, 0.25, load), hitL, drive) + arcFlare * 0.28;
      _armGuardWork.ly = THREE.MathUtils.lerp(_armGuardWork.ly, hitU, swingW) + arcFlare * 0.03;
      _armGuardWork.lz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lz, 0.14, load), hitF, drive);
      setLRotPole(-0.06, 0.32, -0.12, 0.95, 0.22, -0.14, swingW);
      setRGuard(-0.072, 0.212, 0.216, swingW);
    } else if (punchType === 'RIGHT_BODY_HOOK') {
      rightStriking = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.31, 0.41, 0.88);
      activeLoad = load;
      activeDrive = drive;
      const arcFlare = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.13) / 0.18, 0, 1) * Math.PI);
      const swingW = Math.max(load * 0.45, drive);
      const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL + 0.04, -0.10, 0.22) : 0.09;
      const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.32, -0.05) : -0.16;
      const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, rShF + 0.35) : rShF + 0.32;
      _armGuardWork.rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rx, -0.24, load), hitL, drive) - arcFlare * 0.24;
      _armGuardWork.ry = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.ry, -0.14, load), hitU, drive) - arcFlare * 0.06;
      _armGuardWork.rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rz, 0.13, load), hitF, drive);
      setRRotPole(-0.08, -0.45, 0.08, -0.84, -0.52, -0.24, swingW);
      setLGuard(0.088, 0.214, 0.226, swingW);
    } else if (punchType === 'LEFT_BODY_HOOK') {
      leftStriking = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.13, 0.31, 0.41, 0.88);
      activeLoad = load;
      activeDrive = drive;
      const arcFlare = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.13) / 0.18, 0, 1) * Math.PI);
      const swingW = Math.max(load * 0.45, drive);
      const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL - 0.04, -0.22, 0.10) : -0.09;
      const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.32, -0.05) : -0.16;
      const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, lShF + 0.34) : lShF + 0.31;
      _armGuardWork.lx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lx, 0.24, load), hitL, drive) + arcFlare * 0.24;
      _armGuardWork.ly = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.ly, -0.14, load), hitU, drive) - arcFlare * 0.06;
      _armGuardWork.lz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lz, 0.14, load), hitF, drive);
      setLRotPole(-0.08, 0.45, -0.08, 0.84, -0.52, -0.24, swingW);
      setRGuard(-0.072, 0.212, 0.216, swingW);
    } else if (punchType === 'RIGHT_BODY_CROSS') {
      rightStriking = true;
      isStraightStrike = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.10, 0.30, 0.40, 0.87);
      activeLoad = load;
      activeDrive = drive;
      const dropW = Math.max(load * 0.5, drive);
      const bodyU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.34, -0.06) : -0.18;
      const bodyL = hasLockCoords ? THREE.MathUtils.clamp(tgtL, -0.18, 0.16) : 0.0;
      const bodyF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.36, rShF + 0.54) : rShF + 0.52;
      const dx = bodyL - rShL;
      const dy = bodyU - rShU;
      const dz = bodyF - rShF;
      const rawDist = Math.hypot(dx, dy, dz) || 1;
      const sc = THREE.MathUtils.clamp(rawDist, 0.42, 0.538) / rawDist;
      _armGuardWork.rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rx, -0.12, load), rShL + dx * sc, drive);
      _armGuardWork.ry = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.ry, -0.04, load), rShU + dy * sc, drive);
      _armGuardWork.rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rz, 0.13, load), rShF + dz * sc, drive);
      _armGuardWork.rHandPitch = THREE.MathUtils.lerp(_armGuardWork.rHandPitch, -0.10, dropW);
      _armGuardWork.rHandYaw = THREE.MathUtils.lerp(_armGuardWork.rHandYaw, 1.38, drive);
      _armGuardWork.rHandRoll = THREE.MathUtils.lerp(_armGuardWork.rHandRoll, 0.0, drive);
      _armGuardWork.rPoleX = THREE.MathUtils.lerp(_armGuardWork.rPoleX, -0.20, drive);
      _armGuardWork.rPoleY = THREE.MathUtils.lerp(_armGuardWork.rPoleY, -0.40, drive);
      _armGuardWork.rPoleZ = THREE.MathUtils.lerp(_armGuardWork.rPoleZ, -0.89, drive);
      setLGuard(0.088, 0.224, 0.232, dropW);
    } else if (punchType === 'LEFT_SHOVEL_HOOK') {
      leftStriking = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.12, 0.31, 0.41, 0.88);
      activeLoad = load;
      activeDrive = drive;
      const scoopArc = Math.sin(THREE.MathUtils.clamp((activeStrikeP - 0.12) / 0.19, 0, 1) * Math.PI);
      const swingW = Math.max(load * 0.45, drive);
      const hitL = hasLockCoords ? THREE.MathUtils.clamp(tgtL - 0.02, -0.18, 0.10) : -0.05;
      const hitU = hasLockCoords ? THREE.MathUtils.clamp(tgtU, -0.26, 0.06) : -0.06;
      const hitF = hasLockCoords ? THREE.MathUtils.clamp(tgtF, 0.28, lShF + 0.36) : lShF + 0.33;
      _armGuardWork.lx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lx, 0.22, load), hitL, drive) + scoopArc * 0.18;
      _armGuardWork.ly = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.ly, -0.18, load), hitU, drive) - scoopArc * 0.10;
      _armGuardWork.lz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lz, 0.14, load), hitF, drive);
      setLRotPole(-0.08, 0.68, -0.08, 0.66, -0.72, -0.20, swingW);
      setRGuard(-0.072, 0.214, 0.218, swingW);
    } else if (punchType === 'RIGHT_ELBOW') {
      rightStriking = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.29, 0.39, 0.87);
      activeLoad = load;
      activeDrive = drive;
      const strikeW = Math.max(load * 0.45, drive);
      _armGuardWork.rx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rx, -0.20, load), 0.16, drive);
      _armGuardWork.ry = THREE.MathUtils.lerp(_armGuardWork.ry, hasLockCoords ? THREE.MathUtils.clamp(tgtU * 0.55, 0.04, 0.18) : 0.11, strikeW);
      _armGuardWork.rz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rz, 0.12, load), 0.17, drive);
      _armGuardWork.rHandPitch = THREE.MathUtils.lerp(_armGuardWork.rHandPitch, -0.06, strikeW);
      _armGuardWork.rHandYaw = THREE.MathUtils.lerp(_armGuardWork.rHandYaw, -0.40, strikeW);
      _armGuardWork.rHandRoll = THREE.MathUtils.lerp(_armGuardWork.rHandRoll, 0.0, strikeW);
      _armGuardWork.rPoleX = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rPoleX, -0.92, load), hasLockCoords ? THREE.MathUtils.clamp(tgtL + 0.22, -0.18, 0.48) : 0.26, drive);
      _armGuardWork.rPoleY = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rPoleY, 0.18, load), hasLockCoords ? THREE.MathUtils.clamp(tgtU + 0.08, 0.02, 0.38) : 0.28, drive);
      _armGuardWork.rPoleZ = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.rPoleZ, -0.28, load), 0.94, drive);
      setLGuard(0.088, 0.214, 0.228, strikeW);
    } else if (punchType === 'LEFT_ELBOW') {
      leftStriking = true;
      const { load, drive } = strikeCurve(activeStrikeP, 0.11, 0.29, 0.39, 0.87);
      activeLoad = load;
      activeDrive = drive;
      const strikeW = Math.max(load * 0.45, drive);
      _armGuardWork.lx = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lx, 0.20, load), -0.16, drive);
      _armGuardWork.ly = THREE.MathUtils.lerp(_armGuardWork.ly, hasLockCoords ? THREE.MathUtils.clamp(tgtU * 0.55, 0.04, 0.18) : 0.11, strikeW);
      _armGuardWork.lz = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lz, 0.12, load), 0.17, drive);
      _armGuardWork.lHandPitch = THREE.MathUtils.lerp(_armGuardWork.lHandPitch, -0.06, strikeW);
      _armGuardWork.lHandYaw = THREE.MathUtils.lerp(_armGuardWork.lHandYaw, 0.40, strikeW);
      _armGuardWork.lHandRoll = THREE.MathUtils.lerp(_armGuardWork.lHandRoll, 0.0, strikeW);
      _armGuardWork.lPoleX = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lPoleX, 0.92, load), hasLockCoords ? THREE.MathUtils.clamp(tgtL - 0.22, -0.48, 0.18) : -0.26, drive);
      _armGuardWork.lPoleY = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lPoleY, 0.18, load), hasLockCoords ? THREE.MathUtils.clamp(tgtU + 0.08, 0.02, 0.38) : 0.28, drive);
      _armGuardWork.lPoleZ = THREE.MathUtils.lerp(THREE.MathUtils.lerp(_armGuardWork.lPoleZ, -0.28, load), 0.94, drive);
      setRGuard(-0.072, 0.212, 0.216, strikeW);
    } else if (isStomp) {
      // GTA V-style Stomp arm balance: arms flare slightly out/up during high knee cock, then whipping-side arm drives down on stomp
      const liftT = THREE.MathUtils.smoothstep(activeStrikeP, 0.0, 0.32);
      const stompRaw = THREE.MathUtils.clamp((activeStrikeP - 0.32) / 0.16, 0, 1);
      const stompDrive =
        activeStrikeP < 0.32
          ? 0
          : activeStrikeP < 0.48
          ? Math.pow(stompRaw, 1.55)
          : activeStrikeP <= 0.56
          ? 1
          : 1 - THREE.MathUtils.smoothstep(activeStrikeP, 0.56, 0.90);
      const plantOut = THREE.MathUtils.smoothstep(activeStrikeP, 0.74, 0.93);
      const armW = liftT * (1 - plantOut);
      const ks = kickIsLeft ? -1 : 1;
      activeLoad = liftT * (1 - stompDrive);
      activeDrive = stompDrive;

      // Non-stomping guard arm stays poised/balanced near chin-chest
      const gCx = ks * THREE.MathUtils.lerp(0.18, 0.11, stompDrive);
      const gCy = THREE.MathUtils.lerp(0.19, 0.14, stompDrive);
      const gCz = THREE.MathUtils.lerp(0.24, 0.22, stompDrive);
      const gpCx = ks * 0.34;
      const gpCy = -0.82;
      const gpCz = 0.22;

      // Stomping-side arm raises wide-out for balance while lifting knee, then whips down-back during stomp impact
      const wCx = -ks * THREE.MathUtils.lerp(0.27, 0.34, stompDrive);
      const wCy = THREE.MathUtils.lerp(0.16, -0.18, stompDrive);
      const wCz = THREE.MathUtils.lerp(0.18, 0.02, stompDrive);
      const wpCx = -ks * THREE.MathUtils.lerp(0.56, 0.68, stompDrive);
      const wpCy = THREE.MathUtils.lerp(-0.62, -0.44, stompDrive);
      const wpCz = THREE.MathUtils.lerp(-0.28, -0.58, stompDrive);

      if (kickIsLeft) {
        setRGuard(toRootX(gCx, gCz, chestCosRel, chestSinRel), gCy, toRootZ(gCx, gCz, chestCosRel, chestSinRel), armW);
        setRRotPole(-0.10, 0.52, -0.10, toRootX(gpCx, gpCz, chestCosRel, chestSinRel), gpCy, toRootZ(gpCx, gpCz, chestCosRel, chestSinRel), armW);
        setLGuard(toRootX(wCx, wCz, chestCosRel, chestSinRel), wCy, toRootZ(wCx, wCz, chestCosRel, chestSinRel), armW);
        setLRotPole(0.0, -0.24, 0.0, toRootX(wpCx, wpCz, chestCosRel, chestSinRel), wpCy, toRootZ(wpCx, wpCz, chestCosRel, chestSinRel), armW);
      } else {
        setLGuard(toRootX(gCx, gCz, chestCosRel, chestSinRel), gCy, toRootZ(gCx, gCz, chestCosRel, chestSinRel), armW);
        setLRotPole(-0.10, -0.52, 0.10, toRootX(gpCx, gpCz, chestCosRel, chestSinRel), gpCy, toRootZ(gpCx, gpCz, chestCosRel, chestSinRel), armW);
        setRGuard(toRootX(wCx, wCz, chestCosRel, chestSinRel), wCy, toRootZ(wCx, wCz, chestCosRel, chestSinRel), armW);
        setRRotPole(0.0, 0.24, 0.0, toRootX(wpCx, wpCz, chestCosRel, chestSinRel), wpCy, toRootZ(wpCx, wpCz, chestCosRel, chestSinRel), armW);
      }
    } else if (isFrontPushKick || isRoundhouseKick || isLowLegKick) {
      const { load, extend, weight } = isFrontPushKick
        ? evalKickPhases(anim, activeStrikeP, 0.14, 0.34, 0.45, 0.69, 0.93)
        : isRoundhouseKick
        ? evalKickPhases(anim, activeStrikeP, 0.13, 0.35, 0.43, 0.67, 0.93)
        : evalKickPhases(anim, activeStrikeP, 0.11, 0.32, 0.41, 0.65, 0.92);
      activeLoad = load;
      activeDrive = extend;
      const armW = Math.max(weight * 0.74, extend);
      const ks = kickIsLeft ? -1 : 1;

      // 1) Non-kicking guard hand stays tucked high protecting chin in chest-aligned space
      const gCx = ks * 0.082;
      const gCy = 0.205;
      const gCz = 0.242;
      const gpCx = ks * 0.28;
      const gpCy = -0.88;
      const gpCz = 0.24;

      // 2) Kicking-side whip arm sweeps OUTSIDE & DOWN-BACK in an arc around shoulder
      const swingArc = Math.sin(THREE.MathUtils.clamp(extend, 0, 1) * Math.PI);
      const endCx = -ks * (isFrontPushKick ? 0.35 : 0.40);
      const endCy = isFrontPushKick ? -0.22 : -0.26;
      const endCz = isFrontPushKick ? -0.04 : -0.14;
      const rawWCx = THREE.MathUtils.lerp(-ks * 0.088, endCx, extend) - ks * (0.12 * load + 0.18 * swingArc);
      const rawWCy = THREE.MathUtils.lerp(0.205, endCy, extend) - 0.04 * load;
      const rawWCz = THREE.MathUtils.lerp(0.22, endCz, extend) + 0.09 * swingArc;

      const wpCx = THREE.MathUtils.lerp(-ks * 0.24, -ks * (isFrontPushKick ? 0.64 : 0.76), armW);
      const wpCy = THREE.MathUtils.lerp(-0.90, isFrontPushKick ? -0.44 : -0.34, armW);
      const wpCz = THREE.MathUtils.lerp(0.20, isFrontPushKick ? -0.58 : -0.56, armW);

      if (kickIsLeft) {
        setRGuard(toRootX(gCx, gCz, chestCosRel, chestSinRel), gCy, toRootZ(gCx, gCz, chestCosRel, chestSinRel), armW);
        setRRotPole(-0.12, 0.55, -0.10, toRootX(gpCx, gpCz, chestCosRel, chestSinRel), gpCy, toRootZ(gpCx, gpCz, chestCosRel, chestSinRel), armW);
        setLGuard(toRootX(rawWCx, rawWCz, chestCosRel, chestSinRel), rawWCy, toRootZ(rawWCx, rawWCz, chestCosRel, chestSinRel), armW);
        setLRotPole(0.02, -0.28, 0.0, toRootX(wpCx, wpCz, chestCosRel, chestSinRel), wpCy, toRootZ(wpCx, wpCz, chestCosRel, chestSinRel), armW);
      } else {
        setLGuard(toRootX(gCx, gCz, chestCosRel, chestSinRel), gCy, toRootZ(gCx, gCz, chestCosRel, chestSinRel), armW);
        setLRotPole(-0.12, -0.55, 0.10, toRootX(gpCx, gpCz, chestCosRel, chestSinRel), gpCy, toRootZ(gpCx, gpCz, chestCosRel, chestSinRel), armW);
        setRGuard(toRootX(rawWCx, rawWCz, chestCosRel, chestSinRel), rawWCy, toRootZ(rawWCx, rawWCz, chestCosRel, chestSinRel), armW);
        setRRotPole(0.02, 0.28, 0.0, toRootX(wpCx, wpCz, chestCosRel, chestSinRel), wpCy, toRootZ(wpCx, wpCz, chestCosRel, chestSinRel), armW);
      }
    } else {
      // CLINCH_KNEE / LEFT_CLINCH_KNEE: lead hand guards chin/frames target while knee-side arm whips down-back past hip
      const { load, extend, weight } = evalKickPhases(
        anim,
        activeStrikeP,
        0.11,
        0.30,
        0.41,
        0.67,
        0.93
      );
      activeLoad = load;
      activeDrive = extend;
      const armW = Math.max(weight * 0.80, extend);
      const ks = kickIsLeft ? -1 : 1;

      const closeTargetDist = combatTargetWorld
        ? Math.hypot(
            combatTargetWorld.x - joints.root.position.x,
            combatTargetWorld.z - joints.root.position.z
          )
        : 9.0;
      const clinchPull = !isAirborneKickState && closeTargetDist < 0.88 ? 1 : 0;

      // 1) Lead/opposite arm stays high protecting jaw or frames/pulls collar in tight clinch
      const gCx = ks * THREE.MathUtils.lerp(0.09, 0.08, clinchPull);
      const gCy = THREE.MathUtils.lerp(0.23, THREE.MathUtils.lerp(0.27, 0.04, extend), clinchPull);
      const gCz = THREE.MathUtils.lerp(0.26, THREE.MathUtils.lerp(0.36, 0.14, extend), clinchPull);
      const gpCx = ks * 0.30;
      const gpCy = -0.84;
      const gpCz = 0.22;

      // 2) Striking-side arm whips downward & past the hip for hip-extension torque and counterbalance
      const swingArc = Math.sin(THREE.MathUtils.clamp(extend, 0, 1) * Math.PI);
      const rawWCx = THREE.MathUtils.lerp(-ks * 0.10, -ks * 0.32, extend) - ks * (0.08 * load + 0.12 * swingArc);
      const rawWCy = THREE.MathUtils.lerp(0.22, -0.26, extend) - 0.03 * load;
      const rawWCz = THREE.MathUtils.lerp(clinchPull ? 0.34 : 0.24, -0.10, extend) + 0.06 * swingArc;

      const wpCx = THREE.MathUtils.lerp(-ks * 0.26, -ks * 0.66, armW);
      const wpCy = THREE.MathUtils.lerp(-0.88, -0.38, armW);
      const wpCz = THREE.MathUtils.lerp(0.20, -0.54, armW);

      if (kickIsLeft) {
        setRGuard(toRootX(gCx, gCz, chestCosRel, chestSinRel), gCy, toRootZ(gCx, gCz, chestCosRel, chestSinRel), armW);
        setRRotPole(-0.12, 0.55, -0.10, toRootX(gpCx, gpCz, chestCosRel, chestSinRel), gpCy, toRootZ(gpCx, gpCz, chestCosRel, chestSinRel), armW);
        setLGuard(toRootX(rawWCx, rawWCz, chestCosRel, chestSinRel), rawWCy, toRootZ(rawWCx, rawWCz, chestCosRel, chestSinRel), armW);
        setLRotPole(0.02, -0.28, 0.0, toRootX(wpCx, wpCz, chestCosRel, chestSinRel), wpCy, toRootZ(wpCx, wpCz, chestCosRel, chestSinRel), armW);
      } else {
        setLGuard(toRootX(gCx, gCz, chestCosRel, chestSinRel), gCy, toRootZ(gCx, gCz, chestCosRel, chestSinRel), armW);
        setLRotPole(-0.12, -0.55, 0.10, toRootX(gpCx, gpCz, chestCosRel, chestSinRel), gpCy, toRootZ(gpCx, gpCz, chestCosRel, chestSinRel), armW);
        setRGuard(toRootX(rawWCx, rawWCz, chestCosRel, chestSinRel), rawWCy, toRootZ(rawWCx, rawWCz, chestCosRel, chestSinRel), armW);
        setRRotPole(0.02, 0.28, 0.0, toRootX(wpCx, wpCz, chestCosRel, chestSinRel), wpCy, toRootZ(wpCx, wpCz, chestCosRel, chestSinRel), armW);
      }
    }
  }

  // Active-Ragdoll 2nd-Order Spring-Damper Arm Integration (character-anchor frame)
  _combatStrikeDesL.set(_armGuardWork.lx, _armGuardWork.ly, _armGuardWork.lz);
  _combatStrikeDesR.set(_armGuardWork.rx, _armGuardWork.ry, _armGuardWork.rz);

  if (!anim.armSpringInit) {
    anim.lArmSpringPos.copy(_combatStrikeDesL);
    anim.lArmSpringVel.set(0, 0, 0);
    anim.rArmSpringPos.copy(_combatStrikeDesR);
    anim.rArmSpringVel.set(0, 0, 0);
    anim.armSpringInit = true;
  }

  if (!anim.armPoseInit) {
    anim.lHandPitchSpring = _armGuardWork.lHandPitch;
    anim.lHandYawSpring = _armGuardWork.lHandYaw;
    anim.lHandRollSpring = _armGuardWork.lHandRoll;
    anim.rHandPitchSpring = _armGuardWork.rHandPitch;
    anim.rHandYawSpring = _armGuardWork.rHandYaw;
    anim.rHandRollSpring = _armGuardWork.rHandRoll;
    anim.lArmPole.set(_armGuardWork.lPoleX, _armGuardWork.lPoleY, _armGuardWork.lPoleZ);
    anim.rArmPole.set(_armGuardWork.rPoleX, _armGuardWork.rPoleY, _armGuardWork.rPoleZ);
    anim.armPoseInit = true;
  } else {
    const armPoseRate = 32;
    anim.lHandPitchSpring = THREE.MathUtils.damp(anim.lHandPitchSpring, _armGuardWork.lHandPitch, armPoseRate, dt);
    anim.lHandYawSpring = THREE.MathUtils.damp(anim.lHandYawSpring, _armGuardWork.lHandYaw, armPoseRate, dt);
    anim.lHandRollSpring = THREE.MathUtils.damp(anim.lHandRollSpring, _armGuardWork.lHandRoll, armPoseRate, dt);
    anim.rHandPitchSpring = THREE.MathUtils.damp(anim.rHandPitchSpring, _armGuardWork.rHandPitch, armPoseRate, dt);
    anim.rHandYawSpring = THREE.MathUtils.damp(anim.rHandYawSpring, _armGuardWork.rHandYaw, armPoseRate, dt);
    anim.rHandRollSpring = THREE.MathUtils.damp(anim.rHandRollSpring, _armGuardWork.rHandRoll, armPoseRate, dt);
    anim.lArmPole.x = THREE.MathUtils.damp(anim.lArmPole.x, _armGuardWork.lPoleX, armPoseRate, dt);
    anim.lArmPole.y = THREE.MathUtils.damp(anim.lArmPole.y, _armGuardWork.lPoleY, armPoseRate, dt);
    anim.lArmPole.z = THREE.MathUtils.damp(anim.lArmPole.z, _armGuardWork.lPoleZ, armPoseRate, dt);
    anim.rArmPole.x = THREE.MathUtils.damp(anim.rArmPole.x, _armGuardWork.rPoleX, armPoseRate, dt);
    anim.rArmPole.y = THREE.MathUtils.damp(anim.rArmPole.y, _armGuardWork.rPoleY, armPoseRate, dt);
    anim.rArmPole.z = THREE.MathUtils.damp(anim.rArmPole.z, _armGuardWork.rPoleZ, armPoseRate, dt);
  }

  if (!anim.combatVelInit) {
    anim.combatPrevVelX = velX;
    anim.combatPrevVelZ = velZ;
    anim.combatVelInit = true;
  }
  const safeCombatDt = Math.max(0.004, dt);
  const accelX = THREE.MathUtils.clamp((velX - anim.combatPrevVelX) / safeCombatDt, -24, 24);
  const accelZ = THREE.MathUtils.clamp((velZ - anim.combatPrevVelZ) / safeCombatDt, -24, 24);
  anim.combatPrevVelX = velX;
  anim.combatPrevVelZ = velZ;

  // Attenuate inertial lag on the active striking fist & kick arms so trajectories stay smooth
  const accelLocalL = accelX * _combatLeft.x + accelZ * _combatLeft.z;
  const accelLocalF = accelX * _combatFwd.x + accelZ * _combatFwd.z;
  const inertL = -accelLocalL * 0.065 - yawRate * 0.04;
  const inertF = -accelLocalF * 0.075;
  const inertU = -Math.min(Math.max(verticalSpeed, -4), 4) * 0.035;
  const lInertScale = leftStriking ? 0.18 : isLegStrike ? 0.35 : 1.0;
  const rInertScale = rightStriking ? 0.18 : isLegStrike ? 0.35 : 1.0;

  anim.lArmSpringVel.x += inertL * lInertScale * dt * 12;
  anim.lArmSpringVel.y += inertU * lInertScale * dt * 12;
  anim.lArmSpringVel.z += inertF * lInertScale * dt * 12;
  anim.rArmSpringVel.x += inertL * rInertScale * dt * 12;
  anim.rArmSpringVel.y += inertU * rInertScale * dt * 12;
  anim.rArmSpringVel.z += inertF * rInertScale * dt * 12;

  // Chamber impulse on strike start, then explosive snap impulse when drive kicks in
  if (hasActiveStrike && combatStrikeId > 0 && combatStrikeId !== anim.lastCombatStrikeId) {
    anim.lastCombatStrikeId = combatStrikeId;
    if (rightStriking) {
      if (punchType === 'RIGHT_DOWN_BACKFIST') {
        anim.rArmSpringVel.y += 1.45;
      } else {
        anim.rArmSpringVel.z -= 0.35;
        if (punchType === 'RIGHT_UPPERCUT') anim.rArmSpringVel.y -= 0.95;
        if (punchType === 'RIGHT_HOOK' || punchType === 'RIGHT_BODY_HOOK') anim.rArmSpringVel.x -= 0.55;
      }
    } else if (leftStriking) {
      if (punchType === 'LEFT_DOWN_BACKFIST') {
        anim.lArmSpringVel.y += 1.45;
      } else {
        anim.lArmSpringVel.z -= 0.35;
        if (punchType === 'LEFT_UPPERCUT') anim.lArmSpringVel.y -= 0.90;
        if (punchType === 'LEFT_HOOK' || punchType === 'LEFT_BODY_HOOK') anim.lArmSpringVel.x += 0.55;
      }
    }
  }
  if (
    hasActiveStrike &&
    combatStrikeId > 0 &&
    combatStrikeId !== anim.combatDriveFiredStrikeId &&
    activeDrive > 0.04
  ) {
    anim.combatDriveFiredStrikeId = combatStrikeId;
    if (rightStriking) {
      anim.rArmSpringVel.z += 1.35;
      if (punchType === 'RIGHT_UPPERCUT') anim.rArmSpringVel.y += 0.85;
      if (punchType === 'RIGHT_HOOK' || punchType === 'RIGHT_BODY_HOOK') anim.rArmSpringVel.x += 0.65;
      if (punchType === 'RIGHT_OVERHAND') anim.rArmSpringVel.y += 0.55;
    } else if (leftStriking) {
      anim.lArmSpringVel.z += 1.25;
      if (punchType === 'LEFT_UPPERCUT') anim.lArmSpringVel.y += 0.80;
      if (punchType === 'LEFT_HOOK' || punchType === 'LEFT_BODY_HOOK') anim.lArmSpringVel.x -= 0.65;
      if (punchType === 'LEFT_OVERHAND') anim.lArmSpringVel.y += 0.50;
    }
  }

  // Physical impact recoil impulse when fist connects with dummy/door (skip arm flinch on kicks)
  if (combatImpactSeq > 0 && combatImpactSeq !== anim.lastCombatImpactSeq) {
    anim.lastCombatImpactSeq = combatImpactSeq;
    if (!isLegStrike) {
      const impStr = THREE.MathUtils.clamp(combatImpactStrength || 1, 0.35, 2.0);
      let recL = 0;
      let recU = 0.24 * impStr;
      let recF = -1.65 * impStr;
      if (combatImpactDirWorld) {
        recL = -combatImpactDirWorld.dot(_combatLeft) * 1.25 * impStr;
        recU = (-combatImpactDirWorld.y * 1.1 + 0.18) * impStr;
        recF = -Math.max(0.45, combatImpactDirWorld.dot(_combatFwd)) * 1.75 * impStr;
      }
      if (combatImpactSide === 1) {
        anim.lArmSpringVel.x += recL;
        anim.lArmSpringVel.y += recU;
        anim.lArmSpringVel.z += recF;
      } else {
        anim.rArmSpringVel.x += recL;
        anim.rArmSpringVel.y += recU;
        anim.rArmSpringVel.z += recF;
      }
      anim.combatTorsoPitchVel -= 1.35 * impStr;
      anim.combatTorsoYawVel -= combatImpactSide * 1.55 * impStr;
    }
  }

  const kGuard = 280;
  const cGuard = 26;
  const driveK = THREE.MathUtils.smoothstep(activeDrive, 0.02, 0.28);
  const loadK = THREE.MathUtils.smoothstep(activeLoad, 0.02, 0.25);
  const kStrike = Math.max(
    THREE.MathUtils.lerp(320, isDownBackfistStrike ? 1850 : 780, driveK),
    THREE.MathUtils.lerp(320, 420, loadK)
  );
  const cStrike = Math.max(
    THREE.MathUtils.lerp(28, isDownBackfistStrike ? 64 : 39, driveK),
    THREE.MathUtils.lerp(28, 32, loadK)
  );

  const kL = leftStriking ? kStrike : kGuard;
  const cL = leftStriking ? cStrike : cGuard;
  const kR = rightStriking ? kStrike : kGuard;
  const cR = rightStriking ? cStrike : cGuard;

  const subSpringDt = Math.min(0.025, dt) / 2;
  stepArmSpring(anim.lArmSpringPos, anim.lArmSpringVel, _combatStrikeDesL, kL, cL, subSpringDt, isDownBackfistStrike);
  stepArmSpring(anim.rArmSpringPos, anim.rArmSpringVel, _combatStrikeDesR, kR, cR, subSpringDt, isDownBackfistStrike);

  setCombatArmWorldTarget(_lhTargetWorld, anim.lArmSpringPos);
  setCombatArmWorldTarget(_rhTargetWorld, anim.rArmSpringPos);

  setCombatArmPoleLocal(_combatPoleL, anim.lArmPole.x, anim.lArmPole.y, anim.lArmPole.z);
  setCombatArmPoleLocal(_combatPoleR, anim.rArmPole.x, anim.rArmPole.y, anim.rArmPole.z);

  const lReachMargin =
    isDownBackfistStrike && leftStriking
      ? 0.004
      : isStraightStrike && leftStriking
      ? 0.008
      : 0.018;
  const rReachMargin =
    isDownBackfistStrike && rightStriking
      ? 0.004
      : isStraightStrike && rightStriking
      ? 0.008
      : 0.018;

  applyTwoBoneArmIK(
    joints.chest,
    joints.leftShoulder,
    joints.leftElbow,
    joints.leftHand,
    _lhTargetWorld,
    1,
    guardW,
    anim.lHandPitchSpring,
    _combatPoleL,
    anim.lHandYawSpring,
    anim.lHandRollSpring,
    lReachMargin
  );
  applyTwoBoneArmIK(
    joints.chest,
    joints.rightShoulder,
    joints.rightElbow,
    joints.rightHand,
    _rhTargetWorld,
    -1,
    guardW,
    anim.rHandPitchSpring,
    _combatPoleR,
    anim.rHandYawSpring,
    anim.rHandRollSpring,
    rReachMargin
  );
}
