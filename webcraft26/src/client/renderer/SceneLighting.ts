// Reimagined r5.9.3 mainLighting.glsl:336-343,439-444,538,612. Here the vanilla
// lightmap already supplies exposure, so normalise the pack's two sky lobes together
// instead of adding a second daylight contribution to the texture.
export const SCENE_LIGHTING = `
uniform vec3 uDirectColor;
uniform vec3 uAmbientColor;
uniform float uBrightness;

// mainLighting.glsl:349-355,371,466-469 and colors/blocklightColors.glsl:9.
// Evaluate block energy separately: subtracting two saturated daytime lightmap texels
// loses the entire emitter, making even glowstone go dark when its face turns away.
vec3 blockEnergy(float blockLevel, float skyLevel, float direct) {
  float x = clamp(blockLevel, 0.0, 1.0);
  if (x <= 0.0) return vec3(0.0);
  float b = clamp(uBrightness, 0.0, 1.0);
  float steep = skyPow2(skyPow2(x * x)) * (3.8 - 0.6 * b);
  float calm = x * (1.8 + 0.6 * b);
  float energy = pow(steep + calm, 2.25);
  float day = 0.4 * skyPow2(uSunVisibility) + 0.6 * skySqrt1(uNoonFactor);
  float reduction = day * (6.0 - 5.0 * uRainFactor) * skyPow2(skyLevel) * (1.0 + 2.0 * direct * direct);
  energy *= pow(energy / 60.0 + 0.001, 0.09 * reduction);
  return vec3(0.1775, 0.104, 0.077) * energy;
}

float surfaceVisibility(vec3 p, vec3 n, float cosine) {
  if (uUseShadows == 0) return 1.0;
  float split = uCascadeCount > 1.5 ? smoothstep(uCascadeSplit * 0.85, uCascadeSplit,
                                             length(p - uCameraPos)) : 0.0;
  float a = 1.0, b = 1.0;
  if (split < 1.0) a = sampleShadow(uShadowMap, uLightViewProj, p, n, cosine, uShadowTexel.x);
  if (split > 0.0) b = sampleShadow(uShadowMap1, uLightViewProj1, p, n, cosine, uShadowTexel.y);
  return mix(a, b, split) * getCloudShadow(p);
}

vec3 skyIllumination(float skyLevel, float cosine, float visible) {
  vec3 direct = uDirectColor * uShadowTime;
  vec3 reference = uAmbientColor + direct;
  float white = max(dot(reference, vec3(0.299, 0.587, 0.114)), 1e-5);
  vec3 incident = uAmbientColor + direct * (cosine * visible);
  // Retain the vanilla ambient floor in closed spaces.
  return mix(vec3(1.0), incident / white, smoothstep(0.0, 0.55, skyLevel));
}
`;
