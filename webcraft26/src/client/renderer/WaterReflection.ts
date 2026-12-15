// Complementary Reimagined r5.9.3: reflections.glsl Method 1, reflectionBackground.glsl.
// WebGL adaptation: work in camera-relative blocks; compare axial depths using the same
// near/far as mat4Perspective. Never sample the clamped edge of an off-screen ray.
export const WATER_REFLECTION = `
float eyeDepth(float depth) {
  return uNear * uFar / (uFar - depth * (uFar - uNear));
}

// The camera projects to xyw = 0, so the translation column is intentionally omitted.
// This also preserves the current TAA projection shift.
bool rayGap(vec3 p, out vec2 uv, out float gap) {
  vec4 clip = uViewProj * vec4(p, 0.0);
  if (clip.w <= uNear || clip.w >= uFar) return false;
  uv = clip.xy / clip.w * 0.5 + 0.5;
  if (any(lessThanEqual(uv, vec2(0.0))) || any(greaterThanEqual(uv, vec2(1.0)))) return false;
  gap = clip.w - eyeDepth(textureLod(uSceneDepth, uv, 0.0).r);
  return true;
}

// Find the first front-to-back crossing and then bisect it. A depth discontinuity is
// not an intersection: reject it unless a sample converges within a pixel footprint.
vec4 traceMirror(vec3 surface, vec3 normal, vec3 ray, float fresnel) {
  const int steps = 30;
  const int refinements = 6;
  const float reach = 256.0; // previous terrain SSR range, measured FROM the surface
  vec3 start = surface + normal * (0.05 + length(surface) * 0.025 * (1.0 - fresnel));
  float low = 0.0;
  float high = 0.0;
  // Exponential schedule with the pack's half-block initial scale, ending at reach.
  float growth = exp2(log2(reach / 0.5 + 1.0) / float(steps));
  vec2 uv;
  float gap;
  for (int i = 0; i < steps; ++i) {
    high = (low + 0.5) * growth - 0.5;
    if (!rayGap(start + ray * high, uv, gap)) break;
    if (gap >= 0.0) {
      vec2 hit = uv;
      float error = gap;
      for (int j = 0; j < refinements; ++j) {
        float mid = (low + high) * 0.5;
        if (!rayGap(start + ray * mid, uv, gap)) return vec4(0.0);
        if (gap >= 0.0) { high = mid; hit = uv; error = gap; }
        else low = mid;
      }
      vec3 point = start + ray * high;
      float z = (uViewProj * vec4(point, 0.0)).w;
      float pixel = 2.0 * z / (uProjScale * float(textureSize(uSceneDepth, 0).y));
      vec3 geometry = point * ((z - error) / z);
      if (error > pixel + high - low || dot(geometry - surface, normal) <= 0.0) break;
      vec2 edge = abs(hit * 2.0 - 1.0);
      float weight = 1.0 - pow(max(edge.x, edge.y), 50.0);
      return vec4(textureLod(uSceneColor, hit, 0.0).rgb, weight);
    }
    if (high >= reach) break;
    low = high;
  }
  return vec4(0.0);
}

vec3 reflectedSky(vec3 surface, vec3 normal, vec3 ray, float jitter) {
  vec3 sky = complementSky(ray, jitter, true, true);
  if (uSkyReflectEffects == 0) return sky;
  if (ray.y > 0.0) {
    vec2 uv = ray.xz / (ray.y + length(ray.xz) * 0.5);
    uv.x += 0.006 * uWaveTime;
    sky += getStars(uv, ray.y, dot(ray, uSunWorldDir));
  }
  if (uReflectDeck == 0) return sky;
  // Mirror the eye through the actual water plane, not a horizontal slice at camera Y.
  vec3 virtualEye = uCameraPos + 2.0 * normal * dot(surface, normal);
  vec4 deck = traceDeck(virtualEye, ray, 1e9, uSunDir, jitter, true, true);
  return mix(sky, deck.rgb, deck.a);
}
`;
