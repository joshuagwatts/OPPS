/** Minimal Proton/LAN helpers for OPPS (phone Pip compatibility). */

export async function withLanBypass(fn) {
  return fn();
}

export function vpnSystemActive() {
  return false;
}

export async function openProtonVpn() {
  return { ok: false, error: "VPN not wired in OPPS" };
}
