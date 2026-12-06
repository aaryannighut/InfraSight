import { useState, useEffect, useRef, useCallback } from "react";
import { API_URL, getAuthToken, getWebSocketUrl } from "@/lib/locationTracking";

const UPDATE_INTERVAL_MS = 5000;

export function useContractorGpsTracker(activeTrackableTasks) {
  const [isTracking, setIsTracking] = useState(false);
  const [trackedWorkOrderId, setTrackedWorkOrderId] = useState("");
  const [permissionState, setPermissionState] = useState("prompt"); // prompt | granted | denied | unsupported
  const [gpsStatus, setGpsStatus] = useState("idle"); // idle | requesting | active | waiting | error | stopped
  const [gpsError, setGpsError] = useState("");
  const [lastCoords, setLastCoords] = useState(null); // { latitude, longitude, accuracy, heading, speed, timestamp }
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [transportMode, setTransportMode] = useState("offline"); // websocket | rest | offline

  const watchIdRef = useRef(null);
  const intervalRef = useRef(null);
  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const isTrackingRef = useRef(false);
  const trackedWorkOrderIdRef = useRef("");
  const latestCoordsRef = useRef(null);
  const lastSentAtRef = useRef(0);

  // Keep refs synced with state
  useEffect(() => {
    isTrackingRef.current = isTracking;
  }, [isTracking]);

  useEffect(() => {
    trackedWorkOrderIdRef.current = trackedWorkOrderId;
  }, [trackedWorkOrderId]);

  // Default selected work order to first active trackable task
  useEffect(() => {
    if (!activeTrackableTasks || activeTrackableTasks.length === 0) {
      if (isTrackingRef.current) {
        stopTracking("no_active_work_order");
      }
      setTrackedWorkOrderId("");
      return;
    }

    const currentValid = activeTrackableTasks.some((t) => t.id === trackedWorkOrderIdRef.current);
    if (!currentValid) {
      if (isTrackingRef.current) {
        // Tracked task was completed or removed
        stopTracking("work_order_completed");
      }
      const preferred =
        activeTrackableTasks.find((t) =>
          ["in_progress", "under_review", "dispatched", "quality_check"].includes(
            String(t.status || "").toLowerCase()
          )
        ) || activeTrackableTasks[0];
      if (preferred?.id) {
        setTrackedWorkOrderId(preferred.id);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTrackableTasks]);

  // Inspect browser geolocation support and permission state
  useEffect(() => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setPermissionState("unsupported");
      setGpsError("Browser Geolocation API is not supported on this device.");
      return;
    }

    let permObj = null;
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "geolocation" })
        .then((result) => {
          permObj = result;
          setPermissionState(result.state);
          result.onchange = () => {
            setPermissionState(result.state);
            if (result.state === "denied" && isTrackingRef.current) {
              setGpsError(
                "Location permission was revoked in browser settings. Tracking stopped."
              );
              stopTracking("permission_denied");
            }
          };
        })
        .catch(() => {
          // Permissions API not available on some browsers (e.g. iOS Safari)
        });
    }

    return () => {
      if (permObj) permObj.onchange = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearGpsWatchers = useCallback(() => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
  }, []);

  const sendLocationViaRest = useCallback(async (payload) => {
    const token = getAuthToken();
    if (!token) return;
    try {
      const res = await fetch(`${API_URL}/contractor/location`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        setLastSyncedAt(data.location?.updated_at || new Date().toISOString());
        if (wsRef.current?.readyState !== WebSocket.OPEN) {
          setTransportMode("rest");
        }
      } else {
        const err = await res.json().catch(() => ({}));
        if (res.status === 400 || res.status === 403 || res.status === 404) {
          setGpsError(err.detail || "Work order is no longer eligible for tracking.");
          stopTracking("invalid_work_order");
        }
      }
    } catch {
      // Transient network error; next interval will retry
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dispatchPosition = useCallback(
    (coords, force = false) => {
      if (!isTrackingRef.current || !trackedWorkOrderIdRef.current || !coords) return;
      const now = Date.now();
      if (!force && now - lastSentAtRef.current < UPDATE_INTERVAL_MS - 500) {
        return;
      }
      lastSentAtRef.current = now;

      const payload = {
        latitude: coords.latitude,
        longitude: coords.longitude,
        work_order_id: trackedWorkOrderIdRef.current,
        accuracy: coords.accuracy ?? null,
        heading: coords.heading ?? null,
        speed: coords.speed ?? null,
        timestamp: coords.timestamp || new Date().toISOString(),
      };

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: "location_update", ...payload }));
          setTransportMode("websocket");
          return;
        } catch {
          // Fall through to REST
        }
      }
      sendLocationViaRest(payload);
    },
    [sendLocationViaRest]
  );

  const connectContractorWs = useCallback(() => {
    const token = getAuthToken();
    if (!token || !isTrackingRef.current) return;

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) return;

    try {
      const ws = new WebSocket(
        getWebSocketUrl(`/ws/contractor/location?token=${encodeURIComponent(token)}`)
      );
      wsRef.current = ws;

      ws.onopen = () => {
        setTransportMode("websocket");
        if (latestCoordsRef.current) {
          dispatchPosition(latestCoordsRef.current, true);
        }
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === "ack") {
            setLastSyncedAt(msg.updated_at || new Date().toISOString());
          } else if (msg.type === "error") {
            setGpsError(msg.detail || "Location update rejected by server.");
            if (msg.status_code === 400 || msg.status_code === 403 || msg.status_code === 404) {
              stopTracking("server_rejected");
            }
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (isTrackingRef.current) {
          setTransportMode("rest");
          reconnectTimerRef.current = setTimeout(() => {
            if (isTrackingRef.current) connectContractorWs();
          }, 4000);
        } else {
          setTransportMode("offline");
        }
      };

      ws.onerror = () => {
        // onclose handles fallback & reconnect
      };
    } catch {
      setTransportMode("rest");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatchPosition]);

  const stopTracking = useCallback(
    async (reason = "contractor_stopped") => {
      const wasTracking = isTrackingRef.current;
      isTrackingRef.current = false;
      setIsTracking(false);
      setGpsStatus("stopped");
      setTransportMode("offline");

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify({ type: "stop_tracking", reason }));
        } catch {
          // ignore
        }
      }

      clearGpsWatchers();

      if (wasTracking) {
        const token = getAuthToken();
        if (token) {
          try {
            await fetch(`${API_URL}/contractor/location/stop`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                work_order_id: trackedWorkOrderIdRef.current || null,
                reason,
              }),
              keepalive: true,
            });
          } catch {
            // silent
          }
        }
      }
    },
    [clearGpsWatchers]
  );

  const startTracking = useCallback(
    (overrideWorkOrderId = null) => {
      const targetOrderId = overrideWorkOrderId || trackedWorkOrderIdRef.current;
      if (!targetOrderId) {
        setGpsError("Select an active assigned work order before starting GPS tracking.");
        setGpsStatus("error");
        return;
      }

      if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
        setPermissionState("unsupported");
        setGpsStatus("error");
        setGpsError("Geolocation is not supported by your browser.");
        return;
      }

      if (typeof window !== "undefined" && !window.isSecureContext) {
        setGpsStatus("error");
        setGpsError(
          "Real-time browser GPS requires a secure HTTPS context (or localhost). Open INFRASIGHT over HTTPS."
        );
        return;
      }

      setTrackedWorkOrderId(targetOrderId);
      trackedWorkOrderIdRef.current = targetOrderId;
      setGpsError("");
      setGpsStatus("requesting");

      clearGpsWatchers();
      isTrackingRef.current = true;
      setIsTracking(true);
      lastSentAtRef.current = 0;

      connectContractorWs();

      const handleSuccess = (position) => {
        const { latitude, longitude, accuracy, heading, speed } = position.coords;
        const fix = {
          latitude,
          longitude,
          accuracy,
          heading: Number.isFinite(heading) ? heading : null,
          speed: Number.isFinite(speed) ? speed : null,
          timestamp: new Date(position.timestamp || Date.now()).toISOString(),
        };
        latestCoordsRef.current = fix;
        setLastCoords(fix);
        setPermissionState("granted");
        setGpsStatus("active");
        setGpsError("");
        dispatchPosition(fix, lastSentAtRef.current === 0);
      };

      const handleError = (err) => {
        if (!isTrackingRef.current) return;
        if (err.code === 1) {
          // PERMISSION_DENIED
          setPermissionState("denied");
          setGpsStatus("error");
          setGpsError(
            "Location permission was denied. Enable Location Access in your browser site permissions and retry."
          );
          stopTracking("permission_denied");
        } else if (err.code === 2) {
          // POSITION_UNAVAILABLE
          setGpsStatus("error");
          setGpsError(
            "Device GPS position is currently unavailable. Check device location services / GPS signal."
          );
        } else if (err.code === 3) {
          // TIMEOUT
          setGpsStatus((prev) => (prev === "active" ? "active" : "waiting"));
          setGpsError(
            "GPS fix timed out — still waiting for actual device GPS coordinates..."
          );
        } else {
          setGpsStatus("error");
          setGpsError(err.message || "Unable to read device GPS coordinates.");
        }
      };

      const geoOptions = {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000,
      };

      // Trigger immediate permission prompt + first fix
      navigator.geolocation.getCurrentPosition(handleSuccess, handleError, geoOptions);

      // Watch ongoing GPS movement
      watchIdRef.current = navigator.geolocation.watchPosition(
        handleSuccess,
        handleError,
        geoOptions
      );

      // Periodic heartbeat while active work order is open
      intervalRef.current = setInterval(() => {
        if (isTrackingRef.current && latestCoordsRef.current) {
          dispatchPosition(latestCoordsRef.current, true);
        }
      }, UPDATE_INTERVAL_MS);
    },
    [clearGpsWatchers, connectContractorWs, dispatchPosition, stopTracking]
  );

  // Stop cleanly on unmount or page unload
  useEffect(() => {
    const handleUnload = () => {
      if (isTrackingRef.current) {
        const token = getAuthToken();
        if (token) {
          fetch(`${API_URL}/contractor/location/stop`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              work_order_id: trackedWorkOrderIdRef.current || null,
              reason: "tab_closed",
            }),
            keepalive: true,
          }).catch(() => {});
        }
      }
    };

    window.addEventListener("beforeunload", handleUnload);
    return () => {
      window.removeEventListener("beforeunload", handleUnload);
      if (isTrackingRef.current) {
        stopTracking("component_unmounted");
      } else {
        clearGpsWatchers();
      }
    };
  }, [clearGpsWatchers, stopTracking]);

  return {
    isTracking,
    trackedWorkOrderId,
    setTrackedWorkOrderId,
    permissionState,
    gpsStatus,
    gpsError,
    lastCoords,
    lastSyncedAt,
    transportMode,
    startTracking,
    stopTracking,
  };
}
