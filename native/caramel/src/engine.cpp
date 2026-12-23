#include "engine.h"

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <cmath>
#include <functional>
#include <map>
#include <optional>
#include <stdexcept>
#include <tuple>

#include "mlx/backend/metal/metal.h"

namespace caramel {

using mx::array;
using Weights = std::unordered_map<std::string, array>;

namespace {

constexpr float kPi = 3.14159265358979323846f;

/** CARAMEL_DUMP=<dir>: a few of the first patch's arrays as raw float32 files, to set beside caramel.py's */
void dump(const char* name, const mx::array& a) {
  const char* dir = std::getenv("CARAMEL_DUMP");
  if (!dir) return;
  auto f = mx::astype(a, mx::float32);
  mx::eval(f);
  std::ofstream(std::string(dir) + "/" + name + ".f32", std::ios::binary).write(reinterpret_cast<const char*>(f.data<float>()), f.nbytes());
}

double msSince(std::chrono::steady_clock::time_point t) {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count();
}

array linear(const Weights& w, const std::string& name, const array& x) {
  const auto& weight = w.at(name + ".weight");
  auto bias = w.find(name + ".bias");
  if (bias != w.end()) return mx::addmm(bias->second, x, mx::transpose(weight));
  return mx::matmul(x, mx::transpose(weight));
}

array silu(const array& x) { return mx::multiply(x, mx::sigmoid(x)); }

std::vector<array> splitAt(const array& x, std::initializer_list<int> at) {
  return mx::split(x, mx::Shape(at), -1);
}

/** cos and sin of each position's angles, as caramel.py's RotaryTable builds them (float32) */
struct Rotary {
  array cos = array(0.f), sin = array(0.f);

  Rotary(int headDim, float theta, int maxPos, int origMaxPos, const std::vector<float>& shortFactor,
         const std::vector<float>& longFactor, int cacheLen) {
    double scale = double(maxPos) / double(origMaxPos);
    float factor = float(std::sqrt(1.0 + std::log(scale) / std::log(double(origMaxPos))));
    const auto& ext = maxPos > origMaxPos ? longFactor : shortFactor;
    int half = headDim / 2;
    std::vector<float> c(size_t(cacheLen) * headDim), s(size_t(cacheLen) * headDim);
    for (int p = 0; p < cacheLen; p++) {
      for (int i = 0; i < half; i++) {
        float inv = 1.f / float(std::pow(double(theta), double(float(2 * i) / float(headDim))));
        float a = (float(p) * (1.f / ext[i])) * inv;
        float cv = float(std::cos(double(a))) * factor, sv = float(std::sin(double(a))) * factor;
        c[size_t(p) * headDim + i] = c[size_t(p) * headDim + half + i] = cv;
        s[size_t(p) * headDim + i] = s[size_t(p) * headDim + half + i] = sv;
      }
    }
    cos = array(c.begin(), {cacheLen, headDim}, mx::float32);
    sin = array(s.begin(), {cacheLen, headDim}, mx::float32);
  }

  std::pair<array, array> slice(int length, int offset) const {
    return {mx::slice(cos, {offset, 0}, {offset + length, cos.shape(1)}),
            mx::slice(sin, {offset, 0}, {offset + length, sin.shape(1)})};
  }

  std::pair<array, array> at(const array& pos) const {
    int d = cos.shape(1);
    return {mx::reshape(mx::take(cos, pos, 0), {1, 1, 1, d}), mx::reshape(mx::take(sin, pos, 0), {1, 1, 1, d})};
  }
};

array rotateHalf(const array& x) {
  int half = x.shape(-1) / 2;
  auto parts = mx::split(x, mx::Shape{half}, -1);
  return mx::concatenate({mx::negative(parts[1]), parts[0]}, -1);
}

std::pair<array, array> applyRope(const array& q, const array& k, const std::pair<array, array>& rope) {
  auto dtype = q.dtype();
  auto qf = mx::astype(q, mx::float32), kf = mx::astype(k, mx::float32);
  auto& [c, s] = rope;
  return {mx::astype(mx::add(mx::multiply(qf, c), mx::multiply(rotateHalf(qf), s)), dtype),
          mx::astype(mx::add(mx::multiply(kf, c), mx::multiply(rotateHalf(kf), s)), dtype)};
}

/** a stack of pre-norm transformer blocks (attention with grouped KV heads, SwiGLU), as caramel.py's TransformerStack */
struct Stack {
  const Weights* w;
  std::string prefix;
  StackShape shape;
  float eps;
  const Rotary* rope;

  int qDim() const { return shape.heads * shape.headDim; }
  int kvDim() const { return shape.kvHeads * shape.headDim; }
  std::string layer(int i) const { return prefix + ".layers." + std::to_string(i); }

  array rms(const std::string& name, const array& x) const { return mx::fast::rms_norm(x, w->at(name + ".weight"), eps); }

  array mlp(const std::string& l, const array& x) const {
    auto gu = splitAt(linear(*w, l + ".mlp.gate_up_proj", x), {shape.intermediate});
    return linear(*w, l + ".mlp.down_proj", mx::multiply(silu(gu[0]), gu[1]));
  }

  std::vector<array> heads(const std::string& l, const array& x, int length) const {
    int b = x.shape(0);
    auto qkv = splitAt(linear(*w, l + ".self_attn.qkv_proj", x), {qDim(), qDim() + kvDim()});
    return {mx::transpose(mx::reshape(qkv[0], {b, length, shape.heads, shape.headDim}), {0, 2, 1, 3}),
            mx::transpose(mx::reshape(qkv[1], {b, length, shape.kvHeads, shape.headDim}), {0, 2, 1, 3}),
            mx::transpose(mx::reshape(qkv[2], {b, length, shape.kvHeads, shape.headDim}), {0, 2, 1, 3})};
  }

  array out(const std::string& l, const array& attn, int length) const {
    int b = attn.shape(0);
    return linear(*w, l + ".self_attn.o_proj", mx::reshape(mx::transpose(attn, {0, 2, 1, 3}), {b, length, qDim()}));
  }

  float scale() const { return 1.f / std::sqrt(float(shape.headDim)); }

  /** the whole sequence at once; `past`: keys and values per layer before it. Returns the output and each layer's keys and values. */
  array forward(array x, bool causal, const std::vector<array>* pastK, const std::vector<array>* pastV, int posOffset,
                std::vector<array>* ks, std::vector<array>* vs) const {
    int length = x.shape(1);
    std::optional<std::pair<array, array>> r;
    if (rope) r = rope->slice(length, posOffset);
    for (int i = 0; i < shape.layers; i++) {
      auto l = layer(i);
      auto qkv = heads(l, rms(l + ".input_layernorm", x), length);
      auto q = qkv[0], k = qkv[1], v = qkv[2];
      if (r) std::tie(q, k) = applyRope(q, k, *r);
      if (pastK) {
        k = mx::concatenate({(*pastK)[i], k}, 2);
        v = mx::concatenate({(*pastV)[i], v}, 2);
      }
      std::string mask = causal && (length > 1 || pastK) ? "causal" : "";
      auto a = mx::fast::scaled_dot_product_attention(q, k, v, scale(), -1, mask);
      if (ks) ks->push_back(k);
      if (vs) vs->push_back(v);
      x = mx::add(x, out(l, a, length));
      x = mx::add(x, mlp(l, rms(l + ".post_attention_layernorm", x)));
    }
    return rms(prefix + ".norm", x);
  }

  /** one position against fixed-size caches, which come back with it written in at `pos` */
  array step(array x, std::vector<array>& kc, std::vector<array>& vc, const array& pos, const array& mask) const {
    std::optional<std::pair<array, array>> r;
    if (rope) r = rope->at(pos);
    for (int i = 0; i < shape.layers; i++) {
      auto l = layer(i);
      auto qkv = heads(l, rms(l + ".input_layernorm", x), 1);
      auto q = qkv[0], k = qkv[1], v = qkv[2];
      if (r) std::tie(q, k) = applyRope(q, k, *r);
      auto idx = mx::reshape(mx::arange(kc[i].shape(2), mx::int32), {1, 1, kc[i].shape(2), 1});
      auto here = mx::equal(idx, pos);
      kc[i] = mx::where(here, k, kc[i]);
      vc[i] = mx::where(here, v, vc[i]);
      auto a = mx::fast::scaled_dot_product_attention(q, kc[i], vc[i], scale(), -1, "", mask);
      x = mx::add(x, out(l, a, 1));
      x = mx::add(x, mlp(l, rms(l + ".post_attention_layernorm", x)));
    }
    return rms(prefix + ".norm", x);
  }
};

array snake(const array& x, const array& a) {
  auto s = mx::sin(mx::multiply(a, x));
  return mx::add(x, mx::multiply(mx::reciprocal(mx::add(a, array(1e-9f))), mx::multiply(s, s)));
}

array causalConv(const array& x, const array& w, const array& b, int pad, int dil = 1, int groups = 1) {
  auto in = pad > 0 ? mx::pad(x, {{0, 0}, {pad, 0}, {0, 0}}) : x;
  return mx::add(mx::conv1d(in, w, 1, 0, dil, groups), b);
}

struct Residual { array a0, w1, b1; int groups, dil, pad; array a2, w3, b3; };
struct Block { array srScale, srBias, upA, upW, upB; int stride, trim; std::vector<Residual> units; };

}  // namespace

struct Engine::Impl {
  Config cfg;
  Weights w;
  std::unique_ptr<Rotary> lmRope, localRope;
  Stack base, residual, encoder, estimator;
  struct Voice { array bk, bv, rk, rv; int prefix; };
  std::map<std::string, Voice> voiceKv;
  std::vector<VoiceInfo> voiceInfo;
  // vocoder
  array in0W = array(0.f), in0B = array(0.f), in1W = array(0.f), in1B = array(0.f), outA = array(0.f), outW = array(0.f), outB = array(0.f);
  int in0Groups = 1;
  std::vector<Block> blocks;
  std::map<std::pair<int, int>, std::function<std::vector<array>(const std::vector<array>&)>> arSteps;
  std::map<int, std::function<std::vector<array>(const std::vector<array>&)>> flowSteps;
  std::map<int, std::vector<array>> timeTables;

  explicit Impl(const Config& c) : cfg(c) {}

  void loadModel(const std::string& path) {
    auto raw = mx::load_safetensors(path).first;
    Weights renamed;
    const std::string dec = "feat_decoder.";
    for (auto& [k, v] : raw) {
      auto key = k.rfind("feat_decoder.estimator.", 0) == 0 ? k.substr(dec.size()) : k;
      renamed.insert_or_assign(key, mx::astype(v, mx::bfloat16));
    }
    auto ends = [](const std::string& s, const std::string& tail) {
      return s.size() >= tail.size() && s.compare(s.size() - tail.size(), tail.size(), tail) == 0;
    };
    for (auto& [k, v] : renamed) {
      if (ends(k, ".self_attn.q_proj.weight")) {
        auto pre = k.substr(0, k.size() - std::string("q_proj.weight").size());
        w.insert_or_assign(pre + "qkv_proj.weight",
                           mx::concatenate({v, renamed.at(pre + "k_proj.weight"), renamed.at(pre + "v_proj.weight")}, 0));
      } else if (ends(k, ".mlp.gate_proj.weight")) {
        auto pre = k.substr(0, k.size() - std::string("gate_proj.weight").size());
        w.insert_or_assign(pre + "gate_up_proj.weight", mx::concatenate({v, renamed.at(pre + "up_proj.weight")}, 0));
      } else if (!ends(k, ".self_attn.k_proj.weight") && !ends(k, ".self_attn.v_proj.weight") && !ends(k, ".mlp.up_proj.weight")) {
        w.insert_or_assign(k, v);
      }
    }
    std::vector<array> all;
    for (auto& [k, v] : w) all.push_back(v);
    mx::eval(all);
  }

  void loadVoices(const std::string& path) {
    auto raw = mx::load_safetensors(path).first;
    for (const std::string name : {"caramel-2-female", "caramel-2-male"}) {
      if (!raw.count(name + ".bk")) continue;
      Voice v{mx::astype(raw.at(name + ".bk"), mx::bfloat16), mx::astype(raw.at(name + ".bv"), mx::bfloat16),
              mx::astype(raw.at(name + ".rk"), mx::bfloat16), mx::astype(raw.at(name + ".rv"), mx::bfloat16), 0};
      v.prefix = v.bk.shape(3);
      mx::eval({v.bk, v.bv, v.rk, v.rv});
      voiceKv.emplace(name, v);
      auto vec = mx::astype(raw.at(name + ".vec"), mx::float32);
      mx::eval(vec);
      voiceInfo.push_back({name, std::vector<float>(vec.data<float>(), vec.data<float>() + vec.size())});
    }
    if (voiceKv.empty()) throw std::runtime_error("voices.safetensors has no voices");
  }

  void loadVocoder(const std::string& path) {
    auto raw = mx::load_safetensors(path).first;
    Weights sd;
    std::vector<array> all;
    for (auto& [k, v] : raw) {
      auto f = mx::astype(v, mx::float32);
      sd.insert_or_assign(k, f);
      all.push_back(f);
    }
    mx::eval(all);
    in0W = sd.at("in0.w"); in0B = sd.at("in0.b"); in0Groups = in0W.shape(0);
    in1W = sd.at("in1.w"); in1B = sd.at("in1.b");
    for (size_t bi = 0; bi < cfg.vocoderRates.size(); bi++) {
      int stride = cfg.vocoderRates[bi];
      auto bp = "b" + std::to_string(bi);
      int pad = (stride + 1) / 2;
      Block blk{sd.at(bp + ".sr_scale"), sd.at(bp + ".sr_bias"), sd.at(bp + ".up_a"), sd.at(bp + ".up_w"), sd.at(bp + ".up_b"),
                stride, pad * 2 - (stride % 2), {}};
      const int dils[] = {1, 3, 9};
      for (int ri = 0; ri < 3; ri++) {
        auto rp = bp + ".r" + std::to_string(ri);
        auto w1 = sd.at(rp + ".w1");
        blk.units.push_back({sd.at(rp + ".a0"), w1, sd.at(rp + ".b1"), w1.shape(0), dils[ri], 6 * dils[ri],
                             sd.at(rp + ".a2"), sd.at(rp + ".w3"), sd.at(rp + ".b3")});
      }
      blocks.push_back(std::move(blk));
    }
    outA = sd.at("out.a"); outW = sd.at("out.w"); outB = sd.at("out.b");
  }

  /** the vocoder over a whole take's latents [1, T, featDim]: 48 kHz samples */
  std::vector<float> decode(const array& latents) {
    auto x = causalConv(mx::astype(latents, mx::float32), in0W, in0B, 6, 1, in0Groups);
    x = causalConv(x, in1W, in1B, 0);
    for (auto& b : blocks) {
      x = snake(mx::add(mx::multiply(x, b.srScale), b.srBias), b.upA);
      x = mx::conv_transpose1d(x, b.upW, b.stride, 0);
      if (b.trim) x = mx::slice(x, {0, 0, 0}, {x.shape(0), x.shape(1) - b.trim, x.shape(2)});
      x = mx::add(x, b.upB);
      for (auto& u : b.units) {
        auto y = causalConv(snake(x, u.a0), u.w1, u.b1, u.pad, u.dil, u.groups);
        x = mx::add(x, causalConv(snake(y, u.a2), u.w3, u.b3, 0));
      }
      mx::eval(x);
    }
    x = mx::tanh(causalConv(snake(x, outA), outW, outB, 6));
    x = mx::reshape(mx::slice(x, {0, 0, 0}, {1, x.shape(1), 1}), {x.shape(1)});
    mx::eval(x);
    return std::vector<float>(x.data<float>(), x.data<float>() + x.size());
  }

  array sinEmb(float val) const {
    int hidden = cfg.flow.hidden, half = hidden / 2;
    std::vector<float> e(hidden);
    float k = float(-(std::log(10000.0) / double(half - 1)));
    for (int i = 0; i < half; i++) {
      float freq = float(std::exp(double(float(i) * k)));
      float ang = 1000.f * val * freq;
      e[i] = float(std::sin(double(ang)));
      e[half + i] = float(std::cos(double(ang)));
    }
    return mx::astype(array(e.begin(), {1, hidden}, mx::float32), mx::bfloat16);
  }

  array timeMlp(const std::string& name, const array& x) {
    return linear(w, name + ".linear_2", silu(linear(w, name + ".linear_1", x)));
  }

  /** caramel.py's _guidance_schedule (cosine125_180): times, guidance weights and the steps that run */
  struct Schedule { array dts, ws, tEmbs; int zero; };
  std::map<int, Schedule> schedules;

  const Schedule& schedule(int steps) {
    auto found = schedules.find(steps);
    if (found != schedules.end()) return found->second;
    std::vector<float> t(steps + 1);
    for (int i = 0; i <= steps; i++) t[i] = float(1.0 - double(i) / double(steps));
    for (auto& x : t) x = x + ((float(std::cos(double(kPi / 2.f * x))) - 1.f) + x);
    int zero = std::max(1, int(double(steps + 1) * 0.04));
    std::vector<float> ws(zero, 0.f);
    for (int i = 0; i < steps - zero; i++) {
      double u = double(i) / double(std::max(1, steps - zero - 1));
      u = (1.0 - std::cos(3.14159265358979323846 * u)) / 2.0;
      ws.push_back(float(1.25 + (1.80 - 1.25) * u));
    }
    std::vector<float> dts(steps);
    for (int i = 0; i < steps; i++) dts[i] = t[i] - t[i + 1];
    auto dt0 = timeMlp("estimator.delta_time_mlp", sinEmb(0.f));
    std::vector<array> rows;
    for (int i = 0; i < steps; i++) rows.push_back(mx::add(timeMlp("estimator.time_mlp", sinEmb(t[i])), dt0));
    auto table = mx::expand_dims(mx::stack(rows, 0), 2);
    Schedule s{array(dts.begin(), {steps}, mx::float32), array(ws.begin(), {int(ws.size())}, mx::float32), table, zero};
    mx::eval({s.dts, s.ws, s.tEmbs});
    return schedules.emplace(steps, s).first->second;
  }

  array patchEncode(const array& x) {
    int b = x.shape(0), t = x.shape(1), p = x.shape(2);
    int h = cfg.encoder.hidden;
    auto hx = linear(w, "feat_encoder.in_proj", x);
    auto cls = mx::broadcast_to(mx::astype(w.at("feat_encoder.special_token"), hx.dtype()), {b, t, 1, h});
    auto seq = mx::reshape(mx::concatenate({cls, hx}, 2), {b * t, p + 1, h});
    auto out = encoder.forward(seq, false, nullptr, nullptr, 0, nullptr, nullptr);
    return mx::reshape(mx::slice(out, {0, 0, 0}, {b * t, 1, h}), {b, t, h});
  }

  array velocity(const array& x, const array& bothMu, const array& tEmb, const array& bothCond) {
    int h = cfg.flow.hidden;
    auto xp = linear(w, "estimator.in_proj", x);
    auto seq = mx::concatenate({bothMu, mx::broadcast_to(tEmb, {bothMu.shape(0), 1, h}), bothCond, mx::concatenate({xp, xp}, 0)}, 1);
    auto hidden = estimator.forward(seq, false, nullptr, nullptr, 0, nullptr, nullptr);
    int from = bothCond.shape(1) + bothMu.shape(1) + 1;
    return linear(w, "estimator.out_proj", mx::slice(hidden, {0, from, 0}, {hidden.shape(0), hidden.shape(1), h}));
  }

  std::function<std::vector<array>(const std::vector<array>&)>& flowStep(int batch) {
    auto found = flowSteps.find(batch);
    if (found != flowSteps.end()) return found->second;
    auto fn = [this, batch](const std::vector<array>& in) -> std::vector<array> {
      const auto &x = in[0], &bothMu = in[1], &tEmb = in[2], &bothCond = in[3], &ws = in[4], &dt = in[5];
      auto vel = velocity(x, bothMu, tEmb, bothCond);
      int n = vel.shape(1), d = vel.shape(2);
      auto pos = mx::slice(vel, {0, 0, 0}, {batch, n, d});
      auto neg = mx::slice(vel, {batch, 0, 0}, {2 * batch, n, d});
      auto pf = mx::reshape(mx::astype(pos, mx::float32), {batch, -1});
      auto nf = mx::reshape(mx::astype(neg, mx::float32), {batch, -1});
      auto st = mx::divide(mx::sum(mx::multiply(pf, nf), 1, true), mx::add(mx::sum(mx::multiply(nf, nf), 1, true), array(1e-8f)));
      auto base = mx::multiply(neg, mx::astype(mx::reshape(st, {batch, 1, 1}), pos.dtype()));
      auto guided = mx::add(base, mx::astype(mx::multiply(ws, mx::astype(mx::subtract(pos, base), mx::float32)), pos.dtype()));
      return {mx::subtract(x, mx::multiply(mx::astype(dt, x.dtype()), guided))};
    };
    return flowSteps.emplace(batch, mx::compile(std::function<std::vector<array>(const std::vector<array>&)>(fn))).first->second;
  }

  std::function<std::vector<array>(const std::vector<array>&)>& arStep(int cacheLen, int batch) {
    auto key = std::make_pair(cacheLen, batch);
    auto found = arSteps.find(key);
    if (found != arSteps.end()) return found->second;
    int nb = base.shape.layers, nr = residual.shape.layers;
    auto fn = [this, cacheLen, nb, nr](const std::vector<array>& in) -> std::vector<array> {
      const auto &lmH = in[0], &pred = in[1], &pos = in[2];
      std::vector<array> bk(in.begin() + 3, in.begin() + 3 + nb), bv(in.begin() + 3 + nb, in.begin() + 3 + 2 * nb);
      std::vector<array> rk(in.begin() + 3 + 2 * nb, in.begin() + 3 + 2 * nb + nr), rv(in.begin() + 3 + 2 * nb + nr, in.end());
      auto stop = mx::argmax(linear(w, "stop_head", silu(linear(w, "stop_proj", lmH))), -1);
      auto emb = linear(w, "enc_to_lm_proj", patchEncode(mx::expand_dims(pred, 1)));
      auto idx = mx::arange(cacheLen, mx::int32);
      auto mask = mx::reshape(mx::where(mx::less_equal(idx, pos), array(0.f, mx::bfloat16), array(-1e9f, mx::bfloat16)), {1, 1, 1, cacheLen});
      auto nlm = base.step(emb, bk, bv, pos, mask);
      auto nlmQ = fsq(nlm);
      auto rin = linear(w, "fusion_concat_proj", mx::concatenate({nlmQ, emb}, -1));
      auto nres = residual.step(rin, rk, rv, pos, mask);
      int b = nlmQ.shape(0), h = nlmQ.shape(2);
      std::vector<array> out{stop, mx::reshape(nlmQ, {b, h}), mx::reshape(nres, {b, h})};
      out.insert(out.end(), bk.begin(), bk.end());
      out.insert(out.end(), bv.begin(), bv.end());
      out.insert(out.end(), rk.begin(), rk.end());
      out.insert(out.end(), rv.begin(), rv.end());
      return out;
    };
    return arSteps.emplace(key, mx::compile(std::function<std::vector<array>(const std::vector<array>&)>(fn))).first->second;
  }

  array fsq(const array& x) {
    // the scale in the line's own type, as Python's float is: a float32 one would turn the model's state, and every
    // layer after it, to float32
    auto h = mx::tanh(linear(w, "fsq_layer.in_proj", x));
    auto s = array(float(cfg.fsqScale), h.dtype());
    return linear(w, "fsq_layer.out_proj", mx::divide(mx::round(mx::multiply(h, s)), s));
  }

  std::vector<Take> generate(const std::vector<int32_t>& ids, const std::string& voiceName, uint64_t seed, int steps, int takes) {
    auto found = voiceKv.find(voiceName);
    if (found == voiceKv.end()) throw std::invalid_argument("unknown voice " + voiceName);
    if (steps < 2) throw std::invalid_argument("steps must be at least 2");
    if (ids.size() < 2) throw std::invalid_argument("no text");
    const auto& v = found->second;
    auto started = std::chrono::steady_clock::now();
    int b = std::max(1, std::min(4, takes));
    int nIds = int(ids.size());
    int prefixLen = v.prefix + nIds;
    int cap = std::min(4096, 6 * (nIds - 1) + 10);
    int cacheLen = 512;
    while (cacheLen < prefixLen + cap + 4) cacheLen *= 2;
    cacheLen = std::min(cacheLen, cfg.maxLength);
    cap = std::min(cap, std::max(1, cacheLen - prefixLen - 1));
    if (prefixLen >= cacheLen) throw std::invalid_argument("text too long");

    auto tok = array(ids.begin(), {1, nIds}, mx::int32);
    auto textEmb = mx::take(w.at("base_lm.embed_tokens.weight"), tok, 0);
    std::vector<array> bPastK, bPastV, rPastK, rPastV;
    for (int i = 0; i < base.shape.layers; i++) {
      bPastK.push_back(mx::squeeze(mx::slice(v.bk, {i, 0, 0, 0, 0}, {i + 1, v.bk.shape(1), v.bk.shape(2), v.bk.shape(3), v.bk.shape(4)}), 0));
      bPastV.push_back(mx::squeeze(mx::slice(v.bv, {i, 0, 0, 0, 0}, {i + 1, v.bv.shape(1), v.bv.shape(2), v.bv.shape(3), v.bv.shape(4)}), 0));
    }
    for (int i = 0; i < residual.shape.layers; i++) {
      rPastK.push_back(mx::squeeze(mx::slice(v.rk, {i, 0, 0, 0, 0}, {i + 1, v.rk.shape(1), v.rk.shape(2), v.rk.shape(3), v.rk.shape(4)}), 0));
      rPastV.push_back(mx::squeeze(mx::slice(v.rv, {i, 0, 0, 0, 0}, {i + 1, v.rv.shape(1), v.rv.shape(2), v.rv.shape(3), v.rv.shape(4)}), 0));
    }
    std::vector<array> bks, bvs, rks, rvs;
    auto encOut = base.forward(textEmb, true, &bPastK, &bPastV, v.prefix, &bks, &bvs);
    int hb = cfg.backbone.hidden;
    auto lastRow = [&](const array& a) { return mx::reshape(mx::slice(a, {0, a.shape(1) - 1, 0}, {1, a.shape(1), hb}), {1, hb}); };
    auto lmH = lastRow(encOut);
    auto resIn = linear(w, "fusion_concat_proj", mx::concatenate({encOut, mx::zeros_like(encOut)}, -1));
    auto resOut = residual.forward(resIn, true, &rPastK, &rPastV, v.prefix, &rks, &rvs);
    auto resH = lastRow(resOut);

    int pad = cacheLen - prefixLen;
    auto padded = [&](const array& kv) { return mx::pad(kv, {{0, 0}, {0, 0}, {0, pad}, {0, 0}}); };
    std::vector<array> caches;
    for (auto* group : {&bks, &bvs, &rks, &rvs})
      for (auto& kv : *group) caches.push_back(padded(kv));
    auto prefixCond = mx::zeros({1, cfg.patchSize, cfg.featDim}, mx::bfloat16);

    if (b > 1) {
      lmH = mx::repeat(lmH, b, 0);
      resH = mx::repeat(resH, b, 0);
      prefixCond = mx::repeat(prefixCond, b, 0);
      for (auto& c : caches) c = mx::repeat(c, b, 0);
    }
    std::vector<array> noises;
    for (int k = 0; k < b; k++) {
      mx::random::seed(seed + uint64_t(k));
      noises.push_back(mx::random::normal({cap, 1, cfg.patchSize, cfg.featDim}, mx::bfloat16, 0.f, 1.f));
    }
    auto noise = b == 1 ? noises[0] : mx::concatenate(noises, 1);

    const bool profile = std::getenv("CARAMEL_PROFILE") != nullptr;
    if (profile) mx::eval(caches);
    dump("rope", lmRope->cos);
    dump("text_emb", textEmb);
    dump("lm_h", lmH);
    dump("res_h", resH);
    double prefillMs = msSince(started);
    const auto& sch = schedule(steps);
    auto& flow = flowStep(b);
    auto& ar = arStep(cacheLen, b);
    {
      std::vector<array> e{lmH, resH, prefixCond, noise};
      e.insert(e.end(), caches.begin(), caches.end());
      mx::eval(e);
    }

    int hf = cfg.flow.hidden;
    std::vector<std::vector<array>> seqs(b);
    std::vector<bool> done(b, false);
    std::vector<int> finishLens;
    int runawayCap = cap;
    double flowMs = 0, arMs = 0;
    for (int i = 0; i < cap; i++) {
      auto patchStart = std::chrono::steady_clock::now();
      auto mu = mx::reshape(mx::concatenate({linear(w, "lm_to_dit_proj", lmH), linear(w, "res_to_dit_proj", resH)}, -1), {b, 2, hf});
      auto bothMu = mx::concatenate({mu, mx::zeros_like(mu)}, 0);
      auto cp = linear(w, "estimator.cond_proj", prefixCond);
      auto bothCond = mx::concatenate({cp, cp}, 0);
      auto x = mx::reshape(mx::slice(noise, {i, 0, 0, 0}, {i + 1, b, cfg.patchSize, cfg.featDim}), {b, cfg.patchSize, cfg.featDim});
      for (int j = sch.zero; j < steps; j++) {
        auto tEmb = mx::reshape(mx::slice(sch.tEmbs, {j, 0, 0, 0}, {j + 1, 1, 1, hf}), {1, 1, hf});
        auto wsj = mx::reshape(mx::slice(sch.ws, {j}, {j + 1}), {});
        auto dtj = mx::reshape(mx::slice(sch.dts, {j}, {j + 1}), {});
        x = flow({x, bothMu, tEmb, bothCond, wsj, dtj})[0];
        if (i == 0 && j == sch.zero) dump("flow0", x);
      }
      if (i == 0) {
        dump("mu", bothMu);
        dump("pred0", x);
      }
      auto pred = x;
      auto flowDone = std::chrono::steady_clock::now();
      if (profile) {
        mx::eval(pred);
        flowMs += msSince(patchStart);
        flowDone = std::chrono::steady_clock::now();
      }
      std::vector<array> in{lmH, pred, array(int32_t(prefixLen + i), mx::int32)};
      in.insert(in.end(), caches.begin(), caches.end());
      auto out = ar(in);
      auto stop = out[0];
      lmH = out[1];
      resH = out[2];
      caches.assign(out.begin() + 3, out.end());
      prefixCond = pred;
      {
        std::vector<array> e{stop, pred, lmH, resH};
        e.insert(e.end(), caches.begin(), caches.end());
        mx::eval(e);
      }
      if (profile) arMs += msSince(flowDone);
      auto stops = mx::astype(stop, mx::int32);
      mx::eval(stops);
      const int32_t* s = stops.data<int32_t>();
      for (int k = 0; k < b; k++) {
        if (done[k]) continue;
        seqs[k].push_back(mx::slice(pred, {k, 0, 0}, {k + 1, cfg.patchSize, cfg.featDim}));
        if (i > 2 && s[k] == 1) {
          done[k] = true;
          finishLens.push_back(i + 1);
        }
      }
      if (std::all_of(done.begin(), done.end(), [](bool d) { return d; })) break;
      if (b > 1 && int(finishLens.size()) >= (b + 1) / 2) {
        auto sorted = finishLens;
        std::sort(sorted.begin(), sorted.end());
        size_t n = sorted.size();
        double median = n % 2 ? sorted[n / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2.0;
        runawayCap = std::min(cap, int(median * 1.35) + 4);
      }
      if (b > 1 && i + 1 >= runawayCap) break;
    }

    double patchesMs = msSince(started);
    if (profile) {
      std::fprintf(stderr, "caramel: %zu patches, prefill %.0f ms, flow %.0f ms, step %.0f ms, all %.0f ms; state %s\n", seqs[0].size(), prefillMs, flowMs, arMs,
                   patchesMs, lmH.dtype() == mx::bfloat16 && resH.dtype() == mx::bfloat16 ? "bfloat16" : "not bfloat16");
    }
    std::vector<Take> result;
    for (int k = 0; k < b; k++) {
      auto latents = mx::concatenate(seqs[k], 1);
      Take t;
      t.stopped = done[k];
      t.patchesMs = patchesMs;
      auto decodeStart = std::chrono::steady_clock::now();
      t.audio = decode(latents);
      t.decodeMs = msSince(decodeStart);
      auto lf = mx::astype(latents, mx::float32);
      mx::eval(lf);
      t.patches.assign(lf.data<float>(), lf.data<float>() + lf.size());
      result.push_back(std::move(t));
    }
    mx::clear_cache();
    return result;
  }
};

Engine::Engine(const std::string& model, const std::string& vocoder, const std::string& voices, const Config& cfg)
    : impl_(std::make_unique<Impl>(cfg)) {
  if (std::getenv("CARAMEL_NO_COMPILE")) mx::disable_compile();
  auto& m = *impl_;
  const auto& b = cfg.backbone;
  m.lmRope = std::make_unique<Rotary>(b.headDim, cfg.ropeTheta, cfg.maxPos, cfg.ropeOrigMaxPos, cfg.ropeShortFactor, cfg.ropeLongFactor, cfg.maxLength);
  m.localRope = std::make_unique<Rotary>(cfg.flow.headDim, cfg.ropeTheta, cfg.maxPos, cfg.ropeOrigMaxPos, cfg.ropeShortFactor, cfg.ropeLongFactor, 64);
  mx::eval({m.lmRope->cos, m.lmRope->sin, m.localRope->cos, m.localRope->sin});
  StackShape residualShape = b;
  residualShape.layers = cfg.residualLayers;
  StackShape enc = cfg.encoder, flow = cfg.flow;
  enc.kvHeads = flow.kvHeads = b.kvHeads;
  m.base = Stack{&m.w, "base_lm", b, cfg.rmsEps, m.lmRope.get()};
  m.residual = Stack{&m.w, "residual_lm", residualShape, cfg.rmsEps, cfg.residualNoRope ? nullptr : m.lmRope.get()};
  m.encoder = Stack{&m.w, "feat_encoder.encoder", enc, cfg.rmsEps, m.localRope.get()};
  m.estimator = Stack{&m.w, "estimator.decoder", flow, cfg.rmsEps, m.localRope.get()};
  m.loadModel(model);
  m.loadVoices(voices);
  m.loadVocoder(vocoder);
}

Engine::~Engine() = default;

std::vector<Take> Engine::generate(const std::vector<int32_t>& ids, const std::string& voice, uint64_t seed, int steps, int takes) {
  return impl_->generate(ids, voice, seed, steps, takes);
}

const std::vector<VoiceInfo>& Engine::voices() const { return impl_->voiceInfo; }

Memory memory() { return {mx::get_active_memory(), mx::get_peak_memory(), mx::get_cache_memory()}; }
void resetPeak() { mx::reset_peak_memory(); }
void clearCache() { mx::clear_cache(); }
void setLimits(size_t memoryLimit, size_t cacheLimit) {
  mx::set_memory_limit(memoryLimit);
  mx::set_cache_limit(cacheLimit);
}
bool gpuAvailable() { return mx::metal::is_available(); }

}  // namespace caramel
