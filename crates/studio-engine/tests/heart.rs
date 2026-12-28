//! What a heart rate strap adds to a recording.

use studio_engine::avro::{self, Column, Table};
use studio_engine::{Catalog, Choice, Session};

fn table(name: &str, time: Vec<f64>, values: Vec<f64>) -> Table {
    let column = |name: &str, values| Column {
        name: name.into(),
        unit: None,
        values,
    };
    Table {
        name: name.into(),
        created: Some(1.79e9),
        columns: vec![column("time", time), column("value", values)],
    }
}

#[test]
fn shows_the_heart_rate_and_the_beats() {
    let folder = std::env::temp_dir().join(format!("studio-heart-{}", std::process::id()));
    // Without skin contact between 2 and 10 s.
    let rate = table(
        "heart_rate",
        vec![1000.0, 2000.0, 10_000.0, 11_000.0],
        vec![120.0, 122.0, 150.0, 152.0],
    );
    let beats = table(
        "rr_interval",
        vec![1000.0, 1500.0, 1990.0],
        vec![500.0, 500.0, 490.0],
    );
    for table in [&rate, &beats] {
        let stream = folder.join(&table.name);
        std::fs::create_dir_all(&stream).unwrap();
        std::fs::write(stream.join("0.ocf"), avro::write(table)).unwrap();
    }
    let session = Session::open(&folder, &Catalog::load([]).0, &Choice::default());
    std::fs::remove_dir_all(&folder).unwrap();
    let session = session.unwrap();

    let rate = session.channel("heart_rate").unwrap();
    assert_eq!(rate.unit, "bpm");
    assert_eq!(*rate.values, [120.0, 122.0, 150.0, 152.0]);
    let begin = rate.time[0];
    let [between, without] = rate.sample(&[begin + 0.5, begin + 5.0])[..] else {
        unreachable!()
    };
    assert!((between - 121.0).abs() < 1e-3);
    assert!(without.is_nan());

    let beats = session.channel("rr_interval").unwrap();
    assert_eq!(beats.unit, "ms");
    assert_eq!(*beats.values, [500.0, 500.0, 490.0]);
}
