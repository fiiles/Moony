//! Moony cloud's plans and payments in the app (cloud flows part 2,
//! `docs/specs/2026-12-12-cloud-flows-part-2-design.md`, ADR 0041). The app opens a payment or
//! subscription page only through `pay_page_allowed`; Task 5 adds the plans, the checkout and the
//! portal.

use reqwest::Url;

use super::feature;

/// The payment provider's registrable domain: a payment or subscription page is opened only on it
/// or a subdomain of it (design §2.5). The one place the app names the provider.
pub const PAY_HOSTS: &[&str] = &["stripe.com"];

/// Whether `url` may be opened as a payment or subscription page: `https`, the default port, no
/// user info, and a host in `PAY_HOSTS` (or a subdomain); in a debug build also exactly the origin
/// of `MOONY_HOSTED_PAY_ORIGIN`. Parsed, never prefix-matched.
pub fn pay_page_allowed(url: &str) -> bool {
    allowed_with(url, feature::dev_pay_origin().as_deref())
}

fn allowed_with(url: &str, dev_origin: Option<&str>) -> bool {
    let Ok(parsed) = Url::parse(url) else {
        return false;
    };
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    if let Some(dev) = dev_origin.and_then(|origin| Url::parse(origin).ok()) {
        if parsed.origin() == dev.origin() {
            return true;
        }
    }
    let on_provider = parsed.host_str().is_some_and(|host| {
        PAY_HOSTS
            .iter()
            .any(|allowed| host == *allowed || host.ends_with(&format!(".{allowed}")))
    });
    parsed.scheme() == "https" && parsed.port().is_none() && on_provider
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(host_prefix: &str, rest: &str) -> String {
        format!("https://{host_prefix}{}{rest}", PAY_HOSTS[0])
    }

    #[test]
    fn a_payment_page_is_https_on_the_providers_domain_only() {
        for allowed in [
            at("checkout.", "/c/pay/cs_test_a1"),
            at("billing.", "/p/session/x"),
            at("", "/x"),
            at("CHECKOUT.", "/x"),
        ] {
            assert!(allowed_with(&allowed, None), "{allowed}");
        }
        let refused = [
            format!("http://checkout.{}/x", PAY_HOSTS[0]),
            format!("https://checkout.{}:8443/x", PAY_HOSTS[0]),
            format!("https://user@checkout.{}/x", PAY_HOSTS[0]),
            format!("https://user:pw@checkout.{}/x", PAY_HOSTS[0]),
            format!("https://{}.evil.example/x", PAY_HOSTS[0]),
            format!("https://checkout.{}.evil.example/x", PAY_HOSTS[0]),
            format!("https://evil{}/x", PAY_HOSTS[0]),
            format!("https://checkout.{}./x", PAY_HOSTS[0]),
            "https://127.0.0.1/x".to_string(),
            "https://[::1]/x".to_string(),
            "javascript:alert(1)".to_string(),
            "file:///etc/passwd".to_string(),
            "moony://open".to_string(),
            "not a url".to_string(),
            String::new(),
        ];
        for url in refused {
            assert!(!allowed_with(&url, None), "{url}");
        }
    }

    #[test]
    fn a_debug_origin_admits_exactly_that_origin() {
        let dev = Some("http://127.0.0.1:8789");
        assert!(allowed_with("http://127.0.0.1:8789/pay/x", dev));
        assert!(!allowed_with("http://127.0.0.1:8790/pay/x", dev));
        assert!(!allowed_with("http://localhost:8789/pay/x", dev));
        assert!(!allowed_with("http://user@127.0.0.1:8789/pay/x", dev));
        assert!(!allowed_with(
            "http://127.0.0.1:8789/pay/x",
            Some("not a url")
        ));
        assert!(!allowed_with("http://127.0.0.1:8789/pay/x", None));
        // The provider's pages stay allowed beside it.
        assert!(allowed_with(&at("checkout.", "/x"), dev));
    }
}
