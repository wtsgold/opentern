//! Windows keeps the title-bar (ICON_SMALL) and taskbar (ICON_BIG) icons separate.
//! egui's viewport icon only sets the former; keep the latter alive in winit too.

use winit::{
    platform::windows::{IconExtWindows, WindowExtWindows},
    window::{BadIcon, Icon, Window},
};

pub fn install(window: &Window) -> Result<(), BadIcon> {
    // Resource 1 is assets/opentern.ico, embedded by build.rs. Use its large
    // image rather than scaling the title-bar icon for the taskbar / Alt+Tab.
    let icon = Icon::from_resource(1, Some(winit::dpi::PhysicalSize::new(256, 256)))?;
    window.set_taskbar_icon(Some(icon));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::{ICON_BIG, ICON_SMALL, SendMessageW, WM_GETICON};
    use winit::{
        event_loop::EventLoop,
        platform::windows::EventLoopBuilderExtWindows,
        raw_window_handle::{HasWindowHandle, RawWindowHandle},
    };

    #[test]
    #[allow(deprecated)] // A hidden window suffices; no event-loop runner or user workspace.
    fn taskbar_icon_is_set_without_replacing_titlebar_icon() {
        let event_loop = EventLoop::builder().with_any_thread(true).build().unwrap();
        let small = Icon::from_resource(1, Some(winit::dpi::PhysicalSize::new(32, 32))).unwrap();
        let window = event_loop
            .create_window(
                Window::default_attributes()
                    .with_visible(false)
                    .with_window_icon(Some(small)),
            )
            .unwrap();
        let RawWindowHandle::Win32(handle) = window.window_handle().unwrap().as_raw() else {
            panic!("expected a Windows window");
        };
        let hwnd = handle.hwnd.get() as *mut std::ffi::c_void;
        // Query only this test's own hidden window. Reading both slots catches
        // the original bug: a valid title-bar icon with an empty taskbar slot.
        let before = unsafe { SendMessageW(hwnd, WM_GETICON, ICON_SMALL as usize, 0) };
        assert_ne!(before, 0);
        assert_eq!(unsafe { SendMessageW(hwnd, WM_GETICON, ICON_BIG as usize, 0) }, 0);
        install(&window).unwrap();
        assert_ne!(unsafe { SendMessageW(hwnd, WM_GETICON, ICON_BIG as usize, 0) }, 0);
        assert_eq!(
            unsafe { SendMessageW(hwnd, WM_GETICON, ICON_SMALL as usize, 0) },
            before
        );
    }
}
