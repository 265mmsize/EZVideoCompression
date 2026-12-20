#include "D3D11Renderer.hpp"
#include "PlaybackSession.hpp"
#include "PlaybackClock.hpp"
#include "DiagnosticOutput.hpp"
#include <shellapi.h>
#include <commdlg.h>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <sstream>
#include <stdexcept>

namespace {
using namespace potx;
std::string utf8(const std::wstring& text) {
  const int size = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
  if (!size) throw std::runtime_error("Invalid Unicode input path");
  std::string result(size, 0);
  WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), result.data(), size, nullptr, nullptr);
  return result;
}
struct Options {
  std::wstring file, snapshot, report, stopFile, readyFile;
  bool warp = false, exitOnEof = false;
  int frames = 0;
};
Options parse() {
  int count;
  wchar_t** args = CommandLineToArgvW(GetCommandLineW(), &count);
  if (!args) throw std::runtime_error("Read command line failed");
  Options result;
  try {
    for (int i = 1; i < count; ++i) {
      const std::wstring arg = args[i];
      if (arg == L"--warp") result.warp = true;
      else if (arg == L"--exit-on-eof") result.exitOnEof = true;
      else if (arg == L"--snapshot" || arg == L"--report" || arg == L"--frames" || arg == L"--stop-file" || arg == L"--ready-file") {
        if (++i >= count) throw std::runtime_error("Missing option value");
        if (arg == L"--snapshot") result.snapshot = args[i];
        else if (arg == L"--report") result.report = args[i];
        else if (arg == L"--stop-file") result.stopFile = args[i];
        else if (arg == L"--ready-file") result.readyFile = args[i];
        else { result.frames = std::stoi(args[i]); if (result.frames < 1) throw std::runtime_error("Invalid frame limit"); }
      } else if (arg.starts_with(L"--")) throw std::runtime_error("Unknown command line option");
      else if (result.file.empty()) result.file = arg;
      else throw std::runtime_error("Only one local file is supported");
    }
  } catch (...) { LocalFree(args); throw; }
  LocalFree(args);
  return result;
}
class PlayerWindow {
 public:
  explicit PlayerWindow(Options options) : options_(std::move(options)) {}
  int run(HINSTANCE instance) {
    WNDCLASSW wc{};
    wc.lpfnWndProc = procedure; wc.hInstance = instance;
    wc.lpszClassName = L"PotX.Native.Player";
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    RegisterClassW(&wc);
    window_ = CreateWindowExW(0, wc.lpszClassName, L"Pot-X | opening | SILENT CPU decode MVP",
        WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT, 960, 600, nullptr, nullptr, instance, this);
    if (!window_) throw std::runtime_error("Create player window failed");
    renderer_.open(window_, options_.warp);
    session_ = std::make_unique<PlaybackSession>(utf8(std::filesystem::absolute(options_.file).wstring()));
    ShowWindow(window_, SW_SHOW);
    SetTimer(window_, 1, 8, nullptr);
    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) { TranslateMessage(&message); DispatchMessageW(&message); }
    session_.reset(); // Cancel/join decoder before renderer/window owner is destroyed.
    if (!options_.report.empty()) {
      std::ostringstream report;
      report << "result=" << (error_.empty() ? "ok" : "error") << "\nframes=" << presented_
          << "\nposition=" << (current_ ? current_->pts : 0) << "\nwarp=" << renderer_.warp()
          << "\nerror=" << error_ << '\n';
      writeNewFile(options_.report, report.str());
    }
    return error_.empty() ? 0 : 1;
  }
 private:
  Options options_;
  HWND window_ = nullptr;
  D3D11Renderer renderer_;
  std::unique_ptr<PlaybackSession> session_;
  PlaybackClock clock_;
  std::shared_ptr<VideoFrame> current_;
  bool playing_ = true, waiting_ = true, dirty_ = true;
  double target_ = 0;
  int presented_ = 0;
  std::string error_;
  PlaybackClock::Time lastTitle_{};
  PlaybackClock::Time lastControl_{};

  void seek(double seconds) {
    const auto status = session_->status();
    // Unknown-duration inputs are playable but not seekable through this MVP UI.
    if (!status.ready || status.duration <= 0) return;
    target_ = std::clamp(seconds, 0.0, std::max(0.0, status.duration - 0.001));
    clock_.pause(true, std::chrono::steady_clock::now());
    clock_.seek(target_, std::chrono::steady_clock::now());
    session_->seek(target_);
    current_.reset(); waiting_ = true; dirty_ = true;
  }
  void key(WPARAM key) {
    if (!session_) return;
    const auto now = std::chrono::steady_clock::now();
    if (key == VK_SPACE) {
      const auto status = session_->status();
      if (!playing_ && status.eof && status.buffered == 0 &&
          (!current_ || clock_.position(now) >= current_->pts + current_->duration)) seek(0);
      playing_ = !playing_;
      clock_.pause(!playing_ || waiting_, now);
    } else if (key == VK_LEFT || key == VK_RIGHT) seek(clock_.position(now) + (key == VK_LEFT ? -5 : 5));
    else if (key == VK_HOME) seek(0);
    else if (key == VK_OEM_PLUS || key == VK_ADD) clock_.rate(std::min(4.0, clock_.rate() + 0.25), now);
    else if (key == VK_OEM_MINUS || key == VK_SUBTRACT) clock_.rate(std::max(0.25, clock_.rate() - 0.25), now);
    else if (key == VK_ESCAPE) DestroyWindow(window_);
  }
  void tick() {
    if (!session_) return;
    const auto status = session_->status();
    if (!status.error.empty()) throw std::runtime_error(status.error);
    const auto now = std::chrono::steady_clock::now();
    if (!options_.stopFile.empty() && now - lastControl_ > std::chrono::milliseconds(100)) {
      lastControl_ = now;
      if (std::filesystem::exists(std::filesystem::path(options_.stopFile))) { DestroyWindow(window_); return; }
    }
    auto frame = session_->take(clock_.position(now), waiting_);
    if (frame) {
      if (waiting_) {
        clock_.seek(std::max(target_, frame->pts), now);
        clock_.pause(!playing_, now); waiting_ = false;
      }
      current_ = std::move(frame); dirty_ = true; ++presented_;
    }
    if (dirty_) {
      renderer_.draw(current_.get(), current_ ? options_.snapshot : L""); dirty_ = false;
      if (current_) options_.snapshot.clear();
      if (current_ && !options_.readyFile.empty()) { writeNewFile(options_.readyFile, "ready\n"); options_.readyFile.clear(); }
    }
    if (options_.frames && presented_ >= options_.frames) { DestroyWindow(window_); return; }
    if (status.eof && session_->status().buffered == 0 && current_ && clock_.position(now) >= current_->pts + current_->duration) {
      clock_.seek(current_->pts + current_->duration, now); clock_.pause(true, now); playing_ = false;
      if (options_.exitOnEof) { DestroyWindow(window_); return; }
    } else if (status.eof && !current_ && waiting_) {
      if (presented_ == 0) throw std::runtime_error("No decodable video frames");
      waiting_ = false; playing_ = false;
      if (options_.exitOnEof) { DestroyWindow(window_); return; }
    }
    if (now - lastTitle_ > std::chrono::milliseconds(200)) {
      std::wostringstream title;
      title << L"Pot-X | SILENT CPU decode / D3D11" << (renderer_.warp() ? L" WARP" : L"")
          << L" | " << (waiting_ ? L"loading" : playing_ ? L"playing" : L"paused/end") << L" | "
          << std::fixed << std::setprecision(2) << clock_.position(now) << L" / " << status.duration
          << L" s | " << clock_.rate() << L"x | Space:pause  Left/Right:seek  Home:start  +/-:speed";
      SetWindowTextW(window_, title.str().c_str()); lastTitle_ = now;
    }
  }
  static LRESULT CALLBACK procedure(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
    PlayerWindow* self = reinterpret_cast<PlayerWindow*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
    if (msg == WM_NCCREATE) {
      self = static_cast<PlayerWindow*>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams);
      SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
    }
    if (self) {
      try {
        switch (msg) {
          case WM_TIMER: self->tick(); return 0;
          case WM_KEYDOWN: if (!(l & (1LL << 30))) self->key(w); return 0;
          case WM_SIZE: case WM_DISPLAYCHANGE: self->dirty_ = true; return 0;
          case WM_DPICHANGED: {
            const auto* r = reinterpret_cast<RECT*>(l);
            SetWindowPos(hwnd, nullptr, r->left, r->top, r->right-r->left, r->bottom-r->top, SWP_NOZORDER | SWP_NOACTIVATE);
            self->dirty_ = true; return 0;
          }
          case WM_PAINT: { PAINTSTRUCT ps{}; BeginPaint(hwnd, &ps); EndPaint(hwnd, &ps); self->dirty_ = true; return 0; }
          case WM_ERASEBKGND: return 1;
          case WM_DESTROY: KillTimer(hwnd, 1); PostQuitMessage(0); return 0;
        }
      } catch (const std::exception& e) {
        self->error_ = e.what();
        if (!self->options_.exitOnEof && !self->options_.frames) MessageBoxA(hwnd, e.what(), "Pot-X playback error", MB_OK | MB_ICONERROR);
        DestroyWindow(hwnd); return 0;
      }
    }
    return DefWindowProcW(hwnd, msg, w, l);
  }
};
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int) {
  Options options;
  try {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    options = parse();
    if (options.file.empty()) {
      wchar_t path[32768]{};
      OPENFILENAMEW dialog{}; dialog.lStructSize = sizeof(dialog);
      dialog.lpstrFilter = L"Local video\0*.mp4;*.mkv;*.avi;*.ts;*.mov;*.webm\0All files\0*.*\0";
      dialog.lpstrFile = path; dialog.nMaxFile = 32768;
      dialog.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;
      if (!GetOpenFileNameW(&dialog)) return 0;
      options.file = path;
    }
    if (!std::filesystem::is_regular_file(std::filesystem::path(options.file))) throw std::runtime_error("Input must be an existing regular local file");
    // Diagnostics must not overwrite source media.
    for (const auto& dest : {options.snapshot, options.report}) {
      if (!dest.empty() && std::filesystem::exists(std::filesystem::path(dest))) throw std::runtime_error("Diagnostic output already exists; choose a new path");
    }
    PlayerWindow player(options);
    return player.run(instance);
  } catch (const std::exception& e) {
    if (!options.exitOnEof && !options.frames) MessageBoxA(nullptr, e.what(), "Pot-X startup error", MB_OK | MB_ICONERROR);
    if (!options.report.empty()) {
      try { writeNewFile(options.report, std::string("result=error\nerror=") + e.what() + "\n"); }
      catch (...) {} // Preserve an existing file; diagnostics must never overwrite it.
    }
    return 1;
  }
}
