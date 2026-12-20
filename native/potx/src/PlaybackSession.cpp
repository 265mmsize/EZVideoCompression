#include "PlaybackSession.hpp"
#include <stdexcept>
#include <cmath>

namespace potx {
PlaybackSession::PlaybackSession(std::string path) : worker_([this, path] { run(path); }) {}
PlaybackSession::~PlaybackSession() {
  cancel_ = true;
  changed_.notify_all();
  worker_.join();
}
void PlaybackSession::seek(double seconds) {
  if (!std::isfinite(seconds) || seconds < 0) throw std::runtime_error("Invalid seek position");
  std::lock_guard lock(mutex_);
  ++generation_;
  seek_ = seconds;
  queue_.clear();
  status_.eof = false;
  changed_.notify_all();
}
SessionStatus PlaybackSession::status() {
  std::lock_guard lock(mutex_);
  auto value = status_; value.buffered = queue_.size(); return value;
}
std::shared_ptr<VideoFrame> PlaybackSession::take(double position, bool preview) {
  std::lock_guard lock(mutex_);
  std::shared_ptr<VideoFrame> frame;
  while (!queue_.empty() && (preview || queue_.front()->pts <= position)) {
    frame = queue_.front(); queue_.pop_front();
    if (preview) break;
  }
  changed_.notify_all();
  return frame;
}
void PlaybackSession::run(const std::string& path) {
  try {
    VideoDecoder decoder(cancel_);
    decoder.open(path);
    { std::lock_guard lock(mutex_); status_.duration = decoder.duration(); status_.ready = true; }
    bool eof = false;
    double discardUntil = 0;
    for (;;) {
      uint64_t generation;
      std::optional<double> seek;
      {
        std::unique_lock lock(mutex_);
        changed_.wait(lock, [&] { return cancel_ || seek_.has_value() || (!eof && queue_.size() < 3); });
        if (cancel_) break;
        generation = generation_;
        seek = seek_; seek_.reset();
      }
      if (seek) { decoder.seek(*seek); discardUntil = *seek; eof = false; }
      auto frame = decoder.next();
      std::lock_guard lock(mutex_);
      if (cancel_) break;
      if (generation != generation_) continue; // Old seek/decode cannot publish stale frames or EOF.
      if (!frame) { eof = true; status_.eof = true; continue; }
      if (frame->pts + frame->duration <= discardUntil) continue;
      queue_.push_back(std::move(frame));
    }
  } catch (const std::exception& e) {
    std::lock_guard lock(mutex_);
    if (!cancel_) status_.error = e.what();
  }
}
}
