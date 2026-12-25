param([switch]$Offline)

$ErrorActionPreference = "Stop"
$toolchain = if ($env:FULLMETA_RUST_TOOLCHAIN) { $env:FULLMETA_RUST_TOOLCHAIN } else { "stable-x86_64-pc-windows-gnu" }
$cargo = if ($env:CARGO) { $env:CARGO } else { (Get-Command cargo.exe -ErrorAction Stop).Source }
$manifest = Join-Path $PSScriptRoot "Cargo.toml"
$target = Join-Path (Split-Path -Parent $PSScriptRoot) ".runtime"

$buildArguments = @("+$toolchain", "build", "--release", "--locked", "--bin", "rcwa-engine", "--manifest-path", $manifest, "--target-dir", $target)
if ($Offline) { $buildArguments += "--offline" }
& $cargo @buildArguments
if ($LASTEXITCODE -ne 0) { throw "RCWA Cargo build failed with exit code $LASTEXITCODE." }

$destination = Join-Path $PSScriptRoot "rcwa-engine.exe"
Copy-Item -LiteralPath (Join-Path $target "release/rcwa-engine.exe") -Destination $destination -Force
Write-Output "Built $destination"
