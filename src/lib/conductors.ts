// Conductor specifications database with strict color mapping.
// Colors are used consistently in 2D, 3D, legend, and edit panels.

export interface ConductorSpec {
  id: string;              // display id, e.g. "#4 ACSR"
  material: "ACSR" | "AAC" | "AAAC" | "Copper" | "ALUMINUM";
  size: string;            // "#4", "336", "795"
  stranding: string;       // "7/1", "26/7"
  codeWord: string;
  weight_lb_per_ft: number;
  ratedStrength_lb: number;
  diameter_in: number;
  ampacity_A: number;
  dcResistance_ohm_per_ft: number; // @20°C
  acResistance_ohm_per_ft: number; // @50°C
  color: string;           // hex per client color mapping
  colorName: string;
}

// Client-specified color mapping for aluminum conductors.
// #795 gets Orange (default; "clear" not renderable in 3D so orange is used).
export const CONDUCTOR_LIBRARY: ConductorSpec[] = [
  {
    id: "#4 ACSR", material: "ACSR", size: "#4", stranding: "7/1", codeWord: "Swanate",
    weight_lb_per_ft: 0.0670, ratedStrength_lb: 2280, diameter_in: 0.257,
    ampacity_A: 148, dcResistance_ohm_per_ft: 0.0003814, acResistance_ohm_per_ft: 0.0004680,
    color: "#f97316", colorName: "Orange",
  },
  {
    id: "#2 ACSR", material: "ACSR", size: "#2", stranding: "7/1", codeWord: "Sparate",
    weight_lb_per_ft: 0.1067, ratedStrength_lb: 3510, diameter_in: 0.325,
    ampacity_A: 180, dcResistance_ohm_per_ft: 0.0002396, acResistance_ohm_per_ft: 0.0003010,
    color: "#dc2626", colorName: "Red",
  },
  {
    id: "1/0 ACSR", material: "ACSR", size: "1/0", stranding: "6/1", codeWord: "Raven",
    weight_lb_per_ft: 0.1452, ratedStrength_lb: 4380, diameter_in: 0.398,
    ampacity_A: 235, dcResistance_ohm_per_ft: 0.0001610, acResistance_ohm_per_ft: 0.0001960,
    color: "#eab308", colorName: "Yellow",
  },
  {
    id: "2/0 ACSR", material: "ACSR", size: "2/0", stranding: "6/1", codeWord: "Quail",
    weight_lb_per_ft: 0.1831, ratedStrength_lb: 5300, diameter_in: 0.447,
    ampacity_A: 275, dcResistance_ohm_per_ft: 0.0001280, acResistance_ohm_per_ft: 0.0001560,
    color: "#6b7280", colorName: "Gray",
  },
  {
    id: "4/0 ACSR", material: "ACSR", size: "4/0", stranding: "6/1", codeWord: "Penguin",
    weight_lb_per_ft: 0.2910, ratedStrength_lb: 8350, diameter_in: 0.563,
    ampacity_A: 340, dcResistance_ohm_per_ft: 0.0000806, acResistance_ohm_per_ft: 0.0000982,
    color: "#ec4899", colorName: "Pink",
  },
  {
    id: "336 AAC", material: "AAC", size: "336", stranding: "19", codeWord: "Tulip",
    weight_lb_per_ft: 0.3158, ratedStrength_lb: 6150, diameter_in: 0.666,
    ampacity_A: 513, dcResistance_ohm_per_ft: 0.0000514, acResistance_ohm_per_ft: 0.0000579,
    color: "#16a34a", colorName: "Green",
  },
  {
    id: "336 ACSR", material: "ACSR", size: "336", stranding: "26/7", codeWord: "Linnet",
    weight_lb_per_ft: 0.4630, ratedStrength_lb: 14100, diameter_in: 0.720,
    ampacity_A: 520, dcResistance_ohm_per_ft: 0.0000505, acResistance_ohm_per_ft: 0.0000568,
    color: "#16a34a", colorName: "Green",
  },
  {
    id: "795 AAC", material: "AAC", size: "795", stranding: "19", codeWord: "Arbutus",
    weight_lb_per_ft: 0.7463, ratedStrength_lb: 13900, diameter_in: 1.026,
    ampacity_A: 878, dcResistance_ohm_per_ft: 0.0000217, acResistance_ohm_per_ft: 0.0000249,
    color: "#fb923c", colorName: "Orange",
  },
  {
    id: "795 ACSR", material: "ACSR", size: "795", stranding: "26/7", codeWord: "Drake",
    weight_lb_per_ft: 1.0904, ratedStrength_lb: 31500, diameter_in: 1.108,
    ampacity_A: 880, dcResistance_ohm_per_ft: 0.0000213, acResistance_ohm_per_ft: 0.0000245,
    color: "#fb923c", colorName: "Orange",
  },
];

const BY_ID = new Map(CONDUCTOR_LIBRARY.map((c) => [c.id, c]));

export function getConductorSpec(id: string): ConductorSpec | undefined {
  if (BY_ID.has(id)) return BY_ID.get(id);
  // Loose match: strip whitespace / capitalization
  const norm = id.replace(/\s+/g, "").toUpperCase();
  return CONDUCTOR_LIBRARY.find((c) => c.id.replace(/\s+/g, "").toUpperCase() === norm);
}

export function conductorColor(id: string, fallback = "#111827"): string {
  return getConductorSpec(id)?.color ?? fallback;
}

export const CONDUCTOR_IDS = CONDUCTOR_LIBRARY.map((c) => c.id);
