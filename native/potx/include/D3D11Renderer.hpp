#pragma once
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <dxgi.h>
#include <memory>
#include <string>
#include "VideoDecoder.hpp"

namespace potx {
template<class T> struct ReleaseCOM { void operator()(T* p) const { if (p) p->Release(); } };
template<class T> using Com = std::unique_ptr<T, ReleaseCOM<T>>;

class D3D11Renderer {
 public:
  void open(HWND window, bool forceWarp);
  void draw(const VideoFrame* frame, const std::wstring& capture = {});
  void snapshot(const std::wstring& path);
  bool warp() const { return warp_; }
 private:
  HWND window_ = nullptr;
  bool warp_ = false;
  UINT width_ = 0, height_ = 0;
  int textureWidth_ = 0, textureHeight_ = 0;
  Com<ID3D11Device> device_;
  Com<ID3D11DeviceContext> context_;
  Com<IDXGISwapChain> swap_;
  Com<ID3D11RenderTargetView> target_;
  Com<ID3D11Texture2D> texture_;
  Com<ID3D11ShaderResourceView> view_;
  Com<ID3D11VertexShader> vertex_;
  Com<ID3D11PixelShader> pixel_;
  Com<ID3D11SamplerState> sampler_;
  void resize(UINT width, UINT height);
};
}
