import * as THREE from 'three';

export const WATER_Y = 0.0;
const MAX_RIPPLES = 12;

interface RippleSlot {
  x: number;
  z: number;
  age: number;
  strength: number;
  active: boolean;
}

const VERTEX_SHADER = /* glsl */ `
  uniform mat4 uMirrorViewProj;

  varying vec3 vWorldPos;
  varying vec4 vMirrorClip;
  varying float vViewDist;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vMirrorClip = uMirrorViewProj * wp;

    vec4 mvPos = viewMatrix * wp;
    vViewDist = length(mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uReflectionTex;
  uniform float uTime;
  uniform float uRainIntensity;
  uniform float uDawnFactor;
  uniform float uLightning;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform vec3 uDeepColor;
  uniform vec3 uHorizonTint;
  uniform vec3 uLanternPos;
  uniform float uLanternIntensity;
  uniform float uLanternSubmerged;
  uniform vec4 uRipples[${MAX_RIPPLES}];
  uniform vec2 uPlayerPos;
  uniform float uPlayerWading;
  uniform float uSubLightsOn;

  varying vec3 vWorldPos;
  varying vec4 vMirrorClip;
  varying float vViewDist;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 19.19);
    return fract(p.x * p.y);
  }

  vec2 hash22(vec2 p) {
    return vec2(hash21(p), hash21(p + vec2(37.2, 17.5)));
  }

  // Smooth procedural rain ripple ring field (zero CPU cost)
  vec2 rainRipples(vec2 uv, float t) {
    vec2 cell = floor(uv);
    vec2 local = fract(uv) - 0.5;
    vec2 grad = vec2(0.0);

    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 neighbor = vec2(float(x), float(y));
        vec2 id = cell + neighbor;
        vec2 rnd = hash22(id);
        float phase = fract(t * (0.62 + rnd.x * 0.45) + rnd.y);
        vec2 center = neighbor + (rnd - 0.5) * 0.65;
        vec2 d = local - center;
        float dist = length(d);
        float radius = phase * 0.72;
        float ringDist = dist - radius;
        float ring = exp(-ringDist * ringDist * 190.0) * sin(ringDist * 46.0);
        float life = smoothstep(0.0, 0.08, phase) * (1.0 - smoothstep(0.28, 1.0, phase));
        grad += normalize(d + vec2(0.0001)) * ring * life * (0.5 + rnd.x * 0.5);
      }
    }
    return grad;
  }

  void main() {
    vec2 p = vWorldPos.xz;

    // Gentle capillary swell & wind chop
    float w1 = sin(p.x * 0.62 + uTime * 1.15 + sin(p.y * 0.48 - uTime * 0.6)) * 0.45;
    float w2 = cos(p.x * 1.37 - p.y * 1.12 + uTime * 1.78) * 0.25;
    float w3 = sin(p.x * 2.8 + p.y * 2.2 - uTime * 2.65) * 0.14;
    vec2 waveGrad = vec2(
      cos(p.x * 0.62 + uTime * 1.15) * 0.32 + w2 * 0.25 + w3 * 0.18,
      sin(p.y * 0.72 - uTime * 0.92) * 0.36 - w2 * 0.20 + w3 * 0.15
    ) * (0.011 + 0.009 * uRainIntensity);

    // Rain impact rings across two offset scales
    vec2 rGrad = rainRipples(p * 1.05, uTime) * 0.014 * uRainIntensity;
    rGrad += rainRipples(p * 1.85 + vec2(17.3, 9.1), uTime * 1.18 + 3.4) * 0.009 * uRainIntensity;

    // Dynamic player footsteps & wading wake ripples
    vec2 wakeGrad = vec2(0.0);
    float ringHighlight = 0.0;
    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
      vec4 rp = uRipples[i];
      if (rp.w > 0.001) {
        vec2 d = p - rp.xy;
        float dist = length(d);
        float radius = 0.16 + rp.z * 2.25;
        float diff = dist - radius;
        float env = exp(-diff * diff * 28.0) * exp(-rp.z * 1.45) * rp.w;
        float wave = sin(diff * 26.0);
        wakeGrad += (d / max(dist, 0.001)) * wave * env * 0.048;
        ringHighlight += max(wave, 0.0) * env * 0.28;
      }
    }

    // Subtle continuous bow-wake right around wading legs
    if (uPlayerWading > 0.01) {
      vec2 pd = p - uPlayerPos;
      float pDist = length(pd);
      float bow = exp(-(pDist - 0.38) * (pDist - 0.38) * 32.0) * uPlayerWading;
      float bowWave = sin(pDist * 28.0 - uTime * 7.5);
      wakeGrad += (pd / max(pDist, 0.001)) * bowWave * bow * 0.032;
      ringHighlight += max(bowWave, 0.0) * bow * 0.18;
    }

    vec2 totalGrad = waveGrad + rGrad + wakeGrad;

    // Projective planar reflection UV from exact mirrored PerspectiveCamera
    vec2 projUV = (vMirrorClip.xy / max(vMirrorClip.w, 0.0001)) * 0.5 + 0.5;
    projUV += totalGrad * vec2(1.0, 1.35);
    projUV = clamp(projUV, vec2(0.002), vec2(0.998));

    vec3 reflColor = texture2D(uReflectionTex, projUV).rgb;

    // Slightly darken reflection for inky monochrome *INSIDE* black-mirror water
    reflColor *= mix(0.68, 0.88, uDawnFactor);

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 N = normalize(vec3(-totalGrad.x * 5.0, 1.0, -totalGrad.y * 5.0));

    // Schlick Fresnel adapted for low-angle telephoto 2.5D view
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = 0.20 + 0.72 * pow(max(1.0 - ndv, 0.0), 2.8);

    vec3 baseWater = mix(uDeepColor, uHorizonTint * 0.38, uDawnFactor * 0.55);
    vec3 waterColor = mix(baseWater, reflColor, clamp(fresnel, 0.0, 0.94));

    // Soft cold specular rim on ripples & rain rings
    vec3 skyDir = normalize(vec3(-0.22, 0.42, -0.88));
    vec3 H = normalize(skyDir + V);
    float spec = pow(max(dot(N, H), 0.0), 42.0);
    waterColor += mix(vec3(0.45, 0.56, 0.65), vec3(0.75, 0.84, 0.92), uDawnFactor) *
                  (spec * 0.42 + ringHighlight * 0.32) * (1.0 + uLightning * 2.1);

    // Warm amber lantern water bounce & floating halo (stronger when lantern is low / floating)
    vec2 lXZ = p - uLanternPos.xz;
    float lHoriz = length(lXZ + totalGrad * 6.0);
    float lHeight = max(abs(uLanternPos.y), 0.05);
    float lanternGlow = exp(-lHoriz * (0.68 / (0.65 + lHeight * 0.45))) * (0.28 + 0.48 / (0.6 + lHeight * 0.8));
    lanternGlow += exp(-lHoriz * 2.2) * uLanternSubmerged * 0.95;
    waterColor += vec3(0.91, 0.608, 0.282) * lanternGlow * uLanternIntensity * 0.55;

    // Distant submerged warm amber lights beyond pier end (x > 177) — Ending B beacon
    if (uSubLightsOn > 0.01 && vWorldPos.x > 174.0) {
      float pierFade = smoothstep(175.0, 182.0, vWorldPos.x);
      float zFade = exp(-vWorldPos.z * vWorldPos.z * 0.012);
      vec2 glowCell = p * 0.34;
      vec2 id = floor(glowCell);
      vec2 lc = fract(glowCell) - 0.5;
      vec2 rnd = hash22(id + vec2(4.1, 8.7));
      if (rnd.x > 0.35) {
        vec2 cOff = (rnd - 0.5) * 0.55 + totalGrad * 2.4;
        float d = length(lc - cOff);
        float pulse = 0.72 + 0.28 * sin(uTime * (0.8 + rnd.y * 0.9) + rnd.x * 6.28);
        float orb = exp(-d * d * 26.0) * pulse;
        waterColor += vec3(0.91, 0.608, 0.282) * orb * pierFade * zFade * 0.52 * uSubLightsOn;
      }
    }

    // Lightning flash shimmer across water plane
    waterColor += uFogColor * uLightning * 0.28 * fresnel;

    // Match scene FogExp2
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vViewDist * vViewDist);
    fogFactor = clamp(fogFactor, 0.0, 1.0);
    waterColor = mix(waterColor, uFogColor, fogFactor);

    gl_FragColor = vec4(waterColor, 1.0);
  }
`;

export class WaterReflection {
  public readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  public readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly mirrorCamera: THREE.PerspectiveCamera;
  private readonly mirrorViewProj = new THREE.Matrix4();
  private readonly mirrorTarget = new THREE.Vector3();
  private readonly clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -WATER_Y + 0.03);
  private readonly rippleSlots: RippleSlot[] = [];
  private readonly rippleUniformArray: THREE.Vector4[] = [];
  private nextRippleIdx = 0;

  constructor(width: number, height: number) {
    const rtW = Math.max(256, Math.floor(width * 0.5));
    const rtH = Math.max(144, Math.floor(height * 0.5));

    this.renderTarget = new THREE.WebGLRenderTarget(rtW, rtH, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.renderTarget.texture.generateMipmaps = false;

    this.mirrorCamera = new THREE.PerspectiveCamera(32, width / height, 0.2, 260);

    for (let i = 0; i < MAX_RIPPLES; i++) {
      this.rippleSlots.push({ x: 0, z: 0, age: 99, strength: 0, active: false });
      this.rippleUniformArray.push(new THREE.Vector4(0, 0, 99, 0));
    }

    const geometry = new THREE.PlaneGeometry(310, 140, 1, 1);
    geometry.rotateX(-Math.PI * 0.5);

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uReflectionTex: { value: this.renderTarget.texture },
        uMirrorViewProj: { value: this.mirrorViewProj },
        uTime: { value: 0 },
        uRainIntensity: { value: 1.0 },
        uDawnFactor: { value: 0.0 },
        uLightning: { value: 0.0 },
        uFogColor: { value: new THREE.Color(0x4f616e) },
        uFogDensity: { value: 0.018 },
        uDeepColor: { value: new THREE.Color(0x06090d) },
        uHorizonTint: { value: new THREE.Color(0x88a2b4) },
        uLanternPos: { value: new THREE.Vector3(2, 1.4, 0) },
        uLanternIntensity: { value: 1.0 },
        uLanternSubmerged: { value: 0.0 },
        uRipples: { value: this.rippleUniformArray },
        uPlayerPos: { value: new THREE.Vector2(2, 0) },
        uPlayerWading: { value: 0.0 },
        uSubLightsOn: { value: 1.0 },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
    });

    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.position.set(100, WATER_Y, -34);
    this.mesh.name = 'WaterSurface';
    this.mesh.frustumCulled = false;
  }

  public spawnRipple(x: number, z: number, strength = 1.0): void {
    const slot = this.rippleSlots[this.nextRippleIdx];
    slot.x = x;
    slot.z = z;
    slot.age = 0.0;
    slot.strength = Math.min(1.6, Math.max(0.2, strength));
    slot.active = true;
    this.nextRippleIdx = (this.nextRippleIdx + 1) % MAX_RIPPLES;
  }

  public updateRipples(dt: number): void {
    for (let i = 0; i < MAX_RIPPLES; i++) {
      const s = this.rippleSlots[i];
      if (!s.active) {
        this.rippleUniformArray[i].set(0, 0, 99, 0);
        continue;
      }
      s.age += dt;
      if (s.age > 3.2) {
        s.active = false;
        this.rippleUniformArray[i].set(0, 0, 99, 0);
      } else {
        this.rippleUniformArray[i].set(s.x, s.z, s.age, s.strength);
      }
    }
  }

  public setSize(width: number, height: number): void {
    const rtW = Math.max(256, Math.floor(width * 0.5));
    const rtH = Math.max(144, Math.floor(height * 0.5));
    this.renderTarget.setSize(rtW, rtH);
  }

  public updateUniforms(params: {
    time: number;
    rainIntensity: number;
    dawnFactor: number;
    lightning: number;
    fogColor: THREE.Color;
    fogDensity: number;
    lanternPos: THREE.Vector3;
    lanternIntensity: number;
    lanternSubmerged: number;
    playerX: number;
    playerZ: number;
    playerWading: number;
  }): void {
    const u = this.mesh.material.uniforms;
    u.uTime.value = params.time;
    u.uRainIntensity.value = params.rainIntensity;
    u.uDawnFactor.value = params.dawnFactor;
    u.uLightning.value = params.lightning;
    u.uFogColor.value.copy(params.fogColor);
    u.uFogDensity.value = params.fogDensity;
    u.uLanternPos.value.copy(params.lanternPos);
    u.uLanternIntensity.value = params.lanternIntensity;
    u.uLanternSubmerged.value = params.lanternSubmerged;
    u.uPlayerPos.value.set(params.playerX, params.playerZ);
    u.uPlayerWading.value = params.playerWading;
  }

  /**
   * Renders the real-time half-resolution mirrored scene into the reflection render target
   * while computing the exact projective matrix for UV lookup.
   */
  public renderReflection(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    mainCamera: THREE.PerspectiveCamera,
    cameraTarget: THREE.Vector3,
    setCustomClipY: (clipY: number) => void
  ): void {
    this.mirrorCamera.fov = mainCamera.fov;
    this.mirrorCamera.aspect = mainCamera.aspect;
    this.mirrorCamera.near = mainCamera.near;
    this.mirrorCamera.far = mainCamera.far;
    this.mirrorCamera.updateProjectionMatrix();

    // Mirror camera position & look target across y = WATER_Y with positive up vector
    this.mirrorCamera.position.set(
      mainCamera.position.x,
      2 * WATER_Y - mainCamera.position.y,
      mainCamera.position.z
    );
    this.mirrorTarget.set(
      cameraTarget.x,
      2 * WATER_Y - cameraTarget.y,
      cameraTarget.z
    );
    this.mirrorCamera.up.set(0, 1, 0);
    this.mirrorCamera.lookAt(this.mirrorTarget);
    this.mirrorCamera.updateMatrixWorld(true);

    this.mirrorViewProj.multiplyMatrices(
      this.mirrorCamera.projectionMatrix,
      this.mirrorCamera.matrixWorldInverse
    );

    const prevTarget = renderer.getRenderTarget();
    const prevClipPlanes = renderer.clippingPlanes;
    const prevShadowAutoUpdate = renderer.shadowMap.autoUpdate;

    this.mesh.visible = false;
    renderer.clippingPlanes = [this.clipPlane];
    renderer.shadowMap.autoUpdate = false;
    setCustomClipY(WATER_Y - 0.03);

    renderer.setRenderTarget(this.renderTarget);
    renderer.clear();
    renderer.render(scene, this.mirrorCamera);

    setCustomClipY(-1000.0);
    renderer.clippingPlanes = prevClipPlanes;
    renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
    renderer.setRenderTarget(prevTarget);
    this.mesh.visible = true;
  }

  public dispose(): void {
    this.renderTarget.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
