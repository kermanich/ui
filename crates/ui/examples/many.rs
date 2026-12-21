//! A console with a made-up core of many objects, to look at and to measure. Not part of the product.
//! many <port> <objects> <lines of a plan> <repository>
#[path = "../tests/fake/mod.rs"]
mod fake;
use kermanich_model::Answer;
use std::{sync::Arc, time::Duration};

#[tokio::main]
async fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let n: u64 = a[1].parse().unwrap();
    let dir = std::env::temp_dir().join(format!("kerm-many-{}", a[0]));
    std::fs::create_dir_all(&dir).unwrap();
    let core = Arc::new(fake::Core::default());
    core.plan_lines.store(a[2].parse().unwrap(), std::sync::atomic::Ordering::SeqCst);
    *core.repository.lock().unwrap() = a[3].clone().into();
    {
        let mut all = core.objects.lock().unwrap();
        for i in 0..n {
            let (team, shop) = (i / 1000, i % 1000 / 10);
            let ns = format!("/team-{team}/shop-{shop}");
            let kind = [
                "Postgres", "Service", "Service", "Service", "Volume", "Secret", "Config", "Route", "Job",
                "Job",
            ][(i % 10) as usize];
            let mut b = fake::brief(i, &ns, kind, format!("{}-{i}", kind.to_lowercase()));
            if i % 10 == 1 {
                b.uses = vec![format!("Postgres/postgres-{}", i - 1), format!("Secret/secret-{}", i + 4)];
            }
            if i % 1999 == 1 {
                (b.ready, b.text, b.reason) =
                    (Answer::No, "the new version does not start".into(), "Stuck".into());
            }
            all.push(b);
        }
    }
    *core.provider.lock().unwrap() = format!("http://127.0.0.1:{}", a[0]);
    let client = dir.join("client.sock");
    core.start(&client);
    let mut config = kermanich_ui::config::Config::default();
    config.listen.set_port(a[0].parse().unwrap());
    let l = tokio::net::TcpListener::bind(config.listen).await.unwrap();
    let c = kermanich_ui::Console::new(config, client, dir.join("data"));
    tokio::spawn(c.live.clone().run());
    tokio::spawn(kermanich_ui::signin::watch(c.clone()));
    tokio::spawn(kermanich_ui::web::serve(c.clone(), l));
    // Something always changes, as it does in an installation of this size.
    let mut i = 0;
    loop {
        println!("{}", c.sessions.code("tester"));
        for _ in 0..600 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let mut all = core.objects.lock().unwrap();
            let k = (i * 7919 + 2) % n as usize;
            all[k].restarts += 1;
            i += 1;
        }
    }
}
