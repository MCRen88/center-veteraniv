// Row shapes of the tables the frontend reads (see supabase/migrations).
// The Supabase client itself is untyped; pages use these interfaces for the data they hold.

import type { TestDetails } from '../utils/testAnalytics';

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface RegistryRow {
  id: number;
  name: string;
  title: string;
  cert: string;
  date: string;
}

export interface TestScoreRow {
  id: string;
  user_id: string;
  mode: string;
  score: number;
  total: number;
  passed: boolean;
  details: TestDetails | null;
  created_at: string;
}

export interface UploadedDocument {
  id?: string;
  name: string;
  size: string;
  type?: string;
  dataUrl?: string;
}

export interface SignatureDetails {
  type?: string;
  standard?: string;
  signerName?: string;
  signerDrfo?: string;
  issuer?: string;
  serialNumber?: string;
  timestamp?: string;
  signature?: string;
  certificate?: string;
  signedData?: string;
  // 'verified' = checked by the api service (IIT library, OCSP); older rows: 'signed' | 'password_verified' | 'unverified'.
  status?: string;
  ocspStatus?: string;
  verification?: {
    verifiedAt?: string;
    library?: string;
    offline?: boolean;
    isQSCD?: boolean;
    certValidFrom?: string;
    certValidTo?: string;
    signerEdrpou?: string;
    signerOrg?: string;
    signerTitle?: string;
  };
  uploaded_documents?: {
    passport?: UploadedDocument[];
    education?: UploadedDocument[];
    experience?: UploadedDocument[];
    other?: UploadedDocument[];
  };
}

export interface ApplicationRow {
  id: string;
  app_number: string;
  lname: string;
  fname: string;
  mname: string | null;
  birthdate: string;
  passport: string | null;
  phone: string;
  email: string;
  level: string;
  education: string;
  experience: number;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  email_verified: boolean;
  approved_at?: string | null;
  approval_email_sent_at?: string | null;
  entrance_test_enabled?: boolean;
  entrance_test_token?: string | null;
  entrance_test_opened_at?: string | null;
  entrance_test_email_sent_at?: string | null;
  entrance_test_completed_at?: string | null;
  // Loaded only for a single application (it carries the uploaded scans); may be a JSON string in old rows.
  signature_details?: SignatureDetails | string | null;
}

export interface EntranceEvaluatedQuestion {
  id: number;
  moduleId: string;
  moduleName: string;
  topicName: string | null;
  questionType: 'single' | 'multiple' | 'boolean' | 'matching' | 'open';
  question: string;
  options: string[] | { left: string[]; right: string[] };
  answer: number | number[] | string | null;
  correctAnswer: number | number[] | null;
  explanation: string | null;
  isCorrect: boolean | null;
  timeSpent: number;
  changes: number;
}

export interface EntranceAttemptRow {
  id: string;
  application_id: string;
  score: number;
  max_auto_score: number;
  open_questions_count: number;
  open_review_status: 'pending' | 'reviewed' | 'not_applicable';
  open_score: number | null;
  reviewer_comment: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  terminated: boolean;
  details: {
    questions?: EntranceEvaluatedQuestion[];
    moduleBreakdown?: { moduleId: string; moduleName: string; score: number; maxAutoScore: number; openCount: number }[];
    totalTime?: number;
    tabSwitches?: number;
    terminated?: boolean;
    percentage?: number;
    level?: string;
  } | null;
  created_at: string;
}
