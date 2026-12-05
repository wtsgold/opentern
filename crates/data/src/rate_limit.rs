//! Shared public-data request pacing. Mirrors share a budget; 429/418 pause
//! the whole service, not just the pair that happened to hit the limit.
use std::{
    cell::RefCell,
    collections::HashMap,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

thread_local! {static CANCEL:RefCell<Option<Arc<AtomicBool>>>=const{RefCell::new(None)};}

pub fn with_cancel<T>(cancel: Arc<AtomicBool>, run: impl FnOnce() -> T) -> T {
    struct Restore(Option<Arc<AtomicBool>>);
    impl Drop for Restore {
        fn drop(&mut self) {
            CANCEL.with_borrow_mut(|c| *c = self.0.take());
        }
    }
    let old = CANCEL.with_borrow_mut(|c| c.replace(cancel));
    let _restore = Restore(old);
    run()
}

pub(crate) fn cancelled() -> bool {
    CANCEL.with_borrow(|c| c.as_ref().is_some_and(|c| c.load(Ordering::Relaxed)))
}

#[derive(Clone)]
struct Budget {
    next: Instant,
    until: Instant,
    streak: u32,
    spacing: Duration,
}
static BUDGETS: OnceLock<Mutex<HashMap<String, Budget>>> = OnceLock::new();
fn budgets() -> &'static Mutex<HashMap<String, Budget>> {
    BUDGETS.get_or_init(Default::default)
}

fn service(url: &str) -> (String, Duration) {
    let host = url
        .split_once("://")
        .map_or(url, |(_, v)| v)
        .split('/')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let (name, ms) = match host.split(':').next().unwrap_or("") {
        "api.binance.com" | "data-api.binance.vision" => ("Binance", 350),
        "fapi.binance.com" => ("Binance futures", 500),
        "api.gateio.ws" => ("Gate", 300),
        "www.okx.com" | "app.okx.com" | "my.okx.com" => ("OKX", 350),
        "api.bybit.com" => ("Bybit", 350),
        "api.exchange.coinbase.com" => ("Coinbase", 400),
        "api.kraken.com" => ("Kraken", 1100),
        "query1.finance.yahoo.com" | "query2.finance.yahoo.com" => ("Yahoo", 1100),
        "vip.stock.finance.sina.com.cn" | "hq.sinajs.cn" => ("Sina", 300),
        _ => return (host, Duration::ZERO),
    };
    (name.into(), Duration::from_millis(ms))
}

pub(crate) fn acquire(url: &str) -> bool {
    let (key, spacing) = service(url);
    loop {
        if cancelled() {
            return false;
        }
        let delay = {
            let now = Instant::now();
            let mut all = budgets().lock().unwrap_or_else(|e| e.into_inner());
            let b = all.entry(key.clone()).or_insert(Budget {
                next: now,
                until: now,
                streak: 0,
                spacing,
            });
            let ready = b.next.max(b.until);
            if ready <= now {
                b.next = now + b.spacing;
                return true;
            }
            ready.saturating_duration_since(now)
        };
        // Never reserve many future slots or hold a lock while sleeping.
        // A cancelled full-market scan can stop even during a long cooldown.
        std::thread::sleep(delay.min(Duration::from_millis(50)));
    }
}

pub(crate) fn limited(url: &str, retry: Option<&str>, status: u16) -> u64 {
    let (key, spacing) = service(url);
    let now = Instant::now();
    let mut all = budgets().lock().unwrap_or_else(|e| e.into_inner());
    let b = all.entry(key).or_insert(Budget {
        next: now,
        until: now,
        streak: 0,
        spacing,
    });
    b.streak = b.streak.saturating_add(1);
    let fallback = if status == 418 {
        120
    } else {
        5u64.saturating_mul(1u64 << b.streak.saturating_sub(1).min(6))
    };
    let seconds = retry.and_then(retry_seconds).unwrap_or(fallback).min(7 * 86_400);
    b.until = b.until.max(now + Duration::from_secs(seconds));
    seconds
}

fn retry_seconds(value: &str) -> Option<u64> {
    let text = value.trim();
    if let Ok(n) = text.parse() {
        return Some(n);
    }
    let date = text.strip_suffix("GMT").map(|s| format!("{s}+0000"))?;
    let until = jiff::Timestamp::strptime("%a, %d %b %Y %H:%M:%S %z", date).ok()?;
    Some(((until.as_millisecond() - jiff::Timestamp::now().as_millisecond()).max(0) as u64).div_ceil(1000))
}

pub(crate) fn succeeded(url: &str) {
    let (key, _) = service(url);
    if let Some(b) = budgets().lock().unwrap_or_else(|e| e.into_inner()).get_mut(&key) {
        b.streak = 0;
    }
}

pub fn waiting() -> Vec<(String, u64)> {
    let now = Instant::now();
    budgets()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .filter_map(|(name, b)| {
            let remaining = b.until.saturating_duration_since(now).as_millis();
            (remaining > 0).then(|| (name.clone(), (remaining as u64).div_ceil(1000)))
        })
        .collect()
}

pub(crate) fn name(url: &str) -> String {
    service(url).0
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cooldown_is_shared_with_mirrors_and_scans_can_cancel_it() {
        let key = "http://127.0.0.1:19041/test";
        assert_eq!(limited(key, Some("30"), 429), 30);
        let cancel = Arc::new(AtomicBool::new(true));
        let began = Instant::now();
        assert!(!with_cancel(cancel, || acquire(key)));
        assert!(began.elapsed() < Duration::from_millis(100));
        assert_eq!(
            service("https://api.binance.com/api/v3/klines").0,
            service("https://data-api.binance.vision/api/v3/klines").0
        );
        assert_eq!(retry_seconds("2"), Some(2));
        assert_eq!(retry_seconds("invalid"), None);
        assert_eq!(retry_seconds("Wed, 21 Oct 2015 07:28:00 GMT"), Some(0));
    }
    #[test]
    fn concurrent_workers_share_one_request_cadence() {
        let url = "http://rate-cadence-test.invalid/path";
        let now = Instant::now();
        budgets().lock().unwrap().insert(
            service(url).0,
            Budget {
                next: now,
                until: now,
                streak: 0,
                spacing: Duration::from_millis(40),
            },
        );
        let mut threads = Vec::new();
        for _ in 0..3 {
            threads.push(std::thread::spawn(move || {
                assert!(acquire(url));
                Instant::now()
            }));
        }
        let mut times: Vec<_> = threads.into_iter().map(|t| t.join().unwrap()).collect();
        times.sort();
        assert!(
            times
                .windows(2)
                .all(|w| w[1].duration_since(w[0]) >= Duration::from_millis(35))
        );
    }
}
