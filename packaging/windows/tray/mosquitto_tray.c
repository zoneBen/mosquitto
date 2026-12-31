/*
 * Mosquitto Windows 系统托盘程序
 *
 * 在任务栏通知区域显示 Mosquitto Broker 服务运行状态，并提供右键菜单控制：
 * 启动/停止/重启服务、打开管理后台、查看日志与配置目录。
 *
 * 编译（MSVC）：
 *   cl /nologo /O2 /W3 /utf-8 /DUNICODE /D_UNICODE mosquitto_tray.c ^
 *      /Fe:mosquitto_tray.exe user32.lib shell32.lib advapi32.lib gdi32.lib
 */

#define _WIN32_WINNT 0x0601
#define WIN32_LEAN_AND_MEAN

#include <windows.h>
#include <shellapi.h>
#include <strsafe.h>
#include <wchar.h>

#ifdef _MSC_VER
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "gdi32.lib")
#endif

#ifndef APP_VERSION_STR
#  include "version.h"
#endif

#define TRAY_ICON_ID 1
#define WM_TRAYICON (WM_APP + 1)
#define WM_TRAY_OPEN_ADMIN (WM_APP + 2)
#define TIMER_STATUS_ID 1
#define TIMER_INTERVAL_MS 2000

#define IDM_OPEN_ADMIN 1001
#define IDM_START_SERVICE 1002
#define IDM_STOP_SERVICE 1003
#define IDM_RESTART_SERVICE 1004
#define IDM_OPEN_LOGS 1005
#define IDM_OPEN_ETC 1006
#define IDM_EXIT 1007
#define IDM_ABOUT 1008
#define IDM_AUTOSTART 1009

#define RUN_REG_PATH L"Software\\Microsoft\\Windows\\CurrentVersion\\Run"
#define RUN_REG_VALUE L"MosquittoTray"

typedef enum {
    SVC_UNKNOWN = 0,
    SVC_NOT_INSTALLED,
    SVC_STOPPED,
    SVC_RUNNING,
    SVC_PENDING
} SvcState;

typedef struct {
    HWND hwnd;
    HICON iconRunning;
    HICON iconStopped;
    HICON iconUnknown;
    BOOL iconAdded;
    UINT uIconId;
    SvcState lastState;
    BOOL hasLastState;
    BOOL pendingRestart;
    wchar_t exePath[MAX_PATH];
    wchar_t binDir[MAX_PATH];
    wchar_t appDir[MAX_PATH];
} AppState;

static AppState g_app;
static const wchar_t *g_serviceName = L"mosquitto";

static void show_error(const wchar_t *title, const wchar_t *message)
{
    MessageBoxW(NULL, message, title, MB_ICONERROR | MB_OK);
}

static SvcState query_service_state(void)
{
    SC_HANDLE scm;
    SC_HANDLE svc;
    SERVICE_STATUS_PROCESS ssp;
    DWORD bytesNeeded;
    DWORD err;
    SvcState result = SVC_UNKNOWN;

    scm = OpenSCManagerW(NULL, NULL, SC_MANAGER_CONNECT);
    if(!scm){
        return SVC_UNKNOWN;
    }
    svc = OpenServiceW(scm, g_serviceName, SERVICE_QUERY_STATUS);
    if(!svc){
        err = GetLastError();
        CloseServiceHandle(scm);
        if(err == ERROR_SERVICE_DOES_NOT_EXIST){
            return SVC_NOT_INSTALLED;
        }
        return SVC_UNKNOWN;
    }
    if(QueryServiceStatusEx(svc, SC_STATUS_PROCESS_INFO, (LPBYTE)&ssp, sizeof(ssp), &bytesNeeded)){
        switch(ssp.dwCurrentState){
            case SERVICE_RUNNING:
                result = SVC_RUNNING;
                break;
            case SERVICE_STOPPED:
                result = SVC_STOPPED;
                break;
            case SERVICE_START_PENDING:
            case SERVICE_STOP_PENDING:
            case SERVICE_CONTINUE_PENDING:
            case SERVICE_PAUSE_PENDING:
                result = SVC_PENDING;
                break;
            default:
                result = SVC_UNKNOWN;
                break;
        }
    }
    CloseServiceHandle(svc);
    CloseServiceHandle(scm);
    return result;
}

static const wchar_t *service_state_text(SvcState state)
{
    switch(state){
        case SVC_NOT_INSTALLED:
            return L"未安装";
        case SVC_STOPPED:
            return L"已停止";
        case SVC_RUNNING:
            return L"运行中";
        case SVC_PENDING:
            return L"状态切换中…";
        default:
            return L"未知";
    }
}

static BOOL start_service_now(DWORD *outErr)
{
    SC_HANDLE scm;
    SC_HANDLE svc;
    BOOL ok = FALSE;
    DWORD err = 0;

    scm = OpenSCManagerW(NULL, NULL, SC_MANAGER_CONNECT);
    if(!scm){
        if(outErr) *outErr = GetLastError();
        return FALSE;
    }
    svc = OpenServiceW(scm, g_serviceName, SERVICE_START | SERVICE_QUERY_STATUS);
    if(!svc){
        err = GetLastError();
        CloseServiceHandle(scm);
        if(outErr) *outErr = err;
        return FALSE;
    }
    if(StartServiceW(svc, 0, NULL)){
        ok = TRUE;
    }else{
        err = GetLastError();
        if(err == ERROR_SERVICE_ALREADY_RUNNING){
            ok = TRUE;
        }else{
            if(outErr) *outErr = err;
        }
    }
    CloseServiceHandle(svc);
    CloseServiceHandle(scm);
    return ok;
}

static BOOL stop_service_now(DWORD *outErr)
{
    SC_HANDLE scm;
    SC_HANDLE svc;
    SERVICE_STATUS status;
    BOOL ok = FALSE;
    DWORD err = 0;

    scm = OpenSCManagerW(NULL, NULL, SC_MANAGER_CONNECT);
    if(!scm){
        if(outErr) *outErr = GetLastError();
        return FALSE;
    }
    svc = OpenServiceW(scm, g_serviceName, SERVICE_STOP | SERVICE_QUERY_STATUS);
    if(!svc){
        err = GetLastError();
        CloseServiceHandle(scm);
        if(outErr) *outErr = err;
        return FALSE;
    }
    if(ControlService(svc, SERVICE_CONTROL_STOP, &status)){
        ok = TRUE;
    }else{
        err = GetLastError();
        if(err == ERROR_SERVICE_NOT_ACTIVE){
            ok = TRUE;
        }else{
            if(outErr) *outErr = err;
        }
    }
    CloseServiceHandle(svc);
    CloseServiceHandle(scm);
    return ok;
}

static BOOL restart_service_blocking(DWORD *outErr)
{
    SvcState state = query_service_state();
    int i;

    if(state == SVC_NOT_INSTALLED){
        if(outErr) *outErr = ERROR_SERVICE_DOES_NOT_EXIST;
        return FALSE;
    }
    if(state == SVC_STOPPED || state == SVC_UNKNOWN){
        return start_service_now(outErr);
    }
    if(!stop_service_now(outErr)){
        return FALSE;
    }
    for(i = 0; i < 60; i++){
        Sleep(500);
        state = query_service_state();
        if(state == SVC_STOPPED){
            return start_service_now(outErr);
        }
    }
    if(outErr) *outErr = ERROR_TIMEOUT;
    return FALSE;
}

static void request_elevated_action(HWND hwnd, const wchar_t *argument)
{
    HINSTANCE result;
    (void)hwnd;
    result = ShellExecuteW(NULL, L"runas", g_app.exePath, argument, NULL, SW_HIDE);
    if((INT_PTR)result <= 32){
        show_error(L"Mosquitto", L"需要管理员权限才能控制 Mosquitto 服务，请以管理员身份运行本程序。");
    }
}

static void open_admin_console(void)
{
    ShellExecuteW(NULL, L"open", L"http://127.0.0.1:9883/", NULL, NULL, SW_SHOWNORMAL);
}

static void open_app_subdir(const wchar_t *subdir)
{
    wchar_t path[MAX_PATH];
    StringCchPrintfW(path, MAX_PATH, L"%s\\%s", g_app.appDir, subdir);
    ShellExecuteW(NULL, L"open", path, NULL, NULL, SW_SHOWNORMAL);
}

static BOOL run_value_exists(HKEY root)
{
    HKEY key;
    LONG rc;

    if(RegOpenKeyExW(root, RUN_REG_PATH, 0, KEY_QUERY_VALUE, &key) != ERROR_SUCCESS){
        return FALSE;
    }
    rc = RegQueryValueExW(key, RUN_REG_VALUE, NULL, NULL, NULL, NULL);
    RegCloseKey(key);
    return rc == ERROR_SUCCESS;
}

static BOOL autostart_is_enabled(void)
{
    return run_value_exists(HKEY_CURRENT_USER) || run_value_exists(HKEY_LOCAL_MACHINE);
}

static LONG set_run_value(HKEY root, const wchar_t *command)
{
    HKEY key;
    LONG rc;

    rc = RegCreateKeyExW(root, RUN_REG_PATH, 0, NULL, 0, KEY_SET_VALUE, NULL, &key, NULL);
    if(rc != ERROR_SUCCESS){
        return rc;
    }
    if(command){
        rc = RegSetValueExW(key, RUN_REG_VALUE, 0, REG_SZ, (const BYTE *)command,
                (DWORD)((wcslen(command) + 1) * sizeof(wchar_t)));
    }else{
        rc = RegDeleteValueW(key, RUN_REG_VALUE);
        if(rc == ERROR_FILE_NOT_FOUND){
            rc = ERROR_SUCCESS;
        }
    }
    RegCloseKey(key);
    return rc;
}

static LONG delete_run_value(HKEY root)
{
    return set_run_value(root, NULL);
}

static void handle_toggle_autostart(void)
{
    if(!autostart_is_enabled()){
        wchar_t command[MAX_PATH + 8];
        LONG rc;
        StringCchPrintfW(command, MAX_PATH + 8, L"\"%s\"", g_app.exePath);
        rc = set_run_value(HKEY_CURRENT_USER, command);
        if(rc != ERROR_SUCCESS){
            wchar_t msg[256];
            StringCchPrintfW(msg, 256, L"设置开机自启失败（错误码 %ld）。", rc);
            show_error(L"Mosquitto", msg);
        }
        return;
    }

    {
        BOOL hklmExists = run_value_exists(HKEY_LOCAL_MACHINE);
        LONG hkcuRc = delete_run_value(HKEY_CURRENT_USER);
        if(hkcuRc != ERROR_SUCCESS){
            wchar_t msg[256];
            StringCchPrintfW(msg, 256, L"取消开机自启失败（错误码 %ld）。", hkcuRc);
            show_error(L"Mosquitto", msg);
        }else if(hklmExists){
            LONG hklmRc = delete_run_value(HKEY_LOCAL_MACHINE);
            if(hklmRc == ERROR_ACCESS_DENIED){
                /* Legacy versions stored the entry under HKLM; requires elevation. */
                request_elevated_action(g_app.hwnd, L"--remove-autostart");
            }else if(hklmRc != ERROR_SUCCESS){
                wchar_t msg[256];
                StringCchPrintfW(msg, 256, L"取消开机自启失败（错误码 %ld）。", hklmRc);
                show_error(L"Mosquitto", msg);
            }
        }
    }
}

static void load_icons(void)
{
    int cx = GetSystemMetrics(SM_CXSMICON);
    int cy = GetSystemMetrics(SM_CYSMICON);
    wchar_t path[MAX_PATH];

    StringCchPrintfW(path, MAX_PATH, L"%s\\tray-running.ico", g_app.binDir);
    g_app.iconRunning = (HICON)LoadImageW(NULL, path, IMAGE_ICON, cx, cy, LR_LOADFROMFILE);
    StringCchPrintfW(path, MAX_PATH, L"%s\\tray-stopped.ico", g_app.binDir);
    g_app.iconStopped = (HICON)LoadImageW(NULL, path, IMAGE_ICON, cx, cy, LR_LOADFROMFILE);
    StringCchPrintfW(path, MAX_PATH, L"%s\\tray-unknown.ico", g_app.binDir);
    g_app.iconUnknown = (HICON)LoadImageW(NULL, path, IMAGE_ICON, cx, cy, LR_LOADFROMFILE);

    if(!g_app.iconRunning) g_app.iconRunning = LoadIconW(NULL, IDI_APPLICATION);
    if(!g_app.iconStopped) g_app.iconStopped = LoadIconW(NULL, IDI_WARNING);
    if(!g_app.iconUnknown) g_app.iconUnknown = LoadIconW(NULL, IDI_QUESTION);
}

static void update_tray(SvcState state, BOOL allowBalloon)
{
    NOTIFYICONDATAW nid;
    HICON icon;
    wchar_t tip[128];
    SvcState displayState = state;

    if(state == SVC_PENDING && g_app.hasLastState){
        displayState = g_app.lastState;
    }
    switch(displayState){
        case SVC_RUNNING:
            icon = g_app.iconRunning;
            break;
        case SVC_STOPPED:
            icon = g_app.iconStopped;
            break;
        default:
            icon = g_app.iconUnknown;
            break;
    }

    switch(state){
        case SVC_RUNNING:
            StringCchCopyW(tip, 128, L"Mosquitto：运行中\n管理后台：http://127.0.0.1:9883/");
            break;
        case SVC_STOPPED:
            StringCchCopyW(tip, 128, L"Mosquitto：已停止");
            break;
        case SVC_NOT_INSTALLED:
            StringCchCopyW(tip, 128, L"Mosquitto：服务未安装");
            break;
        case SVC_PENDING:
            StringCchCopyW(tip, 128, L"Mosquitto：状态切换中…");
            break;
        default:
            StringCchCopyW(tip, 128, L"Mosquitto：状态未知");
            break;
    }

    ZeroMemory(&nid, sizeof(nid));
    nid.cbSize = sizeof(NOTIFYICONDATAW);
    nid.hWnd = g_app.hwnd;
    nid.uID = TRAY_ICON_ID;
    nid.uFlags = NIF_ICON | NIF_TIP | NIF_MESSAGE;
    nid.uCallbackMessage = WM_TRAYICON;
    nid.hIcon = icon;
    StringCchCopyW(nid.szTip, 128, tip);

    if(!g_app.iconAdded){
        if(Shell_NotifyIconW(NIM_ADD, &nid)){
            g_app.iconAdded = TRUE;
            g_app.uIconId = TRAY_ICON_ID;
        }
        return;
    }

    if(allowBalloon && g_app.hasLastState && state != g_app.lastState
            && (state == SVC_RUNNING || state == SVC_STOPPED || state == SVC_NOT_INSTALLED)){
        nid.uFlags |= NIF_INFO;
        StringCchCopyW(nid.szInfoTitle, 64, L"Mosquitto 服务");
        StringCchPrintfW(nid.szInfo, 256, L"服务状态：%s", service_state_text(state));
        nid.dwInfoFlags = (state == SVC_RUNNING) ? NIIF_INFO : NIIF_WARNING;
        nid.uTimeout = 3000;
        if(state == SVC_RUNNING){
            nid.hIcon = g_app.iconRunning;
        }else if(state == SVC_STOPPED){
            nid.hIcon = g_app.iconStopped;
        }
    }
    Shell_NotifyIconW(NIM_MODIFY, &nid);
}

static void refresh_status(BOOL allowBalloon)
{
    SvcState state = query_service_state();

    if(g_app.pendingRestart){
        if(state == SVC_STOPPED){
            g_app.pendingRestart = FALSE;
            if(!start_service_now(NULL)){
                request_elevated_action(g_app.hwnd, L"--start-service");
            }
            state = query_service_state();
        }else if(state == SVC_NOT_INSTALLED){
            g_app.pendingRestart = FALSE;
        }
    }

    update_tray(state, allowBalloon);
    g_app.lastState = state;
    g_app.hasLastState = TRUE;
}

static void handle_control_start(void)
{
    DWORD err = 0;
    if(!start_service_now(&err)){
        if(err == ERROR_ACCESS_DENIED){
            request_elevated_action(g_app.hwnd, L"--start-service");
        }else if(err == ERROR_SERVICE_DOES_NOT_EXIST){
            show_error(L"Mosquitto", L"Mosquitto 服务未安装，请重新运行安装程序。");
        }else{
            wchar_t msg[256];
            StringCchPrintfW(msg, 256, L"启动 Mosquitto 服务失败（错误码 %lu）。", err);
            show_error(L"Mosquitto", msg);
        }
    }
    refresh_status(TRUE);
}

static void handle_control_stop(void)
{
    DWORD err = 0;
    if(!stop_service_now(&err)){
        if(err == ERROR_ACCESS_DENIED){
            request_elevated_action(g_app.hwnd, L"--stop-service");
        }else{
            wchar_t msg[256];
            StringCchPrintfW(msg, 256, L"停止 Mosquitto 服务失败（错误码 %lu）。", err);
            show_error(L"Mosquitto", msg);
        }
    }
    refresh_status(TRUE);
}

static void handle_control_restart(void)
{
    SvcState state = query_service_state();
    DWORD err = 0;
    if(state == SVC_NOT_INSTALLED){
        show_error(L"Mosquitto", L"Mosquitto 服务未安装，请重新运行安装程序。");
        return;
    }
    if(state == SVC_STOPPED){
        handle_control_start();
        return;
    }
    /* Try a non-blocking stop first; if access is denied use the elevated helper. */
    if(!stop_service_now(&err)){
        if(err == ERROR_ACCESS_DENIED){
            request_elevated_action(g_app.hwnd, L"--restart-service");
        }else{
            wchar_t msg[256];
            StringCchPrintfW(msg, 256, L"重启 Mosquitto 服务失败（错误码 %lu）。", err);
            show_error(L"Mosquitto", msg);
        }
        refresh_status(TRUE);
        return;
    }
    g_app.pendingRestart = TRUE;
    refresh_status(TRUE);
}

static void handle_command(UINT cmd)
{
    switch(cmd){
        case IDM_OPEN_ADMIN:
            open_admin_console();
            break;
        case IDM_START_SERVICE:
            handle_control_start();
            break;
        case IDM_STOP_SERVICE:
            handle_control_stop();
            break;
        case IDM_RESTART_SERVICE:
            handle_control_restart();
            break;
        case IDM_OPEN_LOGS:
            open_app_subdir(L"logs");
            break;
        case IDM_OPEN_ETC:
            open_app_subdir(L"etc");
            break;
        case IDM_ABOUT:
            {
                wchar_t about[512];
                StringCchPrintfW(about, 512,
                        L"Mosquitto 管理后台托盘程序\n\n作者：小葱\n邮箱：zh-lei@foxmail.com\n集成版版本：%hs\n基于 Mosquitto 2.1.4",
                        APP_VERSION_STR);
                MessageBoxW(NULL, about, L"关于", MB_ICONINFORMATION | MB_OK);
            }
            break;
        case IDM_AUTOSTART:
            handle_toggle_autostart();
            break;
        case IDM_EXIT:
            DestroyWindow(g_app.hwnd);
            break;
        default:
            break;
    }
}

static void show_tray_menu(HWND hwnd)
{
    HMENU menu;
    POINT pt;
    SvcState state;
    wchar_t statusText[96];
    int cmd;

    state = query_service_state();
    menu = CreatePopupMenu();
    if(!menu) return;

    StringCchPrintfW(statusText, 96, L"运行状态：%s", service_state_text(state));
    AppendMenuW(menu, MF_STRING | MF_DISABLED, 0, statusText);
    AppendMenuW(menu, MF_SEPARATOR, 0, NULL);
    AppendMenuW(menu, MF_STRING | ((state == SVC_STOPPED || state == SVC_NOT_INSTALLED) ? MF_GRAYED : 0),
            IDM_START_SERVICE, L"运行");
    AppendMenuW(menu, MF_STRING | ((state == SVC_RUNNING || state == SVC_PENDING) ? 0 : MF_GRAYED),
            IDM_STOP_SERVICE, L"停止");
    AppendMenuW(menu, MF_STRING | ((state == SVC_NOT_INSTALLED) ? MF_GRAYED : 0),
            IDM_RESTART_SERVICE, L"重启");
    AppendMenuW(menu, MF_SEPARATOR, 0, NULL);
    AppendMenuW(menu, MF_STRING, IDM_OPEN_ADMIN, L"打开管理后台");
    AppendMenuW(menu, MF_STRING, IDM_OPEN_LOGS, L"打开日志目录");
    AppendMenuW(menu, MF_STRING, IDM_OPEN_ETC, L"打开配置目录");
    AppendMenuW(menu, MF_SEPARATOR, 0, NULL);
    AppendMenuW(menu, MF_STRING | (autostart_is_enabled() ? MF_CHECKED : 0),
            IDM_AUTOSTART, L"开机自启");
    AppendMenuW(menu, MF_STRING, IDM_ABOUT, L"关于");
    AppendMenuW(menu, MF_STRING, IDM_EXIT, L"退出");

    SetMenuDefaultItem(menu, IDM_OPEN_ADMIN, FALSE);
    GetCursorPos(&pt);
    SetForegroundWindow(hwnd);
    cmd = TrackPopupMenu(menu, TPM_RIGHTBUTTON | TPM_RETURNCMD | TPM_NONOTIFY, pt.x, pt.y, 0, hwnd, NULL);
    PostMessageW(hwnd, WM_NULL, 0, 0);
    DestroyMenu(menu);

    if(cmd){
        handle_command((UINT)cmd);
    }
}

static LRESULT CALLBACK tray_wndproc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam)
{
    switch(msg){
        case WM_CREATE:
            g_app.hwnd = hwnd;
            /* The installer launches the tray elevated; allow the shell (medium IL)
             * to deliver tray callback messages under UIPI. */
            ChangeWindowMessageFilterEx(hwnd, WM_TRAYICON, MSGFLT_ALLOW, NULL);
            ChangeWindowMessageFilterEx(hwnd, WM_TRAY_OPEN_ADMIN, MSGFLT_ALLOW, NULL);
            refresh_status(FALSE);
            SetTimer(hwnd, TIMER_STATUS_ID, TIMER_INTERVAL_MS, NULL);
            return 0;

        case WM_TRAYICON:
            if(lParam == WM_RBUTTONUP || lParam == WM_CONTEXTMENU){
                show_tray_menu(hwnd);
            }else if(lParam == WM_LBUTTONUP || lParam == WM_LBUTTONDBLCLK){
                open_admin_console();
            }
            return 0;

        case WM_TRAY_OPEN_ADMIN:
            open_admin_console();
            return 0;

        case WM_TIMER:
            if(wParam == TIMER_STATUS_ID){
                refresh_status(TRUE);
            }
            return 0;

        case WM_CLOSE:
            DestroyWindow(hwnd);
            return 0;

        case WM_DESTROY:
            KillTimer(hwnd, TIMER_STATUS_ID);
            if(g_app.iconAdded){
                NOTIFYICONDATAW nid;
                ZeroMemory(&nid, sizeof(nid));
                nid.cbSize = sizeof(NOTIFYICONDATAW);
                nid.hWnd = hwnd;
                nid.uID = TRAY_ICON_ID;
                Shell_NotifyIconW(NIM_DELETE, &nid);
                g_app.iconAdded = FALSE;
            }
            PostQuitMessage(0);
            return 0;

        default:
            return DefWindowProcW(hwnd, msg, wParam, lParam);
    }
}

static void init_paths(void)
{
    wchar_t *slash;

    GetModuleFileNameW(NULL, g_app.exePath, MAX_PATH);
    StringCchCopyW(g_app.binDir, MAX_PATH, g_app.exePath);
    slash = wcsrchr(g_app.binDir, L'\\');
    if(slash){
        *slash = L'\0';
    }
    StringCchCopyW(g_app.appDir, MAX_PATH, g_app.binDir);
    slash = wcsrchr(g_app.appDir, L'\\');
    if(slash){
        *slash = L'\0';
    }
}

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE hPrevInstance, PWSTR lpCmdLine, int nCmdShow)
{
    WNDCLASSW wc;
    HWND hwnd;
    MSG msg;
    HANDLE mutex;
    HICON appIcon;

    (void)hPrevInstance;
    (void)nCmdShow;
    init_paths();

    /* Elevated helper modes used when the tray runs without administrator rights. */
    if(lpCmdLine && lpCmdLine[0]){
        DWORD err = 0;
        if(wcsstr(lpCmdLine, L"--start-service")){
            if(!start_service_now(&err)){
                show_error(L"Mosquitto", L"启动 Mosquitto 服务失败，请检查是否有管理员权限。");
                return 1;
            }
            return 0;
        }
        if(wcsstr(lpCmdLine, L"--stop-service")){
            if(!stop_service_now(&err)){
                show_error(L"Mosquitto", L"停止 Mosquitto 服务失败，请检查是否有管理员权限。");
                return 1;
            }
            return 0;
        }
        if(wcsstr(lpCmdLine, L"--restart-service")){
            if(!restart_service_blocking(&err)){
                show_error(L"Mosquitto", L"重启 Mosquitto 服务失败，请检查是否有管理员权限。");
                return 1;
            }
            return 0;
        }
        if(wcsstr(lpCmdLine, L"--remove-autostart")){
            if(delete_run_value(HKEY_LOCAL_MACHINE) != ERROR_SUCCESS){
                show_error(L"Mosquitto", L"取消开机自启失败，请检查是否有管理员权限。");
                return 1;
            }
            return 0;
        }
    }

    /* Single instance per user session; re-launch opens the admin console. */
    mutex = CreateMutexW(NULL, TRUE, L"Local\\MosquittoTrayApplication");
    if(mutex && GetLastError() == ERROR_ALREADY_EXISTS){
        HWND existing = FindWindowW(L"MosquittoTrayHiddenWindow", NULL);
        if(existing){
            PostMessageW(existing, WM_TRAY_OPEN_ADMIN, 0, 0);
        }
        CloseHandle(mutex);
        return 0;
    }

    load_icons();
    appIcon = g_app.iconRunning;

    ZeroMemory(&wc, sizeof(wc));
    wc.lpfnWndProc = tray_wndproc;
    wc.hInstance = hInstance;
    wc.lpszClassName = L"MosquittoTrayHiddenWindow";
    wc.hIcon = appIcon;
    if(!RegisterClassW(&wc)){
        return 1;
    }

    hwnd = CreateWindowExW(0, wc.lpszClassName, L"Mosquitto 托盘", 0,
            0, 0, 0, 0, NULL, NULL, hInstance, NULL);
    if(!hwnd){
        return 1;
    }

    while(GetMessageW(&msg, NULL, 0, 0) > 0){
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    if(mutex){
        ReleaseMutex(mutex);
        CloseHandle(mutex);
    }
    return 0;
}
