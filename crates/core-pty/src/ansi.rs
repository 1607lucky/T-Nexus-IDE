/// Strips ANSI CSI/OSC escape sequences from terminal output so LLM context remains clean.
pub fn strip_ansi_codes(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            match chars.peek() {
                Some('[') => {
                    chars.next();
                    for c in chars.by_ref() {
                        if ('@'..='~').contains(&c) {
                            break;
                        }
                    }
                }
                Some(']') => {
                    chars.next();
                    for c in chars.by_ref() {
                        if c == '\x07' {
                            break;
                        }
                    }
                }
                _ => {}
            }
        } else {
            out.push(ch);
        }
    }
    out
}

/// Detects listening local ports (e.g. `localhost:3000`, `127.0.0.1:8080`, `0.0.0.0:5173`).
pub fn detect_listening_ports(output: &str) -> Vec<u16> {
    let mut ports = Vec::new();
    for host in ["localhost:", "127.0.0.1:", "0.0.0.0:"] {
        let mut cursor = output;
        while let Some(pos) = cursor.find(host) {
            let after = &cursor[pos + host.len()..];
            let digits: String = after.chars().take_while(char::is_ascii_digit).collect();
            if let Ok(port) = digits.parse::<u16>() {
                if port > 0 && !ports.contains(&port) {
                    ports.push(port);
                }
            }
            cursor = after;
        }
    }
    ports
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_ansi_color_codes_and_detects_ports() {
        let colored = "\x1b[32mLocal:\x1b[0m   http://localhost:5173/\nAPI on 127.0.0.1:8080";
        let clean = strip_ansi_codes(colored);
        assert_eq!(
            clean,
            "Local:   http://localhost:5173/\nAPI on 127.0.0.1:8080"
        );
        assert_eq!(detect_listening_ports(&clean), vec![5173, 8080]);
    }
}
