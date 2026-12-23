// Caramel-2 as a Node-API module for the app's voice host (apps/desktop/src/main/core/services/voiceHostCore.ts).
// Every call is synchronous: the host is a process of its own that reads one request at a time.
#include <node_api.h>

#include <cstring>
#include <exception>
#include <string>
#include <vector>

#include "engine.h"

namespace {

#define CHECK(call)                                   \
  do {                                                \
    if ((call) != napi_ok) return throwLast(env);     \
  } while (0)

napi_value throwLast(napi_env env) {
  bool pending = false;
  napi_is_exception_pending(env, &pending);
  if (!pending) {
    const napi_extended_error_info* info = nullptr;
    napi_get_last_error_info(env, &info);
    napi_throw_error(env, nullptr, info && info->error_message ? info->error_message : "Node-API call failed");
  }
  return nullptr;
}

napi_value fail(napi_env env, const char* message) {
  napi_throw_error(env, nullptr, message);
  return nullptr;
}

bool getProp(napi_env env, napi_value obj, const char* key, napi_value* out) {
  bool has = false;
  if (napi_has_named_property(env, obj, key, &has) != napi_ok || !has) return false;
  return napi_get_named_property(env, obj, key, out) == napi_ok;
}

bool getString(napi_env env, napi_value obj, const char* key, std::string* out) {
  napi_value v;
  if (!getProp(env, obj, key, &v)) return false;
  size_t len = 0;
  if (napi_get_value_string_utf8(env, v, nullptr, 0, &len) != napi_ok) return false;
  out->resize(len);
  return napi_get_value_string_utf8(env, v, out->data(), len + 1, &len) == napi_ok;
}

bool getDouble(napi_env env, napi_value obj, const char* key, double* out) {
  napi_value v;
  return getProp(env, obj, key, &v) && napi_get_value_double(env, v, out) == napi_ok;
}

int intOr(napi_env env, napi_value obj, const char* key, int fallback) {
  double d;
  return getDouble(env, obj, key, &d) ? int(d) : fallback;
}

bool getNumbers(napi_env env, napi_value obj, const char* key, std::vector<double>* out) {
  napi_value arr;
  bool isArray = false;
  if (!getProp(env, obj, key, &arr) || napi_is_array(env, arr, &isArray) != napi_ok || !isArray) return false;
  uint32_t n = 0;
  napi_get_array_length(env, arr, &n);
  out->resize(n);
  for (uint32_t i = 0; i < n; i++) {
    napi_value e;
    if (napi_get_element(env, arr, i, &e) != napi_ok || napi_get_value_double(env, e, &(*out)[i]) != napi_ok) return false;
  }
  return true;
}

bool stackShape(napi_env env, napi_value obj, const char* key, caramel::StackShape* s) {
  napi_value v;
  if (!getProp(env, obj, key, &v)) return false;
  s->hidden = intOr(env, v, "hidden", 0);
  s->intermediate = intOr(env, v, "intermediate", 0);
  s->layers = intOr(env, v, "layers", 0);
  s->heads = intOr(env, v, "heads", 0);
  s->kvHeads = intOr(env, v, "kvHeads", 0);
  s->headDim = intOr(env, v, "headDim", 0);
  return s->hidden > 0 && s->layers > 0 && s->heads > 0 && s->headDim > 0;
}

napi_value float32Array(napi_env env, const std::vector<float>& data) {
  // the array's memory is V8's own: Electron's memory cage refuses outside buffers
  napi_value buffer, out;
  void* bytes = nullptr;
  if (napi_create_arraybuffer(env, data.size() * sizeof(float), &bytes, &buffer) != napi_ok) return nullptr;
  if (!data.empty()) std::memcpy(bytes, data.data(), data.size() * sizeof(float));
  if (napi_create_typedarray(env, napi_float32_array, data.size(), buffer, 0, &out) != napi_ok) return nullptr;
  return out;
}

void finalizeEngine(napi_env, void* data, void*) { delete static_cast<caramel::Engine*>(data); }

caramel::Engine* engineOf(napi_env env, napi_value v) {
  void* data = nullptr;
  if (napi_unwrap(env, v, &data) != napi_ok) return nullptr;
  return static_cast<caramel::Engine*>(data);
}

/** open({ model, vocoder, voices, config, memoryLimit?, cacheLimit? }): an engine, with its weights loaded */
napi_value Open(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  CHECK(napi_get_cb_info(env, info, &argc, args, nullptr, nullptr));
  if (argc < 1) return fail(env, "open: options expected");
  napi_value o = args[0];
  std::string model, vocoder, voices;
  if (!getString(env, o, "model", &model) || !getString(env, o, "vocoder", &vocoder) || !getString(env, o, "voices", &voices))
    return fail(env, "open: model, vocoder and voices paths expected");
  napi_value c;
  if (!getProp(env, o, "config", &c)) return fail(env, "open: config expected");
  caramel::Config cfg;
  if (!stackShape(env, c, "backbone", &cfg.backbone) || !stackShape(env, c, "encoder", &cfg.encoder) || !stackShape(env, c, "flow", &cfg.flow))
    return fail(env, "open: config's model shapes are missing");
  cfg.vocabSize = intOr(env, c, "vocabSize", 0);
  cfg.residualLayers = intOr(env, c, "residualLayers", 0);
  cfg.residualNoRope = intOr(env, c, "residualNoRope", 1) != 0;
  cfg.patchSize = intOr(env, c, "patchSize", 0);
  cfg.featDim = intOr(env, c, "featDim", 0);
  cfg.maxLength = intOr(env, c, "maxLength", 0);
  cfg.fsqScale = intOr(env, c, "fsqScale", 0);
  cfg.sampleRate = intOr(env, c, "sampleRate", 48000);
  cfg.maxPos = intOr(env, c, "maxPos", 0);
  cfg.ropeOrigMaxPos = intOr(env, c, "ropeOrigMaxPos", 0);
  double d;
  if (getDouble(env, c, "rmsEps", &d)) cfg.rmsEps = float(d);
  if (getDouble(env, c, "ropeTheta", &d)) cfg.ropeTheta = float(d);
  std::vector<double> nums;
  if (!getNumbers(env, c, "ropeShortFactor", &nums)) return fail(env, "open: ropeShortFactor expected");
  cfg.ropeShortFactor.assign(nums.begin(), nums.end());
  if (!getNumbers(env, c, "ropeLongFactor", &nums)) return fail(env, "open: ropeLongFactor expected");
  cfg.ropeLongFactor.assign(nums.begin(), nums.end());
  if (!getNumbers(env, c, "vocoderRates", &nums)) return fail(env, "open: vocoderRates expected");
  for (double r : nums) cfg.vocoderRates.push_back(int(r));
  if (!cfg.patchSize || !cfg.featDim || !cfg.maxLength || !cfg.fsqScale || !cfg.maxPos || !cfg.ropeOrigMaxPos)
    return fail(env, "open: config is incomplete");
  if (int(cfg.ropeShortFactor.size()) < cfg.backbone.headDim / 2) return fail(env, "open: rope factors too short");

  double memoryLimit = 0, cacheLimit = 0;
  getDouble(env, o, "memoryLimit", &memoryLimit);
  getDouble(env, o, "cacheLimit", &cacheLimit);
  caramel::Engine* engine = nullptr;
  try {
    if (!caramel::gpuAvailable()) return fail(env, "this Mac's GPU isn't available to Metal");
    if (memoryLimit > 0 || cacheLimit > 0) caramel::setLimits(size_t(memoryLimit), size_t(cacheLimit));
    engine = new caramel::Engine(model, vocoder, voices, cfg);
  } catch (const std::exception& e) {
    return fail(env, e.what());
  }
  napi_value obj;
  CHECK(napi_create_object(env, &obj));
  if (napi_wrap(env, obj, engine, finalizeEngine, nullptr, nullptr) != napi_ok) {
    delete engine;
    return throwLast(env);
  }
  return obj;
}

/** voices(engine): [{ name, vec }] */
napi_value Voices(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  CHECK(napi_get_cb_info(env, info, &argc, args, nullptr, nullptr));
  auto* engine = argc ? engineOf(env, args[0]) : nullptr;
  if (!engine) return fail(env, "voices: an open engine expected");
  napi_value out;
  CHECK(napi_create_array(env, &out));
  uint32_t i = 0;
  for (const auto& v : engine->voices()) {
    napi_value item, name;
    CHECK(napi_create_object(env, &item));
    CHECK(napi_create_string_utf8(env, v.name.c_str(), v.name.size(), &name));
    CHECK(napi_set_named_property(env, item, "name", name));
    napi_value vec = float32Array(env, v.vec);
    if (!vec) return throwLast(env);
    CHECK(napi_set_named_property(env, item, "vec", vec));
    CHECK(napi_set_element(env, out, i++, item));
  }
  return out;
}

/** generate(engine, { ids: Int32Array, voice, seed, steps, takes }): [{ audio, patches, stopped, patchesMs, decodeMs }] */
napi_value Generate(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  CHECK(napi_get_cb_info(env, info, &argc, args, nullptr, nullptr));
  auto* engine = argc >= 2 ? engineOf(env, args[0]) : nullptr;
  if (!engine) return fail(env, "generate: an open engine and options expected");
  napi_value o = args[1], idsValue;
  if (!getProp(env, o, "ids", &idsValue)) return fail(env, "generate: ids expected");
  bool isTyped = false;
  CHECK(napi_is_typedarray(env, idsValue, &isTyped));
  if (!isTyped) return fail(env, "generate: ids must be an Int32Array");
  napi_typedarray_type type;
  size_t length = 0;
  void* data = nullptr;
  CHECK(napi_get_typedarray_info(env, idsValue, &type, &length, &data, nullptr, nullptr));
  if (type != napi_int32_array) return fail(env, "generate: ids must be an Int32Array");
  std::vector<int32_t> ids(static_cast<int32_t*>(data), static_cast<int32_t*>(data) + length);
  std::string voice;
  if (!getString(env, o, "voice", &voice)) return fail(env, "generate: voice expected");
  double seed = 697;
  getDouble(env, o, "seed", &seed);
  int steps = intOr(env, o, "steps", 16), takes = intOr(env, o, "takes", 1);
  std::vector<caramel::Take> result;
  try {
    result = engine->generate(ids, voice, uint64_t(seed), steps, takes);
  } catch (const std::exception& e) {
    return fail(env, e.what());
  }
  napi_value out;
  CHECK(napi_create_array_with_length(env, result.size(), &out));
  for (uint32_t i = 0; i < result.size(); i++) {
    napi_value item, stopped;
    CHECK(napi_create_object(env, &item));
    napi_value audio = float32Array(env, result[i].audio), patches = float32Array(env, result[i].patches);
    if (!audio || !patches) return throwLast(env);
    CHECK(napi_set_named_property(env, item, "audio", audio));
    CHECK(napi_set_named_property(env, item, "patches", patches));
    CHECK(napi_get_boolean(env, result[i].stopped, &stopped));
    CHECK(napi_set_named_property(env, item, "stopped", stopped));
    napi_value patchesMs, decodeMs;
    CHECK(napi_create_double(env, result[i].patchesMs, &patchesMs));
    CHECK(napi_create_double(env, result[i].decodeMs, &decodeMs));
    CHECK(napi_set_named_property(env, item, "patchesMs", patchesMs));
    CHECK(napi_set_named_property(env, item, "decodeMs", decodeMs));
    CHECK(napi_set_element(env, out, i, item));
  }
  return out;
}

/** memory(): { active, peak, cache } in bytes; memory(true) resets the peak after reading it */
napi_value Memory(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  CHECK(napi_get_cb_info(env, info, &argc, args, nullptr, nullptr));
  auto m = caramel::memory();
  bool reset = false;
  if (argc >= 1) napi_get_value_bool(env, args[0], &reset);
  if (reset) caramel::resetPeak();
  napi_value out, a, p, c;
  CHECK(napi_create_object(env, &out));
  CHECK(napi_create_double(env, double(m.active), &a));
  CHECK(napi_create_double(env, double(m.peak), &p));
  CHECK(napi_create_double(env, double(m.cache), &c));
  CHECK(napi_set_named_property(env, out, "active", a));
  CHECK(napi_set_named_property(env, out, "peak", p));
  CHECK(napi_set_named_property(env, out, "cache", c));
  return out;
}

/** close(engine): frees its weights now rather than when JavaScript collects it */
napi_value Close(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  CHECK(napi_get_cb_info(env, info, &argc, args, nullptr, nullptr));
  void* data = nullptr;
  if (argc < 1 || napi_remove_wrap(env, args[0], &data) != napi_ok || !data) return fail(env, "close: an open engine expected");
  delete static_cast<caramel::Engine*>(data);
  caramel::clearCache();
  return nullptr;
}

napi_value ClearCache(napi_env env, napi_callback_info) {
  caramel::clearCache();
  return nullptr;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor props[] = {
      {"open", nullptr, Open, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"voices", nullptr, Voices, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"generate", nullptr, Generate, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"close", nullptr, Close, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"memory", nullptr, Memory, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"clearCache", nullptr, ClearCache, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
