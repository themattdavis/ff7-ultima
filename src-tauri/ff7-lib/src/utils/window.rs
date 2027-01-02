//! Finds the game's window and keeps another window (the world map mesh overlay) exactly on top of it.
//! Only positions windows, never touches the game itself.

use winapi::shared::minwindef::{BOOL, DWORD, FALSE, LPARAM, TRUE};
use winapi::shared::windef::{HWND, POINT, RECT};
use winapi::um::winuser::*;

struct FindWindow {
    pid: DWORD,
    best: HWND,
    best_area: i64,
}

unsafe extern "system" fn find_window_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let search = &mut *(lparam as *mut FindWindow);
    let mut pid: DWORD = 0;
    GetWindowThreadProcessId(hwnd, &mut pid);
    if pid == search.pid && IsWindowVisible(hwnd) != FALSE && GetWindow(hwnd, GW_OWNER).is_null() {
        let mut rect: RECT = std::mem::zeroed();
        GetClientRect(hwnd, &mut rect);
        let area = rect.right as i64 * rect.bottom as i64;
        if search.best.is_null() || area > search.best_area {
            search.best = hwnd;
            search.best_area = area;
        }
    }
    TRUE
}

/// The process's main window: its largest visible top level window.
fn find_main_window(pid: u32) -> Option<HWND> {
    let mut search = FindWindow { pid, best: std::ptr::null_mut(), best_area: 0 };
    unsafe { EnumWindows(Some(find_window_proc), &mut search as *mut _ as LPARAM) };
    (!search.best.is_null()).then_some(search.best)
}

/// Client area in screen pixels: (x, y, width, height). None while minimized.
unsafe fn client_area(hwnd: HWND) -> Option<(i32, i32, i32, i32)> {
    if IsIconic(hwnd) != FALSE {
        return None;
    }
    let mut rect: RECT = std::mem::zeroed();
    let mut origin = POINT { x: 0, y: 0 };
    if GetClientRect(hwnd, &mut rect) == FALSE || ClientToScreen(hwnd, &mut origin) == FALSE {
        return None;
    }
    (rect.right > 0 && rect.bottom > 0).then_some((origin.x, origin.y, rect.right, rect.bottom))
}

unsafe fn is_topmost(hwnd: HWND) -> bool {
    GetWindowLongW(hwnd, GWL_EXSTYLE) as DWORD & WS_EX_TOPMOST != 0
}

unsafe fn is_above(hwnd: HWND, other: HWND) -> bool {
    let mut current = GetWindow(other, GW_HWNDPREV);
    // Bounded, the z-order can change while it is being walked
    for _ in 0..2000 {
        if current.is_null() {
            return false;
        }
        if current == hwnd {
            return true;
        }
        current = GetWindow(current, GW_HWNDPREV);
    }
    false
}

/// Keeps `overlay` over the game's client area. Call repeatedly.
pub struct OverlayTracker {
    overlay: HWND,
    game: Option<(u32, HWND)>,
}

// HWNDs are only handles, they can be used from any thread
unsafe impl Send for OverlayTracker {}

impl OverlayTracker {
    pub fn new(overlay: isize) -> Self {
        OverlayTracker { overlay: overlay as HWND, game: None }
    }

    pub fn overlay_exists(&self) -> bool {
        unsafe { IsWindow(self.overlay) != FALSE }
    }

    fn game_window(&mut self, pid: u32) -> Option<HWND> {
        if let Some((known_pid, hwnd)) = self.game {
            if known_pid == pid && unsafe { IsWindow(hwnd) != FALSE && IsWindowVisible(hwnd) != FALSE } {
                return Some(hwnd);
            }
        }
        self.game = find_main_window(pid).map(|hwnd| (pid, hwnd));
        self.game.map(|(_, hwnd)| hwnd)
    }

    pub fn update(&mut self, game_pid: Option<u32>) {
        let game = game_pid.and_then(|pid| self.game_window(pid));
        unsafe {
            match game.and_then(|hwnd| client_area(hwnd).map(|area| (hwnd, area))) {
                Some((hwnd, area)) => {
                    self.place(area);
                    self.stack_above(hwnd);
                }
                // No game window to cover: park it off screen
                None => self.place((-32000, -32000, 100, 100)),
            }
        }
    }

    unsafe fn place(&self, (x, y, width, height): (i32, i32, i32, i32)) {
        let mut rect: RECT = std::mem::zeroed();
        GetWindowRect(self.overlay, &mut rect);
        if (rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top) != (x, y, width, height) {
            SetWindowPos(
                self.overlay,
                std::ptr::null_mut(),
                x,
                y,
                width,
                height,
                SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_NOACTIVATE,
            );
        }
    }

    unsafe fn restack(&self, insert_after: HWND) {
        SetWindowPos(
            self.overlay,
            insert_after,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER | SWP_NOACTIVATE,
        );
    }

    /// Above the game, but below anything else that covers the game.
    unsafe fn stack_above(&self, game: HWND) {
        if GetForegroundWindow() == game || is_topmost(game) {
            // A background process may not put a normal window above the active one, a topmost one it can
            if !is_topmost(self.overlay) || !is_above(self.overlay, game) {
                self.restack(HWND_TOPMOST);
            }
            return;
        }

        if is_topmost(self.overlay) {
            self.restack(HWND_NOTOPMOST); // now above all normal windows
        }
        let above_game = GetWindow(game, GW_HWNDPREV);
        if above_game != self.overlay && !above_game.is_null() && !is_topmost(above_game) {
            self.restack(above_game); // directly below the window that is directly above the game
        } else if above_game != self.overlay && !is_above(self.overlay, game) {
            self.restack(HWND_TOPMOST);
            self.restack(HWND_NOTOPMOST);
        }
    }
}
