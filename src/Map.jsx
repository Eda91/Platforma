import { useEffect, useRef, useState } from "react";

import { ArrowLeft } from "lucide-react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import polylabel from "@mapbox/polylabel";
import * as turf from "@turf/turf";
import { trackZkSearch } from "../api/analytics";
import afatetZK from "../src/config/afatetZK.json";
import { uploadStats } from "../api/firebaseAnalytics";
import { doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { db } from "../src/firebase";
import "./index.css";


/* FIX MARKER ICONS */
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: import.meta.env.BASE_URL + "images/marker-icon-2x.png",
  iconUrl: import.meta.env.BASE_URL + "images/marker-icon.png",
  shadowUrl: import.meta.env.BASE_URL + "images/marker-shadow.png",
});

/* HELPERS */
function isValidPolygonGeometry(g) {
  return g && (g.type === "Polygon" || g.type === "MultiPolygon");
}

function extractOwnersFromPronaret(text = "") {
  return text
    .split(",")
    .map((o) => o.trim().toLowerCase())
    .filter(Boolean);
}

function getPolygonCenter(feature) {
  if (!feature || !feature.geometry) return null;

  const coords = feature.geometry.coordinates;

  // Për Leaflet me GeoJSON, shapet janë zakonisht [ [lng, lat], ... ]
  // Marrim mesataren e të gjitha points si approximation
  let sumLat = 0,
    sumLng = 0,
    count = 0;

  coords[0].forEach(([lng, lat]) => {
    sumLat += lat;
    sumLng += lng;
    count++;
  });

  return count ? L.latLng(sumLat / count, sumLng / count) : null;
}

/* FIELD MAP - fleksibël për JSON të ndryshme */
const fieldMap = {
  Zk_Numer: [
    "Zk_Numer",
    "ZK_NUMER",
    "zk_numer",
    "ZK",
    "Nr_Zk",
    "Nr_ZK",
    "NR_ZK",
    "ZK_NUMRI",
    "NUMRI_ZK",
  ],
  Zk_Emer: [
    "Zk_Emer",
    "ZK_EMER",
    "zk_emer",
    "ZONA_EMER",
    "Emri_ZK",
    "EMRI_I_ZK",
    "EMRI_ZK",
    "ZK_EMRI",
  ],
  Nr_Pas: [
    "Nr_Pas",
    "NR_PAS",
    "NR_PASS",
    "NR_PASURIE",
    "NrPas",
    "nr_pas",
    "Numri_i_Pa",
    "NR__PAS",
    "NR__PASURI",
    "Nr_Pas",
  ],
  Vol: ["Vol", "VOL", "vol", "Vol"],
  Faqe: ["Faqe", "FAQE", "faqe", "FQ", "Faqe"],
  Pronaret: [
    "Pronaret",
    "PRONARET",
    "pronaret",
    "EMER_PRONA",
    "Emri_i_Pro",
    "PRONESIA",
    "Pronaret",
  ],
  Kufizimet: [
    "Kufizimet",
    "KUFIZIMET",
    "kufizimet",
    "KUFIZIM_E",
    "KUFIZIM_D",
    "TR_PERSH1",
    "SHENIME_NE",
    "Kufizimet",
  ],
  Siperfaqe: ["Siperfaqe", "SIPERFAQE", "siperfaqe", "AREA", "SIPERFAQJA"],
};



/* HELPER TO GET FIELD VALUE */
function getFieldValue(obj, keys) {
  if (!obj) return undefined;
  if (!Array.isArray(keys)) keys = [keys];

  for (let key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) {
      return obj[key];
    }
  }
  return undefined;
}

function getZkValue(props) {
  if (!props) return null;

  // fillimisht provo fushat ekzistuese
  const value = getFieldValue(props, fieldMap.Zk_Numer);

  if (value !== undefined && value !== null) {
    return value.toString().trim();
  }

  // fallback automatik për çdo emër tjetër fushe
  const key = Object.keys(props).find((k) => {
    const n = normalizeText(k).replace(/_/g, "");

    return (
      n.includes("zknumer") ||
      n.includes("numerzk") ||
      n === "zk" ||
      n.includes("nrzk")
    );
  });

  return key ? props[key]?.toString().trim() : null;
}

function getFeatureCenter(feature) {
  const layer = feature._layer;

  try {
    if (feature.geometry.type === "Polygon") {
      return L.latLng(polylabel(feature.geometry.coordinates, 1).reverse());
    }

    if (feature.geometry.type === "MultiPolygon") {
      // take largest polygon
      const polygons = feature.geometry.coordinates;

      let largest = polygons[0];
      let maxArea = 0;

      polygons.forEach((p) => {
        const area = L.polygon(p[0]).getBounds().getArea?.() || 0;
        if (area > maxArea) {
          maxArea = area;
          largest = p;
        }
      });

      return L.latLng(polylabel(largest, 1).reverse());
    }

    return layer.getBounds().getCenter();
  } catch (e) {
    return layer?.getBounds().getCenter();
  }
}

const afatet = {

  3131: { start: "2026-04-27", end: "2026-06-11" },
  2239: { start: "2026-04-27", end: "2026-06-11" },
  1088: { start: "2026-04-27", end: "2026-06-11" },
  2806: { start: "2026-04-30", end: "2026-06-13" },
  2955: { start: "2026-05-18", end: "2026-07-02" },
  3067: { start: "2026-05-18", end: "2026-07-02" },
  2350: { start: "2026-05-20", end: "2026-07-03" },
  3376: { start: "2026-06-10", end: "2026-07-25" },
  1361: { start: "2026-06-11", end: "2026-07-25" },
  1084: { start: "2026-06-15", end: "2026-07-29" },
  2238: { start: "2026-06-17", end: "2026-07-31" },
  1885: { start: "2026-06-17", end: "2026-07-31" },
  2216: { start: "2026-06-18", end: "2026-08-01" },
  8573: { start: "2026-07-09", end: "2026-08-22" },
  1074: { start: "2026-07-13", end: "2026-08-26" },
  2618: { start: "2026-07-21", end: "2026-09-04" },
  2654: { start: "2026-08-31", end: "2026-10-15" },
  2494: { start: "2026-09-10", end: "2026-10-24" },
  1826: { start: "2026-09-24", end: "2026-11-07" },
  2504: { start: "2026-09-29", end: "2026-11-12" },
  1552: { start: "2026-10-01", end: "2026-11-14" },
  3187: { start: "2026-10-05", end: "2026-11-18" },
  1418: { start: "2026-11-06", end: "2026-12-20" },
  2563: { start: "2026-11-17", end: "2027-01-01" },
  2619: { start: "2026-11-17", end: "2026-12-31" },
  2427: { start: "2026-10-30", end: "2026-12-14" },
  3109: { start: "2026-10-26", end: "2026-12-09" },
  2471: { start: "2026-11-17", end: "2027-01-01" },
  1177: { start: "2026-11-17", end: "2027-01-01" },
  2455: { start: "2026-10-19", end: "2026-12-02" },
  1524: { start: "2026-12-10", end: "2027-01-23" },
  2711: { start: "2026-12-04", end: "2027-01-18" },


};

function isWithinDateRange(zkNumer) {
  const rule = afatet[zkNumer];
  if (!rule) return true;

  const today = new Date();
  return today >= new Date(rule.start) && today <= new Date(rule.end);
}


function normalizeText(text = "") {
  return text
    .toString()
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // heq thekset
    .replace(/\s+/g, " ");           // heq hapësirat e tepërta
}

export default function MapView() {


  const params = new URLSearchParams(window.location.search);
  const urlZk = params.get("zk") || "";

  console.log("URL ZK:", urlZk);

  const mapRef = useRef(null);
  const labelLayerRef = useRef(null);
  const featuresRef = useRef([]);

  const [zk, setZk] = useState("");
  const [owner, setOwner] = useState("");
  const [message, setMessage] = useState("");
  const [nrPas, setNrPas] = useState("");
  const [results, setResults] = useState([]);
  const [showResultsModal, setShowResultsModal] = useState(false);
  const modalRef = useRef(null);
  const dragOffset = useRef({ x: 0, y: 0 });
  const dragging = useRef(false);
  const [fshati, setFshati] = useState("");
  const zkIndexRef = useRef({});
  const [dataLoaded, setDataLoaded] = useState(false);
  const [afatetZKState, setAfatetZKState] = useState({});
  const trackLockRef = useRef(new Set());

  const [sidebarVisible, setSidebarVisible] = useState(() => {
    return window.innerWidth >= 768;
  });
  const isMobile = window.innerWidth < 768;
  const thStyle = {
    border: "1px solid #e2e8f0",
    padding: "8px",
    textAlign: "left",
    fontWeight: "600",
    backgroundColor: "#f1f5f9",
  };

  const tdStyle = {
    border: "1px solid #e2e8f0",
    padding: "8px",
  };
  const ALBANIA_BOUNDS = L.latLngBounds(
    [39.6, 19.1], // SW
    [42.7, 21.1], // NE
  );


  /* ================= MAP INIT ================= */
  useEffect(() => {
    if (mapRef.current) return;


    const mapContainer = document.getElementById("map");
    if (!mapContainer) return;




    const map = L.map(mapContainer, {
      preferCanvas: true,
      renderer: L.canvas(),

      // smooth movement
      zoomAnimation: true,
      fadeAnimation: true,
      markerZoomAnimation: true,

      // smoother wheel zoom
      scrollWheelZoom: true,
      wheelDebounceTime: 20,
      wheelPxPerZoomLevel: 80,

      // zoom behavior
      zoomSnap: 0.05,
      zoomDelta: 0.1,

      // limits
      maxBounds: ALBANIA_BOUNDS,
      maxBoundsViscosity: 1.0,
      minZoom: 7.7,
      maxZoom: 18.3,

    }).setView([41.1, 20.1], 7.8);

    mapRef.current = map;
    labelLayerRef.current = L.layerGroup().addTo(map);

    /* ================= BUILDING GREEN MARKERS ================= */

    const buildingMarkersLayer = L.layerGroup().addTo(map);



    L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 19,
        detectRetina: true,
        keepBuffer: 4
      }
    ).addTo(map);

    L.control.zoom({
      position: "bottomright"
    }).addTo(map);

    const parcelStyle = {
      color: "#ff9800",
      weight: 1.2,
      fillColor: "#ff9800",
      fillOpacity: 0.3
    };

    const buildingStyle = {
      color: "#008000",
      weight: 1,
      fillColor: "#008000",
      fillOpacity: 0.3
    };

    const cityStyle = {
      color: "#c2410c",
      weight: 2,
      fillOpacity: 0,
      fillColor: "transparent",
    };



    const files = [
      {
        url: import.meta.env.BASE_URL + "geojson/gadm41_ALB_2.geojson",
        type: "city",
      },


      {
        url: import.meta.env.BASE_URL + "geojson/PE2239KO_P.geojson",
        type: "parcel",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PR1088BA_P.geojson",
        type: "parcel",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PR3131RA_P.geojson",
        type: "parcel",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/SR2806NI_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/SR2806NI_N.geojson",
        type: "building",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/PR3067PS_N.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PR3067PS_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/VL2955PI_N.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/VL2955PI_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/MK2350KU_N.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/MK2350KU_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/EL3376SH_N.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/EL3376SH_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/PE1361CA_N.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PE1361CA_P.geojson",
        type: "parcel",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PE1084BA_N.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PE1084BA_P.geojson",
        type: "parcel",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/EL1885GU_N.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/EL1885GU_P.geojson",
        type: "parcel",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/LU2238KS_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/PR2216KO_N.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PR2216KO_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/LU8573LU_N.geojson",
        type: "building",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/LU8573LU_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/DL1074BA_N.geojson",
        type: "building",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/DL1074BA_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/PR2618MA_N.geojson",
        type: "building",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/PR2618MA_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/EL2654ME_N.geojson",
        type: "building",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/EL2654ME_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/KO2494LO_N.geojson",
        type: "building",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/KO2494LO_P.geojson",
        type: "parcel",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/VL1826GR_N.geojson",
        type: "building",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/VL1826GR_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/VL2504LU_N.geojson",
        type: "building",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/VL2504LU_P.geojson",
        type: "parcel",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/VL1552DR_N.geojson",
        type: "building",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/VL1552DR_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/PR3187RO_ND.geojson",
        type: "building",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/PR3187RO_P.geojson",
        type: "parcel",
      },

      // GEOJSON - 18.11.2026

      {
        url: import.meta.env.BASE_URL + "geojson/PE2471LI_N.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PE2471LI_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/PE1177BI_ND.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PE1177BI_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/PE2427LE_ND.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PE2427LE_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/KO3109QE_ND.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/KO3109QE_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/PR2455LI_ND.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PR2455LI_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/VL2619MA_ND.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/VL2619MA_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/PR2563MA_ND.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PR2563MA_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/PR1418CO_ND.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PR1418CO_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/PR2711MO_ZL_N.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/PR2711MO_ZL_P.geojson",
        type: "parcel",
      },

      {
        url: import.meta.env.BASE_URL + "geojson/VL1524DR_N.geojson",
        type: "building",
      },
      {
        url: import.meta.env.BASE_URL + "geojson/VL1524DR_P.geojson",
        type: "parcel",
      },


    ];

    // Identifikon çiftet _P / _N / _ND sipas prefiksit të skedarit.
    const getZoneFileKey = (url) =>
      url.split("/").pop().replace(/_(?:P|N|ND)\.geojson$/i, "");

    const bboxOverlaps = (a, b) =>
      a[0] <= b[2] && a[2] >= b[0] &&
      a[1] <= b[3] && a[3] >= b[1];

    async function loadLayersSequentially() {
      console.log("BASE URL:", import.meta.env.BASE_URL);
      const allFeatures = [];
      const geojsonCache = new Map();
      const parcelIndex = new Map();
      const uniqueFiles = files.filter((f, i, arr) =>
        arr.findIndex((other) => other.url === f.url) === i
      );

      // Lexojmë fillimisht parcelat, që ndërtesat të kontrollohen
      // edhe kur skedari i ndërtesave vjen para atij të parcelave.
      for (const f of uniqueFiles.filter((item) => item.type === "parcel")) {
        try {
          const res = await fetch(f.url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          geojsonCache.set(f.url, data);
          const key = getZoneFileKey(f.url);
          const polygons = (data.features || [])
            .filter((feature) => isValidPolygonGeometry(feature?.geometry))
            .filter((feature) => isWithinDateRange(getZkValue(feature.properties || {})))
            .map((feature) => {
              try {
                return { feature, bbox: turf.bbox(feature) };
              } catch {
                return null;
              }
            })
            .filter(Boolean);
          parcelIndex.set(key, polygons);
        } catch (error) {
          console.error("Nuk u ngarkuan parcelat:", f.url, error);
        }
      }

      for (const f of uniqueFiles) {
        try {
          let data = geojsonCache.get(f.url);
          if (!data) {
            const res = await fetch(f.url);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            data = await res.json();
          }

          const validFeatures = (data.features || []).filter((feature) => {
            if (!feature || !feature.geometry) return false;

            const g = feature.geometry;

            if (!["Polygon", "MultiPolygon"].includes(g.type)) return false;

            if (!g.coordinates || !g.coordinates.length) return false;

            try {
              const first =
                g.type === "Polygon"
                  ? g.coordinates[0][0]
                  : g.coordinates[0][0][0];

              if (!Array.isArray(first) || first.length < 2) return false;

              if (isNaN(first[0]) || isNaN(first[1])) return false;
            } catch {
              return false;
            }

            const props = feature.properties || {};
            const zk = getZkValue(props);

            if (!isWithinDateRange(zk)) return false;

            if (f.type === "building") {
              const key = getZoneFileKey(f.url);
              const parcels = parcelIndex.get(key);
              // Pa parcelat referencë nuk e paraqesim ndërtesën si të verifikuar.
              if (!parcels?.length) return false;

              try {
                const buildingBBox = turf.bbox(feature);
                return parcels.some(({ feature: parcel, bbox }) =>
                  bboxOverlaps(buildingBBox, bbox) &&
                  turf.booleanIntersects(feature, parcel)
                );
              } catch (error) {
                console.warn("Gjeometri ndërtese e pavlefshme:", f.url, error);
                return false;
              }
            }

            return true;
          });

          if (f.type === "building") {
            console.info("Kontroll ndërtesash:", f.url, {
              total: data.features?.length || 0,
              shfaqen: validFeatures.length,
              perjashtuar: (data.features?.length || 0) - validFeatures.length,
            });
          }

          try {
            L.geoJSON(validFeatures, {
              style: () => {
                if (f.type === "city") {
                  return cityStyle;
                }

                if (f.type === "building") {
                  return {
                    color: "#00a83b",
                    weight: 2.5,

                    fillColor: "#00e64d",
                    fillOpacity: 0.85,

                    opacity: 1,
                  };
                }

                if (f.type === "parcel") {
                  return {
                    color: "#ff9800",
                    weight: 1.2,
                    fillColor: "#ff9800",
                    fillOpacity: 0.7,
                  };
                }

                return {};
              },

              onEachFeature: (feature, layer) => {
                try {
                  feature._layer = layer;
                  layer.feature = feature;
                  feature.type = f.type;
                  if (f.type === "building") {
                    layer.on("click", () => {
                      console.log("NDERTESA E KLIKUAR:", {
                        file: f.url,
                        zk: getZkValue(feature.properties),
                        properties: feature.properties,
                        coordinates: feature.geometry.coordinates,
                        bounds: layer.getBounds().toBBoxString()
                      });
                    });
                  }

                  /* =========================================
                    CREATE GREEN MARKER FOR BUILDINGS
                  ========================================= */

                  if (f.type === "building") {
                    try {
                      const bounds = layer.getBounds();

                      if (bounds && bounds.isValid()) {
                        const center = bounds.getCenter();


                      }
                    } catch (e) {
                      console.warn("Building marker error:", e);
                    }
                  }

                  const props = feature.properties || {};

                  feature.normalized = {
                    Zk_Numer: getFieldValue(props, fieldMap.Zk_Numer),
                    Zk_Emer: getFieldValue(props, fieldMap.Zk_Emer),
                    Nr_Pas: getFieldValue(props, fieldMap.Nr_Pas),
                    Vol: getFieldValue(props, fieldMap.Vol),
                    Faqe: getFieldValue(props, fieldMap.Faqe),
                    Pronaret: getFieldValue(props, fieldMap.Pronaret),
                    Kufizimet: [
                      getFieldValue(props, ["KUFIZIM_E"]),
                      getFieldValue(props, ["KUFIZIM_D"]),
                      getFieldValue(props, fieldMap.Kufizimet),
                    ]
                      .filter((v) => v && v !== "-")
                      .join(" | "),
                    Siperfaqe: (() => {
                      const val = getFieldValue(props, fieldMap.Siperfaqe);
                      if (!val) return "-";
                      const num = Number(val);
                      return Math.round(num * 100) / 100 + " m²";
                    })(),
                  };

                  feature.zk = getZkValue(props) || "-";

                  if (feature.zk === "-" || feature.zk === "0") {
                    feature.isValidZk = false;
                  } else {
                    feature.isValidZk = true;
                  }

                  const zkKey = normalizeText(feature.zk);

                  if (zkKey && zkKey !== "-" && zkKey !== "0") {

                    if (!zkIndexRef.current[zkKey]) {
                      zkIndexRef.current[zkKey] = [];
                    }

                    zkIndexRef.current[zkKey].push(layer);
                  }

                  feature.isActive = isWithinDateRange(feature.zk);
                  feature.nrPas = getFieldValue(props, fieldMap.Nr_Pas) || "-";
                  feature.owners = extractOwnersFromPronaret(
                    getFieldValue(props, fieldMap.Pronaret) || "-",
                  );

                  let center = null;

                  try {
                    center = getFeatureCenter(feature);
                    feature._center = center;
                  } catch (e) { }

                  if (
                    center &&
                    (f.type === "parcel" || f.type === "building")
                  ) {
                    feature._label = L.marker(center, {
                      interactive: false,
                      icon: L.divIcon({
                        className: "parcel-label",
                        html: `<div style="font-size:12px;color:#000;">${feature.nrPas}</div>`,
                      }),
                    });
                  }


                  if (center && f.type === "parcel") {

                    const zk = String(feature.zk ?? "").trim();

                    if (!zk || zk === "-" || zk === "0") return;

                    // Korrigjimet ekzistuese
                    const labelOffsets = {
                      "1088": { lat: 0, lng: -0.031 },
                      "3067": { lat: 0, lng: -0.005 },
                      "2806": { lat: 0.02, lng: -0.04 },
                      "2955": { lat: 0, lng: -0.02 },
                      "1084": { lat: 0.01, lng: 0.01 },
                      "1361": { lat: 0, lng: -0.005 },
                      "3367": { lat: 0.02, lng: -0.04 },
                      "2216": { lat: 0, lng: -0.01 },
                      "2618": { lat: -0.01, lng: 0.03 },


                      // Zonat e reja
                      "2471": { lat: -0.006, lng: -0.01 },
                      "1177": { lat: 0, lng: -0.016 },
                      "1418": { lat: 0, lng: 0 },
                      "2455": { lat: -0.004, lng: -0.025 },
                      "2563": { lat: 0, lng: -0.025 },
                      "2427": { lat: -0.009, lng: -0.025 },
                      "2619": { lat: 0, lng: 0 },
                      "3109": { lat: 0, lng: 0 },
                      "2494": { lat: 0, lng: 0 },


                    };

                    const offset = labelOffsets[zk] || { lat: 0, lng: 0 };

                    const shiftedCenter = L.latLng(
                      center.lat + offset.lat,
                      center.lng + offset.lng
                    );

                    feature._zkLabel = L.marker(shiftedCenter, {
                      interactive: false,
                      icon: L.divIcon({
                        className: "zk-label",
                        iconSize: [0, 0],
                        iconAnchor: [0, 0],
                        html: `
        <div class="zk-text"
             style="transform:translate(-50%, -50%);">
          ${zk}
        </div>
      `,
                      }),
                    });
                  }


                  if (center && f.type === "city") {
                    const cityName =
                      feature.properties?.NAME_2 ||
                      feature.properties?.NAME_1 ||
                      "City";

                    feature._label = L.marker(center, {
                      interactive: false,
                      icon: L.divIcon({
                        className: "city-label",
                        html: `<div style="font-size:9px;font-weight:600;margin-left:-10px">${cityName}</div>`,
                      }),
                    });
                  }

                  layer.on("click", () => {
                    let popupHtml = "";
                    for (const key in feature.normalized) {
                      popupHtml += `<b>${key.replace("_", " ")}:</b> ${feature.normalized[key]}<br/>`;
                    }
                    layer.bindPopup(popupHtml || "Nuk ka të dhëna").openPopup();
                  });

                  allFeatures.push(feature);
                } catch (e) {
                  // console.warn("⚠️ skip feature");
                }
              },
            }).addTo(map);
          } catch (e) {
            // console.warn("⛔ skip file:", f.url);
          }

          // ⏱ prevents freezing
          await new Promise((r) => setTimeout(r, 30));
        } catch (err) {
          console.error("Error loading:", f.url, err);
        }
      }

      featuresRef.current = allFeatures;
      updateLabels();


      if (urlZk) {
        zoomToZK(urlZk);
      }

    }
    let renderedZK = new Set();
    let timeout;

    function updateLabels() {
      if (!labelLayerRef.current) return;

      if (!mapRef.current) return;
      if (!mapRef.current._container) return;
      if (!mapRef.current._loaded) return;

      if (timeout) return;

      timeout = setTimeout(() => {
        labelLayerRef.current.clearLayers();
        renderedZK.clear();

        buildingMarkersLayer.clearLayers();

        // const bounds = map.getBounds();
        const map = mapRef.current;

        // 🔒 HARD GUARD
        if (!map || !map._container || !map._loaded) return;

        let bounds;
        try {
          bounds = map.getBounds();
          if (!bounds || !bounds.isValid()) return;
        } catch (e) {
          return; // map është në teardown ose invalid state
        }

        const zoom = map.getZoom();

        featuresRef.current.forEach((f) => {
          if (!f._layer || !f._center) return;

          const center = f._center;

          // mos rendero jashtë ekranit
          if (!bounds.contains(center)) return;

          // CITY LABELS
          if (f.type === "city" && zoom >= 6) {
            if (f._label) {
              labelLayerRef.current.addLayer(f._label);
            }
          }

          // ZK LABEL
          if (
            f.type === "parcel" &&
            zoom >= 10 &&
            zoom <= 14
          ) {
            if (!renderedZK.has(f.zk)) {
              renderedZK.add(f.zk);

              if (f._zkLabel) {
                labelLayerRef.current.addLayer(
                  f._zkLabel
                );
              }
            }
          }

          /* =========================================
             NDERTESAT - JESHILe ME E DUKSHME
          ========================================= */

          if (f.type === "building") {
            if (zoom >= 12) {
              f._layer.setStyle({
                color: "#00a83b",
                weight: 2.5,

                fillColor: "#00e64d",
                fillOpacity: 0.9,

                opacity: 1,
              });
            } else {
              f._layer.setStyle({
                color: "#008000",
                weight: 1,

                fillColor: "#008000",
                fillOpacity: 0.3,

                opacity: 1,
              });
            }
          }

          /* =========================================
             NR PASURIE
          ========================================= */

          if (
            (f.type === "parcel" ||
              f.type === "building") &&
            zoom >= 12
          ) {
            if (f._label) {
              labelLayerRef.current.addLayer(
                f._label
              );
            }
          }
        });

        timeout = null;
      }, 80); // pak më i butë → më smooth
    }

    loadLayersSequentially();
    map.whenReady(() => {
      updateLabels();
    });

    map.on("zoomend moveend", updateLabels);

    return () => {
      map.off();
      map.remove();
      mapRef.current = null;

    };
  }, []);


  useEffect(() => {
    if (urlZk) {
      setZk(urlZk);
    }
  }, [urlZk]);


  const zoomToZK = (zkValue) => {

    if (!mapRef.current) return;

    const key = normalizeText(zkValue);

    const layers = zkIndexRef.current[key];

    if (!layers || layers.length === 0) return;


    const validLayers = layers.filter(
      l => l && typeof l.getBounds === "function"
    );


    if (!validLayers.length) return;


    const group = L.featureGroup(validLayers);

    const bounds = group.getBounds();


    mapRef.current.flyToBounds(bounds, {

      padding: [60, 60],

      maxZoom: 17,

      duration: 2.5,

      easeLinearity: 0.25

    });



    validLayers.forEach(layer => {

      layer.setStyle({

        color: "#ff0000",

        weight: 3,

        fillOpacity: 0.55

      });

    });

  };


  const afatetIndex = Object.entries(afatetZK || {}).reduce((acc, [zk, val]) => {
    if (val?.name) {
      acc[normalizeText(val.name)] = zk;
    }
    return acc;
  }, {});

  const findZkByFshati = (fshati) => {
    const input = normalizeText(fshati);
    return afatetIndex[input] || null;
  };


  const trackSearch = async ({ zk, owner, fshati }) => {
    if (!zk || zk === "-" || zk === "0") return;

    try {
      await uploadStats(zk);

      await trackZkSearch({
        zk,
        owner,
        fshati,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      console.error(err);
    }
  };

  /* ================= SEARCH ================= */
  const handleSearch = async () => {
    const zkVal = normalizeText(zk);
    const ownerVal = normalizeText(owner);
    const fshatiVal = normalizeText(fshati);

    if (!zkVal && !ownerVal && !fshatiVal) {
      setMessage("Vendos të paktën një kriter kërkimi");
      setResults([]);
      setShowResultsModal(false);
      return;
    }

    if (zkVal) {
      zoomToZK(zkVal.trim());
    }

    const matches = featuresRef.current.filter((f) => {
      const zkName = normalizeText(f.normalized?.Zk_Emer);
      const owner = normalizeText((f.owners || []).join(" "));
      const zk = normalizeText(f.zk);

      return (
        (zkVal && (zk.includes(zkVal) || zkName.includes(zkVal))) ||
        (ownerVal && owner.includes(ownerVal)) ||
        (fshatiVal && zkName.includes(fshatiVal))
      );
    });

    const zkFromFshati = findZkByFshati(fshatiVal);

    // 🔥 FIX: dedup key për tracking
    const trackKey = `${zkVal}-${ownerVal}-${fshatiVal}`;


    // ❗ TRACK vetëm nëse ka kërkim valid
    await trackSearch({
      zk: zkVal || zkFromFshati || null,
      owner: ownerVal || null,
      fshati: fshatiVal || null,
      resultCount: zk || zkFromFshati
    });

    console.log("TRACK SEARCH CALLED:", {
      zk: zkVal || zkFromFshati || null,
      owner: ownerVal,
      fshati: fshatiVal,
      resultCount: zkVal || zkFromFshati
    });

    if (!matches.length) {
      setMessage("Nuk u gjet asnjë rezultat.");
      setResults([]);
      setShowResultsModal(false);
      return;
    }

    setMessage("");

    const shouldShowTable = ownerVal.length > 0;

    if (shouldShowTable) {
      setResults(matches.map((f) => f.normalized));
      setShowResultsModal(true);
    } else {
      setResults([]);
      setShowResultsModal(false);
    }

    const group = L.featureGroup(
      matches.map((f) => f._layer).filter(Boolean)
    );

    if (group.getLayers().length) {
      mapRef.current.flyToBounds(
        group.getBounds(),
        {
          padding: [50, 50],
          maxZoom: 18,
          duration: 2
        }
      );
    }

    matches.forEach((f) => {
      if (f._layer) {
        f._layer.setStyle({
          color: "red",
          weight: 3,
          fillOpacity: 0.5,
        });
      }
    });
  };



  /* ================= MODAL DRAG ================= */
  const onMouseDown = (e) => {
    dragging.current = true;
    const rect = modalRef.current.getBoundingClientRect();
    dragOffset.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const onMouseMove = (e) => {
    if (!dragging.current) return;
    modalRef.current.style.left = `${e.clientX - dragOffset.current.x}px`;
    modalRef.current.style.top = `${e.clientY - dragOffset.current.y}px`;
  };
  const onMouseUp = () => (dragging.current = false);

  useEffect(() => {
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  /* ================= RENDER ================= */
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <button
        id="menu-toggle"
        className="menu-btn"
        onClick={() => setSidebarVisible((prev) => !prev)}
      >
        ☰
      </button>

      {/* MAP AND SIDEBAR */}
      <div id="app-container" style={{ display: "flex", flex: 1 }}>
        {/* SIDEBAR */}
        {sidebarVisible && (
          <div
            className={`sidebar ${sidebarVisible ? "open" : ""}`}
            style={{
              width: "350px",
              overflowY: "auto",
              padding: "10px",
              transition: "transform 0.3s ease",
              zIndex: 2000,
            }}
          >
            <h2> Platforma e Afishimit Publik për Regjistrimin Fillestar</h2>

            <p>
              Afishimi Publik kryhet sipas ligjit 111/2018 “Për Kadastrën”, kjo
              fazë zgjat për 45 ditë nga momenti i afishimit. Njëkohësisht
              afishimet publikohen edhe pranë ambienteve të Njësive
              Administrative përkatëse.
            </p>

            <p style={{ fontSize: "13px" }}>
              Për çdo nevojë për saktësim të të dhënave të afishuara, të
              interesuarit mund të paraqesin kërkesë me shkrim pranë zyrave ku
              është kryer afishimi publik.
            </p>

            {/* SEARCH CARD */}
            <div
              style={{
                maxWidth: "380px",
                margin: "20px auto",
                padding: "20px",
                backgroundColor: "#fff",
                borderRadius: "12px",
                boxShadow: "0 6px 16px rgba(0,0,0,0.08)",
              }}
            >
              <h3 style={{ textAlign: "center", marginBottom: "16px" }}>
                Kërko Pasuri
              </h3>

              <input
                placeholder="Zona Kadastrale *"
                value={zk}
                onChange={(e) => setZk(e.target.value)}
                style={{
                  width: "100%",
                  padding: "10px",
                  marginBottom: "4px",
                  borderRadius: "6px",
                  border: "1px solid #ccc",
                  fontSize: "14px",
                }}
              />
              {!zk && (
                <div
                  style={{
                    color: "red",
                    fontSize: "13px",
                    marginBottom: "12px",
                  }}
                >
                  Ju lutem vendosni Zonën Kadastrale
                </div>
              )}

              <input
                placeholder="Fshati (Emri i Zonës Kadastrale)"
                value={fshati}
                onChange={(e) => setFshati(e.target.value)}
                style={{
                  width: "100%",
                  padding: "10px",
                  marginBottom: "4px",
                  borderRadius: "6px",
                  border: "1px solid #ccc",
                  fontSize: "14px",
                }}
              />

              {!fshati && (
                <div
                  style={{
                    color: "red",
                    fontSize: "13px",
                    marginBottom: "12px",
                  }}
                >
                  Ju lutem vendosni Zonën Kadastrale
                </div>
              )}

              <input
                placeholder="Emri dhe Mbiemri i Pronarit *"
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                style={{
                  width: "100%",
                  padding: "10px",
                  marginBottom: "4px",
                  borderRadius: "6px",
                  border: "1px solid #ccc",
                  fontSize: "14px",
                }}
              />
              {!owner && (
                <div
                  style={{
                    color: "red",
                    fontSize: "13px",
                    marginBottom: "18px",
                  }}
                >
                  Ju lutem vendosni Emrin dhe Mbiemrin e Pronarit
                </div>
              )}

              <div style={{ textAlign: "center" }}>
                <button
                  onClick={handleSearch}

                  style={{
                    width: "140px",
                    padding: "10px",
                    backgroundColor: "#004aad",
                    color: "#fff",
                    border: "none",
                    borderRadius: "6px",
                    fontSize: "14px",
                    fontWeight: 500,

                  }}
                >
                  🔍 Kërko
                </button>
              </div>
            </div>
            {message && (
              <div
                style={{
                  color: "darkred",
                  marginBottom: "12px",
                  fontSize: "14px",
                  fontWeight: "bold",
                }}
              >
                {message}
              </div>
            )}

            {/* OPEN NEW PAGE */}
            <button
              onClick={() => (window.location.hash = "#/lista")}
              style={{
                marginTop: "10px",
                display: "inline-flex",
                alignItems: "center",
                gap: "2px",
                background: "#f0f6ff",
                color: "#004aad",
                border: "1px solid #cfe0ff",
                borderRadius: "8px",
                padding: "8px 10px",
                cursor: "pointer",
                fontSize: "14px",
                fontWeight: 600,
                transition: "all 0.2s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "#e3eeff";
                e.currentTarget.style.transform = "translateY(-1px)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "#f0f6ff";
                e.currentTarget.style.transform = "translateY(0)";
              }}
            >
              🔍 Kërko emrin tënd në listë
            </button>
          </div>
        )}
        {/* MAP */}
        <div id="map" style={{ flex: 1, height: "100vh" }} />
      </div>

      {/* FOOTER */}
      <footer
        style={{
          backgroundColor: "#1e293b",
          color: "white",
          textAlign: "center",
          padding: "7px 0",
          fontSize: "14px",
          marginTop: "auto",
          width: "100%",
        }}
      >
        <p
          style={{
            margin: 0,
            fontSize: "12px",
            fontStyle: "italic",
            color: "white",
          }}
        >
          Të gjitha të drejtat e rezervuara për © Agjencinë Shtetërore të
          Kadastrës
        </p>
      </footer>

      {/* SEARCH RESULTS MODAL */}
      {showResultsModal && !isMobile && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            backgroundColor: "rgba(0,0,0,0.4)",
            zIndex: 9999,
          }}
        >
          <div
            ref={modalRef}
            onMouseDown={onMouseDown}
            style={{
              position: "absolute",
              top: "120px",
              left: "50%",
              transform: "translateX(-50%)",
              width: "700px",
              maxHeight: "75%",
              backgroundColor: "#fff",
              borderRadius: "10px",
              padding: "15px",
              overflow: "auto",
              boxShadow: "0 8px 25px rgba(0,0,0,0.35)",
              cursor: "move",
              color: "#000",
            }}
          >
            <button
              onClick={() => setShowResultsModal(false)}
              style={{
                position: "absolute",
                top: "8px",
                right: "10px",
                border: "none",
                background: "transparent",
                fontSize: "18px",
                cursor: "pointer",
                fontWeight: "bold",
                color: "black",
              }}
            >
              ✕
            </button>
            <h3 style={{ marginBottom: "10px" }}>Rezultatet e Kërkimit</h3>
            <div className="table-wrapper">
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: "13px",
                }}
              >
                <thead>
                  <tr style={{ background: "#f1f5f9" }}>
                    <th style={thStyle}>ZK</th>
                    <th style={thStyle}>Zona</th>
                    <th style={thStyle}>Nr. Pasurie</th>
                    <th style={thStyle}>Vol</th>
                    <th style={thStyle}>Faqe</th>
                    <th style={thStyle}>Pronarët</th>
                    <th style={thStyle}>Kufizimet</th>
                    <th style={thStyle}>Sipërfaqe</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((r, idx) => (
                    <tr
                      key={idx}
                      style={{
                        background: idx % 2 ? "#fafafa" : "#fff",
                        marginBottom: "10px",
                      }}
                    >
                      <td style={tdStyle} data-label="ZK">
                        {r.Zk_Numer}
                      </td>
                      <td style={tdStyle} data-label="Zona">
                        {r.Zk_Emer}
                      </td>
                      <td style={tdStyle} data-label="Nr. Pasurie">
                        {r.Nr_Pas}
                      </td>
                      <td style={tdStyle} data-label="Vol">
                        {r.Vol}
                      </td>
                      <td style={tdStyle} data-label="Faqe">
                        {r.Faqe}
                      </td>
                      <td style={tdStyle} data-label="Pronarët">
                        {r.Pronaret}
                      </td>
                      <td style={tdStyle} data-label="Kufizimet">
                        {r.Kufizimet}
                      </td>
                      <td style={tdStyle} data-label="Sipërfaqe">
                        {r.Siperfaqe}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}