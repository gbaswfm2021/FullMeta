// Linux support for Mono-compatible C# solvers. Do not interpret package scripts.
use super::{component, Failure};
use serde_json::Value;
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

// Older releases may have only solver/<executable>.cs. Never guess among multiple sources.
pub(super) fn infer(stage: &Path, dest: &Path) -> Result<PathBuf, Failure> {
    let name = dest
        .file_name()
        .and_then(|x| x.to_str())
        .filter(|s| component(s, 100))
        .ok_or((400, "Invalid solver name.".into()))?;
    let file = format!("{name}.cs");
    let matches: Vec<_> = fs::read_dir(stage.join("solver"))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().eq_ignore_ascii_case(&file) && e.path().is_file())
        .map(|e| e.path())
        .collect();
    if matches.len() != 1 {
        return Err((400,format!("Missing Linux binary {name}. Supply runtime-build.json or one matching solver/{file}.")));
    }
    Ok(matches[0].clone())
}

pub(super) fn build(
    root: &Path,
    stage: &Path,
    dest: &Path,
    key: &str,
    sources: &[PathBuf],
    target: &Value,
) -> Result<(), Failure> {
    if sources.is_empty()
        || sources.iter().any(|p| {
            !p.starts_with(stage)
                || !p.is_file()
                || p.extension().and_then(|v| v.to_str()) != Some("cs")
        })
    {
        return Err((400, format!("Invalid C# source for {key}.")));
    }
    let dir = dest
        .parent()
        .ok_or((400, "Missing solver directory.".into()))?;
    let work = stage.join(".build/linux");
    fs::create_dir_all(&work)
        .and_then(|_| fs::create_dir_all(dir))
        .map_err(|e| (500, e.to_string()))?;
    let name = dest
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| component(n, 100))
        .ok_or((400, "Invalid C# executable name.".into()))?;
    let dll = dir.join(format!("{name}.managed.exe"));
    if dll.exists() || dest.exists() {
        return Err((400, format!("C# output collision for {key}.")));
    }
    let prefix = root.join(".runtime-build/mono");
    let runtime = prefix.join("usr/bin/mono-sgen");
    let mut cmd;
    let mut script =
        String::from("#!/bin/sh\nset -eu\nd=$(CDPATH= cd -- \"$(dirname -- \"$0\")\" && pwd)\n");
    if runtime.is_file() {
        cmd = Command::new(runtime);
        cmd.arg(prefix.join("usr/lib/mono/4.5/mcs.exe"))
            .env("MONO_CFG_DIR", prefix.join("etc"))
            .env("LD_LIBRARY_PATH", prefix.join("usr/lib"));
        let levels = dir
            .strip_prefix(root)
            .map_err(|_| (400, "Build outside FullMeta.".into()))?
            .components()
            .count();
        script.push_str(&format!("m=\"$d/{}.runtime-build/mono\"\nexport MONO_CFG_DIR=\"$m/etc\" LD_LIBRARY_PATH=\"$m/usr/lib\"\nexec \"$m/usr/bin/mono-sgen\" ","../".repeat(levels)));
    } else {
        if !Path::new("/usr/bin/mono").is_file() {
            return Err((
                500,
                "C# requires Mono and mcs in FullMeta/.runtime-build/mono or /usr/bin.".into(),
            ));
        }
        cmd = Command::new("/usr/bin/mcs");
        script.push_str("exec /usr/bin/mono ");
    }
    script.push_str("\"$0.managed.exe\" \"$@\"\n");
    cmd.current_dir(&work)
        .env("TMPDIR", &work)
        .env("HOME", &work)
        .stdin(Stdio::null())
        .args(["-nologo", "-optimize+", "-target:exe"])
        .arg(format!("-out:{}", dll.display()));
    if let Some(refs) = target.get("references") {
        for r in refs
            .as_array()
            .ok_or((400, "C# references must be an array.".into()))?
        {
            let lib = r
                .as_str()
                .filter(|s| component(s, 100) && s.ends_with(".dll"))
                .ok_or((400, "Invalid C# assembly name.".into()))?;
            cmd.arg(format!("-r:{lib}"));
        }
    } else if sources
        .iter()
        .any(|p| fs::read_to_string(p).is_ok_and(|s| s.contains("System.Web.Script.Serialization")))
    {
        cmd.arg("-r:System.Web.Extensions.dll");
    }
    let out = cmd
        .args(sources)
        .output()
        .map_err(|e| (500, format!("Cannot start C# compiler for {key}: {e}")))?;
    if !out.status.success() || !dll.is_file() {
        let msg = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        return Err((
            500,
            format!(
                "Linux C# build failed for {key}: {}",
                msg.chars().take(3000).collect::<String>()
            ),
        ));
    }
    fs::write(dest, script)
        .and_then(|_| fs::set_permissions(dest, fs::Permissions::from_mode(0o755)))
        .map_err(|e| (500, e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn matching_sources_only() {
        let dir = std::env::temp_dir().join(format!("cs-source-{}", std::process::id()));
        fs::create_dir_all(dir.join("solver")).unwrap();
        let dest = dir.join("bin/engine");
        assert!(infer(&dir, &dest).is_err());
        let src = dir.join("solver/Engine.cs");
        fs::write(&src, "").unwrap();
        assert_eq!(infer(&dir, &dest).unwrap(), src);
        fs::write(dir.join("solver/engine.cs"), "").unwrap();
        assert!(infer(&dir, &dest).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn declared_sources_and_prebuilt_priority() {
        let Some(base) = std::env::var_os("FULLMETA_CSHARP_TEST_ROOT") else {
            return;
        };
        let root = PathBuf::from(base);
        let stage = root.join(format!(".runtime-build/checks/test-{}", std::process::id()));
        fs::create_dir_all(&stage).unwrap();
        let cat = json!({"schema":"applications/demo/schema.json"});
        fs::write(stage.join("schema.json"),json!({"x-fullmeta-runtime":{"externalPrograms":{"engine":{"pathType":"relative","executable":"bin/engine.exe"}}}}).to_string()).unwrap();
        let plan = stage.join("runtime-build.json");
        let mut spec = json!({"format":"fullmeta-application-runtime-build/1","artifacts":{"engine":"engine"},"buildTargets":[{"binary":"engine","buildSystem":"csharp","sources":["applications/demo/../unsafe.cs"]}]});
        let run = || super::super::build_missing_linux_programs(&root, &stage, "demo", &cat);
        fs::write(&plan, spec.to_string()).unwrap();
        assert!(run()
            .unwrap_err()
            .1
            .contains("Invalid method build path"));
        spec["buildTargets"][0]["sources"] =
            json!(["applications/demo/Main.cs", "applications/demo/Helper.cs"]);
        fs::write(&plan, spec.to_string()).unwrap();
        fs::write(
            stage.join("Helper.cs"),
            "class Helper{public static string Text = \"pass\";}",
        )
        .unwrap();
        fs::write(stage.join("Main.cs"), "invalid").unwrap();
        assert!(run().unwrap_err().1.contains("C# build failed"));
        fs::write(stage.join("Main.cs"),"class MainClass{static void Main(string[] args){System.Console.Write(Helper.Text+args[0]);}}").unwrap();
        assert_eq!(run().unwrap(), vec!["engine"]);
        fs::write(plan, "malformed").unwrap();
        assert!(run().unwrap().is_empty());
        let out = Command::new(stage.join("bin/engine"))
            .arg(" ok")
            .output()
            .unwrap();
        assert_eq!(out.stdout, b"pass ok");
        fs::remove_dir_all(stage).unwrap();
    }
}
