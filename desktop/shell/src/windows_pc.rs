//! What is asked of Windows itself.
use windows::{
    Win32::{
        Foundation::{CloseHandle, HWND, RECT},
        Globalization::GetUserDefaultUILanguage,
        Graphics::Gdi::{CreateRectRgn, DeleteObject, GetMonitorInfoW, GetWindowRgnBox, MONITOR_DEFAULTTOPRIMARY, MONITORINFO, MonitorFromWindow, SetWindowRgn},
        System::Threading::{CreateMutexW, OpenMutexW, SYNCHRONIZATION_SYNCHRONIZE},
        UI::{
            Shell::{QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN, SHQueryUserNotificationState, ShellExecuteW},
            WindowsAndMessaging::{
                GWL_EXSTYLE, GWL_STYLE, GetClassNameW, GetForegroundWindow, GetWindowLongPtrW, GetWindowRect, HWND_TOPMOST, IDYES, MB_DEFBUTTON2, MB_ICONWARNING, MB_SETFOREGROUND,
                MB_TOPMOST, MB_YESNO, MessageBoxW, SW_SHOWNORMAL, SWP_NOACTIVATE, SetWindowLongPtrW, SetWindowPos, WS_CAPTION, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
            },
        },
    },
    core::{HSTRING, w},
};
use winreg::{
    RegKey,
    enums::{HKEY_CURRENT_USER, KEY_ALL_ACCESS},
};

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

/// The language of Windows itself, as its number.
pub fn language() -> u16 {
    unsafe { GetUserDefaultUILanguage() }
}
/// Opens a page or a folder with the program that the owner uses for it.
pub fn open(what: &str) {
    unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(what), None, None, SW_SHOWNORMAL) };
}
/// « No » is the answer of the Enter key.
pub fn ask(title: &str, text: &str) -> bool {
    unsafe { MessageBoxW(None, &HSTRING::from(text), &HSTRING::from(title), MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2 | MB_SETFOREGROUND | MB_TOPMOST) == IDYES }
}
/// A film, a game, a presentation: nothing should float above it.
pub fn full_screen() -> bool {
    // Windows has an answer of its own for a window that covers the screen, but it can stay true long after.
    covers_main_screen(unsafe { GetForegroundWindow() })
        || unsafe { SHQueryUserNotificationState() }.is_ok_and(|s| [QUNS_RUNNING_D3D_FULL_SCREEN, QUNS_PRESENTATION_MODE].contains(&s))
}
/// The island is only on the main screen. A window that is only maximised keeps its title bar.
fn covers_main_screen(window: HWND) -> bool {
    let mut screen = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    let (mut at, mut class) = (RECT::default(), [0u16; 32]);
    let style = unsafe { GetWindowLongPtrW(window, GWL_STYLE) } as u32;
    let known = unsafe { GetMonitorInfoW(MonitorFromWindow(HWND::default(), MONITOR_DEFAULTTOPRIMARY), &mut screen).as_bool() && GetWindowRect(window, &mut at).is_ok() };
    let length = unsafe { GetClassNameW(window, &mut class) } as usize;
    let desktop = ["Progman", "WorkerW"].contains(&String::from_utf16_lossy(&class[..length]).as_str());
    let all = screen.rcMonitor;
    known && !desktop && style & WS_CAPTION.0 != WS_CAPTION.0 && at.left <= all.left && at.top <= all.top && at.right >= all.right && at.bottom >= all.bottom
}
/// Never takes the keyboard, and stays out of Alt+Tab.
pub fn float(window: HWND) {
    unsafe {
        let style = GetWindowLongPtrW(window, GWL_EXSTYLE);
        SetWindowLongPtrW(window, GWL_EXSTYLE, (style | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW).0 as isize) & !(WS_EX_APPWINDOW.0 as isize));
    }
}
/// Place and size together, so that the window never shows in between. In real points of the screen.
/// Only `seen`, a part of the window, is drawn and takes the mouse: the rest lets it through.
pub fn place(window: HWND, x: i32, y: i32, side: i32, seen: RECT) {
    unsafe {
        let region = CreateRectRgn(seen.left, seen.top, seen.right, seen.bottom);
        // Windows keeps the region, unless it refuses it.
        if SetWindowRgn(window, Some(region), true) == 0 {
            let _ = DeleteObject(region.into());
        }
        let _ = SetWindowPos(window, Some(HWND_TOPMOST), x, y, side, side, SWP_NOACTIVATE);
    }
}
/// The part of the window that is drawn.
pub fn seen(window: HWND) -> RECT {
    let mut seen = RECT::default();
    unsafe { GetWindowRgnBox(window, &mut seen) };
    seen
}

fn mark(id: &str) -> HSTRING {
    HSTRING::from(format!(r"Local\{id}.open"))
}
/// Held until this program ends: the installer waits for that.
pub fn say_open(id: &str) {
    let _ = unsafe { CreateMutexW(None, false, &mark(id)) }.map(std::mem::forget);
}
pub fn is_open(id: &str) -> bool {
    match unsafe { OpenMutexW(SYNCHRONIZATION_SYNCHRONIZE, false, &mark(id)) } {
        Ok(found) => {
            let _ = unsafe { CloseHandle(found) };
            true
        }
        Err(_) => false,
    }
}

/// Windows shows alerts under a name and an icon that it knows.
pub fn name_alerts(id: &str, name: &str, icon: &str) {
    if let Ok((key, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(format!(r"Software\Classes\AppUserModelId\{id}")) {
        let _ = key.set_value("DisplayName", &name);
        let _ = key.set_value("IconUri", &icon);
    }
}
pub fn starts_with_windows(id: &str) -> bool {
    RegKey::predef(HKEY_CURRENT_USER).open_subkey(RUN).and_then(|k| k.get_value::<String, _>(id)).is_ok()
}
pub fn start_with_windows(id: &str, wanted: bool) -> std::io::Result<()> {
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN, KEY_ALL_ACCESS)?;
    if wanted {
        return key.set_value(id, &format!("\"{}\" --hidden", std::env::current_exe()?.display()));
    }
    match key.delete_value(id) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}
