#pragma once
#include <algorithm>
#include <chrono>
#include <cmath>

namespace potx {
// UI-thread only. An injectable time point keeps timing regression tests deterministic.
class PlaybackClock {
 public:
  using Time = std::chrono::steady_clock::time_point;
  double position(Time now) const {
    return anchor_ + (paused_ ? 0.0 : std::chrono::duration<double>(now - epoch_).count() * rate_);
  }
  void seek(double seconds, Time now) {
    anchor_ = std::max(0.0, seconds);
    epoch_ = now;
  }
  void pause(bool value, Time now) {
    seek(position(now), now);
    paused_ = value;
  }
  void rate(double value, Time now) {
    if (!std::isfinite(value) || value < 0.25 || value > 4.0) return;
    seek(position(now), now);
    rate_ = value;
  }
  bool paused() const { return paused_; }
  double rate() const { return rate_; }
 private:
  double anchor_ = 0.0;
  double rate_ = 1.0;
  bool paused_ = true;
  Time epoch_{};
};
}
