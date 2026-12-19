use super::*;

#[derive(Default)]
pub(super) struct TypedValueColumns {
    pub(super) text_value: Option<String>,
    pub(super) text_sort_key: Option<Vec<u8>>,
    pub(super) decimal_value: Option<String>,
    pub(super) decimal_sort_key: Option<Vec<u8>>,
    pub(super) bool_value: Option<i64>,
    pub(super) date_start: Option<String>,
    pub(super) date_end: Option<String>,
    pub(super) date_start_key: Option<i64>,
    pub(super) date_end_key: Option<i64>,
    pub(super) date_precision: Option<String>,
    pub(super) option_id: Option<String>,
}

pub(super) fn typed_columns(value: &PropertyValue) -> TypedValueColumns {
    match value {
        PropertyValue::Text { value, .. } | PropertyValue::Url { value, .. } => TypedValueColumns {
            text_value: Some(value.clone()),
            text_sort_key: Some(text_sort_key(value)),
            ..Default::default()
        },
        PropertyValue::Number { decimal, .. } => TypedValueColumns {
            decimal_value: Some(decimal.clone()),
            decimal_sort_key: decimal_sort_key(decimal),
            ..Default::default()
        },
        PropertyValue::Checkbox { checked, .. } => TypedValueColumns {
            bool_value: Some(*checked as i64),
            ..Default::default()
        },
        PropertyValue::Date { start, end, .. } => {
            let (start_key, precision) = date_key(start);
            let end_key = end.as_deref().and_then(|end| date_key(end).0);
            TypedValueColumns {
                date_start: Some(start.clone()),
                date_end: end.clone(),
                date_start_key: start_key,
                date_end_key: end_key,
                date_precision: precision.map(str::to_owned),
                ..Default::default()
            }
        }
        PropertyValue::Select { option_id, .. } | PropertyValue::Status { option_id, .. } => {
            TypedValueColumns {
                option_id: Some(option_id.clone()),
                ..Default::default()
            }
        }
        _ => Default::default(),
    }
}

pub(super) fn searchable_text(value: &PropertyValue) -> String {
    match value {
        PropertyValue::Text { value, .. } | PropertyValue::Url { value, .. } => value.clone(),
        PropertyValue::Select { option_id, .. } | PropertyValue::Status { option_id, .. } => {
            option_id.clone()
        }
        PropertyValue::MultiSelect { option_ids, .. } => option_ids.join(" "),
        _ => String::new(),
    }
}

pub(crate) fn text_sort_key(value: &str) -> Vec<u8> {
    value.to_lowercase().into_bytes()
}

pub(crate) fn decimal_sort_key(value: &str) -> Option<Vec<u8>> {
    let canonical = canonical_decimal(value).ok()?;
    if canonical == "0" {
        return Some(vec![0x80]);
    }
    let negative = canonical.starts_with('-');
    let unsigned = canonical.strip_prefix('-').unwrap_or(&canonical);
    let (whole, fraction) = unsigned.split_once('.').unwrap_or((unsigned, ""));
    let mut digits = format!("{whole}{fraction}");
    let leading = digits.bytes().take_while(|byte| *byte == b'0').count();
    digits.drain(..leading);
    let position = i64::try_from(whole.len())
        .ok()?
        .checked_sub(i64::try_from(leading).ok()?)?;
    let mut key = Vec::with_capacity(1 + 8 + digits.len());
    key.push(if negative { 0x01 } else { 0x81 });
    let sortable_position = (position ^ i64::MIN).to_be_bytes();
    if negative {
        key.extend(sortable_position.map(|byte| !byte));
        key.extend(digits.bytes().map(|byte| !byte));
        // Reverse prefix ordering too: -1.23 must precede -1.2.
        key.push(0xff);
    } else {
        key.extend(sortable_position);
        key.extend(digits.bytes());
    }
    Some(key)
}

pub(crate) fn date_key(value: &str) -> (Option<i64>, Option<&'static str>) {
    if value.len() == 10
        && value.as_bytes().get(4) == Some(&b'-')
        && value.as_bytes().get(7) == Some(&b'-')
    {
        let year = parse_digits(value, 0, 4);
        let month = parse_digits(value, 5, 2);
        let day = parse_digits(value, 8, 2);
        return match (year, month, day) {
            (Some(year), Some(month), Some(day)) => {
                (days_from_civil(year, month, day), Some("date"))
            }
            _ => (None, None),
        };
    }
    let bytes = value.as_bytes();
    if bytes.len() < 20
        || bytes.get(10) != Some(&b'T')
        || bytes.get(13) != Some(&b':')
        || bytes.get(16) != Some(&b':')
    {
        return (None, None);
    }
    let (year, month, day, hour, minute, second) = (
        parse_digits(value, 0, 4),
        parse_digits(value, 5, 2),
        parse_digits(value, 8, 2),
        parse_digits(value, 11, 2),
        parse_digits(value, 14, 2),
        parse_digits(value, 17, 2),
    );
    let (Some(year), Some(month), Some(day), Some(hour), Some(minute), Some(second)) =
        (year, month, day, hour, minute, second)
    else {
        return (None, None);
    };
    let timezone_start = value
        .find('Z')
        .or_else(|| value.rfind('+'))
        .or_else(|| value.rfind('-').filter(|index| *index > 10));
    let Some(timezone_start) = timezone_start else {
        return (None, None);
    };
    let offset = &value[timezone_start..];
    let offset_minutes = if offset == "Z" {
        0
    } else if offset.len() == 6 && offset.as_bytes().get(3) == Some(&b':') {
        let Some(hours) = parse_digits(offset, 1, 2) else {
            return (None, None);
        };
        let Some(minutes) = parse_digits(offset, 4, 2) else {
            return (None, None);
        };
        let sign = if offset.starts_with('-') { -1 } else { 1 };
        sign * (hours * 60 + minutes)
    } else {
        return (None, None);
    };
    let Some(days) = days_from_civil(year, month, day) else {
        return (None, None);
    };
    let Some(seconds) = days
        .checked_mul(86_400)
        .and_then(|seconds| seconds.checked_add(hour * 3_600 + minute * 60 + second))
        .and_then(|seconds| seconds.checked_sub(offset_minutes * 60))
    else {
        return (None, None);
    };
    (Some(seconds), Some("instant"))
}

pub(super) fn parse_digits(value: &str, start: usize, length: usize) -> Option<i64> {
    let bytes = value.as_bytes().get(start..start + length)?;
    bytes.iter().all(u8::is_ascii_digit).then(|| {
        bytes
            .iter()
            .fold(0_i64, |total, byte| total * 10 + i64::from(byte - b'0'))
    })
}

pub(super) fn days_from_civil(year: i64, month: i64, day: i64) -> Option<i64> {
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let year = year - i64::from(month <= 2);
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let month_from_march = month + if month > 2 { -3 } else { 9 };
    let day_of_year = (153 * month_from_march + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    Some(era * 146_097 + day_of_era - 719_468)
}
