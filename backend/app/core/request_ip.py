"""Client IP and host behind proxies (Step 15a, plan A6/A7).

``X-Forwarded-For`` and ``X-Forwarded-Host`` are only believed when the
direct peer is a configured trusted proxy (``TRUSTED_PROXY_IPS``). Otherwise
any client could claim an allow-listed IP or dodge per-IP rate limits by
sending the header itself.
"""

import ipaddress
from functools import lru_cache

from fastapi import Request

from app.core.config import get_settings

IPNetwork = ipaddress.IPv4Network | ipaddress.IPv6Network


@lru_cache(maxsize=32)
def _networks(entries: tuple[str, ...]) -> tuple[IPNetwork, ...]:
    return tuple(ipaddress.ip_network(e, strict=False) for e in entries)


def ip_in(ip: str | None, entries: list[str] | tuple[str, ...]) -> bool:
    """True if ``ip`` falls inside any IP/CIDR entry. Bad input is False."""
    if not ip:
        return False
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return any(addr in net for net in _networks(tuple(entries)))


def _trusted(ip: str | None) -> bool:
    return ip_in(ip, get_settings().TRUSTED_PROXY_IPS)


def client_ip(request: Request) -> str | None:
    """The real client IP: walk X-Forwarded-For from the right, skipping
    trusted proxies, but only when the direct peer itself is trusted."""
    peer = request.client.host if request.client else None
    forwarded = request.headers.get("x-forwarded-for")
    if not forwarded or not _trusted(peer):
        return peer
    hops = [h.strip() for h in forwarded.split(",") if h.strip()]
    for hop in reversed(hops):
        if not _trusted(hop):
            return hop
    return hops[0] if hops else peer


def request_host(request: Request) -> str:
    """Host name the client asked for (no port), honouring X-Forwarded-Host
    only from a trusted proxy."""
    peer = request.client.host if request.client else None
    host = request.headers.get("host", "")
    forwarded = request.headers.get("x-forwarded-host")
    if forwarded and _trusted(peer):
        host = forwarded.split(",")[0].strip()
    if host.startswith("["):  # [IPv6]:port
        return host.split("]")[0].lstrip("[").lower()
    return host.rsplit(":", 1)[0].lower() if ":" in host else host.lower()
