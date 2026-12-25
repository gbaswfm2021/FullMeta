$ErrorActionPreference = "Stop"

$binaryName = "gs-engine.exe"
$manifestPath = Join-Path $PSScriptRoot "Cargo.toml"
$cargoTargetDirectory = Join-Path $PSScriptRoot ".build"
$builtBinary = Join-Path $cargoTargetDirectory "release\$binaryName"
$rootBinary = Join-Path $PSScriptRoot $binaryName
$toolchain = if ($env:FULLMETA_RUST_TOOLCHAIN) { $env:FULLMETA_RUST_TOOLCHAIN } else { "stable-x86_64-pc-windows-gnu" }
$cargo = if ($env:CARGO) { $env:CARGO } else { (Get-Command "cargo.exe" -ErrorAction Stop).Source }

$resolvedBuildDirectory = [System.IO.Path]::GetFullPath($cargoTargetDirectory)
$resolvedCrateDirectory = [System.IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\') + '\'
if (-not $resolvedBuildDirectory.StartsWith($resolvedCrateDirectory, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to clean a build directory outside gs-rust/: $resolvedBuildDirectory"
}
if (Test-Path -LiteralPath $resolvedBuildDirectory) {
    if ((Get-Item -LiteralPath $resolvedBuildDirectory -Force).Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
        throw "Refusing to clean a linked Cargo build directory: $resolvedBuildDirectory"
    }
    Remove-Item -LiteralPath $resolvedBuildDirectory -Recurse -Force
}

try {
    & $cargo "+$toolchain" build --release --offline --locked --manifest-path $manifestPath --target-dir $cargoTargetDirectory --bin "gs-engine"
    if ($LASTEXITCODE -ne 0) {
        throw "Cargo build failed with exit code $LASTEXITCODE."
    }

    if (-not (Test-Path -LiteralPath $builtBinary -PathType Leaf)) {
        throw "Cargo succeeded but the expected executable was not found: $builtBinary"
    }

    Copy-Item -LiteralPath $builtBinary -Destination $rootBinary -Force
    Write-Output "Built $rootBinary"
}
finally {
    if (Test-Path -LiteralPath $resolvedBuildDirectory) {
        if ((Get-Item -LiteralPath $resolvedBuildDirectory -Force).Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
            throw "Refusing to remove a linked Cargo build directory: $resolvedBuildDirectory"
        }
        Remove-Item -LiteralPath $resolvedBuildDirectory -Recurse -Force
    }
}

