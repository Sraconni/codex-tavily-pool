use std::{env, path::PathBuf, process::Command};

fn main() {
    for path in [
        "../mcp",
        "../vendor",
        "../package.json",
        "../LICENSE",
        "../THIRD-PARTY-NOTICES.txt",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let archive = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("local-mcp.zip");
    let packed = Command::new("python")
        .args(["-B", "../mcp/pack.py"])
        .arg(archive)
        .status()
        .expect("Python 3 is required to verify the embedded MCP payload");
    assert!(packed.success(), "Cannot verify embedded MCP payload");
    tauri_build::build();
}
