#include "D3D11Renderer.hpp"
#include "DiagnosticOutput.hpp"
#include <d3dcompiler.h>
#include <algorithm>
#include <cstring>
#include <fstream>
#include <filesystem>
#include <sstream>
#include <stdexcept>

namespace potx {
namespace {
void check(HRESULT result, const char* what) {
  if (SUCCEEDED(result)) return;
  std::ostringstream msg;
  msg << what << " (HRESULT 0x" << std::hex << static_cast<unsigned long>(result) << ")";
  throw std::runtime_error(msg.str());
}
template<class T, class F> Com<T> create(F fn, const char* what) {
  T* raw = nullptr;
  const HRESULT result = fn(&raw);
  Com<T> object(raw);
  check(result, what);
  return object;
}
const char* shader = R"(
struct Vertex { float4 position : SV_POSITION; float2 uv : TEXCOORD0; };
Vertex vs(uint id : SV_VertexID) {
  Vertex v;
  v.uv = float2((id << 1) & 2, id & 2);
  v.position = float4(v.uv.x * 2 - 1, 1 - v.uv.y * 2, 0, 1);
  return v;
}
Texture2D image : register(t0);
SamplerState linearSampler : register(s0);
float4 ps(Vertex v) : SV_TARGET { return float4(image.Sample(linearSampler, v.uv).rgb, 1); }
)";
Com<ID3DBlob> compile(const char* entry, const char* target) {
  ID3DBlob *raw = nullptr, *errors = nullptr;
  const HRESULT result = D3DCompile(shader, std::strlen(shader), "potx-inline", nullptr, nullptr,
      entry, target, D3DCOMPILE_ENABLE_STRICTNESS, 0, &raw, &errors);
  Com<ID3DBlob> code(raw), diagnostics(errors);
  if (FAILED(result)) throw std::runtime_error(diagnostics
      ? static_cast<const char*>(diagnostics->GetBufferPointer()) : "Shader compilation failed");
  return code;
}
}

void D3D11Renderer::open(HWND window, bool forceWarp) {
  window_ = window;
  DXGI_SWAP_CHAIN_DESC desc{};
  desc.BufferDesc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
  desc.SampleDesc.Count = 1;
  desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
  desc.BufferCount = 2;
  desc.OutputWindow = window;
  desc.Windowed = TRUE;
  desc.SwapEffect = DXGI_SWAP_EFFECT_DISCARD;
  D3D_FEATURE_LEVEL requested[] = {D3D_FEATURE_LEVEL_11_0};
  ID3D11Device* device = nullptr;
  ID3D11DeviceContext* context = nullptr;
  IDXGISwapChain* swap = nullptr;
  auto attempt = [&](D3D_DRIVER_TYPE type) {
    return D3D11CreateDeviceAndSwapChain(nullptr, type, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
        requested, 1, D3D11_SDK_VERSION, &desc, &swap, &device, nullptr, &context);
  };
  HRESULT result = forceWarp ? E_FAIL : attempt(D3D_DRIVER_TYPE_HARDWARE);
  if (FAILED(result)) {
    if (swap) { swap->Release(); swap = nullptr; }
    if (context) { context->Release(); context = nullptr; }
    if (device) { device->Release(); device = nullptr; }
    result = attempt(D3D_DRIVER_TYPE_WARP);
    warp_ = true;
  }
  device_.reset(device); context_.reset(context); swap_.reset(swap);
  check(result, "Create D3D11 device/swap chain");
  auto vs = compile("vs", "vs_4_0");
  auto ps = compile("ps", "ps_4_0");
  vertex_ = create<ID3D11VertexShader>([&](auto out) {
    return device_->CreateVertexShader(vs->GetBufferPointer(), vs->GetBufferSize(), nullptr, out);
  }, "Create vertex shader");
  pixel_ = create<ID3D11PixelShader>([&](auto out) {
    return device_->CreatePixelShader(ps->GetBufferPointer(), ps->GetBufferSize(), nullptr, out);
  }, "Create pixel shader");
  D3D11_SAMPLER_DESC sampler{};
  sampler.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
  sampler.AddressU = sampler.AddressV = sampler.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
  sampler.MaxLOD = D3D11_FLOAT32_MAX;
  sampler_ = create<ID3D11SamplerState>([&](auto out) { return device_->CreateSamplerState(&sampler, out); }, "Create sampler");
}

void D3D11Renderer::resize(UINT width, UINT height) {
  context_->OMSetRenderTargets(0, nullptr, nullptr);
  target_.reset();
  check(swap_->ResizeBuffers(0, width, height, DXGI_FORMAT_UNKNOWN, 0), "Resize swap chain");
  auto backbuffer = create<ID3D11Texture2D>([&](auto out) {
    return swap_->GetBuffer(0, __uuidof(ID3D11Texture2D), reinterpret_cast<void**>(out));
  }, "Get backbuffer");
  target_ = create<ID3D11RenderTargetView>([&](auto out) {
    return device_->CreateRenderTargetView(backbuffer.get(), nullptr, out);
  }, "Create render target");
  width_ = width; height_ = height;
}

void D3D11Renderer::draw(const VideoFrame* frame, const std::wstring& capture) {
  RECT client{};
  GetClientRect(window_, &client);
  const UINT width = static_cast<UINT>(client.right), height = static_cast<UINT>(client.bottom);
  if (!width || !height || IsIconic(window_)) return;
  if (width != width_ || height != height_) resize(width, height);
  const float black[] = {0, 0, 0, 1};
  auto* target = target_.get();
  context_->OMSetRenderTargets(1, &target, nullptr);
  context_->ClearRenderTargetView(target, black);
  if (frame) {
    if (frame->width != textureWidth_ || frame->height != textureHeight_) {
      ID3D11ShaderResourceView* empty = nullptr;
      context_->PSSetShaderResources(0, 1, &empty);
      view_.reset(); texture_.reset();
      D3D11_TEXTURE2D_DESC desc{};
      desc.Width = frame->width; desc.Height = frame->height;
      desc.MipLevels = 1; desc.ArraySize = 1;
      desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
      desc.SampleDesc.Count = 1;
      desc.Usage = D3D11_USAGE_DEFAULT;
      desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
      texture_ = create<ID3D11Texture2D>([&](auto out) { return device_->CreateTexture2D(&desc, nullptr, out); }, "Create video texture");
      view_ = create<ID3D11ShaderResourceView>([&](auto out) { return device_->CreateShaderResourceView(texture_.get(), nullptr, out); }, "Create texture view");
      textureWidth_ = frame->width; textureHeight_ = frame->height;
    }
    // Phase 1A uploads CPU-converted BGRA. This is GPU presentation, not GPU decoding.
    context_->UpdateSubresource(texture_.get(), 0, nullptr, frame->bgra.data(), frame->width * 4, 0);
    const float displayWidth = std::min(static_cast<float>(width), static_cast<float>(height * frame->aspect));
    const float displayHeight = static_cast<float>(displayWidth / frame->aspect);
    D3D11_VIEWPORT viewport{(width - displayWidth) / 2, (height - displayHeight) / 2, displayWidth, displayHeight, 0, 1};
    context_->RSSetViewports(1, &viewport);
    context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    context_->VSSetShader(vertex_.get(), nullptr, 0);
    context_->PSSetShader(pixel_.get(), nullptr, 0);
    auto* sampler = sampler_.get(); auto* view = view_.get();
    context_->PSSetSamplers(0, 1, &sampler);
    context_->PSSetShaderResources(0, 1, &view);
    context_->Draw(3, 0);
  }
  // A DISCARD backbuffer is undefined after Present. Capture the completed draw before presenting.
  if (frame && !capture.empty()) snapshot(capture);
  check(swap_->Present(1, 0), "Present video (device loss requires restart in MVP)");
}

void D3D11Renderer::snapshot(const std::wstring& path) {
  auto backbuffer = create<ID3D11Texture2D>([&](auto out) {
    return swap_->GetBuffer(0, __uuidof(ID3D11Texture2D), reinterpret_cast<void**>(out));
  }, "Get capture buffer");
  D3D11_TEXTURE2D_DESC desc{};
  backbuffer->GetDesc(&desc);
  desc.Usage = D3D11_USAGE_STAGING;
  desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  desc.BindFlags = 0; desc.MiscFlags = 0;
  auto staging = create<ID3D11Texture2D>([&](auto out) { return device_->CreateTexture2D(&desc, nullptr, out); }, "Create capture staging");
  context_->CopyResource(staging.get(), backbuffer.get());
  std::vector<uint8_t> rgb(static_cast<size_t>(desc.Width) * desc.Height * 3);
  D3D11_MAPPED_SUBRESOURCE mapped{};
  check(context_->Map(staging.get(), 0, D3D11_MAP_READ, 0, &mapped), "Read capture");
  // No allocations or file operations until the staging resource is unmapped.
  for (UINT y = 0; y < desc.Height; ++y) {
    const auto* row = static_cast<const uint8_t*>(mapped.pData) + y * mapped.RowPitch;
    for (UINT x = 0; x < desc.Width; ++x) {
      const size_t i = (static_cast<size_t>(y) * desc.Width + x) * 3;
      rgb[i] = row[x * 4 + 2]; rgb[i + 1] = row[x * 4 + 1]; rgb[i + 2] = row[x * 4];
    }
  }
  context_->Unmap(staging.get(), 0);
  const std::string header = "P6\n" + std::to_string(desc.Width) + " " + std::to_string(desc.Height) + "\n255\n";
  std::string bytes = header;
  bytes.append(reinterpret_cast<const char*>(rgb.data()), rgb.size());
  writeNewFile(path, bytes);
}
}
