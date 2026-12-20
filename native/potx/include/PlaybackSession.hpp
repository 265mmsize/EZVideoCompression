#pragma once
#include "VideoDecoder.hpp"
#include <condition_variable>
#include <deque>
#include <mutex>
#include <optional>
#include <thread>

namespace potx {
struct SessionStatus { bool ready = false; bool eof = false; double duration = 0; std::string error; size_t buffered = 0; };
class PlaybackSession {
 public:
  explicit PlaybackSession(std::string path);
  ~PlaybackSession();
  PlaybackSession(const PlaybackSession&) = delete;
  PlaybackSession& operator=(const PlaybackSession&) = delete;
  void seek(double seconds);
  SessionStatus status();
  std::shared_ptr<VideoFrame> take(double position, bool preview);
 private:
  void run(const std::string& path);
  std::atomic<bool> cancel_{false};
  std::mutex mutex_;
  std::condition_variable changed_;
  std::deque<std::shared_ptr<VideoFrame>> queue_;
  std::optional<double> seek_;
  uint64_t generation_ = 0;
  SessionStatus status_;
  // Last member: all state is initialized before worker starts, joined before state dies.
  std::thread worker_;
};
}
