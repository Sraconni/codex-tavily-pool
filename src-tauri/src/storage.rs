//! OS-bound encryption and compare-before-replace writes shared by the vault and usage cache.
use crate::provider::Provider;
use serde::{de::DeserializeOwned, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{ErrorKind, Read, Write},
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    ptr::{null, null_mut},
    time::{SystemTime, UNIX_EPOCH},
};
use tempfile::NamedTempFile;
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    },
};
use zeroize::{Zeroize, Zeroizing};

pub type Result<T> = std::result::Result<T, String>;
pub const INVALID: &str = "无法识别本地数据格式，已保留原文件。请检查密钥库。";
pub const CHANGED: &str = "数据已在其他窗口变更。请刷新后重试，未覆盖原文件。";
const DENIED: &str = "无法安全读写本地数据，请检查文件权限和磁盘空间。";
const CRYPTO: &str = "Windows 无法解密或保护本地数据，请使用创建密钥库的账户。";
const LIMIT: u64 = 1024 * 1024;

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

pub fn digest(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}

pub fn regular(path: &Path) -> Result<()> {
    match path.symlink_metadata() {
        Ok(meta) if meta.file_attributes() & 0x400 == 0 => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        _ => Err("数据目录包含链接或无法访问，已停止操作。".into()),
    }
}

pub fn read(path: &Path) -> Result<Option<Vec<u8>>> {
    regular(path)?;
    let file = match File::open(path) {
        Ok(file) => file,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        _ => return Err(DENIED.into()),
    };
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| DENIED)?;
    if bytes.is_empty() || bytes.len() as u64 > LIMIT {
        return Err(INVALID.into());
    }
    Ok(Some(bytes))
}

fn dpapi(input: &[u8], decrypt: bool) -> Result<Zeroizing<Vec<u8>>> {
    let source = CRYPT_INTEGER_BLOB {
        cbData: input.len().try_into().map_err(|_| INVALID)?,
        pbData: input.as_ptr().cast_mut(),
    };
    let mut out = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };
    // The OS reads the input for the duration of the synchronous call. DPAPI
    // allocates the output with LocalAlloc. Wipe it before releasing it.
    unsafe {
        let ok = if decrypt {
            CryptUnprotectData(
                &source,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptProtectData(
                &source,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 || out.pbData.is_null() {
            return Err(CRYPTO.into());
        }
        let bytes = std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
        let copy = Zeroizing::new(bytes.to_vec());
        bytes.zeroize();
        LocalFree(out.pbData.cast());
        Ok(copy)
    }
}

pub fn unseal<T: DeserializeOwned>(bytes: &[u8]) -> Result<T> {
    let json = dpapi(bytes, true)?;
    serde_json::from_slice(&json).map_err(|_| INVALID.into())
}

pub fn seal<T: Serialize>(value: &T) -> Result<Vec<u8>> {
    let json = Zeroizing::new(serde_json::to_vec(value).map_err(|_| INVALID)?);
    let bytes = dpapi(&json, false)?;
    if dpapi(&bytes, true)? != json {
        return Err(CRYPTO.into());
    }
    Ok(bytes.to_vec())
}

#[derive(Clone)]
pub struct Store {
    pub root: PathBuf,
    pub provider: Provider,
    base: PathBuf,
}

impl Store {
    pub fn new(app_dir: PathBuf) -> Self {
        Self::at(app_dir, Provider::Tavily)
    }

    fn at(base: PathBuf, provider: Provider) -> Self {
        Self {
            root: base.join("data").join(provider.id()),
            provider,
            base,
        }
    }

    pub fn for_provider(&self, provider: Provider) -> Self {
        Self::at(self.base.clone(), provider)
    }

    pub fn app_dir(&self) -> &Path {
        &self.base
    }

    pub fn validate_path(&self) -> Result<()> {
        regular(self.app_dir())?;
        regular(&self.base.join("data"))?;
        regular(&self.root)
    }

    pub fn ensure(&self) -> Result<()> {
        self.validate_path()?;
        fs::create_dir_all(&self.root).map_err(|_| DENIED)?;
        self.validate_path()
    }

    pub fn get(&self, name: &str) -> Result<Option<Vec<u8>>> {
        self.validate_path()?;
        read(&self.root.join(name))
    }

    pub fn replace(&self, name: &str, expected: Option<&[u8]>, bytes: &[u8]) -> Result<()> {
        self.ensure()?;
        let mut tmp = NamedTempFile::new_in(&self.root).map_err(|_| DENIED)?;
        tmp.write_all(bytes).map_err(|_| DENIED)?;
        tmp.as_file().sync_all().map_err(|_| DENIED)?;
        if read(tmp.path())?.as_deref() != Some(bytes) {
            return Err(DENIED.into());
        }
        if self.get(name)?.as_deref() != expected {
            return Err(CHANGED.into());
        }
        let dest = self.root.join(name);
        if expected.is_some() {
            tmp.persist(dest).map_err(|_| DENIED)?;
        } else {
            tmp.persist_noclobber(dest).map_err(|_| CHANGED)?;
        }
        Ok(())
    }
}
