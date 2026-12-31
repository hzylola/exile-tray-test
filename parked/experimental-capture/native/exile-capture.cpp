// Persistent game-window capture for Exile Tray.
// Primary path: Windows Graphics Capture (CreateForWindow), one free-threaded
// session, cursor off, border off where the OS allows it.
// Fallback: DXGI Desktop Duplication cropped to the game window, with badge
// rectangles restored from the previous frame. PrintWindow is never used.
//
// Protocol: one text command per line on stdin. A reply is one header line
// "OK <nbytes> <json>" or "ERR <message>", then exactly nbytes of raw RGBA.

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <d3d11_4.h>
#include <dxgi1_2.h>
#include <roapi.h>
#include <winstring.h>
#include <inspectable.h>
#include <eventtoken.h>
#include <windows.graphics.directx.direct3d11.h>
#include <windows.graphics.capture.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <fcntl.h>
#include <io.h>
#include <stdarg.h>
#include <stdlib.h>
#include <string>
#include <vector>
#include <mutex>

#pragma comment(lib, "d3d11.lib")
#pragma comment(lib, "dxgi.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "runtimeobject.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")

struct SizeInt32 { INT32 Width; INT32 Height; };

static const GUID IID_IGraphicsCaptureItem =
    {0x79C3F95B, 0x31F7, 0x4EC2, {0xA4, 0x64, 0x63, 0x2E, 0xF5, 0xD3, 0x07, 0x60}};
static const GUID IID_IGraphicsCaptureItemInterop =
    {0x3628E81B, 0x3CAC, 0x4C60, {0xB7, 0xF4, 0x23, 0xCE, 0x0E, 0x0C, 0x33, 0x56}};
static const GUID IID_IDirect3D11CaptureFramePoolStatics2 =
    {0x589B103F, 0x6BBC, 0x5DF5, {0xA9, 0x91, 0x02, 0xE2, 0x8B, 0x3B, 0x66, 0xD5}};
static const GUID IID_IDirect3D11CaptureFramePool =
    {0x24EB6D22, 0x1975, 0x422E, {0x82, 0xE7, 0x78, 0x0D, 0xBD, 0x8D, 0xDF, 0x24}};
static const GUID IID_IDirect3D11CaptureFrame =
    {0xFA50C623, 0x38DA, 0x4B32, {0xAC, 0xF3, 0xFA, 0x97, 0x34, 0xAD, 0x80, 0x0E}};
static const GUID IID_IGraphicsCaptureSession2 =
    {0x2C39AE40, 0x7D2E, 0x5044, {0x80, 0x4E, 0x8B, 0x67, 0x99, 0xD4, 0xCF, 0x9E}};
static const GUID IID_IGraphicsCaptureSession3 =
    {0xF2CDD966, 0x22AE, 0x5EA1, {0x95, 0x96, 0x3A, 0x28, 0x93, 0x44, 0xC3, 0xBE}};
static const GUID IID_IDirect3DDxgiInterfaceAccess =
    {0xA9B3D012, 0x3DF2, 0x4EE3, {0xB8, 0xD1, 0x86, 0x95, 0xF4, 0x57, 0xD3, 0xC1}};
static const GUID IID_IDirect3DDevice =
    {0xA37624AB, 0x8D5F, 0x4650, {0x9D, 0x3E, 0x9E, 0xAE, 0x3D, 0x9B, 0xC6, 0x70}};
static const GUID IID_GraphicsCaptureSession =
    {0x814E42A9, 0xF70F, 0x4AD7, {0x93, 0x9B, 0xFD, 0xDC, 0xC6, 0xEB, 0x88, 0x0D}};

using WinRtD3DDevice = ABI::Windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
using WinRtCaptureSession = ABI::Windows::Graphics::Capture::IGraphicsCaptureSession;

struct IGraphicsCaptureItem : public IInspectable {
    virtual HRESULT STDMETHODCALLTYPE get_DisplayName(HSTRING* value) = 0;
    virtual HRESULT STDMETHODCALLTYPE get_Size(SizeInt32* value) = 0;
    virtual HRESULT STDMETHODCALLTYPE add_Closed(void* handler, EventRegistrationToken* token) = 0;
    virtual HRESULT STDMETHODCALLTYPE remove_Closed(EventRegistrationToken token) = 0;
};

struct IGraphicsCaptureItemInterop : public IUnknown {
    virtual HRESULT STDMETHODCALLTYPE CreateForWindow(HWND window, REFIID riid, void** result) = 0;
    virtual HRESULT STDMETHODCALLTYPE CreateForMonitor(HMONITOR monitor, REFIID riid, void** result) = 0;
};

struct IDirect3D11CaptureFrame : public IInspectable {
    virtual HRESULT STDMETHODCALLTYPE get_Surface(IInspectable** value) = 0;
    virtual HRESULT STDMETHODCALLTYPE get_SystemRelativeTime(INT64* value) = 0;
    virtual HRESULT STDMETHODCALLTYPE get_ContentSize(SizeInt32* value) = 0;
};

struct IDirect3D11CaptureFramePool : public IInspectable {
    virtual HRESULT STDMETHODCALLTYPE Recreate(IInspectable* device, INT32 format, INT32 buffers, SizeInt32 size) = 0;
    virtual HRESULT STDMETHODCALLTYPE TryGetNextFrame(IDirect3D11CaptureFrame** result) = 0;
    virtual HRESULT STDMETHODCALLTYPE add_FrameArrived(void* handler, EventRegistrationToken* token) = 0;
    virtual HRESULT STDMETHODCALLTYPE remove_FrameArrived(EventRegistrationToken token) = 0;
    virtual HRESULT STDMETHODCALLTYPE CreateCaptureSession(IGraphicsCaptureItem* item, IInspectable** result) = 0;
};

struct IDirect3D11CaptureFramePoolStatics2 : public IInspectable {
    virtual HRESULT STDMETHODCALLTYPE CreateFreeThreaded(IInspectable* device, INT32 format, INT32 buffers, SizeInt32 size, IDirect3D11CaptureFramePool** result) = 0;
};

struct IGraphicsCaptureSession2 : public IInspectable {
    virtual HRESULT STDMETHODCALLTYPE get_IsCursorCaptureEnabled(boolean* value) = 0;
    virtual HRESULT STDMETHODCALLTYPE put_IsCursorCaptureEnabled(boolean value) = 0;
};

struct IGraphicsCaptureSession3 : public IInspectable {
    virtual HRESULT STDMETHODCALLTYPE get_IsBorderRequired(boolean* value) = 0;
    virtual HRESULT STDMETHODCALLTYPE put_IsBorderRequired(boolean value) = 0;
};

struct IDirect3DDxgiInterfaceAccess : public IUnknown {
    virtual HRESULT STDMETHODCALLTYPE GetInterface(REFIID iid, void** object) = 0;
};

extern "C" HRESULT WINAPI CreateDirect3D11DeviceFromDXGIDevice(IDXGIDevice* dxgiDevice, IInspectable** graphicsDevice);

struct RectI { int x, y, w, h; };

static std::mutex g_lock;
static std::string g_method = "none";
static std::string g_error;
static HWND g_hwnd = nullptr;
static int g_width = 0;
static int g_height = 0;
static int g_contentW = 0;
static int g_contentH = 0;
static int g_cropX = 0;
static int g_cropY = 0;
static int g_screenX = 0;
static int g_screenY = 0;
static FILE* g_log = nullptr;
static UINT g_dpi = 96;
static std::vector<uint8_t> g_frame;      // BGRA, full client
static std::vector<uint8_t> g_previous;   // BGRA, used to mask badges on the duplication path
static std::vector<RectI> g_masks;
static LARGE_INTEGER g_qpcFreq {};
static LONGLONG g_lastFrameQpc = 0;
static double g_maxGapMs = 0;
static double g_lastCaptureMs = 0;

static ID3D11Device* g_device = nullptr;
static ID3D11DeviceContext* g_context = nullptr;
static IInspectable* g_winrtDevice = nullptr;
static WinRtD3DDevice* g_d3dDevice = nullptr;
static const char* g_step = "start";
static bool g_duplicationOnly = false;
static IDirect3D11CaptureFramePool* g_pool = nullptr;
static IInspectable* g_session = nullptr;
static IGraphicsCaptureItem* g_item = nullptr;
static ID3D11Texture2D* g_gpuFrame = nullptr;
static UINT g_ownedW = 0;
static UINT g_ownedH = 0;
static DXGI_FORMAT g_ownedFormat = DXGI_FORMAT_UNKNOWN;
static bool g_stepLog = true;
static IDXGIOutputDuplication* g_dup = nullptr;
static int g_dupLeft = 0;
static int g_dupTop = 0;

static double qpcMs(LONGLONG start, LONGLONG end) {
    return (double)(end - start) * 1000.0 / (double)g_qpcFreq.QuadPart;
}

static void diag(const char* step, HRESULT hr) {
    char line[1024];
    if (hr == 1) snprintf(line, sizeof(line), "%s", step);
    else snprintf(line, sizeof(line), "%s hr=0x%08lX", step, (unsigned long)hr);
    fprintf(stderr, "%s\n", line);
    fflush(stderr);
    if (!g_log) return;
    SYSTEMTIME now;
    GetSystemTime(&now);
    fprintf(g_log, "%04u-%02u-%02uT%02u:%02u:%02u.%03uZ %s\n",
        now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond, now.wMilliseconds, line);
    fflush(g_log);
}

static void setStep(const char* step) {
    g_step = step;
    // Per-frame steps are logged during startup and when a later error asks for the step.
    if (g_stepLog) diag(step, 1);
}

static void logStepOnError() {
    if (!g_stepLog) diag(g_step, 1);
}

static LONG WINAPI crashFilter(EXCEPTION_POINTERS* info) {
    DWORD code = info && info->ExceptionRecord ? info->ExceptionRecord->ExceptionCode : 0;
    void* address = info && info->ExceptionRecord ? info->ExceptionRecord->ExceptionAddress : nullptr;
    HMODULE module = nullptr;
    char name[MAX_PATH] = "unknown";
    if (address && GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCSTR)address, &module) && module) {
        GetModuleFileNameA(module, name, MAX_PATH);
    }
    char line[768];
    snprintf(line, sizeof(line), "crash step %s code 0x%08lX module %s address %p", g_step, (unsigned long)code, name, address);
    diag(line, 1);
    return EXCEPTION_EXECUTE_HANDLER;
}

static void openLog() {
    const char* path = getenv("EXILE_CAPTURE_LOG");
    if (!path || !path[0]) return;
    g_log = fopen(path, "ab");
    if (g_log) diag("helper start", 1);
}

static void noteFrameTime() {
    LARGE_INTEGER now;
    QueryPerformanceCounter(&now);
    if (g_lastFrameQpc) {
        double gap = qpcMs(g_lastFrameQpc, now.QuadPart);
        if (gap > g_maxGapMs) g_maxGapMs = gap;
    }
    g_lastFrameQpc = now.QuadPart;
}

static void releaseWgc() {
    if (g_session) {
        // IGraphicsCaptureSession::Close is IClosable, not on the session interface we declared.
        IUnknown* closable = nullptr;
        static const GUID IID_IClosable = {0x30D5A829, 0x7FA4, 0x4026, {0x83, 0xBB, 0xD7, 0x5B, 0xAE, 0x4E, 0xA9, 0x9E}};
        if (SUCCEEDED(g_session->QueryInterface(IID_IClosable, (void**)&closable)) && closable) {
            // IClosable::Close is the first method after IInspectable.
            struct IClosable : IInspectable { virtual HRESULT STDMETHODCALLTYPE Close() = 0; };
            ((IClosable*)closable)->Close();
            closable->Release();
        }
        g_session->Release();
        g_session = nullptr;
    }
    if (g_pool) { g_pool->Release(); g_pool = nullptr; }
    if (g_item) { g_item->Release(); g_item = nullptr; }
    if (g_gpuFrame) { g_gpuFrame->Release(); g_gpuFrame = nullptr; }
    g_ownedW = 0;
    g_ownedH = 0;
    g_ownedFormat = DXGI_FORMAT_UNKNOWN;
    g_stepLog = true;
}

static void releaseDup() {
    if (g_dup) { g_dup->Release(); g_dup = nullptr; }
}

static void releaseDevice() {
    if (g_d3dDevice) { g_d3dDevice->Release(); g_d3dDevice = nullptr; }
    if (g_winrtDevice) { g_winrtDevice->Release(); g_winrtDevice = nullptr; }
    if (g_context) { g_context->Release(); g_context = nullptr; }
    if (g_device) { g_device->Release(); g_device = nullptr; }
}

static bool ensureDevice() {
    if (g_device && g_d3dDevice) return true;
    setStep("D3D11CreateDevice");
    UINT flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT;
    D3D_FEATURE_LEVEL level;
    HRESULT hr = D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, flags, nullptr, 0, D3D11_SDK_VERSION, &g_device, &level, &g_context);
    if (FAILED(hr)) {
        diag("D3D11 hardware device failed", hr);
        hr = D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_WARP, nullptr, flags, nullptr, 0, D3D11_SDK_VERSION, &g_device, &level, &g_context);
    }
    if (FAILED(hr)) {
        diag("D3D11 device failed", hr);
        g_error = "D3D11 device failed";
        return false;
    }
    ID3D11Multithread* multithread = nullptr;
    if (SUCCEEDED(g_context->QueryInterface(__uuidof(ID3D11Multithread), (void**)&multithread)) && multithread) {
        multithread->SetMultithreadProtected(TRUE);
        multithread->Release();
        diag("D3D multithread protection on", 1);
    } else {
        diag("D3D multithread protection unavailable", 1);
    }
    IDXGIDevice* dxgi = nullptr;
    setStep("QueryInterface IDXGIDevice");
    hr = g_device->QueryInterface(__uuidof(IDXGIDevice), (void**)&dxgi);
    if (FAILED(hr)) {
        diag("DXGI device missing", hr);
        g_error = "DXGI device missing";
        return false;
    }
    setStep("CreateDirect3D11DeviceFromDXGIDevice");
    hr = CreateDirect3D11DeviceFromDXGIDevice(dxgi, &g_winrtDevice);
    dxgi->Release();
    if (FAILED(hr) || !g_winrtDevice) {
        diag("WinRT D3D device failed", hr);
        g_error = "WinRT D3D device failed";
        return false;
    }
    // CreateDirect3D11DeviceFromDXGIDevice returns IInspectable. The frame pool
    // needs IDirect3DDevice, so query that interface before the first WGC call.
    setStep("QueryInterface IDirect3DDevice");
    hr = g_winrtDevice->QueryInterface(__uuidof(WinRtD3DDevice), (void**)&g_d3dDevice);
    if (FAILED(hr) || !g_d3dDevice) {
        hr = g_winrtDevice->QueryInterface(IID_IDirect3DDevice, (void**)&g_d3dDevice);
    }
    if (FAILED(hr) || !g_d3dDevice) {
        diag("IDirect3DDevice QueryInterface failed", hr);
        g_error = "IDirect3DDevice QueryInterface failed";
        return false;
    }
    diag("IDirect3DDevice ready", 1);
    return true;
}

static void fitClientCrop();

static bool clientGeometry(HWND hwnd, int* x, int* y, int* w, int* h, UINT* dpi) {
    if (!IsWindow(hwnd) || IsIconic(hwnd)) return false;
    RECT client {};
    if (!GetClientRect(hwnd, &client)) return false;
    POINT origin {0, 0};
    if (!ClientToScreen(hwnd, &origin)) return false;
    *w = client.right - client.left;
    *h = client.bottom - client.top;
    *x = origin.x;
    *y = origin.y;
    *dpi = 96;
    HMODULE user32 = GetModuleHandleW(L"user32.dll");
    if (user32) {
        typedef UINT (WINAPI *GetDpiForWindowFn)(HWND);
        auto fn = (GetDpiForWindowFn)GetProcAddress(user32, "GetDpiForWindow");
        if (fn) *dpi = fn(hwnd);
    }
    return *w >= 64 && *h >= 64;
}

static HWND findGameWindow(const wchar_t* title) {
    struct Search { const wchar_t* title; HWND found; } search { title, nullptr };
    EnumWindows([](HWND hwnd, LPARAM param) -> BOOL {
        auto* search = (Search*)param;
        if (!IsWindowVisible(hwnd)) return TRUE;
        wchar_t text[256];
        int n = GetWindowTextW(hwnd, text, 256);
        if (n <= 0) return TRUE;
        if (wcscmp(text, search->title) == 0) {
            search->found = hwnd;
            return FALSE;
        }
        return TRUE;
    }, (LPARAM)&search);
    return search.found;
}

static bool copyTextureRect(ID3D11Texture2D* source, int srcX, int srcY, int w, int h, std::vector<uint8_t>& out) {
    D3D11_TEXTURE2D_DESC desc {};
    source->GetDesc(&desc);
    if (srcX < 0 || srcY < 0 || w <= 0 || h <= 0) return false;
    if (srcX + w > (int)desc.Width || srcY + h > (int)desc.Height) return false;
    D3D11_TEXTURE2D_DESC stagingDesc = desc;
    stagingDesc.Width = (UINT)w;
    stagingDesc.Height = (UINT)h;
    stagingDesc.MipLevels = 1;
    stagingDesc.ArraySize = 1;
    stagingDesc.Usage = D3D11_USAGE_STAGING;
    stagingDesc.BindFlags = 0;
    stagingDesc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    stagingDesc.MiscFlags = 0;
    ID3D11Texture2D* staging = nullptr;
    if (FAILED(g_device->CreateTexture2D(&stagingDesc, nullptr, &staging))) return false;
    D3D11_BOX box {};
    box.left = (UINT)srcX;
    box.top = (UINT)srcY;
    box.front = 0;
    box.right = (UINT)(srcX + w);
    box.bottom = (UINT)(srcY + h);
    box.back = 1;
    g_context->CopySubresourceRegion(staging, 0, 0, 0, 0, source, 0, &box);
    D3D11_MAPPED_SUBRESOURCE mapped {};
    if (FAILED(g_context->Map(staging, 0, D3D11_MAP_READ, 0, &mapped))) {
        staging->Release();
        return false;
    }
    out.resize((size_t)w * (size_t)h * 4);
    for (int y = 0; y < h; y++) {
        const uint8_t* row = (const uint8_t*)mapped.pData + (size_t)y * mapped.RowPitch;
        memcpy(out.data() + (size_t)y * (size_t)w * 4, row, (size_t)w * 4);
    }
    g_context->Unmap(staging, 0);
    staging->Release();
    return true;
}

static void applyMasks(std::vector<uint8_t>& frame, int width, int height) {
    if (g_previous.size() != frame.size()) return;
    for (const RectI& mask : g_masks) {
        int x0 = mask.x < 0 ? 0 : mask.x;
        int y0 = mask.y < 0 ? 0 : mask.y;
        int x1 = mask.x + mask.w;
        int y1 = mask.y + mask.h;
        if (x1 > width) x1 = width;
        if (y1 > height) y1 = height;
        for (int y = y0; y < y1; y++) {
            size_t offset = ((size_t)y * (size_t)width + (size_t)x0) * 4;
            size_t bytes = (size_t)(x1 - x0) * 4;
            if (x1 > x0) memcpy(frame.data() + offset, g_previous.data() + offset, bytes);
        }
    }
}

static bool copyOwnedTexture(ID3D11Texture2D* source) {
    D3D11_TEXTURE2D_DESC desc {};
    source->GetDesc(&desc);
    if (!g_gpuFrame || g_ownedW != desc.Width || g_ownedH != desc.Height || g_ownedFormat != desc.Format) {
        desc.Usage = D3D11_USAGE_DEFAULT;
        desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
        desc.CPUAccessFlags = 0;
        desc.MiscFlags = 0;
        desc.MipLevels = 1;
        ID3D11Texture2D* owned = nullptr;
        HRESULT hr = g_device->CreateTexture2D(&desc, nullptr, &owned);
        if (FAILED(hr) || !owned) {
            logStepOnError();
            diag("owned WGC texture failed", hr);
            return false;
        }
        if (g_gpuFrame) g_gpuFrame->Release();
        g_gpuFrame = owned;
        g_ownedW = desc.Width;
        g_ownedH = desc.Height;
        g_ownedFormat = desc.Format;
    }
    g_context->CopyResource(g_gpuFrame, source);
    return true;
}

static void closeCaptureFrame(IDirect3D11CaptureFrame* frame) {
    if (!frame) return;
    static const GUID IID_IClosable = {0x30D5A829, 0x7FA4, 0x4026, {0x83, 0xBB, 0xD7, 0x5B, 0xAE, 0x4E, 0xA9, 0x9E}};
    IUnknown* closable = nullptr;
    if (SUCCEEDED(frame->QueryInterface(IID_IClosable, (void**)&closable)) && closable) {
        struct IClosable : IInspectable { virtual HRESULT STDMETHODCALLTYPE Close() = 0; };
        ((IClosable*)closable)->Close();
        closable->Release();
    }
    frame->Release();
}

static bool pullWgcFrame() {
    if (!g_pool) return false;
    setStep("WGC TryGetNextFrame");
    IDirect3D11CaptureFrame* latest = nullptr;
    for (int i = 0; i < 8; i++) {
        IDirect3D11CaptureFrame* frame = nullptr;
        HRESULT hr = g_pool->TryGetNextFrame(&frame);
        if (FAILED(hr)) {
            diag("WGC TryGetNextFrame failed", hr);
            break;
        }
        if (!frame) break;
        if (latest) closeCaptureFrame(latest);
        latest = frame;
    }
    if (!latest) return g_gpuFrame != nullptr;
    IInspectable* surface = nullptr;
    setStep("WGC get_Surface");
    HRESULT hr = latest->get_Surface(&surface);
    SizeInt32 content {};
    latest->get_ContentSize(&content);
    if (FAILED(hr) || !surface) {
        closeCaptureFrame(latest);
        logStepOnError();
        diag("WGC surface missing", hr);
        return g_gpuFrame != nullptr;
    }
    IDirect3DDxgiInterfaceAccess* access = nullptr;
    setStep("WGC QueryInterface IDirect3DDxgiInterfaceAccess");
    hr = surface->QueryInterface(IID_IDirect3DDxgiInterfaceAccess, (void**)&access);
    surface->Release();
    if (FAILED(hr) || !access) {
        closeCaptureFrame(latest);
        logStepOnError();
        diag("IDirect3DDxgiInterfaceAccess missing", hr);
        return g_gpuFrame != nullptr;
    }
    ID3D11Texture2D* texture = nullptr;
    setStep("WGC GetInterface ID3D11Texture2D");
    hr = access->GetInterface(__uuidof(ID3D11Texture2D), (void**)&texture);
    access->Release();
    if (FAILED(hr) || !texture) {
        closeCaptureFrame(latest);
        logStepOnError();
        diag("WGC texture missing", hr);
        return g_gpuFrame != nullptr;
    }
    setStep("WGC copy owned texture");
    bool copied = copyOwnedTexture(texture);
    texture->Release();
    closeCaptureFrame(latest);
    if (!copied) return g_gpuFrame != nullptr;
    if (content.Width > 0 && content.Height > 0) {
        g_contentW = content.Width;
        g_contentH = content.Height;
    }
    fitClientCrop();
    noteFrameTime();
    return true;
}

/** WGC often includes the window border. Scans use the client area, matching PrintWindow. */
static void fitClientCrop() {
    int x, y, w, h;
    UINT dpi;
    if (!g_hwnd || !clientGeometry(g_hwnd, &x, &y, &w, &h, &dpi)) return;
    g_screenX = x;
    g_screenY = y;
    g_dpi = dpi;
    int contentW = g_contentW > 0 ? g_contentW : w;
    int contentH = g_contentH > 0 ? g_contentH : h;
    g_cropX = 0;
    g_cropY = 0;
    if (contentW > w + 2 || contentH > h + 2) {
        RECT window {};
        if (GetWindowRect(g_hwnd, &window)) {
            int ox = x - window.left;
            int oy = y - window.top;
            if (ox >= 0 && oy >= 0 && ox + w <= contentW && oy + h <= contentH) {
                g_cropX = ox;
                g_cropY = oy;
            }
        }
    }
    g_width = w;
    g_height = h;
}

static bool startWgc(HWND hwnd) {
    releaseWgc();
    if (!ensureDevice()) return false;
    setStep("WGC start");
    HSTRING itemClass = nullptr;
    HSTRING poolClass = nullptr;
    WindowsCreateString(L"Windows.Graphics.Capture.GraphicsCaptureItem", 44, &itemClass);
    WindowsCreateString(L"Windows.Graphics.Capture.Direct3D11CaptureFramePool", 51, &poolClass);
    IGraphicsCaptureItemInterop* interop = nullptr;
    setStep("WGC RoGetActivationFactory item");
    HRESULT hr = RoGetActivationFactory(itemClass, IID_IGraphicsCaptureItemInterop, (void**)&interop);
    WindowsDeleteString(itemClass);
    if (FAILED(hr) || !interop) {
        WindowsDeleteString(poolClass);
        diag("Graphics Capture factory failed", hr);
        g_error = "Graphics Capture is not available";
        return false;
    }
    setStep("WGC CreateForWindow");
    hr = interop->CreateForWindow(hwnd, IID_IGraphicsCaptureItem, (void**)&g_item);
    interop->Release();
    if (FAILED(hr) || !g_item) {
        WindowsDeleteString(poolClass);
        diag("CreateForWindow failed", hr);
        g_error = "CreateForWindow failed";
        return false;
    }
    SizeInt32 size {};
    setStep("WGC get_Size");
    g_item->get_Size(&size);
    if (size.Width < 64 || size.Height < 64) {
        WindowsDeleteString(poolClass);
        g_error = "Capture item is too small";
        return false;
    }
    IDirect3D11CaptureFramePoolStatics2* statics = nullptr;
    setStep("WGC RoGetActivationFactory pool");
    hr = RoGetActivationFactory(poolClass, IID_IDirect3D11CaptureFramePoolStatics2, (void**)&statics);
    WindowsDeleteString(poolClass);
    if (FAILED(hr) || !statics) {
        diag("frame pool factory failed", hr);
        g_error = "Free-threaded frame pool is not available";
        return false;
    }
    setStep("WGC CreateFreeThreaded");
    hr = statics->CreateFreeThreaded(reinterpret_cast<IInspectable*>(g_d3dDevice), 87, 2, size, &g_pool);
    statics->Release();
    if (FAILED(hr) || !g_pool) {
        diag("CreateFreeThreaded failed", hr);
        g_error = "CreateFreeThreaded failed";
        return false;
    }
    setStep("WGC CreateCaptureSession");
    hr = g_pool->CreateCaptureSession(g_item, &g_session);
    if (FAILED(hr) || !g_session) {
        diag("CreateCaptureSession failed", hr);
        g_error = "Capture session failed";
        return false;
    }
    setStep("WGC cursor and border");
    IGraphicsCaptureSession2* session2 = nullptr;
    if (SUCCEEDED(g_session->QueryInterface(IID_IGraphicsCaptureSession2, (void**)&session2)) && session2) {
        session2->put_IsCursorCaptureEnabled(0);
        session2->Release();
    }
    IGraphicsCaptureSession3* session3 = nullptr;
    if (SUCCEEDED(g_session->QueryInterface(IID_IGraphicsCaptureSession3, (void**)&session3)) && session3) {
        session3->put_IsBorderRequired(0);
        session3->Release();
    }
    WinRtCaptureSession* starter = nullptr;
    setStep("WGC QueryInterface IGraphicsCaptureSession");
    hr = g_session->QueryInterface(__uuidof(WinRtCaptureSession), (void**)&starter);
    if (FAILED(hr) || !starter) {
        hr = g_session->QueryInterface(IID_GraphicsCaptureSession, (void**)&starter);
    }
    if (FAILED(hr) || !starter) {
        diag("StartCapture interface missing", hr);
        g_error = "StartCapture interface missing";
        return false;
    }
    setStep("WGC StartCapture");
    hr = starter->StartCapture();
    starter->Release();
    if (FAILED(hr)) {
        diag("StartCapture failed", hr);
        g_error = "StartCapture failed";
        return false;
    }
    g_contentW = size.Width;
    g_contentH = size.Height;
    fitClientCrop();
    // First frames can arrive after the session starts. Wait up to 1.5 seconds.
    setStep("WGC first frame wait");
    for (int i = 0; i < 75; i++) {
        if (pullWgcFrame() && g_gpuFrame) {
            diag("WGC first frame", 1);
            g_stepLog = false;
            return true;
        }
        Sleep(20);
    }
    diag("Graphics Capture produced no frame", 1);
    g_error = "Graphics Capture produced no frame";
    return false;
}

static bool startDuplication(HWND hwnd) {
    releaseDup();
    if (!ensureDevice()) return false;
    setStep("duplication start");
    int x, y, w, h;
    UINT dpi;
    if (!clientGeometry(hwnd, &x, &y, &w, &h, &dpi)) return false;
    IDXGIDevice* dxgi = nullptr;
    HRESULT hr = g_device->QueryInterface(__uuidof(IDXGIDevice), (void**)&dxgi);
    if (FAILED(hr)) {
        diag("duplication DXGI device missing", hr);
        return false;
    }
    IDXGIAdapter* adapter = nullptr;
    hr = dxgi->GetAdapter(&adapter);
    dxgi->Release();
    if (FAILED(hr)) {
        diag("duplication GetAdapter failed", hr);
        return false;
    }
    IDXGIOutput* chosen = nullptr;
    for (UINT i = 0; ; i++) {
        IDXGIOutput* output = nullptr;
        if (adapter->EnumOutputs(i, &output) == DXGI_ERROR_NOT_FOUND) break;
        DXGI_OUTPUT_DESC desc {};
        output->GetDesc(&desc);
        RECT mon = desc.DesktopCoordinates;
        if (x >= mon.left && y >= mon.top && x < mon.right && y < mon.bottom) {
            chosen = output;
            g_dupLeft = mon.left;
            g_dupTop = mon.top;
            break;
        }
        output->Release();
    }
    adapter->Release();
    if (!chosen) {
        diag("duplication no display output", 1);
        g_error = "No display output for the game window";
        return false;
    }
    IDXGIOutput1* output1 = nullptr;
    hr = chosen->QueryInterface(__uuidof(IDXGIOutput1), (void**)&output1);
    chosen->Release();
    if (FAILED(hr)) {
        diag("duplication IDXGIOutput1 missing", hr);
        return false;
    }
    for (int attempt = 0; attempt < 4; attempt++) {
        setStep("duplication DuplicateOutput");
        hr = output1->DuplicateOutput(g_device, &g_dup);
        if (SUCCEEDED(hr) && g_dup) break;
        diag("DuplicateOutput failed", hr);
        g_dup = nullptr;
        if (hr != DXGI_ERROR_NOT_CURRENTLY_AVAILABLE && hr != DXGI_ERROR_ACCESS_LOST && hr != E_ACCESSDENIED && hr != DXGI_ERROR_SESSION_DISCONNECTED) break;
        Sleep(40);
    }
    output1->Release();
    if (FAILED(hr) || !g_dup) {
        g_error = "Desktop Duplication failed";
        return false;
    }
    diag("duplication ready", 1);
    g_width = w;
    g_height = h;
    return true;
}

static bool pullDuplicationFrame(UINT timeoutMs) {
    if (!g_dup || !g_hwnd) return false;
    int x, y, w, h;
    UINT dpi;
    if (!clientGeometry(g_hwnd, &x, &y, &w, &h, &dpi)) return false;
    DXGI_OUTDUPL_FRAME_INFO info {};
    IDXGIResource* resource = nullptr;
    setStep("duplication AcquireNextFrame");
    HRESULT hr = g_dup->AcquireNextFrame(timeoutMs, &info, &resource);
    if (hr == DXGI_ERROR_WAIT_TIMEOUT) return false;
    if (FAILED(hr)) {
        logStepOnError();
        diag("AcquireNextFrame failed", hr);
        releaseDup();
        if (!startDuplication(g_hwnd)) return false;
        hr = g_dup->AcquireNextFrame(timeoutMs, &info, &resource);
        if (FAILED(hr)) {
            logStepOnError();
            diag("AcquireNextFrame retry failed", hr);
            return false;
        }
    }
    if (info.LastPresentTime.QuadPart == 0) {
        if (resource) resource->Release();
        g_dup->ReleaseFrame();
        return false;
    }
    ID3D11Texture2D* texture = nullptr;
    hr = resource->QueryInterface(__uuidof(ID3D11Texture2D), (void**)&texture);
    resource->Release();
    if (FAILED(hr) || !texture) {
        g_dup->ReleaseFrame();
        return false;
    }
    int srcX = x - g_dupLeft;
    int srcY = y - g_dupTop;
    std::vector<uint8_t> next;
    bool ok = copyTextureRect(texture, srcX, srcY, w, h, next);
    texture->Release();
    g_dup->ReleaseFrame();
    if (!ok) return false;
    if (!g_frame.empty()) g_previous = g_frame;
    applyMasks(next, w, h);
    g_frame.swap(next);
    g_width = w;
    g_height = h;
    g_screenX = x;
    g_screenY = y;
    g_dpi = dpi;
    noteFrameTime();
    return true;
}

static bool refreshFrame() {
    LARGE_INTEGER start, end;
    QueryPerformanceCounter(&start);
    bool ok = false;
    if (g_method == "wgc") {
        pullWgcFrame();
        // A quiet desktop does not deliver a new frame. The last GPU texture is still valid.
        ok = g_gpuFrame != nullptr;
        if (ok) fitClientCrop();
    } else if (g_method == "duplication") {
        ok = pullDuplicationFrame(g_frame.empty() ? 1500 : 16);
        if (!ok && !g_frame.empty()) ok = true;
    }
    QueryPerformanceCounter(&end);
    g_lastCaptureMs = qpcMs(start.QuadPart, end.QuadPart);
    return ok;
}

static bool readRect(int x, int y, int w, int h, std::vector<uint8_t>& rgba) {
    if (w <= 0 || h <= 0) return false;
    if (x < 0) { w += x; x = 0; }
    if (y < 0) { h += y; y = 0; }
    if (x + w > g_width) w = g_width - x;
    if (y + h > g_height) h = g_height - y;
    if (w <= 0 || h <= 0) return false;
    std::vector<uint8_t> bgra;
    if (g_method == "wgc") {
        if (!g_gpuFrame) return false;
        if (!copyTextureRect(g_gpuFrame, x + g_cropX, y + g_cropY, w, h, bgra)) return false;
    } else {
        if (g_frame.size() < (size_t)g_width * (size_t)g_height * 4) return false;
        bgra.resize((size_t)w * (size_t)h * 4);
        for (int row = 0; row < h; row++) {
            const uint8_t* src = g_frame.data() + (((size_t)(y + row) * (size_t)g_width) + (size_t)x) * 4;
            memcpy(bgra.data() + (size_t)row * (size_t)w * 4, src, (size_t)w * 4);
        }
    }
    rgba.resize(bgra.size());
    for (size_t i = 0; i < bgra.size(); i += 4) {
        rgba[i] = bgra[i + 2];
        rgba[i + 1] = bgra[i + 1];
        rgba[i + 2] = bgra[i];
        rgba[i + 3] = 255;
    }
    return true;
}

static void writeReply(const char* header, const uint8_t* bytes, size_t count) {
    fwrite(header, 1, strlen(header), stdout);
    fputc('\n', stdout);
    if (count) fwrite(bytes, 1, count, stdout);
    fflush(stdout);
}

static void replyError(const std::string& message) {
    std::string line = "ERR " + message;
    writeReply(line.c_str(), nullptr, 0);
}

static std::string infoJson() {
    char buf[512];
    snprintf(buf, sizeof(buf),
        "{\"method\":\"%s\",\"width\":%d,\"height\":%d,\"x\":%d,\"y\":%d,\"dpi\":%u,\"dpiScale\":%.3f,\"captureMs\":%.2f,\"gapMs\":%.2f}",
        g_method.c_str(), g_width, g_height, g_screenX, g_screenY, g_dpi, g_dpi / 96.0, g_lastCaptureMs, g_maxGapMs);
    return buf;
}

static bool attachTitle(const std::string& title) {
    releaseWgc();
    releaseDup();
    g_frame.clear();
    g_previous.clear();
    g_method = "none";
    g_error.clear();
    g_maxGapMs = 0;
    g_lastFrameQpc = 0;
    int wideLen = MultiByteToWideChar(CP_UTF8, 0, title.c_str(), -1, nullptr, 0);
    std::wstring wide(wideLen, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, title.c_str(), -1, wide.data(), wideLen);
    HWND hwnd = findGameWindow(wide.c_str());
    if (!hwnd) {
        g_error = "The game window was not found";
        return false;
    }
    int x, y, w, h;
    UINT dpi;
    if (!clientGeometry(hwnd, &x, &y, &w, &h, &dpi)) {
        g_error = "The game window is minimized or too small";
        return false;
    }
    g_hwnd = hwnd;
    g_screenX = x;
    g_screenY = y;
    g_dpi = dpi;
    diag("attach window found", 1);
    if (!g_duplicationOnly && startWgc(hwnd)) {
        g_method = "wgc";
        fitClientCrop();
        diag("attach wgc", 1);
        return true;
    }
    std::string wgcError = g_duplicationOnly ? "duplication-only mode" : g_error;
    diag(g_duplicationOnly ? "duplication-only attach" : "WGC attach failed, trying duplication", 1);
    if (startDuplication(hwnd)) {
        DWORD started = GetTickCount();
        bool got = false;
        while (GetTickCount() - started < 1500) {
            if (pullDuplicationFrame(100) && !g_frame.empty()) {
                got = true;
                break;
            }
            Sleep(10);
        }
        if (got) {
            g_method = "duplication";
            diag("attach duplication", 1);
            g_stepLog = false;
            return true;
        }
    }
    g_error = wgcError + "; " + g_error;
    g_method = "none";
    return false;
}

static std::vector<std::string> split(const std::string& line) {
    std::vector<std::string> parts;
    std::string current;
    for (char ch : line) {
        if (ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n') {
            if (!current.empty()) { parts.push_back(current); current.clear(); }
        } else current.push_back(ch);
    }
    if (!current.empty()) parts.push_back(current);
    return parts;
}

int main(int argc, char** argv) {
    for (int i = 1; i < argc; i++) {
        if (argv[i] && strcmp(argv[i], "--duplication") == 0) g_duplicationOnly = true;
    }
    SetUnhandledExceptionFilter(crashFilter);
    SetPriorityClass(GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS);
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    QueryPerformanceFrequency(&g_qpcFreq);
    HMODULE user32 = GetModuleHandleW(L"user32.dll");
    if (user32) {
        typedef BOOL (WINAPI *SetCtx)(DPI_AWARENESS_CONTEXT);
        auto setCtx = (SetCtx)GetProcAddress(user32, "SetProcessDpiAwarenessContext");
        if (!setCtx || !setCtx(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)) SetProcessDPIAware();
    }
    HRESULT ro = RoInitialize(RO_INIT_MULTITHREADED);
    if (FAILED(ro) && ro != RPC_E_CHANGED_MODE) {
        fprintf(stderr, "RoInitialize failed\n");
    }
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
    setvbuf(stdout, nullptr, _IONBF, 0);
    openLog();
    if (g_duplicationOnly) diag("duplication-only mode", 1);
    if (FAILED(ro) && ro != RPC_E_CHANGED_MODE) diag("RoInitialize failed", ro);
    else diag("RoInitialize", ro);

    char line[8192];
    while (fgets(line, sizeof(line), stdin)) {
        std::lock_guard<std::mutex> guard(g_lock);
        auto parts = split(line);
        if (parts.empty()) continue;
        const std::string& cmd = parts[0];
        if (cmd == "QUIT") break;
        if (cmd == "PING") {
            writeReply("OK 0 {\"pong\":true}", nullptr, 0);
            continue;
        }
        if (cmd == "BINTEST") {
            static const uint8_t payload[] = {0x0A, 0x0D, 0x1A, 0x00, 0xFF, 0x0A, 0x0D, 0x1A};
            writeReply("OK 8 {\"bintest\":true}", payload, sizeof(payload));
            continue;
        }
        if (cmd == "ATTACH" && parts.size() >= 2) {
            std::string title = parts[1];
            for (size_t i = 2; i < parts.size(); i++) title += " " + parts[i];
            if (!attachTitle(title)) replyError(g_error);
            else {
                std::string header = "OK 0 " + infoJson();
                writeReply(header.c_str(), nullptr, 0);
            }
            continue;
        }
        if (cmd == "DETACH") {
            releaseWgc();
            releaseDup();
            g_method = "none";
            g_hwnd = nullptr;
            writeReply("OK 0 {\"detached\":true}", nullptr, 0);
            continue;
        }
        if (cmd == "MASK") {
            g_masks.clear();
            for (size_t i = 1; i + 3 < parts.size(); i += 4) {
                g_masks.push_back({atoi(parts[i].c_str()), atoi(parts[i+1].c_str()), atoi(parts[i+2].c_str()), atoi(parts[i+3].c_str())});
            }
            writeReply("OK 0 {\"masked\":true}", nullptr, 0);
            continue;
        }
        if (cmd == "TOPMOST" && parts.size() >= 2) {
            HWND overlay = (HWND)(uintptr_t)strtoull(parts[1].c_str(), nullptr, 10);
            BOOL ok = SetWindowPos(overlay, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
            writeReply(ok ? "OK 0 {\"topmost\":true}" : "OK 0 {\"topmost\":false}", nullptr, 0);
            continue;
        }
        if (cmd == "ABOVE" && parts.size() >= 2) {
            HWND overlay = (HWND)(uintptr_t)strtoull(parts[1].c_str(), nullptr, 10);
            bool above = false;
            if (g_hwnd && overlay) {
                HWND walk = overlay;
                for (int i = 0; i < 64 && walk; i++) {
                    walk = GetWindow(walk, GW_HWNDPREV);
                    if (walk == g_hwnd) { above = false; break; }
                    if (!walk) { above = true; break; }
                }
                // If the game is not found above the overlay, the overlay is above the game
                // only when walking toward the top never hits the game first... The loop
                // above treats "never saw the game" as above. Also accept an explicit hit.
                HWND cursor = GetTopWindow(nullptr);
                bool sawOverlay = false;
                bool sawGame = false;
                for (int i = 0; i < 512 && cursor; i++) {
                    if (cursor == overlay) sawOverlay = true;
                    if (cursor == g_hwnd) { sawGame = true; break; }
                    cursor = GetWindow(cursor, GW_HWNDNEXT);
                }
                above = sawOverlay && sawGame;
            }
            char buf[64];
            snprintf(buf, sizeof(buf), "OK 0 {\"above\":%s}", above ? "true" : "false");
            writeReply(buf, nullptr, 0);
            continue;
        }
        if (cmd == "INFO" || cmd == "RECT" || cmd == "FRAME" || cmd == "SAMPLE") {
            if (g_method == "none" || !g_hwnd) {
                replyError("Capture is not attached");
                continue;
            }
            int x, y, w, h;
            UINT dpi;
            if (clientGeometry(g_hwnd, &x, &y, &w, &h, &dpi)) {
                if (w != g_width || h != g_height || dpi != g_dpi) {
                    std::string title = "Path of Exile 2";
                    attachTitle(title);
                } else {
                    g_screenX = x;
                    g_screenY = y;
                }
            }
            if (!refreshFrame()) {
                replyError(g_error.empty() ? "No frame" : g_error);
                continue;
            }
            if (cmd == "INFO") {
                std::string header = "OK 0 " + infoJson();
                writeReply(header.c_str(), nullptr, 0);
                continue;
            }
            std::vector<uint8_t> rgba;
            int rx = 0, ry = 0, rw = g_width, rh = g_height;
            if (cmd == "RECT" && parts.size() >= 5) {
                rx = atoi(parts[1].c_str());
                ry = atoi(parts[2].c_str());
                rw = atoi(parts[3].c_str());
                rh = atoi(parts[4].c_str());
            }
            if (cmd == "SAMPLE") {
                std::vector<uint8_t> pixels;
                for (size_t i = 1; i < parts.size(); i++) {
                    int sx = 0, sy = 0;
                    if (sscanf(parts[i].c_str(), "%d,%d", &sx, &sy) != 2) continue;
                    std::vector<uint8_t> one;
                    if (!readRect(sx, sy, 1, 1, one)) one = {0, 0, 0, 255};
                    pixels.insert(pixels.end(), one.begin(), one.end());
                }
                char header[256];
                std::string json = infoJson();
                snprintf(header, sizeof(header), "OK %zu %s", pixels.size(), json.c_str());
                writeReply(header, pixels.data(), pixels.size());
                continue;
            }
            if (!readRect(rx, ry, rw, rh, rgba)) {
                replyError("The requested rectangle could not be read");
                continue;
            }
            // Report the rectangle that was actually read.
            if (rx < 0) rx = 0;
            if (ry < 0) ry = 0;
            if (rx + rw > g_width) rw = g_width - rx;
            if (ry + rh > g_height) rh = g_height - ry;
            char header[640];
            snprintf(header, sizeof(header),
                "OK %zu {\"method\":\"%s\",\"width\":%d,\"height\":%d,\"x\":%d,\"y\":%d,\"dpi\":%u,\"dpiScale\":%.3f,\"captureMs\":%.2f,\"gapMs\":%.2f,\"rectX\":%d,\"rectY\":%d,\"rectW\":%d,\"rectH\":%d}",
                rgba.size(), g_method.c_str(), g_width, g_height, g_screenX, g_screenY, g_dpi, g_dpi / 96.0,
                g_lastCaptureMs, g_maxGapMs, rx, ry, rw, rh);
            writeReply(header, rgba.data(), rgba.size());
            continue;
        }
        replyError("Unknown command");
    }
    releaseWgc();
    releaseDup();
    releaseDevice();
    diag("helper exit", 1);
    if (g_log) fclose(g_log);
    RoUninitialize();
    return 0;
}
