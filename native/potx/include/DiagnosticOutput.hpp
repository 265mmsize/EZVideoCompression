#pragma once
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <algorithm>
#include <stdexcept>
#include <string>

namespace potx {
// CREATE_NEW prevents diagnostics from replacing any existing file, including source media,
// even when the file is created between command-line validation and the actual write.
inline void writeNewFile(const std::wstring& path, const std::string& bytes) {
  HANDLE file = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (file == INVALID_HANDLE_VALUE) throw std::runtime_error("Cannot create diagnostic file (existing path or access error)");
  size_t offset = 0;
  while (offset < bytes.size()) {
    DWORD written = 0;
    const DWORD count = static_cast<DWORD>(std::min<size_t>(bytes.size() - offset, 1 << 20));
    if (!WriteFile(file, bytes.data() + offset, count, &written, nullptr) || written == 0) {
      CloseHandle(file); throw std::runtime_error("Write diagnostic file failed");
    }
    offset += written;
  }
  CloseHandle(file);
}
}
