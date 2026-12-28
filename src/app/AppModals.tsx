import type { Dispatch, RefObject, SetStateAction } from 'react';
import {
  KeySwitchModal,
  type KeySwitchRequest,
} from '../components/KeySwitchModal';
import { MemoryManagerModal } from '../components/MemoryManagerModal';
import { ModalDialog, type ModalRequest } from '../components/ModalDialog';
import type {
  AgentProfile,
  MemoryScope,
  ProviderPreset,
  PublicProvider,
  TabId,
} from '../types';
import type { PendingRetry } from './appTypes';
import type { useProviderHandlers } from './useProviderHandlers';
import type { useChatAttempt } from './useChatAttempt';
import type { createCatalogChatHandlers } from './catalogChatHandlers';

export interface AppModalsProps {
  memoryModalOpen: boolean;
  setMemoryModalOpen: Dispatch<SetStateAction<boolean>>;
  activeProjectPath: string;
  agents: AgentProfile[];
  memoryInitialScope: MemoryScope | 'all';
  memoryInitialScopeId: string;
  modal: ModalRequest | null;
  setModal: Dispatch<SetStateAction<ModalRequest | null>>;
  keySwitchModal: KeySwitchRequest | null;
  setKeySwitchModal: Dispatch<SetStateAction<KeySwitchRequest | null>>;
  providers: PublicProvider[];
  availableProviders: string[];
  presets: Record<string, ProviderPreset>;
  handleRotateProviderKey: ReturnType<typeof useProviderHandlers>['handleRotateProviderKey'];
  setStatusMessage: Dispatch<SetStateAction<string>>;
  pendingRetryRef: RefObject<PendingRetry | null>;
  sendChatAttempt: ReturnType<typeof useChatAttempt>['sendChatAttempt'];
  handleSelectProvider: ReturnType<typeof createCatalogChatHandlers>['handleSelectProvider'];
  setActiveTab: Dispatch<SetStateAction<TabId>>;
}

export function AppModals({
  memoryModalOpen,
  setMemoryModalOpen,
  activeProjectPath,
  agents,
  memoryInitialScope,
  memoryInitialScopeId,
  modal,
  setModal,
  keySwitchModal,
  setKeySwitchModal,
  providers,
  availableProviders,
  presets,
  handleRotateProviderKey,
  setStatusMessage,
  pendingRetryRef,
  sendChatAttempt,
  handleSelectProvider,
  setActiveTab,
}: AppModalsProps) {
  return (
    <>
      <MemoryManagerModal
        open={memoryModalOpen}
        onClose={() => setMemoryModalOpen(false)}
        activeProjectPath={activeProjectPath}
        agents={agents}
        initialScope={memoryInitialScope}
        initialScopeId={memoryInitialScopeId}
      />

      <ModalDialog modal={modal} onClose={() => setModal(null)} />
      <KeySwitchModal
        request={keySwitchModal}
        providers={providers}
        availableProviders={availableProviders}
        presets={presets}
        onClose={() => setKeySwitchModal(null)}
        onApplyNewKey={async ({
          providerName,
          newKey,
          archiveOldKey,
          markOldExhausted,
          retry,
        }) => {
          await handleRotateProviderKey({
            name: providerName,
            newKey,
            archiveOldKey,
            markOldExhausted,
          });
          setKeySwitchModal(null);
          setStatusMessage(`Nueva clave guardada para ${providerName}`);
          if (retry && pendingRetryRef.current) {
            const pending = pendingRetryRef.current;
            pendingRetryRef.current = null;
            await sendChatAttempt(
              pending.text,
              pending.onStreamUpdate,
              pending.attachments,
              { skipUserAppend: true, providerOverride: providerName }
            );
          }
        }}
        onSelectBackupKey={async ({
          providerName,
          backupIndex,
          markOldExhausted,
          retry,
        }) => {
          await handleRotateProviderKey({
            name: providerName,
            backupIndex,
            archiveOldKey: true,
            markOldExhausted,
          });
          setKeySwitchModal(null);
          setStatusMessage(`Clave de respaldo activada en ${providerName}`);
          if (retry && pendingRetryRef.current) {
            const pending = pendingRetryRef.current;
            pendingRetryRef.current = null;
            await sendChatAttempt(
              pending.text,
              pending.onStreamUpdate,
              pending.attachments,
              { skipUserAppend: true, providerOverride: providerName }
            );
          }
        }}
        onSwitchProvider={async (altProvider, retry) => {
          await handleSelectProvider(altProvider);
          setKeySwitchModal(null);
          setStatusMessage(`Cambiado a ${altProvider}`);
          if (retry && pendingRetryRef.current) {
            const pending = pendingRetryRef.current;
            pendingRetryRef.current = null;
            await sendChatAttempt(
              pending.text,
              pending.onStreamUpdate,
              pending.attachments,
              { skipUserAppend: true, providerOverride: altProvider }
            );
          }
        }}
        onOpenProvidersTab={() => setActiveTab('providers')}
      />
    </>
  );
}
