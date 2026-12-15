// Reimagined r5.9.3: lib/atmospherics/clouds/{cloudCoord,mainClouds,reimaginedClouds}.glsl.
// One procedural deck for the deferred view, reflected view and terrain shadows. The renderer
// supplies a generated coverage field (TextureManager) and the same wind phase to every pass.
export const CLOUD_ALTITUDE = 192.33; // common.glsl CLOUD_ALT1 + the existing Game cloud offset
export const CLOUD_FIELD = `
uniform sampler2D uCloudNoise;
uniform float uCloudAltitude;
uniform float uCloudWind;
uniform vec3 uCloudAmbientColor;
uniform vec3 uCloudLightColor;

vec2 cloudGrid(vec2 xz) {
  return (xz + vec2(uCloudAltitude * 64.0, -uCloudWind)) * 0.07;
}
float coverAt(vec2 grid, float roundness) {
  vec2 cell = grid.yx + 0.5;
  vec2 p = abs(cell) + 1.0;
  vec2 f = smoothstep(vec2(0.5 - roundness), vec2(0.5 + roundness), fract(p));
  vec2 uv = sign(cell) * (floor(p) + f - 0.5) / 256.0;
  return textureLod(uCloudNoise, uv, 0.0).b;
}
`;

// Source budgets: deferred CLOUD_QUALITY 2 divides by 8 (min 12); reflections by 16
// (min 6). Bound shallow rays by the existing WebGL march budget and the deck radius.
export const CLOUD_TRACE = `
const float cloudRadius = 4000.0;
const float halfDeck = 4.2;
vec4 traceDeck(vec3 eye, vec3 ray, float limit, vec3 light, float jitter, bool mirror, bool sky) {
  vec2 planes = vec2(-halfDeck, halfDeck) + (uCloudAltitude - eye.y);
  float slope = abs(ray.y) < 1e-6 ? (ray.y < 0.0 ? -1e-6 : 1e-6) : ray.y;
  vec2 t = planes / slope;
  float start = max(0.0, min(t.x, t.y));
  float end = min(min(max(t.x, t.y), limit), cloudRadius / max(length(ray.xz), 1e-6));
  if (end <= start) return vec4(0.0);
  float span = end - start;
  int count = mirror ? clamp(int(span / 16.0), 6, 30) : clamp(int(span / 8.0), 12, 64);
  float stepSize = span / float(count);
  vec2 gridOrigin = cloudGrid(eye.xz);
  vec2 gridRay = ray.xz * 0.07;
  for (int i = 0; i < 64; ++i) {
    if (i >= count) break;
    float distanceToSample = start + (float(i) + jitter) * stepSize;
    vec2 grid = gridOrigin + gridRay * distanceToSample;
    float offset = (eye.y - uCloudAltitude + ray.y * distanceToSample) / halfDeck;
    float h2 = offset * offset;
    float threshold = 0.25 + 0.5 * skyPow2(h2 * h2);
    if (coverAt(grid, 0.125) <= threshold) continue;

    float height = pow(clamp(0.5 + 0.5 * offset, 0.0, 1.0), 0.8);
    float occlusion = 1.0 - (mirror ? height : height * height);
    vec2 tap = light.xz * (0.08 * uShadowTime);
    vec2 sunward = grid + tap * (1.0 + jitter);
    float scatter = 2.0 - occlusion * (coverAt(sunward, 0.125) + coverAt(sunward + tap * jitter, 0.125));
    float phase = max(dot(ray, light), 0.0) * uShadowTime * 0.25;
    float direct = (phase + 0.5 * height + 0.08) * scatter;
    direct *= deckVisibility(eye + ray * distanceToSample);
    vec3 shade = uCloudAmbientColor * (0.95 * (1.0 - 0.35 * direct))
               + uCloudLightColor * (0.9 * (0.1 + direct));
    float range = clamp(1.0 - length(ray.xz) * distanceToSample / cloudRadius, 0.0, 1.0);
    float above = clamp(-planes.x * 0.05, 0.0, 1.0);
    float fade = sky ? 1.0 : 0.4 * max(above, uRainFactor2);
    float fog = mix(1.0, range * range * 0.707, fade);
    shade *= 1.0 - 0.2 * (1.0 - fade) * max(uSunVisibility * uSunVisibility, uNightFactor);
    vec3 haze = complementSky(ray, jitter, true, false);
    float alpha = sqrt(min(range, 0.75) * 1.33333) * (0.5 + 0.5 * fade);
    return vec4(mix(haze, shade, fog * 0.707), alpha);
  }
  return vec4(0.0);
}
`;
