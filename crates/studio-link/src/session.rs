//! Sessions of Cornera's loggers as files: `.mses` is a tar archive of what the
//! logger has of one, and `.mevt` an event that names some of them (README.md
//! of mako-rpc, "Sessions and events as files").

use serde::Deserialize;
use std::fs::{self, File};
use std::io::{self, BufReader, ErrorKind, Read};
use std::path::{Component, Path};

pub const EXTENSION: &str = "mses";
pub const EVENT: &str = "mevt";
/// What the logger writes next to the recordings, the second one once it is over.
const PROPERTIES: &str = "properties.json";
const SUMMARY: &str = "summary.json";

const BLOCK: u64 = 512;
/// An archive without a recording has no more than two small files, and its end.
pub const EMPTY: u64 = 6 * BLOCK;

/// What is known about a session without opening its recordings.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct About {
    pub name: String,
    /// Unix time in seconds, or 0.
    pub created: f64,
    /// Start and end, in seconds since it began.
    pub laps: Vec<(f64, f64)>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub(crate) struct Laps {
    laps_ms: Vec<f64>,
    lap_starts_ms: Vec<f64>,
}

impl Laps {
    /// Older recordings lack where their first laps began.
    pub fn times(&self) -> Vec<(f64, f64)> {
        let missing = self.laps_ms.len().saturating_sub(self.lap_starts_ms.len());
        let laps = self.laps_ms[missing..].iter().zip(&self.lap_starts_ms);
        laps.map(|(took, start)| (start / 1000.0, (start + took) / 1000.0))
            .collect()
    }
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "PascalCase")]
struct Properties {
    name: String,
    created: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct Event {
    pub name: String,
    /// The files next to it.
    pub sessions: Vec<String>,
}

fn json<T: Default + serde::de::DeserializeOwned>(path: &Path) -> T {
    let read = || serde_json::from_slice(&fs::read(path).ok()?).ok();
    read().unwrap_or_default()
}

/// From the folder of a session.
pub fn about(folder: &Path) -> About {
    let Properties { name, created } = json(&folder.join(PROPERTIES));
    About {
        name,
        created,
        laps: json::<Laps>(&folder.join(SUMMARY)).times(),
    }
}

pub fn event(path: &Path) -> Event {
    let mut event: Event = json(path);
    // Only sessions, and only those next to it.
    event
        .sessions
        .retain(|it| stays_inside(it) && !it.contains('/') && it.ends_with(".mses"));
    event
}

impl About {
    /// Whether the name is only the time, as the logger gives one by itself.
    pub fn is_unnamed(&self) -> bool {
        let digits = self.name.bytes().map(|it| match it {
            b'0'..=b'9' => b'0',
            other => other,
        });
        self.name.is_empty() || digits.eq(*b"0000-00-00 00:00")
    }
}

/// The name of the event that an archive belongs to, if that is next to it.
pub fn event_of(archive: &Path) -> Option<String> {
    let own = archive.file_name()?.to_str()?;
    let beside = fs::read_dir(archive.parent()?).ok()?.flatten();
    let events = beside
        .map(|it| it.path())
        .filter(|it| it.extension().is_some_and(|it| it == EVENT));
    let mut events = events.map(|it| event(&it));
    let found = events.find(|it| it.sessions.iter().any(|it| it == own))?;
    Some(found.name).filter(|it| !it.is_empty())
}

pub fn is_data(path: &str) -> bool {
    Path::new(path).extension().is_some_and(|it| it == "ocf")
}

/// The small files next to the recordings.
pub fn is_about(path: &str) -> bool {
    path == PROPERTIES || path == SUMMARY
}

/// Nobody may write anywhere else on this computer.
pub(crate) fn stays_inside(path: &str) -> bool {
    let normal = |it| matches!(it, Component::Normal(_));
    !path.is_empty() && !path.contains('\\') && Path::new(path).components().all(normal)
}

/// How large the archive of a folder is, to know whether all of it is there.
pub fn size(folder: &Path) -> u64 {
    fn files(folder: &Path, deep: bool) -> u64 {
        let inside = fs::read_dir(folder).into_iter().flatten().flatten();
        let one = |it: fs::DirEntry| {
            let name = it.file_name();
            let known = if deep {
                is_data(&name.to_string_lossy())
            } else {
                name == PROPERTIES || name == SUMMARY
            };
            match it.metadata() {
                Ok(about) if about.is_dir() && !deep => files(&it.path(), true),
                Ok(about) if about.is_file() && known => {
                    BLOCK + about.len().next_multiple_of(BLOCK)
                }
                _ => 0,
            }
        };
        inside.map(one).sum()
    }
    files(folder, false) + 2 * BLOCK
}

/// Puts the files of an archive into a folder.
pub fn unpack(archive: &Path, folder: &Path) -> io::Result<()> {
    let damaged = || io::Error::new(ErrorKind::InvalidData, "the archive is damaged");
    let mut archive = BufReader::new(File::open(archive)?);
    loop {
        let mut head = [0; BLOCK as usize];
        archive.read_exact(&mut head)?;
        if head.iter().all(|it| *it == 0) {
            return Ok(());
        }
        let text = |from: usize, to: usize| {
            let part = head[from..to].split(|it| *it == 0).next();
            std::str::from_utf8(part.unwrap_or_default()).map_err(|_| damaged())
        };
        let number =
            |from, to| u64::from_str_radix(text(from, to)?.trim(), 8).map_err(|_| damaged());
        // Its own field counts as spaces.
        let sum = |(at, byte): (usize, &u8)| {
            u64::from(if (148..156).contains(&at) {
                b' '
            } else {
                *byte
            })
        };
        if head.iter().enumerate().map(sum).sum::<u64>() != number(148, 156)? {
            return Err(damaged());
        }
        let size = number(124, 136)?;
        let name = match text(345, 500)? {
            "" => text(0, 100)?.to_owned(),
            before => format!("{before}/{}", text(0, 100)?),
        };
        let mut content = archive.by_ref().take(size.next_multiple_of(BLOCK));
        // Folders come by themselves, and there is nothing else.
        if matches!(head[156], b'0' | 0) {
            if !stays_inside(&name) {
                return Err(damaged());
            }
            let to = folder.join(name);
            fs::create_dir_all(to.parent().unwrap_or(folder))?;
            if io::copy(&mut content.by_ref().take(size), &mut File::create(to)?)? < size {
                return Err(ErrorKind::UnexpectedEof.into());
            }
        }
        io::copy(&mut content, &mut io::sink())?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One made by GNU tar is what everybody can read.
    fn archive(folder: &Path, to: &Path) {
        let done = std::process::Command::new("tar")
            .args(["--format=ustar", "-b2", "-cf"])
            .arg(to)
            .arg("-C")
            .arg(folder)
            .args(["properties.json", "summary.json", "1/0.ocf"])
            .status();
        assert!(done.unwrap().success());
    }

    #[test]
    fn unpacks_what_was_packed() {
        let root = std::env::temp_dir().join(format!("studio-mses-{}", std::process::id()));
        let (from, to) = (root.join("from"), root.join("to"));
        fs::create_dir_all(from.join("1")).unwrap();
        fs::write(
            from.join(PROPERTIES),
            r#"{"Name":"Évening","Created":1700000000,"x":1}"#,
        )
        .unwrap();
        let laps = r#"{"laps_ms":[1000,2000,3000],"lap_starts_ms":[1000,3000]}"#;
        fs::write(from.join(SUMMARY), laps).unwrap();
        let data: Vec<u8> = (0..70_000_u32).map(|it| it as u8).collect();
        fs::write(from.join("1/0.ocf"), &data).unwrap();
        let file = root.join("2026-12-24 13-48-18 S7.mses");
        archive(&from, &file);

        unpack(&file, &to).unwrap();
        assert_eq!(fs::read(to.join("1/0.ocf")).unwrap(), data);
        assert_eq!(size(&to), fs::metadata(&file).unwrap().len());
        let about = about(&to);
        assert_eq!((about.name.as_str(), about.created), ("Évening", 1.7e9));
        // One without a beginning is left out.
        assert_eq!(about.laps, [(1.0, 3.0), (3.0, 6.0)]);

        let event =
            r#"{"name":"Winter test","sessions":["2026-12-24 13-48-18 S7.mses","../x.mses"]}"#;
        assert_eq!(event_of(&file), None);
        fs::write(root.join("a.mevt"), event).unwrap();
        assert_eq!(event_of(&file).as_deref(), Some("Winter test"));
        assert_eq!(super::event(&root.join("a.mevt")).sessions.len(), 1);

        // Cut off, and with a damaged head.
        let mut bytes = fs::read(&file).unwrap();
        fs::write(&file, &bytes[..40_000]).unwrap();
        assert!(unpack(&file, &root.join("cut")).is_err());
        bytes[3] ^= 1;
        fs::write(&file, &bytes).unwrap();
        assert!(unpack(&file, &root.join("damaged")).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn paths_stay_inside() {
        assert!(stays_inside("1/0.ocf") && stays_inside("summary.json"));
        for path in ["", "../x", "1/../../x", "/etc/x", "..\\x"] {
            assert!(!stays_inside(path), "{path}");
        }
    }
}
