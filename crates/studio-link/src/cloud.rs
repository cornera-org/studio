//! Recordings that people keep on a server, and share with each other
//! (`docs/cloud.md` in Cornera's app). It works in a web page, too: there,
//! everything is asked for again once its answers came. So whatever changes
//! something comes after all of them.

use crate::session::{self, Laps};
use crate::{Answer, Ask, Error, Result, hex, pack, random, web};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::fmt::Write;

pub const NAME: &str = "cornera-cloud-1";
/// In one answer.
const PAGE: u32 = 50;

/// Lets this computer in, once somebody typed the code on their phone.
pub fn new_secret() -> String {
    hex(&random::<32>())
}

pub struct Cloud {
    address: String,
    secret: String,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Scope {
    Mine,
    Shared,
    Public,
}

/// What the logger of one's own recording calls it.
#[derive(Clone, Debug, Deserialize)]
pub struct Own {
    pub unit: String,
    pub number: u64,
    /// All of its files are there.
    #[serde(default)]
    pub complete: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Card {
    pub id: String,
    /// The name of its owner.
    pub by: String,
    /// Unix time in seconds.
    pub created: f64,
    pub name: String,
    pub track: Option<String>,
    pub vehicle: Option<String>,
    /// 0 without laps.
    pub best_ms: f64,
    pub distance_m: f64,
    #[serde(flatten)]
    laps: Laps,
    /// Only of one's own.
    pub own: Option<Own>,
}

impl Card {
    /// Start and end, in seconds since it began.
    pub fn laps(&self) -> Vec<(f64, f64)> {
        self.laps.times()
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct Page {
    pub recordings: Vec<Card>,
    /// Where the next page begins.
    pub next: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct File {
    pub path: String,
    pub size: u64,
    /// How much of it comes.
    pub stored: u64,
    url: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Files {
    pub recording: Card,
    pub files: Vec<File>,
}

#[derive(Debug, Deserialize)]
struct Code {
    code: String,
}

impl Cloud {
    pub fn open(protocol: &str, address: &str, secret: &str) -> Result<Self> {
        if protocol != NAME {
            return Err(Error::UnknownProtocol(protocol.to_owned()));
        }
        if !is_safe(address) {
            return Err(Error::Protocol);
        }
        Ok(Self {
            address: address.trim_end_matches('/').to_owned(),
            secret: secret.to_owned(),
        })
    }

    fn ask(
        &self,
        method: &'static str,
        what: &str,
        query: &[(&str, &str)],
        body: Option<String>,
    ) -> Result<Answer> {
        let mut address = format!("{}/cloud/v1/{what}", self.address);
        for (index, (name, value)) in query.iter().enumerate() {
            let before = if index == 0 { '?' } else { '&' };
            let _ = write!(address, "{before}{name}={}", encode(value));
        }
        let ask = Ask {
            method,
            address,
            // Nobody knows it yet before it is let in.
            token: body.is_none().then(|| self.secret.clone()),
            body,
        };
        let answer = web::ask(&[ask]).pop().ok_or(Error::Protocol)??;
        match answer.status {
            200..=299 => Ok(answer),
            401 | 403 => Err(Error::NotAllowed),
            404 => Err(Error::NotThere),
            429 | 500.. => Err(Error::Unreachable),
            _ => Err(Error::Protocol),
        }
    }

    /// The code to type on the phone. The server only gets a hash of the secret.
    pub fn pair(&self, name: &str) -> Result<String> {
        let hash = hex(&Sha256::digest(&self.secret));
        let body = json!({ "name": name, "hash": hash }).to_string();
        Ok(read::<Code>(&self.ask("POST", "pair", &[], Some(body))?)?.code)
    }

    /// Whose recordings these are. Not allowed means not yet, or no longer.
    pub fn account(&self) -> Result<String> {
        #[derive(Deserialize)]
        struct Account {
            name: String,
        }
        Ok(read::<Account>(&self.ask("GET", "account", &[], None)?)?.name)
    }

    pub fn sign_out(&self) -> Result<()> {
        match self.ask("DELETE", "account", &[], None) {
            // Its owner was faster.
            Ok(_) | Err(Error::NotAllowed) => Ok(()),
            Err(error) => Err(error),
        }
    }

    pub fn recordings(&self, scope: Scope, text: &str, from: Option<&str>) -> Result<Page> {
        let scope = match scope {
            Scope::Mine => "mine",
            Scope::Shared => "shared",
            Scope::Public => "public",
        };
        let count = PAGE.to_string();
        let mut query = vec![("scope", scope), ("count", count.as_str())];
        if !text.trim().is_empty() {
            query.push(("text", text.trim()));
        }
        query.extend(from.map(|it| ("cursor", it)));
        read(&self.ask("GET", "recordings", &query, None)?)
    }

    pub fn files(&self, id: &str) -> Result<Files> {
        let mut found: Files = read(&self.ask("GET", "files", &[("recording", id)], None)?)?;
        found.files.retain(|it| {
            let known = session::is_data(&it.path) || session::is_about(&it.path);
            known && session::stays_inside(&it.path) && it.size <= pack::LIMIT as u64
        });
        Ok(found)
    }

    /// Opens what somebody shared, and gives its ID.
    pub fn follow(&self, link: &str) -> Result<String> {
        #[derive(Deserialize)]
        struct Found {
            recording: String,
        }
        let code = code_of(link).ok_or(Error::NotThere)?;
        Ok(read::<Found>(&self.ask("POST", "open", &[("link", code)], None)?)?.recording)
    }
}

/// Gets files, as they were. The addresses only work for a while.
pub fn fetch(files: &[&File]) -> Vec<Result<Vec<u8>>> {
    let ask = |file: &&File| Ask {
        method: "GET",
        address: file.url.clone(),
        // It is another server.
        token: None,
        body: None,
    };
    if !files.iter().all(|it| is_safe(&it.url)) {
        return vec![Err(Error::Protocol)];
    }
    let answers = web::ask(&files.iter().map(ask).collect::<Vec<_>>());
    let unpack = |(answer, file): (Result<Answer>, &&File)| {
        let answer = answer?;
        match answer.status {
            200 => {}
            404 => return Err(Error::NotThere),
            429 | 500.. => return Err(Error::Unreachable),
            _ => return Err(Error::Protocol),
        }
        let content = pack::unpack(&answer.bytes);
        content
            .filter(|it| it.len() as u64 == file.size)
            .ok_or(Error::Protocol)
    };
    answers.into_iter().zip(files).map(unpack).collect()
}

/// Secrets only go over a safe way, or stay on this computer.
fn is_safe(address: &str) -> bool {
    address.starts_with("https://") || address.starts_with("http://127.0.0.1:")
}

/// Whether a text is a link to a recording, and not something to look for.
pub fn code_of(link: &str) -> Option<&str> {
    let (address, code) = link.trim().split_once('#')?;
    let good = |it: u8| it.is_ascii_alphanumeric() || it == b'-' || it == b'_';
    (address.contains("://") && !code.is_empty() && code.bytes().all(good)).then_some(code)
}

fn read<T: DeserializeOwned>(answer: &Answer) -> Result<T> {
    serde_json::from_slice(&answer.bytes).map_err(|_| Error::Protocol)
}

fn encode(text: &str) -> String {
    text.bytes().fold(String::new(), |mut all, it| {
        if it.is_ascii_alphanumeric() || b"-_.~".contains(&it) {
            all.push(it.into());
        } else {
            let _ = write!(all, "%{it:02X}");
        }
        all
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_links() {
        assert_eq!(code_of(" https://a.example/s/#Ab-9_ "), Some("Ab-9_"));
        for text in [
            "",
            "Monza #7",
            "https://a.example/s/",
            "https://a.example/#a&b",
        ] {
            assert_eq!(code_of(text), None, "{text}");
        }
        assert_eq!(encode("é a&b"), "%C3%A9%20a%26b");
    }

    #[test]
    fn keeps_secrets_off_open_ways() {
        assert!(Cloud::open(NAME, "http://a.example", "s").is_err());
        assert!(Cloud::open("other", "https://a.example", "s").is_err());
        assert!(Cloud::open(NAME, "https://a.example/", "s").is_ok());
    }
}
