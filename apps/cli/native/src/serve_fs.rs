use std::path::{Path, PathBuf};

#[derive(Debug)]
pub struct ServeFsError {
    pub status: u16,
    pub message: String,
}

/// Resolve the startup roots and reject layouts where assets contain the workspace.
fn canonical_roots(workspace: &Path, assets: &Path) -> Result<(PathBuf, PathBuf), ServeFsError> {
    let resolve = |path: &Path| {
        std::fs::canonicalize(path).map_err(|error| ServeFsError {
            status: 403,
            message: format!("cannot resolve {}: {error}", path.display()),
        })
    };
    let workspace = resolve(workspace)?;
    let assets = resolve(assets)?;
    if workspace.starts_with(&assets) {
        return Err(ServeFsError {
            status: 403,
            message: "assets directory must not contain the workspace".into(),
        });
    }
    Ok((workspace, assets))
}

// A watch probe keeps the parent descriptor used for the leaf open and then
// checks that the root-relative parent still names that same directory.
#[cfg(any(target_os = "macos", target_os = "linux"))]
mod unix_watch {
    use std::ffi::CString;
    use std::fs::File;
    use std::io::{self, Read};
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
    use std::os::unix::fs::MetadataExt;
    use std::path::Path;

    use crate::serve_policy::normalize_rel_path;

    const MAX_DOCUMENT: u64 = 32 * 1024 * 1024;

    #[derive(Clone, Debug, Eq, PartialEq)]
    pub struct DirIdentity {
        device: u64,
        inode: u64,
    }

    #[derive(Debug, Eq, PartialEq)]
    pub enum WatchReadProbe {
        Present(Vec<u8>),
        Deleted,
        LeafDenied,
        ParentDenied,
    }

    pub struct ConfinedWatchRoot {
        root: OwnedFd,
        excluded: Option<(Vec<String>, DirIdentity)>,
    }

    fn open_confined(root: RawFd, path: &str, directory: bool) -> io::Result<OwnedFd> {
        let path = CString::new(path).map_err(|_| io::ErrorKind::InvalidInput)?;
        let mut flags = libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NONBLOCK;
        if directory {
            flags |= libc::O_DIRECTORY;
        }
        #[cfg(target_os = "macos")]
        let fd = unsafe {
            // XNU O_NOFOLLOW_ANY and O_RESOLVE_BENEATH.
            libc::openat(root, path.as_ptr(), flags | 0x2000_0000 | 0x1000)
        };
        #[cfg(target_os = "linux")]
        let fd = {
            #[repr(C)]
            struct OpenHow {
                flags: u64,
                mode: u64,
                resolve: u64,
            }
            let how = OpenHow {
                flags: flags as u64,
                mode: 0,
                resolve: 0x08 | 0x04, // RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS
            };
            unsafe {
                libc::syscall(
                    libc::SYS_openat2,
                    root,
                    path.as_ptr(),
                    &how,
                    std::mem::size_of::<OpenHow>(),
                ) as i32
            }
        };
        if fd < 0 {
            Err(io::Error::last_os_error())
        } else {
            // SAFETY: successful open returns a new descriptor owned here.
            Ok(unsafe { OwnedFd::from_raw_fd(fd) })
        }
    }

    fn identity(fd: &OwnedFd) -> io::Result<DirIdentity> {
        let metadata = File::from(fd.try_clone()?).metadata()?;
        Ok(DirIdentity {
            device: metadata.dev(),
            inode: metadata.ino(),
        })
    }

    fn split_path(path: &str) -> Option<(String, String)> {
        let mut parts = normalize_rel_path(path, false)?;
        let leaf = parts.pop()?;
        let parent = if parts.is_empty() {
            ".".into()
        } else {
            parts.join("/")
        };
        Some((parent, leaf))
    }

    impl ConfinedWatchRoot {
        pub fn open(path: &Path) -> io::Result<Self> {
            Self::open_with_excluded(path, None)
        }

        pub fn open_with_excluded(path: &Path, excluded: Option<&str>) -> io::Result<Self> {
            let file = File::open(path)?;
            if !file.metadata()?.is_dir() {
                return Err(io::ErrorKind::NotADirectory.into());
            }
            let root: OwnedFd = file.into();
            let excluded = excluded
                .map(|path| {
                    let parts =
                        normalize_rel_path(path, false).ok_or(io::ErrorKind::InvalidInput)?;
                    let fd = open_confined(root.as_raw_fd(), path, true)?;
                    Ok::<_, io::Error>((parts, identity(&fd)?))
                })
                .transpose()?;
            Ok(Self { root, excluded })
        }

        fn parent(&self, path: &str) -> io::Result<(OwnedFd, DirIdentity)> {
            if self.excluded.as_ref().is_some_and(|(prefix, _)| {
                path != "."
                    && normalize_rel_path(path, false)
                        .is_some_and(|parts| parts.starts_with(prefix))
            }) {
                return Err(io::ErrorKind::PermissionDenied.into());
            }
            let fd = open_confined(self.root.as_raw_fd(), path, true)?;
            let id = identity(&fd)?;
            if self
                .excluded
                .as_ref()
                .is_some_and(|(_, excluded_id)| *excluded_id == id)
            {
                return Err(io::ErrorKind::PermissionDenied.into());
            }
            Ok((fd, id))
        }

        pub fn parent_identity(&self, path: &str) -> io::Result<DirIdentity> {
            let (parent, _) = split_path(path).ok_or(io::ErrorKind::InvalidInput)?;
            self.parent(&parent).map(|(_, id)| id)
        }

        pub fn resolve(&self, path: &str) -> io::Result<(DirIdentity, WatchReadProbe)> {
            let id = self.parent_identity(path)?;
            let probe = self.probe(path, &id);
            match probe {
                WatchReadProbe::ParentDenied | WatchReadProbe::LeafDenied => {
                    Err(io::ErrorKind::PermissionDenied.into())
                }
                _ => Ok((id, probe)),
            }
        }

        pub fn probe(&self, path: &str, expected: &DirIdentity) -> WatchReadProbe {
            self.probe_with_hook(path, expected, || {})
        }

        fn probe_with_hook<F: FnOnce()>(
            &self,
            path: &str,
            expected: &DirIdentity,
            hook: F,
        ) -> WatchReadProbe {
            let Some((parent_path, leaf)) = split_path(path) else {
                return WatchReadProbe::ParentDenied;
            };
            let Ok((parent, actual)) = self.parent(&parent_path) else {
                return WatchReadProbe::ParentDenied;
            };
            if &actual != expected {
                return WatchReadProbe::ParentDenied;
            }
            let leaf_is_excluded = self.excluded.as_ref().is_some_and(|(prefix, _)| {
                normalize_rel_path(path, false).is_some_and(|parts| parts.starts_with(prefix))
            });
            hook();
            let result = if leaf_is_excluded {
                Err(io::ErrorKind::PermissionDenied.into())
            } else {
                open_confined(parent.as_raw_fd(), &leaf, false).and_then(|fd| {
                    let mut file = File::from(fd);
                    if !file.metadata()?.is_file() {
                        return Err(io::ErrorKind::PermissionDenied.into());
                    }
                    let mut bytes = Vec::new();
                    file.by_ref()
                        .take(MAX_DOCUMENT + 1)
                        .read_to_end(&mut bytes)?;
                    if bytes.len() as u64 > MAX_DOCUMENT {
                        return Err(io::ErrorKind::InvalidData.into());
                    }
                    Ok(bytes)
                })
            };
            if !matches!(self.parent(&parent_path), Ok((_, ref id)) if id == expected) {
                return WatchReadProbe::ParentDenied;
            }
            match result {
                Ok(bytes) => WatchReadProbe::Present(bytes),
                Err(error) if error.kind() == io::ErrorKind::NotFound => WatchReadProbe::Deleted,
                Err(_) => WatchReadProbe::LeafDenied,
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::{ConfinedWatchRoot, WatchReadProbe};
        use std::fs;
        use std::os::unix::fs::symlink;

        #[test]
        fn serve_fs_watch_leaf_denial_and_deletion_are_isolated() {
            let root = tempfile::tempdir().unwrap();
            fs::create_dir(root.path().join("dir")).unwrap();
            fs::write(root.path().join("dir/a"), b"a").unwrap();
            fs::write(root.path().join("dir/b"), b"b").unwrap();
            let watch = ConfinedWatchRoot::open(root.path()).unwrap();
            let id = watch.parent_identity("dir/a").unwrap();
            assert_eq!(
                watch.probe("dir/a", &id),
                WatchReadProbe::Present(b"a".to_vec())
            );
            fs::remove_file(root.path().join("dir/a")).unwrap();
            assert_eq!(watch.probe("dir/a", &id), WatchReadProbe::Deleted);
            symlink("b", root.path().join("dir/a")).unwrap();
            assert_eq!(watch.probe("dir/a", &id), WatchReadProbe::LeafDenied);
            assert_eq!(
                watch.probe("dir/b", &id),
                WatchReadProbe::Present(b"b".to_vec())
            );
        }

        #[test]
        fn serve_fs_watch_parent_replacement_is_denied() {
            let root = tempfile::tempdir().unwrap();
            fs::create_dir(root.path().join("dir")).unwrap();
            fs::create_dir(root.path().join("replacement")).unwrap();
            fs::write(root.path().join("dir/a"), b"original").unwrap();
            fs::write(root.path().join("replacement/a"), b"replacement").unwrap();
            let watch = ConfinedWatchRoot::open(root.path()).unwrap();
            let id = watch.parent_identity("dir/a").unwrap();
            let result = watch.probe_with_hook("dir/a", &id, || {
                fs::rename(root.path().join("dir"), root.path().join("old")).unwrap();
                fs::rename(root.path().join("replacement"), root.path().join("dir")).unwrap();
            });
            assert_eq!(result, WatchReadProbe::ParentDenied);
        }

        #[test]
        fn serve_fs_watch_missing_leaf_and_parent_replacement() {
            let root = tempfile::tempdir().unwrap();
            fs::create_dir(root.path().join("dir")).unwrap();
            fs::create_dir(root.path().join("replacement")).unwrap();
            let watch = ConfinedWatchRoot::open(root.path()).unwrap();
            let id = watch.parent_identity("dir/a").unwrap();
            let result = watch.probe_with_hook("dir/a", &id, || {
                fs::rename(root.path().join("dir"), root.path().join("old")).unwrap();
                fs::rename(root.path().join("replacement"), root.path().join("dir")).unwrap();
            });
            assert_eq!(result, WatchReadProbe::ParentDenied);
        }

        #[test]
        fn serve_fs_watch_rejects_assets_and_symlinks() {
            let root = tempfile::tempdir().unwrap();
            fs::create_dir(root.path().join("assets")).unwrap();
            fs::write(root.path().join("assets/app.js"), b"secret").unwrap();
            symlink("missing", root.path().join("dangling")).unwrap();
            symlink("assets", root.path().join("alias")).unwrap();
            let watch = ConfinedWatchRoot::open_with_excluded(root.path(), Some("assets")).unwrap();
            let id = watch.parent_identity("dangling").unwrap();
            assert_eq!(watch.probe("dangling", &id), WatchReadProbe::LeafDenied);
            assert!(watch.resolve("dangling").is_err());
            assert!(watch.resolve("alias/app.js").is_err());
            assert!(watch.resolve("assets/app.js").is_err());
            assert_eq!(watch.probe("assets", &id), WatchReadProbe::LeafDenied);
            assert_eq!(watch.resolve("missing").unwrap().1, WatchReadProbe::Deleted);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::canonical_roots;

    #[test]
    fn serve_fs_root_topologies() {
        let temp = tempfile::tempdir().unwrap();
        let workspace = temp.path().join("workspace");
        let nested = workspace.join("assets");
        let sibling = temp.path().join("assets");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::create_dir(&sibling).unwrap();
        assert!(canonical_roots(&workspace, &nested).is_ok());
        assert!(canonical_roots(&workspace, &sibling).is_ok());
        assert!(canonical_roots(&workspace, &workspace).is_err());
        assert!(canonical_roots(&workspace, temp.path()).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn serve_fs_root_aliases_are_resolved() {
        let temp = tempfile::tempdir().unwrap();
        let workspace = temp.path().join("workspace");
        let alias = temp.path().join("alias");
        std::fs::create_dir(&workspace).unwrap();
        std::os::unix::fs::symlink(&workspace, &alias).unwrap();
        assert!(canonical_roots(&workspace, &alias).is_err());
    }
}
