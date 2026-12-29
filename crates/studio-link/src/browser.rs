//! What is left in a browser, which keeps programs away from the network around
//! them. Images still come: the page gets them.

use crate::{Access, Error, Link, Place, Result, Shelf};
use serde::{Deserialize, Serialize};

pub fn open(place: &Place, _: &Access) -> Result<Box<dyn Link>> {
    Err(Error::UnknownProtocol(place.protocol.clone()))
}

pub fn pair(place: &Place, _: &str, _: &str, _: &mut dyn FnMut(&str)) -> Result<(String, Access)> {
    Err(Error::UnknownProtocol(place.protocol.clone()))
}

pub struct Finder;

impl Finder {
    pub fn start(
        _: impl IntoIterator<Item = (String, String)>,
        _: impl Fn(Vec<Place>) + Send + Sync + 'static,
    ) -> Option<Self> {
        None
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Identity;

impl Identity {
    pub fn new() -> Result<Self> {
        Err(Error::Unreachable)
    }

    pub fn link(&self, _: &str, _: u16) -> String {
        String::new()
    }
}

pub struct Receiver;

impl Receiver {
    pub fn start(_: (&str, u16, &str), _: &Identity, _: &str, _: impl Shelf) -> Result<Self> {
        Err(Error::Unreachable)
    }

    pub fn stop(self) {}
}

pub mod web {
    use crate::{Answer, Ask, Error, Result, hex};
    use std::io::ErrorKind;
    use std::time::Duration;

    #[derive(Debug)]
    pub struct Image {
        pub bytes: Vec<u8>,
        /// The browser knows, and keeps them by itself.
        pub fresh: Duration,
    }

    /// The page has the internet as files. One that is not there yet is
    /// unreachable: the page gets it, and asks for the same once more.
    pub fn image(url: &str) -> Result<Image> {
        let bytes = std::fs::read(format!("/web/{url}")).map_err(|it| match it.kind() {
            ErrorKind::NotFound => Error::NotThere,
            ErrorKind::PermissionDenied => Error::NotAllowed,
            _ => Error::Unreachable,
        })?;
        let fresh = Duration::ZERO;
        Ok(Image { bytes, fresh })
    }

    /// As with images, but the page only gets them once all are asked for.
    /// The answer has its status in front, in two bytes.
    pub fn ask(asks: &[Ask]) -> Vec<Result<Answer>> {
        let one = |ask: &Ask| {
            let name = serde_json::to_vec(ask).map_err(|_| Error::Protocol)?;
            let mut bytes = std::fs::read(format!("/web/ask/{}", hex(&name)))
                .map_err(|_| Error::Unreachable)?;
            let status = bytes.first_chunk().ok_or(Error::Protocol)?;
            let status = u16::from_be_bytes(*status);
            bytes.drain(..2);
            Ok(Answer { status, bytes })
        };
        asks.iter().map(one).collect()
    }

    pub fn text(_: &str) -> Result<String> {
        Err(Error::Unreachable)
    }
}
