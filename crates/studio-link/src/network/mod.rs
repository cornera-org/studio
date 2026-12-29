//! Devices on the network of this computer, and servers on the internet.

mod cornera_lan;
mod finder;
mod pinned;
mod receiver;
pub mod web;

pub use finder::Finder;
pub use receiver::{Identity, Receiver};

use crate::{Access, Error, Link, Place, Result};

pub fn open(place: &Place, access: &Access) -> Result<Box<dyn Link>> {
    match place.protocol.as_str() {
        cornera_lan::NAME => Ok(Box::new(cornera_lan::Client::open(place, access)?)),
        other => Err(Error::UnknownProtocol(other.to_owned())),
    }
}

/// Asks a device to let this computer in. Gets the code to compare with the one
/// on the device, and waits until someone has. Gives the device's own name, too:
/// a place that somebody typed only has its address.
pub fn pair(
    place: &Place,
    id: &str,
    name: &str,
    show_code: &mut dyn FnMut(&str),
) -> Result<(String, Access)> {
    match place.protocol.as_str() {
        cornera_lan::NAME => cornera_lan::pair(place, id, name, show_code),
        other => Err(Error::UnknownProtocol(other.to_owned())),
    }
}
