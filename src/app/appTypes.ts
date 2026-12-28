import type { ComponentType, CSSProperties } from 'react';
import type { ResearchCitation, TabId, UploadedAttachment } from '../types';

export type NavGroup = 'Estudio' | 'Inteligencia IA' | 'Ingeniería' | 'Sistema';

export interface NavItem {
  id: TabId;
  label: string;
  group: NavGroup;
  icon: ComponentType<{ size?: number; className?: string; style?: CSSProperties }>;
  accent: string;
}

export interface PendingLiveStudioRepairDraft {
  id: string;
  prompt: string;
  projectPath?: string;
  projectId?: string;
}

export interface PendingOverflowRetry {
  conversationId: string;
  text: string;
  attachments: UploadedAttachment[];
  documentIds: string[];
  onStreamUpdate: (info: {
    provider: string;
    model: string;
    text: string;
    researchStatus?: string;
    citations?: ResearchCitation[];
  }) => void;
}

export interface PendingAttempt {
  conversationId: string;
  text: string;
  attachments: UploadedAttachment[];
  onStreamUpdate: (info: {
    provider: string;
    model: string;
    text: string;
    researchStatus?: string;
    citations?: ResearchCitation[];
  }) => void;
}

export interface PendingRetry {
  text: string;
  attachments: UploadedAttachment[];
  onStreamUpdate: (info: {
    provider: string;
    model: string;
    text: string;
  }) => void;
}
