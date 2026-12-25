use std::{env, io::{BufRead,BufReader}, process::{Command,Stdio,ExitCode}};
fn main() -> Result<ExitCode, Box<dyn std::error::Error>> {
    let root=env::current_exe()?.parent().unwrap().to_owned();
    let port=env::var("FULLMETA_PORT").unwrap_or_else(|_|"9876".into()).parse::<u16>()?;
    let kernel=root.join(".kernel/.runtime/native/release").join(format!("fullmeta-kernel{}",env::consts::EXE_SUFFIX));
    let projects=root.join("collections/research/projects");
    std::fs::create_dir_all(projects)?;
    let mut child=Command::new(kernel).current_dir(&root).arg("--root").arg(&root)
        .arg("--port").arg(port.to_string()).env("FULLMETA_LIMIT_STATIC_ROOTS","1")
        .env("FULLMETA_PYTHON",root.join(if cfg!(windows){".runtime-build/python/python.exe"}else{".runtime-build/python/bin/python3.12"}))
        .env("FULLMETA_DISABLE_INDEX","1").stdout(Stdio::piped()).spawn()?;
    let url=format!("http://127.0.0.1:{port}/");
    for line in BufReader::new(child.stdout.take().unwrap()).lines(){
        let line=line?;
        println!("{line}");
        if line.contains(&url) {
            println!("Keep this window open. Press Ctrl+C to stop FullMeta.");
            if env::var_os("FULLMETA_NO_BROWSER").is_none(){
                let browser=if cfg!(windows) {"explorer.exe"} else {"xdg-open"};
                if Command::new(browser).arg(&url).spawn().is_err(){println!("Open {url} in your browser.");}
            }
        }
    }
    if child.wait()?.success(){Ok(ExitCode::SUCCESS)} else {Ok(ExitCode::FAILURE)}
}
