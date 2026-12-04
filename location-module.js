(function () {
  "use strict";

  const STORAGE_KEY = "zippixy_saved_addresses_v1";
  const ACTIVE_KEY = "zippixy_active_address_v1";
  const DEFAULT_COORDS = { lat: 23.3441, lng: 85.3096 }; // Ranchi fallback

  const RANCHI_FAMOUS_PLACES = [
    "Main Road / Albert Ekka Chowk, Ranchi",
    "Kishoreganj Chowk, Ranchi",
    "Kumhartoli, Ranchi",
    "Harmu Chowk, Ranchi",
    "Doranda / Hinoo Chowk, Ranchi",
    "Ratu Road / Makchund Toli, Ranchi",
    "Lalpur Chowk, Ranchi",
    "Ranchi Junction Railway Station"
  ];

  let mapInstance = null;
  let markerInstance = null;
  let accuracyCircle = null;
  let gpsWatchId = null;
  let currentCoords = { ...DEFAULT_COORDS, accuracy: null };
  let geocodeTimer = null;

  function loadLeafletIfNeeded(callback) {
    if (window.L && typeof window.L.map === "function") {
      callback();
      return;
    }

    if (!document.querySelector('link[href*="leaflet.css"]')) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
      document.head.appendChild(link);
    }

    const existingScript = document.querySelector('script[src*="leaflet.js"]');
    if (existingScript) {
      existingScript.addEventListener("load", callback, { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
    script.async = true;
    script.onload = callback;
    script.onerror = function () {
      setStatus("Map library offline/blocked — manual & GPS coordinates still work.", "warn");
    };
    document.head.appendChild(script);
  }

  function getSavedAddresses() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function setSavedAddresses(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch (_) {}
  }

  function getActiveAddress() {
    try {
      const raw = localStorage.getItem(ACTIVE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function setActiveAddress(addrObj) {
    try {
      localStorage.setItem(ACTIVE_KEY, JSON.stringify(addrObj));
      window.dispatchEvent(new CustomEvent("zippixy:addressSelected", { detail: addrObj }));
    } catch (_) {}
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderUI(container) {
    const datalistOptions = RANCHI_FAMOUS_PLACES.map(
      (place) => `<option value="${escapeHtml(place)}"></option>`
    ).join("");

    container.innerHTML = `
      <div id="zp-loc-wrapper" style="border:1px solid #e2e8f0;border-radius:14px;padding:14px;background:#ffffff;color:#0f172a;font-family:system-ui,-apple-system,sans-serif;box-shadow:0 2px 10px rgba(15,23,42,0.05);margin:12px 0;">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">
          <div>
            <div style="font-size:15px;font-weight:700;color:#0f172a;">📍 Delivery Location & Saved Addresses</div>
            <div id="zp-loc-status" style="font-size:12px;color:#475569;margin-top:2px;">Ready • Tap "Exact GPS Lock" or drag pin on map</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" id="zp-gps-btn" style="background:#16a34a;color:#fff;border:none;border-radius:8px;padding:8px 12px;font-size:12px;font-weight:600;cursor:pointer;">🎯 Exact GPS Lock</button>
            <button type="button" id="zp-stop-gps-btn" style="background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;border-radius:8px;padding:8px 10px;font-size:12px;font-weight:600;cursor:pointer;">Stop GPS</button>
          </div>
        </div>

        <div id="zp-active-banner" style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:10px 12px;margin-bottom:12px;font-size:13px;color:#14532d;">
          No active delivery address selected yet.
        </div>

        <div id="zp-saved-list" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-bottom:12px;"></div>

        <div id="zp-map" style="width:100%;height:260px;border-radius:10px;border:1px solid #cbd5e1;background:#e2e8f0;margin-bottom:10px;z-index:1;"></div>

        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;font-size:12px;color:#475569;margin-bottom:12px;background:#f8fafc;padding:8px 10px;border-radius:8px;">
          <span id="zp-coords-readout">Lat: ${DEFAULT_COORDS.lat.toFixed(6)}, Lng: ${DEFAULT_COORDS.lng.toFixed(6)}</span>
          <span id="zp-accuracy-readout" style="font-weight:600;color:#0369a1;">Accuracy: --</span>
        </div>

        <form id="zp-address-form" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;">
          <input type="hidden" id="zp-edit-id" value="" />

          <div>
            <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px;">Address Tag</label>
            <select id="zp-tag" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;background:#fff;">
              <option value="Home">Home</option>
              <option value="Room / Hostel">Room / Hostel</option>
              <option value="Office">Office</option>
              <option value="Other">Other</option>
            </select>
          </div>

          <div>
            <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px;">House / Flat / Building No.*</label>
            <input type="text" id="zp-house" required placeholder="e.g. Flat 204 / House 12" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;" />
          </div>

          <div>
            <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px;">Floor / Wing</label>
            <input type="text" id="zp-floor" placeholder="e.g. 2nd Floor, B-Wing" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;" />
          </div>

          <div>
            <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px;">Area / Street / Locality*</label>
            <input type="text" id="zp-area" required placeholder="e.g. Kumhartoli / Kishoreganj" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;" />
          </div>

          <div>
            <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px;">Nearby Famous Place</label>
            <input type="text" id="zp-nearby" list="zp-nearby-list" placeholder="Select or type famous spot" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;" />
            <datalist id="zp-nearby-list">${datalistOptions}</datalist>
          </div>

          <div>
            <label style="display:block;font-size:12px;font-weight:600;margin-bottom:4px;">Landmark</label>
            <input type="text" id="zp-landmark" placeholder="Near chowk, temple, shop" style="width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;" />
          </div>

          <div style="grid-column:1/-1;display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
            <button type="submit" id="zp-save-btn" style="background:#0f172a;color:#fff;border:none;border-radius:8px;padding:9px 14px;font-size:13px;font-weight:600;cursor:pointer;">💾 Save & Use Address</button>
            <button type="button" id="zp-clear-form-btn" style="background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;border-radius:8px;padding:9px 12px;font-size:13px;font-weight:600;cursor:pointer;">Clear Form</button>
          </div>
        </form>
      </div>
    `;
  }

  function setStatus(text, type) {
    const el = document.getElementById("zp-loc-status");
    if (!el) return;
    el.textContent = text;
    if (type === "err") el.style.color = "#dc2626";
    else if (type === "warn") el.style.color = "#b45309";
    else el.style.color = "#15803d";
  }

  function updateCoordsReadout(lat, lng, accuracy) {
    const cEl = document.getElementById("zp-coords-readout");
    const aEl = document.getElementById("zp-accuracy-readout");
    if (cEl) cEl.textContent = `Lat: ${Number(lat).toFixed(6)}, Lng: ${Number(lng).toFixed(6)}`;
    if (aEl) {
      if (typeof accuracy === "number" && !Number.isNaN(accuracy)) {
        const rounded = Math.round(accuracy);
        aEl.textContent = `Accuracy: ±${rounded}m`;
        aEl.style.color = rounded <= 25 ? "#15803d" : rounded <= 80 ? "#b45309" : "#dc2626";
      } else {
        aEl.textContent = "Accuracy: Manual Pin";
        aEl.style.color = "#0369a1";
      }
    }
  }

  function positionMap(lat, lng, accuracy, shouldPan) {
    currentCoords = {
      lat: Number(lat),
      lng: Number(lng),
      accuracy: typeof accuracy === "number" ? accuracy : currentCoords.accuracy
    };
    updateCoordsReadout(currentCoords.lat, currentCoords.lng, currentCoords.accuracy);

    if (!window.L || !mapInstance) return;

    const ll = [currentCoords.lat, currentCoords.lng];
    if (!markerInstance) {
      markerInstance = window.L.marker(ll, { draggable: true }).addTo(mapInstance);
      markerInstance.on("dragend", function () {
        const pos = markerInstance.getLatLng();
        stopGpsWatch();
        currentCoords.accuracy = null;
        positionMap(pos.lat, pos.lng, null, false);
        reverseGeocode(pos.lat, pos.lng);
      });
    } else {
      markerInstance.setLatLng(ll);
    }

    if (typeof currentCoords.accuracy === "number" && currentCoords.accuracy > 0) {
      if (!accuracyCircle) {
        accuracyCircle = window.L.circle(ll, {
          radius: currentCoords.accuracy,
          color: "#16a34a",
          fillColor: "#22c55e",
          fillOpacity: 0.15,
          weight: 1.5
        }).addTo(mapInstance);
      } else {
        accuracyCircle.setLatLng(ll);
        accuracyCircle.setRadius(currentCoords.accuracy);
      }
    }

    if (shouldPan !== false) {
      mapInstance.setView(ll, Math.max(mapInstance.getZoom(), 16));
    }
  }

  function reverseGeocode(lat, lng) {
    clearTimeout(geocodeTimer);
    geocodeTimer = setTimeout(async function () {
      try {
        const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
          lat
        )}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`;
        const res = await fetch(url, {
          headers: { Accept: "application/json" }
        });
        if (!res.ok) return;
        const data = await res.json();
        const addr = data && data.address ? data.address : {};
        const areaInput = document.getElementById("zp-area");
        const landmarkInput = document.getElementById("zp-landmark");

        const locality =
          addr.suburb ||
          addr.neighbourhood ||
          addr.residential ||
          addr.village ||
          addr.town ||
          addr.city_district ||
          addr.city ||
          "";

        const roadOrAmenity = addr.road || addr.amenity || addr.shop || "";

        if (areaInput && !areaInput.value.trim() && locality) {
          areaInput.value = locality;
        }
        if (landmarkInput && !landmarkInput.value.trim() && roadOrAmenity) {
          landmarkInput.value = roadOrAmenity;
        }
      } catch (_) {
        // Silent fallback: user can still enter address manually
      }
    }, 350);
  }

  function stopGpsWatch() {
    if (gpsWatchId !== null && navigator.geolocation && navigator.geolocation.clearWatch) {
      navigator.geolocation.clearWatch(gpsWatchId);
      gpsWatchId = null;
    }
  }

  function startExactGps() {
    if (!navigator.geolocation) {
      setStatus("GPS not supported on this device. Drag the map pin manually.", "warn");
      return;
    }

    stopGpsWatch();
    setStatus("Locking high-accuracy GPS... (stay near open sky/window for best accuracy)", "warn");

    gpsWatchId = navigator.geolocation.watchPosition(
      function (pos) {
        const { latitude, longitude, accuracy } = pos.coords;
        positionMap(latitude, longitude, accuracy, true);
        reverseGeocode(latitude, longitude);

        if (accuracy <= 25) {
          setStatus(`Exact GPS locked (±${Math.round(accuracy)}m). Drag pin if fine-tuning needed.`, "ok");
        } else {
          setStatus(`GPS tracking (±${Math.round(accuracy)}m)... refining or drag pin to exact spot.`, "warn");
        }
      },
      function (err) {
        if (err && err.code === 1) {
          setStatus("Location permission denied. Allow location or drag pin on map.", "err");
        } else {
          setStatus("GPS signal weak. Drag pin on map to set exact spot.", "warn");
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0
      }
    );
  }

  function renderActiveBanner() {
    const banner = document.getElementById("zp-active-banner");
    if (!banner) return;
    const active = getActiveAddress();
    if (!active) {
      banner.innerHTML = "No active delivery address selected yet. Save or choose a saved address below.";
      return;
    }

    const parts = [
      active.house ? `<strong>${escapeHtml(active.house)}</strong>` : "",
      active.floor ? escapeHtml(active.floor) : "",
      active.area ? escapeHtml(active.area) : "",
      active.nearby ? `Near ${escapeHtml(active.nearby)}` : "",
      active.landmark ? `Landmark: ${escapeHtml(active.landmark)}` : ""
    ].filter(Boolean);

    banner.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <div>
          <span style="background:#16a34a;color:#fff;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;margin-right:6px;">${escapeHtml(
            active.tag || "Selected"
          )}</span>
          ${parts.join(", ")}
        </div>
        <div style="font-size:11px;color:#166534;">${Number(active.lat).toFixed(5)}, ${Number(
      active.lng
    ).toFixed(5)}</div>
      </div>
    `;
  }

  function renderSavedAddresses() {
    const listEl = document.getElementById("zp-saved-list");
    if (!listEl) return;

    const list = getSavedAddresses();
    const active = getActiveAddress();

    if (!list.length) {
      listEl.innerHTML = `<div style="font-size:12px;color:#64748b;">No saved addresses yet. Fill the form below to save for one-click orders.</div>`;
      return;
    }

    listEl.innerHTML = list
      .map((item) => {
        const isSelected = active && active.id === item.id;
        return `
          <div style="border:1px solid ${
            isSelected ? "#16a34a" : "#cbd5e1"
          };background:${
          isSelected ? "#f0fdf4" : "#f8fafc"
        };border-radius:10px;padding:10px;display:flex;flex-direction:column;justify-content:space-between;gap:6px;">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                <span style="font-size:12px;font-weight:700;color:#0f172a;">${escapeHtml(item.tag)}</span>
                ${
                  isSelected
                    ? `<span style="font-size:11px;font-weight:700;color:#15803d;">● Active</span>`
                    : ""
                }
              </div>
              <div style="font-size:12px;color:#1e293b;margin-top:4px;line-height:1.35;">
                ${escapeHtml(item.house)}${item.floor ? `, ${escapeHtml(item.floor)}` : ""}<br/>
                ${escapeHtml(item.area)}${item.nearby ? ` • ${escapeHtml(item.nearby)}` : ""}
                ${item.landmark ? `<br/><span style="color:#475569;">Landmark: ${escapeHtml(item.landmark)}</span>` : ""}
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
              <button type="button" data-zp-use="${escapeHtml(
                item.id
              )}" style="background:#16a34a;color:#fff;border:none;border-radius:6px;padding:5px 9px;font-size:11px;font-weight:600;cursor:pointer;">Use</button>
              <button type="button" data-zp-edit="${escapeHtml(
                item.id
              )}" style="background:#e2e8f0;color:#0f172a;border:none;border-radius:6px;padding:5px 9px;font-size:11px;font-weight:600;cursor:pointer;">Edit</button>
              <button type="button" data-zp-del="${escapeHtml(
                item.id
              )}" style="background:#fee2e2;color:#b91c1c;border:none;border-radius:6px;padding:5px 9px;font-size:11px;font-weight:600;cursor:pointer;">Delete</button>
            </div>
          </div>
        `;
      })
      .join("");

    listEl.querySelectorAll("[data-zp-use]").forEach((btn) => {
      btn.addEventListener("click", function () {
        const id = btn.getAttribute("data-zp-use");
        const found = getSavedAddresses().find((x) => x.id === id);
        if (!found) return;
        setActiveAddress(found);
        positionMap(found.lat || DEFAULT_COORDS.lat, found.lng || DEFAULT_COORDS.lng, null, true);
        renderActiveBanner();
        renderSavedAddresses();
        setStatus(`Selected "${found.tag}" address.`, "ok");
      });
    });

    listEl.querySelectorAll("[data-zp-edit]").forEach((btn) => {
      btn.addEventListener("click", function () {
        const id = btn.getAttribute("data-zp-edit");
        const found = getSavedAddresses().find((x) => x.id === id);
        if (!found) return;
        document.getElementById("zp-edit-id").value = found.id;
        document.getElementById("zp-tag").value = found.tag || "Home";
        document.getElementById("zp-house").value = found.house || "";
        document.getElementById("zp-floor").value = found.floor || "";
        document.getElementById("zp-area").value = found.area || "";
        document.getElementById("zp-nearby").value = found.nearby || "";
        document.getElementById("zp-landmark").value = found.landmark || "";
        positionMap(found.lat || DEFAULT_COORDS.lat, found.lng || DEFAULT_COORDS.lng, null, true);
        setStatus(`Editing "${found.tag}" address.`, "warn");
      });
    });

    listEl.querySelectorAll("[data-zp-del]").forEach((btn) => {
      btn.addEventListener("click", function () {
        const id = btn.getAttribute("data-zp-del");
        const updated = getSavedAddresses().filter((x) => x.id !== id);
        setSavedAddresses(updated);
        const activeNow = getActiveAddress();
        if (activeNow && activeNow.id === id) {
          const nextActive = updated[0] || null;
          if (nextActive) setActiveAddress(nextActive);
          else localStorage.removeItem(ACTIVE_KEY);
        }
        renderActiveBanner();
        renderSavedAddresses();
        setStatus("Address removed.", "warn");
      });
    });
  }

  function bindEvents() {
    const gpsBtn = document.getElementById("zp-gps-btn");
    const stopBtn = document.getElementById("zp-stop-gps-btn");
    const clearBtn = document.getElementById("zp-clear-form-btn");
    const form = document.getElementById("zp-address-form");

    if (gpsBtn) gpsBtn.addEventListener("click", startExactGps);
    if (stopBtn) {
      stopBtn.addEventListener("click", function () {
        stopGpsWatch();
        setStatus("GPS tracking paused.", "warn");
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener("click", function () {
        document.getElementById("zp-edit-id").value = "";
        form.reset();
        setStatus("Form cleared.", "ok");
      });
    }

    if (form) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        const editId = document.getElementById("zp-edit-id").value.trim();
        const record = {
          id: editId || "addr_" + Date.now(),
          tag: document.getElementById("zp-tag").value,
          house: document.getElementById("zp-house").value.trim(),
          floor: document.getElementById("zp-floor").value.trim(),
          area: document.getElementById("zp-area").value.trim(),
          nearby: document.getElementById("zp-nearby").value.trim(),
          landmark: document.getElementById("zp-landmark").value.trim(),
          lat: currentCoords.lat,
          lng: currentCoords.lng
        };

        const list = getSavedAddresses();
        const idx = list.findIndex((x) => x.id === record.id);
        if (idx >= 0) list[idx] = record;
        else list.unshift(record);

        setSavedAddresses(list);
        setActiveAddress(record);
        document.getElementById("zp-edit-id").value = "";
        renderActiveBanner();
        renderSavedAddresses();
        setStatus(`Saved "${record.tag}" address for one-click checkout!`, "ok");
      });
    }
  }

  function initLocationModule() {
    const container = document.getElementById("zippixy-location-box");
    if (!container) return;

    renderUI(container);
    bindEvents();
    renderActiveBanner();
    renderSavedAddresses();

    const active = getActiveAddress();
    const startLat = active && active.lat ? active.lat : DEFAULT_COORDS.lat;
    const startLng = active && active.lng ? active.lng : DEFAULT_COORDS.lng;

    loadLeafletIfNeeded(function () {
      const mapEl = document.getElementById("zp-map");
      if (!mapEl || !window.L) return;

      mapInstance = window.L.map(mapEl).setView([startLat, startLng], 15);
      window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap"
      }).addTo(mapInstance);

      mapInstance.on("click", function (ev) {
        stopGpsWatch();
        currentCoords.accuracy = null;
        positionMap(ev.latlng.lat, ev.latlng.lng, null, false);
        reverseGeocode(ev.latlng.lat, ev.latlng.lng);
      });

      positionMap(startLat, startLng, null, false);
    });
  }

  window.ZippixyLocation = {
    getActiveAddress: getActiveAddress,
    getSavedAddresses: getSavedAddresses,
    startExactGps: startExactGps
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initLocationModule);
  } else {
    initLocationModule();
  }
})();
