//! Recordings in the cloud: signing in, looking around, and copying them into
//! the library. Which server that is, and its name, comes from the catalog.

use crate::devices::own_id;
use crate::library::{About, Library};
use crate::store::{self, lock};
use crate::{Error, NAME, Result};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use studio_engine::catalog::Cloud as Kind;
use studio_link::cloud::{self, Card, Cloud, File, Files, Scope};
use studio_link::{Error as LinkError, session};

/// How many files come at once, before people see how far it is.
const AT_ONCE: usize = 6;

/// Stands for all recordings of others, where one's own have a logger.
const OTHERS: &str = "cloud";

#[derive(Clone, Default, Serialize, Deserialize)]
struct Saved {
    /// Another server never sees the secret of this one.
    address: String,
    secret: String,
    /// Its name, once this computer is in.
    account: Option<String>,
    /// Somebody saw a code for the secret, so the next one takes another.
    shown: bool,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct CloudInfo {
    pub title: String,
    /// Whose recordings these are, if this computer is signed in.
    pub account: Option<String>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct CloudRecording {
    pub id: String,
    /// Of the owner. Nothing for one's own.
    pub by: Option<String>,
    pub name: String,
    /// Unix time in seconds.
    pub created: f64,
    pub track: Option<String>,
    pub vehicle: Option<String>,
    /// In seconds.
    pub best: Option<f64>,
    pub laps: u32,
    /// In metres.
    pub distance: f64,
    /// The logger still sends it.
    pub coming: bool,
    /// The session in the library, if it is there.
    pub copied: Option<String>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct CloudPage {
    pub recordings: Vec<CloudRecording>,
    /// Where the next page begins.
    pub next: Option<String>,
}

/// How far a copy is. It goes on with each request, until the session is there.
#[derive(Debug, Default, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct CloudCopy {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub done: u64,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub total: u64,
    pub session: Option<String>,
}

pub struct Account {
    path: PathBuf,
    saved: Mutex<Saved>,
}

fn is_complete(card: &Card) -> bool {
    card.own.as_ref().is_none_or(|it| it.complete)
}

/// The same as when a recording of one's own comes from the logger itself.
fn session_of(card: &Card) -> String {
    match &card.own {
        Some(own) => own_id(&own.unit, &own.number.to_string(), card.created),
        None => own_id(OTHERS, &card.id, card.created),
    }
}

fn is_there(folder: &Path, file: &File) -> bool {
    let about = fs::metadata(folder.join(&file.path));
    about.is_ok_and(|it| it.is_file() && it.len() == file.size)
}

impl Account {
    pub fn open(path: PathBuf) -> Self {
        let saved = store::read(&path).unwrap_or_default();
        Self {
            path,
            saved: Mutex::new(saved),
        }
    }

    fn save(&self, saved: Saved) -> Result<()> {
        store::write_secret(&self.path, &saved)?;
        *lock(&self.saved) = saved;
        Ok(())
    }

    fn saved(&self, kind: &Kind) -> Saved {
        let saved = lock(&self.saved).clone();
        if saved.address == kind.address {
            saved
        } else {
            Saved::default()
        }
    }

    pub fn info(&self, kind: &Kind) -> CloudInfo {
        CloudInfo {
            title: kind.title.clone(),
            account: self.saved(kind).account,
        }
    }

    /// Gives the code that somebody has to type on their phone.
    pub fn sign_in(&self, kind: &Kind) -> Result<String> {
        let mut saved = self.saved(kind);
        // A web page asks for the same again, and needs the same secret then.
        if saved.secret.is_empty() || saved.shown || saved.account.is_some() {
            saved = Saved {
                address: kind.address.clone(),
                secret: cloud::new_secret(),
                ..Saved::default()
            };
            self.save(saved.clone())?;
        }
        let code = Cloud::open(&kind.protocol, &kind.address, &saved.secret)?.pair(NAME)?;
        saved.shown = true;
        self.save(saved)?;
        Ok(code)
    }

    /// Whether somebody typed the code, or signed this computer out.
    pub fn look(&self, kind: &Kind) -> Result<CloudInfo> {
        let mut saved = self.saved(kind);
        if !saved.secret.is_empty() {
            let cloud = Cloud::open(&kind.protocol, &kind.address, &saved.secret)?;
            let account = match cloud.account() {
                Ok(name) => Some(name),
                Err(LinkError::NotAllowed) => None,
                Err(error) => return Err(error.into()),
            };
            if account != saved.account {
                saved.account = account;
                self.save(saved)?;
            }
        }
        Ok(self.info(kind))
    }

    pub fn sign_out(&self, kind: &Kind) -> Result<()> {
        self.cloud(kind)?.sign_out()?;
        self.save(Saved::default())
    }

    fn cloud(&self, kind: &Kind) -> Result<Cloud> {
        let saved = self.saved(kind);
        if saved.account.is_none() {
            return Err(LinkError::NotAllowed.into());
        }
        Ok(Cloud::open(&kind.protocol, &kind.address, &saved.secret)?)
    }

    pub fn recordings(
        &self,
        kind: &Kind,
        library: &Library,
        scope: Scope,
        text: &str,
        from: Option<&str>,
    ) -> Result<CloudPage> {
        let page = self.cloud(kind)?.recordings(scope, text, from)?;
        let one = |it: Card| {
            let session = session_of(&it);
            CloudRecording {
                copied: library.has(&session).then_some(session),
                coming: !is_complete(&it),
                best: (it.best_ms > 0.0).then_some(it.best_ms / 1000.0),
                laps: it.laps().len() as u32,
                by: it.own.is_none().then_some(it.by),
                id: it.id,
                name: it.name,
                created: it.created,
                track: it.track,
                vehicle: it.vehicle,
                distance: it.distance_m,
            }
        };
        Ok(CloudPage {
            recordings: page.recordings.into_iter().map(one).collect(),
            next: page.next,
        })
    }

    pub fn follow(&self, kind: &Kind, link: &str) -> Result<String> {
        Ok(self.cloud(kind)?.follow(link)?)
    }

    /// Copies the next few files. Once all are there, they become a session,
    /// and this tells what is known about it. Each time it either gets files or
    /// ends, as a web page repeats all that came before an answer.
    pub fn copy(
        &self,
        kind: &Kind,
        library: &Library,
        id: &str,
    ) -> Result<(CloudCopy, Option<About>)> {
        let Files { recording, files } = self.cloud(kind)?.files(id)?;
        let session = session_of(&recording);
        let (data, small): (Vec<File>, Vec<File>) =
            files.into_iter().partition(|it| session::is_data(&it.path));
        let folder = library.files(&session);
        let mut copy = CloudCopy {
            total: data.iter().map(|it| it.stored).sum(),
            session: Some(session.clone()),
            ..CloudCopy::default()
        };
        if library.has(&session) && data.iter().all(|it| is_there(&folder, it)) {
            copy.done = copy.total;
            return Ok((copy, None));
        }
        if data.is_empty() || !is_complete(&recording) {
            return Err(Error::NotARecording);
        }

        let new = folder.with_extension("cloud");
        let missing: Vec<&File> = data.iter().filter(|it| !is_there(&new, it)).collect();
        if !missing.is_empty() {
            let now = &missing[..missing.len().min(AT_ONCE)];
            keep(&new, now)?;
            let left = data.iter().filter(|it| !is_there(&new, it));
            copy.done = copy.total - left.map(|it| it.stored).sum::<u64>();
            copy.session = None;
            return Ok((copy, None));
        }
        // These may change without another size, so they never come early.
        keep(&new, &small.iter().collect::<Vec<_>>())?;
        if folder.exists() {
            fs::remove_dir_all(&folder)?;
        }
        fs::rename(&new, &folder)?;
        copy.done = copy.total;
        let mut about = library.get(&session).unwrap_or_else(|_| About {
            name: recording.name.clone(),
            created: recording.created,
            // One of somebody else tells whose it is.
            notes: match recording.own {
                Some(_) => String::new(),
                None => recording.by.clone(),
            },
            device: recording.own.as_ref().map(|it| it.unit.clone()),
            ..About::default()
        });
        about.laps = recording.laps();
        Ok((copy, Some(about)))
    }
}

/// Gets files into a folder. Those that came stay, even if others did not.
fn keep(folder: &Path, files: &[&File]) -> Result<()> {
    if files.is_empty() {
        return Ok(());
    }
    let mut problem = None;
    for (file, content) in files.iter().zip(cloud::fetch(files)) {
        match content {
            Ok(content) => {
                let to = folder.join(&file.path);
                fs::create_dir_all(to.parent().unwrap_or(folder))?;
                fs::write(to, content)?;
            }
            Err(error) => problem = Some(error),
        }
    }
    problem.map_or(Ok(()), |it| Err(it.into()))
}
