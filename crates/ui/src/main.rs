//! `kermanich-ui`. No options; paths come from the environment.
use kermanich_ui::{Console, config, sign_in, signin, web};
use std::{
    env, fs,
    os::unix::fs::{FileTypeExt, PermissionsExt},
    path::{Path, PathBuf},
    process::ExitCode,
};
use tokio::{
    net::{TcpListener, UnixListener},
    signal::unix::{SignalKind, signal},
};

fn path(variable: &str, default: &str) -> PathBuf {
    env::var_os(variable).map_or_else(|| default.into(), PathBuf::from)
}
fn login_socket(p: &Path) -> std::io::Result<UnixListener> {
    if fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_socket()) {
        fs::remove_file(p)?;
    }
    let l = UnixListener::bind(p)?;
    fs::set_permissions(p, fs::Permissions::from_mode(0o660))?;
    Ok(l)
}
async fn run() -> Result<(), String> {
    let file = path("KERMANICH_ETC", "/etc/kermanich").join("ui.yaml");
    let name = file.display().to_string();
    let config = match fs::read(&file) {
        Ok(t) => config::read(&name, &t)?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Default::default(),
        Err(e) => return Err(format!("cannot read {name}: {e}")),
    };
    for name in &config.unknown {
        eprintln!("ui: {name}. It does nothing");
    }
    let listen = config.listen;
    let login = path("KERMANICH_UI_RUN", "/run/kermanich-ui").join("login.sock");
    let client = path("KERMANICH_RUN", "/run/kermanich").join("client.sock");
    let c = Console::new(config, client, path("KERMANICH_UI_DATA", "/var/lib/kermanich-ui"));

    let http = TcpListener::bind(listen).await.map_err(|e| format!("cannot listen on {listen}: {e}"))?;
    let l = login_socket(&login).map_err(|e| format!("cannot use {}: {e}", login.display()))?;
    eprintln!("ui: listening on http://{listen}. `kermanich ui` signs in");
    tokio::spawn(c.live.clone().run());
    tokio::spawn(signin::watch(c.clone()));
    let mut stop = signal(SignalKind::terminate()).map_err(|e| e.to_string())?;
    tokio::select! {
        r = web::serve(c.clone(), http) => r.map_err(|e| e.to_string()),
        r = sign_in(c.clone(), l) => r.map_err(|e| e.to_string()),
        _ = stop.recv() => Ok(()),
        _ = tokio::signal::ctrl_c() => Ok(()),
    }
}
fn main() -> ExitCode {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build();
    match rt.expect("threads").block_on(run()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("ui: {why}");
            ExitCode::FAILURE
        }
    }
}
