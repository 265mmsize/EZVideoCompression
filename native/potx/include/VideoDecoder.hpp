#pragma once
#include <atomic>
#include <chrono>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

struct AVFormatContext;
struct AVCodecContext;
struct AVPacket;
struct AVFrame;
struct SwsContext;

namespace potx {
struct VideoFrame {
  int width = 0;
  int height = 0;
  double pts = 0;
  double duration = 0;
  double aspect = 1;
  std::vector<uint8_t> bgra;
};

// Created, used and destroyed on one decode thread. Only cancel is shared.
class VideoDecoder {
 public:
  explicit VideoDecoder(std::atomic<bool>& cancel);
  ~VideoDecoder();
  VideoDecoder(const VideoDecoder&) = delete;
  VideoDecoder& operator=(const VideoDecoder&) = delete;
  void open(const std::string& localPath);
  std::shared_ptr<VideoFrame> next(); // nullptr only for clean decoder EOF
  void seek(double seconds);
  double duration() const { return duration_; }
 private:
  static int interrupt(void* opaque);
  void deadline();
  void validateFrame() const;
  std::shared_ptr<VideoFrame> convert();
  std::atomic<bool>& cancel_;
  std::chrono::steady_clock::time_point deadline_{};
  AVFormatContext* format_ = nullptr;
  AVCodecContext* codec_ = nullptr;
  AVPacket* packet_ = nullptr;
  AVFrame* frame_ = nullptr;
  SwsContext* scaler_ = nullptr;
  int stream_ = -1;
  bool draining_ = false;
  bool packetPending_ = false;
  double duration_ = 0;
  double origin_ = 0;
  double step_ = 1.0 / 30.0;
  double nextPts_ = 0;
};
}
