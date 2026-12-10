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
