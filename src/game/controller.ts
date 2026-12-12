import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildSanAndreasCameraInput, RockstarCameraRig } from './camera';
import { CombatContext, CombatEngine } from './combat';
import {
  evaluateClipFrame,
  exportCharacterGlb,
  exportLocomotionJson,
  resetPlayerJointsToRest,
} from './locomotion/animBaker';
import { AnimClipId, AnimClipSpec, getClipSpecById } from './locomotion/spec';
import { MAX_STAMINA, MovementEngine } from './movement';
import { PHYSICS_CONSTANTS, PhysicsEngine } from './physics';
import { getPhysiqueModifiers } from './physique';
import { AnimPoseInput, AnimRuntimeState, createAnimRuntime, updatePlayerAnimation } from './animation';
import { createPlayerRig, PlayerRig } from './playerModel';
import { ActiveHumanoidRagdoll, RagdollEngine, RecoveryIkState } from './ragdoll';
import { createProceduralTextures, ProceduralTextureSet } from './textures';
import { ControllerSettings, HudTelemetry, MovementState, SurfaceType } from './types';
import { createSanAndreasWorld, WorldEnvironment } from './world';
import type { MovementStepContext } from './movement';
import type { SanAndreasCameraBridgeState } from './camera/sanAndreasAdapter';

const { STEP_UP_MAX_GROUNDED, STEP_UP_MAX_AIR } = PHYSICS_CONSTANTS;

function areTelemetryEqual(a: HudTelemetry, b: HudTelemetry): boolean {
  return (
    a.state === b.state &&
    a.moveBlendRatio === b.moveBlendRatio &&
    a.sprintMeter === b.sprintMeter &&
    a.speed === b.speed &&
    a.verticalSpeed === b.verticalSpeed &&
    a.moveFwd === b.moveFwd &&
    a.moveLeft === b.moveLeft &&
    a.movingBackward === b.movingBackward &&
    a.previewClipId === b.previewClipId &&
    a.health === b.health &&
    a.maxHealth === b.maxHealth &&
    a.recentDamage === b.recentDamage &&
    a.wasted === b.wasted &&
    a.stamina === b.stamina &&
    a.maxStamina === b.maxStamina &&
    a.fatStage === b.fatStage &&
    a.fitStage === b.fitStage &&
    a.buildTitle === b.buildTitle &&
    a.crouching === b.crouching &&
    a.grounded === b.grounded &&
    a.surface === b.surface &&
    a.altitude === b.altitude &&
    a.facingDeg === b.facingDeg &&
    a.pointerLocked === b.pointerLocked &&
    a.combatGuardActive === b.combatGuardActive &&
    a.combatRangeLabel === b.combatRangeLabel &&
    a.lastStrikeType === b.lastStrikeType &&
    a.lastHitPart === b.lastHitPart &&
    a.lastStrikeDamage === b.lastStrikeDamage &&
    a.combatComboCount === b.combatComboCount &&
    a.combatComboDamage === b.combatComboDamage &&
    a.landRollKind === b.landRollKind &&
    a.rollJumpPrimed === b.rollJumpPrimed &&
    a.ragdollMode === b.ragdollMode &&
    a.ragdollVulnerability === b.ragdollVulnerability
  );
}

export class SanAndreasController {
  private container: HTMLElement;
  private onTelemetry: (t: HudTelemetry) => void;
  private onContextStatus: (lost: boolean) => void;

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private sunLight!: THREE.DirectionalLight;
  private isSoftwareGl = false;

  private textures!: ProceduralTextureSet;
  private world!: WorldEnvironment;
  private physics!: PhysicsEngine;
  private ragdollEngine = new RagdollEngine();
  private combat!: CombatEngine;
  private movement!: MovementEngine;
  private playerRig!: PlayerRig;
  private animRuntime: AnimRuntimeState = createAnimRuntime();

  private settings: ControllerSettings;

  private frameId = 0;
  private disposed = false;
  private lastTimestamp = 0;
  private telemetryTimer = 0;

  // Subtle ground dust puff pool (no ring shockwave)
  private impactGroup!: THREE.Group;
  private impactDustPuffs: THREE.Mesh[] = [];
  private impactDustDirs: Array<{ x: number; y: number; z: number }> = [];
  private impactFxTimer = 0;
  private impactFxDuration = 0.38;
  private impactFxScale = 1;
  private impactFxGeos: THREE.BufferGeometry[] = [];
  private impactFxMats: THREE.Material[] = [];

  // Fall ragdoll instance (driven by unified RagdollEngine)
  private playerRagdoll!: ActiveHumanoidRagdoll;

  // Rockstar-grade third-person camera rig
  private cameraRig!: RockstarCameraRig;
  private isDraggingLook = false;
  private pointerLocked = false;
  private lookBehind = false;

  private keys = new Set<string>();

  // Clip Preview & Engine Export state
  private previewClipSpec: AnimClipSpec | null = null;
  private previewTime = 0;
  private previewPaused = false;

  // Reusable per-frame input & telemetry objects (zero GC pressure in tick loop)
  private movementStepInput!: MovementStepContext;
  private animInput!: AnimPoseInput;
  private cameraBridgeState!: SanAndreasCameraBridgeState;
  private telemetrySnap: HudTelemetry | null = null;
  private lastEmittedTelemetry: HudTelemetry | null = null;

  private cleanupFns: Array<() => void> = [];

  constructor(
    container: HTMLElement,
    initialSettings: ControllerSettings,
    onTelemetry: (t: HudTelemetry) => void,
    onContextStatus: (lost: boolean) => void
  ) {
    this.container = container;
    this.settings = { ...initialSettings };
    this.onTelemetry = onTelemetry;
    this.onContextStatus = onContextStatus;

    this.initRendererAndScene();
    this.cameraRig = new RockstarCameraRig(this.settings.cameraDistance, this.movement.pos);
    this.initReusableBuffers();
    this.bindEvents();

    this.lastTimestamp = performance.now();
    this.movement.lastInputTime = this.lastTimestamp / 1000;
    this.tick(this.lastTimestamp);
  }

  private initReusableBuffers(): void {
    this.movementStepInput = {
      keys: this.keys,
      settings: this.settings,
      camYaw: this.cameraRig.yaw,
      camPitch: this.cameraRig.pitch,
      camCurrentPos: this.cameraRig.currentPos,
      camCurrentLook: this.cameraRig.currentLook,
      lookBehind: this.lookBehind,
      playerRig: this.playerRig,
      playerRagdoll: this.playerRagdoll,
      animRuntime: this.animRuntime,
      resetAnimRuntime: this.resetAnimRuntime,
      onSpawnImpactFx: this.spawnFloorImpact,
      onCameraImpactVel: this.addCameraImpactVel,
      onWasted: this.handleWasted,
      onTriggerAirKick: this.handleTriggerAirKick,
    };
    this.cameraBridgeState = {
      dt: 0.016,
      nowSec: 0,
      movement: this.movement,
      combat: this.combat,
      ragdollEngine: this.ragdollEngine,
      playerRagdoll: this.playerRagdoll,
      animRuntime: this.animRuntime,
      physics: this.physics,
      settings: this.settings,
      lookBehind: this.lookBehind,
    };
    this.animInput = {
      state: this.movement.state,
      moveBlendRatio: 0,
      sprintMeter: 0,
      velX: 0,
      velZ: 0,
      verticalSpeed: 0,
      yawRate: 0,
      muscle: this.settings.muscle,
      fat: this.settings.fat,
      dt: 0.016,
      playerWorldY: 0,
      physicsWorldY: 0,
      landingImpact: 0,
      landingImpactSide: 1,
      landHardDuration: 0.52,
      landRollKind: null,
      rollJumpPrimed: false,
      ragdollDirX: 0,
      ragdollDirZ: 1,
      ragdollOnGround: false,
      ragdollAirTime: 0,
      ragdollRecoverTime: 0,
      ragdollRecoverDuration: 0.5,
      ragdollImpactSpeed: 0,
      wallSlamSide: 1,
      ladder: null,
      doorReach: null,
      doorBargeProgress: 0,
      doorBargeSide: 1,
      doorBargeStrength: 0,
      combatGuard: false,
      punchProgress: 0,
      punchType: 'JAB',
      combatTargetWorld: null,
      combatStrikeId: 0,
      combatStanceSign: 1,
      combatImpactSeq: 0,
      combatImpactSide: 1,
      combatImpactDirWorld: null,
      combatImpactStrength: 0,
      combatTargetLower: false,
      sampleSurfaceHeight: this.sampleSurfaceAtFoot,
      resolveFootClearance: this.physics.resolveFootClearance,
      sampleKickObstacle: this.physics.sweepKickObstacle,
    };
  }

  private detectSoftwareGl(): boolean {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  }

  private initRendererAndScene(): void {
    this.isSoftwareGl = this.detectSoftwareGl();

    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const skyColor = new THREE.Color(0xd7ba93);
    this.scene.background = skyColor;
    this.scene.fog = new THREE.FogExp2(0xd7ba93, 0.0082);

    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.1, 280);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0x9ac4e8, 0x876749, 0.72);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xffe1b0, 1.85);
    this.sunLight.position.set(28, 36, 18);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 110;
    const d = 26;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const rimLight = new THREE.DirectionalLight(0x88b4e6, 0.45);
    rimLight.position.set(-22, 16, -24);
    this.scene.add(rimLight);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(maxAniso);

    this.world = createSanAndreasWorld(this.textures, this.ragdollEngine);
    this.scene.add(this.world.group);
    this.physics = new PhysicsEngine(this.world);
    this.combat = new CombatEngine(this.physics);
    this.movement = new MovementEngine(this.physics, this.ragdollEngine, this.combat);

    this.playerRig = createPlayerRig(this.textures);
    this.movement.initHealth(this.settings.muscle, this.settings.fat);
    this.playerRig.applyBodyStats(this.settings.muscle, this.settings.fat);
    this.playerRig.joints.root.position.copy(this.movement.pos);
    this.playerRig.joints.root.rotation.y = this.movement.currentRotation;
    this.scene.add(this.playerRig.joints.root);

    this.playerRagdoll = this.ragdollEngine.createHumanoidRagdoll(
      this.playerRig.joints,
      this.movement.pos.x,
      this.movement.pos.z,
      this.movement.currentRotation,
      this.sampleSurfaceAtFoot,
      this.world.colliders,
      {
        startCalm: true,
        autoCalmWhenSettled: false,
        autoGetUp: true,
        syncRootToWorldZero: false,
        baseGroundSampler: (x, z) => this.physics.getBaseFloorY(x, z),
        doors: this.world.doors,
        sweepers: this.world.sweepers,
      }
    );

    this.initImpactFx();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  private initImpactFx(): void {
    this.impactGroup = new THREE.Group();
    this.impactGroup.visible = false;
    this.scene.add(this.impactGroup);

    const puffGeo = new THREE.DodecahedronGeometry(0.065, 0);
    this.impactFxGeos.push(puffGeo);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + 0.25;
      const puffMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xbdb1a0 : 0x9f9282,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      this.impactFxMats.push(puffMat);
      const puff = new THREE.Mesh(puffGeo, puffMat);
      this.impactGroup.add(puff);
      this.impactDustPuffs.push(puff);
      this.impactDustDirs.push({
        x: Math.cos(ang),
        y: 0.35 + (i % 3) * 0.14,
        z: Math.sin(ang),
      });
    }
  }

  private spawnFloorImpact = (
    x: number,
    floorY: number,
    z: number,
    strength: number
  ): void => {
    const s = THREE.MathUtils.clamp(strength, 0.25, 1.2);
    this.impactGroup.position.set(x, floorY + 0.015, z);
    this.impactGroup.visible = true;
    this.impactFxDuration = 0.32 + s * 0.14;
    this.impactFxTimer = this.impactFxDuration;
    this.impactFxScale = 0.55 + s * 0.55;
  };

  private addCameraImpactVel = (delta: number): void => {
    this.cameraRig?.addImpactVelocity(delta);
  };

  private handleTriggerAirKick = (): void => {
    this.combat.handleKickAttackPressed(this.createCombatContext());
  };

  private updateImpactFx(dt: number): void {
    if (this.impactFxTimer <= 0) {
      if (this.impactGroup.visible) this.impactGroup.visible = false;
      return;
    }
    this.impactFxTimer = Math.max(0, this.impactFxTimer - dt);
    const p = 1 - this.impactFxTimer / Math.max(0.01, this.impactFxDuration);
    const easeOut = 1 - Math.pow(1 - p, 2.2);
    const fade = Math.pow(1 - p, 1.8);

    for (let i = 0; i < this.impactDustPuffs.length; i++) {
      const puff = this.impactDustPuffs[i];
      const dir = this.impactDustDirs[i];
      const dist = (0.14 + easeOut * 0.58) * this.impactFxScale;
      const lift = Math.sin(Math.min(1, p * 1.15) * Math.PI) * 0.12 * this.impactFxScale * dir.y;
      puff.position.set(dir.x * dist, lift + 0.025, dir.z * dist);
      const pScale = (0.5 + easeOut * 1.05) * (0.6 + this.impactFxScale * 0.35);
      puff.scale.setScalar(pScale);
      (puff.material as THREE.MeshBasicMaterial).opacity = 0.24 * fade;
    }
  }

  private createCombatContext(): CombatContext {
    return this.movement.createCombatContext({
      camYaw: this.cameraRig.yaw,
      camPitch: this.cameraRig.pitch,
      camCurrentPos: this.cameraRig.currentPos,
      camCurrentLook: this.cameraRig.currentLook,
      muscle: this.settings.muscle,
      infiniteStamina: this.settings.infiniteStamina,
      playerRig: this.playerRig,
      onSpawnImpactFx: this.spawnFloorImpact,
      onCameraImpactVel: this.addCameraImpactVel,
    });
  }

  private bindEvents(): void {
    const canvas = this.renderer.domElement;

    const onResize = () => {
      const w = Math.max(1, this.container.clientWidth);
      const h = Math.max(1, this.container.clientHeight);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);
    this.cleanupFns.push(() => window.removeEventListener('resize', onResize));

    const onContextLost = (e: Event) => {
      e.preventDefault();
      this.onContextStatus(true);
    };
    const onContextRestored = () => {
      this.onContextStatus(false);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
    this.cleanupFns.push(() => {
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
    });

    const onPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === canvas;
    };
    document.addEventListener('pointerlockchange', onPointerLockChange);
    this.cleanupFns.push(() => document.removeEventListener('pointerlockchange', onPointerLockChange));

    const onMouseDown = (e: MouseEvent) => {
      this.movement.lastInputTime = performance.now() / 1000;
      if (e.button === 2) {
        e.preventDefault();
        this.combat.setAttackModeHeld(true);
      } else if (e.button === 0) {
        this.combat.handlePrimaryAttackPressed(this.createCombatContext());
        this.isDraggingLook = true;
        if (!this.pointerLocked && canvas.requestPointerLock) {
          try {
            const maybePromise = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
            if (maybePromise && typeof maybePromise.catch === 'function') {
              maybePromise.catch(() => {});
            }
          } catch {
            // Fallback to drag look
          }
        }
      } else if (e.button === 1) {
        e.preventDefault();
        this.centerCameraBehindPlayer();
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) this.isDraggingLook = false;
      if (e.button === 2) this.combat.setAttackModeHeld(false);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (this.pointerLocked || this.isDraggingLook || this.combat.attackModeHeld) {
        this.cameraRig.addLookDelta(e.movementX, e.movementY, performance.now() / 1000);
      }
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    const onWheel = (e: WheelEvent) => {
      this.settings.cameraDistance = this.cameraRig.addZoomDelta(e.deltaY);
    };

    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);
    canvas.addEventListener('contextmenu', onContextMenu);
    canvas.addEventListener('wheel', onWheel, { passive: true });
    this.cleanupFns.push(() => {
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('wheel', onWheel);
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.repeat) return;

      const wasPressed = this.keys.has(e.code);
      this.keys.add(e.code);

      if (e.code === 'Space') e.preventDefault();

      this.movement.handleKeyDown(
        e.code,
        wasPressed,
        this.keys,
        this.settings,
        performance.now() / 1000,
        this.playerRagdoll,
        this.playerRig,
        () => this.resetPlayer(),
        () => this.centerCameraBehindPlayer()
      );

      if (e.code === 'KeyF' && !wasPressed) {
        if (!this.movement.handleKickPressed()) {
          this.combat.handleKickAttackPressed(this.createCombatContext());
        }
      }

      if (e.code === 'KeyV') {
        this.lookBehind = true;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      this.movement.handleKeyUp(e.code, this.settings);
      if (e.code === 'KeyV') {
        this.lookBehind = false;
      }
    };

    const onBlur = () => {
      this.keys.clear();
      this.lookBehind = false;
      this.isDraggingLook = false;
      this.movement.clearInputs();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    this.cleanupFns.push(() => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    });
  }

  public updateSettings(next: Partial<ControllerSettings>): void {
    const prevMuscle = this.settings.muscle;
    const prevFat = this.settings.fat;

    this.settings = { ...this.settings, ...next };

    if (this.settings.muscle !== prevMuscle || this.settings.fat !== prevFat) {
      this.playerRig.applyBodyStats(this.settings.muscle, this.settings.fat);
      this.movement.updatePhysique(this.settings.muscle, this.settings.fat);
    }
  }

  public resetPlayer(): void {
    this.movement.reset(this.settings, this.playerRagdoll);
    this.cameraRig.snapTo(this.movement.pos, -Math.PI / 2, 0.24, this.settings.cameraDistance);
    this.impactFxTimer = 0;
    if (this.impactGroup) this.impactGroup.visible = false;
    resetPlayerJointsToRest(this.playerRig.joints);
    this.playerRig.applyBodyStats(this.settings.muscle, this.settings.fat);
    this.playerRig.joints.root.position.copy(this.movement.pos);
    this.playerRig.joints.root.rotation.set(0, this.movement.currentRotation, 0);
    this.animRuntime = createAnimRuntime();
    this.physics.resetDuffelBag();
    this.previewClipSpec = null;
    this.previewTime = 0;
    this.previewPaused = false;
    if (this.world?.doors) {
      for (const door of this.world.doors) {
        door.angle = 0;
        door.angularVel = 0;
        door.pivot.rotation.y = 0;
      }
    }
    if (this.world?.sweepers) {
      for (const sw of this.world.sweepers) {
        sw.cooldown = 0;
      }
    }
    if (this.world?.dummies) {
      for (const dummy of this.world.dummies) {
        dummy.health = dummy.maxHealth;
        dummy.lastDamageDealt = 0;
        dummy.totalDamageDealt = 0;
        dummy.damageFlashTimer = 0;
        dummy.tiltX = 0;
        dummy.tiltZ = 0;
        dummy.tiltVelX = 0;
        dummy.tiltVelZ = 0;
        if (dummy.resetArticulation) {
          dummy.resetArticulation();
        } else {
          dummy.bodyPivot.rotation.set(0, 0, 0);
        }
        dummy.updateHealthBar();
      }
    }
  }

  public setPreviewClip(clipId: AnimClipId | null): void {
    if (!clipId) {
      this.previewClipSpec = null;
      this.previewTime = 0;
      this.previewPaused = false;
      this.animRuntime = createAnimRuntime();
      this.movement.state = this.movement.crouching ? 'CROUCH_IDLE' : 'IDLE';
      return;
    }

    const spec = getClipSpecById(clipId);
    if (!spec) return;
    this.previewClipSpec = spec;
    this.previewTime = 0;
    this.previewPaused = false;
    this.animRuntime = createAnimRuntime();
    this.animRuntime.lastState = spec.state;
    this.animRuntime.smoothMoveFwd = spec.moveFwd;
    this.animRuntime.smoothMoveLeft = spec.moveLeft;
    this.animRuntime.smoothSpeed = spec.speed;
    resetPlayerJointsToRest(this.playerRig.joints);
    this.movement.state = spec.state;
  }

  public setPreviewPaused(paused: boolean): void {
    this.previewPaused = paused;
  }

  public async exportGlb(clipId?: AnimClipId): Promise<{ clipCount: number; filename: string }> {
    return exportCharacterGlb(
      this.textures,
      this.settings.muscle,
      this.settings.fat,
      clipId ? [clipId] : undefined
    );
  }

  public exportJson(clipId?: AnimClipId): { clipCount: number; filename: string } {
    return exportLocomotionJson(
      this.textures,
      this.settings.muscle,
      this.settings.fat,
      clipId ? [clipId] : undefined
    );
  }

  public centerCameraBehindPlayer(): void {
    this.cameraRig.centerBehind(this.movement.currentRotation);
  }

  private getFloorHeightUnderPlayer(
    x: number,
    z: number,
    currentY: number,
    stepAllowance = this.movement.grounded ? STEP_UP_MAX_GROUNDED : STEP_UP_MAX_AIR
  ): { y: number; surface: SurfaceType } {
    return this.physics.getFloorHeightUnder(x, z, currentY, stepAllowance);
  }

  private sampleSurfaceAtFoot = (
    x: number,
    z: number,
    refY: number,
    supportRadius?: number
  ): number => {
    return this.physics.sampleSurfaceAtFoot(x, z, refY, supportRadius);
  };

  private resetAnimRuntime = (
    nextState: MovementState,
    preservedPelvisY?: number,
    recoveryIk?: RecoveryIkState
  ): void => {
    const startPelvisY = preservedPelvisY ?? this.playerRig.joints.pelvis.position.y;
    this.animRuntime = createAnimRuntime();
    if (recoveryIk) {
      this.animRuntime.basePelvisY = recoveryIk.basePelvisY;
      this.animRuntime.pelvisIkDrop = recoveryIk.pelvisIkDrop;
      this.animRuntime.lFootSurfaceY = recoveryIk.lFootSurfaceY;
      this.animRuntime.rFootSurfaceY = recoveryIk.rFootSurfaceY;
      this.animRuntime.lFootTargetY = recoveryIk.lFootTargetY;
      this.animRuntime.rFootTargetY = recoveryIk.rFootTargetY;
      this.animRuntime.lFootIkBlend = recoveryIk.lFootIkBlend;
      this.animRuntime.rFootIkBlend = recoveryIk.rFootIkBlend;
      this.animRuntime.lSwingStartSurfY = recoveryIk.lFootSurfaceY;
      this.animRuntime.rSwingStartSurfY = recoveryIk.rFootSurfaceY;
      this.animRuntime.lStanceLockSurfY = recoveryIk.lFootSurfaceY;
      this.animRuntime.rStanceLockSurfY = recoveryIk.rFootSurfaceY;
      this.animRuntime.ikInitialized = true;
    } else {
      this.animRuntime.basePelvisY = THREE.MathUtils.clamp(startPelvisY, -0.64, 0.14);
    }
    this.animRuntime.transitionDuration = 0.34;
    this.animRuntime.transitionTimer = 0.34;
    this.animRuntime.lastState = nextState;
  };

  private handleWasted = (): void => {
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }
  };

  private updateCamera(dt: number, nowSec: number): void {
    this.combat.updateCameraRecoil(dt);

    const bridge = this.cameraBridgeState;
    bridge.dt = dt;
    bridge.nowSec = nowSec;
    bridge.animRuntime = this.animRuntime;
    bridge.settings = this.settings;
    bridge.lookBehind = this.lookBehind;

    this.cameraRig.update(this.camera, buildSanAndreasCameraInput(bridge));

    this.sunLight.position.set(
      this.movement.pos.x + 28,
      this.movement.pos.y + 36,
      this.movement.pos.z + 18
    );
    this.sunLight.target.position.copy(this.movement.pos);
  }

  private emitTelemetryIfChanged(next: HudTelemetry): void {
    if (!this.lastEmittedTelemetry) {
      this.lastEmittedTelemetry = { ...next };
      this.onTelemetry({ ...next });
      return;
    }
    if (!areTelemetryEqual(next, this.lastEmittedTelemetry)) {
      Object.assign(this.lastEmittedTelemetry, next);
      this.onTelemetry({ ...next });
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext | null;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = requestAnimationFrame(cb);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (status === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (timestamp: number): void => {
    if (this.disposed) return;

    const rawDt = (timestamp - this.lastTimestamp) / 1000;
    this.lastTimestamp = timestamp;
    const dt = THREE.MathUtils.clamp(rawDt, 0.001, 0.05);
    const nowSec = timestamp / 1000;

    if (this.previewClipSpec) {
      const spec = this.previewClipSpec;
      if (!this.previewPaused) {
        this.previewTime += dt;
        if (spec.looping && spec.durationSec > 0.01) {
          this.previewTime = this.previewTime % spec.durationSec;
        } else if (this.previewTime > spec.durationSec) {
          this.previewTime = 0;
        }
      }

      this.playerRig.joints.root.position.set(
        this.movement.pos.x,
        this.movement.pos.y,
        this.movement.pos.z
      );
      this.playerRig.joints.root.rotation.y = this.movement.currentRotation;

      const floor = this.getFloorHeightUnderPlayer(
        this.movement.pos.x,
        this.movement.pos.z,
        this.movement.pos.y,
        STEP_UP_MAX_GROUNDED
      );
      this.playerRig.joints.contactShadow.position.y = floor.y - this.movement.pos.y + 0.015;
      this.playerRig.joints.contactShadow.scale.setScalar(1);
      (this.playerRig.joints.contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.55;

      evaluateClipFrame(
        this.playerRig.joints,
        this.animRuntime,
        spec,
        this.previewTime,
        this.previewPaused ? 0.001 : dt,
        this.settings.muscle,
        this.settings.fat,
        this.movement.pos.y,
        this.movement.pos.y,
        this.sampleSurfaceAtFoot,
        this.playerRig.updateDuffelPhysics
      );

      this.updateCamera(dt, nowSec);
      this.renderer.render(this.scene, this.camera);

      this.telemetryTimer += dt;
      if (this.telemetryTimer >= 0.05) {
        this.telemetryTimer = 0;
        const deg =
          ((THREE.MathUtils.radToDeg(this.movement.currentRotation) % 360) + 360) % 360;
        const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
        if (!this.telemetrySnap) {
          this.telemetrySnap = {
            state: spec.state,
            moveBlendRatio: spec.moveBlendRatio,
            sprintMeter: spec.sprintMeter,
            speed: spec.speed,
            verticalSpeed: 0,
            moveFwd: spec.moveFwd,
            moveLeft: spec.moveLeft,
            movingBackward: spec.moveFwd < -0.15,
            previewClipId: spec.id,
            health: this.movement.health,
            maxHealth: this.movement.maxHealth,
            recentDamage: 0,
            wasted: false,
            stamina: this.movement.stamina,
            maxStamina: MAX_STAMINA,
            fatStage: phys.fatStage,
            fitStage: phys.fitStage,
            buildTitle: phys.buildTitle,
            crouching: spec.state === 'CROUCH_IDLE' || spec.state === 'CROUCH_WALK',
            grounded: spec.state !== 'JUMP' && spec.state !== 'FALL',
            surface: this.movement.currentSurface,
            altitude: this.movement.pos.y,
            facingDeg: Math.round(deg),
            pointerLocked: this.pointerLocked,
            combatGuardActive: false,
            combatRangeLabel: undefined,
            lastStrikeType: null,
            lastHitPart: null,
            lastStrikeDamage: 0,
            combatComboCount: 0,
            combatComboDamage: 0,
            landRollKind: spec.state === 'LAND_HARD' ? 'PARKOUR' : null,
            rollJumpPrimed: false,
            ragdollMode: null,
            ragdollVulnerability: 0,
          };
        } else {
          const t = this.telemetrySnap;
          t.state = spec.state;
          t.moveBlendRatio = spec.moveBlendRatio;
          t.sprintMeter = spec.sprintMeter;
          t.speed = spec.speed;
          t.verticalSpeed = 0;
          t.moveFwd = spec.moveFwd;
          t.moveLeft = spec.moveLeft;
          t.movingBackward = spec.moveFwd < -0.15;
          t.previewClipId = spec.id;
          t.health = this.movement.health;
          t.maxHealth = this.movement.maxHealth;
          t.recentDamage = 0;
          t.wasted = false;
          t.stamina = this.movement.stamina;
          t.maxStamina = MAX_STAMINA;
          t.fatStage = phys.fatStage;
          t.fitStage = phys.fitStage;
          t.buildTitle = phys.buildTitle;
          t.crouching = spec.state === 'CROUCH_IDLE' || spec.state === 'CROUCH_WALK';
          t.grounded = spec.state !== 'JUMP' && spec.state !== 'FALL';
          t.surface = this.movement.currentSurface;
          t.altitude = this.movement.pos.y;
          t.facingDeg = Math.round(deg);
          t.pointerLocked = this.pointerLocked;
          t.combatGuardActive = false;
          t.combatRangeLabel = undefined;
          t.lastStrikeType = null;
          t.lastHitPart = null;
          t.lastStrikeDamage = 0;
          t.combatComboCount = 0;
          t.combatComboDamage = 0;
          t.landRollKind = spec.state === 'LAND_HARD' ? 'PARKOUR' : null;
          t.rollJumpPrimed = false;
          t.ragdollMode = null;
          t.ragdollVulnerability = 0;
        }
        this.emitTelemetryIfChanged(this.telemetrySnap);
      }
    } else {
      const mInput = this.movementStepInput;
      mInput.settings = this.settings;
      mInput.camYaw = this.cameraRig.yaw;
      mInput.camPitch = this.cameraRig.pitch;
      mInput.lookBehind = this.lookBehind;
      mInput.animRuntime = this.animRuntime;
      this.movement.step(dt, nowSec, mInput);
      this.updateImpactFx(dt);

      const renderY = this.movement.getRenderY();

      if (this.ragdollEngine.playerState.active) {
        // Real 19-node ActiveHumanoidRagdoll drives player bones & shadow directly in world space
        this.physics.stepDuffelBag(this.playerRig, dt, undefined, 0, true);
      } else {
        this.playerRig.joints.root.position.set(
          this.movement.pos.x,
          renderY,
          this.movement.pos.z
        );
        this.playerRig.joints.root.rotation.y = this.movement.currentRotation;

        const floor = this.getFloorHeightUnderPlayer(
          this.movement.pos.x,
          this.movement.pos.z,
          this.movement.pos.y,
          this.movement.grounded ? STEP_UP_MAX_GROUNDED : STEP_UP_MAX_AIR
        );
        const heightAboveFloor = Math.max(0, renderY - floor.y);
        const shadowScale = THREE.MathUtils.clamp(1 - heightAboveFloor * 0.22, 0.35, 1);
        this.playerRig.joints.contactShadow.position.y = floor.y - renderY + 0.015;
        this.playerRig.joints.contactShadow.scale.setScalar(shadowScale);
        (this.playerRig.joints.contactShadow.material as THREE.MeshBasicMaterial).opacity =
          0.55 * shadowScale;

        const aInput = this.animInput;
        aInput.state = this.movement.state;
        aInput.moveBlendRatio = this.movement.moveBlendRatio;
        aInput.sprintMeter = this.movement.sprintMeter;
        aInput.velX = this.movement.vel.x;
        aInput.velZ = this.movement.vel.z;
        aInput.verticalSpeed = this.movement.vel.y;
        aInput.yawRate = this.movement.lastYawRate;
        aInput.muscle = this.settings.muscle;
        aInput.fat = this.settings.fat;
        aInput.dt = dt;
        aInput.playerWorldY = renderY;
        aInput.physicsWorldY = this.movement.pos.y;
        aInput.landingImpact = this.movement.landingImpact;
        aInput.landingImpactSide = this.movement.landingImpactSide;
        aInput.landHardDuration = this.movement.landHardDuration;
        aInput.landRollKind = this.movement.landRollKind;
        aInput.rollJumpPrimed = this.movement.rollJumpQueued;
        aInput.ragdollDirX = this.ragdollEngine.playerState.dirX;
        aInput.ragdollDirZ = this.ragdollEngine.playerState.dirZ;
        aInput.ragdollOnGround = this.ragdollEngine.playerState.onGround;
        aInput.ragdollAirTime = this.ragdollEngine.playerState.airTime;
        aInput.ragdollRecoverTime = this.ragdollEngine.playerState.recoverTimer;
        aInput.ragdollRecoverDuration = this.ragdollEngine.playerState.recoverDuration;
        aInput.ragdollImpactSpeed = this.ragdollEngine.playerState.impactSpeed;
        aInput.wallSlamSide = this.movement.wallSlamSide;
        aInput.ladder = this.movement.buildLadderPoseInfo();
        aInput.doorReach = this.movement.computeDoorReachPose();
        aInput.doorBargeProgress =
          this.movement.doorBargeTimer > 0
            ? THREE.MathUtils.clamp(
                1 - this.movement.doorBargeTimer / this.movement.doorBargeDuration,
                0,
                1
              )
            : 0;
        aInput.doorBargeSide = this.movement.doorBargeSide;
        aInput.doorBargeStrength = this.movement.doorBargeStrength;
        aInput.combatGuard = this.combat.attackModeActive;
        aInput.punchProgress = this.combat.getPunchProgress();
        aInput.punchType = this.combat.punchType;
        aInput.combatTargetWorld = this.combat.getCombatTargetWorld();
        aInput.combatStrikeId = this.combat.combatStrikeId;
        aInput.combatStanceSign = this.combat.combatStanceSign;
        aInput.combatImpactSeq = this.combat.combatImpactSeq;
        aInput.combatImpactSide = this.combat.combatImpactSide;
        aInput.combatImpactDirWorld = this.combat.combatImpactDirWorld;
        aInput.combatImpactStrength = this.combat.combatImpactStrength;
        aInput.combatTargetLower = this.combat.combatTargetLower;

        updatePlayerAnimation(this.playerRig.joints, this.animRuntime, aInput);
        this.physics.stepDuffelBag(
          this.playerRig,
          dt,
          this.movement.vel,
          this.movement.lastYawRate,
          false
        );
      }

      this.updateCamera(dt, nowSec);
      this.renderer.render(this.scene, this.camera);

      this.telemetryTimer += dt;
      if (this.telemetryTimer >= 0.05) {
        this.telemetryTimer = 0;
        const horizSpeed = this.movement.grounded
          ? this.movement.lastResolvedSpeed
          : Math.hypot(this.movement.vel.x, this.movement.vel.z);
        const deg =
          ((THREE.MathUtils.radToDeg(this.movement.currentRotation) % 360) + 360) % 360;
        const phys = getPhysiqueModifiers(this.settings.muscle, this.settings.fat);
        const combatRangeLabel = this.combat.getCombatRangeLabel(
          this.movement.pos,
          this.movement.currentRotation,
          this.movement.crouching
        );
        const ragMode = this.ragdollEngine.playerState.active
          ? this.playerRagdoll.mode
          : null;
        const ragVuln =
          ragMode === 'GET_UP'
            ? this.playerRagdoll.getGetUpVulnerability()
            : ragMode === 'LIMP'
            ? 1
            : 0;
        if (!this.telemetrySnap) {
          this.telemetrySnap = {
            state: this.movement.state,
            moveBlendRatio: this.movement.moveBlendRatio,
            sprintMeter: this.movement.sprintMeter,
            speed: horizSpeed,
            verticalSpeed: this.movement.vel.y,
            moveFwd: this.movement.hasActiveMoveInput ? this.movement.lastMoveFwd : 0,
            moveLeft: this.movement.hasActiveMoveInput ? this.movement.lastMoveLeft : 0,
            movingBackward: this.movement.movingBackward,
            previewClipId: null,
            health: this.movement.health,
            maxHealth: this.movement.maxHealth,
            recentDamage: this.movement.recentDamage,
            wasted: this.movement.wasted,
            stamina: this.movement.stamina,
            maxStamina: MAX_STAMINA,
            fatStage: phys.fatStage,
            fitStage: phys.fitStage,
            buildTitle: phys.buildTitle,
            crouching: this.movement.crouching,
            grounded: this.movement.grounded,
            surface: this.movement.currentSurface,
            altitude: this.movement.pos.y,
            facingDeg: Math.round(deg),
            pointerLocked: this.pointerLocked,
            combatGuardActive: this.combat.attackModeActive || this.combat.punchTimer > 0,
            combatRangeLabel,
            lastStrikeType: this.combat.lastStrikeLandedType,
            lastHitPart: this.combat.lastStrikeLandedPart,
            lastStrikeDamage: this.combat.lastStrikeLandedDamage,
            combatComboCount: this.combat.combatComboCount,
            combatComboDamage: this.combat.combatComboDamage,
            landRollKind: this.movement.landRollKind,
            rollJumpPrimed: this.movement.rollJumpQueued,
            ragdollMode: ragMode,
            ragdollVulnerability: ragVuln,
          };
        } else {
          const t = this.telemetrySnap;
          t.state = this.movement.state;
          t.moveBlendRatio = this.movement.moveBlendRatio;
          t.sprintMeter = this.movement.sprintMeter;
          t.speed = horizSpeed;
          t.verticalSpeed = this.movement.vel.y;
          t.moveFwd = this.movement.hasActiveMoveInput ? this.movement.lastMoveFwd : 0;
          t.moveLeft = this.movement.hasActiveMoveInput ? this.movement.lastMoveLeft : 0;
          t.movingBackward = this.movement.movingBackward;
          t.previewClipId = null;
          t.health = this.movement.health;
          t.maxHealth = this.movement.maxHealth;
          t.recentDamage = this.movement.recentDamage;
          t.wasted = this.movement.wasted;
          t.stamina = this.movement.stamina;
          t.maxStamina = MAX_STAMINA;
          t.fatStage = phys.fatStage;
          t.fitStage = phys.fitStage;
          t.buildTitle = phys.buildTitle;
          t.crouching = this.movement.crouching;
          t.grounded = this.movement.grounded;
          t.surface = this.movement.currentSurface;
          t.altitude = this.movement.pos.y;
          t.facingDeg = Math.round(deg);
          t.pointerLocked = this.pointerLocked;
          t.combatGuardActive = this.combat.attackModeActive || this.combat.punchTimer > 0;
          t.combatRangeLabel = combatRangeLabel;
          t.lastStrikeType = this.combat.lastStrikeLandedType;
          t.lastHitPart = this.combat.lastStrikeLandedPart;
          t.lastStrikeDamage = this.combat.lastStrikeLandedDamage;
          t.combatComboCount = this.combat.combatComboCount;
          t.combatComboDamage = this.combat.combatComboDamage;
          t.landRollKind = this.movement.landRollKind;
          t.rollJumpPrimed = this.movement.rollJumpQueued;
          t.ragdollMode = ragMode;
          t.ragdollVulnerability = ragVuln;
        }
        this.emitTelemetryIfChanged(this.telemetrySnap);
      }
    }

    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick(performance.now()));
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.cleanupFns.forEach((fn) => fn());
    if (this.playerRagdoll) {
      this.ragdollEngine.unregisterHumanoidRagdoll(this.playerRagdoll);
    }
    this.impactFxGeos.forEach((g) => g.dispose());
    this.impactFxMats.forEach((m) => m.dispose());
    this.playerRig.dispose();
    this.world.dispose();
    this.textures.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
