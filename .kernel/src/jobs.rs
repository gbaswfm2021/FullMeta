// Project-scoped native operations. The process and document lock are owned
// by the kernel handler. A failed HTTP writer only drops the observer.
use super::*;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

#[derive(Default)]
pub struct Book(Mutex<Vec<Job>>);

struct Job {
    document: String,
    id: String,
    identity: Value,
    started: u64,
    finished: Option<Instant>,
    sequence: u64,
    last: Value,
}

impl Book {
    pub fn lookup(&self, document: &str, id: Option<&str>) -> Value {
        let mut list = self.0.lock().unwrap_or_else(|p| p.into_inner());
        list.retain(|j| {
            j.finished
                .is_none_or(|t| t.elapsed() < Duration::from_secs(1800))
        });
        let job = list
            .iter()
            .rev()
            .find(|j| j.document == document && id.map_or(j.finished.is_none(), |id| id == j.id));
        job.map_or(Value::Null, |j| {
            json!({"id":j.id,"identity":j.identity,"startedAt":j.started,
            "running":j.finished.is_none(),"sequence":j.sequence,"event":j.last})
        })
    }
    pub fn start(&self, document: String, id: String, identity: Value) -> Registration<'_> {
        let mut list = self.0.lock().unwrap_or_else(|p| p.into_inner());
        list.retain(|j| j.id != id);
        list.push(Job {
            document,
            id: id.clone(),
            identity,
            started: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            finished: None,
            sequence: 0,
            last: Value::Null,
        });
        Registration { book: self, id }
    }
}

pub struct Registration<'a> {
    book: &'a Book,
    id: String,
}
impl Registration<'_> {
    fn record(&self, event: &Value) {
        let mut list = self.book.0.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(j) = list.iter_mut().find(|j| j.id == self.id) {
            j.sequence += 1;
            j.last = event.clone();
        }
    }
}
impl Drop for Registration<'_> {
    fn drop(&mut self) {
        let mut list = self.book.0.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(i) = list.iter().position(|j| j.id == self.id) {
            let mut job = list.remove(i);
            job.finished = Some(Instant::now());
            list.push(job);
        }
        // Retain only a bounded number of receipts for disconnected clients.
        while list.iter().filter(|j| j.finished.is_some()).count() > 8 {
            let i = list.iter().position(|j| j.finished.is_some()).unwrap();
            list.remove(i);
        }
    }
}

pub struct Observer<'a> {
    client: &'a mut TcpStream,
    registration: Option<Registration<'a>>,
    connected: bool,
}
impl<'a> Observer<'a> {
    pub fn new(client: &'a mut TcpStream, registration: Option<Registration<'a>>) -> Self {
        let _ = client.set_write_timeout(Some(Duration::from_secs(3)));
        let connected = begin_ndjson_response(client, registration.is_some()).is_ok();
        Self {
            client,
            registration,
            connected,
        }
    }
    pub fn publish(&mut self, event: &Value) {
        if let Some(r) = &self.registration {
            r.record(event);
        }
        if self.connected && write_ndjson_event(self.client, event).is_err() {
            self.connected = false;
        }
    }
    pub fn finish(self) {
        if self.connected {
            let _ = finish_chunked_response(self.client);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn document_scope_latest_event_and_bounded_receipts() {
        let book = Book::default();
        let job = book.start("a".into(), "original".into(), json!({"id":"study"}));
        job.record(&json!({"step":1}));
        job.record(&json!({"step":2}));
        assert!(book.lookup("b", Some("original")).is_null());
        assert_eq!(book.lookup("a", None)["event"]["step"], 2);
        drop(job);
        assert!(book.lookup("a", None).is_null());
        assert_eq!(book.lookup("a", Some("original"))["running"], false);
        for i in 0..10 {
            drop(book.start("a".into(), i.to_string(), Value::Null));
        }
        assert!(book.lookup("a", Some("original")).is_null());
        assert_eq!(book.0.lock().unwrap().len(), 8);
    }
}
