export const API_URL = import.meta.env.VITE_API_URL ?? "";

export function getAuthToken() {
  return (
    sessionStorage.getItem("crackwatch_token") ||
    localStorage.getItem("crackwatch_token") ||
    ""
  );
}

export function getWebSocketUrl(path) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  if (API_URL && (API_URL.startsWith("http://") || API_URL.startsWith("https://"))) {
    const url = new URL(API_URL);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = normalizedPath;
    url.search = "";
    return url.toString();
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}${normalizedPath}`;
}

export const MAP_REPORT_STATUS_META = {
  submitted: {
    key: "submitted",
    color: "#ff6b6b",
    label: "Submitted",
    bg: "#ff6b6b18",
  },
  assigned: {
    key: "assigned",
    color: "#ffd76b",
    label: "Assigned",
    bg: "#ffd76b18",
  },
  in_progress: {
    key: "in_progress",
    color: "#5de6ff",
    label: "In Progress",
    bg: "#5de6ff18",
  },
  fixed: {
    key: "fixed",
    color: "#4edea3",
    label: "Fixed",
    bg: "#4edea318",
  },
  declined: {
    key: "declined",
    color: "#f43f5e",
    label: "Declined",
    bg: "#f43f5e18",
  },
};

export function normalizeReportStatus(status) {
  const clean = String(status || "submitted").toLowerCase().trim();
  if (clean === "fixed" || clean === "completed") return "fixed";
  if (
    clean === "in_progress" ||
    clean === "dispatched" ||
    clean === "under_review" ||
    clean === "quality_check"
  ) {
    return "in_progress";
  }
  if (clean === "assigned" || clean === "received" || clean === "acknowledged") {
    return "assigned";
  }
  if (clean === "declined") return "declined";
  return "submitted";
}

export function formatRelativeTime(isoTimestamp, nowMs = Date.now()) {
  if (!isoTimestamp) return "Unknown";
  const ts = new Date(isoTimestamp).getTime();
  if (Number.isNaN(ts)) return "Unknown";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 5) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}
