//! Hiding logins and passwords that may sit inside a URL (P1-13).
//!
//! The launcher lets the player use a proxy like `socks5h://user:password@host:1080`, and
//! error texts often repeat the address they are about. Such a text must never reach
//! `logs/launcher.log` (bug reports get forwarded) or a toast: the userinfo part is replaced
//! with `***` before anything is printed.
//!
//! `bebra_core` is expected to grow the same helper (`http.rs`/`hub.rs`); until then the app
//! keeps this local copy, and call sites can switch over without changing their shape.

/// Replaces sensitive values in `input`: URL userinfo (`scheme://user:pass@host`),
/// `Bearer`/`SS14Auth` tokens, GitHub tokens (`ghp_...`, `github_pat_...`), and Windows
/// user profile paths (`C:\Users\<name>\`).
pub fn text(input: &str) -> String {
    let step1 = redact_url_userinfo(input);
    let step2 = redact_auth_headers(&step1);
    let step3 = redact_github_tokens(&step2);
    redact_windows_user_paths(&step3)
}

fn redact_url_userinfo(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(i) = rest.find("://") {
        out.push_str(&rest[..i + 3]);
        rest = &rest[i + 3..];

        // The authority ends where the path, the query or the fragment starts, or at a
        // character that cannot be part of a URL in a message.
        let end = rest
            .find(|c: char| {
                c.is_whitespace() || matches!(c, '/' | '?' | '#' | '"' | '\'' | '`' | '<' | '>')
            })
            .unwrap_or(rest.len());
        let authority = &rest[..end];
        match authority.rfind('@') {
            // Everything before the last `@` is userinfo (`user:password`).
            Some(at) => {
                out.push_str("***@");
                out.push_str(&authority[at + 1..]);
            }
            None => out.push_str(authority),
        }
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

fn is_token_boundary(bytes: &[u8], idx: usize) -> bool {
    idx == 0 || (!bytes[idx - 1].is_ascii_alphanumeric() && bytes[idx - 1] != b'_')
}

fn redact_auth_headers(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut last = 0;
    let mut i = 0;

    while i < bytes.len() {
        let matched_len = if is_token_boundary(bytes, i) {
            if input
                .get(i..i + 7)
                .is_some_and(|s| s.eq_ignore_ascii_case("Bearer "))
            {
                Some(7)
            } else if input
                .get(i..i + 9)
                .is_some_and(|s| s.eq_ignore_ascii_case("SS14Auth "))
            {
                Some(9)
            } else {
                None
            }
        } else {
            None
        };

        if let Some(prefix_len) = matched_len {
            let token_start = i + prefix_len;
            let token_end = input[token_start..]
                .find(|c: char| {
                    c.is_whitespace() || matches!(c, '"' | '\'' | '`' | ',' | ';' | ')' | ']' | '>')
                })
                .map_or(input.len(), |rel| token_start + rel);
            if token_end > token_start {
                out.push_str(&input[last..token_start]);
                out.push_str("***");
                last = token_end;
                i = token_end;
                continue;
            }
        }

        // Advance by one UTF-8 character if non-ASCII, or 1 byte if ASCII.
        i += if bytes[i] < 0x80 {
            1
        } else {
            input[i..].chars().next().map_or(1, char::len_utf8)
        };
    }

    out.push_str(&input[last..]);
    out
}

fn redact_github_tokens(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut last = 0;
    let mut i = 0;

    while i < bytes.len() {
        let prefix_len = if is_token_boundary(bytes, i) {
            if input.get(i..i + 11) == Some("github_pat_") {
                Some(11)
            } else if input.get(i..i + 4) == Some("ghp_") {
                Some(4)
            } else {
                None
            }
        } else {
            None
        };

        if let Some(plen) = prefix_len {
            let body_start = i + plen;
            let mut body_end = body_start;
            while body_end < bytes.len()
                && (bytes[body_end].is_ascii_alphanumeric() || bytes[body_end] == b'_')
            {
                body_end += 1;
            }
            if body_end > body_start {
                out.push_str(&input[last..body_start]);
                out.push_str("***");
                last = body_end;
                i = body_end;
                continue;
            }
        }

        i += if bytes[i] < 0x80 {
            1
        } else {
            input[i..].chars().next().map_or(1, char::len_utf8)
        };
    }

    out.push_str(&input[last..]);
    out
}

fn redact_windows_user_paths(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut last = 0;
    let mut i = 0;

    while i < bytes.len() {
        let is_drive_users = i + 9 <= bytes.len()
            && bytes[i].is_ascii_alphabetic()
            && (i == 0 || !bytes[i - 1].is_ascii_alphanumeric())
            && bytes[i + 1] == b':'
            && input
                .get(i + 2..i + 9)
                .is_some_and(|s| s.eq_ignore_ascii_case("\\users\\"));

        if is_drive_users {
            let name_start = i + 9;
            let name_end = input[name_start..]
                .find(|c: char| {
                    c == '\\'
                        || c == '/'
                        || c.is_whitespace()
                        || matches!(c, '"' | '\'' | '<' | '>' | '|')
                })
                .map_or(input.len(), |rel| name_start + rel);

            if name_end > name_start && input[name_end..].starts_with('\\') {
                out.push_str(&input[last..name_start]);
                out.push_str("<user>");
                last = name_end;
                i = name_end;
                continue;
            }
        }

        i += if bytes[i] < 0x80 {
            1
        } else {
            input[i..].chars().next().map_or(1, char::len_utf8)
        };
    }

    out.push_str(&input[last..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn userinfo_is_hidden() {
        let masked = text("not a usable proxy address: socks5h://user:secret@10.0.0.1:1080");
        assert_eq!(
            masked,
            "not a usable proxy address: socks5h://***@10.0.0.1:1080"
        );
        assert!(!masked.contains("user"));
        assert!(!masked.contains("secret"));
    }

    #[test]
    fn several_urls_and_percent_encoded_passwords() {
        let masked = text(
            "proxy socks5h://bob:p%40ss@127.0.0.1:1080 failed; hub https://alice:qwerty@hub.example/api?x=1",
        );
        assert_eq!(
            masked,
            "proxy socks5h://***@127.0.0.1:1080 failed; hub https://***@hub.example/api?x=1"
        );
        assert!(!masked.contains("qwerty"));
    }

    #[test]
    fn text_without_urls_is_unchanged() {
        assert_eq!(text("failed to connect"), "failed to connect");
        assert_eq!(text(""), "");
        // No scheme: nothing that looks like userinfo is touched.
        assert_eq!(text("user:pass@host"), "user:pass@host");
    }

    #[test]
    fn address_without_userinfo_is_kept() {
        assert_eq!(
            text("hub https://hub.example/api/status"),
            "hub https://hub.example/api/status"
        );
    }

    #[test]
    fn bearer_and_ss14auth_tokens_are_hidden() {
        assert_eq!(
            text("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def"),
            "Authorization: Bearer ***"
        );
        assert_eq!(
            text("header SS14Auth secret_token_123, failed"),
            "header SS14Auth ***, failed"
        );
    }

    #[test]
    fn github_tokens_are_hidden() {
        assert_eq!(
            text("token ghp_1234567890abcdef and github_pat_11ABCDEF_xyz"),
            "token ghp_*** and github_pat_***"
        );
    }

    #[test]
    fn windows_user_profile_paths_are_hidden() {
        assert_eq!(
            text(r"failed reading C:\Users\Alice\AppData\Roaming\SS14\log.txt"),
            r"failed reading C:\Users\<user>\AppData\Roaming\SS14\log.txt"
        );
        assert_eq!(
            text(r"path d:\users\Иван\Desktop\file.dll"),
            r"path d:\users\<user>\Desktop\file.dll"
        );
    }
}
