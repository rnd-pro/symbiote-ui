//! Keeps the page drawing while other windows cover its window, so agents can operate and screenshot it while a
//! person works in other apps. WebKit treats the page of an occluded window as hidden and stops its animation
//! frames; the window's `backgroundThrottling` setting only keeps its timers and tasks running.

#[cfg(target_os = "macos")]
pub fn keep_drawing_when_covered<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{msg_send, sel};

    let _ = window.with_webview(|platform| {
        // SAFETY: on macOS the platform webview is the WKWebView wry created, alive while this closure runs.
        let view: &AnyObject = unsafe { &*platform.inner().cast() };
        // WebKit SPI (WKWebViewPrivate.h); skipped on a WebKit without it.
        let selector = sel!(_setWindowOcclusionDetectionEnabled:);
        let known: Bool = unsafe { msg_send![view, respondsToSelector: selector] };
        if known.as_bool() {
            let _: () = unsafe { msg_send![view, _setWindowOcclusionDetectionEnabled: Bool::NO] };
        }
    });
}

#[cfg(not(target_os = "macos"))]
pub fn keep_drawing_when_covered<R: tauri::Runtime>(_window: &tauri::WebviewWindow<R>) {}
