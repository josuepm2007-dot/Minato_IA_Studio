import type { Dispatch, SetStateAction } from 'react';
import type { User } from 'firebase/auth';
import { auth, signInWithGoogle, signOutUser } from '../firebase';
import {
  createUserConversation,
  deleteUserConversation,
  renameUserConversation,
  updateUserConversation,
} from '../services/firestoreStore';
import { persistenceSyncManager } from '../services/persistenceSyncManager';
import type { ChatMessage, Conversation } from '../types';
import {
  deleteLocalConversationData,
  loadLocalConversations,
  saveLocalConversations,
  saveLocalMessagesForConversation,
} from '../utils/conversationStorage';
import { clearFirebaseSession } from '../utils/http';
import type { useModalHelpers } from './useModalHelpers';
import type { useSyncRefreshHandlers } from './useSyncRefreshHandlers';

export interface AuthConversationHandlersDeps {
  cloudUser: User | null;
  setAuthBusy: Dispatch<SetStateAction<boolean>>;
  conversations: Conversation[];
  setConversations: Dispatch<SetStateAction<Conversation[]>>;
  activeConversationId: string | null;
  setActiveConversationId: Dispatch<SetStateAction<string | null>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  activeProjectId: string;
  showAlert: ReturnType<typeof useModalHelpers>['showAlert'];
  showConfirm: ReturnType<typeof useModalHelpers>['showConfirm'];
  showPrompt: ReturnType<typeof useModalHelpers>['showPrompt'];
  refreshConversations: ReturnType<typeof useSyncRefreshHandlers>['refreshConversations'];
}

export function createAuthConversationHandlers(deps: AuthConversationHandlersDeps) {
  const {
    cloudUser, setAuthBusy, conversations,
    setConversations, activeConversationId, setActiveConversationId,
    setMessages, activeProjectId, showAlert,
    showConfirm, showPrompt, refreshConversations,
  } = deps;
  const handleGoogleSignIn = async () => {
    setAuthBusy(true);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      if (rawMsg.includes('auth/unauthorized-domain')) {
        const host = window.location.hostname;
        const projectId = auth.app.options.projectId || '';
        await showAlert(
          'Dominio no autorizado en Firebase',
          `Este dominio (${host}) aún no está autorizado en Firebase Authentication.\n\nPara iniciar sesión con tu cuenta existente, abre Firebase Console → Authentication → Settings → Authorized domains${projectId ? ` (proyecto: ${projectId})` : ''} y agrega:\n${host}`
        );
      } else {
        await showAlert('Inicio de sesión', rawMsg);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleSignOut = async () => {
    const ok = await showConfirm(
      'Cerrar sesión de nube',
      'Tus datos seguirán guardados de forma segura en Firebase Firestore. ¿Desconectar esta sesión?',
      'info'
    );
    if (!ok) return;
    setAuthBusy(true);
    try {
      await clearFirebaseSession();
      await signOutUser();
    } finally {
      setAuthBusy(false);
    }
  };


  const handleCreateConversation = async (projectIdOverride?: string) => {
    const linkedProjectId =
      projectIdOverride !== undefined
        ? projectIdOverride || undefined
        : activeProjectId || undefined;
    if (cloudUser) {
      let created: Conversation | null = null;
      await persistenceSyncManager.runConfirmedSave(
        'conv_create',
        async () => {
          created = await createUserConversation(
            cloudUser.uid,
            'Nueva conversación',
            {
              projectId: linkedProjectId,
            }
          );
        },
        undefined
      );
      if (created) {
        await refreshConversations((created as Conversation).id, cloudUser);
      }
      return;
    }
    const now = new Date().toISOString();
    const created: Conversation = {
      id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: 'Nueva conversación',
      ...(linkedProjectId ? { projectId: linkedProjectId } : {}),
      created_at: now,
      updated_at: now,
      message_count: 0,
    };
    const next = [created, ...loadLocalConversations()];
    saveLocalConversations(next);
    saveLocalMessagesForConversation(created.id, []);
    setConversations(next);
    setActiveConversationId(created.id);
    setMessages([]);
  };

  const handleRenameConversation = async (targetId?: string) => {
    const conv = conversations.find(
      (c) => c.id === (targetId || activeConversationId)
    );
    if (!conv) return;
    const newTitle = await showPrompt(
      'Renombrar conversación',
      'Nuevo título:',
      conv.title
    );
    if (newTitle === null) return;
    if (cloudUser) {
      try {
        await persistenceSyncManager.runConfirmedSave(
          `conv_rename_${conv.id}`,
          async () => {
            await renameUserConversation(cloudUser.uid, conv.id, newTitle);
          }
        );
        await refreshConversations(conv.id, cloudUser);
      } catch (err: unknown) {
        await showAlert(
          'MINATO Beta',
          err instanceof Error ? err.message : String(err)
        );
      }
      return;
    }
    const clean = newTitle.trim();
    if (!clean) {
      await showAlert(
        'MINATO Beta',
        'El título de la conversación no puede estar vacío.'
      );
      return;
    }
    const next = loadLocalConversations().map((c) =>
      c.id === conv.id
        ? { ...c, title: clean, updated_at: new Date().toISOString() }
        : c
    );
    saveLocalConversations(next);
    setConversations(next);
  };

  const handleDeleteConversation = async (targetId?: string) => {
    const conv = conversations.find(
      (c) => c.id === (targetId || activeConversationId)
    );
    if (!conv) return;
    const ok = await showConfirm(
      'Eliminar conversación definitivamente',
      `¿Eliminar permanentemente la conversación '${conv.title}' y su historial?`,
      'danger'
    );
    if (!ok) return;
    if (cloudUser) {
      await persistenceSyncManager.runConfirmedSave(
        `conv_del_${conv.id}`,
        async () => {
          await deleteUserConversation(cloudUser.uid, conv.id);
        }
      );
      await refreshConversations(undefined, cloudUser);
      return;
    }
    deleteLocalConversationData(conv.id);
    await refreshConversations(undefined, null);
  };

  const handleArchiveConversation = async (
    conversationId: string,
    archived: boolean
  ) => {
    setConversations((prev) => {
      const next = prev.map((c) =>
        c.id === conversationId
          ? { ...c, archived, updated_at: new Date().toISOString() }
          : c
      );
      if (!cloudUser) saveLocalConversations(next);
      return next;
    });
    if (cloudUser) {
      await persistenceSyncManager.runConfirmedSave(
        `conv_arch_${conversationId}`,
        async () => {
          await updateUserConversation(cloudUser.uid, conversationId, {
            archived,
          });
        },
        {
          key: `conv_arch_${conversationId}`,
          label: archived ? 'Archivar conversación' : 'Desarchivar conversación',
          payload: {
            kind: 'conv_update',
            conversationId,
            patch: { archived },
          },
        }
      );
    }
  };

  const handleTrashConversation = async (conversationId: string) => {
    const deletedAt = new Date().toISOString();
    setConversations((prev) => {
      const next = prev.map((c) =>
        c.id === conversationId ? { ...c, deletedAt } : c
      );
      if (!cloudUser) saveLocalConversations(next);
      return next;
    });
    if (cloudUser) {
      await persistenceSyncManager.runConfirmedSave(
        `conv_trash_${conversationId}`,
        async () => {
          await updateUserConversation(cloudUser.uid, conversationId, {
            deletedAt,
          });
        }
      );
    }
  };

  const handleRestoreConversation = async (conversationId: string) => {
    setConversations((prev) => {
      const next = prev.map((c) =>
        c.id === conversationId ? { ...c, deletedAt: null } : c
      );
      if (!cloudUser) saveLocalConversations(next);
      return next;
    });
    if (cloudUser) {
      await persistenceSyncManager.runConfirmedSave(
        `conv_restore_${conversationId}`,
        async () => {
          await updateUserConversation(cloudUser.uid, conversationId, {
            deletedAt: null,
          });
        }
      );
    }
  };

  const handleLinkConversationProject = async (
    conversationId: string,
    projectId: string
  ) => {
    setConversations((prev) => {
      const next = prev.map((c) =>
        c.id === conversationId
          ? {
              ...c,
              projectId: projectId || undefined,
              updated_at: new Date().toISOString(),
            }
          : c
      );
      if (!cloudUser) saveLocalConversations(next);
      return next;
    });
    if (cloudUser) {
      await persistenceSyncManager.runConfirmedSave(
        `conv_proj_${conversationId}`,
        async () => {
          await updateUserConversation(cloudUser.uid, conversationId, {
            projectId,
          });
        },
        {
          key: `conv_proj_${conversationId}`,
          label: 'Vincular conversación a proyecto',
          payload: {
            kind: 'conv_update',
            conversationId,
            patch: { projectId },
          },
        }
      );
    }
  };
  return {
    handleGoogleSignIn, handleGoogleSignOut, handleCreateConversation,
    handleRenameConversation, handleDeleteConversation, handleArchiveConversation,
    handleTrashConversation, handleRestoreConversation, handleLinkConversationProject,
  };
}
