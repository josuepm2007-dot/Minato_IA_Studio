import type { LearningState, QualityGateStatus } from '../../types';

export interface EngineeringTabProps {
  activeProjectPath: string;
  onAlert: (title: string, message: string) => Promise<void>;
  onConfirm: (
    title: string,
    message: string,
    variant?: 'info' | 'warning' | 'danger'
  ) => Promise<boolean>;
  onStatusMessage: (msg: string) => void;
}

export type EngineeringSection =
  | 'workflows'
  | 'skills'
  | 'learning'
  | 'quality'
  | 'security'
  | 'isolation'
  | 'extensions';

export const GATE_BADGE: Record<QualityGateStatus, string> = {
  PASS: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
  FAIL: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  WARNING: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  SKIPPED: 'border-slate-600/50 bg-slate-800/70 text-slate-300',
  NOT_AVAILABLE: 'border-slate-700/70 bg-slate-900 text-slate-400',
};

export const LEARNING_BADGE: Record<LearningState, string> = {
  Candidate: 'border-sky-500/35 bg-sky-500/10 text-sky-300',
  Evaluating: 'border-indigo-500/35 bg-indigo-500/10 text-indigo-300',
  Approved: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
  Rejected: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  Deprecated: 'border-slate-600 bg-slate-800/70 text-slate-400',
};

export const SEVERITY_BADGE: Record<string, string> = {
  critical: 'border-red-500/50 bg-red-500/20 text-red-200',
  high: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  medium: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  low: 'border-sky-500/35 bg-sky-500/10 text-sky-300',
};
