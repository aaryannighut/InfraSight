"""
Live Contractor Location Tracking module for INFRASIGHT.
Manages validated GPS location state and WebSocket broadcasts to the Inspector Dashboard.
"""

import math
from datetime import datetime, timezone
from typing import Optional

from fastapi import HTTPException, WebSocket
from pydantic import BaseModel, Field

from auth import get_contractor_details


class ContractorLocationPayload(BaseModel):
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    work_order_id: str = Field(..., min_length=1)
    accuracy: Optional[float] = Field(default=None, ge=0.0)
    heading: Optional[float] = None
    speed: Optional[float] = None
    timestamp: Optional[str] = None


class StopLocationPayload(BaseModel):
    work_order_id: Optional[str] = None
    reason: Optional[str] = "contractor_stopped"


class LocationConnectionManager:
    """Tracks live WebSocket connections for inspectors and contractors."""

    def __init__(self):
        self.inspector_connections: set[WebSocket] = set()
        self.contractor_connections: dict[str, WebSocket] = {}

    async def connect_inspector(self, ws: WebSocket):
        await ws.accept()
        self.inspector_connections.add(ws)

    def disconnect_inspector(self, ws: WebSocket):
        self.inspector_connections.discard(ws)

    async def connect_contractor(self, username: str, ws: WebSocket):
        await ws.accept()
        self.contractor_connections[username] = ws

    def disconnect_contractor(self, username: str, ws: WebSocket):
        if self.contractor_connections.get(username) is ws:
            self.contractor_connections.pop(username, None)

    async def broadcast_to_inspectors(self, message: dict):
        dead: list[WebSocket] = []
        for ws in list(self.inspector_connections):
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.inspector_connections.discard(ws)


location_ws_manager = LocationConnectionManager()


def find_report_by_id(report_id: str, citizen_reports: list, detection_store: list) -> Optional[dict]:
    for r in citizen_reports:
        if isinstance(r, dict) and r.get("id") == report_id:
            return r
    for r in detection_store:
        if isinstance(r, dict) and r.get("id") == report_id:
            return r
    return None


def is_work_order_active_for_tracking(report: dict) -> bool:
    if not report:
        return False
    status = str(report.get("status") or "").lower().strip()
    decision = str(report.get("contractor_decision") or "").lower().strip()
    if status in ("fixed", "completed", "declined") or decision in ("completed", "declined"):
        return False
    return True


def validate_contractor_work_order(
    contractor_username: str,
    work_order_id: str,
    citizen_reports: list,
    detection_store: list,
) -> dict:
    report = find_report_by_id(work_order_id, citizen_reports, detection_store)
    if not report:
        raise HTTPException(404, f"Work order {work_order_id} not found")

    assigned_to = str(report.get("assigned_to") or "").strip().lower()
    clean_user = (contractor_username or "").strip().lower()
    if not assigned_to:
        raise HTTPException(403, "Work order is not assigned to any contractor")
    if assigned_to != clean_user and clean_user != "contractor":
        raise HTTPException(403, "Work order is assigned to a different contractor")

    if not is_work_order_active_for_tracking(report):
        raise HTTPException(400, "Cannot track location for a completed or declined work order")

    return report


def _extract_report_location(report: dict) -> dict:
    loc = report.get("location")
    if isinstance(loc, dict):
        return {
            "name": loc.get("name") or report.get("location_name") or "Work Site",
            "latitude": loc.get("latitude"),
            "longitude": loc.get("longitude"),
        }
    return {
        "name": report.get("location_name") or (str(loc) if loc else "Work Site"),
        "latitude": report.get("latitude"),
        "longitude": report.get("longitude"),
    }


def upsert_contractor_location(
    contractor_locations: dict[str, dict],
    contractor_user: dict,
    payload: ContractorLocationPayload,
    report: dict,
) -> dict:
    lat = float(payload.latitude)
    lng = float(payload.longitude)
    if not (math.isfinite(lat) and math.isfinite(lng)):
        raise HTTPException(400, "Invalid GPS coordinates")

    username = (contractor_user.get("sub") or contractor_user.get("username") or "").strip().lower()
    if not username:
        raise HTTPException(401, "Invalid contractor identity")

    details = get_contractor_details(username)
    now_iso = datetime.now(timezone.utc).isoformat()
    existing = contractor_locations.get(username, {})
    same_active_order = existing.get("is_active") and existing.get("work_order_id") == report.get("id")

    loc_info = _extract_report_location(report)
    detections = report.get("detections") or []
    damage_type = report.get("damage_type") or (
        detections[0].get("display_name", "Infrastructure Repair")
        if detections and isinstance(detections[0], dict)
        else "Infrastructure Repair"
    )

    accuracy = None
    if payload.accuracy is not None and math.isfinite(float(payload.accuracy)):
        accuracy = round(float(payload.accuracy), 1)

    heading = None
    if payload.heading is not None and math.isfinite(float(payload.heading)):
        heading = round(float(payload.heading), 1)

    speed = None
    if payload.speed is not None and math.isfinite(float(payload.speed)):
        speed = round(float(payload.speed), 2)

    record = {
        "contractor_id": username,
        "contractor_name": details.get("name") or contractor_user.get("name") or username,
        "company": details.get("company", ""),
        "work_order_id": report.get("id"),
        "work_order_location": loc_info["name"],
        "work_order_lat": loc_info["latitude"],
        "work_order_lng": loc_info["longitude"],
        "work_order_status": report.get("status", "assigned"),
        "work_order_damage_type": damage_type,
        "latitude": round(lat, 7),
        "longitude": round(lng, 7),
        "accuracy": accuracy,
        "heading": heading,
        "speed": speed,
        "is_active": True,
        "started_at": existing.get("started_at") if same_active_order else now_iso,
        "updated_at": now_iso,
        "client_timestamp": payload.timestamp,
    }
    contractor_locations[username] = record
    return record


def stop_contractor_location(
    contractor_locations: dict[str, dict],
    contractor_username: str,
    reason: str = "contractor_stopped",
) -> Optional[dict]:
    username = (contractor_username or "").strip().lower()
    existing = contractor_locations.get(username)
    if not existing:
        return None
    now_iso = datetime.now(timezone.utc).isoformat()
    existing["is_active"] = False
    existing["stopped_at"] = now_iso
    existing["stop_reason"] = reason or "contractor_stopped"
    return existing


def get_active_contractor_locations(
    contractor_locations: dict[str, dict],
    citizen_reports: list,
    detection_store: list,
) -> tuple[list[dict], bool]:
    """Return active contractor locations, auto-stopping any whose work order completed."""
    active: list[dict] = []
    changed = False
    for username, rec in list(contractor_locations.items()):
        if not isinstance(rec, dict) or not rec.get("is_active"):
            continue
        wo_id = rec.get("work_order_id")
        report = find_report_by_id(wo_id, citizen_reports, detection_store) if wo_id else None
        if not report or not is_work_order_active_for_tracking(report):
            stop_contractor_location(contractor_locations, username, "work_order_completed")
            changed = True
            continue
        rec["work_order_status"] = report.get("status", rec.get("work_order_status", "assigned"))
        active.append(rec)

    active.sort(key=lambda r: r.get("updated_at") or "", reverse=True)
    return active, changed
