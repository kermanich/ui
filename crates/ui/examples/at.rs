//! The console without a service, for a core whose socket is somewhere else. Not part of the product.
//! at <port> <client.sock> <folder for its data>. Prints a code to sign in as `tester`.
#[tokio::main]
async fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let mut config = kermanich_ui::config::Config::default();
    config.listen.set_port(a[0].parse().unwrap());
    let l = tokio::net::TcpListener::bind(config.listen).await.unwrap();
    let c = kermanich_ui::Console::new(config, a[1].clone().into(), a[2].clone().into());
    tokio::spawn(c.live.clone().run());
    tokio::spawn(kermanich_ui::web::serve(c.clone(), l));
    let who = a.get(3).map_or("tester", String::as_str);
    loop {
        println!("{}", c.sessions.code(who));
        tokio::time::sleep(std::time::Duration::from_secs(50)).await;
    }
}
