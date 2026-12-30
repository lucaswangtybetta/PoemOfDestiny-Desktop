import type { RefObject } from 'react';

// Let "Next" submit the existing settings form, including its own validation,
// key handling and revision checks. The wizard never copies credentials.
export interface SetupForm {
  ref: RefObject<{ save: () => Promise<boolean> } | null>;
  busy: (pending: boolean) => void;
}
