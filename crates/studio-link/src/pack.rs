//! Files on their way from a Cornera logger (`internal/pack` in mako-hub):
//! Zstandard around pieces of the file, with a checksum at the end.

mod columns;

use columns::Header;
use std::io::Read;

const MAGIC: &[u8] = b"MAKO\x01";
const PLAIN: u8 = 0;
const COLUMNS: u8 = 1;
const END: u8 = 2;
/// The largest file. Loggers start a new one long before.
pub const LIMIT: usize = 64 << 20;
/// How far back Zstandard may look, so that nobody can fill the memory.
const WINDOW: u64 = 8 << 20;

/// The file, or nothing if it is not the one that was packed.
pub fn unpack(packed: &[u8]) -> Option<Vec<u8>> {
    let decoder =
        ruzstd::decoding::StreamingDecoder::new_with_max_window_size(packed, WINDOW).ok()?;
    let mut content = Vec::new();
    let most = 2 * LIMIT;
    decoder
        .take(most as u64)
        .read_to_end(&mut content)
        .ok()
        .filter(|it| *it < most)?;
    let mut rest = Reader(content.strip_prefix(MAGIC)?);
    let mut file = Vec::new();
    let mut header = None;
    loop {
        match rest.take(1)?[0] {
            PLAIN => {
                let length = usize::try_from(rest.number()?).ok()?;
                file.extend_from_slice(rest.take(length)?);
            }
            COLUMNS => {
                if header.is_none() {
                    header = Header::read(&file);
                }
                header.as_ref()?.rebuild(&mut rest, &mut file)?;
            }
            END => return (rest.0 == checksum(&file).to_be_bytes()).then_some(file),
            _ => return None,
        }
        if file.len() > LIMIT {
            return None;
        }
    }
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, length: usize) -> Option<&'a [u8]> {
        let (piece, rest) = self.0.split_at_checked(length)?;
        self.0 = rest;
        Some(piece)
    }

    /// Seven bits in each byte, the last ones first.
    fn number(&mut self) -> Option<u64> {
        let mut value = 0;
        for shift in (0..64).step_by(7) {
            let byte = self.take(1)?[0];
            value |= u64::from(byte & 0x7f) << shift;
            if byte < 0x80 {
                return Some(value);
            }
        }
        None
    }

    /// 0, -1, 1, -2, … are 0, 1, 2, 3, …
    fn signed(&mut self) -> Option<i64> {
        let value = self.number()?;
        Some((value >> 1) as i64 ^ -((value & 1) as i64))
    }
}

/// CRC-64 of ECMA-182.
fn checksum(bytes: &[u8]) -> u64 {
    const TABLE: [u64; 256] = {
        let mut table = [0; 256];
        let mut index = 0;
        while index < 256 {
            let mut value = index as u64;
            let mut bit = 0;
            while bit < 8 {
                let odd = value & 1 == 1;
                value >>= 1;
                if odd {
                    value ^= 0xc96c_5795_d787_0f42;
                }
                bit += 1;
            }
            table[index] = value;
            index += 1;
        }
        table
    };
    let next = |sum: u64, byte: &u8| TABLE[usize::from(sum as u8 ^ byte)] ^ (sum >> 8);
    !bytes.iter().fold(!0, next)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Made by mako-hub out of "a recording".
    const PACKED: &str = "28b52ffd0000d900004d414b4f01000b61207265636f7264696e6702e585102aa12083a6";

    #[test]
    fn unpacks_what_a_logger_packed() {
        let packed = crate::unhex(PACKED).unwrap();
        assert_eq!(unpack(&packed).as_deref(), Some(&b"a recording"[..]));
        for end in 0..packed.len() {
            assert_eq!(unpack(&packed[..end]), None, "{end}");
        }
        assert_eq!(unpack(b"something else"), None);
    }

    /// Packed by mako-hub, from invented values.
    #[test]
    fn makes_a_recording_again_from_its_columns() {
        let packed = include_bytes!("../tests/files/columns.pack");
        let recording = include_bytes!("../tests/files/columns.ocf");
        assert!(unpack(packed).as_deref() == Some(&recording[..]));
        for end in (0..packed.len()).step_by(997) {
            assert_eq!(unpack(&packed[..end]), None, "{end}");
        }
    }

    #[test]
    fn has_the_usual_checksum() {
        assert_eq!(checksum(b"123456789"), 0x995d_c9bb_df19_39fa);
    }
}
