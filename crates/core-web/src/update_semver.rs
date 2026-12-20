use std::cmp::Ordering;

pub fn is_newer(latest: &str, current: &str) -> bool {
    let Some(next) = parse_version(latest) else {
        return false;
    };
    let Some(cur) = parse_version(current) else {
        return false;
    };
    compare_versions(&next, &cur) == Ordering::Greater
}

#[derive(Debug, PartialEq, Eq)]
struct ParsedVersion {
    nums: [u64; 3],
    pre: Vec<String>,
}

fn parse_version(raw: &str) -> Option<ParsedVersion> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let without_build = trimmed.split('+').next().unwrap_or(trimmed);
    let (core, pre_raw) = match without_build.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (without_build, None),
    };
    let parts: Vec<&str> = core.split('.').collect();
    if parts.is_empty() || parts.len() > 3 {
        return None;
    }
    let mut nums = [0u64; 3];
    for (idx, part) in parts.iter().enumerate() {
        nums[idx] = part.parse::<u64>().ok()?;
    }
    let pre = pre_raw
        .map(|p| p.split('.').map(|s| s.to_ascii_lowercase()).collect())
        .unwrap_or_default();
    Some(ParsedVersion { nums, pre })
}

fn compare_versions(a: &ParsedVersion, b: &ParsedVersion) -> Ordering {
    match a.nums.cmp(&b.nums) {
        Ordering::Equal => compare_prerelease(&a.pre, &b.pre),
        other => other,
    }
}

fn compare_prerelease(a: &[String], b: &[String]) -> Ordering {
    if a.is_empty() && b.is_empty() {
        return Ordering::Equal;
    }
    if a.is_empty() {
        return Ordering::Greater;
    }
    if b.is_empty() {
        return Ordering::Less;
    }
    for (left, right) in a.iter().zip(b.iter()) {
        let ord = match (left.parse::<u64>(), right.parse::<u64>()) {
            (Ok(x), Ok(y)) => x.cmp(&y),
            (Ok(_), Err(_)) => Ordering::Less,
            (Err(_), Ok(_)) => Ordering::Greater,
            (Err(_), Err(_)) => left.cmp(right),
        };
        if ord != Ordering::Equal {
            return ord;
        }
    }
    a.len().cmp(&b.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_versions_with_v_prefix_and_prerelease() {
        assert!(is_newer("v0.2.0", "0.1.0"));
        assert!(is_newer("0.1.10", "0.1.9"));
        assert!(!is_newer("v0.1.0", "0.1.0"));
        assert!(!is_newer("0.1.0", "0.1.1"));
        assert!(is_newer("1.0.0", "1.0.0-beta.1"));
        assert!(!is_newer("1.0.0-beta.2", "1.0.0"));
        assert!(is_newer("1.0.0-beta.10", "1.0.0-beta.2"));
    }
}
