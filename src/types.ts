export type Band = { upTo: number | null; usd: number };
/** USD per one unit, or graduated bands in absolute units (each rate applies inside its band). */
export type Rate = number | Band[];

export interface Plan {
  id: string;
  name: string;
  monthlyUsd: number;
  /** True when the plan stops serving at its limits instead of billing overage. */
  hardCap?: boolean;
  /** Usage credit in USD that is subtracted from metered charges. */
  creditUsd?: number;
  included: Record<string, number>;
  overage: Record<string, Rate>;
  /** Flat-priced capacity tiers: pay `usd` for the first tier that fits the usage. */
  flat?: Record<string, { upTo: number; usd: number }[]>;
  notes?: string;
}

export interface Model {
  id: string;
  inUsd: number;
  outUsd: number;
}

export type Category =
  | 'hosting' | 'database' | 'auth' | 'ai' | 'email' | 'sms'
  | 'cache' | 'payments' | 'maps' | 'search' | 'mobile' | 'other';

export interface Service {
  id: string;
  name: string;
  category: Category;
  pricingUrl: string;
  checked: string;
  plans?: Plan[];
  models?: Model[];
  /** Model used for the estimate when none is found in the code. */
  defaultModel?: string;
  /** Shown in the report instead of a cost (for example percentage fees). */
  feeNote?: string;
  notes?: string;
}

export interface SourceFile {
  /** Path relative to the scanned root, with forward slashes. */
  rel: string;
  abs: string;
  text: string;
}

export interface Detected {
  id: string;
  evidence: string[];
  assumed?: boolean;
}

export type Severity = 'critical' | 'high' | 'medium' | 'low';

export type Area = 'bill' | 'security' | 'data' | 'payments' | 'upkeep';

export interface Finding {
  rule: string;
  /** What the finding puts at risk. Absent means the bill. */
  area?: Area;
  severity: Severity;
  title: string;
  file: string;
  line: number;
  detail: string;
  fix: string;
  /** Estimated USD per hour if abused at the stated request rate. */
  drainPerHourUsd?: number;
  caveat?: string;
  /** Where the paid call itself is, when it is not in `file`. */
  site?: string;
  /** Every route that reaches the same paid call. */
  routes?: string[];
}

export interface Features {
  ssr: boolean;
  serverRoutes: boolean;
  supabaseAuth: boolean;
  supabaseStorage: boolean;
  supabaseRealtime: boolean;
  supabaseFunctions: boolean;
  firebaseAuth: boolean;
  firestore: boolean;
  firebaseStorage: boolean;
  firebaseFunctions: boolean;
  firebaseHosting: boolean;
  cfWorker: boolean;
  cfD1: boolean;
  cfR2: boolean;
  expoUpdates: boolean;
}
