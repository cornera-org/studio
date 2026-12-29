//! The network API of Cornera's loggers (`http_lan.go` and `lan/` in
//! mako-hub): HTTPS with a certificate of the device's own, and a token.

use super::pinned::{Pin, failure};
use super::unhex;
use crate::session::{self, Laps};
use crate::{Access, Error, Link, Place, Recording, Result, hex, random};
use reqwest::StatusCode;
use reqwest::blocking::{Client as Http, RequestBuilder, Response};
use reqwest::header::RANGE;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::ops::ControlFlow;
use std::path::Path;
use std::time::Duration;

pub const NAME: &str = "cornera-lan-1";
const ARCHIVES: &str = "/sessions/v1/archives";
/// Of a list, in one answer.
const PAGE: usize = 50;
/// How long the device waits for someone to confirm, and a bit.
const CONFIRM_TIME: Duration = Duration::from_secs(40);

pub struct Client {
    http: Http,
    root: String,
    token: String,
}

fn send(request: RequestBuilder) -> Result<Response> {
    request.send().map_err(|it| failure(&it))
}

fn read<T: DeserializeOwned>(answer: Response) -> Result<T> {
    answer.json().map_err(|it| failure(&it))
}

pub fn pair(
    place: &Place,
    id: &str,
    name: &str,
    show_code: &mut dyn FnMut(&str),
) -> Result<(String, Access)> {
    #[derive(Deserialize)]
    struct Begun {
        request: String,
        nonce: String,
    }
    #[derive(Deserialize)]
    struct Done {
        token: String,
        #[serde(default)]
        name: String,
    }
    let pin = Pin::new(None);
    let http = pin.client()?;
    let root = format!("https://{}/lan/v1/pair", place.address);
    let mine = random::<32>();
    let commit = hex(&Sha256::digest(mine));
    let ask = json!({ "id": id, "name": name, "commit": commit });
    let answer = send(http.post(&root).json(&ask))?;
    let begun: Begun = match answer.status() {
        StatusCode::OK => read(answer)?,
        StatusCode::FORBIDDEN => return Err(Error::PairingOff),
        StatusCode::CONFLICT => return Err(Error::Busy),
        _ => return Err(Error::Protocol),
    };
    let fingerprint = pin.fingerprint().ok_or(Error::Protocol)?;
    let certificate = unhex(fingerprint).ok_or(Error::Protocol)?;
    let theirs = unhex(&begun.nonce).ok_or(Error::Protocol)?;
    show_code(&code(&certificate, &mine, &theirs));
    let ask = json!({ "request": begun.request, "nonce": hex(&mine) });
    let answer = send(
        http.post(format!("{root}/confirm"))
            .json(&ask)
            .timeout(CONFIRM_TIME),
    )?;
    let done: Done = match answer.status() {
        StatusCode::OK => read(answer)?,
        StatusCode::FORBIDDEN | StatusCode::NOT_FOUND => return Err(Error::Declined),
        _ => return Err(Error::Protocol),
    };
    let access = Access {
        fingerprint: fingerprint.to_owned(),
        token: done.token,
    };
    Ok((done.name, access))
}

/// Covers the certificate, so that nobody in between can have the same one.
fn code(certificate: &[u8], mine: &[u8], theirs: &[u8]) -> String {
    let sum = Sha256::digest([certificate, mine, theirs].concat());
    let number = u32::from_be_bytes([sum[0], sum[1], sum[2], sum[3]]);
    format!("{:06}", number % 1_000_000)
}

impl Client {
    pub fn open(place: &Place, access: &Access) -> Result<Self> {
        Ok(Self {
            http: Pin::new(Some(&access.fingerprint)).client()?,
            root: format!("https://{}", place.address),
            token: access.token.clone(),
        })
    }

    fn get(&self, path: &str) -> RequestBuilder {
        let url = format!("{}{path}", self.root);
        self.http.get(url).bearer_auth(&self.token)
    }

    fn call<T: DeserializeOwned>(&self, method: &str, params: &Value) -> Result<T> {
        #[derive(Deserialize)]
        struct Reply<T> {
            result: Option<T>,
        }
        let ask = json!({
            "jsonrpc": "2.0", "id": 1, "method": method, "params": params, "timeout_ms": 10_000,
        });
        let url = format!("{}/rpc", self.root);
        let answer = send(self.http.post(url).bearer_auth(&self.token).json(&ask))?;
        if answer.status() == StatusCode::UNAUTHORIZED {
            return Err(Error::NotAllowed);
        }
        read::<Reply<T>>(answer)?.result.ok_or(Error::Protocol)
    }

    fn sessions(&self) -> Result<HashMap<u64, Session>> {
        #[derive(Deserialize)]
        struct Page {
            total: usize,
            sessions: Vec<Session>,
        }
        let mut found = HashMap::new();
        let mut offset = 0;
        loop {
            let params = json!({ "offset": offset, "limit": PAGE });
            let page: Page = self.call("device.sessions.list", &params)?;
            offset += page.sessions.len();
            let last = page.sessions.is_empty() || offset >= page.total;
            found.extend(page.sessions.into_iter().map(|it| (it.id, it)));
            if last {
                return Ok(found);
            }
        }
    }
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Session {
    id: u64,
    name: String,
    distance_m: f64,
    #[serde(flatten)]
    laps: Laps,
    lat: f64,
    lon: f64,
}

impl Link for Client {
    fn recordings(&self) -> Result<Vec<Recording>> {
        #[derive(Deserialize)]
        struct List {
            sessions: Vec<Archive>,
        }
        #[derive(Deserialize)]
        struct Archive {
            id: u64,
            created: f64,
            size: u64,
            #[serde(rename = "ref")]
            remote: String,
        }
        let answer = send(self.get(ARCHIVES))?;
        let archives = match answer.status() {
            StatusCode::OK => read::<List>(answer)?.sessions,
            StatusCode::UNAUTHORIZED => return Err(Error::NotAllowed),
            _ => return Err(Error::Protocol),
        };
        let mut sessions = self.sessions()?;
        let good = |it: &Archive| {
            let name = |it: u8| it.is_ascii_alphanumeric() || it == b'-';
            // Every start of the device makes a session, also when nothing gets recorded.
            it.size > session::EMPTY && !it.remote.is_empty() && it.remote.bytes().all(name)
        };
        let recordings = archives.into_iter().filter(good).map(|it| {
            let about = sessions.remove(&it.id).unwrap_or_default();
            Recording {
                id: it.id.to_string(),
                created: it.created,
                laps: about.laps.times(),
                place: (about.lat != 0.0 || about.lon != 0.0).then_some([about.lat, about.lon]),
                distance: about.distance_m,
                name: about.name,
                size: it.size,
                remote: it.remote,
            }
        });
        Ok(recordings.collect())
    }

    fn fetch(
        &self,
        recording: &Recording,
        to: &Path,
        progress: &mut dyn FnMut(u64) -> ControlFlow<()>,
    ) -> Result<()> {
        let mut have = fs::metadata(to).map_or(0, |it| it.len());
        if have == recording.size {
            return Ok(());
        }
        if have > recording.size {
            have = 0;
        }
        let request = self.get(&format!("{ARCHIVES}/{}", recording.remote));
        let request = if have > 0 {
            request.header(RANGE, format!("bytes={have}-"))
        } else {
            request
        };
        let mut answer = send(request)?;
        let target = match answer.status() {
            StatusCode::PARTIAL_CONTENT if have > 0 => OpenOptions::new().append(true).open(to)?,
            StatusCode::OK => {
                if let Some(folder) = to.parent() {
                    fs::create_dir_all(folder)?;
                }
                File::create(to)?
            }
            StatusCode::UNAUTHORIZED => return Err(Error::NotAllowed),
            // Deleted, or something of it changed.
            StatusCode::NOT_FOUND => return Err(Error::NotThere),
            _ => return Err(Error::Protocol),
        };
        copy(&mut answer, target, progress)?;
        if fs::metadata(to)?.len() == recording.size {
            Ok(())
        } else {
            Err(Error::Unreachable)
        }
    }
}

fn copy(
    from: &mut Response,
    mut to: File,
    progress: &mut dyn FnMut(u64) -> ControlFlow<()>,
) -> Result<()> {
    let mut buffer = vec![0; 128 << 10];
    loop {
        let count = from.read(&mut buffer).map_err(|_| Error::Unreachable)?;
        if count == 0 {
            to.sync_all()?;
            return Ok(());
        }
        to.write_all(&buffer[..count])?;
        if progress(count as u64).is_break() {
            return Err(Error::Stopped);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_code_is_the_one_of_the_device() {
        // Worked out on its own, from the description in lan/pairing.go.
        let certificate = Sha256::digest(b"certificate");
        assert_eq!(code(&certificate, &[2; 32], &[3; 32]), "416395");
    }
}
