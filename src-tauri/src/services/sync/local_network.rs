//! Which sync server addresses sit on the person's local network.
//!
//! Android 17 lets an app that targets it reach local-network addresses only with the
//! `ACCESS_LOCAL_NETWORK` runtime permission; without it a TCP connection just times out. The
//! phone therefore asks for the permission before it first talks to a server at home
//! (`commands::sync::ensure_local_network`), the way iOS shows its own Local Network prompt at
//! the first connection. A server on the public internet needs no permission and gets no prompt.

use std::net::IpAddr;

use reqwest::Url;

/// Whether `ip` is an address of a local network: a private or link-local range, the shared
/// range of carrier NAT and overlay networks (100.64.0.0/10), multicast or broadcast; for IPv6 a
/// unique local, link-local or multicast address, or one of those IPv4 addresses mapped. Loopback
/// is this device itself, not the network, and a public address is neither.
pub fn is_local_network_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            v4.is_private()
                || v4.is_link_local()
                || v4.is_multicast()
                || v4.is_broadcast()
                || (a == 100 && (64..=127).contains(&b))
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_local_network_ip(IpAddr::V4(v4));
            }
            let first = v6.segments()[0];
            (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80 || v6.is_multicast()
        }
    }
}

/// What a host's own text says about the local network, before any lookup: an IP literal is on
/// it or not (`is_local_network_ip`), a `.local` name always is (mDNS, a trailing dot and capitals
/// allowed), and any other name is `None`: where it points decides, so the caller resolves it.
pub fn host_locality(host: &str) -> Option<bool> {
    if let Ok(ip) = host.parse::<IpAddr>() {
        return Some(is_local_network_ip(ip));
    }
    let name = host.trim_end_matches('.').to_ascii_lowercase();
    if name == "local" || name.ends_with(".local") {
        return Some(true);
    }
    None
}

/// Whether the person typed the host of `address` out in full. A URL parser reads the half-typed
/// `192.168.1` as the complete address `192.168.0.1`, and the server check runs while the person
/// is still typing: the system's prompt must not come up for an address they did not type.
/// `input` is the text as typed, `address` its normalized form.
pub fn host_typed_in_full(input: &str, address: &str) -> bool {
    host_and_port(address).is_some_and(|(host, _)| {
        input
            .to_ascii_lowercase()
            .contains(&host.to_ascii_lowercase())
    })
}

/// The host and port a server address connects to (the scheme's port when none is given), for
/// resolving it; `None` when the address does not parse or has no host.
pub fn host_and_port(address: &str) -> Option<(String, u16)> {
    let url = Url::parse(address).ok()?;
    let port = url.port_or_known_default()?;
    // An IPv6 literal comes in brackets, which a resolver does not take
    let host = url.host_str()?.trim_matches(['[', ']']);
    Some((host.to_string(), port))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local(ip: &str) -> bool {
        is_local_network_ip(ip.parse().expect("ip"))
    }

    #[test]
    fn home_and_overlay_addresses_are_local() {
        for ip in [
            "10.0.2.2",
            "172.16.0.1",
            "172.31.255.254",
            "192.168.1.2",
            "169.254.10.20",
            "100.64.0.1",
            "100.127.255.254",
            "224.0.0.251",
            "255.255.255.255",
            "fd12:3456:789a::1",
            "fc00::1",
            "fe80::1",
            "ff02::fb",
            "::ffff:192.168.1.2",
        ] {
            assert!(local(ip), "{ip}");
        }
    }

    #[test]
    fn public_addresses_and_this_device_are_not() {
        for ip in [
            "8.8.8.8",
            "172.15.255.255",
            "172.32.0.1",
            "192.169.0.1",
            "100.63.255.255",
            "100.128.0.1",
            "127.0.0.1",
            "::1",
            "2a00:1450:4014:80e::200e",
            "::ffff:8.8.8.8",
        ] {
            assert!(!local(ip), "{ip}");
        }
    }

    #[test]
    fn a_host_says_whether_it_is_local_or_must_be_resolved() {
        assert_eq!(host_locality("192.168.1.2"), Some(true));
        assert_eq!(host_locality("fd12::1"), Some(true));
        assert_eq!(host_locality("8.8.8.8"), Some(false));
        assert_eq!(host_locality("127.0.0.1"), Some(false));
        for name in ["nas.local", "NAS.Local", "nas.local.", "local"] {
            assert_eq!(host_locality(name), Some(true), "{name}");
        }
        for name in [
            "sync.example.com",
            "nas",
            "nas.localdomain",
            "notlocal",
            "my-local",
        ] {
            assert_eq!(host_locality(name), None, "{name}");
        }
    }

    #[test]
    fn a_half_typed_address_is_not_typed_in_full() {
        // The parser fills in the missing octets; the person typed neither address
        assert!(!host_typed_in_full("192.168.1", "http://192.168.0.1"));
        assert!(!host_typed_in_full("http://10.1", "http://10.0.0.1"));
        assert!(host_typed_in_full(
            "192.168.1.2:8787",
            "http://192.168.1.2:8787"
        ));
        assert!(host_typed_in_full(
            " HTTP://NAS.local/ ",
            "http://nas.local"
        ));
        assert!(host_typed_in_full(
            "http://[FD12::1]:8787",
            "http://[fd12::1]:8787"
        ));
        assert!(!host_typed_in_full("anything", "not an address"));
    }

    #[test]
    fn the_host_and_port_of_an_address() {
        assert_eq!(
            host_and_port("http://192.168.1.2:8787"),
            Some(("192.168.1.2".to_string(), 8787))
        );
        assert_eq!(
            host_and_port("https://sync.example.com/base/"),
            Some(("sync.example.com".to_string(), 443))
        );
        assert_eq!(
            host_and_port("http://[fd12::1]"),
            Some(("fd12::1".to_string(), 80))
        );
        assert_eq!(host_and_port("not an address"), None);
    }
}
