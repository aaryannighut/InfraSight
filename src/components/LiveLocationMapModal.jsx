import React, { useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Circle,
  Polyline,
  useMap,
  useMapEvents,
} from "react-leaflet";
import {
  X,
  MapPin,
  CheckCircle,
  Loader2,
  ExternalLink,
  Crosshair,
  Radio,
} from "lucide-react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

function MapController({ lat, lng, zoom = 17, hasCoords }) {
  const map = useMap();

  useEffect(() => {
    const t1 = setTimeout(() => {
      map.invalidateSize();
    }, 50);
    const t2 = setTimeout(() => {
      map.invalidateSize();
    }, 250);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [map]);

  useEffect(() => {
    if (hasCoords && Number.isFinite(lat) && Number.isFinite(lng)) {
      map.invalidateSize();
      map.setView([lat, lng], zoom, { animate: true });
    }
  }, [hasCoords, lat, lng, zoom, map]);

  return null;
}

function PickerClickHandler({ enabled, onPick }) {
  useMapEvents({
    click: (e) => {
      if (enabled && onPick) {
        onPick(e.latlng.lat, e.latlng.lng);
      }
    },
  });
  return null;
}

function createPinIcon(color = "#5de6ff", label = "Exact Location") {
  const safeLabel = String(label || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  return L.divIcon({
    html: `
      <div style="position:relative;width:36px;height:44px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;">
        <div style="position:absolute;bottom:34px;left:50%;transform:translateX(-50%);padding:2px 8px;border-radius:999px;background:rgba(19,19,21,0.94);border:1px solid ${color};color:#fff;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.55);pointer-events:none;">
          ${safeLabel}
        </div>
        <div style="width:24px;height:24px;border-radius:50%;background:${color};border:3px solid #131315;box-shadow:0 0 18px ${color};display:flex;align-items:center;justify-content:center;cursor:grab;">
          <div style="width:7px;height:7px;border-radius:50%;background:#131315;"></div>
        </div>
        <div style="width:2px;height:10px;background:${color};border-radius:2px;"></div>
      </div>
    `,
    className: "",
    iconSize: [36, 44],
    iconAnchor: [18, 44],
    popupAnchor: [0, -44],
  });
}

export default function LiveLocationMapModal({
  isOpen,
  onClose,
  mode = "viewer", // "picker" | "viewer"
  latitude,
  longitude,
  accuracy = null,
  locationName = "",
  title = "Exact Report Location",
  subtitle = "",
  reportId = "",
  loading = false,
  error = "",
  onReDetect = null,
  onSelectCoords = null,
  contractorLocation = null,
}) {
  const hasLat =
    latitude !== null &&
    latitude !== undefined &&
    String(latitude).trim() !== "";
  const hasLng =
    longitude !== null &&
    longitude !== undefined &&
    String(longitude).trim() !== "";
  const latNum = hasLat ? Number(latitude) : NaN;
  const lngNum = hasLng ? Number(longitude) : NaN;
  const hasCoords = Number.isFinite(latNum) && Number.isFinite(lngNum);

  const primaryIcon = useMemo(
    () =>
      createPinIcon(
        "#5de6ff",
        mode === "picker" ? "Your Live Location" : "Reported Damage Site"
      ),
    [mode]
  );

  const contractorLabel =
    contractorLocation?.contractor_name ||
    contractorLocation?.contractor_id ||
    "Contractor Live";
  const contractorIcon = useMemo(
    () => createPinIcon("#4edea3", contractorLabel),
    [contractorLabel]
  );

  if (!isOpen) return null;

  const center = hasCoords ? [latNum, lngNum] : [19.076, 72.8777];
  const hasContractor =
    contractorLocation &&
    contractorLocation.latitude !== null &&
    contractorLocation.latitude !== undefined &&
    contractorLocation.longitude !== null &&
    contractorLocation.longitude !== undefined &&
    Number.isFinite(Number(contractorLocation.latitude)) &&
    Number.isFinite(Number(contractorLocation.longitude));

  const modalContent = (
    <div
      className="fixed inset-0 z-[9999] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="bg-[#161619] border border-white/15 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#5de6ff]/15 border border-[#5de6ff]/30 flex items-center justify-center flex-shrink-0">
              <MapPin className="w-4 h-4 text-[#5de6ff]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-extrabold text-white truncate">{title}</h3>
                {reportId && (
                  <span className="px-2 py-0.5 rounded bg-white/10 text-[10px] font-mono text-white/80">
                    {reportId}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-white/45 truncate">
                {subtitle ||
                  (mode === "picker"
                    ? "Your exact GPS pin will be shared with the Inspector & Contractor"
                    : "Exact GPS location pinned by citizen")}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/[0.04] hover:bg-white/10 text-white/60 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Map Body */}
        <div className="relative w-full bg-zinc-950" style={{ height: "380px" }}>
          <MapContainer
            center={center}
            zoom={hasCoords ? 17 : 13}
            style={{ height: "380px", width: "100%" }}
          >
            <MapController
              lat={center[0]}
              lng={center[1]}
              zoom={hasCoords ? 17 : 13}
              hasCoords={hasCoords}
            />
            <PickerClickHandler
              enabled={mode === "picker"}
              onPick={(newLat, newLng) => {
                onSelectCoords?.(newLat, newLng);
              }}
            />
            <TileLayer
              url="https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"
              maxZoom={20}
            />

            {hasCoords && (
              <>
                {Number.isFinite(Number(accuracy)) && Number(accuracy) > 0 && (
                  <Circle
                    center={[latNum, lngNum]}
                    radius={Math.min(Number(accuracy), 250)}
                    pathOptions={{
                      color: "#5de6ff",
                      fillColor: "#5de6ff",
                      fillOpacity: 0.14,
                      weight: 1.5,
                    }}
                  />
                )}
                <Marker
                  position={[latNum, lngNum]}
                  draggable={mode === "picker"}
                  icon={primaryIcon}
                  eventHandlers={
                    mode === "picker"
                      ? {
                          dragend: (e) => {
                            const pos = e.target.getLatLng();
                            onSelectCoords?.(pos.lat, pos.lng);
                          },
                        }
                      : undefined
                  }
                >
                  <Popup>
                    <div style={{ fontFamily: "system-ui, sans-serif", fontSize: 12 }}>
                      <strong>{locationName || "Pinned Location"}</strong>
                      <div style={{ fontFamily: "monospace", marginTop: 2 }}>
                        {latNum.toFixed(6)}, {lngNum.toFixed(6)}
                      </div>
                      {accuracy != null && (
                        <div style={{ color: "#0284c7" }}>
                          GPS Accuracy: ±{Math.round(Number(accuracy))} m
                        </div>
                      )}
                    </div>
                  </Popup>
                </Marker>
              </>
            )}

            {hasContractor && hasCoords && (
              <>
                <Polyline
                  positions={[
                    [
                      Number(contractorLocation.latitude),
                      Number(contractorLocation.longitude),
                    ],
                    [latNum, lngNum],
                  ]}
                  pathOptions={{ color: "#4edea3", weight: 2.5, dashArray: "6 6" }}
                />
                <Marker
                  position={[
                    Number(contractorLocation.latitude),
                    Number(contractorLocation.longitude),
                  ]}
                  icon={contractorIcon}
                />
              </>
            )}
          </MapContainer>

          {/* Loading overlay while acquiring GPS */}
          {loading && (
            <div className="absolute inset-0 z-[1000] bg-black/65 backdrop-blur-xs flex flex-col items-center justify-center gap-2.5">
              <Loader2 className="w-8 h-8 text-[#5de6ff] animate-spin" />
              <p className="text-xs font-bold text-white">
                Acquiring exact live GPS location...
              </p>
              <p className="text-[11px] text-white/50">
                Please allow browser Location permission if prompted
              </p>
            </div>
          )}

          {/* Floating Re-detect / Google Maps buttons */}
          <div className="absolute top-3 right-3 z-[1000] flex items-center gap-2">
            {mode === "picker" && onReDetect && (
              <button
                type="button"
                onClick={onReDetect}
                disabled={loading}
                className="px-3 py-2 rounded-xl bg-zinc-950/90 border border-[#5de6ff]/40 text-[#5de6ff] text-xs font-bold flex items-center gap-1.5 hover:bg-zinc-900 shadow-lg cursor-pointer"
              >
                <Crosshair className="w-3.5 h-3.5" />
                Re-Detect Live GPS
              </button>
            )}
            {hasCoords && (
              <a
                href={`https://www.google.com/maps?q=${latNum},${lngNum}`}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-2 rounded-xl bg-zinc-950/90 border border-white/15 text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-zinc-900 shadow-lg"
              >
                <ExternalLink className="w-3.5 h-3.5 text-[#4edea3]" />
                Google Maps
              </a>
            )}
          </div>
        </div>

        {/* Footer info & actions */}
        <div className="p-4 bg-[#131315] border-t border-white/10 space-y-3">
          {error && (
            <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/25 text-xs text-red-300 font-medium">
              {error}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-bold text-white truncate">
                  {locationName ||
                    (hasCoords ? "Live GPS Location Pinned" : "No GPS fix yet")}
                </span>
                {hasContractor && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#4edea3]/15 text-[#4edea3] border border-[#4edea3]/30 flex items-center gap-1">
                    <Radio className="w-3 h-3 animate-pulse" /> Contractor GPS Shown
                  </span>
                )}
              </div>
              {hasCoords && (
                <p className="text-[11px] font-mono text-[#5de6ff]">
                  Exact Coordinates: {latNum.toFixed(6)}, {lngNum.toFixed(6)}
                  {accuracy != null ? ` · Accuracy ±${Math.round(Number(accuracy))}m` : ""}
                </p>
              )}
              {mode === "picker" && (
                <p className="text-[10px] text-white/40">
                  Tip: Click anywhere on the map or drag the blue pin to point to the exact damage spot.
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              {mode === "picker" ? (
                <button
                  type="button"
                  onClick={onClose}
                  disabled={!hasCoords || loading}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#5de6ff] to-[#4edea3] text-[#0a1a0a] font-extrabold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <CheckCircle className="w-4 h-4" /> Confirm Exact Location
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
                >
                  Close Map
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined") {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
}

export function InlineLocationPreviewMap({
  latitude,
  longitude,
  accuracy = null,
  onOpenModal,
}) {
  const hasLat =
    latitude !== null &&
    latitude !== undefined &&
    String(latitude).trim() !== "";
  const hasLng =
    longitude !== null &&
    longitude !== undefined &&
    String(longitude).trim() !== "";
  const latNum = hasLat ? Number(latitude) : NaN;
  const lngNum = hasLng ? Number(longitude) : NaN;
  const hasCoords = Number.isFinite(latNum) && Number.isFinite(lngNum);

  const previewIcon = useMemo(
    () => createPinIcon("#5de6ff", "Exact Location"),
    []
  );

  if (!hasCoords) return null;

  return (
    <div className="mt-2 rounded-xl overflow-hidden border border-[#5de6ff]/30 bg-zinc-950 relative">
      <div style={{ height: "170px", width: "100%" }}>
        <MapContainer
          center={[latNum, lngNum]}
          zoom={17}
          zoomControl={false}
          dragging={false}
          scrollWheelZoom={false}
          doubleClickZoom={false}
          style={{ height: "170px", width: "100%" }}
        >
          <MapController lat={latNum} lng={lngNum} zoom={17} hasCoords={true} />
          <TileLayer
            url="https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"
            maxZoom={20}
          />
          {Number.isFinite(Number(accuracy)) && Number(accuracy) > 0 && (
            <Circle
              center={[latNum, lngNum]}
              radius={Math.min(Number(accuracy), 250)}
              pathOptions={{
                color: "#5de6ff",
                fillColor: "#5de6ff",
                fillOpacity: 0.14,
                weight: 1.5,
              }}
            />
          )}
          <Marker position={[latNum, lngNum]} icon={previewIcon} />
        </MapContainer>
      </div>
      {onOpenModal && (
        <button
          type="button"
          onClick={onOpenModal}
          className="absolute bottom-2.5 right-2.5 z-[500] px-3 py-1.5 rounded-lg bg-zinc-950/90 border border-[#5de6ff]/40 text-[#5de6ff] text-[11px] font-bold hover:bg-zinc-900 shadow-lg cursor-pointer"
        >
          Click to Adjust Pin ↗
        </button>
      )}
    </div>
  );
}
