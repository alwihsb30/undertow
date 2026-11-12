import * as THREE from 'three';

export interface SilhouetteRimOptions {
  baseColor?: THREE.ColorRepresentation;
  rimColor?: THREE.ColorRepresentation;
  rimStrength?: number;
  rimPower?: number;
  lightDir?: THREE.Vector3;
  fogColor?: THREE.ColorRepresentation;
  fogDensity?: number;
  fogStrength?: number;
  bottomDarken?: number;
  bottomY?: number;
  topY?: number;
  lanternInfluence?: number;
  wetSheen?: number;
  opacity?: number;
  doubleSided?: boolean;
  transparent?: boolean;
  depthWrite?: boolean;
  surfaceNoise?: number;
}

export interface SilhouetteUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uBaseColor: THREE.IUniform<THREE.Color>;
  uRimColor: THREE.IUniform<THREE.Color>;
  uRimStrength: THREE.IUniform<number>;
  uRimPower: THREE.IUniform<number>;
  uLightDir: THREE.IUniform<THREE.Vector3>;
  uFogColor: THREE.IUniform<THREE.Color>;
  uFogDensity: THREE.IUniform<number>;
  uFogStrength: THREE.IUniform<number>;
  uBottomDarken: THREE.IUniform<number>;
  uBottomY: THREE.IUniform<number>;
  uTopY: THREE.IUniform<number>;
  uLanternPos: THREE.IUniform<THREE.Vector3>;
  uLanternColor: THREE.IUniform<THREE.Color>;
  uLanternIntensity: THREE.IUniform<number>;
  uLanternInfluence: THREE.IUniform<number>;
  uLightning: THREE.IUniform<number>;
  uWetSheen: THREE.IUniform<number>;
  uSurfaceNoise: THREE.IUniform<number>;
  uOpacity: THREE.IUniform<number>;
  uClipPlaneY: THREE.IUniform<number>;
  uAlertPos: THREE.IUniform<THREE.Vector3>;
  uAlertColor: THREE.IUniform<THREE.Color>;
  uAlertIntensity: THREE.IUniform<number>;
}

const VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vViewDist;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    #ifdef USE_INSTANCING
      worldPosition = modelMatrix * instanceMatrix * vec4(position, 1.0);
    #endif
    vWorldPos = worldPosition.xyz;

    vec3 n = normal;
    #ifdef USE_INSTANCING
      n = mat3(instanceMatrix) * n;
    #endif
    vWorldNormal = normalize(mat3(modelMatrix) * n);

    vec4 mvPos = viewMatrix * worldPosition;
    vViewDist = length(mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uBaseColor;
  uniform vec3 uRimColor;
  uniform float uRimStrength;
  uniform float uRimPower;
  uniform vec3 uLightDir;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uFogStrength;
  uniform float uBottomDarken;
  uniform float uBottomY;
  uniform float uTopY;
  uniform vec3 uLanternPos;
  uniform vec3 uLanternColor;
  uniform float uLanternIntensity;
  uniform float uLanternInfluence;
  uniform float uLightning;
  uniform float uWetSheen;
  uniform float uSurfaceNoise;
  uniform float uOpacity;
  uniform float uClipPlaneY;
  uniform vec3 uAlertPos;
  uniform vec3 uAlertColor;
  uniform float uAlertIntensity;

  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  varying float vViewDist;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  void main() {
    if (vWorldPos.y < uClipPlaneY) discard;

    vec3 N = normalize(vWorldNormal);
    if (!gl_FrontFacing) N = -N;
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uLightDir);

    // Subtle procedural concrete grain/streaking for non-flat brutalist forms
    float n = 0.5;
    if (uSurfaceNoise > 0.001) {
      float streak = vnoise(vec2(vWorldPos.x * 0.9, vWorldPos.y * 0.28));
      float micro = vnoise(vWorldPos.xy * 3.1 + vWorldPos.z * 1.7);
      n = mix(micro, streak, 0.65);
    }

    vec3 color = uBaseColor * (1.0 - uSurfaceNoise * 0.38 + n * uSurfaceNoise * 0.72);

    // Subtle directional ambient wrap so silhouettes show sculpted depth
    float ndl = max(dot(N, L), 0.0);
    float topWrap = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
    color += uRimColor * (0.045 * topWrap + 0.075 * ndl) * uRimStrength;

    // Fresnel rim highlight — crisp edge read against fog
    float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = pow(max(1.0 - ndv, 0.0), max(uRimPower, 0.5));
    float rimBias = clamp(0.32 + 0.68 * max(dot(N, L) * 0.5 + 0.5, 0.0), 0.0, 1.0);
    float topBias = clamp(0.45 + 0.55 * topWrap, 0.0, 1.0);
    color += uRimColor * fresnel * uRimStrength * rimBias * topBias * (1.0 + uLightning * 0.95);

    // Optional damp concrete wet sheen near upward-facing normals
    if (uWetSheen > 0.001) {
      vec3 H = normalize(L + V);
      float spec = pow(max(dot(N, H), 0.0), 28.0) * smoothstep(0.25, 0.85, N.y);
      float drip = 0.7 + 0.3 * vnoise(vec2(vWorldPos.x * 1.4, vWorldPos.y * 0.2));
      color += uRimColor * spec * uWetSheen * drip * (1.0 + uLightning * 1.6);
    }

    // Dynamic warm amber lantern rim & bounce
    if (uLanternInfluence > 0.001 && uLanternIntensity > 0.001) {
      vec3 toLantern = uLanternPos - vWorldPos;
      float lDist = length(toLantern);
      vec3 lDir = toLantern / max(lDist, 0.001);
      float atten = 1.0 / (1.0 + 0.19 * lDist + 0.085 * lDist * lDist);
      float lWrap = max(dot(N, lDir) * 0.65 + 0.35, 0.0);
      float lRim = fresnel * max(dot(N, lDir) * 0.5 + 0.5, 0.0);
      color += uLanternColor * (lWrap * 0.55 + lRim * 0.95) * atten * uLanternIntensity * uLanternInfluence;
    }

    // Dynamic searchlight / acoustic flash tint bounce
    if (uAlertIntensity > 0.001) {
      vec3 toAlert = uAlertPos - vWorldPos;
      float aDist = length(toAlert);
      vec3 aDir = toAlert / max(aDist, 0.001);
      float aAtten = 1.0 / (1.0 + 0.09 * aDist + 0.025 * aDist * aDist);
      float aWrap = max(dot(N, aDir) * 0.7 + 0.3, 0.0);
      color += uAlertColor * (aWrap * 0.65 + fresnel * 0.6) * aAtten * uAlertIntensity;
    }

    // Base grounding gradient
    if (uBottomDarken > 0.001) {
      float span = max(uTopY - uBottomY, 0.01);
      float h = clamp((vWorldPos.y - uBottomY) / span, 0.0, 1.0);
      color *= mix(1.0 - uBottomDarken, 1.0, smoothstep(0.0, 1.0, h));
    }

    // Lightning sky bounce for distant monolith silhouettes
    color += uFogColor * uLightning * 0.22 * (0.35 + 0.65 * topWrap);

    // Distance FogExp2 matched to scene
    float fogFactor = (1.0 - exp(-uFogDensity * uFogDensity * vViewDist * vViewDist)) * uFogStrength;
    fogFactor = clamp(fogFactor, 0.0, 1.0);
    color = mix(color, uFogColor, fogFactor);

    gl_FragColor = vec4(color, uOpacity);
  }
`;

/** Registry for global environment updates (fog, lightning, lantern, reflection clipping). */
export const globalSilhouetteMaterials: Set<THREE.ShaderMaterial> = new Set();

export function createSilhouetteRimMaterial(options: SilhouetteRimOptions = {}): THREE.ShaderMaterial {
  const uniforms: SilhouetteUniforms = {
    uBaseColor: { value: new THREE.Color(options.baseColor ?? 0x0c1015) },
    uRimColor: { value: new THREE.Color(options.rimColor ?? 0x9eb4c0) },
    uRimStrength: { value: options.rimStrength ?? 0.55 },
    uRimPower: { value: options.rimPower ?? 2.6 },
    uLightDir: { value: (options.lightDir ?? new THREE.Vector3(-0.35, 0.85, 0.42)).clone().normalize() },
    uFogColor: { value: new THREE.Color(options.fogColor ?? 0x4f616e) },
    uFogDensity: { value: options.fogDensity ?? 0.018 },
    uFogStrength: { value: options.fogStrength ?? 1.0 },
    uBottomDarken: { value: options.bottomDarken ?? 0.32 },
    uBottomY: { value: options.bottomY ?? 0.0 },
    uTopY: { value: options.topY ?? 3.0 },
    uLanternPos: { value: new THREE.Vector3(0, 1.5, 0) },
    uLanternColor: { value: new THREE.Color(0xe89b48) },
    uLanternIntensity: { value: 1.0 },
    uLanternInfluence: { value: options.lanternInfluence ?? 0.9 },
    uLightning: { value: 0.0 },
    uWetSheen: { value: options.wetSheen ?? 0.0 },
    uSurfaceNoise: { value: options.surfaceNoise ?? 0.0 },
    uOpacity: { value: options.opacity ?? 1.0 },
    uClipPlaneY: { value: -1000.0 },
    uAlertPos: { value: new THREE.Vector3(0, -100, 0) },
    uAlertColor: { value: new THREE.Color(0xc9342b) },
    uAlertIntensity: { value: 0.0 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: options.transparent ?? (options.opacity !== undefined && options.opacity < 1.0),
    depthWrite: options.depthWrite ?? true,
    side: options.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });

  globalSilhouetteMaterials.add(mat);
  return mat;
}

export function updateGlobalSilhouetteUniforms(params: {
  fogColor?: THREE.Color;
  fogDensity?: number;
  lanternPos?: THREE.Vector3;
  lanternIntensity?: number;
  lightning?: number;
  clipPlaneY?: number;
  alertPos?: THREE.Vector3;
  alertColor?: THREE.Color;
  alertIntensity?: number;
}): void {
  for (const mat of globalSilhouetteMaterials) {
    const u = mat.uniforms as SilhouetteUniforms;
    if (params.fogColor) u.uFogColor.value.copy(params.fogColor);
    if (params.fogDensity !== undefined) u.uFogDensity.value = params.fogDensity;
    if (params.lanternPos) u.uLanternPos.value.copy(params.lanternPos);
    if (params.lanternIntensity !== undefined) u.uLanternIntensity.value = params.lanternIntensity;
    if (params.lightning !== undefined) u.uLightning.value = params.lightning;
    if (params.clipPlaneY !== undefined) u.uClipPlaneY.value = params.clipPlaneY;
    if (params.alertPos) u.uAlertPos.value.copy(params.alertPos);
    if (params.alertColor) u.uAlertColor.value.copy(params.alertColor);
    if (params.alertIntensity !== undefined) u.uAlertIntensity.value = params.alertIntensity;
  }
}

export function clearGlobalSilhouetteMaterials(): void {
  for (const mat of globalSilhouetteMaterials) {
    mat.dispose();
  }
  globalSilhouetteMaterials.clear();
}
