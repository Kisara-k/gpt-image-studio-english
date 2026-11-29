//! The desktop app and CLI use \\.\pipe\gpt-image-studio-cli-<user SID>.
//! The pipe grants access only to the current user and rejects remote clients.
//! The app creates the first instance only. The CLI checks that the server process belongs to the same user.
//! These checks prevent another user from impersonating the app and collecting prompts or API keys.
use std::ffi::c_void;
use std::io::{self, ErrorKind};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::AsRawHandle;
use std::ptr::null_mut;
use std::time::{Duration, Instant};

use tokio::net::windows::named_pipe::{
    ClientOptions, NamedPipeClient, NamedPipeServer, ServerOptions,
};
use windows_sys::core::PWSTR;
use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, ERROR_PIPE_BUSY, HANDLE};
use windows_sys::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
use windows_sys::Win32::Security::{
    EqualSid, GetTokenInformation, TokenUser, PSECURITY_DESCRIPTOR, PSID, SECURITY_ATTRIBUTES,
    TOKEN_QUERY, TOKEN_USER,
};
use windows_sys::Win32::System::Pipes::GetNamedPipeServerProcessId;
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
};

/// Read the process token's TOKEN_USER. The caller owns the process handle.
fn token_user(process: HANDLE) -> io::Result<Vec<u64>> {
    let mut token: HANDLE = null_mut();
    // SAFETY: process is a valid handle or the current process pseudohandle. On success, token receives a handle the caller must close.
    if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut len = 0u32;
    // SAFETY: A null buffer queries the size. The call returns failure as documented without writing a buffer.
    unsafe { GetTokenInformation(token, TokenUser, null_mut(), 0, &mut len) };
    // Allocate u64 elements to meet TOKEN_USER alignment requirements.
    let mut buf = vec![0u64; (len as usize).div_ceil(8)];
    // SAFETY: buf has at least len bytes with suitable alignment for TOKEN_USER. token is valid.
    let ok =
        unsafe { GetTokenInformation(token, TokenUser, buf.as_mut_ptr().cast(), len, &mut len) };
    let err = io::Error::last_os_error();
    // SAFETY: token is valid and will not be used again.
    unsafe { CloseHandle(token) };
    if ok == 0 {
        return Err(err);
    }
    Ok(buf)
}

/// buf must come from token_user.
fn sid_of(buf: &[u64]) -> PSID {
    // SAFETY: On success, token_user writes TOKEN_USER at the head of buf. Its SID pointer stays valid for the lifetime of buf.
    unsafe { (*buf.as_ptr().cast::<TOKEN_USER>()).User.Sid }
}

fn current_user() -> io::Result<Vec<u64>> {
    // SAFETY: The GetCurrentProcess pseudohandle is always valid and does not need closing.
    token_user(unsafe { GetCurrentProcess() })
}

fn user_sid() -> io::Result<String> {
    let user = current_user()?;
    let mut text: PWSTR = null_mut();
    // SAFETY: The SID is valid while user is live. On success, the system allocates text with LocalAlloc.
    if unsafe { ConvertSidToStringSidW(sid_of(&user), &mut text) } == 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: text is NUL-terminated UTF-16. LocalFree releases it after its last use.
    let sid = unsafe {
        let len = (0..).take_while(|&i| *text.add(i) != 0).count();
        let sid = String::from_utf16_lossy(std::slice::from_raw_parts(text, len));
        LocalFree(text.cast());
        sid
    };
    Ok(sid)
}

pub fn name() -> io::Result<String> {
    Ok(format!(r"\\.\pipe\gpt-image-studio-cli-{}", user_sid()?))
}

/// This security descriptor limits access to the current user. P prevents inherited permissions.
struct Security {
    attrs: SECURITY_ATTRIBUTES,
}

// SAFETY: This structure owns the descriptor. System calls only read it, so it can be shared across threads.
unsafe impl Send for Security {}
// SAFETY: The owned descriptor is immutable after creation.
unsafe impl Sync for Security {}

impl Security {
    fn current_user() -> io::Result<Self> {
        let sddl: Vec<u16> =
            std::ffi::OsStr::new(&format!("O:{sid}D:P(A;;GA;;;{sid})", sid = user_sid()?))
                .encode_wide()
                .chain(Some(0))
                .collect();
        let mut sd: PSECURITY_DESCRIPTOR = null_mut();
        // SAFETY: sddl is NUL-terminated UTF-16. The system allocates sd with LocalAlloc, and Drop frees it.
        let ok = unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut sd,
                null_mut(),
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(Self {
            attrs: SECURITY_ATTRIBUTES {
                nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: sd,
                bInheritHandle: 0,
            },
        })
    }
}

impl Drop for Security {
    fn drop(&mut self) {
        // SAFETY: The system allocated the descriptor with ConvertStringSecurityDescriptorToSecurityDescriptorW. This is its only release.
        unsafe { LocalFree(self.attrs.lpSecurityDescriptor) };
    }
}

/// App-side pipe with the next instance ready to accept connections.
pub struct Listener {
    name: String,
    sec: Security,
    next: NamedPipeServer,
}

fn create(name: &str, first: bool, sec: &Security) -> io::Result<NamedPipeServer> {
    // SAFETY: attrs points to valid SECURITY_ATTRIBUTES. The descriptor lives as long as sec and is read only during the call.
    unsafe {
        ServerOptions::new()
            .first_pipe_instance(first)
            .reject_remote_clients(true)
            .create_with_security_attributes_raw(name, &sec.attrs as *const _ as *mut c_void)
    }
}

impl Listener {
    /// Call in a tokio runtime. The call fails if the pipe name is already in use.
    pub fn bind() -> io::Result<Self> {
        let name = name()?;
        let sec = Security::current_user()?;
        let next = create(&name, true, &sec)?;
        Ok(Self { name, sec, next })
    }

    /// Create the next instance as soon as a client connects so further calls can connect. Return None if the caller immediately disconnects.
    /// Return an error only when the next instance cannot be created.
    pub async fn accept(&mut self) -> io::Result<Option<NamedPipeServer>> {
        let res = self.next.connect().await;
        let next = create(&self.name, false, &self.sec)?;
        let conn = std::mem::replace(&mut self.next, next);
        Ok(res.ok().map(|()| conn))
    }
}

/// The CLI opens the pipe and verifies the server's user. Return NotFound if the app is closed and retry briefly if all instances are busy.
pub async fn open() -> io::Result<NamedPipeClient> {
    let name = name()?;
    let start = Instant::now();
    let pipe = loop {
        match ClientOptions::new().open(&name) {
            Err(err)
                if err.raw_os_error() == Some(ERROR_PIPE_BUSY as i32)
                    && start.elapsed() < Duration::from_secs(2) => {}
            res => break res?,
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    };
    let mut pid = 0u32;
    // SAFETY: pipe is a valid client handle. pid is an output parameter.
    if unsafe { GetNamedPipeServerProcessId(pipe.as_raw_handle(), &mut pid) } == 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: Request query access only. Close the returned handle below.
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if process.is_null() {
        return Err(io::Error::last_os_error());
    }
    let server = token_user(process);
    // SAFETY: process is a valid handle and will not be used again.
    unsafe { CloseHandle(process) };
    let (server, me) = (server?, current_user()?);
    // SAFETY: Both SID pointers reference valid SIDs in live buffers.
    if unsafe { EqualSid(sid_of(&server), sid_of(&me)) } == 0 {
        return Err(io::Error::new(
            ErrorKind::PermissionDenied,
            "The pipe server does not belong to the current user",
        ));
    }
    Ok(pipe)
}
