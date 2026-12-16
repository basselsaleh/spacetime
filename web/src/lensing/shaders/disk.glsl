// A thin accretion disk in the equatorial plane: opaque gas on circular
// orbits (toward +φ, the way the hole spins) from the innermost stable orbit
// out to u_diskOut, each point glowing as a blackbody. crates/physics/src/disk.rs
// documents the physics; disk.ts fills the two tables.

uniform float u_spin;            // a/M, in [0, 1)
uniform bool u_disk;             // draw the disk
uniform float u_diskIn;          // inner edge (ISCO), M
uniform float u_diskOut;         // outer edge, M
uniform float u_diskSpan;        // radial range of u_diskTemp, M
uniform sampler2D u_diskTemp;    // temperature / peak at spin 0, at r = u_diskIn + u_diskSpan w²
uniform sampler2D u_blackbody;   // (linear RGB with largest channel 1, ln of its scale) vs ln T
uniform vec2 u_blackbodyRange;   // ln T at the table's ends
uniform float u_diskPeakT;       // displayed peak temperature at spin 0, K
uniform float u_diskExposure;

// What the ray has picked up: light so far, and the share of what lies behind that still shows.
vec3 diskLight = vec3(0.0);
float diskThrough = 1.0;
// Self-test: (radius, redshift factor, plane crossings before, hit) of the first hit.
vec4 diskFirstHit = vec4(0.0);
int planeCrossings = 0;

// A table lookup at w in [0, 1], whose ends are the first and last texel centers.
vec4 lookup(sampler2D tab, float w) {
  float n = float(textureSize(tab, 0).x);
  return texture(tab, vec2((clamp(w, 0.0, 1.0) * (n - 1.0) + 0.5) / n, 0.5));
}

// ν_observed / ν_emitted for gas at radius r, with l the arriving photon's
// angular momentum and eCam its conserved energy, for unit energy at the camera.
float diskRedshift(float r, float l, float eCam) {
  float w = pow(r, -1.5);
  float aw = u_spin * w;
  float omega = w / (1.0 + aw);
  float ut = (1.0 + aw) / sqrt(1.0 - 3.0 / r + 2.0 * aw);
  return 1.0 / (eCam * ut * (1.0 - omega * l));
}

// Called where a ray crosses the plane at u = 1/r. Returns true once nothing
// behind the disk shows through.
bool crossDisk(float u, float l, float eCam) {
  int order = planeCrossings++;
  if (u * u_diskOut < 1.0 || u * u_diskIn > 1.0) return false;
  float r = 1.0 / u;
  float g = diskRedshift(r, l, eCam);
  if (diskFirstHit.w == 0.0) diskFirstHit = vec4(r, g, float(order), 1.0);
  // A blackbody at T seen with frequency ratio g is a blackbody at gT.
  float t = g * lookup(u_diskTemp, sqrt((r - u_diskIn) / u_diskSpan)).r;
  float lnT = log(max(t * u_diskPeakT, 1.0));
  vec2 range = u_blackbodyRange;
  vec4 bb = lookup(u_blackbody, (lnT - range.x) / (range.y - range.x));
  float peak = lookup(u_blackbody, (log(u_diskPeakT) - range.x) / (range.y - range.x)).a;
  vec3 radiance = bb.rgb * exp(bb.a - peak) * u_diskExposure;
  // The outer rim fades out; the inner edge is dark by itself (the flux vanishes there).
  float cover = 1.0 - smoothstep(0.8, 1.0, (r - u_diskIn) / (u_diskOut - u_diskIn));
  // Compressed, to add to the sky's display-like colors: less than the full
  // display gamma (1/2.2), which would leave the bright and dim sides looking alike.
  diskLight += diskThrough * cover * pow(radiance, vec3(0.7));
  diskThrough *= 1.0 - cover;
  return diskThrough < 0.004;
}
