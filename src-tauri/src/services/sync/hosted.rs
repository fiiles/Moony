//! Moony cloud in the app (cloud flows part 1, `docs/specs/2026-12-11-cloud-flows-part-1-design.md`):
//! the account a profile keeps after sync goes off, and the refusals of an account that may not
//! write. Moony cloud is the stored address `relay::http::is_hosted_address` names; nothing here
//! asks the server what it is.

use rusqlite::{Connection, OptionalExtension};

use super::keys;
use super::relay::http::is_hosted_address;
use super::relay::AccountBilling;
use crate::error::Result;
use crate::models::sync::SyncAccessState;

/// The Moony cloud account number kept after sync went off on this device (design §1 D). A Local
/// `app_config` key, never synced (not in `registry::APP_CONFIG_SYNCED_KEYS`): the next setup on
/// this device offers to continue with it. `state::disable` leaves it; deleting the account forgets
/// it.
pub const KEPT_ACCOUNT_KEY: &str = "sync.hosted_account";

/// The account never had access (a new account, or one whose voucher was refused).
pub const NO_ACCESS: &str = "validation.syncHostedNoAccess";
/// The account's access ended (its server copy stays readable until the deletion date).
pub const ACCESS_ENDED: &str = "validation.syncHostedAccessEnded";
/// Access was given but the sync server does not apply it yet (the hosted service writes it there
/// within a minute).
pub const NOT_READY: &str = "validation.syncHostedNotReady";

/// The Moony cloud account this profile knows: the one stored for sync (`connected`: on or being
/// set up), else the one kept after sync went off.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KnownAccount {
    pub account: String,
    pub connected: bool,
}

/// Before sync goes off (`setup::turn_off_keeping_binding_file`): a Moony cloud account stored for
/// this profile is kept; an own server's account is not.
pub fn remember_account(conn: &Connection) -> Result<()> {
    let Some((url, account)) = keys::account(conn)? else {
        return Ok(());
    };
    if !is_hosted_address(&url) {
        return Ok(());
    }
    keep_account(conn, &account)
}

/// Keeps `account` (a Moony cloud account number) as the one this profile continues with: after
/// turning sync off, and after setup refused an account that may not write yet (so a voucher
/// reuses it instead of making another).
pub fn keep_account(conn: &Connection, account: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO app_config (key, value) VALUES (?1, ?2) \
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        rusqlite::params![KEPT_ACCOUNT_KEY, account],
    )?;
    Ok(())
}

/// The kept account number; a value that is not 16 digits reads as none.
pub fn kept_account(conn: &Connection) -> Result<Option<String>> {
    let value = conn
        .query_row(
            "SELECT value FROM app_config WHERE key = ?1",
            [KEPT_ACCOUNT_KEY],
            |r| r.get::<_, String>(0),
        )
        .optional()?;
    Ok(value.filter(|v| v.len() == 16 && v.bytes().all(|b| b.is_ascii_digit())))
}

pub fn forget_account(conn: &Connection) -> Result<()> {
    conn.execute("DELETE FROM app_config WHERE key = ?1", [KEPT_ACCOUNT_KEY])?;
    Ok(())
}

/// The stored account when it is Moony cloud's (`connected`); none when the profile uses an own
/// server; else the kept one.
pub fn known_account(conn: &Connection) -> Result<Option<KnownAccount>> {
    match keys::account(conn)? {
        Some((url, account)) if is_hosted_address(&url) => Ok(Some(KnownAccount {
            account,
            connected: true,
        })),
        Some(_) => Ok(None),
        None => Ok(kept_account(conn)?.map(|account| KnownAccount {
            account,
            connected: false,
        })),
    }
}

/// Why a Moony cloud account may not write, by its `billing`.
pub fn inactive_key(billing: Option<&AccountBilling>) -> &'static str {
    match billing.map(|b| b.state) {
        Some(SyncAccessState::None) => NO_ACCESS,
        Some(SyncAccessState::Ended) => ACCESS_ENDED,
        _ => NOT_READY,
    }
}
