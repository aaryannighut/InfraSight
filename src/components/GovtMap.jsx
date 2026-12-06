import React, { useState, useEffect, useRef, useMemo } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap, useMapEvents } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, CheckCircle, Clock, AlertTriangle, Eye, MapPin, Camera, Send,
  Loader2, MapPinPlus, Navigation, Radio, Wrench, UserCheck
} from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  API_URL,
  getAuthToken,
  getWebSocketUrl,
  MAP_REPORT_STATUS_META,
  normalizeReportStatus,
  formatRelativeTime,
} from '@/lib/locationTracking';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function FlyTo({ center }) {
  const map = useMap();
  useEffect(() => {
    if (center && Array.isArray(center) && Number.isFinite(center[0]) && Number.isFinite(center[1])) {
      map.flyTo(center, 15, { duration: 0.8 });
    }
  }, [center, map]);
  return null;
}

function MapClickHandler({ onMapClick }) {
  useMapEvents({ click: (e) => onMapClick({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  return null;
}

function createContractorIcon(contractor, isSelected) {
  const safeName = escapeHtml(contractor.contractor_name || contractor.contractor_id || 'Contractor');
  const safeOrder = escapeHtml(contractor.work_order_id || '');
  const ringBorder = isSelected ? '#ffffff' : '#4edea3';

  return L.divIcon({
    html: `
      <div style="position:relative;display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%);pointer-events:auto;">
        <div style="position:relative;width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,#0f2922,#133b35);border:2.5px solid ${ringBorder};box-shadow:0 0 16px rgba(78,222,163,0.65);display:flex;align-items:center;justify-content:center;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#4edea3" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/>
            <path d="M15 18H9"/>
            <path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/>
            <circle cx="17" cy="18" r="2"/>
            <circle cx="7" cy="18" r="2"/>
          </svg>
          <span style="position:absolute;top:-4px;right:-4px;width:10px;height:10px;border-radius:50%;background:#4edea3;border:2px solid #131315;box-shadow:0 0 8px #4edea3;"></span>
        </div>
        <div style="margin-top:3px;padding:1px 6px;border-radius:6px;background:rgba(19,19,21,0.92);border:1px solid rgba(78,222,163,0.45);color:#e5e1e4;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.5);">
          ${safeName}${safeOrder ? ` · <span style="color:#5de6ff">${safeOrder}</span>` : ''}
        </div>
      </div>
    `,
    className: '',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    popupAnchor: [0, -22],
  });
}

export default function GovtMap() {
  const [reports, setReports] = useState([]);
  const [contractors, setContractors] = useState([]);
  const [showContractors, setShowContractors] = useState(true);
  const [selected, setSelected] = useState(null);
  const [selectedContractor, setSelectedContractor] = useState(null);
  const [filter, setFilter] = useState('all');
  const [flyTo, setFlyTo] = useState(null);
  const [updating, setUpdating] = useState(false);
  const [quickReport, setQuickReport] = useState(null);
  const [qSector, setQSector] = useState(null);
  const [qDesc, setQDesc] = useState('');
  const [qFile, setQFile] = useState(null);
  const [qSubmitting, setQSubmitting] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const qFileRef = useRef(null);

  const fetchReports = () => {
    fetch(`${API_URL}/admin/reports/map`)
      .then((r) => r.json())
      .then((d) => {
        if (d.reports) setReports(d.reports);
      })
      .catch(() => {});
  };

  const fetchContractorLocations = () => {
    const token = getAuthToken();
    if (!token) return;
    fetch(`${API_URL}/inspector/contractor-locations`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && Array.isArray(d.contractors)) {
          setContractors(d.contractors);
        }
      })
      .catch(() => {});
  };

  // Poll reports + fallback poll for contractor locations
  useEffect(() => {
    fetchReports();
    fetchContractorLocations();
    const reportInterval = setInterval(fetchReports, 10000);
    const contractorInterval = setInterval(fetchContractorLocations, 8000);
    const clockInterval = setInterval(() => setClockNow(Date.now()), 5000);
    return () => {
      clearInterval(reportInterval);
      clearInterval(contractorInterval);
      clearInterval(clockInterval);
    };
  }, []);

  // WebSocket subscription for instant live contractor location updates
  useEffect(() => {
    const token = getAuthToken();
    if (!token) return;

    let ws = null;
    let reconnectTimer = null;
    let pingInterval = null;
    let cancelled = false;

    const connect = () => {
      if (cancelled) return;
      try {
        ws = new WebSocket(
          getWebSocketUrl(`/ws/inspector/locations?token=${encodeURIComponent(token)}`)
        );

        ws.onopen = () => {
          setWsConnected(true);
          pingInterval = setInterval(() => {
            if (ws && ws.readyState === WebSocket.OPEN) {
              ws.send('ping');
            }
          }, 25000);
        };

        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(evt.data);
            if (
              (msg.type === 'snapshot' ||
                msg.type === 'location_update' ||
                msg.type === 'location_stopped') &&
              Array.isArray(msg.active_contractors)
            ) {
              setContractors(msg.active_contractors);
              setSelectedContractor((prev) => {
                if (!prev) return null;
                return (
                  msg.active_contractors.find(
                    (c) => c.contractor_id === prev.contractor_id
                  ) || null
                );
              });
            }
          } catch {
            // ignore
          }
        };

        ws.onclose = () => {
          setWsConnected(false);
          if (pingInterval) clearInterval(pingInterval);
          if (!cancelled) {
            reconnectTimer = setTimeout(connect, 4000);
          }
        };

        ws.onerror = () => {
          // onclose handles reconnect
        };
      } catch {
        setWsConnected(false);
      }
    };

    connect();

    return () => {
      cancelled = true;
      setWsConnected(false);
      if (pingInterval) clearInterval(pingInterval);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  // Keep selected report synced with latest fetched data
  useEffect(() => {
    if (!selected) return;
    const fresh = reports.find((r) => r.id === selected.id);
    if (fresh) setSelected(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reports]);

  const validReports = useMemo(
    () =>
      reports.filter((r) => {
        const lat = Number(r.latitude);
        const lng = Number(r.longitude);
        return Number.isFinite(lat) && Number.isFinite(lng);
      }),
    [reports]
  );

  const filtered = useMemo(() => {
    if (filter === 'all') return validReports;
    return validReports.filter((r) => normalizeReportStatus(r.status) === filter);
  }, [validReports, filter]);

  const counts = useMemo(
    () => ({
      all: validReports.length,
      submitted: validReports.filter((r) => normalizeReportStatus(r.status) === 'submitted').length,
      assigned: validReports.filter((r) => normalizeReportStatus(r.status) === 'assigned').length,
      in_progress: validReports.filter((r) => normalizeReportStatus(r.status) === 'in_progress').length,
      fixed: validReports.filter((r) => normalizeReportStatus(r.status) === 'fixed').length,
    }),
    [validReports]
  );

  const updateStatus = async (reportId, newStatus) => {
    setUpdating(true);
    try {
      const fd = new FormData();
      fd.append('status', newStatus);
      fd.append('note', `Status updated to ${newStatus} by inspector`);
      await fetch(`${API_URL}/admin/reports/${reportId}/status`, { method: 'PATCH', body: fd });
      setReports((prev) => prev.map((r) => (r.id === reportId ? { ...r, status: newStatus } : r)));
      setSelected((prev) => (prev?.id === reportId ? { ...prev, status: newStatus } : prev));
      fetchContractorLocations();
    } catch (e) {
      console.error('Failed to update status', e);
    }
    setUpdating(false);
  };

  const daysAgo = (ts) => {
    const d = Math.floor((Date.now() - new Date(ts).getTime()) / 86400000);
    return d === 0 ? 'Today' : d === 1 ? '1 day ago' : `${d} days ago`;
  };

  return (
    <motion.div className="h-full flex" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      {/* Map */}
      <div className="flex-1 relative">
        {/* Header overlay */}
        <div className="absolute top-0 left-0 right-0 z-[1000] px-4 pt-3 pb-2 bg-gradient-to-b from-zinc-950 via-zinc-950/90 to-transparent pointer-events-none">
          <div className="flex items-center justify-between mb-2 pointer-events-auto">
            <div>
              <h3 className="text-base font-extrabold text-white tracking-tight">
                Dynamic Infrastructure &amp; Contractor Live Map
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20">
                <div className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span className="text-[10px] text-emerald-400 font-bold">
                  {wsConnected ? 'LIVE WS' : 'LIVE'} · {validReports.length} reports · {contractors.length} active crew
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pointer-events-auto">
            {[
              { key: 'all', label: 'All', count: counts.all },
              { key: 'submitted', label: 'Submitted', count: counts.submitted, color: MAP_REPORT_STATUS_META.submitted.color },
              { key: 'assigned', label: 'Assigned', count: counts.assigned, color: MAP_REPORT_STATUS_META.assigned.color },
              { key: 'in_progress', label: 'In Progress', count: counts.in_progress, color: MAP_REPORT_STATUS_META.in_progress.color },
              { key: 'fixed', label: 'Fixed', count: counts.fixed, color: MAP_REPORT_STATUS_META.fixed.color },
            ].map((f) => (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-all cursor-pointer ${
                  filter === f.key
                    ? 'bg-zinc-800 text-white border border-white/15'
                    : 'bg-zinc-900/70 text-zinc-400 hover:text-white border border-transparent'
                }`}
              >
                {f.color && <span className="w-2 h-2 rounded-full" style={{ background: f.color }} />}
                <span>{f.label}</span>
                <span className="text-zinc-400 font-mono">({f.count})</span>
              </button>
            ))}

            {/* Active Contractors Layer Toggle */}
            <button
              onClick={() => setShowContractors((v) => !v)}
              className={`ml-auto flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer border ${
                showContractors
                  ? 'bg-[#4edea3]/15 text-[#4edea3] border-[#4edea3]/40'
                  : 'bg-zinc-900/70 text-zinc-500 border-white/10'
              }`}
            >
              <Navigation className="w-3 h-3" />
              <span>Contractors ({contractors.length})</span>
            </button>
          </div>
        </div>

        <MapContainer center={[19.035, 73.035]} zoom={13} className="h-full w-full" zoomControl={false}>
          <FlyTo center={flyTo} />
          <MapClickHandler
            onMapClick={(loc) => {
              setSelected(null);
              setSelectedContractor(null);
              setQuickReport(loc);
              setQSector(null);
              setQDesc('');
              setQFile(null);
            }}
          />

          {quickReport && (
            <Marker
              position={[quickReport.lat, quickReport.lng]}
              icon={L.divIcon({
                html: '<div style="width:18px;height:18px;background:#5de6ff;border-radius:50%;border:3px solid #131315;box-shadow:0 0 12px #5de6ff88"></div>',
                className: '',
                iconSize: [18, 18],
                iconAnchor: [9, 9],
              })}
            />
          )}

          <TileLayer
            url="https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"
            maxZoom={20}
            subdomains={['mt0', 'mt1', 'mt2', 'mt3']}
          />

          {/* Damage Report Markers (Clustered) */}
          <MarkerClusterGroup
            chunkedLoading
            maxClusterRadius={35}
            iconCreateFunction={(cluster) => {
              const count = cluster.getChildCount();
              return L.divIcon({
                html: `<div style="background:#4edea3;color:#002113;width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:12px;border:2px solid #131315;box-shadow:0 0 10px rgba(78,222,163,0.4)">${count}</div>`,
                className: '',
                iconSize: [32, 32],
              });
            }}
          >
            {filtered.map((r) => {
              const normStatus = normalizeReportStatus(r.status);
              const cfg = MAP_REPORT_STATUS_META[normStatus] || MAP_REPORT_STATUS_META.submitted;
              const isSelected = selected?.id === r.id;
              const size = isSelected ? 16 : 12;
              const lat = Number(r.latitude);
              const lng = Number(r.longitude);
              const icon = L.divIcon({
                html: `<div style="width:${size}px;height:${size}px;background:${cfg.color};border-radius:50%;border:2px solid ${isSelected ? '#fff' : '#131315'};box-shadow:0 0 8px ${cfg.color}88"></div>`,
                className: '',
                iconSize: [size, size],
                iconAnchor: [size / 2, size / 2],
              });
              return (
                <Marker
                  key={r.id}
                  position={[lat, lng]}
                  icon={icon}
                  eventHandlers={{
                    click: () => {
                      setSelectedContractor(null);
                      setQuickReport(null);
                      setSelected(r);
                      setFlyTo([lat, lng]);
                    },
                  }}
                />
              );
            })}
          </MarkerClusterGroup>

          {/* Active Contractor Live Markers (Unclustered, Distinct Icon) */}
          {showContractors &&
            contractors.map((c) => {
              const cLat = Number(c.latitude);
              const cLng = Number(c.longitude);
              if (!Number.isFinite(cLat) || !Number.isFinite(cLng)) return null;
              const isSel = selectedContractor?.contractor_id === c.contractor_id;
              const woLat = Number(c.work_order_lat);
              const woLng = Number(c.work_order_lng);
              const hasSiteCoords = Number.isFinite(woLat) && Number.isFinite(woLng);

              return (
                <React.Fragment key={`contractor-${c.contractor_id}`}>
                  {isSel && hasSiteCoords && (
                    <Polyline
                      positions={[
                        [cLat, cLng],
                        [woLat, woLng],
                      ]}
                      pathOptions={{
                        color: '#5de6ff',
                        weight: 2.5,
                        dashArray: '6 6',
                        opacity: 0.85,
                      }}
                    />
                  )}
                  <Marker
                    position={[cLat, cLng]}
                    icon={createContractorIcon(c, isSel)}
                    zIndexOffset={1000}
                    eventHandlers={{
                      click: () => {
                        setSelected(null);
                        setQuickReport(null);
                        setSelectedContractor(c);
                        setFlyTo([cLat, cLng]);
                      },
                    }}
                  >
                    <Popup className="infrasight-popup">
                      <div style={{ minWidth: 205, fontFamily: 'system-ui, sans-serif' }}>
                        <div style={{ fontWeight: 800, fontSize: 13, color: '#0f172a', marginBottom: 2 }}>
                          {c.contractor_name || c.contractor_id}
                        </div>
                        <div style={{ fontSize: 11, color: '#475569', marginBottom: 6 }}>
                          @{c.contractor_id} {c.company ? `· ${c.company}` : ''}
                        </div>
                        <div style={{ fontSize: 11, color: '#0f172a', marginBottom: 3 }}>
                          <strong>Work Order:</strong> {c.work_order_id} ({String(c.work_order_status || 'assigned').replace('_', ' ')})
                        </div>
                        <div style={{ fontSize: 11, color: '#334155', marginBottom: 3 }}>
                          <strong>Site:</strong> {c.work_order_location || 'Assigned Site'}
                        </div>
                        <div style={{ fontSize: 11, color: '#334155', marginBottom: 3 }}>
                          <strong>GPS:</strong> {cLat.toFixed(5)}, {cLng.toFixed(5)}
                          {c.accuracy != null ? ` (±${Math.round(c.accuracy)}m)` : ''}
                        </div>
                        <div style={{ fontSize: 11, color: '#059669', fontWeight: 700 }}>
                          Updated {formatRelativeTime(c.updated_at, clockNow)}
                        </div>
                      </div>
                    </Popup>
                  </Marker>
                </React.Fragment>
              );
            })}
        </MapContainer>

        {/* Active Contractors Live Pill Bar (Bottom Left when Quick Report isn't open) */}
        {showContractors && contractors.length > 0 && !quickReport && (
          <div className="absolute bottom-4 left-4 z-[1000] max-w-sm bg-zinc-950/90 backdrop-blur-xl border border-emerald-500/25 rounded-xl p-3 space-y-2 shadow-2xl">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[11px] font-bold text-[#4edea3] flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 animate-pulse" /> Active Field Contractors ({contractors.length})
              </span>
            </div>
            <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
              {contractors.map((c) => {
                const isSel = selectedContractor?.contractor_id === c.contractor_id;
                return (
                  <button
                    key={c.contractor_id}
                    onClick={() => {
                      setSelected(null);
                      setSelectedContractor(c);
                      setFlyTo([Number(c.latitude), Number(c.longitude)]);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-lg border transition-all flex items-center justify-between gap-3 cursor-pointer ${
                      isSel
                        ? 'bg-[#4edea3]/15 border-[#4edea3]/40'
                        : 'bg-white/[0.03] border-white/[0.06] hover:border-white/20'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">
                        {c.contractor_name || c.contractor_id}
                      </p>
                      <p className="text-[10px] text-zinc-400 truncate">
                        Order <span className="text-[#5de6ff] font-mono">{c.work_order_id}</span> · {c.work_order_location || 'Site'}
                      </p>
                    </div>
                    <span className="text-[10px] font-semibold text-[#4edea3] whitespace-nowrap">
                      {formatRelativeTime(c.updated_at, clockNow)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Map Legend (Bottom Right of Map) */}
        <div className="absolute bottom-4 right-4 z-[1000] bg-zinc-950/90 backdrop-blur-xl border border-white/10 rounded-xl px-3 py-2.5 space-y-1.5 shadow-xl">
          <p className="text-[9px] uppercase tracking-wider font-bold text-zinc-500">Map Legend</p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[10px]">
            {['submitted', 'assigned', 'in_progress', 'fixed'].map((key) => {
              const meta = MAP_REPORT_STATUS_META[key];
              return (
                <div key={key} className="flex items-center gap-1.5 text-zinc-300">
                  <span className="w-2.5 h-2.5 rounded-full border border-zinc-900" style={{ background: meta.color }} />
                  <span>{meta.label}</span>
                </div>
              );
            })}
            <div className="col-span-2 flex items-center gap-1.5 text-[#4edea3] font-semibold pt-0.5 border-t border-white/10 mt-0.5">
              <span className="w-2.5 h-2.5 rounded-[3px] bg-[#133b35] border border-[#4edea3]" />
              <span>Active Contractor (Live GPS)</span>
            </div>
          </div>
        </div>

        {validReports.length === 0 && contractors.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center z-[999] pointer-events-none">
            <div className="text-center">
              <MapPin className="w-10 h-10 text-zinc-700 mx-auto mb-3" />
              <p className="text-sm text-zinc-500 font-medium">No citizen reports yet</p>
              <p className="text-xs text-zinc-600">Reports from the public app will appear here</p>
            </div>
          </div>
        )}
      </div>

      {/* Quick report from map click */}
      <AnimatePresence>
        {quickReport && !selected && !selectedContractor && (
          <motion.div
            initial={{ y: 200, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 200, opacity: 0 }}
            className="absolute bottom-4 left-4 z-[1001] w-80"
          >
            <div className="bg-zinc-900/95 backdrop-blur-xl rounded-xl border border-zinc-800/30 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <MapPinPlus className="w-4 h-4 text-cyan-400" />
                  <span className="text-xs font-bold text-white">Quick Report</span>
                </div>
                <button onClick={() => setQuickReport(null)} className="text-zinc-500 hover:text-white"><X className="w-4 h-4" /></button>
              </div>
              <p className="text-[10px] text-zinc-500 font-mono">📍 {quickReport.lat.toFixed(5)}, {quickReport.lng.toFixed(5)}</p>

              {!qSector ? (
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { id: 'road', emoji: '🛣️', label: 'Road' },
                    { id: 'building', emoji: '🏢', label: 'Building' },
                    { id: 'pipeline', emoji: '🔧', label: 'Pipeline' },
                    { id: 'bridge', emoji: '🌉', label: 'Bridge' },
                  ].map((s) => (
                    <button
                      key={s.id}
                      onClick={() => setQSector(s.id)}
                      className="py-2 rounded-lg bg-zinc-800/50 text-center hover:bg-emerald-500/10 transition-colors"
                    >
                      <span className="text-base block">{s.emoji}</span>
                      <span className="text-[8px] text-zinc-500">{s.label}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 text-[10px] font-bold">
                      {qSector === 'road' ? '🛣️' : qSector === 'building' ? '🏢' : qSector === 'pipeline' ? '🔧' : '🌉'} {qSector}
                    </span>
                    <button onClick={() => setQSector(null)} className="text-[10px] text-zinc-500 underline">change</button>
                  </div>
                  <button
                    onClick={() => qFileRef.current?.click()}
                    className="w-full py-2 rounded-lg bg-zinc-800/50 text-xs text-zinc-400 flex items-center justify-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" /> {qFile ? '✓ Photo ready' : 'Add photo'}
                  </button>
                  <input ref={qFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => setQFile(e.target.files?.[0])} />
                  <input
                    type="text"
                    value={qDesc}
                    onChange={(e) => setQDesc(e.target.value)}
                    placeholder="Description"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/50 text-xs text-white outline-none placeholder-zinc-600"
                  />
                  <motion.button
                    onClick={async () => {
                      if (!qFile) return;
                      setQSubmitting(true);
                      const fd = new FormData();
                      fd.append('file', qFile);
                      fd.append('latitude', quickReport.lat);
                      fd.append('longitude', quickReport.lng);
                      fd.append('sector', qSector);
                      fd.append('description', qDesc || 'Admin quick report');
                      fd.append('reporter_name', 'Inspector');
                      fd.append('location_name', 'Admin map report');
                      try {
                        await fetch(`${API_URL}/public/report`, { method: 'POST', body: fd });
                        fetchReports();
                        setQuickReport(null);
                      } catch { /* silent */ }
                      setQSubmitting(false);
                    }}
                    disabled={!qFile || qSubmitting}
                    className={`w-full py-2.5 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 ${
                      qFile ? 'bg-emerald-500 text-black' : 'bg-zinc-800 text-zinc-600'
                    }`}
                    whileTap={qFile ? { scale: 0.97 } : {}}
                  >
                    {qSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <><Send className="w-3.5 h-3.5" /> Submit</>}
                  </motion.button>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Right panel — selected active contractor detail */}
      <AnimatePresence>
        {selectedContractor && !selected && (
          <motion.div
            initial={{ x: 350, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 350, opacity: 0 }}
            transition={{ type: 'spring', damping: 25 }}
            className="w-[360px] bg-zinc-900/95 backdrop-blur-xl border-l border-zinc-800/30 overflow-y-auto"
          >
            <div className="flex justify-between items-center px-4 py-3 border-b border-zinc-800/20">
              <span className="text-xs text-[#4edea3] font-bold flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 animate-pulse" /> LIVE CONTRACTOR TRACKER
              </span>
              <button onClick={() => setSelectedContractor(null)} className="p-1 rounded-lg hover:bg-zinc-800 text-zinc-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4">
              <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-xl p-4 space-y-1">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-extrabold text-white">
                    {selectedContractor.contractor_name || selectedContractor.contractor_id}
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300">
                    ACTIVE
                  </span>
                </div>
                <p className="text-xs text-zinc-400 font-mono">@{selectedContractor.contractor_id}</p>
                {selectedContractor.company && (
                  <p className="text-xs text-zinc-400">{selectedContractor.company}</p>
                )}
              </div>

              <div className="bg-zinc-800/30 rounded-xl p-3.5 space-y-2">
                <p className="text-[10px] text-zinc-500 uppercase tracking-wider font-bold">Assigned Work Order</p>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold text-[#5de6ff]">{selectedContractor.work_order_id}</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-cyan-500/15 text-cyan-300">
                    {String(selectedContractor.work_order_status || 'assigned').replace('_', ' ')}
                  </span>
                </div>
                <p className="text-xs text-white font-semibold">
                  {selectedContractor.work_order_location || 'Assigned Repair Site'}
                </p>
                {selectedContractor.work_order_damage_type && (
                  <p className="text-[11px] text-zinc-400">{selectedContractor.work_order_damage_type}</p>
                )}
                {Number.isFinite(Number(selectedContractor.work_order_lat)) &&
                  Number.isFinite(Number(selectedContractor.work_order_lng)) && (
                    <button
                      onClick={() => {
                        const match = validReports.find((r) => r.id === selectedContractor.work_order_id);
                        if (match) {
                          setSelectedContractor(null);
                          setSelected(match);
                          setFlyTo([Number(match.latitude), Number(match.longitude)]);
                        }
                      }}
                      className="mt-1 w-full py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-semibold text-[#5de6ff] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5" /> Inspect Assigned Damage Report
                    </button>
                  )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="bg-zinc-800/30 rounded-xl p-3">
                  <p className="text-[10px] text-zinc-500 uppercase tracking-wider font-bold mb-1">Last Updated</p>
                  <p className="text-sm font-bold text-[#4edea3]">
                    {formatRelativeTime(selectedContractor.updated_at, clockNow)}
                  </p>
                  <p className="text-[10px] text-zinc-500 mt-0.5">
                    {selectedContractor.updated_at
                      ? new Date(selectedContractor.updated_at).toLocaleTimeString()
                      : '—'}
                  </p>
                </div>
                <div className="bg-zinc-800/30 rounded-xl p-3">
                  <p className="text-[10px] text-zinc-500 uppercase tracking-wider font-bold mb-1">GPS Accuracy</p>
                  <p className="text-sm font-bold text-white">
                    {selectedContractor.accuracy != null ? `±${Math.round(selectedContractor.accuracy)} m` : 'Device GPS'}
                  </p>
                  <p className="text-[10px] text-zinc-500 mt-0.5 font-mono">
                    {Number(selectedContractor.latitude).toFixed(5)}, {Number(selectedContractor.longitude).toFixed(5)}
                  </p>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Right panel — selected report detail */}
      <AnimatePresence>
        {selected && (
          <motion.div
            initial={{ x: 350, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 350, opacity: 0 }}
            transition={{ type: 'spring', damping: 25 }}
            className="w-[360px] bg-zinc-900/95 backdrop-blur-xl border-l border-zinc-800/30 overflow-y-auto"
          >
            {/* Close */}
            <div className="flex justify-between items-center px-4 py-3 border-b border-zinc-800/20">
              <span className="text-xs text-zinc-500 font-mono">{selected.id}</span>
              <button onClick={() => setSelected(null)} className="p-1 rounded-lg hover:bg-zinc-800 text-zinc-500">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Photo */}
            {selected.annotated_image && (
              <div className="h-44 bg-zinc-950">
                <img
                  src={
                    selected.annotated_image.startsWith('data:')
                      ? selected.annotated_image
                      : `data:image/jpeg;base64,${selected.annotated_image}`
                  }
                  alt="Damage"
                  className="w-full h-full object-cover"
                />
              </div>
            )}

            <div className="p-4 space-y-4">
              {/* Type + Status */}
              {(() => {
                const norm = normalizeReportStatus(selected.status);
                const meta = MAP_REPORT_STATUS_META[norm] || MAP_REPORT_STATUS_META.submitted;
                return (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <h3 className="text-lg font-extrabold text-white">{selected.damage_type}</h3>
                      <span
                        className="px-2 py-0.5 rounded-full text-[10px] font-bold"
                        style={{ background: meta.bg, color: meta.color }}
                      >
                        {meta.label}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500">{selected.location_name} · {daysAgo(selected.timestamp)}</p>
                    {Number.isFinite(Number(selected.latitude)) && Number.isFinite(Number(selected.longitude)) && (
                      <div className="flex items-center justify-between gap-2 mt-1.5">
                        <span className="text-[10px] font-mono text-[#5de6ff]">
                          📍 {Number(selected.latitude).toFixed(6)}, {Number(selected.longitude).toFixed(6)}
                        </span>
                        <a
                          href={`https://www.google.com/maps?q=${Number(selected.latitude)},${Number(selected.longitude)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[10px] font-bold text-[#4edea3] hover:underline"
                        >
                          Open in Google Maps ↗
                        </a>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Assigned Contractor Info */}
              {selected.assigned_to && (
                <div className="bg-[#4edea3]/10 border border-[#4edea3]/25 rounded-xl p-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-[#4edea3]" />
                    <div>
                      <p className="text-[10px] text-[#4edea3] uppercase font-bold">Assigned Contractor</p>
                      <p className="text-xs text-white font-mono font-bold">@{selected.assigned_to}</p>
                    </div>
                  </div>
                  {contractors.find((c) => c.contractor_id === selected.assigned_to || c.work_order_id === selected.id) && (
                    <button
                      onClick={() => {
                        const activeC = contractors.find(
                          (c) => c.contractor_id === selected.assigned_to || c.work_order_id === selected.id
                        );
                        if (activeC) {
                          setSelected(null);
                          setSelectedContractor(activeC);
                          setFlyTo([Number(activeC.latitude), Number(activeC.longitude)]);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#4edea3] text-black text-[10px] font-extrabold cursor-pointer"
                    >
                      Locate Live
                    </button>
                  )}
                </div>
              )}

              {/* Reporter + Description */}
              <div className="bg-zinc-800/30 rounded-xl p-3">
                <p className="text-[10px] text-zinc-500 uppercase tracking-wider font-bold mb-1">Citizen Report</p>
                <p className="text-xs text-zinc-400">{selected.description || 'No description provided'}</p>
                <p className="text-[10px] text-zinc-600 mt-1.5">By {selected.reporter} · 👍 {selected.upvotes} upvotes</p>
              </div>

              {/* Severity + Cost */}
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-zinc-800/30 rounded-xl p-3">
                  <p className="text-[10px] text-zinc-500 uppercase tracking-wider font-bold mb-1">Severity</p>
                  <p className="text-2xl font-bold" style={{ color: selected.severity > 70 ? '#ff6b6b' : selected.severity > 40 ? '#ffa94d' : '#69db7c' }}>
                    {selected.severity?.toFixed(0)}%
                  </p>
                </div>
                <div className="bg-zinc-800/30 rounded-xl p-3">
                  <p className="text-[10px] text-zinc-500 uppercase tracking-wider font-bold mb-1">Est. Cost</p>
                  <p className="text-xl font-bold text-amber-400">₹{selected.cost_estimated?.toLocaleString('en-IN') || '—'}</p>
                </div>
              </div>

              {/* Repair method */}
              {selected.repair_method && (
                <div className="bg-zinc-800/30 rounded-xl p-3">
                  <p className="text-[10px] text-zinc-500 uppercase tracking-wider font-bold mb-1">Recommended Repair</p>
                  <p className="text-xs text-zinc-300 font-medium">{selected.repair_method}</p>
                </div>
              )}

              {/* ADMIN: Status update controls */}
              <div className="border-t border-zinc-800/30 pt-4">
                <p className="text-[10px] text-emerald-400/60 uppercase tracking-wider font-bold mb-3">🏛️ Admin Actions</p>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { status: 'acknowledged', label: 'Acknowledge', icon: Eye, color: '#ffa94d' },
                    { status: 'in_progress', label: 'In Progress', icon: Clock, color: '#74c0fc' },
                    { status: 'fixed', label: 'Mark Fixed', icon: CheckCircle, color: '#69db7c' },
                    { status: 'submitted', label: 'Reopen', icon: AlertTriangle, color: '#ff6b6b' },
                  ].map((action) => (
                    <motion.button
                      key={action.status}
                      onClick={() => updateStatus(selected.id, action.status)}
                      disabled={updating || selected.status === action.status}
                      className={`flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold transition-all ${
                        selected.status === action.status
                          ? 'bg-zinc-700/30 text-zinc-600 cursor-default'
                          : 'bg-zinc-800/50 hover:bg-zinc-700/50 text-zinc-300'
                      }`}
                      style={selected.status === action.status ? { borderColor: action.color, borderWidth: 1 } : {}}
                      whileTap={selected.status !== action.status ? { scale: 0.97 } : {}}
                    >
                      <action.icon className="w-3.5 h-3.5" style={{ color: action.color }} />
                      {action.label}
                    </motion.button>
                  ))}
                </div>
              </div>

              {/* Status history */}
              {selected.status_history?.length > 0 && (
                <div>
                  <p className="text-[10px] text-zinc-500 uppercase tracking-wider font-bold mb-2">Status History</p>
                  <div className="space-y-1.5">
                    {selected.status_history.map((h, i) => {
                      const hMeta = MAP_REPORT_STATUS_META[normalizeReportStatus(h.status)];
                      return (
                        <div key={i} className="flex items-center gap-2 text-[10px]">
                          <div className="w-1.5 h-1.5 rounded-full" style={{ background: hMeta?.color || '#666' }} />
                          <span className="text-zinc-400 font-medium">{h.status}</span>
                          <span className="text-zinc-600 ml-auto">{new Date(h.time).toLocaleTimeString()}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
