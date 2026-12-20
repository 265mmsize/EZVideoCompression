#include "VideoDecoder.hpp"
#include <cmath>
#include <stdexcept>
#include <limits>
extern "C" {
#include <libavformat/avformat.h>
#include <libavcodec/avcodec.h>
#include <libavutil/display.h>
#include <libavutil/pixdesc.h>
#include <libswscale/swscale.h>
}

namespace potx {
namespace {
void check(int result, const char* operation) {
  if (result >= 0) return;
  char message[AV_ERROR_MAX_STRING_SIZE]{};
  av_strerror(result, message, sizeof(message));
  throw std::runtime_error(std::string(operation) + ": " + message);
}
void validateColor(AVColorTransferCharacteristic trc, AVColorSpace space) {
  if (trc == AVCOL_TRC_SMPTE2084 || trc == AVCOL_TRC_ARIB_STD_B67 ||
      space == AVCOL_SPC_BT2020_NCL || space == AVCOL_SPC_BT2020_CL) {
    throw std::runtime_error("HDR/BT.2020 is not supported by this SDR MVP (no silent tone mapping).");
  }
}
}

VideoDecoder::VideoDecoder(std::atomic<bool>& cancel) : cancel_(cancel) {}
VideoDecoder::~VideoDecoder() {
  sws_freeContext(scaler_);
  av_frame_free(&frame_);
  av_packet_free(&packet_);
  avcodec_free_context(&codec_);
  avformat_close_input(&format_);
}
void VideoDecoder::deadline() { deadline_ = std::chrono::steady_clock::now() + std::chrono::seconds(10); }
int VideoDecoder::interrupt(void* opaque) {
  auto& self = *static_cast<VideoDecoder*>(opaque);
  return self.cancel_.load() || std::chrono::steady_clock::now() >= self.deadline_;
}
void VideoDecoder::open(const std::string& localPath) {
  if (format_) throw std::runtime_error("Decoder already open");
  format_ = avformat_alloc_context();
  if (!format_) throw std::bad_alloc();
  format_->interrupt_callback = {interrupt, this};
  deadline();
  AVDictionary* options = nullptr;
  av_dict_set(&options, "protocol_whitelist", "file", 0);
  av_dict_set(&options, "probesize", "10000000", 0);
  av_dict_set(&options, "analyzeduration", "5000000", 0);
  const int result = avformat_open_input(&format_, localPath.c_str(), nullptr, &options);
  av_dict_free(&options);
  check(result, "Open local video");
  deadline();
  check(avformat_find_stream_info(format_, nullptr), "Read stream information");
  // No network initialization: MVP accepts regular local files and file protocol only.
  const AVCodec* decoder = nullptr;
  stream_ = av_find_best_stream(format_, AVMEDIA_TYPE_VIDEO, -1, -1, &decoder, 0);
  check(stream_, "Find video stream");
  AVStream* stream = format_->streams[stream_];
  validateColor(stream->codecpar->color_trc, stream->codecpar->color_space);
  const AVPacketSideData* display = av_packet_side_data_get(stream->codecpar->coded_side_data,
      stream->codecpar->nb_coded_side_data, AV_PKT_DATA_DISPLAYMATRIX);
  // Rotated/reflected display matrices need their own rendering path; don't display incorrectly.
  if (display) {
    if (display->size < 9 * sizeof(int32_t)) throw std::runtime_error("Invalid display matrix");
    const auto* m = reinterpret_cast<const int32_t*>(display->data);
    if (m[0] != 65536 || m[1] != 0 || m[3] != 0 || m[4] != 65536)
      throw std::runtime_error("Display rotation/reflection is not supported by this MVP.");
  }
  codec_ = avcodec_alloc_context3(decoder);
  if (!codec_) throw std::bad_alloc();
  check(avcodec_parameters_to_context(codec_, stream->codecpar), "Copy codec parameters");
  codec_->pkt_timebase = stream->time_base;
  codec_->thread_count = 2;
  codec_->max_pixels = 16777216;
  check(avcodec_open2(codec_, decoder, nullptr), "Open software video decoder");
  packet_ = av_packet_alloc();
  frame_ = av_frame_alloc();
  if (!packet_ || !frame_) throw std::bad_alloc();
  if (stream->start_time != AV_NOPTS_VALUE) origin_ = stream->start_time * av_q2d(stream->time_base);
  else if (format_->start_time != AV_NOPTS_VALUE) origin_ = static_cast<double>(format_->start_time) / AV_TIME_BASE;
  if (stream->duration != AV_NOPTS_VALUE) duration_ = stream->duration * av_q2d(stream->time_base);
  else if (format_->duration != AV_NOPTS_VALUE) duration_ = static_cast<double>(format_->duration) / AV_TIME_BASE;
  const AVRational fps = av_guess_frame_rate(format_, stream, nullptr);
  if (fps.num > 0 && fps.den > 0) step_ = av_q2d(av_inv_q(fps));
}

std::shared_ptr<VideoFrame> VideoDecoder::next() {
  for (;;) {
    if (cancel_) return nullptr;
    av_frame_unref(frame_);
    int result = avcodec_receive_frame(codec_, frame_);
    if (result >= 0) return convert();
    if (result == AVERROR_EOF) return nullptr;
    if (result != AVERROR(EAGAIN)) check(result, "Receive decoded frame");
    if (draining_) throw std::runtime_error("Decoder requested input after EOF drain");
    if (!packetPending_) {
      for (;;) {
        deadline();
        result = av_read_frame(format_, packet_);
        if (result == AVERROR_EOF) {
          check(avcodec_send_packet(codec_, nullptr), "Drain decoder");
          draining_ = true;
          break;
        }
        check(result, "Read media packet");
        if (packet_->stream_index == stream_) { packetPending_ = true; break; }
        av_packet_unref(packet_);
        if (cancel_) return nullptr;
      }
    }
    if (packetPending_) {
      result = avcodec_send_packet(codec_, packet_);
      // A receive EAGAIN followed by send EAGAIN violates the FFmpeg state contract.
      if (result == AVERROR(EAGAIN)) throw std::runtime_error("Decoder made no progress (send/receive EAGAIN)");
      av_packet_unref(packet_);
      packetPending_ = false;
      check(result, "Send video packet");
    }
  }
}

void VideoDecoder::seek(double seconds) {
  if (!std::isfinite(seconds) || seconds < 0) throw std::runtime_error("Invalid seek time");
  const double absolute = (seconds + origin_) / av_q2d(format_->streams[stream_]->time_base);
  if (absolute > static_cast<double>(std::numeric_limits<int64_t>::max())) throw std::runtime_error("Seek time overflow");
  deadline();
  check(av_seek_frame(format_, stream_, static_cast<int64_t>(absolute), AVSEEK_FLAG_BACKWARD), "Seek video");
  avcodec_flush_buffers(codec_);
  av_packet_unref(packet_);
  av_frame_unref(frame_);
  draining_ = false;
  packetPending_ = false;
  nextPts_ = seconds;
}

void VideoDecoder::validateFrame() const {
  if (frame_->width <= 0 || frame_->height <= 0 || frame_->width > 8192 || frame_->height > 8192 ||
      static_cast<int64_t>(frame_->width) * frame_->height > 16777216)
    throw std::runtime_error("Frame dimensions exceed MVP limit (16 megapixels / 8192 per side)");
  const AVPixFmtDescriptor* desc = av_pix_fmt_desc_get(static_cast<AVPixelFormat>(frame_->format));
  if (!desc || (desc->flags & AV_PIX_FMT_FLAG_HWACCEL)) throw std::runtime_error("Unsupported software pixel format");
  for (int i = 0; i < desc->nb_components; ++i)
    if (desc->comp[i].depth > 8) throw std::runtime_error("10/12/16-bit video is not supported by this 8-bit MVP.");
  validateColor(frame_->color_trc, frame_->colorspace);
  if (frame_->flags & AV_FRAME_FLAG_INTERLACED) throw std::runtime_error("Interlaced video needs a deinterlacing stage (not enabled in MVP).");
}

std::shared_ptr<VideoFrame> VideoDecoder::convert() {
  validateFrame();
  scaler_ = sws_getCachedContext(scaler_, frame_->width, frame_->height,
      static_cast<AVPixelFormat>(frame_->format), frame_->width, frame_->height,
      AV_PIX_FMT_BGRA, SWS_BILINEAR, nullptr, nullptr, nullptr);
  if (!scaler_) throw std::runtime_error("Create SDR color converter failed");
  int space;
  switch (frame_->colorspace) {
    case AVCOL_SPC_BT709: space = SWS_CS_ITU709; break;
    case AVCOL_SPC_FCC: space = SWS_CS_FCC; break;
    case AVCOL_SPC_SMPTE240M: space = SWS_CS_SMPTE240M; break;
    case AVCOL_SPC_UNSPECIFIED:
      space = frame_->height >= 720 ? SWS_CS_ITU709 : SWS_CS_ITU601; break;
    case AVCOL_SPC_RGB: case AVCOL_SPC_BT470BG: case AVCOL_SPC_SMPTE170M:
      space = SWS_CS_ITU601; break;
    default: throw std::runtime_error("Unsupported SDR color matrix");
  }
  const auto* desc = av_pix_fmt_desc_get(static_cast<AVPixelFormat>(frame_->format));
  const int fullRange = frame_->color_range == AVCOL_RANGE_JPEG || (desc->flags & AV_PIX_FMT_FLAG_RGB);
  check(sws_setColorspaceDetails(scaler_, sws_getCoefficients(space), fullRange,
      sws_getCoefficients(space), 1, 0, 1 << 16, 1 << 16), "Set color matrix/range");
  auto out = std::make_shared<VideoFrame>();
  out->width = frame_->width;
  out->height = frame_->height;
  out->bgra.resize(static_cast<size_t>(out->width) * out->height * 4);
  uint8_t* dest[] = {out->bgra.data(), nullptr, nullptr, nullptr};
  int strides[] = {out->width * 4, 0, 0, 0};
  check(sws_scale(scaler_, frame_->data, frame_->linesize, 0, frame_->height, dest, strides), "Convert frame");
  const AVRational timeBase = format_->streams[stream_]->time_base;
  out->pts = frame_->best_effort_timestamp == AV_NOPTS_VALUE ? nextPts_ : frame_->best_effort_timestamp * av_q2d(timeBase) - origin_;
  out->duration = frame_->duration > 0 ? frame_->duration * av_q2d(timeBase) : step_;
  nextPts_ = out->pts + out->duration;
  const AVRational sar = av_guess_sample_aspect_ratio(format_, format_->streams[stream_], frame_);
  out->aspect = static_cast<double>(out->width) / out->height * (sar.num > 0 && sar.den > 0 ? av_q2d(sar) : 1.0);
  return out;
}
}
