import { useEffect, type ReactNode } from 'react';

interface ModalProps {
  title: string;
  onClose: () => void;
  onConfirm?: () => void;
  confirmLabel?: string;
  infoOnly?: boolean;
  hideFooter?: boolean;
  footer?: ReactNode;
  wide?: boolean;
  closeDisabled?: boolean;
  children: ReactNode;
}

export function Modal({
  title,
  onClose,
  onConfirm,
  confirmLabel = '保存',
  infoOnly = false,
  hideFooter = false,
  footer,
  wide = false,
  closeDisabled = false,
  children,
}: ModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !closeDisabled) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, closeDisabled]);

  return (
    // Intentionally do NOT close on backdrop click/mouseup so drag-selecting or copying text
    // inside modal inputs never accidentally dismisses the dialog.
    <div className="modal-bg">
      <div className={`modal-box ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <strong style={{ fontSize: 15 }} title={title}>{title}</strong>
          <button
            type="button"
            className="btn btn-sm btn-quiet"
            disabled={closeDisabled}
            onClick={onClose}
            title="关闭 (Esc)"
          >
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? (
          <div className="modal-foot">{footer}</div>
        ) : (
          !hideFooter && (
            <div className="modal-foot">
              <div className="row-flex" style={{ justifyContent: 'flex-end' }}>
                {!infoOnly && (
                  <button type="button" className="btn btn-sm" onClick={onClose}>
                    取消
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    if (infoOnly) {
                      onClose();
                    } else if (onConfirm) {
                      onConfirm();
                    }
                  }}
                >
                  {infoOnly ? '关闭' : confirmLabel}
                </button>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}
