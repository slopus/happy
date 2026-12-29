//! A chart's `plot`: everything a client needs to draw it without maths, as
//! `docs/genui/components/chart.md` describes it.

use crate::json::{Json, Object, number_text};

/// About how many intervals a value axis is divided into.
const TICK_INTERVALS: f64 = 4.0;

fn obj<const N: usize>(entries: [(&str, Json); N]) -> Json {
    Json::Object(entries.into_iter().collect())
}

/// JavaScript's `Math.round`: halves go up.
fn js_round(x: f64) -> f64 {
    let floor = x.floor();
    if x - floor >= 0.5 { floor + 1.0 } else { floor }
}

/// JavaScript's `Number(value.toPrecision(12))`, with `-0` made `0`: floating-point dust removed.
fn clean(value: f64) -> f64 {
    if !value.is_finite() || value == 0.0 {
        return if value == 0.0 { 0.0 } else { value };
    }
    // Every double's exact decimal expansion fits in 800 digits, so this rounds exactly, and
    // halves go away from zero as `toPrecision` takes them.
    let exact = format!("{:.800e}", value.abs());
    let (mantissa, exp) = exact.split_once('e').unwrap_or((&exact, "0"));
    let digits: Vec<u8> = mantissa
        .bytes()
        .filter(u8::is_ascii_digit)
        .map(|b| b - b'0')
        .collect();
    let mut kept: Vec<u8> = digits[..12].to_vec();
    let mut exp: i32 = exp.parse().unwrap_or(0);
    if digits[12] >= 5 {
        let mut i = 11;
        loop {
            if kept[i] < 9 {
                kept[i] += 1;
                break;
            }
            kept[i] = 0;
            if i == 0 {
                kept.insert(0, 1);
                kept.pop();
                exp += 1;
                break;
            }
            i -= 1;
        }
    }
    let text: String = kept.iter().map(|d| char::from(b'0' + d)).collect();
    let rounded: f64 = format!("{}.{}e{exp}", &text[..1], &text[1..])
        .parse()
        .unwrap_or(value.abs());
    if value < 0.0 { -rounded } else { rounded }
}

/// The symbol a `format.currency` writes before every number.
fn currency_symbol(code: &str) -> &'static str {
    match code {
        "USD" => "$",
        "EUR" => "€",
        "GBP" => "£",
        "JPY" | "CNY" => "¥",
        "INR" => "₹",
        "KRW" => "₩",
        "BRL" => "R$",
        "CAD" => "CA$",
        "AUD" => "A$",
        "CHF" => "CHF ",
        _ => "",
    }
}

/// `value` rounded to at most `decimals` digits after the point, halves up, as JavaScript's
/// `Math.round(value * 10 ** decimals) / 10 ** decimals` does.
fn round_to(value: f64, decimals: i32) -> f64 {
    let scale = 10f64.powi(decimals);
    js_round(value * scale) / scale
}

/// Thousands separators in the whole part of a number's text.
fn grouped(text: &str) -> String {
    let (whole, fraction) = text
        .split_once('.')
        .map_or((text, None), |(w, f)| (w, Some(f)));
    if whole.contains('e') {
        return text.to_owned();
    }
    let mut out = String::new();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    match fraction {
        Some(fraction) => format!("{out}.{fraction}"),
        None => out,
    }
}

/// A chart number as `components/chart.md` writes it, by `format.style`: `compact` (the
/// default) abbreviated with k, M or B and at most `format.decimals` decimals, one unless set;
/// `full` with every digit and thousands separators; `percent` times 100 with `%`. Then wrapped
/// in the format's prefix, currency symbol and suffix, with a negative sign before the prefix
/// (`-$1.2k`).
pub fn format_number(value: f64, format: Option<&Json>) -> String {
    let part = |key| {
        format
            .and_then(|f| f.get(key))
            .and_then(Json::as_str)
            .unwrap_or_default()
    };
    let decimals = format
        .and_then(|f| f.get("decimals"))
        .and_then(Json::as_f64)
        .map(|d| d.clamp(0.0, 4.0) as i32);
    let magnitude = value.abs();
    let (digits, unit) = match part("style") {
        "full" => (
            grouped(&number_text(round_to(magnitude, decimals.unwrap_or(0)))),
            "",
        ),
        "percent" => (
            number_text(round_to(clean(magnitude * 100.0), decimals.unwrap_or(1))),
            "%",
        ),
        _ => {
            let (scaled, unit) = if magnitude >= 1e9 {
                (magnitude / 1e9, "B")
            } else if magnitude >= 1e6 {
                (magnitude / 1e6, "M")
            } else if magnitude >= 1e3 {
                (magnitude / 1e3, "k")
            } else {
                (magnitude, "")
            };
            (number_text(round_to(scaled, decimals.unwrap_or(1))), unit)
        }
    };
    let sign = if value < 0.0 && digits != "0" {
        "-"
    } else {
        ""
    };
    format!(
        "{sign}{}{}{digits}{unit}{}",
        part("prefix"),
        currency_symbol(part("currency")),
        part("suffix")
    )
}

/// The most category labels drawn under the axis of a chart with more than
/// [`ALL_LABELS`]; the others are left blank.
const SHOWN_LABELS: usize = 8;
/// Charts with up to this many labels draw every one.
const ALL_LABELS: usize = 24;

/// The round step, 1, 2, 2.5 or 5 times a power of ten, at or above `rough`.
fn nice_step(rough: f64) -> f64 {
    let power = 10f64.powf(rough.log10().floor());
    let step = [1.0, 2.0, 2.5, 5.0, 10.0]
        .into_iter()
        .find(|factor| factor * power >= rough - power * 1e-9)
        .unwrap_or(10.0);
    clean(step * power)
}

/// Round ticks covering `low` to `high`, about `TICK_INTERVALS` apart.
fn value_axis(low: f64, mut high: f64, format: &dyn Fn(f64) -> String) -> Json {
    if low == high {
        high = if low == 0.0 { 1.0 } else { low + low.abs() };
    }
    let step = nice_step((high - low) / TICK_INTERVALS);
    let min = clean((low / step).floor() * step);
    let max = clean((high / step).ceil() * step);
    let mut ticks = Vec::new();
    let mut value = min;
    while value <= max + step / 2.0 {
        ticks.push(obj([
            ("value", Json::Number(value)),
            ("label", Json::String(format(value))),
        ]));
        value = clean(value + step);
    }
    obj([
        ("min", Json::Number(min)),
        ("max", Json::Number(max)),
        ("ticks", Json::Array(ticks)),
    ])
}

fn strings(values: &[Json]) -> Vec<String> {
    values
        .iter()
        .map(|v| v.as_str().unwrap_or_default().to_owned())
        .collect()
}

fn js_min(values: impl Iterator<Item = f64>, start: f64) -> f64 {
    values.fold(start, f64::min)
}

fn js_max(values: impl Iterator<Item = f64>, start: f64) -> f64 {
    values.fold(start, f64::max)
}

/// The plot a chart draws: series cut or padded to the labels, palette indices or named colours
/// with the others muted when one series is emphasised, a value axis of round ticks (bar and
/// area from zero, a line from zero unless its smallest value is more than half its largest),
/// labels abbreviated and wrapped in the format, and a text summary. A donut gets its drawable
/// slices in palette order, its total, and no axis.
pub fn compile_chart(chart: &Object) -> Object {
    let mut plot = plot(chart);
    if let Some(cap) = chart.get("maxHeight") {
        plot.insert("maxHeight", cap.clone());
    }
    plot
}

fn plot(chart: &Object) -> Object {
    let kind = chart.get("kind").and_then(Json::as_str).unwrap_or("line");
    let labels = strings(
        chart
            .get("labels")
            .and_then(Json::as_array)
            .unwrap_or_default(),
    );
    let entries: &[Json] = chart
        .get("series")
        .and_then(Json::as_array)
        .unwrap_or_default();
    let fmt = chart.get("format");
    let format = |v: f64| format_number(v, fmt);
    let series: Vec<Vec<Option<f64>>> = entries
        .iter()
        .map(|entry| {
            let values = entry
                .get("values")
                .and_then(Json::as_array)
                .unwrap_or_default();
            (0..labels.len())
                .map(|i| values.get(i).and_then(Json::as_f64))
                .collect()
        })
        .collect();
    let numbers = |values: &[Option<f64>]| -> Json {
        Json::Array(
            values
                .iter()
                .map(|v| v.map_or(Json::Null, Json::Number))
                .collect(),
        )
    };
    let label_list = |values: &[Option<f64>]| -> Json {
        Json::Array(
            values
                .iter()
                .map(|v| v.map_or(Json::Null, |v| Json::String(format(v))))
                .collect(),
        )
    };
    let name_of = |entry: &Json| {
        entry
            .get("name")
            .and_then(Json::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    let x = Json::Array(labels.iter().map(|l| Json::from(l.as_str())).collect());
    // Past `ALL_LABELS`, about `SHOWN_LABELS` evenly spaced labels, so they never overlap.
    let axis_x = if labels.len() > ALL_LABELS {
        let every = labels.len().div_ceil(SHOWN_LABELS);
        Json::Array(
            labels
                .iter()
                .enumerate()
                .map(|(i, l)| Json::from(if i % every == 0 { l.as_str() } else { "" }))
                .collect(),
        )
    } else {
        x.clone()
    };
    if kind == "donut" {
        let first = entries.first().map(name_of).unwrap_or_default();
        let values = series.first().cloned().unwrap_or_default();
        let slices: Vec<(String, f64)> = labels
            .iter()
            .zip(&values)
            .filter_map(|(label, v)| v.filter(|v| *v > 0.0).map(|v| (label.clone(), v)))
            .collect();
        let total = slices.iter().fold(0.0, |sum, (_, v)| sum + v);
        let total_label = chart
            .get("totalLabel")
            .and_then(Json::as_str)
            .unwrap_or("Total")
            .to_owned();
        let share = |v: f64| format!("{}%", number_text(js_round((v / total) * 100.0)));
        let parts: Vec<String> = slices
            .iter()
            .map(|(label, v)| format!("{label} {} ({})", format(*v), share(*v)))
            .collect();
        let summary = format!(
            "Donut chart of {first}, {} {}{}",
            total_label.to_lowercase(),
            format(total),
            if parts.is_empty() {
                ".".to_owned()
            } else {
                format!(": {}.", parts.join(", "))
            }
        );
        return [
            ("kind", Json::from("donut")),
            ("x", x),
            (
                "series",
                Json::Array(vec![obj([
                    ("name", Json::from(first.as_str())),
                    ("values", numbers(&values)),
                    ("labels", label_list(&values)),
                    ("color", Json::Number(1.0)),
                ])]),
            ),
            (
                "slices",
                Json::Array(
                    slices
                        .iter()
                        .enumerate()
                        .map(|(i, (label, v))| {
                            obj([
                                ("label", Json::from(label.as_str())),
                                ("value", Json::Number(*v)),
                                ("color", Json::Number((i + 1) as f64)),
                            ])
                        })
                        .collect(),
                ),
            ),
            (
                "center",
                obj([
                    ("value", Json::String(format(total))),
                    ("label", Json::from(total_label.as_str())),
                ]),
            ),
            // A donut always has a legend: name, value and percentage per slice.
            (
                "legend",
                Json::Array(
                    slices
                        .iter()
                        .enumerate()
                        .map(|(i, (label, v))| {
                            obj([
                                ("label", Json::from(label.as_str())),
                                ("color", Json::Number((i + 1) as f64)),
                                ("value", Json::String(format(*v))),
                                ("share", Json::String(share(*v))),
                            ])
                        })
                        .collect(),
                ),
            ),
            ("summary", Json::String(summary)),
        ]
        .into_iter()
        .collect();
    }
    let stacked = chart.get("stacked") == Some(&Json::Bool(true)) && kind != "line";
    let drawn: Vec<f64> = series.iter().flatten().filter_map(|v| *v).collect();
    let (low, high) = if stacked {
        let sums: Vec<(f64, f64)> = (0..labels.len())
            .map(|i| {
                series.iter().fold((0.0, 0.0), |(neg, pos), values| {
                    let v = values[i].unwrap_or(0.0);
                    if v >= 0.0 {
                        (neg, pos + v)
                    } else {
                        (neg + v, pos)
                    }
                })
            })
            .collect();
        (
            js_min(sums.iter().map(|s| s.0), 0.0),
            js_max(sums.iter().map(|s| s.1), 0.0),
        )
    } else {
        let (min, max) = if drawn.is_empty() {
            (0.0, 0.0)
        } else {
            (
                js_min(drawn.iter().copied(), f64::INFINITY),
                js_max(drawn.iter().copied(), f64::NEG_INFINITY),
            )
        };
        let from_zero = kind != "line" || !(min > 0.0 && min > max / 2.0);
        if from_zero {
            (min.min(0.0), max.max(0.0))
        } else {
            (min, max)
        }
    };
    // `yMin` and `yMax` replace the bounds, but never cut off a value.
    let bound = |key| chart.get(key).and_then(Json::as_f64);
    let (data_low, data_high) = if stacked {
        (low, high)
    } else {
        (
            js_min(drawn.iter().copied(), f64::INFINITY),
            js_max(drawn.iter().copied(), f64::NEG_INFINITY),
        )
    };
    let low = bound("yMin").map_or(low, |y| y.min(data_low));
    let high = bound("yMax").map_or(high, |y| y.max(data_high));
    let y = value_axis(low, high, &format);
    let emphasised = entries
        .iter()
        .any(|e| e.get("emphasis") == Some(&Json::Bool(true)));
    let kind_name = match kind {
        "area" => "Area",
        "bar" => "Bar",
        _ => "Line",
    };
    let range = if labels.len() == 1 {
        labels[0].clone()
    } else {
        format!(
            "{} to {}",
            labels.first().cloned().unwrap_or_default(),
            labels.last().cloned().unwrap_or_default()
        )
    };
    // A named colour replaces the series' palette index; emphasis still mutes the others.
    let colors: Vec<Json> = entries
        .iter()
        .enumerate()
        .map(|(i, e)| {
            if emphasised && e.get("emphasis") != Some(&Json::Bool(true)) {
                Json::from("muted")
            } else {
                e.get("color")
                    .cloned()
                    .unwrap_or(Json::Number((i + 1) as f64))
            }
        })
        .collect();
    let mut out = Object::new();
    out.insert("kind", Json::from(kind));
    out.insert("x", axis_x);
    out.insert("y", y);
    out.insert(
        "series",
        Json::Array(
            entries
                .iter()
                .enumerate()
                .map(|(i, e)| {
                    obj([
                        ("name", Json::String(name_of(e))),
                        ("values", numbers(&series[i])),
                        ("labels", label_list(&series[i])),
                        ("color", colors[i].clone()),
                    ])
                })
                .collect(),
        ),
    );
    if stacked {
        out.insert("stacked", Json::Bool(true));
    }
    // Two or more series name themselves in a legend.
    if entries.len() > 1 {
        out.insert(
            "legend",
            Json::Array(
                entries
                    .iter()
                    .enumerate()
                    .map(|(i, e)| {
                        obj([
                            ("label", Json::String(name_of(e))),
                            ("color", colors[i].clone()),
                        ])
                    })
                    .collect(),
            ),
        );
    }
    let mut summary = vec![format!("{kind_name} chart, {range}.")];
    for (i, e) in entries.iter().enumerate() {
        let points: Vec<String> = labels
            .iter()
            .enumerate()
            .map(|(at, label)| {
                let value = series[i][at].map_or_else(|| "no value".to_owned(), format);
                format!("{label} {value}")
            })
            .collect();
        summary.push(format!("{}: {}.", name_of(e), points.join(", ")));
    }
    out.insert("summary", Json::String(summary.join(" ")));
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json;

    fn chart(text: &str) -> Object {
        compile_chart(json::parse(text).unwrap().as_object().unwrap())
    }

    #[test]
    fn abbreviates_numbers_with_the_sign_before_the_prefix() {
        let dollars = json::parse(r#"{"prefix":"$"}"#).unwrap();
        assert_eq!(format_number(1_240_000.0, Some(&dollars)), "$1.2M");
        assert_eq!(format_number(-1200.0, Some(&dollars)), "-$1.2k");
        let ms = json::parse(r#"{"suffix":" ms"}"#).unwrap();
        assert_eq!(format_number(42.0, Some(&ms)), "42 ms");
        assert_eq!(format_number(2_500_000_000.0, None), "2.5B");
        assert_eq!(format_number(-0.04, None), "0");
    }

    #[test]
    fn starts_bars_at_zero_and_a_high_line_near_its_values() {
        let bar =
            chart(r#"{"kind":"bar","labels":["a","b"],"series":[{"name":"s","values":[90,110]}]}"#);
        let ticks: Vec<f64> = bar
            .get("y")
            .unwrap()
            .get("ticks")
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t.get("value").unwrap().as_f64().unwrap())
            .collect();
        assert_eq!(ticks, [0.0, 50.0, 100.0, 150.0]);
        let line = chart(
            r#"{"kind":"line","labels":["a","b","c"],"series":[{"name":"s","values":[90,110]},{"name":"t","values":[95,100,105],"emphasis":true}]}"#,
        );
        let y = line.get("y").unwrap();
        assert_eq!(y.get("min").unwrap().as_f64(), Some(90.0));
        let labels: Vec<&str> = y
            .get("ticks")
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t.get("label").unwrap().as_str().unwrap())
            .collect();
        assert_eq!(labels, ["90", "95", "100", "105", "110"]);
        assert_eq!(
            line.get("series").unwrap().stringify(),
            r#"[{"name":"s","values":[90,110,null],"labels":["90","110",null],"color":"muted"},{"name":"t","values":[95,100,105],"labels":["95","100","105"],"color":2}]"#
        );
    }

    #[test]
    fn draws_a_donuts_positive_slices_with_its_total_and_summary() {
        let donut = chart(
            r#"{"kind":"donut","labels":["Cloud","Office","Refunds"],"series":[{"name":"Spend","values":[300,100,-20]}],"format":{"prefix":"$"}}"#,
        );
        assert_eq!(
            donut.get("slices").unwrap().stringify(),
            r#"[{"label":"Cloud","value":300,"color":1},{"label":"Office","value":100,"color":2}]"#
        );
        assert_eq!(
            donut.get("center").unwrap().stringify(),
            r#"{"value":"$400","label":"Total"}"#
        );
        assert_eq!(
            donut.get("summary").unwrap().as_str(),
            Some("Donut chart of Spend, total $400: Cloud $300 (75%), Office $100 (25%).")
        );
    }

    #[test]
    fn rounds_to_twelve_digits_with_halves_away_from_zero() {
        assert_eq!(clean(0.1 + 0.2), 0.3);
        assert_eq!(clean(123456789012.5), 123456789013.0);
        assert_eq!(clean(-0.0), 0.0);
        assert_eq!(clean(-2.5e-13 * 0.0), 0.0);
    }
}
