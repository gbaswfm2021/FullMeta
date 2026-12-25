# FullMeta RCWA

RCWA calculates diffraction from one-dimensional gratings and two-dimensional periodic structures in a FullMeta workspace. See the [user guide](docs/README.md) for model settings and results.

## Requirements

- Windows x64, internet access and permission to install software.
- Access to the private [RCWA repository](https://github.com/FullMeta-Project/rcwa). Ask the repository owner for access if GitHub shows a 404 or rejects your credentials.
- [Git for Windows](https://git-scm.com/install/windows) and [Rustup for Windows x64](https://rust-lang.org/tools/install/). Install both using their official installers. Restart PowerShell after installation.

The RCWA repository does not include FullMeta or a prebuilt solver. The steps below create an independent workspace using the FullMeta platform repository.

## 1. Install Rust

In a new PowerShell window, run:

~~~powershell
git --version
rustup --version
rustup toolchain install stable-x86_64-pc-windows-gnu --profile minimal
rustup run stable-x86_64-pc-windows-gnu cargo --version
~~~

The RCWA build selects the GNU toolchain explicitly and does not change your default. If the build reports that a linker or gcc cannot be found, install a compatible x64 MinGW-w64 toolchain, add its bin folder to PATH, and reopen PowerShell.

## 2. Create the FullMeta workspace

These commands create a new FullMeta-RCWA folder in Documents. Choose a different empty folder if it already exists. Git may ask you to sign in to GitHub when cloning RCWA.

~~~powershell
$workspace = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'FullMeta-RCWA'
New-Item -ItemType Directory -Path $workspace -ErrorAction Stop | Out-Null
Set-Location -LiteralPath $workspace

git clone https://github.com/FullMeta-Project/platform.git platform
git -C platform checkout 43a4d5c7b3cf3221dc617eaa99353c5dd819947b

New-Item -ItemType Directory -Path methods,tasks | Out-Null
git clone https://github.com/FullMeta-Project/rcwa.git applications/rcwa

$workspaceDocument = '{"format":"fullmeta-workspace/1","x-fullmeta-schema":"./platform/workspace/workspace.schema.json","title":"Workspace","explorer":{"root":"tasks","initialExpanded":["tasks"],"initialSelection":"tasks"}}'
[IO.File]::WriteAllText((Join-Path $workspace 'index.json'), $workspaceDocument, [Text.UTF8Encoding]::new($false))
~~~

The platform revision is the one used for the installation check. It includes the kernel, Rust SDK bindings and native DLLs required by RCWA. Keep this workspace separate from any existing FullMeta installation.

FullMeta Platform is also available from Microsoft Store. The locally inspected Store package 0.2.2.0 lacks the SDK and operation-contracts DLL required to build this RCWA package. The separate workspace above includes them. Store releases may change independently.

## 3. Build RCWA

From the workspace root in the same PowerShell window:

~~~powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\methods\rcwa\rcwa-rust\build.ps1
~~~

The first build downloads locked Cargo dependencies and may take several minutes. On success it prints Built and the path to applications/rcwa/rcwa-rust/rcwa-engine.exe. For a later build with dependencies already cached, append -Offline.

## 4. Start FullMeta and run a task

From the workspace root, start the kernel:

~~~powershell
& .\platform\.runtime\native\release\fullmeta-kernel.exe --root (Get-Location).Path --port 18779
~~~

Keep PowerShell open and visit [the local FullMeta workspace](http://127.0.0.1:18779/platform/loader.html?model=index.json). On the **RCWA** card select **Create Task**, choose **RCWA 2D** as the model profile, enter a folder name, and select **Create task**. Expand **Study**, select **Wavelength sweep**, and click **Run Study**. After completion, expand **Results** and select **Transmission spectrum**.

Stop the kernel with Ctrl+C in PowerShell. Models and results are saved under the workspace tasks folder.

## Troubleshooting

- If rustup, cargo, or git is not recognized, reopen PowerShell after installation. Rustup normally installs commands in %USERPROFILE%\.cargo\bin.
- If GitHub returns 404 or authentication fails, confirm your account has access to the private RCWA repository and authenticate through Git for Windows.
- If a Cargo download fails, check access to crates.io and retry. -Offline works only after dependencies are cached.
- If an SDK or DLL is missing, check the platform revision above and the platform/sdk-rust/core, platform/sdk-rust/operation-contracts, platform/core-rust/lib, and platform/operation-contracts-rust/lib folders.
- If port 18779 is in use, choose another free port in the kernel command and use the same port in the browser URL.
- If RCWA is missing from Methods, verify applications/rcwa/catalog.json is directly inside the workspace and refresh.
- If Run Study cannot find the executable, repeat the build and confirm applications/rcwa/rcwa-rust/rcwa-engine.exe exists.

The method version is recorded in catalog.json. Compiled frontend JavaScript is included, so normal installation does not require a frontend build.
