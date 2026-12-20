#include "VideoDecoder.hpp"
#include "PlaybackClock.hpp"
#include "PlaybackSession.hpp"
#include <windows.h>
#include <cmath>
#include <iostream>
#include <stdexcept>

using namespace potx;
namespace {
void require(bool value, const char* message) { if (!value) throw std::runtime_error(message); }
std::string utf8(const wchar_t* value) {
  const int size = WideCharToMultiByte(CP_UTF8, 0, value, -1, nullptr, 0, nullptr, nullptr);
  std::string text(size, 0);
  WideCharToMultiByte(CP_UTF8, 0, value, -1, text.data(), size, nullptr, nullptr);
  text.pop_back(); return text;
}
void timing() {
  PlaybackClock clock;
  const PlaybackClock::Time zero{};
  auto at = [&](int ms) { return zero + std::chrono::milliseconds(ms); };
  clock.pause(false, zero);
  require(std::abs(clock.position(at(1500)) - 1.5) < 1e-9, "normal playback clock");
  clock.pause(true, at(1500));
  require(clock.position(at(5000)) == 1.5, "pause must freeze position");
  clock.rate(2, at(5000)); clock.pause(false, at(5000));
  require(clock.position(at(6000)) == 3.5, "rate must preserve position");
  clock.seek(36000.25, at(6000));
  require(clock.position(at(6500)) == 36001.25, "long timestamp precision");
  clock.rate(-1, at(6500));
  require(clock.rate() == 2, "invalid speed must not corrupt clock");
}
void decode(const std::string& path) {
  std::atomic<bool> cancel{false};
  VideoDecoder decoder(cancel);
  decoder.open(path);
  int count = 0; double previous = -1;
  while (auto frame = decoder.next()) {
    require(frame->width == 320 && frame->height == 180, "decoded geometry");
    require(frame->pts >= previous, "presentation order / B-frame timestamp");
    previous = frame->pts; ++count;
  }
  require(count == 60, "EOF drain must retain all 60 B-frames");
  require(decoder.next() == nullptr, "repeated EOF must be safe");
  decoder.seek(0);
  auto first = decoder.next();
  require(first && std::abs(first->pts) < 0.001, "non-zero start must normalize / seek after EOF");
  for (int i = 0; i < 20; ++i) {
    decoder.seek(0.7);
    auto frame = decoder.next();
    while (frame && frame->pts + frame->duration <= 0.7) frame = decoder.next();
    require(frame && frame->pts < 0.75 && frame->pts + frame->duration > 0.7, "accurate seek after backward keyframe");
  }
}
void rgb(const std::string& path) {
  std::atomic<bool> cancel{false};
  VideoDecoder decoder(cancel); decoder.open(path);
  auto frame = decoder.next(); require(frame != nullptr, "RGB frame exists");
  const size_t offset = (static_cast<size_t>(frame->height / 2) * frame->width + frame->width / 2) * 4;
  require(frame->bgra[offset] < 5 && frame->bgra[offset+1] < 5 && frame->bgra[offset+2] > 245, "RGB24 red must not swap R/B");
}
void rejects(const std::string& path, const std::string& reason) {
  bool failed = false;
  try {
    std::atomic<bool> cancel{false};
    VideoDecoder decoder(cancel); decoder.open(path); decoder.next();
  } catch (const std::exception& e) {
    failed = std::string(e.what()).find(reason) != std::string::npos;
  }
  require(failed, "unsupported/corrupt input must fail with expected reason");
}
void session(const std::string& path) {
  const auto start = std::chrono::steady_clock::now();
  {
    PlaybackSession player(path);
    for (int i = 0; i < 100; ++i) player.seek(i % 2 ? 0.7 : 0.1);
    std::shared_ptr<VideoFrame> frame;
    while (!(frame = player.take(0.7, true))) {
      const auto status = player.status(); require(status.error.empty(), "session decode error");
      require(std::chrono::steady_clock::now() - start < std::chrono::seconds(5), "session seek timeout");
      std::this_thread::sleep_for(std::chrono::milliseconds(5));
    }
    require(frame->pts + frame->duration > 0.7 && frame->pts < 0.75, "old seek generation must not leak frames");
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
    require(player.status().buffered <= 3, "decode queue must be bounded");
    // Destructor must interrupt a worker waiting on a full queue.
  }
  require(std::chrono::steady_clock::now() - start < std::chrono::seconds(6), "stop/join hung");
}
}
int wmain(int argc, wchar_t** argv) {
  try {
    require(argc == 8, "Usage: PotXTests normal offset rgb corrupt hdr interlaced rotated");
    timing(); std::cout << "PASS clock pause/rate/long timestamps\n";
    decode(utf8(argv[1])); std::cout << "PASS B-frame EOF drain + repeated seek\n";
    decode(utf8(argv[2])); std::cout << "PASS non-zero start normalization\n";
    rgb(utf8(argv[3])); std::cout << "PASS RGB24 color/stride\n";
    rejects(utf8(argv[4]), "Open local video"); std::cout << "PASS corrupt input\n";
    rejects(utf8(argv[5]), "HDR"); std::cout << "PASS explicit HDR rejection\n";
    rejects(utf8(argv[6]), "Interlaced"); std::cout << "PASS explicit interlace rejection\n";
    rejects(utf8(argv[7]), "rotation"); std::cout << "PASS explicit rotation rejection\n";
    session(utf8(argv[1])); std::cout << "PASS seek generations/queue bound/stop\n";
    return 0;
  } catch (const std::exception& e) { std::cerr << "FAIL " << e.what() << '\n'; return 1; }
}
