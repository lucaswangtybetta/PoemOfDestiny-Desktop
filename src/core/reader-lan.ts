// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
export const phonePairIdentity = 'poem-of-destiny/phone/v1';

/** Delivered only to the authenticated desktop settings page, never in a bootstrap. */
export type ReaderLanCommand = 'status' | 'start' | 'stop' | 'rotate' | 'code';

export interface ReaderLanStatus {
  running: boolean;
  connectedClients: number;
  address?: string;
  qrSvg?: string;
  passcode?: { digits: string; seconds: number };
  error?: string;
}
