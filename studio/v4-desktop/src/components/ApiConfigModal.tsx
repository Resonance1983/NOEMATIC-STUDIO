import type { ApiEndpointMeta } from '../lib/types';
import { ApiConfigForm } from './ApiConfigForm';
import { Modal } from './Modal';

interface ApiConfigModalProps {
  channel: 'primary' | 'privateBackup';
  initial: ApiEndpointMeta;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function ApiConfigModal({
  channel,
  initial,
  onClose,
  onSaved,
  onToast,
}: ApiConfigModalProps) {
  return (
    <Modal
      title={channel === 'primary' ? '常规采集 API（主通道）' : '私密专用 API（兼备用）'}
      hideFooter
      onClose={onClose}
    >
      <ApiConfigForm
        channel={channel}
        initial={initial}
        onSaved={onSaved}
        onDone={onClose}
        onToast={onToast}
      />
    </Modal>
  );
}
