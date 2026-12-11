//! Settings from a JSON file in the user's configuration, with defaults for whatever it leaves out.

use serde::de::DeserializeOwned;
use std::path::Path;

/// The settings in `file`, or the defaults when it is missing or not valid JSON for `T` (the reason is printed).
pub fn load_json<T: DeserializeOwned + Default>(file: &Path) -> T {
    let Ok(text) = std::fs::read_to_string(file) else {
        return T::default();
    };
    serde_json::from_str(&text).unwrap_or_else(|error| {
        eprintln!("settings: {} is ignored: {error}", file.display());
        T::default()
    })
}
