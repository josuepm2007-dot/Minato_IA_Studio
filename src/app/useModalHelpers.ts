import { useCallback } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { ModalRequest } from '../components/ModalDialog';

export interface ModalHelpersDeps {
  setModal: Dispatch<SetStateAction<ModalRequest | null>>;
}

export function useModalHelpers(deps: ModalHelpersDeps) {
  const { setModal } = deps;
  const showAlert = useCallback((title: string, message: string) => {
    return new Promise<void>((resolve) => {
      setModal({
        mode: 'alert',
        title,
        message,
        variant: 'info',
        resolve: () => resolve(),
      });
    });
  }, []);

  const showConfirm = useCallback(
    (
      title: string,
      message: string,
      variant: 'info' | 'warning' | 'danger' = 'info'
    ) => {
      return new Promise<boolean>((resolve) => {
        setModal({
          mode: 'confirm',
          title,
          message,
          variant,
          resolve: (v) => resolve(Boolean(v)),
        });
      });
    },
    []
  );

  const showPrompt = useCallback(
    (title: string, message: string, defaultValue = '') => {
      return new Promise<string | null>((resolve) => {
        setModal({
          mode: 'prompt',
          title,
          message,
          defaultValue,
          resolve: (v) => resolve(typeof v === 'string' ? v : null),
        });
      });
    },
    []
  );

  const showSelect = useCallback(
    (title: string, message: string, options: string[]) => {
      return new Promise<string | null>((resolve) => {
        setModal({
          mode: 'select',
          title,
          message,
          options,
          resolve: (v) => resolve(typeof v === 'string' ? v : null),
        });
      });
    },
    []
  );
  return { showAlert, showConfirm, showPrompt, showSelect };
}
