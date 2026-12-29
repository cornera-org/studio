//! Blocks of a recording whose values are stored field by field. This is the
//! reading half of `column.go`, `avro.go` and `step.go` in mako-hub.

use super::Reader;
use serde_json::Value;

const SYNC: usize = 16;
/// Of one piece, so that nobody can fill the memory.
const RECORDS: usize = 8 * (16 << 10);

const TABLE: u8 = 4;
const SPLIT: u8 = 8;
const STEP: u8 = 16;

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Int,
    Long,
    Float,
    Double,
}

impl Kind {
    /// In bytes.
    fn width(self) -> usize {
        match self {
            Self::Int | Self::Float => 4,
            Self::Long | Self::Double => 8,
        }
    }
}

/// The types of the fields, and the marker after each block.
pub struct Header {
    kinds: Vec<Kind>,
    marker: [u8; SYNC],
}

impl Header {
    /// From the start of a recording.
    pub fn read(file: &[u8]) -> Option<Self> {
        let mut reader = Reader(file.strip_prefix(b"Obj\x01")?);
        let (mut schema, mut codec) = (None, None);
        loop {
            let count = reader.signed()?;
            if count == 0 {
                break;
            }
            for _ in 0..u64::try_from(count).ok()? {
                let mut text = || {
                    let length = usize::try_from(reader.signed()?).ok()?;
                    reader.take(length)
                };
                let (name, value) = (text()?, text()?);
                match name {
                    b"avro.schema" => schema = Some(value),
                    b"avro.codec" => codec = Some(value),
                    _ => {}
                }
            }
        }
        let marker = reader.take(SYNC)?.try_into().ok()?;
        let schema: Value = serde_json::from_slice(schema?).ok()?;
        if codec? != b"snappy" || schema["type"] != "record" {
            return None;
        }
        let kind = |field: &Value| match field["type"].as_str()? {
            "int" => Some(Kind::Int),
            "long" => Some(Kind::Long),
            "float" => Some(Kind::Float),
            "double" => Some(Kind::Double),
            _ => None,
        };
        let kinds: Vec<Kind> = schema["fields"]
            .as_array()?
            .iter()
            .map(kind)
            .collect::<Option<_>>()?;
        (!kinds.is_empty()).then_some(Self { kinds, marker })
    }

    /// Makes the blocks again, up to the last bit.
    pub fn rebuild(&self, reader: &mut Reader, file: &mut Vec<u8>) -> Option<()> {
        let blocks = reader.number()?;
        let (mut counts, mut total) = (Vec::new(), 0);
        for _ in 0..blocks {
            let count = usize::try_from(reader.number()?).ok()?;
            total = count.checked_add(total).filter(|it| *it <= RECORDS)?;
            counts.push(count);
        }
        if total == 0 {
            return None;
        }
        let mut columns: Vec<Vec<u64>> = Vec::new();
        for kind in &self.kinds {
            let column = column(reader, *kind, total, columns.last())?;
            columns.push(column);
        }
        let mut encoder = snap::raw::Encoder::new();
        let (mut data, mut record) = (Vec::new(), 0);
        for count in counts {
            data.clear();
            for at in record..record + count {
                for (kind, column) in self.kinds.iter().zip(&columns) {
                    put(&mut data, *kind, column[at]);
                }
            }
            record += count;
            let packed = encoder.compress_vec(&data).ok()?;
            put_number(file, 2 * count as u64);
            put_number(file, 2 * (packed.len() as u64 + 4));
            file.extend_from_slice(&packed);
            file.extend_from_slice(&crc32fast::hash(&data).to_be_bytes());
            file.extend_from_slice(&self.marker);
        }
        Some(())
    }
}

fn put_number(out: &mut Vec<u8>, mut value: u64) {
    while value >= 0x80 {
        out.push(value as u8 | 0x80);
        value >>= 7;
    }
    out.push(value as u8);
}

/// Values are unsigned numbers in the same order as what they mean.
fn put(out: &mut Vec<u8>, kind: Kind, value: u64) {
    match kind {
        Kind::Int => {
            let value = i64::from((value as u32 ^ 1 << 31) as i32);
            put_number(out, (value << 1 ^ value >> 63) as u64);
        }
        Kind::Long => {
            let value = (value ^ 1 << 63) as i64;
            put_number(out, (value << 1 ^ value >> 63) as u64);
        }
        Kind::Float => {
            let value = value as u32;
            let bits = if value >> 31 == 1 {
                value ^ 1 << 31
            } else {
                !value
            };
            out.extend_from_slice(&bits.to_le_bytes());
        }
        Kind::Double => {
            let bits = if value >> 63 == 1 {
                value ^ 1 << 63
            } else {
                !value
            };
            out.extend_from_slice(&bits.to_le_bytes());
        }
    }
}

fn column(
    reader: &mut Reader,
    kind: Kind,
    count: usize,
    before: Option<&Vec<u64>>,
) -> Option<Vec<u64>> {
    let how = reader.take(1)?[0];
    let guess = how & 3;
    if guess == 3 || how >= 2 * STEP {
        return None;
    }
    let changed: Option<Vec<bool>> = if how & SPLIT == 0 {
        None
    } else {
        let list = before?;
        let same = list.windows(2).map(|it| it[0] != it[1]);
        Some(std::iter::once(true).chain(same).collect())
    };
    let changed = changed.as_deref();
    if how & STEP != 0 {
        if kind != Kind::Float || how & TABLE != 0 {
            return None;
        }
        let mut list = guessed(reader, 4, count, changed, guess)?;
        let step = f64::from_le_bytes(reader.take(8)?.try_into().ok()?);
        for it in &mut list {
            let value = (f64::from(*it as u32 as i32) * step) as f32;
            let bits = value.to_bits();
            let key = if bits >> 31 == 0 {
                bits | 1 << 31
            } else {
                !bits
            };
            *it = u64::from(key);
        }
        return Some(list);
    }
    if how & TABLE == 0 {
        return guessed(reader, kind.width(), count, changed, guess);
    }
    let mut list = guessed(reader, 2, count, changed, guess)?;
    let mask = mask(kind.width());
    let size = reader.number()?;
    let (mut table, mut last, mut step) = (Vec::new(), 0u64, 0u64);
    // It ends with what there is, whatever the size says.
    for _ in 0..size {
        let change = reader.signed()? as u64;
        let value = last.wrapping_add(step).wrapping_add(change) & mask;
        step = value.wrapping_sub(last);
        last = value;
        table.push(value);
    }
    for it in &mut list {
        *it = *table.get(*it as usize)?;
    }
    Some(list)
}

fn mask(width: usize) -> u64 {
    u64::MAX >> (64 - 8 * width)
}

/// Numbers less what was guessed from the ones before: the highest byte of all,
/// then the next one.
fn guessed(
    reader: &mut Reader,
    width: usize,
    count: usize,
    changed: Option<&[bool]>,
    guess: u8,
) -> Option<Vec<u64>> {
    let planes = reader.take(width * count)?;
    let mask = mask(width);
    // Those of records in which the field before changed come first.
    let mut first = 0;
    let mut second = changed.map_or(0, |it| it.iter().filter(|it| **it).count());
    let (mut before, mut last) = (0u64, 0u64);
    let mut list = Vec::with_capacity(count);
    for index in 0..count {
        let place = match changed {
            Some(changed) if !changed[index] => &mut second,
            _ => &mut first,
        };
        let at = *place;
        *place += 1;
        let left = (0..width).fold(0, |all, plane| {
            all << 8 | u64::from(planes[at + plane * count])
        });
        let unfolded = left >> 1 ^ (left & 1).wrapping_neg();
        let value = match guess {
            0 => left,
            1 => unfolded.wrapping_add(last),
            _ => unfolded.wrapping_add(last.wrapping_mul(2).wrapping_sub(before)),
        } & mask;
        (before, last) = (last, value);
        list.push(value);
    }
    Some(list)
}
