#version 440
// Goo: up to five round-capped capsules (a dot is a capsule with equal ends) melted together with
// a smooth minimum, drawn in one flat colour with an anti-aliased edge. The brand's dots and pills
// merging and splitting (flat colour; no blur or glow is drawn).
layout(location = 0) in vec2 qt_TexCoord0;
layout(location = 0) out vec4 fragColor;
layout(std140, binding = 0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec2 size;
    vec4 s0;
    vec4 s1;
    vec4 s2;
    vec4 s3;
    vec4 s4;
    vec4 radii;
    float r4;
    float k;
    float count;
    vec4 color;
};
float seg(vec2 p, vec4 s, float r) {
    vec2 a = s.xy, b = s.zw, pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
    return length(pa - ba * h) - r;
}
float smin(float a, float b, float kk) {
    if (kk <= 0.0) return min(a, b);
    float h = clamp(0.5 + 0.5 * (b - a) / kk, 0.0, 1.0);
    return mix(b, a, h) - kk * h * (1.0 - h);
}
void main() {
    vec2 p = qt_TexCoord0 * size;
    float d = 1e5;
    if (count > 0.5) d = seg(p, s0, radii.x);
    if (count > 1.5) d = smin(d, seg(p, s1, radii.y), k);
    if (count > 2.5) d = smin(d, seg(p, s2, radii.z), k);
    if (count > 3.5) d = smin(d, seg(p, s3, radii.w), k);
    if (count > 4.5) d = smin(d, seg(p, s4, r4), k);
    float a = clamp(0.5 - d, 0.0, 1.0);
    fragColor = vec4(color.rgb, 1.0) * color.a * a * qt_Opacity;
}
