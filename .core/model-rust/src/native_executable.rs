// Keep one application schema across installations. Resolve the registered
// release binary for this host before applying the usual confinement checks.
pub fn for_host(configured: &str) -> std::borrow::Cow<'_, str> {
    #[cfg(target_os = "linux")]
    if let Some(binary) = configured.strip_prefix(".runtime/x86_64-pc-windows-gnu/release/")
        .and_then(|s| s.strip_suffix(".exe"))
        .filter(|s| !s.is_empty() && *s != "." && *s != ".." && !s.contains(['/', '\\'])) {
        return format!(".runtime/linux/release/{binary}").into();
    }
    #[cfg(target_os = "linux")]
    if let Some(binary)=configured.strip_suffix(".exe") { return binary.to_string().into(); }
    configured.into()
}

#[cfg(all(test, target_os = "linux"))]
#[test]
fn maps_only_registered_release_names() {
    assert_eq!(for_host(".runtime/x86_64-pc-windows-gnu/release/tool.exe"), ".runtime/linux/release/tool");
    assert_eq!(for_host("gs-rust/gs-engine.exe"), "gs-rust/gs-engine");
    assert_eq!(for_host("bin/tool"), "bin/tool");
}
