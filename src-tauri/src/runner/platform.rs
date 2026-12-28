use std::path::Path;
use std::process::{ExitStatus, Stdio};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::task::JoinHandle;

pub struct ProcessExitInfo {
    pub status: ExitStatus,
    pub peak_memory_kb: Option<u64>,
}

pub struct SpawnedProcess {
    pub pid: u32,
    pub stdin: Option<Box<dyn AsyncWrite + Unpin + Send>>,
    pub stdout: Option<Box<dyn AsyncRead + Unpin + Send>>,
    pub stderr: Option<Box<dyn AsyncRead + Unpin + Send>>,
    waiter: PlatformWaiter,
}

impl SpawnedProcess {
    pub fn spawn(command: &str, args: &[String], cwd: &Path) -> std::io::Result<Self> {
        spawn_platform(command, args, cwd)
    }

    pub fn spawn_wait(self) -> JoinHandle<std::io::Result<ProcessExitInfo>> {
        self.waiter.spawn_wait()
    }
}

/// Terminates the spawned process and all of its descendants.
pub fn kill_process_tree(pid: u32) {
    #[cfg(unix)]
    {
        // SAFETY: Sending SIGKILL to the child's process group created via setpgid(0, 0).
        unsafe {
            let pgid = pid as libc::pid_t;
            let _ = libc::killpg(pgid, libc::SIGKILL);
            let _ = libc::kill(pgid, libc::SIGKILL);
        }
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command as StdCommand;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = StdCommand::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
}

#[cfg(unix)]
struct PlatformWaiter {
    child: std::process::Child,
}

#[cfg(unix)]
impl PlatformWaiter {
    fn spawn_wait(self) -> JoinHandle<std::io::Result<ProcessExitInfo>> {
        tokio::task::spawn_blocking(move || wait_unix_with_rusage(self.child))
    }
}

#[cfg(unix)]
fn spawn_platform(command: &str, args: &[String], cwd: &Path) -> std::io::Result<SpawnedProcess> {
    use std::os::unix::io::OwnedFd;
    use std::os::unix::process::CommandExt;

    let mut cmd = std::process::Command::new(command);
    cmd.args(args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    // SAFETY: `setpgid(0, 0)` is async-signal-safe and isolates the child in its own process group.
    unsafe {
        cmd.pre_exec(|| {
            if libc::setpgid(0, 0) != 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }

    let mut child = cmd.spawn()?;
    let pid = child.id();

    let stdin = child.stdin.take().map(|s| {
        let fd: OwnedFd = s.into();
        let file = tokio::fs::File::from_std(std::fs::File::from(fd));
        Box::new(file) as Box<dyn AsyncWrite + Unpin + Send>
    });
    let stdout = child.stdout.take().map(|s| {
        let fd: OwnedFd = s.into();
        let file = tokio::fs::File::from_std(std::fs::File::from(fd));
        Box::new(file) as Box<dyn AsyncRead + Unpin + Send>
    });
    let stderr = child.stderr.take().map(|s| {
        let fd: OwnedFd = s.into();
        let file = tokio::fs::File::from_std(std::fs::File::from(fd));
        Box::new(file) as Box<dyn AsyncRead + Unpin + Send>
    });

    Ok(SpawnedProcess {
        pid,
        stdin,
        stdout,
        stderr,
        waiter: PlatformWaiter { child },
    })
}

#[cfg(unix)]
fn wait_unix_with_rusage(child: std::process::Child) -> std::io::Result<ProcessExitInfo> {
    use std::os::unix::process::ExitStatusExt;

    let pid = child.id() as libc::pid_t;
    let mut raw_status: libc::c_int = 0;
    // SAFETY: `rusage` is a plain C struct safe to zero-initialize.
    let mut usage: libc::rusage = unsafe { std::mem::zeroed() };

    loop {
        // SAFETY: Waiting on our own direct child `pid` and capturing kernel rusage.
        let waited = unsafe { libc::wait4(pid, &mut raw_status, 0, &mut usage) };
        if waited < 0 {
            let err = std::io::Error::last_os_error();
            if err.raw_os_error() == Some(libc::EINTR) {
                continue;
            }
            return Err(err);
        }
        break;
    }

    // Keep child alive until wait4 completes; std::process::Child has no Drop wait.
    drop(child);

    let peak_memory_kb = normalize_ru_maxrss_kb(usage.ru_maxrss);
    Ok(ProcessExitInfo {
        status: ExitStatus::from_raw(raw_status),
        peak_memory_kb,
    })
}

#[cfg(unix)]
fn normalize_ru_maxrss_kb(ru_maxrss: libc::c_long) -> Option<u64> {
    if ru_maxrss <= 0 {
        return None;
    }
    let raw = ru_maxrss as u64;
    // macOS reports ru_maxrss in bytes; Linux reports it in kilobytes.
    #[cfg(target_os = "macos")]
    {
        Some(raw.div_ceil(1024))
    }
    #[cfg(not(target_os = "macos"))]
    {
        Some(raw)
    }
}

#[cfg(windows)]
struct PlatformWaiter {
    child: std::process::Child,
    job_handle: usize,
}

#[cfg(windows)]
impl PlatformWaiter {
    fn spawn_wait(self) -> JoinHandle<std::io::Result<ProcessExitInfo>> {
        tokio::task::spawn_blocking(move || wait_windows_with_job(self.child, self.job_handle))
    }
}

#[cfg(windows)]
fn spawn_platform(command: &str, args: &[String], cwd: &Path) -> std::io::Result<SpawnedProcess> {
    use std::os::windows::io::{AsRawHandle, OwnedHandle};
    use std::os::windows::process::CommandExt;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let mut cmd = std::process::Command::new(command);
    cmd.args(args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd.spawn()?;
    let pid = child.id();

    let job_handle = unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if !job.is_null() {
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let _ = SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const std::ffi::c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            let proc_handle = child.as_raw_handle() as HANDLE;
            let _ = AssignProcessToJobObject(job, proc_handle);
        }
        job as usize
    };

    let stdin = child.stdin.take().map(|s| {
        let handle: OwnedHandle = s.into();
        let file = tokio::fs::File::from_std(std::fs::File::from(handle));
        Box::new(file) as Box<dyn AsyncWrite + Unpin + Send>
    });
    let stdout = child.stdout.take().map(|s| {
        let handle: OwnedHandle = s.into();
        let file = tokio::fs::File::from_std(std::fs::File::from(handle));
        Box::new(file) as Box<dyn AsyncRead + Unpin + Send>
    });
    let stderr = child.stderr.take().map(|s| {
        let handle: OwnedHandle = s.into();
        let file = tokio::fs::File::from_std(std::fs::File::from(handle));
        Box::new(file) as Box<dyn AsyncRead + Unpin + Send>
    });

    Ok(SpawnedProcess {
        pid,
        stdin,
        stdout,
        stderr,
        waiter: PlatformWaiter { child, job_handle },
    })
}

#[cfg(windows)]
fn wait_windows_with_job(
    mut child: std::process::Child,
    job_handle: usize,
) -> std::io::Result<ProcessExitInfo> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::ProcessStatus::{
        K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
    };

    let status = child.wait()?;
    let peak_memory_kb = unsafe {
        let mut counters: PROCESS_MEMORY_COUNTERS = std::mem::zeroed();
        let ok = K32GetProcessMemoryInfo(
            child.as_raw_handle() as HANDLE,
            &mut counters,
            std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        );
        if ok != 0 && counters.PeakWorkingSetSize > 0 {
            Some((counters.PeakWorkingSetSize as u64).div_ceil(1024))
        } else {
            None
        }
    };

    if job_handle != 0 {
        unsafe {
            let _ = CloseHandle(job_handle as HANDLE);
        }
    }

    Ok(ProcessExitInfo {
        status,
        peak_memory_kb,
    })
}
