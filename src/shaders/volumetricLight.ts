import * as THREE from 'three';

export interface VolumetricLightOptions {
  color?: THREE.ColorRepresentation;
  opacity?: number;
  edgeSoftness?: number;
  verticalFade?: number;
  noiseStrength?: number;
  noiseScale?: number;
  scrollSpeed?: number;
}

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uIntensity;
  uniform float uEdgeSoftness;
  uniform float uVerticalFade;
  uniform float uTime;
  uniform float uNoiseStrength;
  uniform float uNoiseScale;
  uniform float uScrollSpeed;
  uniform float uClipPlaneY;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  float hash(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 3; i++) {
      v += amp * noise(p);
      p = p * 2.07 + vec2(1.7, 9.2);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    if (vWorldPos.y < uClipPlaneY) discard;

    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);

    // Soft Fresnel edge falloff — eliminates hard cone silhouettes
    float fresnel = abs(dot(N, V));
    float edge = pow(max(fresnel, 0.0), max(uEdgeSoftness, 0.5));

    // Cone UV: v = 1 at apex (source), v = 0 at open base
    float fromSource = 1.0 - vUv.y;
    float apexFade = smoothstep(0.0, 0.10, fromSource);
    float distFade = pow(max(vUv.y, 0.0), max(uVerticalFade, 0.25));

    // Scrolling misty turbulence + slanting rain streaks inside beam
    vec2 mistCoord = vec2(vWorldPos.x * uNoiseScale + uTime * uScrollSpeed * 0.65,
                          vWorldPos.y * uNoiseScale * 0.65 + uTime * uScrollSpeed * 0.95);
    float mist = fbm(mistCoord);
    float rainStreak = noise(vec2(vWorldPos.x * 3.8 + vWorldPos.y * 0.85, vWorldPos.y * 0.35 + uTime * 3.4));
    float densityMod = mix(1.0, 0.52 + mist * 0.72 + (rainStreak - 0.5) * 0.22, uNoiseStrength);

    // Brighter core near lamp aperture
    float hotspot = smoothstep(0.65, 1.0, vUv.y) * 0.65;

    float alpha = (edge * apexFade * distFade * densityMod + hotspot * edge * 0.38) * uOpacity * uIntensity;
    alpha = clamp(alpha, 0.0, 0.9);

    vec3 finalColor = uColor * (1.0 + hotspot * 0.8);
    gl_FragColor = vec4(finalColor * alpha, alpha);
  }
`;

export const globalVolumetricMaterials: Set<THREE.ShaderMaterial> = new Set();

export function createVolumetricLightMaterial(options: VolumetricLightOptions = {}): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(options.color ?? 0x9ab4c4) },
      uOpacity: { value: options.opacity ?? 0.22 },
      uIntensity: { value: 1.0 },
      uEdgeSoftness: { value: options.edgeSoftness ?? 1.85 },
      uVerticalFade: { value: options.verticalFade ?? 1.15 },
      uTime: { value: 0.0 },
      uNoiseStrength: { value: options.noiseStrength ?? 0.65 },
      uNoiseScale: { value: options.noiseScale ?? 0.36 },
      uScrollSpeed: { value: options.scrollSpeed ?? 0.28 },
      uClipPlaneY: { value: -1000.0 },
    },
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  globalVolumetricMaterials.add(mat);
  return mat;
}

export function updateGlobalVolumetricLights(time: number, clipPlaneY?: number): void {
  for (const mat of globalVolumetricMaterials) {
    mat.uniforms.uTime.value = time;
    if (clipPlaneY !== undefined) {
      mat.uniforms.uClipPlaneY.value = clipPlaneY;
    }
  }
}

export function clearGlobalVolumetricMaterials(): void {
  for (const mat of globalVolumetricMaterials) {
    mat.dispose();
  }
  globalVolumetricMaterials.clear();
}

/** Creates an open cone whose apex sits at local origin (0,0,0) and opens down along -Y. */
export function createVolumetricConeGeometry(
  topRadius: number,
  bottomRadius: number,
  height: number,
  radialSegments = 28
): THREE.CylinderGeometry {
  const geo = new THREE.CylinderGeometry(topRadius, bottomRadius, height, radialSegments, 1, true);
  geo.translate(0, -height * 0.5, 0);
  return geo;
}
