"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";
import { palette } from "@/lib/brand";
import { t } from "@/lib/i18n";

/**
 * All GPS points of a survey on a free OpenStreetMap map (D-52). Only the map tiles for the area shown are requested
 * from OpenStreetMap — no survey answers leave the system. Each point links to its submission; the submission page
 * has the "Open in Google Maps" button.
 */
export function SurveyMap({ points, hrefBase }: { points: { id: string; lat: number; lng: number }[]; hrefBase: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let map: import("leaflet").Map | null = null;
    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      if (cancelled || !box.current) return;
      map = L.map(box.current, { scrollWheelZoom: false });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);
      const bounds = L.latLngBounds([]);
      for (const p of points) {
        const marker = L.circleMarker([p.lat, p.lng], { radius: 6, color: palette.white, weight: 1.5, fillColor: palette.green700, fillOpacity: 0.9 });
        const link = document.createElement("a");
        link.href = `${hrefBase}/${p.id}`;
        link.textContent = t("surveys.map.open");
        marker.bindPopup(link);
        marker.addTo(map);
        bounds.extend([p.lat, p.lng]);
      }
      if (bounds.isValid()) map.fitBounds(bounds.pad(0.2), { maxZoom: 16 });
      else map.setView([9.56, 44.06], 12);
    })();
    return () => {
      cancelled = true;
      map?.remove();
    };
  }, [points, hrefBase]);
  return <div ref={box} role="region" aria-label={t("surveys.map.label", { n: points.length })} className="h-80 w-full overflow-hidden rounded-lg border border-border" />;
}
