import * as THREE from 'three';
import { createSilhouetteRimMaterial } from '../shaders/silhouetteRim';
import {
  createVolumetricConeGeometry,
  createVolumetricLightMaterial,
} from '../shaders/volumetricLight';
import {
  BAFFLES,
  CRATE_MAX_X,
  CRATE_MIN_X,
  CRATE_SIZE,
  CRATE_START_X,
  KILL_PLATFORM,
  KILL_SWITCH_X,
  PYLONS,
  SLUICE_GATE_X,
  sampleGroundY,
} from './LevelBuilder';

export interface HazardCallbacks {
  onCaughtBySearchlight?: () => void;
  onHitByShockwave?: () => void;
  onShockwaveTelegraph?: () => void;
  onShockwaveImpact?: (shielded: boolean) => void;
  onBreakerPulled?: () => void;
  onKillSwitchPulled?: () => void;
  onSearchlightAlertStart?: () => void;
}

interface Spark {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

const SLATE_BEAM = new THREE.Color(0xb2cad8);
const CRIMSON_BEAM = new THREE.Color(0xc9342b);
const AMBER_COLOR = new THREE.Color(0xe89b48);

export class Hazards {
  public readonly group = new THREE.Group();

  // Zone 1 searchlight state
  private readonly towerPos = new THREE.Vector3(23.5, 11.4, -9.2);
  private readonly searchPivot = new THREE.Group();
  private readonly beamConeMesh: THREE.Mesh;
  private readonly searchBeamMat: THREE.ShaderMaterial;
  private readonly searchLampMat: THREE.MeshBasicMaterial;
  private readonly searchGroundGlowMat: THREE.MeshBasicMaterial;
  private readonly searchGroundGlow: THREE.Mesh;
  private searchSweepPhase = 0.0;
  public searchTargetX = 14.0;
  private alertLevel = 0.0; // 0..1
  private wasAlerting = false;
  public readonly searchAlertPos = new THREE.Vector3();
  public searchAlertIntensity = 0.0;

  // Zone 2 pushable crate
  public crateX = CRATE_START_X;
  public crateY = sampleGroundY(CRATE_START_X);
  public readonly crateGroup = new THREE.Group();

  // Zone 2 physical breaker lever
  private readonly breakerPivot = new THREE.Group();
  private readonly breakerBulbMat: THREE.MeshBasicMaterial;
  public breakerPulled = false;
  private breakerAnim = 0.0;
  public readonly breakerPos = { x: 73.1, y: 3.45 };

  // Zone 2 heavy steel sluice gate
  private readonly gateMesh: THREE.Mesh;
  public gateOpenProgress = 0.0; // 0 closed, 1 open
  public gateBottomY = 0.08;

  // Zone 3 acoustic shockwave
  private readonly shockRingMesh: THREE.Mesh;
  private readonly shockRingMat: THREE.ShaderMaterial;
  private shockTimer = 0.8;
  private telegraphFired = false;
  private impactFired = false;
  public shockFlash = 0.0;
  public shockShake = 0.0;
  public shockChromatic = 0.0;
  public shockCharge = 0.0;
  private readonly cycleDuration = 6.5;

  // Zone 5 Master Kill-Switch
  private readonly killPivot = new THREE.Group();
  private readonly killCoreMat: THREE.MeshBasicMaterial;
  private readonly killHaloMat: THREE.MeshBasicMaterial;
  public killPulled = false;
  private killAnim = 0.0;
  public readonly killSwitchPos = { x: KILL_SWITCH_X, y: KILL_PLATFORM.topY + 1.05 };

  // Sparks burst particles
  private readonly sparks: Spark[] = [];
  private readonly maxSparks = 64;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparkMat: THREE.MeshBasicMaterial;
  private readonly dummy = new THREE.Object3D();

  // Power state for Ending A ("SILENCE")
  private lightsOff = false;
  private lightsPower = 1.0;

  constructor(scene: THREE.Scene) {
    this.group.name = 'HazardsAndInteractables';
    scene.add(this.group);

    const steelMat = createSilhouetteRimMaterial({
      baseColor: 0x0e141a,
      rimColor: 0x9eb4c0,
      rimStrength: 0.6,
      rimPower: 2.1,
      wetSheen: 0.45,
      lanternInfluence: 1.1,
    });

    const rustedMat = createSilhouetteRimMaterial({
      baseColor: 0x1a1615,
      rimColor: 0xa69c95,
      rimStrength: 0.68,
      rimPower: 2.2,
      surfaceNoise: 0.65,
      wetSheen: 0.35,
      lanternInfluence: 1.4,
    });

    // === ZONE 1: WATCHTOWER & VOLUMETRIC SEARCHLIGHT ===
    const towerBase = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.85, 11.4, 8), steelMat);
    towerBase.position.set(this.towerPos.x, 5.2, this.towerPos.z);
    const towerCab = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.9, 2.4), steelMat);
    towerCab.position.set(this.towerPos.x, this.towerPos.y + 0.65, this.towerPos.z);
    this.group.add(towerBase, towerCab);

    this.searchPivot.position.copy(this.towerPos);
    this.searchBeamMat = createVolumetricLightMaterial({
      color: 0xb2cad8,
      opacity: 0.32,
      edgeSoftness: 1.65,
      verticalFade: 0.72,
      noiseStrength: 0.72,
      noiseScale: 0.4,
      scrollSpeed: 0.35,
    });
    this.beamConeMesh = new THREE.Mesh(
      createVolumetricConeGeometry(0.28, 3.0, 22.0, 28),
      this.searchBeamMat
    );
    this.searchLampMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xd0e2ee).multiplyScalar(1.85),
    });
    const lampBulb = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), this.searchLampMat);
    this.searchPivot.add(this.beamConeMesh, lampBulb);
    this.group.add(this.searchPivot);

    // Ground spill highlight disc where the searchlight hits the road
    this.searchGroundGlowMat = new THREE.MeshBasicMaterial({
      color: 0x9ab8c8,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.searchGroundGlow = new THREE.Mesh(new THREE.CircleGeometry(2.45, 24), this.searchGroundGlowMat);
    this.searchGroundGlow.rotation.x = -Math.PI * 0.5;
    this.searchGroundGlow.position.set(14.0, 0.095, 0);
    this.group.add(this.searchGroundGlow);

    // === ZONE 2: HEAVY PUSHABLE COUNTERWEIGHT CRATE ===
    const crateCore = new THREE.Mesh(
      new THREE.BoxGeometry(CRATE_SIZE, CRATE_SIZE, 1.18),
      rustedMat
    );
    crateCore.position.y = CRATE_SIZE * 0.5;
    this.crateGroup.add(crateCore);

    // Structural iron frame ribs & grab handles so it reads unmistakably as interactive
    const frameThick = 0.085;
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(frameThick, CRATE_SIZE + 0.02, 1.24),
        steelMat
      );
      post.position.set(sx * (CRATE_SIZE * 0.5 - 0.04), CRATE_SIZE * 0.5, 0);
      this.crateGroup.add(post);

      // Subtle warm amber grab handle bar on left/right sides
      const handle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025, 0.025, 0.54, 6),
        new THREE.MeshBasicMaterial({ color: 0xe89b48 })
      );
      handle.rotation.x = Math.PI * 0.5;
      handle.position.set(sx * (CRATE_SIZE * 0.5 + 0.04), 0.92, 0);
      this.crateGroup.add(handle);
    }
    const diag = new THREE.Mesh(new THREE.BoxGeometry(CRATE_SIZE * 1.18, 0.09, 1.22), steelMat);
    diag.position.y = CRATE_SIZE * 0.5;
    diag.rotation.z = 0.72;
    this.crateGroup.add(diag);
    this.crateGroup.position.set(this.crateX, this.crateY, 0);
    this.group.add(this.crateGroup);

    // === ZONE 2: PHYSICAL BREAKER LEVER (on catwalk) ===
    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.92, 0.38), steelMat);
    pedestal.position.set(73.1, 2.65 + 0.46, -0.35);
    this.group.add(pedestal);

    this.breakerBulbMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xc9342b).multiplyScalar(1.4),
    });
    const breakerBulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), this.breakerBulbMat);
    breakerBulb.position.set(73.1, 2.65 + 1.12, -0.35);
    this.group.add(breakerBulb);

    this.breakerPivot.position.set(73.1, 2.65 + 0.72, -0.18);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.58, 6), steelMat);
    arm.position.y = 0.28;
    const knob = new THREE.Mesh(
      new THREE.SphereGeometry(0.075, 10, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xe89b48).multiplyScalar(1.6) })
    );
    knob.position.y = 0.58;
    this.breakerPivot.add(arm, knob);
    this.breakerPivot.rotation.z = -0.62;
    this.group.add(this.breakerPivot);

    // === ZONE 2: HEAVY STEEL SLUICE GATE ===
    const gateGeo = new THREE.BoxGeometry(0.55, 4.9, 3.8);
    gateGeo.translate(0, 2.45, 0);
    this.gateMesh = new THREE.Mesh(gateGeo, rustedMat);
    this.gateMesh.position.set(SLUICE_GATE_X, 0.08, 0);
    // Horizontal riveted crossbeams on gate
    for (let i = 0; i < 4; i++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.22, 3.9), steelMat);
      bar.position.y = 0.65 + i * 1.15;
      this.gateMesh.add(bar);
    }
    this.group.add(this.gateMesh);

    // === ZONE 3: ACOUSTIC SHOCKWAVE RING ===
    this.shockRingMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xaec8d6) },
        uOpacity: { value: 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float ring = smoothstep(0.0, 0.5, sin(vUv.y * 3.14159));
          gl_FragColor = vec4(uColor * ring * uOpacity * 1.4, ring * uOpacity);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.shockRingMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.82, 1.0, 48),
      this.shockRingMat
    );
    this.shockRingMesh.position.set(101.5, 2.2, -1.2);
    this.shockRingMesh.visible = false;
    this.group.add(this.shockRingMesh);

    // === ZONE 5: MASTER KILL-SWITCH CONSOLE ===
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.36, 1.65, 10), steelMat);
    mast.position.set(KILL_SWITCH_X, KILL_PLATFORM.topY + 0.82, -0.35);
    this.group.add(mast);

    this.killCoreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xe89b48).multiplyScalar(2.1),
    });
    const killCore = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.52, 12), this.killCoreMat);
    killCore.position.set(KILL_SWITCH_X, KILL_PLATFORM.topY + 1.55, -0.35);
    this.group.add(killCore);

    this.killHaloMat = new THREE.MeshBasicMaterial({
      color: 0xe89b48,
      transparent: true,
      opacity: 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const killHalo = new THREE.Mesh(new THREE.SphereGeometry(0.55, 14, 12), this.killHaloMat);
    killHalo.position.set(KILL_SWITCH_X, KILL_PLATFORM.topY + 1.55, -0.35);
    this.group.add(killHalo);

    this.killPivot.position.set(KILL_SWITCH_X - 0.15, KILL_PLATFORM.topY + 0.92, -0.02);
    const kArm = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.68, 6), steelMat);
    kArm.position.y = 0.34;
    const kKnob = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 10, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xe89b48).multiplyScalar(1.85) })
    );
    kKnob.position.y = 0.68;
    this.killPivot.add(kArm, kKnob);
    this.killPivot.rotation.z = -0.58;
    this.group.add(this.killPivot);

    // === AMBER SPARK PARTICLE BURST ===
    const sparkGeo = new THREE.PlaneGeometry(0.08, 0.026);
    this.sparkMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffbd66).multiplyScalar(2.2),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, this.sparkMat, this.maxSparks);
    this.sparkMesh.frustumCulled = false;
    this.group.add(this.sparkMesh);
  }

  public spawnSparks(x: number, y: number, z: number, count = 28): void {
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= this.maxSparks) this.sparks.shift();
      const angle = Math.random() * Math.PI * 1.4 - Math.PI * 0.2;
      const spd = 2.0 + Math.random() * 5.2;
      this.sparks.push({
        x,
        y,
        z: z + (Math.random() - 0.5) * 0.25,
        vx: Math.cos(angle) * spd * (Math.random() < 0.5 ? 1 : -1),
        vy: Math.abs(Math.sin(angle)) * spd + 1.5,
        vz: (Math.random() - 0.5) * 1.4,
        life: 0,
        maxLife: 0.4 + Math.random() * 0.55,
      });
    }
  }

  public triggerBreaker(cb?: HazardCallbacks): void {
    if (this.breakerPulled) return;
    this.breakerPulled = true;
    this.breakerBulbMat.color.copy(AMBER_COLOR).multiplyScalar(2.0);
    this.spawnSparks(73.1, 3.65, -0.15, 34);
    cb?.onBreakerPulled?.();
  }

  public triggerKillSwitch(cb?: HazardCallbacks): void {
    if (this.killPulled) return;
    this.killPulled = true;
    this.lightsOff = true;
    this.killCoreMat.color.setHex(0x1a2228);
    this.killHaloMat.opacity = 0;
    this.spawnSparks(KILL_SWITCH_X, KILL_PLATFORM.topY + 1.3, 0.0, 42);
    cb?.onKillSwitchPulled?.();
  }

  public resetForCheckpoint(zone: number): void {
    this.alertLevel = 0;
    this.wasAlerting = false;
    this.searchAlertIntensity = 0;
    this.shockFlash = 0;
    this.shockShake = 0;
    this.shockChromatic = 0;
    if (zone <= 1) {
      this.searchSweepPhase = 0.0;
    }
    if (zone === 3) {
      this.shockTimer = 0.6;
      this.telegraphFired = false;
      this.impactFired = false;
    }
  }

  public fullReset(): void {
    this.crateX = CRATE_START_X;
    this.crateY = sampleGroundY(CRATE_START_X);
    this.crateGroup.position.set(this.crateX, this.crateY, 0);
    this.breakerPulled = false;
    this.breakerAnim = 0;
    this.breakerPivot.rotation.z = -0.62;
    this.breakerBulbMat.color.setHex(0xc9342b).multiplyScalar(1.4);
    this.gateOpenProgress = 0;
    this.gateBottomY = 0.08;
    this.gateMesh.position.y = 0.08;
    this.killPulled = false;
    this.killAnim = 0;
    this.killPivot.rotation.z = -0.58;
    this.killCoreMat.color.copy(AMBER_COLOR).multiplyScalar(2.1);
    this.killHaloMat.opacity = 0.25;
    this.lightsOff = false;
    this.lightsPower = 1.0;
    this.sparks.length = 0;
    this.resetForCheckpoint(1);
  }

  public pushCrate(deltaX: number): number {
    const prev = this.crateX;
    this.crateX = THREE.MathUtils.clamp(this.crateX + deltaX, CRATE_MIN_X, CRATE_MAX_X);
    this.crateY = sampleGroundY(this.crateX);
    this.crateGroup.position.set(this.crateX, this.crateY, 0);
    return this.crateX - prev;
  }

  public isPlayerBehindPylon(playerX: number, crouching: boolean): boolean {
    if (!crouching) return false;
    for (const p of PYLONS) {
      if (Math.abs(playerX - p.x) <= p.width * 0.48) {
        return true;
      }
    }
    return false;
  }

  public isPlayerBehindBaffle(playerX: number, crouching: boolean): boolean {
    if (!crouching) return false;
    for (const b of BAFFLES) {
      if (Math.abs(playerX - b.x) <= b.width * 0.48) {
        return true;
      }
    }
    return false;
  }

  public update(
    dt: number,
    time: number,
    playerX: number,
    playerY: number,
    playerCrouching: boolean,
    gameplayActive: boolean,
    cb?: HazardCallbacks
  ): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));

    // Power-down smoothly/snappily on Ending A
    if (this.lightsOff) {
      this.lightsPower = Math.max(0, this.lightsPower - safeDt * 2.8);
    }

    // --- ZONE 1: SEARCHLIGHT SWEEP & STEALTH DETECTION ---
    if (!this.lightsOff) {
      // Smooth sine sweep between x = 5.6 and 39.2 with brief linger at edges
      this.searchSweepPhase += safeDt * 0.52;
      const wave = Math.sin(this.searchSweepPhase);
      const shaped = Math.sign(wave) * Math.pow(Math.abs(wave), 0.78);
      this.searchTargetX = 22.4 + shaped * 16.8;
    }

    // Check line-of-sight stealth exposure in Zone 1 (x = 4.2 .. 40.0)
    const inZone1 = gameplayActive && !this.lightsOff && playerX > 4.2 && playerX < 39.8 && playerY < 3.5;
    const beamDist = Math.abs(playerX - this.searchTargetX);
    const shieldedByPylon = this.isPlayerBehindPylon(playerX, playerCrouching);
    const exposed = inZone1 && beamDist < 2.25 && !shieldedByPylon;

    if (exposed) {
      this.alertLevel = Math.min(1.0, this.alertLevel + safeDt * 2.35);
      // Softly track the spotted silhouette
      this.searchTargetX = THREE.MathUtils.lerp(this.searchTargetX, playerX, safeDt * 5.0);
      if (!this.wasAlerting) {
        this.wasAlerting = true;
        cb?.onSearchlightAlertStart?.();
      }
      if (this.alertLevel >= 1.0) {
        this.alertLevel = 0.0;
        this.wasAlerting = false;
        cb?.onCaughtBySearchlight?.();
      }
    } else {
      this.alertLevel = Math.max(0.0, this.alertLevel - safeDt * 1.9);
      if (this.alertLevel < 0.05) this.wasAlerting = false;
    }

    // Aim searchlight volumetric cone directly from watchtower toward ground target
    const targetPos = new THREE.Vector3(this.searchTargetX, sampleGroundY(this.searchTargetX), 0);
    const toTarget = targetPos.clone().sub(this.towerPos);
    const dist = toTarget.length();
    const dir = toTarget.divideScalar(Math.max(dist, 0.001));
    this.searchPivot.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    this.beamConeMesh.scale.set(1, dist / 22.0, 1);

    this.searchBeamMat.uniforms.uColor.value.copy(SLATE_BEAM).lerp(CRIMSON_BEAM, this.alertLevel);
    this.searchBeamMat.uniforms.uIntensity.value = this.lightsPower * (1.0 + this.alertLevel * 0.55);
    this.searchLampMat.color.copy(SLATE_BEAM).lerp(CRIMSON_BEAM, this.alertLevel).multiplyScalar(1.9 * this.lightsPower);
    this.searchGroundGlow.position.set(this.searchTargetX, sampleGroundY(this.searchTargetX) + 0.025, 0);
    this.searchGroundGlowMat.color.copy(SLATE_BEAM).lerp(CRIMSON_BEAM, this.alertLevel);
    this.searchGroundGlowMat.opacity = (0.18 + this.alertLevel * 0.25) * this.lightsPower;

    this.searchAlertPos.set(this.searchTargetX, 1.2, 0.2);
    this.searchAlertIntensity = this.alertLevel * 2.2 * this.lightsPower;

    // --- ZONE 2: BREAKER ANIMATION & HYDRAULIC SLUICE GATE ---
    if (this.breakerPulled && this.breakerAnim < 1.0) {
      this.breakerAnim = Math.min(1.0, this.breakerAnim + safeDt * 2.4);
      const ease = 1 - Math.pow(1 - this.breakerAnim, 3);
      this.breakerPivot.rotation.z = THREE.MathUtils.lerp(-0.62, 0.72, ease);
    }
    if (this.breakerPulled && this.gateOpenProgress < 1.0) {
      this.gateOpenProgress = Math.min(1.0, this.gateOpenProgress + safeDt * 0.42);
      const ease = this.gateOpenProgress < 0.5
        ? 2 * this.gateOpenProgress * this.gateOpenProgress
        : 1 - Math.pow(-2 * this.gateOpenProgress + 2, 2) / 2;
      this.gateBottomY = 0.08 + ease * 3.15;
      this.gateMesh.position.y = this.gateBottomY;
    }

    // --- ZONE 3: PERIODIC ACOUSTIC SHOCKWAVE PULSE ---
    const inHallProximity = playerX > 70 && playerX < 138;
    if (!this.lightsOff && inHallProximity) {
      this.shockTimer += safeDt;
      if (this.shockTimer >= this.cycleDuration) {
        this.shockTimer -= this.cycleDuration;
        this.telegraphFired = false;
        this.impactFired = false;
      }

      // 3.6..5.6s = 2-second telegraph shimmer + rising sub-bass
      if (this.shockTimer >= 3.6 && this.shockTimer < 5.6) {
        this.shockCharge = (this.shockTimer - 3.6) / 2.0;
        if (!this.telegraphFired && gameplayActive && playerX > 79 && playerX < 126) {
          this.telegraphFired = true;
          cb?.onShockwaveTelegraph?.();
        }
        this.shockShake = Math.max(this.shockShake, this.shockCharge * 0.055);
      } else {
        this.shockCharge = 0;
      }

      // 5.6..6.25s = lethal expanding distorting wave!
      if (this.shockTimer >= 5.6 && this.shockTimer <= 6.32) {
        const waveT = (this.shockTimer - 5.6) / 0.72;
        const shielded = this.isPlayerBehindBaffle(playerX, playerCrouching);
        if (!this.impactFired) {
          this.impactFired = true;
          if (gameplayActive && playerX > 81 && playerX < 122) {
            cb?.onShockwaveImpact?.(shielded);
          }
        }

        this.shockRingMesh.visible = true;
        this.shockRingMesh.position.set(Math.max(85, Math.min(118, playerX)), 2.0, -0.5 + waveT * 2.2);
        const s = 1.5 + waveT * 22.0;
        this.shockRingMesh.scale.set(s, s, 1);
        this.shockRingMat.uniforms.uOpacity.value = Math.sin(waveT * Math.PI) * 0.42;

        const pulseEnv = Math.sin(waveT * Math.PI);
        this.shockFlash = pulseEnv * 0.65;
        this.shockShake = Math.max(this.shockShake, pulseEnv * (shielded ? 0.14 : 0.34));
        this.shockChromatic = Math.max(this.shockChromatic, pulseEnv * (shielded ? 0.32 : 0.95));

        if (gameplayActive && waveT > 0.12 && waveT < 0.68 && playerX > 84.5 && playerX < 120.8 && !shielded) {
          cb?.onHitByShockwave?.();
        }
      } else {
        this.shockRingMesh.visible = false;
      }
    } else {
      this.shockRingMesh.visible = false;
      this.shockCharge = 0;
    }

    // Decay transient shock visuals
    this.shockFlash *= Math.exp(-safeDt * 6.0);
    this.shockShake *= Math.exp(-safeDt * 7.5);
    this.shockChromatic *= Math.exp(-safeDt * 5.2);

    // --- ZONE 5: MASTER KILL-SWITCH ANIMATION ---
    if (this.killPulled && this.killAnim < 1.0) {
      this.killAnim = Math.min(1.0, this.killAnim + safeDt * 2.2);
      const ease = 1 - Math.pow(1 - this.killAnim, 3);
      this.killPivot.rotation.z = THREE.MathUtils.lerp(-0.58, 0.78, ease);
    } else if (!this.killPulled) {
      const pulse = 0.8 + 0.2 * Math.sin(time * 3.8);
      this.killCoreMat.color.copy(AMBER_COLOR).multiplyScalar(2.0 * pulse);
      this.killHaloMat.opacity = 0.20 * pulse;
    }

    // --- SPARK PARTICLES ---
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.life += safeDt;
      if (sp.life >= sp.maxLife) {
        this.sparks.splice(i, 1);
        continue;
      }
      sp.vy -= 14.0 * safeDt;
      sp.x += sp.vx * safeDt;
      sp.y += sp.vy * safeDt;
      sp.z += sp.vz * safeDt;
      const gy = sampleGroundY(sp.x) + 0.02;
      if (sp.y < gy) {
        sp.y = gy;
        sp.vy *= -0.35;
        sp.vx *= 0.65;
      }
    }

    for (let i = 0; i < this.maxSparks; i++) {
      if (i < this.sparks.length) {
        const sp = this.sparks[i];
        const fade = 1 - sp.life / sp.maxLife;
        this.dummy.position.set(sp.x, sp.y, sp.z);
        this.dummy.rotation.set(0, 0, Math.atan2(sp.vy, sp.vx));
        this.dummy.scale.set(fade * 1.4, fade, 1);
      } else {
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
      }
      this.dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    this.searchLampMat.dispose();
    this.searchGroundGlowMat.dispose();
    this.breakerBulbMat.dispose();
    this.shockRingMat.dispose();
    this.killCoreMat.dispose();
    this.killHaloMat.dispose();
    this.sparkMat.dispose();
  }
}
