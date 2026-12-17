//! The runtime flag for device sync (plan's call P1): everything compiles and is tested in every
//! build, but nothing of sync runs unless the flag is on. `RELEASED` is on since 2026-11-22, so
//! every build runs sync. Before that a debug build had sync on by default (owner's call,
//! 2026-11-14) and `MOONY_DEV_SYNC=0` turned it off; with `RELEASED` on the variable no longer
//! turns it off. `MOONY_RELAY_URL` points a debug build at a dev relay (read by
//! `relay::http::default_base_url`).
//! An iPhone app gets no environment variables, so a debug build made with `MOONY_DEV_SYNC=0` (or
//! `MOONY_RELAY_URL`) in the build environment carries them in the binary (`option_env!`; cargo
//! rebuilds when they change); the run-time value wins over the built-in one. A release build
//! never reads the variables, at run time or at build time.
//!
//! The flag gates the engine, the commands and the UI, not change capture: a build without the flag
//! still records an enabled profile's changes (`sync::on_open`, audit M12, ADR 0027) and can turn
//! sync off (`sync_turn_off`), so it never writes synced tables uncaptured.
//! `HOSTED_RELEASED` is a second flag, for Moony cloud's sign-up (cloud flows part 1): off in
//! release builds until the owner switches it; `MOONY_DEV_HOSTED=0` turns it off in a debug build
//! and `MOONY_HOSTED_URL` points a debug build at a development Moony cloud.
//! `MOONY_HOSTED_PAY_ORIGIN` lets a debug build open a stand-in payment page (cloud flows part 2).
//! CI runs `cargo test --release --lib services::sync::feature` with the five variables set
//! (`MOONY_DEV_SYNC`, `MOONY_RELAY_URL`, `MOONY_DEV_HOSTED`, `MOONY_HOSTED_URL`,
//! `MOONY_HOSTED_PAY_ORIGIN`).

/// Device sync is released to everyone (owner's call, 2026-11-22: own servers only; the Moony
/// cloud stays a disabled choice in the setup until it runs).
pub const RELEASED: bool = true;

/// The environment variable that turns sync off in a debug build (`0`).
pub const DEV_VARIABLE: &str = "MOONY_DEV_SYNC";

/// Moony cloud's sign-up is offered: the Moony cloud card in the desktop setup and every voucher
/// field (cloud flows part 1, design §2). Off in release builds until the owner switches it; a
/// debug build offers it unless `MOONY_DEV_HOSTED=0`. Accepting a Moony cloud connection code and
/// what a Moony cloud profile shows do not depend on it.
pub const HOSTED_RELEASED: bool = false;

/// The environment variable that turns the hosted offer off in a debug build (`0`).
pub const HOSTED_DEV_VARIABLE: &str = "MOONY_DEV_HOSTED";

/// The environment variable that points a debug build at a development Moony cloud.
pub const HOSTED_URL_VARIABLE: &str = "MOONY_HOSTED_URL";

/// The environment variable that lets a debug build open one more payment origin (a stand-in
/// payment page of a development stack on `http://127.0.0.1:<port>`; `payments::pay_page_allowed`).
pub const PAY_ORIGIN_VARIABLE: &str = "MOONY_HOSTED_PAY_ORIGIN";

/// `MOONY_HOSTED_PAY_ORIGIN` as it was when this debug binary was built.
#[cfg(debug_assertions)]
const BUILT_PAY_ORIGIN: Option<&str> = option_env!("MOONY_HOSTED_PAY_ORIGIN");
#[cfg(not(debug_assertions))]
const BUILT_PAY_ORIGIN: Option<&str> = None;

/// `MOONY_DEV_HOSTED` as it was when this debug binary was built.
#[cfg(debug_assertions)]
const BUILT_HOSTED_WITH: Option<&str> = option_env!("MOONY_DEV_HOSTED");
#[cfg(not(debug_assertions))]
const BUILT_HOSTED_WITH: Option<&str> = None;

/// `MOONY_HOSTED_URL` as it was when this debug binary was built.
#[cfg(debug_assertions)]
const BUILT_HOSTED_URL: Option<&str> = option_env!("MOONY_HOSTED_URL");
#[cfg(not(debug_assertions))]
const BUILT_HOSTED_URL: Option<&str> = None;

/// `MOONY_DEV_SYNC` as it was when this debug binary was built.
#[cfg(debug_assertions)]
const BUILT_WITH: Option<&str> = option_env!("MOONY_DEV_SYNC");
#[cfg(not(debug_assertions))]
const BUILT_WITH: Option<&str> = None;

/// `MOONY_RELAY_URL` as it was when this debug binary was built.
#[cfg(debug_assertions)]
const BUILT_RELAY: Option<&str> = option_env!("MOONY_RELAY_URL");
#[cfg(not(debug_assertions))]
const BUILT_RELAY: Option<&str> = None;

/// Whether sync runs in this process.
pub fn enabled() -> bool {
    let dev = if cfg!(debug_assertions) {
        std::env::var(DEV_VARIABLE).ok()
    } else {
        None
    };
    decide(RELEASED, cfg!(debug_assertions), dev.as_deref(), BUILT_WITH)
}

/// Whether the developer tools of sync (the measurements) are offered.
pub fn dev_tools() -> bool {
    cfg!(debug_assertions) && enabled()
}

/// The dev sync server of a debug build: the run-time `MOONY_RELAY_URL`, else the one the binary
/// was built with. `None` in a release build, which never reads either.
pub fn dev_relay_base() -> Option<String> {
    if !cfg!(debug_assertions) {
        return None;
    }
    pick_dev_base(
        std::env::var("MOONY_RELAY_URL").ok().as_deref(),
        BUILT_RELAY,
    )
}

/// Whether Moony cloud's sign-up is offered in this process: sync runs and the hosted flag is on
/// (`HOSTED_RELEASED`, or a debug build whose `MOONY_DEV_HOSTED` is not exactly `0`).
pub fn hosted_offered() -> bool {
    let dev = if cfg!(debug_assertions) {
        std::env::var(HOSTED_DEV_VARIABLE).ok()
    } else {
        None
    };
    enabled()
        && decide(
            HOSTED_RELEASED,
            cfg!(debug_assertions),
            dev.as_deref(),
            BUILT_HOSTED_WITH,
        )
}

/// The development Moony cloud of a debug build: the run-time `MOONY_HOSTED_URL`, else the one the
/// binary was built with. `None` in a release build, which never reads either.
pub fn dev_hosted_base() -> Option<String> {
    if !cfg!(debug_assertions) {
        return None;
    }
    pick_dev_base(
        std::env::var(HOSTED_URL_VARIABLE).ok().as_deref(),
        BUILT_HOSTED_URL,
    )
}

/// The extra payment origin of a debug build: the run-time `MOONY_HOSTED_PAY_ORIGIN`, else the one
/// the binary was built with. `None` in a release build, which never reads either.
pub fn dev_pay_origin() -> Option<String> {
    if !cfg!(debug_assertions) {
        return None;
    }
    pick_dev_base(
        std::env::var(PAY_ORIGIN_VARIABLE).ok().as_deref(),
        BUILT_PAY_ORIGIN,
    )
}

/// The first non-empty of the run-time and the build-time value, the run-time one first.
fn pick_dev_base(runtime: Option<&str>, built_with: Option<&str>) -> Option<String> {
    [runtime, built_with]
        .into_iter()
        .flatten()
        .find(|url| !url.is_empty())
        .map(str::to_string)
}

/// The flag: released, or a debug build whose variable is not exactly `0`. The run-time value
/// wins over the one the binary was built with.
fn decide(released: bool, debug: bool, runtime: Option<&str>, built_with: Option<&str>) -> bool {
    released || (debug && runtime.or(built_with) != Some("0"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_debug_build_has_sync_on_unless_the_dev_variable_is_zero() {
        assert!(
            decide(RELEASED, false, None, None),
            "a release build runs sync (released to everyone, owner's call 2026-11-22)"
        );
        // (released, debug, run-time variable, built with) → enabled
        let table = [
            (false, true, None, None, true),
            (false, true, Some("1"), None, true),
            (false, true, Some(""), None, true),
            (false, true, Some("0"), None, false),
            (false, true, None, Some("0"), false),
            (false, true, Some("1"), Some("0"), true),
            (false, true, Some("0"), Some("1"), false),
            (false, true, None, Some("1"), true),
            (false, false, Some("1"), None, false),
            (false, false, None, Some("1"), false),
            (false, false, None, None, false),
            (true, false, None, None, true),
            (true, true, Some("0"), None, true),
        ];
        for (released, debug, variable, built_with, expected) in table {
            assert_eq!(
                decide(released, debug, variable, built_with),
                expected,
                "released {released}, debug {debug}, {DEV_VARIABLE} {variable:?}, built with {built_with:?}"
            );
        }
        // This process: sync runs whatever the variable says; the developer tools only in debug.
        assert!(enabled());
        assert_eq!(dev_tools(), cfg!(debug_assertions));
    }

    #[test]
    fn the_dev_base_prefers_the_runtime_variable() {
        assert_eq!(
            pick_dev_base(Some("http://localhost:1"), Some("http://127.0.0.1:8787")),
            Some("http://localhost:1".to_string())
        );
        assert_eq!(
            pick_dev_base(None, Some("http://127.0.0.1:8787")),
            Some("http://127.0.0.1:8787".to_string())
        );
        assert_eq!(
            pick_dev_base(Some(""), Some("http://127.0.0.1:8787")),
            Some("http://127.0.0.1:8787".to_string())
        );
        assert_eq!(pick_dev_base(Some(""), None), None);
        assert_eq!(pick_dev_base(None, None), None);
    }

    /// A release build ignores both variables, whether they were set at build time or are set
    /// now (run with `MOONY_DEV_SYNC=1 MOONY_RELAY_URL=... cargo test --release`).
    #[cfg(not(debug_assertions))]
    #[test]
    fn a_release_build_ignores_the_dev_variables() {
        assert!(enabled(), "released: a release build runs sync");
        assert!(!dev_tools());
        assert_eq!(dev_relay_base(), None);
        assert_eq!(
            crate::services::sync::relay::http::default_base_url(),
            crate::services::sync::relay::http::DEFAULT_RELAY_URL
        );
    }

    #[test]
    fn the_hosted_offer_has_its_own_flag() {
        assert!(
            !decide(HOSTED_RELEASED, false, None, None),
            "a release build offers no Moony cloud sign-up until the owner switches HOSTED_RELEASED"
        );
        // A debug build offers it unless MOONY_DEV_HOSTED is exactly "0" (the rule of `decide`).
        assert!(decide(HOSTED_RELEASED, true, None, None));
        assert!(decide(HOSTED_RELEASED, true, Some("1"), None));
        assert!(!decide(HOSTED_RELEASED, true, Some("0"), None));
        assert!(!decide(HOSTED_RELEASED, true, None, Some("0")));
        if std::env::var(HOSTED_DEV_VARIABLE).is_err() && BUILT_HOSTED_WITH.is_none() {
            assert_eq!(hosted_offered(), cfg!(debug_assertions));
        }
    }

    /// A release build offers no hosted sign-up and reads no hosted variable (run with
    /// `MOONY_DEV_HOSTED=1 MOONY_HOSTED_URL=... MOONY_HOSTED_PAY_ORIGIN=... cargo test --release`).
    #[cfg(not(debug_assertions))]
    #[test]
    fn a_release_build_offers_no_hosted_sign_up() {
        assert!(!hosted_offered());
        assert_eq!(dev_hosted_base(), None);
        assert_eq!(
            crate::services::sync::relay::http::hosted_base_url(),
            crate::services::sync::relay::http::DEFAULT_RELAY_URL
        );
        assert_eq!(dev_pay_origin(), None);
        assert!(!crate::services::sync::payments::pay_page_allowed(
            "http://127.0.0.1:8789/pay"
        ));
    }

    #[test]
    fn the_pay_origin_variable_has_its_own_name() {
        assert_eq!(PAY_ORIGIN_VARIABLE, "MOONY_HOSTED_PAY_ORIGIN");
        if std::env::var(PAY_ORIGIN_VARIABLE).is_err() && BUILT_PAY_ORIGIN.is_none() {
            assert_eq!(dev_pay_origin(), None);
        }
    }
}
