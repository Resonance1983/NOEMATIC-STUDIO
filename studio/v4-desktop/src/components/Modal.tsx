import type { ReactNode } from 'react';

interface ModalProps {
  title: string;
  onClose: () => void;
  onConfirm?: () => void;
  confirmLabel?: string;
  infoOnly?: boolean;
  children: ReactNode;
}

export function Modal({
  title,
  onClose,
  onConfirm,
  confirmLabel = '保存',
  infoOnly = false,
  children,
}: ModalProps) {
  return (
    <div
      className="modal-bg"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-box" role="dialog" aria-modal="true" aria-label={title}>
        <div className="between" style={{ marginBottom: 14 }}>
          <strong style={{ fontSize: 15 }}>{title}</strong>
          <button type="button" className="btn btn-sm btn-quiet" onClick={onClose}>
            ✕
          </button>
        </div>
        <div>{children}</div>
        <div className="row-flex" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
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
    </div>
  );
}
