export type Customer = {
  id: string;
  name: string;
  phone: string;
  phone2: string;
  neighborhood: string;
  address: string;
  pboNumber: string;
  lineNumber: string;
  notes: string;
  photos: Photo[];
  pboId?: string;
  areaId?: string;
  originalNeighborhood?: string;
  originalPboId?: string;
  originalPboNumber?: string;
  createdAt: number;
  updatedAt: number;
};

export type FaultStatus = 'pending' | 'in_progress' | 'completed';

export type WorkSession = {
  startedAt: number;
  endedAt?: number;
};

export type FaultTransfer = {
  id: string;
  toTeam: string;
  transferredAt: number;
  notes?: string;
  returnedAt?: number;
  resultNotes?: string;
};

export type SignalMeasurement = {
  value: number;
  recordedAt: number;
};

export type Fault = {
  id: string;
  customerId: string;
  customerName: string;
  address: string;
  phone: string;
  phone2?: string;
  extraPhones?: string[];
  pboNumber: string;
  faultType: string;
  actualFaultType?: string;
  description: string;
  solution?: string;
  completionNotes?: string;
  signalDbm?: number;
  signalHistory?: SignalMeasurement[];
  durationMinutes?: number;
  workDurationMs?: number;
  workSessions?: WorkSession[];
  startedAt?: number;
  completedAt?: number;
  transfers?: FaultTransfer[];
  date: number;
  photos: Photo[];
  notes: string;
  status: FaultStatus;
  areaId?: string;
  pboId?: string;
  scanSheetId?: string;
  scanRecordId?: string;
  originalAreaId?: string;
  originalAreaCode?: string;
  originalPboId?: string;
  originalPboNumber?: string;
  createdAt: number;
  updatedAt: number;
};

export type VisitStatus = 'pending' | 'in_progress' | 'completed';

export type Visit = {
  id: string;
  customerId: string;
  customerName: string;
  address: string;
  phone: string;
  status: VisitStatus;
  durationMinutes?: number;
  workDurationMs?: number;
  workSessions?: WorkSession[];
  startedAt?: number;
  completedAt?: number;
  notes: string;
  date: string; // YYYY-MM-DD
  createdAt: number;
  updatedAt: number;
};

export type Neighborhood = {
  id: string;
  name: string;
  pboInfo: string;
  cableInfo: string;
  commonFaults: string;
  notes: string;
  photos: Photo[];
  createdAt: number;
  updatedAt: number;
};

export type EntitySource = 'manual' | 'scan_import';

export type Area = {
  id: string;
  code: string;
  source?: EntitySource;
  sourceSheetId?: string;
  sourceSheetDate?: string;
  createdAt: number;
  updatedAt: number;
};

export type PboLocationStatus = 'measured' | 'estimated' | 'estimated_low';

export type Pbo = {
  id: string;
  areaId: string;
  number: string;
  capacity: number; // 8 or 16 ports
  source?: EntitySource;
  sourceSheetId?: string;
  sourceSheetDate?: string;
  originalAreaId?: string;
  originalAreaCode?: string;
  originalNumber?: string;
  lat?: number;
  lng?: number;
  locationAccuracy?: number;
  locationUpdatedAt?: number;
  locationNote?: string;
  locationStatus?: PboLocationStatus;
  plan_site?: string;
  plan_x_pt?: number;
  plan_y_pt?: number;
  createdAt: number;
  updatedAt: number;
};

export type FaultType = {
  id: string;
  name: string;
  createdAt: number;
};

export type Photo = {
  id: string;
  blob: Blob;
  type: string;
};

export type ScanSheetStatus = 'under_review' | 'in_followup' | 'completed' | 'archived';

export type ScanFieldStatus =
  | 'recognized'
  | 'reconstructed'
  | 'missing'
  | 'ambiguous'
  | 'corrected';

export type ScanNormalizedBBox = {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
};

export type ScanFieldMeta = {
  status: ScanFieldStatus;
  confidence?: number;
  originalText?: string;
  bbox?: ScanNormalizedBBox;
  reason?: string;
  sourceImageIndex?: number;
};

export type ScanSemanticFieldKey =
  | 'date'
  | 'landline'
  | 'name'
  | 'area'
  | 'address'
  | 'pbo'
  | 'mobiles'
  | 'notes';

export type ScanRecord = {
  id: string;
  date: string; // YYYY-MM-DD or '' if incomplete
  time: string | null; // HH:mm or null
  landline: string;
  name: string;
  address: string;
  mobiles: string[];
  incompleteDate?: boolean;
  approvedFaultId?: string;
  approvedAt?: number;
  ignored?: boolean;
  mergedIntoId?: string;
  // Additive semantic & OCR inspection fields (optional for full backward compatibility)
  areaCode?: string;
  areaId?: string;
  pboNumber?: string;
  pboId?: string;
  originalAreaCode?: string;
  originalAreaId?: string;
  originalPboNumber?: string;
  originalPboId?: string;
  needsAreaReview?: boolean;
  notes?: string;
  sourceRowNumber?: number;
  sourceImageIndex?: number;
  ocrConfidence?: number;
  rawOcrLine?: string;
  fieldMeta?: Partial<Record<ScanSemanticFieldKey, ScanFieldMeta>>;
};

export type ScanSheet = {
  id: string;
  title: string;
  scanDate: string; // YYYY-MM-DD
  status: ScanSheetStatus;
  records: ScanRecord[];
  createdAt: number;
  updatedAt: number;
  archivedAt?: number;
};

export type MergeRuleKind = 'area' | 'pbo';
export type MergeRuleMode = 'auto' | 'suggest';
export type MergeRuleDecision = 'merge' | 'rename' | 'new_box' | 'ignore';

export type MergeRule = {
  id: string;
  kind: MergeRuleKind;
  oldKey: string;
  oldName: string;
  oldEntityId?: string;
  areaId?: string;
  areaCode?: string;
  oldCapacity?: number;
  targetId: string;
  targetName: string;
  mode?: MergeRuleMode;
  decision?: MergeRuleDecision;
  createdAt: number;
};

export type IgnoredSuggestionKind =
  | 'similar_areas'
  | 'duplicate_pbo_same_area'
  | 'similar_pbo_pair'
  | 'proximity_pbo';

export type IgnoredSuggestion = {
  key: string;
  kind: IgnoredSuggestionKind;
  itemIds: string[];
  itemKeys?: string[];
  itemLabels: string[];
  areaId?: string;
  areaCode?: string;
  ignoredAt: number;
};

export interface Schema {
  customers: Customer;
  faults: Fault;
  visits: Visit;
  neighborhoods: Neighborhood;
  faultTypes: FaultType;
  areas: Area;
  pbos: Pbo;
  scanSheets: ScanSheet;
}

export const STORE_NAMES: (keyof Schema)[] = [
  'customers',
  'faults',
  'visits',
  'neighborhoods',
  'faultTypes',
  'areas',
  'pbos',
  'scanSheets',
];
