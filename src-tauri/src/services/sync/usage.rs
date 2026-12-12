//! The sync server's part of the storage card (`docs/specs/2026-12-10-storage-overview-design.md`
//! §2; the wire: `docs/specs/2026-12-10-sync-server-1-1-design.md` §2.1). Asked when the card is
//! shown (`sync_server_usage`), never in a sync round: the rounds do not read
//! `GET /v1/accounts/me`, and a number one card shows is not worth a request per round on every
//! device (ADR 0039).

use super::error::SyncResult;
use super::keys::VaultAuth;
use super::relay::{AccountUsage, Relay, VaultUsage};
use crate::models::sync::{SyncLimitScope, SyncServerUsage};

/// The limit the card shows and what counts against it (storage spec §2): the person's own limit
/// (`quotaBytes`, against everything the person stores, `usedBytes`), else the server's limit per
/// profile (`attachmentQuotaBytes`, against this profile's documents and photos), else no limit
/// (what the person stores, without a bar). `None` when the server reported nothing usable.
pub fn server_usage(
    account: Option<AccountUsage>,
    vault: Option<VaultUsage>,
) -> Option<SyncServerUsage> {
    match (account, vault) {
        (
            Some(AccountUsage {
                used_bytes,
                quota_bytes: Some(limit),
                ..
            }),
            _,
        ) => Some(SyncServerUsage {
            used_bytes,
            limit_bytes: Some(limit),
            limit_scope: SyncLimitScope::Person,
        }),
        (
            _,
            Some(VaultUsage {
                attachment_bytes,
                attachment_quota_bytes: Some(limit),
            }),
        ) => Some(SyncServerUsage {
            used_bytes: attachment_bytes,
            limit_bytes: Some(limit),
            limit_scope: SyncLimitScope::ProfileAttachments,
        }),
        (Some(AccountUsage { used_bytes, .. }), _) => Some(SyncServerUsage {
            used_bytes,
            limit_bytes: None,
            limit_scope: SyncLimitScope::Person,
        }),
        (None, _) => None,
    }
}

/// Asks the sync server at `relay` what this person and profile store (`account` is the account
/// number, `vault` this profile's credentials). A server without the `usage` feature (older than
/// 1.1) is asked nothing more and answers `None`: the card shows this device's part only.
pub async fn fetch_server_usage<R: Relay>(
    relay: &R,
    account: &str,
    vault: &VaultAuth,
) -> SyncResult<Option<SyncServerUsage>> {
    if !relay.server_info().await?.usage {
        return Ok(None);
    }
    let account = relay.account_status(account).await?.usage;
    let vault = relay.vault_info(vault).await?.usage;
    Ok(server_usage(account, vault))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::sync::relay::fake::{FakeRelay, Route};
    use crate::services::sync::relay::{ServerInfo, ServerMode};
    use uuid::Uuid;
    use zeroize::Zeroizing;

    const VAULT_ID: &str = "AAECAwQFBgcICQoLDA0ODw";
    const TOKEN: &str = "dG9rZW4tdG9rZW4tdG9rZW4tdG9rZW4tdG9rZW4tdG9";

    fn auth() -> VaultAuth {
        VaultAuth {
            vault_id: VAULT_ID.into(),
            token: Zeroizing::new(TOKEN.into()),
        }
    }

    fn account(used: u64, quota: Option<u64>) -> AccountUsage {
        AccountUsage {
            used_bytes: used,
            attachment_bytes: used,
            data_bytes: 0,
            quota_bytes: quota,
        }
    }

    fn vault(attachments: u64, quota: Option<u64>) -> VaultUsage {
        VaultUsage {
            attachment_bytes: attachments,
            attachment_quota_bytes: quota,
        }
    }

    #[test]
    fn the_persons_own_limit_counts_everything_they_store() {
        assert_eq!(
            server_usage(Some(account(250, Some(300))), Some(vault(40, None))),
            Some(SyncServerUsage {
                used_bytes: 250,
                limit_bytes: Some(300),
                limit_scope: SyncLimitScope::Person,
            })
        );
    }

    #[test]
    fn the_servers_limit_per_profile_counts_this_profiles_attachments() {
        assert_eq!(
            server_usage(Some(account(900, None)), Some(vault(40, Some(1_000)))),
            Some(SyncServerUsage {
                used_bytes: 40,
                limit_bytes: Some(1_000),
                limit_scope: SyncLimitScope::ProfileAttachments,
            })
        );
        // An answer without the account's part still has the profile's.
        assert_eq!(
            server_usage(None, Some(vault(40, Some(1_000)))).map(|u| u.used_bytes),
            Some(40)
        );
    }

    #[test]
    fn without_any_limit_the_card_shows_what_is_stored() {
        assert_eq!(
            server_usage(Some(account(900, None)), Some(vault(40, None))),
            Some(SyncServerUsage {
                used_bytes: 900,
                limit_bytes: None,
                limit_scope: SyncLimitScope::Person,
            })
        );
    }

    #[test]
    fn nothing_reported_is_no_server_part() {
        assert_eq!(server_usage(None, None), None);
        assert_eq!(server_usage(None, Some(vault(40, None))), None);
    }

    fn server(usage: bool) -> ServerInfo {
        ServerInfo {
            version: "1.1.0".into(),
            protocol: 3,
            mode: ServerMode::SelfHosted,
            blobs: true,
            kit: true,
            usage,
            checkout: false,
        }
    }

    #[tokio::test]
    async fn a_server_without_the_feature_is_asked_one_question() {
        let relay = FakeRelay::new();
        relay.set_server_info(Some(server(false)));
        let person = relay.add_person();
        relay.create_vault(&person, &auth()).await.expect("vault");
        let before = relay.calls().len();
        assert_eq!(
            fetch_server_usage(&relay, &person, &auth())
                .await
                .expect("usage"),
            None
        );
        assert_eq!(relay.calls()[before..], [Route::ServerInfo]);
    }

    #[tokio::test]
    async fn an_own_server_reports_this_profiles_attachments_against_its_limit() {
        let relay = FakeRelay::new();
        relay.set_server_info(Some(server(true)));
        relay.set_blob_quota(1_000_000);
        let person = relay.add_person();
        relay.create_vault(&person, &auth()).await.expect("vault");
        let body: crate::services::sync::relay::BlobBody =
            Box::new(std::iter::once(Ok(vec![7u8; 100])));
        relay
            .put_blob(&auth(), Uuid::from_u128(1), 100, body)
            .await
            .expect("blob");
        assert_eq!(
            fetch_server_usage(&relay, &person, &auth())
                .await
                .expect("usage"),
            Some(SyncServerUsage {
                used_bytes: 100,
                limit_bytes: Some(1_000_000),
                limit_scope: SyncLimitScope::ProfileAttachments,
            })
        );
    }

    #[tokio::test]
    async fn a_person_with_a_limit_of_their_own_is_measured_against_it() {
        let relay = FakeRelay::new();
        relay.set_server_info(Some(server(true)));
        let person = relay.add_person();
        relay.create_vault(&person, &auth()).await.expect("vault");
        relay.set_person_quota(&person, Some(1_073_741_824));
        let usage = fetch_server_usage(&relay, &person, &auth())
            .await
            .expect("usage")
            .expect("reported");
        assert_eq!(usage.limit_bytes, Some(1_073_741_824));
        assert_eq!(usage.limit_scope, SyncLimitScope::Person);
    }
}
