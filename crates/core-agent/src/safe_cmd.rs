//! Pure, IO-free classifier for safe read-only shell commands (Grok Build aligned).

const SAFE_SIMPLE_BINS: &[&str] = &[
    "ls",
    "ll",
    "pwd",
    "tree",
    "stat",
    "file",
    "wc",
    "du",
    "df",
    "cat",
    "head",
    "tail",
    "less",
    "more",
    "bat",
    "nl",
    "realpath",
    "readlink",
    "basename",
    "dirname",
    "md5",
    "md5sum",
    "shasum",
    "sha256sum",
    "rg",
    "grep",
    "egrep",
    "fgrep",
    "ag",
    "fd",
    "awk",
    "sort",
    "uniq",
    "cut",
    "tr",
    "diff",
    "jq",
    "yq",
    "echo",
    "printf",
    "true",
    "false",
    "which",
    "whereis",
    "type",
    "uname",
    "whoami",
    "id",
    "hostname",
    "date",
    "uptime",
    "ps",
    "env",
    "printenv",
    "cd",
];

const SAFE_GIT_SUBCOMMANDS: &[&str] = &[
    "status",
    "diff",
    "log",
    "show",
    "rev-parse",
    "ls-files",
    "ls-tree",
    "blame",
    "shortlog",
    "describe",
    "remote",
    "stash",
];

/// Returns true when every chained/piped segment is a safe read-only inspection command.
pub fn is_readonly_shell_command(command: &str) -> bool {
    let trimmed = command.trim();
    if trimmed.is_empty() || trimmed.contains("$(") || trimmed.contains('`') {
        return false;
    }
    let cleaned = strip_benign_redirects(trimmed);
    if cleaned.contains('>') || cleaned.contains('<') {
        return false;
    }
    let segments = split_shell_segments(&cleaned);
    !segments.is_empty() && segments.iter().all(|seg| is_safe_segment(seg))
}

fn strip_benign_redirects(input: &str) -> String {
    input
        .replace("2>/dev/null", "")
        .replace("2> /dev/null", "")
        .replace("2>&1", "")
}

fn split_shell_segments(input: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_single = false;
    let mut in_double = false;
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '\'' && !in_double {
            in_single = !in_single;
            cur.push(ch);
        } else if ch == '"' && !in_single {
            in_double = !in_double;
            cur.push(ch);
        } else if !in_single && !in_double && matches!(ch, ';' | '|' | '&') {
            if !cur.trim().is_empty() {
                out.push(cur.trim().to_string());
            }
            cur.clear();
            if i + 1 < chars.len() && chars[i + 1] == ch && ch != ';' {
                i += 1;
            }
        } else {
            cur.push(ch);
        }
        i += 1;
    }
    if !cur.trim().is_empty() {
        out.push(cur.trim().to_string());
    }
    out
}

fn is_safe_segment(segment: &str) -> bool {
    let tokens: Vec<&str> = segment.split_whitespace().collect();
    if tokens.is_empty() {
        return false;
    }
    let mut idx = 0;
    while idx < tokens.len() && tokens[idx].contains('=') && !tokens[idx].starts_with('-') {
        idx += 1;
    }
    if idx >= tokens.len() {
        return false;
    }
    let bin = tokens[idx].rsplit('/').next().unwrap_or(tokens[idx]);
    let args = &tokens[idx + 1..];
    if is_version_check(bin, args) {
        return true;
    }
    match bin {
        "find" => is_safe_find(args),
        "sed" => is_safe_sed(args),
        "git" => is_safe_git(args),
        "command" => args.first().copied() == Some("-v"),
        _ => SAFE_SIMPLE_BINS.contains(&bin),
    }
}

fn is_version_check(_bin: &str, args: &[&str]) -> bool {
    matches!(args, ["--version"] | ["-v"] | ["-V"] | ["version"])
}

fn is_safe_find(args: &[&str]) -> bool {
    !args.iter().any(|a| {
        matches!(
            *a,
            "-delete" | "-exec" | "-execdir" | "-ok" | "-okdir" | "-fprint" | "-fls"
        )
    })
}

fn is_safe_sed(args: &[&str]) -> bool {
    !args
        .iter()
        .any(|a| *a == "-i" || a.starts_with("-i.") || *a == "--in-place")
}

fn is_safe_git(args: &[&str]) -> bool {
    let mut i = 0;
    while i < args.len() {
        if matches!(args[i], "-C" | "-c" | "--git-dir" | "--work-tree") {
            i += 2;
            continue;
        }
        if args[i].starts_with('-') {
            i += 1;
            continue;
        }
        break;
    }
    let Some(&sub) = args.get(i) else {
        return false;
    };
    let rest = &args[i + 1..];
    match sub {
        "branch" => !rest
            .iter()
            .any(|a| matches!(*a, "-d" | "-D" | "-m" | "-M" | "--delete" | "--move")),
        "tag" => !rest.iter().any(|a| matches!(*a, "-d" | "--delete")),
        "stash" => matches!(rest.first().copied(), Some("list" | "show")),
        "remote" => rest.is_empty() || matches!(rest.first().copied(), Some("-v" | "show")),
        "config" => rest
            .iter()
            .any(|a| matches!(*a, "--get" | "--get-all" | "--list" | "-l")),
        _ => SAFE_GIT_SUBCOMMANDS.contains(&sub),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_common_readonly_pipelines_and_chains() {
        assert!(is_readonly_shell_command("ls -la && pwd"));
        assert!(is_readonly_shell_command("cd crates && git status"));
        assert!(is_readonly_shell_command("git log --oneline | head -n 20"));
        assert!(is_readonly_shell_command("find . -maxdepth 3 2>/dev/null"));
        assert!(is_readonly_shell_command("rg 'foo' src/ | head -n 30"));
        assert!(is_readonly_shell_command("sed -n '1,40p' Cargo.toml"));
        assert!(is_readonly_shell_command("node -v && cargo --version"));
        assert!(is_readonly_shell_command("git -C /tmp/repo status"));
    }

    #[test]
    fn blocks_mutating_or_redirecting_commands() {
        assert!(!is_readonly_shell_command("rm -rf /tmp/foo"));
        assert!(!is_readonly_shell_command("ls -la && rm foo.txt"));
        assert!(!is_readonly_shell_command("echo hi > out.txt"));
        assert!(!is_readonly_shell_command("find . -name '*.tmp' -delete"));
        assert!(!is_readonly_shell_command("sed -i '' 's/a/b/g' file.txt"));
        assert!(!is_readonly_shell_command("git branch -D feature"));
        assert!(!is_readonly_shell_command("git commit -m 'msg'"));
        assert!(!is_readonly_shell_command("echo $(whoami)"));
    }
}
