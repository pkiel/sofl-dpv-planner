// South Florida beach dive sites. Coordinates are approximate entry points;
// always confirm entries, flags and local rules before diving.
// tideStation = nearest NOAA CO-OPS prediction station. buoy = nearest NDBC/C-MAN station for live obs.
export const SITES = [
  {
    id: "juno-pier",
    features: ["reef", "ledges", "turtles"],
    typicalDepthFt: 25,
    county: "Palm Beach",
    name: "Juno Beach Pier",
    area: "Palm Beach County",
    lat: 26.893,
    lon: -80.0555,
    tideStation: "8722670",
    tideName: "Lake Worth Pier",
    buoy: "lkwf1",
    notes: "Ledges and reef a short scoot offshore. Watch boat traffic and Gulf Stream current pushes north."
  },
  {
    id: "blue-heron",
    features: ["macro", "shallow"],
    typicalDepthFt: 15,
    county: "Palm Beach",
    name: "Blue Heron Bridge (Phil Foster Park)",
    area: "Riviera Beach",
    lat: 26.7837,
    lon: -80.0423,
    tideStation: "8722670",
    tideName: "Lake Worth Pier",
    buoy: "lkwf1",
    inlet: true,
    notes:
      "Inlet site: dive around high slack. Tide times shown are for the ocean station, so slack at the bridge runs later. Check the park's posted tide table."
  },
  {
    id: "breakers",
    features: ["reef", "ledges", "turtles"],
    typicalDepthFt: 20,
    county: "Palm Beach",
    name: "Breakers Reef",
    area: "Palm Beach",
    lat: 26.7155,
    lon: -80.0325,
    tideStation: "8722670",
    tideName: "Lake Worth Pier",
    buoy: "lkwf1",
    notes: "Reef line close to shore. Strong north current is common; plan to scoot into the current first."
  },
  {
    id: "lake-worth",
    features: ["reef", "ledges"],
    typicalDepthFt: 20,
    county: "Palm Beach",
    name: "Lake Worth Beach (Pier)",
    area: "Lake Worth Beach",
    lat: 26.6127,
    lon: -80.0335,
    tideStation: "8722670",
    tideName: "Lake Worth Pier",
    buoy: "lkwf1",
    notes: "Stay clear of the pier and fishing lines. Reef ledges offshore."
  },
  {
    id: "delray-wreck",
    features: ["wreck", "shallow"],
    typicalDepthFt: 20,
    county: "Palm Beach",
    name: "Delray Beach Wreck (SS Inchulva)",
    area: "Delray Beach",
    lat: 26.4555,
    lon: -80.0585,
    tideStation: "8722956",
    tideName: "Port Everglades",
    buoy: "lkwf1",
    notes: "Shallow wreck about 150 yards out. Swim area rules apply; fly a dive flag."
  },
  {
    id: "pompano-dry-rocks",
    features: ["reef", "shallow"],
    typicalDepthFt: 15,
    county: "Broward",
    name: "Pompano Dry Rocks",
    area: "Pompano Beach",
    lat: 26.2155,
    lon: -80.089,
    tideStation: "8722956",
    tideName: "Port Everglades",
    buoy: "fwyf1",
    notes: "Shallow reef reachable from shore. Busy with boats on weekends."
  },
  {
    id: "lbts",
    features: ["reef", "ledges", "turtles"],
    typicalDepthFt: 20,
    county: "Broward",
    name: "Lauderdale-by-the-Sea",
    area: "Broward County",
    lat: 26.1905,
    lon: -80.0945,
    tideStation: "8722956",
    tideName: "Port Everglades",
    buoy: "fwyf1",
    notes: "Reef starts close to shore with deeper ledges further out, which suits a scooter well."
  }
];

export function customSite(lat, lon) {
  // Pick the nearer of the two main ocean tide stations.
  const north = lat > 26.35;
  return {
    id: "custom",
    name: `Custom spot (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
    area: "Custom",
    lat,
    lon,
    tideStation: north ? "8722670" : "8722956",
    tideName: north ? "Lake Worth Pier" : "Port Everglades",
    buoy: north ? "lkwf1" : "fwyf1",
    county: north ? "Palm Beach" : "Broward",
    features: [],
    typicalDepthFt: 20,
    notes: "Custom location picked on the map."
  };
}
