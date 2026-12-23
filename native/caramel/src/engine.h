// Caramel-2's acoustic model and vocoder on MLX: a port of caramel.py's CaramelAcousticModel, CaramelVocoder and the
// take loop of CaramelEngine (Caramel-2 by Cloudy, Apache-2.0). Text comes in as token ids and leaves as 48 kHz
// takes; picking a take and mastering it happen in the app (apps/desktop/src/main/core/services/caramel).
#pragma once

#include <cstdint>
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

#include "mlx/mlx.h"

namespace caramel {

namespace mx = mlx::core;

struct StackShape {
  int hidden = 0, intermediate = 0, layers = 0, heads = 0, kvHeads = 0, headDim = 0;
};

/** config.json, as the app read it */
struct Config {
  StackShape backbone, encoder, flow;
  int vocabSize = 0, residualLayers = 0, patchSize = 0, featDim = 0, maxLength = 0, fsqScale = 0, sampleRate = 48000;
  bool residualNoRope = true;
  float rmsEps = 1e-5f, ropeTheta = 10000.f;
  int maxPos = 0, ropeOrigMaxPos = 0;
  std::vector<float> ropeShortFactor, ropeLongFactor;
  std::vector<int> vocoderRates;
};

struct Take {
  /** 48 kHz mono, not mastered */
  std::vector<float> audio;
  /** the take's latent patches, rows of featDim */
  std::vector<float> patches;
  /** it ended on the model's own stop, not the length cap */
  bool stopped = false;
  /** how long the patches took (all takes together) and this take's vocoder, in ms */
  double patchesMs = 0, decodeMs = 0;
};

struct VoiceInfo {
  std::string name;
  std::vector<float> vec;
};

class Engine {
 public:
  Engine(const std::string& model, const std::string& vocoder, const std::string& voices, const Config& cfg);
  ~Engine();

  /** `ids`: the prompt's tokens ending with the audio start token. One take per seed from `seed` up, at most four. */
  std::vector<Take> generate(const std::vector<int32_t>& ids, const std::string& voice, uint64_t seed, int steps, int takes);

  const std::vector<VoiceInfo>& voices() const;

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

/** MLX's memory in bytes: in use, the most since the last reset, and kept for reuse */
struct Memory { size_t active, peak, cache; };
Memory memory();
void resetPeak();
void clearCache();
void setLimits(size_t memoryLimit, size_t cacheLimit);
bool gpuAvailable();

}  // namespace caramel
