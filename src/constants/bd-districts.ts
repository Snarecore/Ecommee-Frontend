/**
 * The 64 districts of Bangladesh. Checkout asks for the district from this list so the server
 * can price delivery by exact district (it must match the backend's list in
 * Cloth-backend/src/configs/delivery-zones.ts).
 */
export const BD_DISTRICTS = [
  "Bagerhat", "Bandarban", "Barguna", "Barishal", "Bhola", "Bogura", "Brahmanbaria", "Chandpur",
  "Chapai Nawabganj", "Chattogram", "Chuadanga", "Cox's Bazar", "Cumilla", "Dhaka", "Dinajpur",
  "Faridpur", "Feni", "Gaibandha", "Gazipur", "Gopalganj", "Habiganj", "Jamalpur", "Jashore",
  "Jhalokati", "Jhenaidah", "Joypurhat", "Khagrachhari", "Khulna", "Kishoreganj", "Kurigram",
  "Kushtia", "Lakshmipur", "Lalmonirhat", "Madaripur", "Magura", "Manikganj", "Meherpur",
  "Moulvibazar", "Munshiganj", "Mymensingh", "Naogaon", "Narail", "Narayanganj", "Narsingdi",
  "Natore", "Netrokona", "Nilphamari", "Noakhali", "Pabna", "Panchagarh", "Patuakhali",
  "Pirojpur", "Rajbari", "Rajshahi", "Rangamati", "Rangpur", "Satkhira", "Shariatpur",
  "Sherpur", "Sirajganj", "Sunamganj", "Sylhet", "Tangail", "Thakurgaon",
] as const;

const ALIASES: Record<string, string> = {
  "dhaka city": "Dhaka", barisal: "Barishal", bogra: "Bogura", chittagong: "Chattogram",
  comilla: "Cumilla", jessore: "Jashore", "coxs bazar": "Cox's Bazar",
};

/** The district for a saved city value (old free-text addresses), or "" when it is not one. */
export function toDistrict(city: string | null | undefined): string {
  const key = String(city || "").toLowerCase().replace(/['’`.]/g, "").replace(/\s+/g, " ").trim();
  if (!key) return "";
  const exact = BD_DISTRICTS.find((d) => d.toLowerCase().replace(/['’`.]/g, "") === key);
  return exact || ALIASES[key] || "";
}
