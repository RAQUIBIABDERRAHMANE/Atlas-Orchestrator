import type { DocumentStatus } from '@atlas/shared';
import { Chip } from '@/components/base/badges/chip';
import { DOCUMENT_STATUS } from '@/lib/labels';

export const DocumentChip = ({ status }: { status: DocumentStatus }) => (
  <Chip variant="caption" color={DOCUMENT_STATUS[status].color}>
    {DOCUMENT_STATUS[status].label}
  </Chip>
);
