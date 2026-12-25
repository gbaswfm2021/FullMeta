// Scan one document without materializing its model, results or other payload.
use super::{Failure, io_failure, sha256};
use serde::de::{DeserializeSeed, Deserializer, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde_json::{Value, json};
use std::io::{self, BufRead, BufReader, Read};

#[derive(Clone, Copy)]
enum Field {
    Root,
    Metadata,
    Properties,
    Application,
    Text,
    Interpreters,
}

impl<'de> DeserializeSeed<'de> for Field {
    type Value = Value;
    fn deserialize<D: Deserializer<'de>>(self, d: D) -> Result<Value, D::Error> {
        d.deserialize_any(self)
    }
}
impl<'de> Visitor<'de> for Field {
    type Value = Value;
    fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("a JSON value")
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Value, A::Error> {
        use Field::*;
        let mut out = serde_json::Map::new();
        while let Some(key) = map.next_key::<String>()? {
            let child = match (self, key.as_str()) {
                (Root, "title" | "name" | "application" | "modelFormat" )
                | (Metadata, "name") | (Interpreters,"name")
                | (Application, "const") => Text,
                (Root, "x-fullmeta-schema") => Interpreters,
                (Root, "metadata") => Metadata,
                (Root, "properties") => Properties,
                (Properties, "application") => Application,
                _ => {
                    map.next_value::<IgnoredAny>()?;
                    continue;
                }
            };
            out.insert(key, map.next_value_seed(child)?);
        }
        Ok(Value::Object(out))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Value, A::Error> {
        if matches!(self,Field::Interpreters) {
            let mut names=Vec::new();
            while let Some(name)=seq.next_element_seed(Field::Interpreters)? {names.push(name)}
            return Ok(Value::Array(names))
        }
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        Ok(Value::Null)
    }
    fn visit_str<E>(self, s: &str) -> Result<Value, E> {
        Ok(Value::String(s.chars().take(512).collect()))
    }
    fn visit_unit<E>(self) -> Result<Value, E> {
        Ok(Value::Null)
    }
    fn visit_bool<E>(self, _: bool) -> Result<Value, E> {
        Ok(Value::Null)
    }
    fn visit_i64<E>(self, _: i64) -> Result<Value, E> {
        Ok(Value::Null)
    }
    fn visit_u64<E>(self, _: u64) -> Result<Value, E> {
        Ok(Value::Null)
    }
    fn visit_f64<E>(self, _: f64) -> Result<Value, E> {
        Ok(Value::Null)
    }
}

// Hash the exact bytes (including a possible BOM) as the buffer fills.
// IgnoredAny skips string decoding, so check UTF-8 even in skipped payloads.
struct Source<R> {
    inner: R,
    digest: sha256::Digest,
    bytes: u64,
    pending: Vec<u8>,
    invalid: bool,
}
impl<R: Read> Read for Source<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.inner.read(buf)?;
        let mut chunk = &buf[..n];
        self.bytes += n as u64;
        self.digest.update(chunk);
        while !self.pending.is_empty() && !chunk.is_empty() {
            self.pending.push(chunk[0]);
            chunk = &chunk[1..];
            match std::str::from_utf8(&self.pending) {
                Ok(_) => self.pending.clear(),
                Err(e) if e.error_len().is_some() => {
                    self.invalid = true;
                    self.pending.clear();
                }
                _ => {}
            }
        }
        if let Err(e) = std::str::from_utf8(chunk) {
            if e.error_len().is_some() {
                self.invalid = true
            } else {
                self.pending.extend_from_slice(&chunk[e.valid_up_to()..]);
            }
        }
        Ok(n)
    }
}

pub(super) fn scan(path: String, file: impl Read) -> Result<Value, Failure> {
    let mut src = Source {
        inner: file,
        digest: Default::default(),
        bytes: 0,
        pending: Vec::new(),
        invalid: false,
    };
    let mut reader = BufReader::with_capacity(64 * 1024, &mut src);
    if reader
        .fill_buf()
        .map_err(io_failure)?
        .starts_with(b"\xef\xbb\xbf")
    {
        reader.consume(3)
    }
    let mut parser = serde_json::Deserializer::from_reader(&mut reader);
    let parsed = Field::Root.deserialize(&mut parser).and_then(|v| {
        parser.end()?;
        Ok(v)
    });
    // Invalid JSON can fail early. Its hash must still describe the entire file.
    if parsed.is_err() {
        io::copy(&mut reader, &mut io::sink()).map_err(io_failure)?;
    }
    if src.invalid || !src.pending.is_empty() {
        return Err((415, "Workspace JSON must use UTF-8.".into()));
    }
    let mut output = json!({"format":"fullmeta-workspace-document-info/1","path":path,
        "bytes":src.bytes,"contentHash":src.digest.finish(),"validJson":false,
        "title":null,"application":null,"modelFormat":null,"schemaReference":null});
    let value = match parsed {
        Ok(value) => value,
        Err(error) => {
            output["error"] = json!(format!("Invalid JSON: {error}"));
            return Ok(output);
        }
    };
    let field = |v: Option<&Value>| v.and_then(Value::as_str).map_or(Value::Null, |s| json!(s));
    output["validJson"] = json!(true);
    output["title"] = field(
        value
            .pointer("/metadata/name")
            .or_else(|| value.get("title"))
            .or_else(|| value.get("name")),
    );
    output["application"] = field(
        value
            .get("application")
            .or_else(|| value.pointer("/properties/application/const")),
    );
    output["modelFormat"] = field(value.get("modelFormat"));
    let reference=&value["x-fullmeta-schema"];
    output["schemaReference"]=if let Some(list)=reference.as_array(){
        json!(list.iter().filter_map(crate::fmeta::ref_name).collect::<Vec<_>>())
    }else{json!(crate::fmeta::ref_name(reference).or_else(||crate::fmeta::default_name(std::path::Path::new(output["path"].as_str().unwrap_or("")))))};

    Ok(output)
}

#[test]
fn scan_keeps_the_interpreter_order(){
    let data=br#"{"x-fullmeta-schema":["first","second"],"results":[1,2,3]}"#;
    let info=scan("item.task".into(),&data[..]).unwrap();
    assert_eq!(info["schemaReference"],json!(["first","second"]));
}
