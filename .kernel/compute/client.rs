//! Only trusted server configuration selects SSH destinations. Browser data
//! goes to a fixed worker as JSON on stdin, never into a shell command.
use super::*;
use std::time::Instant;

fn hosts() -> Vec<String> {
    env::var("FULLMETA_COMPUTE_HOSTS")
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|s| {
            !s.is_empty()
                && !s.starts_with('-')
                && s.len() <= 128
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
        .map(String::from)
        .collect()
}

fn validate(input: &Value, allowed: &[String]) -> Result<(), String> {
    let host = input["host"].as_str().unwrap_or_default();
    if !allowed.iter().any(|s| s == host) {
        return Err("Select a configured SSH host.".into());
    }
    match input["action"].as_str() {
        Some("probe" | "list") => Ok(()),
        Some("start")
            if matches!(input["epochs"].as_u64(), Some(1..=5000))
                && matches!(input["stride"].as_u64(), Some(2 | 4 | 8)) =>
        {
            Ok(())
        }
        Some("status" | "cancel")
            if input["id"]
                .as_str()
                .is_some_and(|id| id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())) =>
        {
            Ok(())
        }
        _ => Err("Invalid compute action or parameters.".into()),
    }
}

fn send(host: &str, body: &[u8]) -> Result<Value, String> {
    let mut command = Command::new("ssh");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .args([
            "-T",
            "-oBatchMode=yes",
            "-oConnectTimeout=7",
            "-oStrictHostKeyChecking=yes",
            "-oClearAllForwardings=yes",
            "-oForwardAgent=no",
            "--",
            host,
            "cd ~/FullMeta && python3 -B .kernel/compute/worker.py",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(display_error)?;
    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let read = |reader: Box<dyn Read + Send>| {
        thread::spawn(move || {
            let mut b = Vec::new();
            reader.take(1024 * 1024).read_to_end(&mut b).map(|_| b)
        })
    };
    let out = read(Box::new(stdout));
    let err = read(Box::new(stderr));
    let sent = stdin.write_all(body);
    drop(stdin);
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(display_error)? {
            break status;
        }
        if start.elapsed() > Duration::from_secs(25) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("SSH timed out. Refresh the job list before resubmitting.".into());
        }
        thread::sleep(Duration::from_millis(30));
    };
    let output = out
        .join()
        .map_err(|_| "Worker output interrupted")?
        .map_err(display_error)?;
    let errors = err
        .join()
        .map_err(|_| "SSH output interrupted")?
        .map_err(display_error)?;
    if !status.success() {
        return Err(String::from_utf8_lossy(&errors).chars().take(600).collect());
    }
    sent.map_err(display_error)?;
    serde_json::from_slice(&output)
        .map_err(|_| "Invalid worker response. Check the remote installation.".into())
}

pub(super) fn dispatch(client: &mut TcpStream, req: &Request) -> Result<(), String> {
    if req.method != "POST"
        || header(&req.headers, "x-fullmeta-compute") != Some("1")
        || check_local_origin(client, req).is_err()
    {
        return write_json(client, 403, json!({"error":"Use the local Compute menu."}));
    }
    if req.body.len() > 2048 {
        return write_json(client, 400, json!({"error":"Compute request too large."}));
    }
    let Ok(input) = serde_json::from_slice::<Value>(&req.body) else {
        return write_json(client, 400, json!({"error":"Invalid compute request."}));
    };
    let allowed = hosts();
    if input["action"] == "hosts" {
        return write_json(client, 200, json!({"hosts":allowed}));
    }
    if let Err(e) = validate(&input, &allowed) {
        return write_json(client, 400, json!({"error":e}));
    }
    match send(input["host"].as_str().unwrap(), &req.body) {
        Ok(value) => write_json(client, 200, value),
        Err(e) => write_json(client, 500, json!({"error":e})),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn allow_only_configured_actions() {
        let allowed = vec!["spark".to_string()];
        for (action, host, epochs, ok) in [
            ("start", "spark", 100, true),
            ("start", "spark", 0, false),
            ("start", "unknown", 100, false),
            ("run", "spark", 1, false),
            ("cancel", "spark", 1, false),
        ] {
            assert_eq!(
                validate(
                    &json!({"host":host,"action":action,"epochs":epochs,"stride":4}),
                    &allowed
                )
                .is_ok(),
                ok
            );
        }
    }
}
