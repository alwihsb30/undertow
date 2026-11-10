import * as THREE from 'three';
import { SceneSetup } from './engine/SceneSetup';
import { PostProcess } from './engine/PostProcess';
import { WaterReflection } from './shaders/waterReflection';
import { updateGlobalSilhouetteUniforms } from './shaders/silhouetteRim';
import { updateGlobalVolumetricLights } from './shaders/volumetricLight';
import { ProceduralRig } from './character/ProceduralRig';
import { PlayerController, type PlayerInput } from './character/PlayerController';
import {
  LevelBuilder,
  sampleGroundSlope,
  sampleGroundY,
  sampleRoofFactor,
} from './world/LevelBuilder';
import { Hazards, type HazardCallbacks } from './world/Hazards';
import { ProceduralAudio } from './audio/ProceduralAudio';
import { NarrativeManager } from './story/NarrativeManager';

type GameMode = 'title' | 'playing' | 'respawning' | 'ending_silence' | 'ending_undertow';

const FIXED_DT = 1 / 60;
const appEl = document.getElementById('app')!;
const audioToggleEl = document.getElementById('audio-toggle') as HTMLButtonElement;

// Initialize core rendering pipeline
const sceneSetup = new SceneSetup(appEl);
const initSize = sceneSetup.getSize();
const postProcess = new PostProcess(
  sceneSetup.renderer,
  sceneSetup.scene,
  sceneSetup.camera,
  initSize.width,
  initSize.height
);

// Real-time half-res planar reflection water plane (y = 0.0)
const water = new WaterReflection(initSize.width, initSize.height);
sceneSetup.scene.add(water.mesh);

// World, hazards, protagonist rig, audio & narrative systems
const level = new LevelBuilder(sceneSetup.scene);
const hazards = new Hazards(sceneSetup.scene);
const rig = new ProceduralRig();
sceneSetup.scene.add(rig.group);

const player = new PlayerController();
player.reset(2.2);
rig.reset(player.x, player.y);
sceneSetup.snapCamera(player.x, player.y);

const audio = new ProceduralAudio();

let mode: GameMode = 'title';
let elapsed = 0;
let accumulator = 0;
let lastFrameTime = performance.now();

// Interpolation state for smooth rendering
let prevPlayerX = player.x;
let prevPlayerY = player.y;

// Atmosphere & transition state
let rainIntensity = 1.0;
let lightsOnFactor = 1.0;
let dawnFactor = 0.0;
let lightningIntensity = 0.0;
let lightningTimer = 6.5;
let wakeTimer = 0.0;

// Respawn fade state (< 1.0s quick-fade reset)
let respawnPhase: 'out' | 'in' = 'out';
let respawnTimer = 0.0;
let fadeAmount = 0.0;
let fadeColorHex = 0x07090c;
let alertChromatic = 0.0;

// Input tracking
const keysDown = new Set<string>();
let jumpQueued = false;
let interactQueued = false;

const narrative = new NarrativeManager(() => {
  restartFullGame();
});

function restartFullGame(): void {
  mode = 'playing';
  player.checkpointX = 2.2;
  player.checkpointZone = 1;
  player.reset(2.2);
  prevPlayerX = player.x;
  prevPlayerY = player.y;
  hazards.fullReset();
  rig.reset(player.x, player.y);
  narrative.reset();
  narrative.dismissTitle();
  audio.resetState();
  rainIntensity = 1.0;
  lightsOnFactor = 1.0;
  dawnFactor = 0.0;
  fadeAmount = 0.65;
  fadeColorHex = 0x07090c;
  respawnPhase = 'in';
  respawnTimer = 0;
  sceneSetup.snapCamera(player.x, player.y);
}

function triggerRespawn(tintHex: number): void {
  if (mode !== 'playing') return;
  mode = 'respawning';
  respawnPhase = 'out';
  respawnTimer = 0;
  fadeColorHex = tintHex;
  alertChromatic = 0.65;
}

function beginFromTitle(): void {
  if (mode !== 'title') return;
  audio.unlock();
  mode = 'playing';
  narrative.dismissTitle();
}

const hazardCallbacks: HazardCallbacks = {
  onSearchlightAlertStart: () => {
    audio.playSearchlightAlert();
    alertChromatic = Math.max(alertChromatic, 0.42);
  },
  onCaughtBySearchlight: () => {
    triggerRespawn(0x1f0a0b);
  },
  onShockwaveTelegraph: () => {
    audio.playShockwaveTelegraph();
  },
  onShockwaveImpact: (shielded) => {
    audio.playShockwaveImpact(shielded);
    if (!shielded) {
      alertChromatic = Math.max(alertChromatic, 0.78);
    }
  },
  onHitByShockwave: () => {
    triggerRespawn(0x0b1116);
  },
  onBreakerPulled: () => {
    audio.playLeverAndGate();
    level.triggerWindowReveal(1.0);
    narrative.markHintUsed('lever');
  },
  onKillSwitchPulled: () => {
    if (mode !== 'playing') return;
    mode = 'ending_silence';
    narrative.markHintUsed('kill');
    narrative.triggerEnding('silence');
    audio.playEndingSilence();
  },
};

function onEnteredUndertow(): void {
  if (mode !== 'playing') return;
  mode = 'ending_undertow';
  narrative.triggerEnding('undertow');
  audio.playEndingUndertow();
}

// Keyboard & pointer listeners
window.addEventListener('keydown', (e) => {
  const code = e.code;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(code)) {
    e.preventDefault();
  }

  audio.unlock();

  if (mode === 'title') {
    beginFromTitle();
  }

  if (code === 'KeyM' && !e.repeat) {
    const muted = audio.toggleMute();
    audioToggleEl.textContent = muted ? 'SND OFF' : 'SND ON';
    return;
  }

  if (code === 'KeyR' && !e.repeat && mode === 'playing') {
    triggerRespawn(0x07090c);
    return;
  }

  if ((code === 'Space' || code === 'KeyW' || code === 'ArrowUp') && !e.repeat) {
    jumpQueued = true;
  }
  if (code === 'KeyE' && !e.repeat) {
    interactQueued = true;
  }

  keysDown.add(code);
});

window.addEventListener('keyup', (e) => {
  keysDown.delete(e.code);
});

window.addEventListener('pointerdown', (e) => {
  if ((e.target as HTMLElement)?.id === 'audio-toggle') return;
  if ((e.target as HTMLElement)?.id === 'replay-btn') return;
  audio.unlock();
  if (mode === 'title') {
    beginFromTitle();
  }
});

window.addEventListener('blur', () => {
  keysDown.clear();
});

audioToggleEl.addEventListener('click', () => {
  audio.unlock();
  const muted = audio.toggleMute();
  audioToggleEl.textContent = muted ? 'SND OFF' : 'SND ON';
});

window.addEventListener('resize', () => {
  sceneSetup.resize(appEl);
  const sz = sceneSetup.getSize();
  postProcess.setSize(sz.width, sz.height);
  water.setSize(sz.width, sz.height);
});

function readInput(): PlayerInput {
  const input: PlayerInput = {
    left: keysDown.has('KeyA') || keysDown.has('ArrowLeft'),
    right: keysDown.has('KeyD') || keysDown.has('ArrowRight'),
    up: keysDown.has('KeyW') || keysDown.has('ArrowUp'),
    down: keysDown.has('KeyS') || keysDown.has('ArrowDown') || keysDown.has('ControlLeft') || keysDown.has('ControlRight'),
    run: keysDown.has('ShiftLeft') || keysDown.has('ShiftRight'),
    jumpPressed: jumpQueued,
    interactHeld: keysDown.has('KeyE'),
    interactPressed: interactQueued,
  };
  jumpQueued = false;
  interactQueued = false;
  return input;
}

function updateDiegeticHints(): void {
  if (mode !== 'playing') {
    narrative.setKeyHint('', null);
    return;
  }

  if (player.x > 4.2) narrative.markHintUsed('move');
  if (player.crouching) narrative.markHintUsed('crouch');
  if (player.grabbingCrate) narrative.markHintUsed('push');
  if (player.y > 0.7 && player.x > 55 && player.x < 68) narrative.markHintUsed('jump');
  if (player.onLadder) narrative.markHintUsed('ladder');

  if (player.isNearKillSwitch(hazards)) {
    narrative.setKeyHint('kill', '<span class="keycap amber">E</span><span>SILENCE</span>');
  } else if (player.isNearBreaker(hazards)) {
    narrative.setKeyHint('lever', '<span class="keycap amber">E</span><span>PULL</span>');
  } else if (player.isNearCrate(hazards)) {
    narrative.setKeyHint('push', '<span class="keycap amber">E</span><span>HOLD TO PUSH</span>');
  } else if (player.isNearLadder() && player.y < 1.5 && !hazards.killPulled) {
    narrative.setKeyHint('ladder', '<span class="keycap">W</span><span>CLIMB</span>');
  } else if (player.x > 64.0 && player.x < 67.2 && !hazards.breakerPulled && hazards.crateX > 63.0) {
    narrative.setKeyHint('jump', '<span class="keycap">SPACE</span><span>JUMP / CLIMB</span>');
  } else if (player.x > 7.6 && player.x < 14.5) {
    narrative.setKeyHint('crouch', '<span class="keycap">S</span><span>/</span><span class="keycap">CTRL</span><span>CROUCH</span>');
  } else if (player.x < 5.5) {
    narrative.setKeyHint('move', '<span class="keycap">A</span><span class="keycap">D</span><span>MOVE</span><span class="keycap">SHIFT</span><span>RUN</span>');
  } else {
    narrative.setKeyHint('', null);
  }
}

function fixedUpdate(dt: number): void {
  elapsed += dt;

  // Handle quick-fade respawn transition (< 0.9s total)
  if (mode === 'respawning') {
    respawnTimer += dt;
    if (respawnPhase === 'out') {
      fadeAmount = Math.min(1.0, respawnTimer / 0.36);
      if (respawnTimer >= 0.38) {
        player.reset(player.checkpointX);
        prevPlayerX = player.x;
        prevPlayerY = player.y;
        hazards.resetForCheckpoint(player.checkpointZone);
        rig.reset(player.x, player.y);
        sceneSetup.snapCamera(player.x, player.y);
        respawnPhase = 'in';
        respawnTimer = 0;
        fadeColorHex = 0x07090c;
      }
    } else {
      fadeAmount = Math.max(0.0, 1.0 - respawnTimer / 0.46);
      if (respawnTimer >= 0.48) {
        fadeAmount = 0;
        mode = 'playing';
      }
    }
  } else if (fadeAmount > 0 && mode === 'playing') {
    fadeAmount = Math.max(0, fadeAmount - dt * 1.8);
  }

  prevPlayerX = player.x;
  prevPlayerY = player.y;

  const input = readInput();
  player.step(
    dt,
    input,
    hazards,
    mode,
    () => hazards.triggerBreaker(hazardCallbacks),
    () => hazards.triggerKillSwitch(hazardCallbacks),
    onEnteredUndertow
  );

  hazards.update(
    dt,
    elapsed,
    player.x,
    player.y,
    player.crouching,
    mode === 'playing',
    hazardCallbacks
  );

  // Ending A / B smooth atmospheric progression
  if (mode === 'ending_silence') {
    rainIntensity = THREE.MathUtils.lerp(rainIntensity, 0.14, 1 - Math.exp(-dt * 0.55));
    lightsOnFactor = Math.max(0.0, lightsOnFactor - dt * 1.45);
    dawnFactor = Math.min(1.0, dawnFactor + dt * 0.15);
  } else if (mode === 'ending_undertow') {
    rainIntensity = THREE.MathUtils.lerp(rainIntensity, 0.35, 1 - Math.exp(-dt * 0.45));
    dawnFactor = Math.max(0.0, dawnFactor - dt * 0.3);
  } else if (player.x > 158) {
    // Rain intensifies subtly at the broken end of the seawall
    rainIntensity = THREE.MathUtils.lerp(rainIntensity, 1.15, 1 - Math.exp(-dt * 0.8));
  } else {
    rainIntensity = THREE.MathUtils.lerp(rainIntensity, 1.0, 1 - Math.exp(-dt * 0.8));
  }

  // Periodic storm lightning flashes (frequent in Zone 4 to reveal colossal submerged spire!)
  if (mode !== 'ending_silence') {
    lightningTimer -= dt;
    if (lightningTimer <= 0) {
      lightningIntensity = 1.0;
      const inZone4 = player.x > 116 && player.x < 166;
      lightningTimer = inZone4 ? 8.5 + Math.random() * 5.0 : 16.0 + Math.random() * 9.0;
      if (mode !== 'title') {
        audio.playThunder();
      }
    }
  }
  lightningIntensity *= Math.exp(-dt * 4.4);
  if (lightningIntensity > 0.35 && lightningIntensity < 0.44 && Math.random() < 0.35) {
    lightningIntensity = 0.72; // realistic double-flicker sheet lightning
  }

  // Wading wake ripples in water
  if (player.waterDepth > 0.12 && (Math.abs(player.vx) > 0.3 || player.lanternDetached)) {
    wakeTimer -= dt;
    if (wakeTimer <= 0) {
      wakeTimer = player.lanternDetached ? 0.65 : 0.28;
      const rx = player.lanternDetached ? rig.lanternWorldPos.x : player.x;
      water.spawnRipple(rx, 0, player.lanternDetached ? 0.55 : 0.85);
    }
  }
  water.updateRipples(dt);

  alertChromatic *= Math.exp(-dt * 3.8);
  narrative.update(dt, player.x, mode === 'playing');
  updateDiegeticHints();

  // Audio continuous modulation (rain roof muffling, searchlight servo pan, industrial hum)
  audio.updateAmbience({
    roofFactor: sampleRoofFactor(player.x),
    rainIntensity,
    playerX: player.x,
    searchlightX: hazards.searchTargetX,
    shockCharge: hazards.shockCharge,
    silenced: mode === 'ending_silence',
  });
}

function renderFrame(now: number): void {
  const rawDt = (now - lastFrameTime) * 0.001;
  lastFrameTime = now;
  const clampedDt = Math.min(0.05, Math.max(0.001, rawDt));
  accumulator += clampedDt;

  while (accumulator >= FIXED_DT) {
    fixedUpdate(FIXED_DT);
    accumulator -= FIXED_DT;
  }

  // Interpolated player world position between fixed physics steps
  const alpha = Math.min(1, accumulator / FIXED_DT);
  const renderX = THREE.MathUtils.lerp(prevPlayerX, player.x, alpha);
  const renderY = THREE.MathUtils.lerp(prevPlayerY, player.y, alpha);

  // Update procedural IK skeleton & Verlet raincoat
  const windStr = mode === 'ending_silence' ? 0.35 : 0.95 + (player.x > 158 ? 0.45 : 0);
  rig.update(clampedDt, {
    x: renderX,
    y: renderY,
    vx: player.vx,
    vy: player.vy,
    facing: player.facing,
    grounded: player.grounded,
    crouching: player.crouching,
    speedRatio: player.speedRatio,
    waterDepth: player.waterDepth,
    armState: player.armState,
    actionTarget: player.actionTarget,
    time: elapsed,
    windStrength: windStr,
    lanternDetached: player.lanternDetached,
    lanternIntensity: mode === 'ending_silence' ? 0.85 : 1.0,
    sampleGroundY,
    sampleGroundSlope,
    onFootPlanted: (_side, footX, depth) => {
      if (mode === 'title' || mode === 'respawning') return;
      const surf = depth > 0.22 ? 'deep' : depth > 0.005 ? 'puddle' : 'concrete';
      audio.playFootstep(surf, player.grabbingCrate, player.speedRatio);
      if (depth > 0.004) {
        water.spawnRipple(footX, 0, depth > 0.22 ? 1.15 : 0.65);
      }
    },
  });

  // Update camera with smooth damping, telephoto pullback, and shockwave tremor
  const shakeAmt = hazards.shockShake + lightningIntensity * 0.03;
  const shakeX = (Math.sin(elapsed * 47.0) * 0.6 + Math.cos(elapsed * 71.0) * 0.4) * shakeAmt;
  const shakeY = (Math.cos(elapsed * 53.0) * 0.6 + Math.sin(elapsed * 63.0) * 0.4) * shakeAmt;

  sceneSetup.updateCamera(clampedDt, {
    playerX: renderX,
    playerY: renderY,
    playerVx: player.vx,
    isWading: player.waterDepth > 0.25,
    isTitle: mode === 'title',
    ending: mode === 'ending_silence' ? 'silence' : mode === 'ending_undertow' ? 'undertow' : 'none',
    shakeX,
    shakeY,
  });

  // Update atmosphere, sky dome, fog, lightning & shader globals
  const activeFog = sceneSetup.updateAtmosphere(
    elapsed,
    renderX,
    dawnFactor,
    lightningIntensity,
    hazards.shockFlash
  );

  level.update(
    clampedDt,
    elapsed,
    sceneSetup.camera.position.x,
    rainIntensity,
    lightsOnFactor,
    hazards.shockShake
  );

  updateGlobalSilhouetteUniforms({
    fogColor: activeFog,
    fogDensity: sceneSetup.fog.density,
    lanternPos: rig.lanternWorldPos,
    lanternIntensity: mode === 'ending_silence' ? 0.85 : 1.0,
    lightning: lightningIntensity,
    alertPos: hazards.searchAlertPos,
    alertIntensity: hazards.searchAlertIntensity,
  });
  updateGlobalVolumetricLights(elapsed);

  water.updateUniforms({
    time: elapsed,
    rainIntensity,
    dawnFactor,
    lightning: lightningIntensity,
    fogColor: activeFog,
    fogDensity: sceneSetup.fog.density,
    lanternPos: rig.lanternWorldPos,
    lanternIntensity: mode === 'ending_silence' ? 0.85 : 1.0,
    lanternSubmerged: player.lanternDetached ? 1.0 : 0.0,
    playerX: renderX,
    playerZ: 0,
    playerWading: player.waterDepth > 0.14 && !player.lanternDetached ? Math.min(1, player.waterDepth * 1.1) : 0,
  });

  // Real-time half-resolution planar reflection render pass
  water.renderReflection(
    sceneSetup.renderer,
    sceneSetup.scene,
    sceneSetup.camera,
    sceneSetup.cameraTarget,
    (clipY) => {
      updateGlobalSilhouetteUniforms({ clipPlaneY: clipY });
      updateGlobalVolumetricLights(elapsed, clipY);
    }
  );

  // Post-processing pass (bloom + cold slate grade + film grain + vignette + CA + fade veil)
  const totalChromatic = Math.min(1.0, hazards.shockChromatic + alertChromatic + lightningIntensity * 0.18);
  postProcess.update({
    time: elapsed,
    chromatic: totalChromatic,
    fade: fadeAmount,
    fadeColor: fadeColorHex,
    dawnFactor,
  });
  postProcess.render();

  requestAnimationFrame(renderFrame);
}

requestAnimationFrame(renderFrame);
