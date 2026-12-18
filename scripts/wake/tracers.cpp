// Integrate tracer streaklines in a periodic velocity field from wake.cpp.
#include <algorithm>
#include <cmath>
#include <memory>
#include <random>
#include <vector>

using std::min;

constexpr int N = 192, W = 384, H = 160, mul = 3, P = N * mul, A = P * 4;
constexpr float X0 = 36.f, Y0 = 80.f, RANGE = 234.f, step = 1534.f / P;
struct V {
  float x, y;
  V operator+(V b) const { return {x + b.x, y + b.y}; }
  V operator*(float s) const { return {x * s, y * s}; }
};
struct Dye {
  float y, brightness, speed, phase;
  int type;
};
std::vector<Dye> seeds;
std::unique_ptr<V[]> paths;
inline V lerp(V a, V b, float t) { return a * (1 - t) + b * t; }
inline V look(V *field, int ix, float x, float y) {
  return lerp(lerp(field[ix], field[ix + 1], x), lerp(field[ix + W], field[ix + W + 1], x), y);
}
inline V velocity(V *field, V q, float phase) {
  const int x = q.x, y = q.y, ix = x + y * W;
  float f = phase * step / 8;
  // The final stored field is at step 1528, only six steps from the start.
  int t = min((int)f, N - 1);
  float dt = (t == N - 1) ? (phase * step - (N - 1) * 8) / 6.f : f - t;
  return lerp(look(field + W * H * t, ix, q.x - x, q.y - y),
              look(field + W * H * ((t + 1) % N), ix, q.x - x, q.y - y), dt);
}
extern "C" void init(V *field) {
  seeds.clear();
  std::mt19937 rng(179);
  auto uni = [&]() { return std::generate_canonical<float, 20>(rng); };
  for (int k = 0; k < 2; k++) {
    float s = k == 0 ? -1 : 1;
    for (int j = 0; j < 68; j++)
      seeds.push_back({s * (.12f + .53f * (j + uni() * .38f)), .1f + .27f * uni(),
                       3 + floorf(10 * uni()), 6.283f * uni(), 0});
    for (int j = 0; j < 42; j++)
      seeds.push_back({s * (.08f + 3.2f * powf((j + uni()) / 42.f, 2)), .11f + .42f * uni(),
                       4 + floorf(10 * uni()), 6.283f * uni(), k + 1});
  }
  // Integrate forward with a midpoint step. Each injection phase gets its
  // own trajectories for four shedding periods before recycling.
  int S = seeds.size();
  paths.reset(new V[long(S) * P * A]);

  for (int i = 0; i < P; i++) {

    auto *base = paths.get() + long(i) * A * S;
    for (int j = 0; j < S; j++)
      base[j] = {34, 80 + seeds[j].y};
    for (int age = 1; age < A; age++) {
      int phase = (age - 1 + i) % P;
      auto dst = base + age * S;
      for (int j = 0; j < S; j++) {
        V q = dst[j - S];
        if (q.x > 302 || q.x < 3 || q.y < 3 || q.y > 156) {
          dst[j] = q;
          continue;
        }
        V qm = q + velocity(field, q, phase) * (.5f * step);
        dst[j] = q + velocity(field, qm, phase + .5f) * step;
      }
    }
  }
}
inline void splat(float *buf, int w, int h, float x, float y, float power, int type) {
  int u = x, v = y;
  if (u < 0 || u > w - 2 || v < 0 || v > h - 2)
    return;
  float a = x - u, b = y - v;
  auto p = buf + (v * w + u) * 4 + type;
  p[0] += power * (1 - a) * (1 - b);
  p[4] += power * a * (1 - b);
  p[4 * w] += power * (1 - a) * b;
  p[4 * w + 4] += power * a * b;
}
extern "C" void render(int n, float *buf, int w, int h) {
  const int S = seeds.size();
  float scale = w / RANGE;

  std::vector<V> prev(S);
  for (int age = 0; age < A; age++) {
    // Join equal-time positions of particles released at different times.
    int phase = (n * mul - age + P * 8) % P;
    float fade = min(1.f, (A - age) / 150.f);
    auto q = paths.get() + ((long)phase * A + age) * S;
    for (int j = 0; j < S; j++) {
      const Dye d = seeds[j];
      V x = {(q[j].x - X0) * scale, (q[j].y - Y0) * scale + h * .5f};
      float dx = x.x - prev[j].x, dy = x.y - prev[j].y;
      float len = sqrtf(dx * dx + dy * dy);
      float tex = .72f + .23f * cosf(6.283185f * phase / P * d.speed + d.phase) +
                  .18f * sinf(6.283185f * phase / P * 17 + d.phase);
      float power = tex * d.brightness * fade;
      // A small, deterministic sample also leaves a seven-step exposure trace.
      unsigned int hsh = (phase + P * j) * 0x9E3779B1u;
      hsh = (hsh ^ (hsh >> 16)) * 0x7feb352dU;
      hsh = (hsh ^ (hsh >> 15)) * 0x846ca68bU;
      hsh = hsh ^ (hsh >> 16);
      if (hsh < (d.type == 0 ? 97000000U : 9400000U) && age > 8 && x.x >= -10 && x.x < w + 10) {
        float alpha = .19f + .59f * float(hsh % 5000u) / 5000.f;
        V z = q[j - 7 * S];
        V delta = {x.x - (z.x - X0) * scale, x.y - ((z.y - Y0) * scale + h * .5f)};
        float speed = sqrtf(delta.x * delta.x + delta.y * delta.y);
        int len = 1 + int(speed);
        for (int k = 0; k < len; k++) {
          float t = float(k) / len;
          splat(buf, w, h, x.x - t * delta.x, x.y - t * delta.y, alpha * (1 - t) * fade, 3);
        }
      }
      if (len > 0 && len < 14) {
        int ns = 1 + int(len * 1.3f);
        float p = power * min(3.f, len) / ns;
        for (int k = 0; k < ns; k++) {
          V xx = lerp(prev[j], x, float(k) / ns);
          splat(buf, w, h, xx.x, xx.y, p, d.type);
        }
      }
      prev[j] = x;
    }
  }
}
