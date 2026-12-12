//! Moony cloud commands (cloud flows part 1, `docs/specs/2026-12-11-cloud-flows-part-1-design.md`).
//! Thin: the rules live in `services::sync::hosted` and `services::sync::access_notice`. Every one
//! checks the sync flag first (`every_sync_command_checks_the_flag_first` in `sync.rs`); the
//! voucher commands also need the hosted flag (`feature::hosted_offered`). No command logs its
//! arguments (a voucher code is a secret until it is spent).
//!
//! Part 2 (ADR 0041): the plans, the checkout and the subscription page, desktop only, with the
//! hosted flag; Rust opens the page itself and never returns its address.

use tauri::{AppHandle, State};
use zeroize::Zeroizing;

use super::sync::{
    app_error, current_status, data_dir, forget_kit_window, forgets_pairing_on_turn_off,
    guarded_change, password_given, profile_relay, require_feature, require_feature_outside_demo,
    sync_on, verify_password, wake_engine, AppEngine,
};
use crate::db::Database;
use crate::error::{AppError, Result};
use crate::models::sync::{
    InsertCheckout, InsertVoucher, SyncAccessNotice, SyncAccount, SyncBillingInterval,
    SyncHostedAccess, SyncHostedPlans, SyncPortalFlow,
};
use crate::services::sync::relay::http::{hosted_base_url, HttpRelay};
use crate::services::sync::{access_notice, feature, hosted, payments};

/// The hosted flag is off in this build: no voucher and no Moony cloud sign-up.
const HOSTED_UNAVAILABLE: &str = "validation.syncHostedUnavailable";

fn require_hosted_offer() -> Result<()> {
    if feature::hosted_offered() {
        Ok(())
    } else {
        Err(AppError::Validation(HOSTED_UNAVAILABLE.into()))
    }
}

/// The phone never buys, manages or changes a plan (store rules; ADR 0041): refused before
/// anything runs.
fn require_desktop(on_a_phone: bool) -> Result<()> {
    if on_a_phone {
        Err(AppError::Validation(HOSTED_UNAVAILABLE.into()))
    } else {
        Ok(())
    }
}

/// Hands a checked payment or subscription page to the system browser. The address is never
/// logged or put into the error.
fn open_pay_page(app: &AppHandle, url: &str) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| AppError::Internal("Failed to open the payment page in the browser".into()))
}

/// Whether Moony cloud sells plans now, and which (`payments::hosted_plans`). Asked when a desktop
/// screen shows plans or offers buying, never in a sync round.
#[tauri::command]
pub async fn sync_hosted_plans() -> Result<SyncHostedPlans> {
    require_feature_outside_demo()?;
    require_desktop(cfg!(mobile))?;
    require_hosted_offer()?;
    let relay = HttpRelay::new(&hosted_base_url())?;
    payments::hosted_plans(&relay).await.map_err(app_error)
}

/// Opens Moony cloud's payment page for a plan in the browser (`payments::checkout_page`): on the
/// account this profile knows, or a new one kept for setup. The plan is validated before any
/// network call.
#[tauri::command]
pub async fn sync_hosted_checkout(
    app: AppHandle,
    db: State<'_, Database>,
    plan_id: String,
    interval: SyncBillingInterval,
) -> Result<()> {
    require_feature_outside_demo()?;
    let checkout = InsertCheckout { plan_id, interval };
    checkout.validate()?;
    require_desktop(cfg!(mobile))?;
    require_hosted_offer()?;
    let session = db.current_session()?;
    let base = hosted_base_url();
    let relay = HttpRelay::new(&base)?;
    let url = payments::checkout_page(
        &relay,
        &session,
        &base,
        &checkout.plan_id,
        checkout.interval,
    )
    .await
    .map_err(app_error)?;
    open_pay_page(&app, &url)
}

/// Opens Moony cloud's subscription page in the browser (`payments::portal_page`): managing the
/// subscription, or changing its plan.
#[tauri::command]
pub async fn sync_hosted_portal(
    app: AppHandle,
    db: State<'_, Database>,
    flow: SyncPortalFlow,
) -> Result<()> {
    require_feature_outside_demo()?;
    require_desktop(cfg!(mobile))?;
    require_hosted_offer()?;
    let session = db.current_session()?;
    let relay = HttpRelay::new(&hosted_base_url())?;
    let url = payments::portal_page(&relay, &session, flow)
        .await
        .map_err(app_error)?;
    open_pay_page(&app, &url)
}

/// A voucher as typed: checked before any network or database work, then trimmed.
fn voucher_of(code: String) -> Result<InsertVoucher> {
    let voucher = InsertVoucher { code };
    voucher.validate()?;
    Ok(voucher)
}

/// Whether Moony cloud's sign-up is offered in this build (`feature::hosted_offered`): the Moony
/// cloud card in the desktop setup and every voucher field.
#[tauri::command]
pub async fn sync_hosted_offered() -> Result<bool> {
    require_feature()?;
    Ok(feature::hosted_offered())
}

/// What the Moony cloud account this profile knows may do (`hosted::hosted_access`): `None`
/// without one (an own server, sync off without a kept account) or from a server without
/// `billing`. Asked when a screen shows it, never in a sync round.
#[tauri::command]
pub async fn sync_hosted_access(db: State<'_, Database>) -> Result<Option<SyncHostedAccess>> {
    require_feature()?;
    let session = db.current_session()?;
    let relay = HttpRelay::new(&hosted_base_url())?;
    hosted::hosted_access(&relay, &session)
        .await
        .map_err(app_error)
}

/// Setup's way into Moony cloud without a connection code (`hosted::hosted_setup`): the account
/// this profile knows, or with a voucher a new one. A voucher needs the hosted flag.
#[tauri::command]
pub async fn sync_hosted_setup(
    db: State<'_, Database>,
    voucher: Option<String>,
) -> Result<SyncAccount> {
    require_feature_outside_demo()?;
    let voucher = voucher.map(voucher_of).transpose()?;
    if voucher.is_some() {
        require_hosted_offer()?;
    }
    let session = db.current_session()?;
    let base = hosted_base_url();
    let relay = HttpRelay::new(&base)?;
    hosted::hosted_setup(
        &relay,
        &session,
        &base,
        voucher.as_ref().map(InsertVoucher::trimmed),
    )
    .await
    .map_err(app_error)
}

/// "Uplatnit poukaz" on the Moony cloud account this profile syncs with (`hosted::redeem`); a
/// paused engine (access had ended) tries again at once.
#[tauri::command]
pub async fn sync_redeem_voucher(
    app: AppHandle,
    db: State<'_, Database>,
    code: String,
) -> Result<SyncHostedAccess> {
    require_feature_outside_demo()?;
    require_hosted_offer()?;
    let voucher = voucher_of(code)?;
    let session = db.current_session()?;
    let relay = profile_relay(&session)?;
    let access = hosted::redeem(&relay, &session, voucher.trimmed())
        .await
        .map_err(app_error)?;
    wake_engine(&app);
    Ok(access)
}

/// Deletes the Moony cloud account and its synced data for every device, then turns sync off here
/// (`hosted::delete_account`), once the device password is checked (before any network call).
#[tauri::command]
pub async fn sync_delete_hosted_account(
    app: AppHandle,
    db: State<'_, Database>,
    password: String,
) -> Result<()> {
    let password = Zeroizing::new(password);
    require_feature()?;
    password_given(&password)?;
    verify_password(&app, password).await?;
    let session = db.current_session()?;
    let relay = profile_relay(&session)?;
    let dir = data_dir(&app)?;
    forget_kit_window();
    if forgets_pairing_on_turn_off(sync_on(&db)?) {
        super::sync_pairing::forget_pairing();
    }
    guarded_change(
        &AppEngine { app: &app, db: &db },
        hosted::delete_account(&relay, &session, &dir),
    )
    .await
}

/// Whether Moony cloud access just ended or sync runs again, once per episode on this device
/// (`access_notice::access_edge`); the shells show the system notification.
#[tauri::command]
pub async fn sync_access_notice(
    app: AppHandle,
    db: State<'_, Database>,
) -> Result<Option<SyncAccessNotice>> {
    require_feature()?;
    let status = current_status(&app, &db)?;
    let now = chrono::Utc::now().timestamp();
    let kind = db.with_conn(|conn| access_notice::access_edge(conn, &status, now))?;
    Ok(kind.map(|kind| SyncAccessNotice { kind }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_phone_is_refused_before_anything_runs() {
        match require_desktop(true).expect_err("phone") {
            AppError::Validation(key) => assert_eq!(key, HOSTED_UNAVAILABLE),
            other => panic!("{other:?}"),
        }
        assert!(require_desktop(false).is_ok());
    }
}
