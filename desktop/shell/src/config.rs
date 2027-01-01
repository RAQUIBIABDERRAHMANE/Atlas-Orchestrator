//! The name, the ports, and for a trial version its own place for the data. What the owner chose is kept beside the logs.
use std::{
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub trial: bool,
    pub version: String,
    pub name: String,
    pub id: String,
    pub web_port: u16,
    pub api_port: u16,
    /// Until the owner chooses one: "fr", "en", or "pc" for the one of the computer.
    pub language: String,
}
impl Config {
    /// Written by the build, beside the program.
    pub fn read(folder: &Path) -> Self {
        let text = fs::read_to_string(folder.join("config.json")).expect("config.json is missing beside the program");
        serde_json::from_str(&text).expect("config.json is damaged")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Options {
    pub alerts: bool,
    pub island: bool,
    /// The owner knows that closing the window does not stop Atlas.
    pub told: bool,
    pub bounds: Option<Bounds>,
    pub maximized: bool,
    /// The last one that Atlas spoke, for what is said before it answers.
    pub language: Option<String>,
}
impl Default for Options {
    fn default() -> Self {
        Self { alerts: true, island: true, told: false, bounds: None, maximized: false, language: None }
    }
}
impl Options {
    /// First start, or a damaged file: the usual choices.
    pub fn read(file: &PathBuf) -> Self {
        fs::read_to_string(file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }
    pub fn write(&self, file: &PathBuf) {
        if let Some(folder) = file.parent() {
            let _ = fs::create_dir_all(folder);
        }
        let _ = fs::write(file, serde_json::to_string(self).unwrap());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_choices_of_the_version_before_are_kept() {
        let old = r#"{"alerts":false,"told":true,"bounds":{"x":240,"y":90,"width":1440,"height":900},"maximized":true}"#;
        let o: Options = serde_json::from_str(old).unwrap();
        assert_eq!(o, Options { alerts: false, island: true, told: true, bounds: Some(Bounds { x: 240., y: 90., width: 1440., height: 900. }), maximized: true, language: None });
    }
}
