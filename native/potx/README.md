# Pot-X native player — Phase 1A

Windows x64 / C++20 / FFmpeg libraries / D3D11. This **silent** video prototype runs standalone or through VideoSlim Desktop 1.21.0: select a library video and click **Pot-X로 재생 (무음)**. The Windows installer includes the player and its DLLs. It opens a separate window; it is not embedded inside the React page.

## Build and run

```powershell
# Downloads pinned SHA-256-checked compiler and LGPL FFmpeg SDK into ignored scratchpad/.
# Requires curl.exe and either 7z.exe or the existing npm dependencies (npm ci).
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-native.ps1 -Fetch
& './out/native/PotXPlayer.exe' 'C:\media\video.mp4'
# Native regression suite (generates synthetic input files):
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/test-native.ps1
```

With no input argument a local file dialog opens. Space pauses/resumes; Left/Right seek 5 seconds; Home seeks to the beginning; +/- change video speed between 0.25x and 4x; Escape closes. After EOF, Space restarts. A paused seek displays a preview and stays paused. Unknown-duration inputs do not expose seeking.

`--warp` forces the D3D11 software rasterizer. `--exit-on-eof` closes on completion. `--frames N` exits after N presented frames. `--snapshot new-file.ppm` saves the first displayed backbuffer for diagnostics; `--report new-file.txt` writes final status. Existing diagnostic files are rejected. These diagnostics are for verification, not the final capture feature.

An optional CMake project is included (`-DFFMPEG_ROOT=<shared SDK>`). The tested build path is `scripts/build-native.ps1` with w64devkit; other compilers require separate verification. Output and dependency binaries are ignored by Git. Rebuild after source changes; Electron installers before 1.21.0 do not contain this module. `npm run pack:win` builds the module before packaging.

## Architecture and limits

- `VideoDecoder`: owns FFmpeg format/codec/packet/frame/scaler resources on the decode thread. File-only protocol access, interrupt callback, 10-second I/O deadlines, send/receive decoding and EOF drain. Seeks flush decoder state.
- `PlaybackSession`: worker + bounded queue (3 BGRA frames). Seek generation numbers discard obsolete results. Shutdown cancels I/O, wakes waits, and joins before resource destruction.
- `PlaybackClock`: monotonic clock with PTS scheduling, pause, seek, and video-only speed. First frame establishes the clock after loading. No audio clock yet.
- `D3D11Renderer`: CPU swscale color conversion to BGRA → texture upload → D3D11 shader/swap chain. Aspect-ratio-preserving letterbox, resize, per-monitor DPI, dynamic texture dimensions, optional WARP fallback. This is **not D3D11VA decoding or GPU YUV conversion**.
- `PlayerWindow`: Win32 message loop, keyboard controls, errors and diagnostics. D3D resources stay on the UI thread.

First target: local progressive 8-bit SDR video. HDR/BT.2020, >8-bit input, interlaced frames, and non-identity rotation/reflection are rejected explicitly rather than silently displayed incorrectly. Frame limits: 8192 per dimension, 16 megapixels. Unspecified YUV color matrix defaults to BT.709 at height >=720, BT.601 otherwise; this is a heuristic, not recovered source metadata.

Not implemented: audio/volume/WASAPI, D3D11VA/DXVA2, GPU YUV conversion, device-loss recovery, HDR output/tone mapping, subtitles, network streaming, embedded video surfaces, remote pause/seek controls, Qt, AI, ARM64, and non-Windows backends. The interfaces can be extended; cross-platform execution is not claimed.

## Electron integration (1.21.0)

The renderer sends a library item ID over validated IPC; the main process resolves the file and launches only the bundled executable with an argument array (`shell: false`). One managed native window can run at a time. Launching pauses HTML video playback. Default preview playback remains available.

The private `--ready-file` reports the first rendered frame, `--report` reports final errors, and `--stop-file` is checked every 100ms for graceful shutdown. These files live in a unique application temporary directory and are removed after process exit. The main process owns the child, requests stop on application exit, and force terminates it after 3 seconds if graceful stop fails. Managed playback closes at EOF. Pause/seek/speed controls remain on the native window's keyboard.

The 10-second interrupt callback bounds FFmpeg operations that check it; it cannot guarantee cancellation of every OS/driver/decoder stall. Driver loss currently returns an error and requires restarting the player.

## Regression verification

Run `scripts/test-native.ps1` after building. It creates synthetic media with the existing FFmpeg executable, tests real decoding/EOF/B-frames/seeks/non-zero start/RGB24/unsupported input, checks bounded queues and shutdown, launches D3D11 and WARP smoke tests, compares the red rendered center pixel, and checks source hashes. No real GPU decode, HDR monitor, multi-monitor DPI transition or driver loss is covered by these tests.

## Dependencies and distribution

`dependencies.lock.json` records immutable release URLs and SHA-256 checksums for the compiler and FFmpeg SDK. SDK comes from BtbN/FFmpeg-Builds, n8.1 LGPL shared build. The compiler is only a development tool. The existing app's FFmpeg 6 executable is a different build used for compression/fixtures.

The build copies DLLs and SDK documentation/notices alongside the executable. This is a development output, not a distribution compliance certification: before external distribution, inspect the pinned SDK's full configuration, corresponding-source/relinking obligations and all third-party notices. Do not equate the LGPL build name or copying DLLs with completed license compliance.

References: [FFmpeg demux/decode example](https://github.com/FFmpeg/FFmpeg/blob/master/doc/examples/demux_decode.c), [FFmpeg send/receive contract](https://ffmpeg.org/doxygen/trunk/group__lavc__encdec.html), [D3D11 device/swap chain creation](https://learn.microsoft.com/en-us/windows/win32/api/d3d11/nf-d3d11-d3d11createdeviceandswapchain).
