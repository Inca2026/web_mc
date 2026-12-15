// The cloud and shaft passes read the same cascades. ShadowMap.cascadeTexel measures
// BLOCKS per texel, whereas these offsets are in texture UVs. Resolve size per cascade.
export const VOLUME_TAP = `
float volumeVisibility(sampler2D depths, mat4 lightVP, vec3 world) {
  vec4 clip = lightVP * vec4(world, 1.0);
  vec3 p = clip.xyz / clip.w * 0.5 + 0.5;
  vec2 pixel = 1.0 / vec2(textureSize(depths, 0));
  if (any(lessThanEqual(p, vec3(pixel, 0.0))) || any(greaterThanEqual(p, vec3(1.0 - pixel, 1.0)))) return -1.0;
  // Existing 2x2 PCF bias in PostShaders, with bilinear weights on comparison results.
  vec2 index = p.xy / pixel - 0.5;
  vec2 weight = fract(index);
  vec2 uv = (floor(index) + 0.5) * pixel;
  vec4 taps = vec4(textureLod(depths, uv, 0.0).r, textureLod(depths, uv + vec2(pixel.x, 0), 0.0).r,
                   textureLod(depths, uv + vec2(0, pixel.y), 0.0).r, textureLod(depths, uv + pixel, 0.0).r);
  vec4 lit = step(vec4(p.z - 0.0008), taps);
  return mix(mix(lit.x, lit.y, weight.x), mix(lit.z, lit.w, weight.x), weight.y);
}
`;
export const VOLUME_SHADOWS = `
${VOLUME_TAP}
float visibility(vec3 world) {
  float nearLit = volumeVisibility(uShadow0, uLightViewProj0, world);
  if (nearLit >= 0.0) return nearLit;
  float farLit = volumeVisibility(uShadow1, uLightViewProj1, world);
  return farLit < 0.0 ? 1.0 : farLit;
}
`;
