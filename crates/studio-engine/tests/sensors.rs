//! Recordings that tell by themselves what they are.

use studio_engine::avro::{self, Column, Table};
use studio_engine::{Catalog, Choice, Session};

const NAN: f64 = f64::NAN;

fn field(name: &str, title: &str, unit: &str, values: &[f64]) -> Column {
    let told = |it: &str| (!it.is_empty()).then(|| it.to_owned());
    Column {
        name: name.into(),
        title: told(title),
        unit: told(unit),
        values: values.into(),
        ..Column::default()
    }
}

fn open(name: &str, tables: &[(&str, Vec<Column>)]) -> Session {
    let folder = std::env::temp_dir().join(format!("studio-{name}-{}", std::process::id()));
    for (name, columns) in tables {
        let stream = folder.join(name);
        std::fs::create_dir_all(&stream).unwrap();
        let table = Table {
            name: (*name).into(),
            created: Some(1.79e9),
            columns: columns.clone(),
        };
        std::fs::write(stream.join("0.ocf"), avro::write(&table)).unwrap();
    }
    let session = Session::open(&folder, &Catalog::load([]).0, &Choice::default());
    std::fs::remove_dir_all(&folder).unwrap();
    session.unwrap()
}

#[test]
fn shows_a_sensor_that_nobody_knows() {
    let time = [0.0, 1000.0, 2000.0];
    let mut speed = field("speed", "Wind speed", "km/h", &[1.0, 2.0, 3.0]);
    speed.decimals = Some(1);
    let mut mode = field("mode", "Mode", "", &[1.0, 2.0, 2.0]);
    mode.step = true;
    let raw = field("raw", "", "mV", &[7.0, 8.0, 9.0]);
    let wind = vec![field("time", "", "ms", &time), speed, mode, raw];
    let gps = vec![
        field("time", "", "ms", &time),
        field("spd", "Speed", "km/h", &[100.0, 101.0, 102.0]),
    ];
    // In this order, the wind comes first.
    let session = open("wind", &[("a_wind", wind), ("gps", gps)]);
    assert_eq!(
        *session.channel("speed").unwrap().values,
        [100.0, 101.0, 102.0]
    );

    let speed = session.channel("a_wind.speed").unwrap();
    assert_eq!(speed.name.as_deref(), Some("Wind speed"));
    assert_eq!((speed.unit.as_str(), speed.decimals), ("km/h", Some(1)));
    assert!(!speed.step);
    let mode = session.channel("a_wind.mode").unwrap();
    assert_eq!((mode.step, mode.decimals), (true, Some(0)));
    let raw = session.channel("a_wind.raw").unwrap();
    assert_eq!(raw.name.as_deref(), Some("raw"));
}

#[test]
fn leaves_out_what_is_missing() {
    // Without skin contact between 3 and 10 s, and not all beats have a time.
    let heart = vec![
        field("time", "", "ms", &[1000.0, 2000.0, 3000.0, 10_000.0]),
        field("bpm", "Heart rate", "bpm", &[120.0, 122.0, 124.0, 150.0]),
        field("rr_ms", "", "ms", &[500.5, NAN, 480.5, NAN]),
        field("spare", "Spare", "", &[NAN; 4]),
    ];
    let session = open("heart", &[("heart", heart)]);
    let rate = session.channel("heart_rate").unwrap();
    assert_eq!(rate.unit, "bpm");
    assert_eq!(*rate.time, [1.0, 2.0, 3.0, 10.0]);
    let found = rate.sample(&[1.5, 6.0]);
    assert!((found[0] - 121.0).abs() < 1e-3 && found[1].is_nan());

    let beats = session.channel("rr_interval").unwrap();
    assert_eq!(
        (&*beats.time, &*beats.values),
        (&vec![1.0, 3.0], &vec![500.5, 480.5])
    );
    assert!(session.channel("heart.spare").is_none());
}
