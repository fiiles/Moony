//! Tests of how `HttpRelay` reads the sync server's usage (sync server 1.1 §2.1): the `usage`
//! feature, the `usage` of `GET /v1/accounts/me` and the attachment fields of `GET /v1/vaults/:id`.

use super::tests::{json_answer, serve_once};
use super::*;
use serde_json::json;

const ACCOUNT: &str = "1234567890123456";

fn relay(base: &str) -> HttpRelay {
    HttpRelay::new(base).expect("relay")
}

fn account_usage(used: u64, attachment: u64, data: u64, quota: Option<u64>) -> AccountUsage {
    AccountUsage {
        used_bytes: used,
        attachment_bytes: attachment,
        data_bytes: data,
        quota_bytes: quota,
    }
}

#[tokio::test]
async fn server_info_reads_the_usage_feature() {
    for (features, usage) in [
        (r#","features":["blobs","kit","usage"]"#, true),
        (r#","features":["usage"]"#, true),
        (r#","features":["blobs","kit"]"#, false),
        (r#","features":"usage""#, false),
        ("", false),
    ] {
        let (base, server) = serve_once(json_answer(
            "200 OK",
            &format!(
                r#"{{"name":"moony-sync","version":"1.1.0","protocol":3,"mode":"self_hosted"{features}}}"#
            ),
        ));
        let info = relay(&base).server_info().await.expect("info");
        assert_eq!(info.usage, usage, "{features}");
        server.join().expect("server");
    }
}

#[tokio::test]
async fn account_status_reads_the_usage_and_ignores_a_broken_one() {
    let cases = [
        (
            r#","usage":{"usedBytes":150,"attachmentBytes":100,"dataBytes":50,"quotaBytes":1073741824}"#,
            Some(account_usage(150, 100, 50, Some(1_073_741_824))),
        ),
        (
            r#","usage":{"usedBytes":150,"attachmentBytes":100,"dataBytes":50,"quotaBytes":null}"#,
            Some(account_usage(150, 100, 50, None)),
        ),
        ("", None),
        // The sum does not hold: an answer outside the contract shows no server part.
        (
            r#","usage":{"usedBytes":151,"attachmentBytes":100,"dataBytes":50,"quotaBytes":null}"#,
            None,
        ),
        (
            r#","usage":{"usedBytes":-1,"attachmentBytes":0,"dataBytes":0,"quotaBytes":null}"#,
            None,
        ),
        (
            r#","usage":{"usedBytes":0,"attachmentBytes":0,"dataBytes":0,"quotaBytes":"300 MB"}"#,
            None,
        ),
        (r#","usage":"lots""#, None),
    ];
    for (usage, expected) in cases {
        let (base, server) = serve_once(json_answer(
            "200 OK",
            &format!(r#"{{"active":true,"vaults":1{usage}}}"#),
        ));
        let status = relay(&base)
            .account_status(ACCOUNT)
            .await
            .expect("an account status whatever its usage says");
        assert_eq!(status.usage, expected, "{usage}");
        assert!(status.active);
        assert_eq!(status.vaults, 1);
        server.join().expect("server");
    }
}

#[test]
fn a_missing_quota_is_no_limit_of_the_persons_own() {
    let usage = json!({"usedBytes": 7, "attachmentBytes": 7, "dataBytes": 0});
    assert_eq!(
        read_account_usage(Some(&usage)),
        Some(account_usage(7, 7, 0, None))
    );
    assert_eq!(read_account_usage(None), None);
}

#[test]
fn the_vault_fields_need_a_size_and_take_a_missing_limit() {
    assert_eq!(
        read_vault_usage(Some(&json!(4096)), Some(&json!(10_737_418_240_u64))),
        Some(VaultUsage {
            attachment_bytes: 4096,
            attachment_quota_bytes: Some(10_737_418_240),
        })
    );
    assert_eq!(
        read_vault_usage(Some(&json!(4096)), None),
        Some(VaultUsage {
            attachment_bytes: 4096,
            attachment_quota_bytes: None,
        })
    );
    assert_eq!(read_vault_usage(None, Some(&json!(1))), None);
    assert_eq!(read_vault_usage(Some(&json!(-5)), None), None);
    assert_eq!(read_vault_usage(Some(&json!(1.5)), None), None);
    assert_eq!(
        read_vault_usage(Some(&json!(4096)), Some(&json!("10 GB"))),
        None
    );
}
