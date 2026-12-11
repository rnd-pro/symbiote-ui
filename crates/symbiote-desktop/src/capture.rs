//! A PNG of the app's own webview, or of a region of it, without a screen-recording permission or a consent
//! prompt: the webview draws itself into an image (WKWebView `takeSnapshotWithConfiguration` on macOS).

use serde::{Deserialize, Serialize};

/// A region in CSS pixels of the page, as the page measures it.
#[derive(Clone, Copy, Debug, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// The same shape the page's own captures have, so a caller does not care where a picture came from.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub mime_type: String,
    pub width: usize,
    pub height: usize,
    pub data_url: String,
}

#[cfg(target_os = "macos")]
pub fn capture<R: tauri::Runtime>(
    webview: &tauri::Webview<R>,
    rect: Option<Rect>,
) -> Result<Snapshot, String> {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError, NSPoint, NSRect, NSSize};
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};
    use std::sync::mpsc;
    use std::time::Duration;

    let (sent, received) = mpsc::channel::<Result<(Vec<u8>, usize, usize), String>>();
    webview
        .with_webview(move |platform| {
            let Some(mtm) = MainThreadMarker::new() else {
                let _ = sent.send(Err("the snapshot must start on the main thread".into()));
                return;
            };
            // SAFETY: on macOS the platform webview is the WKWebView wry created, alive while this closure runs.
            let view: &WKWebView = unsafe { &*platform.inner().cast() };
            let configuration = unsafe { WKSnapshotConfiguration::new(mtm) };
            if let Some(area) = rect {
                unsafe {
                    configuration.setRect(NSRect::new(
                        NSPoint::new(area.x, area.y),
                        NSSize::new(area.width, area.height),
                    ))
                };
            }
            let done = sent.clone();
            let handler = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                // SAFETY: WebKit passes either an image or an error, valid for the duration of the call.
                let result = match unsafe { image.as_ref() } {
                    Some(image) => png_of(image),
                    None => Err(unsafe { error.as_ref() }
                        .map(|error| error.localizedDescription().to_string())
                        .unwrap_or_else(|| "no snapshot".into())),
                };
                let _ = done.send(result);
            });
            unsafe {
                view.takeSnapshotWithConfiguration_completionHandler(Some(&configuration), &handler)
            };
        })
        .map_err(|error| error.to_string())?;

    fn png_of(image: &NSImage) -> Result<(Vec<u8>, usize, usize), String> {
        let tiff = image
            .TIFFRepresentation()
            .ok_or("the snapshot has no bitmap")?;
        let bitmap = NSBitmapImageRep::imageRepWithData(&tiff)
            .ok_or("the snapshot bitmap cannot be read")?;
        let png = unsafe {
            bitmap.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        }
        .ok_or("the snapshot cannot be encoded as PNG")?;
        Ok((
            png.to_vec(),
            bitmap.pixelsWide() as usize,
            bitmap.pixelsHigh() as usize,
        ))
    }

    let (bytes, width, height) = received
        .recv_timeout(Duration::from_secs(10))
        .map_err(|_| "the snapshot did not finish".to_string())??;
    Ok(Snapshot {
        mime_type: "image/png".into(),
        width,
        height,
        data_url: format!("data:image/png;base64,{}", base64(&bytes)),
    })
}

#[cfg(not(target_os = "macos"))]
pub fn capture<R: tauri::Runtime>(
    _webview: &tauri::Webview<R>,
    _rect: Option<Rect>,
) -> Result<Snapshot, String> {
    Err("window snapshots are available on macOS only".into())
}

fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let value = (chunk[0] as u32) << 16
            | (*chunk.get(1).unwrap_or(&0) as u32) << 8
            | *chunk.get(2).unwrap_or(&0) as u32;
        for index in 0..4 {
            if index <= chunk.len() {
                out.push(ALPHABET[(value >> (18 - 6 * index) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn base64_pads_like_the_standard() {
        assert_eq!(super::base64(b"f"), "Zg==");
        assert_eq!(super::base64(b"fo"), "Zm8=");
        assert_eq!(super::base64(b"foo"), "Zm9v");
        assert_eq!(super::base64(b"\x89PNG"), "iVBORw==");
    }
}
