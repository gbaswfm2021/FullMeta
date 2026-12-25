use super::{display_error, header, sha256, Request};
use flate2::{write::GzEncoder, Compression};
use std::io::Write;

fn accepts_gzip(value: &str) -> bool {
    value.split(',').any(|item| {
        let mut parts = item.split(';');
        parts.next().unwrap_or("").trim().eq_ignore_ascii_case("gzip")
            && parts.all(|p| {
                let Some((name, value)) = p.split_once('=') else { return false };
                name.trim().eq_ignore_ascii_case("q")
                    && value.trim().parse::<f32>().is_ok_and(|q| q > 0.0 && q <= 1.0)
            })
    })
}

// Only static code can be stored, and it must be revalidated on every use.
// A weak validator denotes identical content across compression variants.
pub(super) fn send(
    stream: &mut impl Write, request: &Request, mime: &str, bytes: &[u8], cacheable: bool,
) -> Result<(), String> {
    let tag = if cacheable {
        format!("W/\"{}\"", sha256::hex_digest(bytes))
    } else { String::new() };
    let cache = if cacheable {
        format!("private, no-cache\r\nETag: {tag}")
    } else { "no-store".to_string() };
    let common = format!("Cache-Control: {cache}\r\nVary: Accept-Encoding\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n");
    if cacheable && header(&request.headers, "if-none-match").is_some_and(|list|
        list.split(',').map(str::trim).any(|v| v == "*" || v == tag || v == &tag[2..])) {
        return write!(stream, "HTTP/1.1 304 Not Modified\r\n{common}\r\n").map_err(display_error);
    }
    let mut body = bytes;
    let mut encoding = "";
    let compressed;
    if bytes.len() >= 1024 && header(&request.headers, "accept-encoding").is_some_and(accepts_gzip) {
        let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
        encoder.write_all(bytes).map_err(display_error)?;
        compressed = encoder.finish().map_err(display_error)?;
        if compressed.len() < bytes.len() {
            body = &compressed;
            encoding = "Content-Encoding: gzip\r\n";
        }
    }
    let headers = format!("HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Length: {}\r\n{encoding}{common}\r\n",body.len());
    stream.write_all(headers.as_bytes()).map_err(display_error)?;
    if request.method != "HEAD" { stream.write_all(body).map_err(display_error)?; }
    stream.flush().map_err(display_error)
}

#[test]
fn gzip_negotiation() {
    assert!(accepts_gzip("deflate, GZip;q=0.5, br"));
    for value in ["", "br", "gzip;q=0", "gzip; q=0.00, *", "notgzip", "gzip;q=invalid"] {
        assert!(!accepts_gzip(value));
    }
}
