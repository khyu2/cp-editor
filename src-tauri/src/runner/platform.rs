use tokio::process::Command;

/// Configures the command so the spawned child runs in an isolated process group on Unix.
pub fn configure_isolated_command(cmd: &mut Command) {
    #[cfg(unix)]
    {
        // SAFETY: `setpgid(0, 0)` is async-signal-safe and places the child in its own process group.
        unsafe {
            cmd.pre_exec(|| {
                if libc::setpgid(0, 0) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    #[cfg(not(unix))]
    {
        let _ = cmd;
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
        use std::process::Command as StdCommand;
        let _ = StdCommand::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .output();
    }
}
