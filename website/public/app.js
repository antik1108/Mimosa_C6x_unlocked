/* Mimosa C6x PtP Setup Portal — client-side planner and diagnostics UI. */
"use strict";

const APP_VERSION = "1.1.0";
const STORAGE_KEY = "mimosa-c6x-portal-plan-v1";
const API_BASE = new URL("./", window.location.href);
const MAC_RE = /^(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/;
let backendMode = "local"; // "local" (server.py), "router-cgi" (OpenWrt uhttpd), or "none"

const FIELD_IDS = [
  "siteName",
  "deployRole",
  "routerType",
  "routerIp",
  "lanCidr",
  "dhcpStart",
  "dhcpEnd",
  "senderIp",
  "senderMac",
  "receiverIp",
  "receiverMac",
  "workstationIp",
  "workstationMac",
  "ssid",
  "country",
  "channelWidth",
  "channel",
  "frequency",
  "txPower",
  "antennaGain",
  "wgRouterIp",
  "wgClientIp",
  "wgPort",
  "wgEndpoint",
];

/*
 * Defaults use RFC 5737 documentation addresses (192.0.2.0/24, 198.51.100.0/24,
 * 203.0.113.0/24) as placeholders. They are NOT private/live device values;
 * replace them with your own RFC 1918 subnets in the wizard. No real MAC
 * addresses are shipped in this repository.
 */
const DEFAULT_STATE = {
  siteName: "Example-PtP-Link",
  deployRole: "full",
  routerType: "openwrt",
  routerIp: "192.0.2.1",
  lanCidr: "192.0.2.0/24",
  dhcpStart: "192.0.2.100",
  dhcpEnd: "192.0.2.239",
  senderIp: "192.0.2.240",
  senderMac: "",
  receiverIp: "192.0.2.241",
  receiverMac: "",
  workstationIp: "192.0.2.250",
  workstationMac: "",
  ssid: "Example-PtP-Link",
  country: "IN",
  channelWidth: "20",
  channel: "104",
  frequency: "5520",
  txPower: "-10",
  antennaGain: "8",
  wgEnabled: true,
  wgRouterIp: "198.51.100.1",
  wgClientIp: "198.51.100.2",
  wgPort: "51820",
  wgEndpoint: "198.51.100.1:51820",
};

const GENERIC_STATE = {
  ...DEFAULT_STATE,
  siteName: "My-PtP-Link",
  routerType: "generic",
  routerIp: "203.0.113.1",
  lanCidr: "203.0.113.0/24",
  dhcpStart: "203.0.113.100",
  dhcpEnd: "203.0.113.239",
  senderIp: "203.0.113.240",
  senderMac: "",
  receiverIp: "203.0.113.241",
  receiverMac: "",
  workstationIp: "203.0.113.250",
  workstationMac: "",
  ssid: "My-PtP-Link",
  country: "IN",
  channelWidth: "20",
  channel: "104",
  frequency: "5520",
  txPower: "-10",
  antennaGain: "8",
  wgEnabled: true,
  wgRouterIp: "198.51.100.1",
  wgClientIp: "198.51.100.2",
  wgPort: "51820",
  wgEndpoint: "203.0.113.1:51820",
};

let currentState = { ...DEFAULT_STATE };
let backendOnline = false;
let currentMarkdown = "";
let currentJson = "";
let toastTimer = null;

const $ = (id) => document.getElementById(id);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function clampText(value, max = 160) {
  const text = String(value ?? "").trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function escapeCell(value) {
  return String(value ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ")
    .trim();
}

function mdTable(headers, rows) {
  const out = [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
  ];
  for (const row of rows) {
    out.push(`| ${row.map(escapeCell).join(" | ")} |`);
  }
  return out.join("\n");
}

function mdCode(code, lang = "") {
  const longest = (code.match(/`+/g) || []).reduce((max, match) => Math.max(max, match.length), 0);
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${code}\n${fence}`;
}

function showToast(message) {
  const toast = $("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("show"), 2800);
}

async function copyToClipboard(text, label) {
  if (!text) {
    showToast("Nothing to copy.");
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    showToast(`${label} copied to clipboard.`);
    return;
  } catch {
    // Fall through to legacy copy fallback when clipboard API is unavailable.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.className = "clipboard-fallback";
    area.setAttribute("readonly", "");
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    showToast(ok ? `${label} copied to clipboard.` : "Copy failed; select the text manually.");
  } catch {
    showToast("Copy failed; select the text manually.");
  }
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function slugify(value) {
  const slug = String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "mimosa-c6x-ptp";
}

/* ------------------------------------------------------------------ */
/* IPv4/CIDR helpers and validation                                    */
/* ------------------------------------------------------------------ */

function parseIPv4(value) {
  const text = String(value ?? "").trim();
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith("0")) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    result = result * 256 + octet;
  }
  return result >>> 0;
}

function formatIPv4(value) {
  const n = value >>> 0;
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
}

function parseCidr(value) {
  const text = String(value ?? "").trim();
  const match = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(text);
  if (!match) return null;
  const base = parseIPv4(match[1]);
  const prefix = Number(match[2]);
  if (base === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const network = (base & mask) >>> 0;
  const broadcast = prefix === 0 ? 0xffffffff : (network | (~mask >>> 0)) >>> 0;
  return { base, prefix, mask, network, broadcast };
}

function inSubnet(ipInt, cidr) {
  return ((ipInt & cidr.mask) >>> 0) === cidr.network;
}

function parseIntStrict(value) {
  const text = String(value ?? "").trim();
  if (!/^-?\d+$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseNumberStrict(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseEndpoint(value) {
  const text = String(value ?? "").trim();
  const match = /^(\[[0-9A-Fa-f:]+\]|[A-Za-z0-9.-]+):(\d{1,5})$/.exec(text);
  if (!match) return null;
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const host = match[1].replace(/^\[|\]$/g, "");
  if (!host || host.startsWith("-") || host.includes("..")) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) && parseIPv4(host) === null) return null;
  if (!/^[A-Za-z0-9.-]+$/.test(host)) return null;
  return { host, port };
}

function validateState(state) {
  const issues = [];
  const add = (level, text) => issues.push({ level, text });

  const site = state.siteName.trim();
  if (!site) add("warn", "Site name is empty; the generated plan will use a fallback title.");
  if (site.length > 64) add("error", "Site name must be 64 characters or fewer.");

  const cidr = parseCidr(state.lanCidr);
  if (!cidr) add("error", "LAN subnet must be IPv4 CIDR notation, for example 192.0.2.0/24.");

  const ipFields = [
    ["routerIp", "Router LAN IP"],
    ["dhcpStart", "DHCP pool start"],
    ["dhcpEnd", "DHCP pool end"],
    ["senderIp", "Sender C6x IP"],
    ["receiverIp", "Receiver C6x IP"],
    ["workstationIp", "Workstation IP"],
  ];
  const parsedIps = {};

  for (const [key, label] of ipFields) {
    const value = state[key].trim();
    if (!value) {
      add("error", `${label} is required.`);
      continue;
    }
    const parsed = parseIPv4(value);
    if (parsed === null) {
      add("error", `${label} must be a valid IPv4 address.`);
      continue;
    }
    parsedIps[key] = parsed;
    if (cidr) {
      if (!inSubnet(parsed, cidr)) {
        add("error", `${label} (${value}) is outside the LAN subnet ${state.lanCidr.trim()}.`);
      } else if (cidr.prefix < 31 && (parsed === cidr.network || parsed === cidr.broadcast)) {
        add("error", `${label} cannot be the network or broadcast address of ${state.lanCidr.trim()}.`);
      }
    }
  }

  const uniqueFields = [
    ["routerIp", "Router LAN IP"],
    ["senderIp", "Sender C6x IP"],
    ["receiverIp", "Receiver C6x IP"],
    ["workstationIp", "Workstation IP"],
  ];
  for (let i = 0; i < uniqueFields.length; i += 1) {
    for (let j = i + 1; j < uniqueFields.length; j += 1) {
      const [keyA, labelA] = uniqueFields[i];
      const [keyB, labelB] = uniqueFields[j];
      if (parsedIps[keyA] !== undefined && parsedIps[keyA] === parsedIps[keyB]) {
        add("error", `${labelA} and ${labelB} both use ${state[keyA].trim()}; each device needs its own IP.`);
      }
    }
  }

  if (parsedIps.dhcpStart !== undefined && parsedIps.dhcpEnd !== undefined) {
    if (parsedIps.dhcpStart > parsedIps.dhcpEnd) {
      add("error", "DHCP pool start must be lower than or equal to the pool end.");
    } else {
      const poolStart = parsedIps.dhcpStart;
      const poolEnd = parsedIps.dhcpEnd;
      if (parsedIps.routerIp !== undefined && parsedIps.routerIp >= poolStart && parsedIps.routerIp <= poolEnd) {
        add("error", "Router LAN IP must be outside the DHCP pool.");
      }
      for (const [key, label] of [
        ["senderIp", "Sender C6x IP"],
        ["receiverIp", "Receiver C6x IP"],
        ["workstationIp", "Workstation IP"],
      ]) {
        if (parsedIps[key] !== undefined && parsedIps[key] >= poolStart && parsedIps[key] <= poolEnd) {
          add("warn", `${label} is inside the DHCP pool; move statics outside the pool (reservations help, but outside is cleaner).`);
        }
      }
      const poolSize = poolEnd - poolStart + 1;
      if (poolSize < 10) {
        add("warn", `DHCP pool contains only ${poolSize} address(es); confirm that is enough for your clients.`);
      }
    }
  }

  for (const [key, label] of [
    ["senderMac", "Sender MAC"],
    ["receiverMac", "Receiver MAC"],
    ["workstationMac", "Workstation MAC"],
  ]) {
    const value = state[key].trim();
    if (value && !MAC_RE.test(value)) {
      add("error", `${label} must look like AA:BB:CC:DD:EE:FF or be left blank.`);
    }
  }

  const ssid = state.ssid.trim();
  if (!ssid) add("error", "PtP SSID is required.");
  else if (ssid.length > 32) add("error", "PtP SSID must be 32 characters or fewer.");

  if (!/^[A-Za-z]{2}$/.test(state.country.trim())) {
    add("error", "Country must be a two-letter ISO 3166-1 code such as IN.");
  }

  if (!["20", "40", "80"].includes(state.channelWidth)) {
    add("error", "Channel width must be 20, 40, or 80 MHz.");
  }

  const channel = parseIntStrict(state.channel);
  if (channel === null || channel <= 0) {
    add("error", "Primary channel must be a positive whole number.");
  } else if (channel > 233) {
    add("warn", "Primary channel is unusually high; verify it against your device's channel plan.");
  }

  const frequency = parseIntStrict(state.frequency);
  if (frequency === null || frequency <= 0) {
    add("error", "Center frequency must be a positive whole number in MHz.");
  } else if (frequency < 2400 || frequency > 7125) {
    add("warn", "Center frequency is outside the common 2.4/5/6 GHz bands; confirm regulatory support on both radios.");
  }

  const txPower = parseNumberStrict(state.txPower);
  if (txPower === null) {
    add("error", "TX power must be a number in dBm conducted.");
  } else if (txPower > 30) {
    add("error", "TX power above 30 dBm conducted is not a safe bench setting.");
  } else if (txPower > -10) {
    add("warn", "TX power is above the verified -10 dBm bench baseline; confirm antennas, separation, and local EIRP limits.");
  }

  const gain = parseNumberStrict(state.antennaGain);
  if (gain === null || gain < 0) {
    add("warn", "Antenna gain is not a valid non-negative number; it is informational only.");
  }

  if (state.wgEnabled) {
    const wgRouter = parseIPv4(state.wgRouterIp);
    const wgClient = parseIPv4(state.wgClientIp);
    if (wgRouter === null) add("error", "Router WireGuard IP must be a valid IPv4 address.");
    if (wgClient === null) add("error", "Client WireGuard IP must be a valid IPv4 address.");
    if (wgRouter !== null && wgClient !== null) {
      if (wgRouter === wgClient) {
        add("error", "Router and client WireGuard IPs must differ.");
      } else if ((wgRouter >>> 8) !== (wgClient >>> 8)) {
        add("warn", "WireGuard IPs are not in the same /24; the generated templates assume a /24 overlay.");
      }
    }
    const wgPort = parseIntStrict(state.wgPort);
    if (wgPort === null || wgPort < 1 || wgPort > 65535) {
      add("error", "WireGuard UDP port must be between 1 and 65535.");
    }
    const endpoint = parseEndpoint(state.wgEndpoint);
    if (!endpoint) {
      add("error", "WireGuard endpoint must be host:port, for example 192.0.2.1:51820.");
    } else {
      if (endpoint.port !== wgPort) {
        add("warn", "WireGuard endpoint port differs from the configured UDP listen port.");
      }
      if (parsedIps.routerIp !== undefined && endpoint.host !== state.routerIp.trim()) {
        add("warn", "WireGuard endpoint host differs from the router LAN IP; ensure it is reachable from the client.");
      }
    }
  }

  const errorCount = issues.filter((issue) => issue.level === "error").length;
  const warnCount = issues.filter((issue) => issue.level === "warn").length;
  if (errorCount === 0) {
    const message = warnCount
      ? `No blocking issues. Review ${warnCount} warning${warnCount === 1 ? "" : "s"} before applying.`
      : "Plan is consistent: all addresses are inside the LAN subnet, unique, and statics are outside the DHCP pool.";
    issues.unshift({ level: "ok", text: message });
  }
  return issues;
}

function renderValidation(issues) {
  const list = $("validationList");
  if (!list) return;
  list.replaceChildren();
  for (const issue of issues) {
    const item = document.createElement("li");
    item.className = issue.level;
    item.textContent = issue.text;
    list.appendChild(item);
  }
}

/* ------------------------------------------------------------------ */
/* State persistence and form binding                                  */
/* ------------------------------------------------------------------ */

function loadState() {
  const state = { ...DEFAULT_STATE };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        for (const key of FIELD_IDS) {
          if (typeof parsed[key] === "string") state[key] = parsed[key];
        }
        if (typeof parsed.wgEnabled === "boolean") state.wgEnabled = parsed.wgEnabled;
      }
    }
  } catch {
    // Local storage unavailable or malformed: fall back to defaults.
  }
  return state;
}

function saveState(state) {
  const payload = { wgEnabled: Boolean(state.wgEnabled) };
  for (const key of FIELD_IDS) payload[key] = String(state[key] ?? "");
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    const now = new Date();
    const stamp = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    $("autosaveStatus").textContent = `Saved in this browser at ${stamp} (non-secret fields only; never sent to the server).`;
  } catch {
    $("autosaveStatus").textContent = "Local save unavailable; changes stay in this tab only.";
  }
}

function readForm() {
  const state = { wgEnabled: $("wgEnabled").checked };
  for (const key of FIELD_IDS) {
    const element = $(key);
    state[key] = element ? String(element.value).trim() : "";
  }
  return state;
}

function writeForm(state) {
  for (const key of FIELD_IDS) {
    const element = $(key);
    if (element) element.value = String(state[key] ?? "");
  }
  $("wgEnabled").checked = Boolean(state.wgEnabled);
  $("wgFields").hidden = !state.wgEnabled;
}

function refreshAll({ save = true } = {}) {
  currentState = readForm();
  if (save) saveState(currentState);
  const issues = validateState(currentState);
  renderValidation(issues);
  renderPlanTargetChips(currentState);
  renderOutput(currentState, issues);
}

/* ------------------------------------------------------------------ */
/* Plan generation                                                     */
/* ------------------------------------------------------------------ */

function cidrNetmask(cidr) {
  return cidr ? formatIPv4(cidr.mask) : "255.255.255.0";
}

function roleLabel(role) {
  return {
    full: "Full link — both sides",
    sender: "Sender side focus",
    receiver: "Receiver side focus",
  }[role] || role;
}

function routerLabel(type) {
  return {
    openwrt: "OpenWrt (UCI command preset)",
    generic: "Generic router (web UI checklist)",
    direct: "Direct host / no router",
  }[type] || type;
}

function buildReservations(state) {
  const rows = [];
  if (state.senderMac.trim()) {
    rows.push({ name: "mimosa-c6x-sender", mac: state.senderMac.trim(), ip: state.senderIp.trim(), label: "Sender C6x" });
  }
  if (state.receiverMac.trim()) {
    rows.push({ name: "mimosa-c6x-receiver", mac: state.receiverMac.trim(), ip: state.receiverIp.trim(), label: "Receiver C6x" });
  }
  if (state.workstationMac.trim()) {
    rows.push({ name: "receiver-side-host", mac: state.workstationMac.trim(), ip: state.workstationIp.trim(), label: "Receiver-side host" });
  }
  return rows;
}

function buildOpenWrtCommands(state, cidr) {
  const lines = [];
  const routerIp = state.routerIp.trim();
  const netmask = cidrNetmask(cidr);
  const startInt = parseIPv4(state.dhcpStart);
  const endInt = parseIPv4(state.dhcpEnd);

  let startOffset = "";
  let limit = "";
  if (cidr && startInt !== null && endInt !== null && endInt >= startInt) {
    startOffset = String(startInt - cidr.network);
    limit = String(endInt - startInt + 1);
  } else if (startInt !== null && endInt !== null && endInt >= startInt) {
    startOffset = String(startInt & 255);
    limit = String(endInt - startInt + 1);
  }

  lines.push("# 1. Review current config and back up before changing anything");
  lines.push("uci show network.lan");
  lines.push("uci show dhcp.lan");
  lines.push("cp /etc/config/network /root/network.backup");
  lines.push("cp /etc/config/dhcp /root/dhcp.backup");
  lines.push("");
  lines.push(`# 2. LAN address and mask (${routerIp}/${cidr ? cidr.prefix : 24})`);
  lines.push("uci set network.lan.proto='static'");
  lines.push(`uci set network.lan.ipaddr='${routerIp}'`);
  lines.push(`uci set network.lan.netmask='${netmask}'`);
  lines.push("");
  lines.push(`# 3. DHCP pool ${state.dhcpStart.trim()} - ${state.dhcpEnd.trim()}`);
  lines.push("# dnsmasq start/limit are offsets from the LAN network address");
  lines.push("uci set dhcp.lan.ignore='0'");
  if (startOffset !== "" && limit !== "") {
    lines.push(`uci set dhcp.lan.start='${startOffset}'`);
    lines.push(`uci set dhcp.lan.limit='${limit}'`);
  }
  lines.push("uci set dhcp.lan.leasetime='12h'");
  lines.push("");

  const reservations = buildReservations(state);
  lines.push("# 4. Static DHCP reservations");
  if (reservations.length) {
    for (const entry of reservations) {
      lines.push("uci add dhcp host");
      lines.push(`uci set dhcp.@host[-1].name='${entry.name}'`);
      lines.push(`uci set dhcp.@host[-1].mac='${entry.mac}'`);
      lines.push(`uci set dhcp.@host[-1].ip='${entry.ip}'`);
    }
  } else {
    lines.push("# No MAC addresses were supplied in the wizard.");
    lines.push("# Add static leases in LuCI → Network → DHCP and DNS → Static Leases,");
    lines.push("# or fill in the MAC fields and regenerate this plan.");
  }
  lines.push("");
  lines.push("# 5. Commit and apply");
  lines.push("uci commit network");
  lines.push("uci commit dhcp");
  lines.push("/etc/init.d/network reload");
  lines.push("/etc/init.d/dnsmasq restart");
  lines.push("");
  lines.push("# 6. Confirm WAN, NAT/masquerade, and lan → wan forwarding");
  lines.push("uci show network.wan");
  lines.push("uci show firewall");
  lines.push("# In LuCI: Network → Firewall → Zones: lan → wan forwarding, masquerade on wan.");
  lines.push("# If you changed the LAN IP, reconnect SSH/Web UI on the new router IP.");
  return lines.join("\n");
}

function buildGenericRouterSteps() {
  return [
    "1. Back up the router's current configuration before changing LAN or WAN settings.",
    "2. LAN: set the router LAN IP and subnet mask from the plan. Enable the router's DHCP server with the planned pool range and lease time (12 h suggested).",
    "3. Static leases/reservations: map each device MAC from the plan to its planned IP (Sender C6x, Receiver C6x, receiver-side host).",
    "4. WAN: connect the upstream network and configure DHCP or static addressing as required. Confirm default gateway and DNS work.",
    "5. NAT/firewall: enable WAN masquerade/NAT and LAN → WAN forwarding. Make sure the LAN subnet does not overlap the upstream WAN subnet.",
    "6. DNS: let the router forward DNS to the upstream or a public resolver (for example 1.1.1.1).",
    "7. Optional Wi-Fi: create WPA2/WPA3 SSIDs bridged to the LAN; never enable remote WAN administration.",
    "8. Apply/reboot, then verify the router IP, DHCP offer, DNS, and internet from the receiver-side host.",
  ].join("\n");
}

function buildRadioSteps(state, issues) {
  const lines = [];
  const warnings = issues.filter((issue) => issue.level === "warn").map((issue) => `- ${issue.text}`);
  const cidr = parseCidr(state.lanCidr);
  const prefix = cidr ? cidr.prefix : 24;
  lines.push("Common settings for both radios:");
  lines.push(`- PtP SSID: ${state.ssid.trim() || "(not set)"}`);
  lines.push("- Security: WPA2-PSK; use the same strong passphrase on both radios. The passphrase is intentionally NOT stored in this plan.");
  lines.push(`- Country / regulatory region: ${state.country.trim().toUpperCase()}`);
  lines.push(`- Channel width: ${state.channelWidth} MHz`);
  lines.push(`- Primary channel: ${state.channel.trim()} (center frequency ${state.frequency.trim()} MHz)`);
  lines.push(`- TX power: ${state.txPower.trim()} dBm conducted (manual, auto-power off); antenna gain ${state.antennaGain.trim()} dBi (EIRP is informational; stay within local limits)`);
  lines.push("- Management addressing: static IP on the LAN subnet, no default gateway on the radio (local management only).");
  lines.push("");
  lines.push("Sender C6x (AP / TX):");
  lines.push(`- Management IP: ${state.senderIp.trim()}/${prefix} (matches ${state.lanCidr.trim()})`);
  lines.push("- Mode: Point-to-Point AP / Sender (device mode access-point, link mode point-to-point)");
  lines.push("- Protocol: 802.11ax where supported by the firmware");
  lines.push("");
  lines.push("Receiver C6x (STA / RX):");
  lines.push(`- Management IP: ${state.receiverIp.trim()}/${prefix}`);
  lines.push("- Mode: Point-to-Point client / STA (device mode client, link mode point-to-point, mac protocol SRS on C6x)");
  lines.push("- Channel: follow the Sender AP; do not set a conflicting fixed channel");
  lines.push("");
  lines.push("Radio commissioning steps:");
  lines.push("1. Attach antennas to both radios before enabling RF. Keep TX power at the low bench baseline unless you have a documented reason and regulatory clearance to raise it.");
  lines.push("2. Connect a laptop to one radio's PoE injector LAN/DATA port only; do not connect both radios into the same L2 switch/router while associated.");
  lines.push("3. Open the radio's HTTPS Web UI using owner-provided credentials (use the management address printed in your device documentation; expect a self-signed certificate).");
  lines.push("4. Apply management IP/mask first using add-new-then-remove-old where supported; open the new IP to confirm, then configure the wireless settings for that radio.");
  lines.push("5. Save/apply and reboot each radio; confirm settings persist and the old IP is no longer used.");
  lines.push("6. Configure the Sender first, then the Receiver, then verify association and live channel on both UIs.");
  if (warnings.length) {
    lines.push("");
    lines.push("Radio-related warnings from validation:");
    lines.push(...warnings);
  }
  return lines.join("\n");
}

function buildWireGuardSection(state) {
  const lines = [];
  const routerIp = state.routerIp.trim();
  const clientIp = state.workstationIp.trim();
  const wgRouter = state.wgRouterIp.trim();
  const wgClient = state.wgClientIp.trim();
  const wgPort = state.wgPort.trim();
  const endpoint = state.wgEndpoint.trim();
  lines.push("Keys must be generated locally on the devices; this plan contains placeholders only.");
  lines.push("");
  lines.push("Generate keypairs locally (never commit them):");
  lines.push(
    mdCode(
      [
        "umask 077",
        "wg genkey | tee router-wg0.key | wg pubkey > router-wg0.pub",
        "wg genkey | tee client-wg0.key | wg pubkey > client-wg0.pub",
      ].join("\n"),
      "sh",
    ),
  );
  lines.push("");
  lines.push("Router configuration template (/etc/wireguard/wg0.conf on Linux; or create wg0 in LuCI on OpenWrt):");
  lines.push(
    mdCode(
      [
        "[Interface]",
        `Address = ${wgRouter}/24`,
        `ListenPort = ${wgPort}`,
        "PrivateKey = <ROUTER_WG_PRIVATE_KEY>",
        "",
        "[Peer]",
        "# Client / workstation",
        "PublicKey = <CLIENT_WG_PUBLIC_KEY>",
        `AllowedIPs = ${wgClient}/32`,
      ].join("\n"),
      "ini",
    ),
  );
  lines.push("");
  lines.push("Client configuration template (/etc/wireguard/wg0.conf, mode 600, outside Git):");
  lines.push(
    mdCode(
      [
        "[Interface]",
        `Address = ${wgClient}/24`,
        "PrivateKey = <CLIENT_WG_PRIVATE_KEY>",
        "",
        "[Peer]",
        "PublicKey = <ROUTER_WG_PUBLIC_KEY>",
        `Endpoint = ${endpoint}`,
        `AllowedIPs = ${wgRouter.split(".").slice(0, 3).join(".")}.0/24`,
        "PersistentKeepalive = 25",
      ].join("\n"),
      "ini",
    ),
  );
  lines.push("");
  lines.push("Setup notes:");
  lines.push("- OpenWrt packages: `wireguard-tools`, `kmod-wireguard`, `luci-proto-wireguard` (use `apk` on 25.12+, `opkg` on 23.05).");
  lines.push("- Put `wg0` in the LAN firewall zone or a dedicated WireGuard zone; allow LAN/client traffic as needed.");
  lines.push(`- If the client only needs access over the router LAN/Wi-Fi/PtP path, the endpoint can stay the LAN address (${endpoint}). For remote access from another network, configure upstream port forwarding/DDNS for UDP ${wgPort} and allow UDP ${wgPort} on the router WAN.`);
  lines.push(`- Verify from the client: ping ${wgRouter} and ping ${wgClient} from the router side; keep private keys and configs out of Git.`);
  return lines.join("\n");
}

function buildMarkdown(state, issues) {
  const cidr = parseCidr(state.lanCidr);
  const siteName = state.siteName.trim() || "Mimosa C6x PtP Plan";
  const generatedAt = new Date().toLocaleString();
  const routerType = state.routerType;
  const lines = [];
  const reservations = buildReservations(state);

  lines.push(`# Mimosa C6x PtP Setup Plan — ${siteName}`);
  lines.push("");
  lines.push(`Generated: ${generatedAt}`);
  lines.push("Generator: Mimosa C6x PtP Setup Portal v" + APP_VERSION);
  lines.push(`Scope: ${roleLabel(state.deployRole)}`);
  lines.push(`Sender-side router: ${routerLabel(routerType)}`);
  lines.push("");
  lines.push("> This plan contains no passwords, Wi-Fi PSKs, WireGuard private keys, or raw radio config exports. Enter secrets directly on the devices.");
  lines.push("");

  lines.push("## 1. Safety checklist");
  lines.push("");
  lines.push("- [ ] Antennas are attached to both radios before transmitting.");
  lines.push("- [ ] TX power is at the low bench baseline (verified baseline: -10 dBm conducted) and country/regulatory region is correct.");
  lines.push("- [ ] The Receiver-side LAN is isolated from the Sender-side router/switch; no Layer-2 loop exists.");
  lines.push("- [ ] No passwords, PSKs, private keys, or raw radio exports will be committed to Git.");
  lines.push("- [ ] The portal is exposed only on a trusted LAN, not the internet.");
  lines.push("");

  lines.push("## 2. Network and IP plan");
  lines.push("");
  lines.push(
    mdTable(
      ["Item", "Value", "Notes"],
      [
        ["Router LAN gateway", state.routerIp.trim(), `Subnet ${state.lanCidr.trim()}; mask ${cidrNetmask(cidr)}`],
        ["DHCP pool", `${state.dhcpStart.trim()} – ${state.dhcpEnd.trim()}`, "Dynamic leases; keep statics outside the pool"],
        ["Sender C6x", state.senderIp.trim(), `MAC: ${state.senderMac.trim() || "(not provided)"}`],
        ["Receiver C6x", state.receiverIp.trim(), `MAC: ${state.receiverMac.trim() || "(not provided)"}`],
        ["Receiver-side workstation", state.workstationIp.trim(), `MAC: ${state.workstationMac.trim() || "(not provided)"}`],
      ],
    ),
  );
  lines.push("");
  if (reservations.length) {
    lines.push("DHCP static reservations:");
    for (const entry of reservations) {
      lines.push(`- ${entry.label}: ${entry.ip} → ${entry.mac} (${entry.name})`);
    }
  } else {
    lines.push("DHCP static reservations: no MAC addresses were supplied; add reservations manually or fill in the MAC fields in the wizard.");
  }
  lines.push("");

  lines.push("## 3. Physical wiring");
  lines.push("");
  lines.push("- **TX side:** Upstream internet/upstream router WAN port → TX OpenWrt router WAN port.");
  lines.push("- **TX side:** TX router LAN port → TX PoE injector LAN/DATA port; TX injector PoE port → TX C6x Ethernet/PoE port.");
  lines.push("- **RX side:** RX C6x Ethernet/PoE port → RX PoE injector PoE port; RX injector LAN/DATA port → RX OpenWrt router WAN port.");
  lines.push("- **RX side:** RX router LAN port → receiver-side workstation/clients; RX router Wi-Fi SSIDs (optional) are bridged to the RX LAN.");
  lines.push("- TX router Wi-Fi APs (optional) are bridged to the TX LAN; the PtP link is a transparent Layer-2 bridge between the two radios.");
  lines.push("");
  lines.push("```mermaid");
  lines.push("graph LR");
  lines.push('  U["Upstream router / internet"] ---|"Ethernet: upstream LAN → TX WAN"| TXR["TX OpenWrt router"]');
  lines.push('  TXR ---|"Ethernet: TX LAN → TX PoE DATA"| TXP["TX PoE injector"]');
  lines.push('  TXP ---|"Ethernet + PoE: PoE → TX C6x"| TXRADIO["TX C6x (AP)"]');
  lines.push('  TXRADIO -.->|"5 GHz PtP RF: 20 MHz, ch 104 / 5520 MHz, -10 dBm"| RXRADIO["RX C6x (STA)"]');
  lines.push('  RXRADIO ---|"Ethernet + PoE: RX C6x → RX PoE PoE"| RXP["RX PoE injector"]');
  lines.push('  RXP ---|"Ethernet: RX PoE DATA → RX router WAN"| RXR["RX OpenWrt router"]');
  lines.push('  RXR ---|"Ethernet: RX LAN → workstation"| HOST["Receiver-side workstation"]');
  lines.push("```");
  lines.push("");
  lines.push("Never connect the RX LAN back into the TX LAN/switch while the PtP link is associated — that creates a Layer-2 loop. The two routers must use different LAN subnets.");
  lines.push("");

  lines.push("## 4. Sender-side (TX) router setup");
  lines.push("");
  if (routerType === "openwrt") {
    lines.push("OpenWrt UCI preset (review every line against your router's configuration first):");
    lines.push("");
    lines.push(mdCode(buildOpenWrtCommands(state, cidr), "sh"));
    lines.push("");
    lines.push("OpenWrt notes:");
    lines.push("- Back up `/etc/config/network` and `/etc/config/dhcp` before applying.");
    lines.push("- Changing the LAN IP will move your SSH/Web UI session; reconnect on the new address.");
    lines.push("- Confirm WAN is DHCP/static as required and firewall has `lan → wan` forwarding plus masquerade on WAN.");
    lines.push("- Wi-Fi SSIDs are optional; if enabled, bridge them to `lan` and use WPA2/WPA3.");
  } else if (routerType === "generic") {
    lines.push("Generic router checklist (applies to ISP routers, pfSense/OPNsense, and other brands):");
    lines.push("");
    lines.push(buildGenericRouterSteps());
  } else {
    lines.push("Direct host / no router mode:");
    lines.push("");
    lines.push("1. There is no sender-side router providing DHCP, NAT, or internet sharing in this mode.");
    lines.push("2. Connect the receiver-side host to the radio path and assign a static IPv4 address in the same subnet as the radios, with the planned mask and no conflicting gateway.");
    lines.push(`3. Use the planned radio IPs (${state.senderIp.trim()} and ${state.receiverIp.trim()}) for local management; add a router later if you need shared internet and DHCP.`);
    lines.push("4. Retain the same no-Layer-2-loop and RF safety rules.");
  }
  lines.push("");
  lines.push("### Receiver-side (RX) router setup");
  lines.push("");
  lines.push("1. Connect the RX router WAN port to the RX PoE injector LAN/DATA port. DNS/route across the PtP link follows the TX router.");
  lines.push("2. Keep the RX router WAN on DHCP (client of the TX router over the transparent PtP bridge).");
  lines.push("3. Give the RX router a **different** LAN subnet from the TX router (use the sanitized templates in `templates/openwrt/rx/`). Enable DHCP, NAT/masquerade on WAN, and `lan → wan` forwarding.");
  lines.push("4. If RX Wi-Fi is wanted, create 2.4 GHz and 5 GHz WPA2 SSIDs bridged to the RX LAN. Keep management on LAN only; never expose LuCI/uhttpd to WAN.");
  lines.push("5. Verify from a receiver-side client: DHCP from the RX router LAN, gateway = RX router LAN IP, internet/DNS works, and TX-side radios/routers are reachable through the RX router.");
  lines.push("");

  lines.push("## 5. Mimosa C6x radio setup (both sides)");
  lines.push("");
  lines.push(buildRadioSteps(state, issues));
  lines.push("");

  if (state.wgEnabled) {
    lines.push("## 6. Optional WireGuard overlay");
    lines.push("");
    lines.push(buildWireGuardSection(state));
    lines.push("");
  } else {
    lines.push("## 6. Optional WireGuard overlay");
    lines.push("");
    lines.push("Disabled in the wizard. No WireGuard configuration was generated.");
    lines.push("");
  }

  const sectionNumber = 7;
  lines.push(`## ${sectionNumber}. Verification and benchmark checklist`);
  lines.push("");
  lines.push("- [ ] Sender radio reports 1 associated client; Receiver reports the Sender as peer.");
  lines.push(`- [ ] Both radios report live channel ${state.channelWidth} MHz / ${state.frequency.trim()} MHz / ch ${state.channel.trim()} and safe TX power.`);
  lines.push("- [ ] Router, Sender, Receiver, and receiver-side host answer the portal live checks.");
  lines.push("- [ ] A DHCP client on the Receiver side receives an offer from the router.");
  lines.push("- [ ] The Receiver-side host reaches the internet and resolves DNS through the router.");
  lines.push("");
  lines.push("Suggested shell checks from the receiver-side host:");
  lines.push(
    mdCode(
      [
        `ping -c 2 ${state.routerIp.trim()}`,
        `ping -c 2 ${state.senderIp.trim()}`,
        `ping -c 2 ${state.receiverIp.trim()}`,
        `curl -kI https://${state.senderIp.trim()}/   # self-signed Mimosa UI expected`,
        `curl -kI https://${state.receiverIp.trim()}/`,
        "ping -c 2 1.1.1.1",
        "# Optional throughput benchmark (server on receiver-side host):",
        "iperf3 -s",
        `# Then from a sender-side host/router: iperf3 -c ${state.workstationIp.trim()} -t 8`,
        `# Reverse direction: iperf3 -c ${state.workstationIp.trim()} -t 8 -R`,
      ].join("\n"),
      "sh",
    ),
  );
  lines.push("");
  if (state.wgEnabled) {
    lines.push(`- [ ] WireGuard: handshake succeeds and both ${state.wgRouterIp.trim()} and ${state.wgClientIp.trim()} answer pings where allowed.`);
    lines.push("");
  }

  lines.push(`## ${sectionNumber + 1}. Troubleshooting quick hits`);
  lines.push("");
  lines.push("- **Radio unreachable:** check management IP/mask, wired route, PoE injector LAN port, and that the host is on the same subnet.");
  lines.push("- **No association:** verify identical SSID/WPA2 PSK on both radios, mode (AP PtP vs client PtP), country/regulatory region, channel width/frequency, and antennas.");
  lines.push("- **No internet on Receiver side:** check router WAN, NAT/masquerade, DNS, and that the host gateway is the router LAN IP.");
  lines.push("- **Broadcast storm/outage when Receiver is connected:** disconnect the Receiver-side LAN from the Sender-side switch/router immediately; that is a Layer-2 loop.");
  lines.push("- **Low throughput:** confirm the PtP traffic split, low bench TX power, antenna alignment, and compare forward/reverse iperf3 results.");
  lines.push("");

  const warnings = issues.filter((issue) => issue.level === "warn" || issue.level === "error");
  if (warnings.length) {
    lines.push(`## ${sectionNumber + 2}. Validation notes`);
    lines.push("");
    for (const issue of warnings) {
      lines.push(`- **${issue.level.toUpperCase()}:** ${issue.text}`);
    }
    lines.push("");
  }
  lines.push("---");
  lines.push("");
  lines.push("End of plan. Keep secrets off Git; sanitize logs before sharing.");
  lines.push("");
  return lines.join("\n");
}

function buildPlanJson(state, issues) {
  const payload = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    generator: { name: "Mimosa C6x PtP Setup Portal", version: APP_VERSION },
    siteName: state.siteName.trim(),
    deployRole: state.deployRole,
    routerType: state.routerType,
    network: {
      routerIp: state.routerIp.trim(),
      lanCidr: state.lanCidr.trim(),
      dhcpStart: state.dhcpStart.trim(),
      dhcpEnd: state.dhcpEnd.trim(),
    },
    devices: {
      sender: { ip: state.senderIp.trim(), mac: state.senderMac.trim() || null },
      receiver: { ip: state.receiverIp.trim(), mac: state.receiverMac.trim() || null },
      workstation: { ip: state.workstationIp.trim(), mac: state.workstationMac.trim() || null },
    },
    radio: {
      ssid: state.ssid.trim(),
      country: state.country.trim().toUpperCase(),
      channelWidthMhz: state.channelWidth,
      primaryChannel: state.channel.trim(),
      centerFrequencyMhz: state.frequency.trim(),
      txPowerDbmConducted: state.txPower.trim(),
      antennaGainDbi: state.antennaGain.trim(),
    },
    wireguard: state.wgEnabled
      ? {
          enabled: true,
          routerIp: state.wgRouterIp.trim(),
          clientIp: state.wgClientIp.trim(),
          udpPort: state.wgPort.trim(),
          endpoint: state.wgEndpoint.trim(),
        }
      : { enabled: false },
    validation: issues.map((issue) => ({ level: issue.level, message: issue.text })),
  };
  return JSON.stringify(payload, null, 2);
}

function renderOutput(state, issues) {
  currentMarkdown = buildMarkdown(state, issues);
  currentJson = buildPlanJson(state, issues);
  $("planPreview").textContent = currentMarkdown;
  const errors = issues.filter((issue) => issue.level === "error").length;
  const warns = issues.filter((issue) => issue.level === "warn").length;
  let status = "Generated from current wizard values.";
  if (errors) status = `Generated with ${errors} validation error${errors === 1 ? "" : "s"} — review the wizard.`;
  else if (warns) status = `Generated with ${warns} warning${warns === 1 ? "" : "s"} — review before applying.`;
  $("outputStatus").textContent = status;
}

/* ------------------------------------------------------------------ */
/* Backend bootstrap, portal URLs, and live checks                     */
/* ------------------------------------------------------------------ */

function buildApiUrl(endpoint) {
  if (backendMode === "router-cgi") {
    const trimmed = endpoint.replace(/^\/?api\//, "");
    const [pathPart, query = ""] = trimmed.split("?");
    const url = new URL("/cgi-bin/ptp-check", window.location.origin);
    url.searchParams.set("action", pathPart);
    for (const [key, value] of new URLSearchParams(query)) {
      url.searchParams.set(key, value);
    }
    return url;
  }
  return new URL(endpoint, API_BASE);
}

async function apiGet(endpoint) {
  const url = buildApiUrl(endpoint);
  const response = await fetch(url, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error("Diagnostics API is not available at this address.");
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("Diagnostics API returned invalid JSON.");
  }
  if (!response.ok) {
    throw new Error(data && data.error ? data.error : `Request failed with HTTP ${response.status}.`);
  }
  return data;
}

function renderPortalUrls(urls, interfaces) {
  const list = $("portalUrls");
  list.replaceChildren();
  if (!urls || !urls.length) {
    const item = document.createElement("li");
    item.className = "muted";
    item.textContent = "No LAN URL detected; open http://127.0.0.1 on this host.";
    list.appendChild(item);
    return;
  }
  const interfaceByAddress = new Map((interfaces || []).map((iface) => [iface.address, iface.name]));
  for (const url of urls) {
    const item = document.createElement("li");
    const span = document.createElement("span");
    let hostname = "";
    try {
      hostname = new URL(url).hostname;
    } catch {
      hostname = "";
    }
    const ifaceName = interfaceByAddress.get(hostname);
    span.textContent = ifaceName ? `${url} · ${ifaceName}` : url;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn small url-copy-btn";
    button.textContent = "Copy";
    button.addEventListener("click", () => copyToClipboard(url, "Portal URL"));
    item.append(span, button);
    list.appendChild(item);
  }
  if (interfaces && interfaces.length) {
    $("backendDetail").textContent = `Listening on ${interfaces.length} non-loopback interface${interfaces.length === 1 ? "" : "s"}. Open the URL from either side of the PtP link (trusted LAN only).`;
  }
}

async function probeBackend(mode) {
  backendMode = mode;
  const health = await apiGet("api/health");
  if (!health || !health.ok) throw new Error("Health check failed.");
  const info = await apiGet("api/info");
  return { health, info };
}

async function initBackend() {
  const pill = $("backendStatus");
  const notice = $("backendNotice");
  const footer = $("footerBackend");
  try {
    let result;
    let mode = "local";
    try {
      result = await probeBackend("local");
    } catch {
      mode = "router-cgi";
      result = await probeBackend("router-cgi");
    }
    backendMode = mode;
    const info = result.info;
    backendOnline = true;
    if (mode === "router-cgi") {
      pill.className = "status-pill online";
      pill.textContent = "Router-hosted diagnostics online";
      notice.className = "notice online";
      notice.textContent = `Read-only diagnostics backend online (router CGI, portal v${info.version || APP_VERSION}). Checks run from this router: ${location.host || "router"}.`;
      footer.textContent = "router-hosted diagnostics online";
      renderPortalUrls(info.urls || [new URL("./", window.location.href).href], info.interfaces || []);
      $("backendDetail").textContent =
        "Router-embedded static portal with read-only CGI diagnostics. No manual server is needed; open this page from either side of the PtP link (trusted LAN only).";
    } else {
      pill.className = "status-pill online";
      pill.textContent = "Live diagnostics online";
      notice.className = "notice online";
      notice.textContent = `Read-only diagnostics backend online (portal v${info.version || APP_VERSION}). Checks run from this host: ${location.host || "localhost"}.`;
      footer.textContent = "diagnostics backend online";
      renderPortalUrls(info.urls || [], info.interfaces || []);
    }
    $("runPlanChecksBtn").disabled = false;
    $("runCustomCheckBtn").disabled = false;
  } catch {
    backendMode = "none";
    backendOnline = false;
    pill.className = "status-pill offline";
    pill.textContent = "Static mode — live checks offline";
    notice.className = "notice offline";
    notice.textContent =
      "Live diagnostics are unavailable in this static copy (for example GitHub Pages). The setup wizard, validation, and plan downloads still work. For live checks, open the copy hosted on your OpenWrt router at http://<router-lan-ip>/ptp/ or run: python3 website/server.py --host 0.0.0.0 --port 8080";
    footer.textContent = "static config generator mode";
    const list = $("portalUrls");
    list.replaceChildren();
    const item = document.createElement("li");
    item.className = "muted";
    item.textContent = "Static copy: planning works; use router-hosted copy or local server for live checks.";
    list.appendChild(item);
    $("backendDetail").textContent = "Live checks are disabled in static mode. The wizard and plan downloads work fully.";
    $("runPlanChecksBtn").disabled = true;
    $("runCustomCheckBtn").disabled = true;
  }
}

function getPlanTargets(state) {
  return [
    { role: "Router", host: state.routerIp.trim(), ports: [80, 443] },
    { role: "Sender C6x", host: state.senderIp.trim(), ports: [443] },
    { role: "Receiver C6x", host: state.receiverIp.trim(), ports: [443] },
    { role: "Receiver-side host", host: state.workstationIp.trim(), ports: [] },
    { role: "Internet (Cloudflare DNS)", host: "1.1.1.1", ports: [] },
  ];
}

function renderPlanTargetChips(state) {
  const container = $("planCheckTargets");
  if (!container) return;
  container.replaceChildren();
  for (const target of getPlanTargets(state)) {
    const chip = document.createElement("span");
    chip.className = "chip";
    const role = document.createElement("strong");
    role.textContent = target.role;
    chip.append(role, document.createTextNode(` · ${target.host || "(not set)"}`));
    if (target.ports.length) {
      chip.append(document.createTextNode(` · TCP ${target.ports.join(",")}`));
    }
    container.appendChild(chip);
  }
}

function pingSummary(ping) {
  if (!ping) return { state: "pending", text: "Pending", detail: "" };
  if (ping.ok) {
    const avg = ping.avg_rtt_ms !== null && ping.avg_rtt_ms !== undefined ? `${ping.avg_rtt_ms} ms avg` : "reply";
    return {
      state: "ok",
      text: `${ping.received}/${ping.transmitted} replies`,
      detail: `${avg}${ping.loss_percent ? ` · ${ping.loss_percent}% loss` : ""}`,
    };
  }
  return {
    state: "fail",
    text: "No reply",
    detail: ping.error || `${ping.transmitted - ping.received} lost`,
  };
}

function buildResultsTable(rows) {
  const wrap = document.createElement("div");
  wrap.className = "results-wrap";
  const table = document.createElement("table");
  table.className = "results-table";
  const thead = document.createElement("thead");
  const headerRow = document.createElement("tr");
  for (const heading of ["Target", "Role", "Ping", "TCP ports", "Route"]) {
    const th = document.createElement("th");
    th.textContent = heading;
    headerRow.appendChild(th);
  }
  thead.appendChild(headerRow);
  table.appendChild(thead);
  const tbody = document.createElement("tbody");
  for (const row of rows) {
    const tr = document.createElement("tr");

    const targetCell = document.createElement("td");
    targetCell.textContent = row.host || "(not set)";
    tr.appendChild(targetCell);

    const roleCell = document.createElement("td");
    roleCell.textContent = row.role;
    tr.appendChild(roleCell);

    const pingCell = document.createElement("td");
    const tcpCell = document.createElement("td");
    const routeCell = document.createElement("td");

    if (row.pending) {
      for (const cell of [pingCell, tcpCell, routeCell]) {
        const span = document.createElement("span");
        span.className = "result-pending";
        span.textContent = "Checking…";
        cell.appendChild(span);
      }
    } else if (row.error) {
      const errorSpan = document.createElement("span");
      errorSpan.className = "result-fail";
      errorSpan.textContent = row.error;
      pingCell.appendChild(errorSpan);
      for (const cell of [tcpCell, routeCell]) {
        const dash = document.createElement("span");
        dash.className = "result-detail";
        dash.textContent = "—";
        cell.appendChild(dash);
      }
    } else {
      const data = row.data;
      const ping = pingSummary(data.ping);
      const pingMain = document.createElement("span");
      pingMain.className = ping.state === "ok" ? "result-ok" : "result-fail";
      pingMain.textContent = ping.text;
      const pingDetail = document.createElement("div");
      pingDetail.className = "result-detail";
      pingDetail.textContent = ping.detail;
      pingCell.append(pingMain, pingDetail);

      if (data.tcp && data.tcp.length) {
        for (const item of data.tcp) {
          const pill = document.createElement("span");
          pill.className = `port-pill ${item.open ? "open" : "closed"}`;
          pill.textContent = `TCP ${item.port}: ${item.open ? "open" : "closed"}`;
          if (item.open && item.latency_ms !== null && item.latency_ms !== undefined) {
            pill.title = `${item.latency_ms} ms`;
          }
          if (!item.open && item.error) pill.title = item.error;
          tcpCell.appendChild(pill);
          tcpCell.appendChild(document.createTextNode(" "));
        }
      } else {
        const muted = document.createElement("span");
        muted.className = "result-detail";
        muted.textContent = "—";
        tcpCell.appendChild(muted);
      }

      const routeText = data.route && data.route.output ? data.route.output : data.route && data.route.error ? data.route.error : "—";
      const routeSpan = document.createElement("span");
      routeSpan.className = "result-detail";
      routeSpan.textContent = routeText;
      routeCell.appendChild(routeSpan);
    }

    tr.append(pingCell, tcpCell, routeCell);
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

async function runPlanChecks() {
  if (!backendOnline) {
    showToast("Live checks need the router-hosted copy or local portal backend.");
    return;
  }
  const button = $("runPlanChecksBtn");
  const container = $("planCheckResults");
  const targets = getPlanTargets(currentState).filter((target) => target.host);
  if (!targets.length) {
    container.textContent = "Enter at least one target IP in the setup wizard.";
    return;
  }

  button.disabled = true;
  button.textContent = "Checking…";
  const pendingRows = targets.map((target) => ({ ...target, pending: true }));
  container.replaceChildren(buildResultsTable(pendingRows));

  const settled = await Promise.all(
    targets.map(async (target) => {
      try {
        const query = new URLSearchParams({ host: target.host });
        if (target.ports.length) query.set("ports", target.ports.join(","));
        const data = await apiGet(`api/check?${query.toString()}`);
        return { ...target, data };
      } catch (error) {
        return { ...target, error: error.message || "Check failed" };
      }
    }),
  );

  container.replaceChildren(buildResultsTable(settled));
  button.disabled = false;
  button.textContent = "Run checks";
}

async function runCustomCheck() {
  if (!backendOnline) {
    showToast("Live checks need the router-hosted copy or local portal backend.");
    return;
  }
  const host = $("customHost").value.trim();
  const portsRaw = $("customPorts").value.trim();
  if (!host) {
    showToast("Enter a host or IP to check.");
    $("customHost").focus();
    return;
  }
  const ports = portsRaw
    ? portsRaw.split(/[\s,]+/).map((part) => part.trim()).filter(Boolean)
    : [];
  for (const port of ports) {
    const numeric = Number(port);
    if (!Number.isInteger(numeric) || numeric < 1 || numeric > 65535) {
      showToast(`Invalid TCP port: ${port}`);
      return;
    }
  }

  const button = $("runCustomCheckBtn");
  const container = $("customCheckResult");
  button.disabled = true;
  button.textContent = "Checking…";
  const pending = [{ role: "Custom check", host, ports: ports.map(Number), pending: true }];
  container.replaceChildren(buildResultsTable(pending));

  try {
    const query = new URLSearchParams({ host });
    if (ports.length) query.set("ports", ports.join(","));
    const data = await apiGet(`api/check?${query.toString()}`);
    container.replaceChildren(
      buildResultsTable([{ role: "Custom check", host, data }]),
    );
  } catch (error) {
    container.replaceChildren(
      buildResultsTable([{ role: "Custom check", host, error: error.message || "Check failed" }]),
    );
  } finally {
    button.disabled = false;
    button.textContent = "Check";
  }
}

/* ------------------------------------------------------------------ */
/* Tabs, PSK helper, downloads, and event wiring                       */
/* ------------------------------------------------------------------ */

function showTab(name, updateHash = true) {
  const valid = ["overview", "wizard", "checks", "output", "guide"];
  const tabName = valid.includes(name) ? name : "overview";
  $$(".tab-btn").forEach((button) => {
    const active = button.dataset.tab === tabName;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", active ? "true" : "false");
  });
  $$(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabName}`);
  });
  if (updateHash) {
    try {
      history.replaceState(null, "", `#${tabName}`);
    } catch {
      // Ignore history errors on restricted origins.
    }
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function generatePsk() {
  if (!window.crypto || !window.crypto.getRandomValues) {
    showToast("Secure browser randomness is unavailable; use another device to generate the key.");
    return;
  }
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const maxUnbiased = Math.floor(0x100000000 / alphabet.length) * alphabet.length;
  const random = new Uint32Array(1);
  let result = "";
  while (result.length < 32) {
    window.crypto.getRandomValues(random);
    if (random[0] < maxUnbiased) {
      result += alphabet[random[0] % alphabet.length];
    }
  }
  $("pskField").value = result;
  showToast("Generated locally — copy into both radios; it is not saved or sent.");
}

function wireEvents() {
  $$(".tab-btn").forEach((button) => {
    button.addEventListener("click", () => showTab(button.dataset.tab));
  });
  $$("[data-goto]").forEach((button) => {
    button.addEventListener("click", () => showTab(button.dataset.goto));
  });
  window.addEventListener("hashchange", () => {
    showTab(window.location.hash.replace(/^#/, ""), false);
  });

  const form = $("wizardForm");
  form.addEventListener("submit", (event) => event.preventDefault());
  const onChange = () => {
    $("wgFields").hidden = !$("wgEnabled").checked;
    refreshAll();
  };
  form.addEventListener("input", onChange);
  form.addEventListener("change", onChange);

  $("loadDefaultsBtn").addEventListener("click", () => {
    currentState = { ...DEFAULT_STATE };
    writeForm(currentState);
    $("pskField").value = "";
    refreshAll();
    showToast("Loaded placeholder values using RFC 5737 documentation addresses.");
  });
  $("loadGenericBtn").addEventListener("click", () => {
    currentState = { ...GENERIC_STATE };
    writeForm(currentState);
    $("pskField").value = "";
    refreshAll();
    showToast("Loaded generic starting values; edit them for your router.");
  });

  $("generatePskBtn").addEventListener("click", generatePsk);
  $("copyPskBtn").addEventListener("click", () => copyToClipboard($("pskField").value, "WPA2 passphrase"));
  $("clearPskBtn").addEventListener("click", () => {
    $("pskField").value = "";
    showToast("Cleared the local passphrase field.");
  });

  $("copyPlanBtn").addEventListener("click", () => copyToClipboard(currentMarkdown, "Markdown plan"));
  $("downloadMarkdownBtn").addEventListener("click", () => {
    const filename = `${slugify(currentState.siteName)}-ptp-plan.md`;
    downloadFile(filename, currentMarkdown, "text/markdown;charset=utf-8");
    showToast(`Downloaded ${filename}`);
  });
  $("downloadJsonBtn").addEventListener("click", () => {
    const filename = `${slugify(currentState.siteName)}-ptp-plan.json`;
    downloadFile(filename, currentJson, "application/json;charset=utf-8");
    showToast(`Downloaded ${filename}`);
  });

  $("runPlanChecksBtn").addEventListener("click", runPlanChecks);
  $("runCustomCheckBtn").addEventListener("click", runCustomCheck);
  $("customHost").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      runCustomCheck();
    }
  });
  $("customPorts").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      runCustomCheck();
    }
  });
}

function init() {
  currentState = loadState();
  writeForm(currentState);
  wireEvents();
  refreshAll({ save: false });
  const initialHash = window.location.hash.replace(/^#/, "");
  if (initialHash) showTab(initialHash, false);
  initBackend();
}

document.addEventListener("DOMContentLoaded", init);
